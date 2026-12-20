import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import type { AppConfig } from '../config.js';
import type {
  PlatformPublishState,
  PublishVisibility,
  YouTubeMetadata,
} from '../types/pipeline.js';
import {
  findFirstVisible,
  openPersistentChrome,
  waitForManualAuthIfNeeded,
} from '../flow/browserSession.js';
import { formatDateForStudioLocale, type ComputedSlot } from './scheduleLedger.js';
import { buildPlatformCaption } from './socialCaption.js';

export interface FacebookSelectorConfig {
  composerUrl: string;
  authRedirectPatterns: string[];
  switchToPageButtons?: string[];
  switchConfirmButtons?: string[];
  addVideoButtons: string[];
  fileInputs: string[];
  uploadCompleteIndicators: string[];
  captionTextboxes: string[];
  nextButtons: string[];
  shareStepIndicators: string[];
  visibilityOptions: Record<PublishVisibility, string[]>;
  scheduleDateInputs: string[];
  scheduleHourInputs: string[];
  scheduleMinuteInputs: string[];
  scheduleTimeInputs: string[];
  scheduleModalDoneButtons?: string[];
  submitButtons: Record<PublishVisibility, string[]>;
  successIndicators: string[];
}

export interface PublishFacebookRequest {
  videoPath: string;
  metadata: YouTubeMetadata;
  visibility: PublishVisibility;
  scheduleSlot?: ComputedSlot;
  dryRun?: boolean;
}

export async function loadFacebookSelectors(filePath: string): Promise<FacebookSelectorConfig> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as FacebookSelectorConfig;
}

export class FacebookReelsPublisher {
  private readonly config: AppConfig;
  private readonly sharedContext?: BrowserContext;

  constructor(config: AppConfig, sharedContext?: BrowserContext) {
    this.config = config;
    this.sharedContext = sharedContext;
  }

  private async captureErrorSnapshot(page: Page, stepName: string): Promise<string> {
    const debugDir = path.join(this.config.outputDir, '_debug');
    await fs.mkdir(debugDir, { recursive: true });
    const safeStep = stepName.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    const screenshotPath = path.join(debugDir, `facebook-error-${safeStep}.png`);
    const domPath = path.join(debugDir, `facebook-error-${safeStep}-dom.json`);

    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});

    const domDump = await page
      .evaluate(() => {
        const nodes = Array.from(
          document.querySelectorAll(
            'button, input, textarea, [role="button"], [role="radio"], [role="textbox"], [contenteditable="true"], a[href]',
          ),
        );
        return nodes
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          })
          .slice(0, 200)
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            type: el.getAttribute('type') || '',
            role: el.getAttribute('role') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            placeholder: el.getAttribute('placeholder') || '',
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          }));
      })
      .catch(() => []);

    await fs
      .writeFile(domPath, JSON.stringify({ url: page.url(), stepName, elements: domDump }, null, 2), 'utf-8')
      .catch(() => {});
    return screenshotPath;
  }

  private async ensureSwitchedToPage(
    page: Page,
    selectors: FacebookSelectorConfig,
  ): Promise<void> {
    if (!this.config.facebookPageUrl) {
      return;
    }

    await page.goto(this.config.facebookPageUrl, { waitUntil: 'domcontentloaded' });
    await waitForManualAuthIfNeeded(page, selectors.authRedirectPatterns, 'Facebook');
    await page.waitForTimeout(2500);

    const switchButtons = selectors.switchToPageButtons ?? [
      "div[role='button'][aria-label='Chuyển ngay']",
      "div[role='button'][aria-label='Switch Now']",
      "div[role='button']:has-text('Chuyển ngay')",
      "div[role='button']:has-text('Switch Now')",
    ];

    const switchBtn = await findFirstVisible(page, switchButtons, 3000);
    if (!switchBtn) {
      return;
    }

    console.log(`[facebook] Switching active Facebook identity to Page ${this.config.facebookPageId}...`);
    await switchBtn.locator.click();
    await page.waitForTimeout(1500);

    const confirmButtons = selectors.switchConfirmButtons ?? [
      "div[role='dialog'] div[role='button']:has-text('Chuyển')",
      "div[role='dialog'] div[role='button']:has-text('Switch')",
    ];
    const confirmBtn = await findFirstVisible(page, confirmButtons, 2500);
    if (confirmBtn) {
      await confirmBtn.locator.click().catch(() => {});
    }
    await page.waitForTimeout(3000);
  }

  private async attachVideoFile(
    page: Page,
    videoPath: string,
    selectors: FacebookSelectorConfig,
  ): Promise<void> {
    const directInput = page.locator(selectors.fileInputs.join(', ')).first();
    if ((await directInput.count().catch(() => 0)) > 0) {
      await directInput.setInputFiles(videoPath);
      return;
    }

    const addBtn = await findFirstVisible(page, selectors.addVideoButtons, 8000);
    if (!addBtn) {
      const snap = await this.captureErrorSnapshot(page, 'add-video-button');
      throw new Error(
        `Could not locate Facebook Reels "Add video" control. Run \`npm run cli -- inspect-facebook\`. Debug screenshot: ${snap}`,
      );
    }

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null),
      addBtn.locator.click(),
    ]);

    if (chooser) {
      await chooser.setFiles(videoPath);
      return;
    }

    const inputAfterClick = page.locator(selectors.fileInputs.join(', ')).first();
    await inputAfterClick.setInputFiles(videoPath);
  }

  private async waitForUploadComplete(
    page: Page,
    selectors: FacebookSelectorConfig,
    timeoutMs = 120_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = await findFirstVisible(page, selectors.uploadCompleteIndicators, 1500);
      if (hit) {
        return;
      }
      await page.waitForTimeout(1500);
    }
    console.warn('[facebook] Upload completion indicator not matched within timeout; continuing...');
  }

  private async fillCaption(
    page: Page,
    selectors: FacebookSelectorConfig,
    caption: string,
  ): Promise<void> {
    const box = await findFirstVisible(page, selectors.captionTextboxes, 10_000);
    if (!box) {
      const snap = await this.captureErrorSnapshot(page, 'caption-box');
      throw new Error(
        `Could not locate Facebook Reels caption textbox. Run \`npm run cli -- inspect-facebook\`. Debug screenshot: ${snap}`,
      );
    }

    await box.locator.scrollIntoViewIfNeeded().catch(() => {});
    await box.locator.click();
    await page.keyboard.press('Meta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(caption);
    await page.waitForTimeout(500);
  }

  private async advanceToShareStep(
    page: Page,
    selectors: FacebookSelectorConfig,
  ): Promise<void> {
    for (let step = 0; step < 4; step++) {
      const onShareStep = await findFirstVisible(page, selectors.shareStepIndicators, 1500);
      if (onShareStep) {
        return;
      }
      const nextBtn = await findFirstVisible(page, selectors.nextButtons, 4000);
      if (!nextBtn) {
        break;
      }
      await nextBtn.locator.scrollIntoViewIfNeeded().catch(() => {});
      await nextBtn.locator.click();
      await page.waitForTimeout(1500);
    }
  }

  private async fillScheduleDateTime(
    page: Page,
    selectors: FacebookSelectorConfig,
    slot: ComputedSlot,
  ): Promise<void> {
    // Facebook Web "Lựa chọn lịch đăng" modal renders two text combobox inputs: [0] Date, [1] Time
    const modalComboboxes = page.locator("input[type='text'][role='combobox']");
    const comboboxCount = await modalComboboxes.count().catch(() => 0);

    if (comboboxCount >= 2) {
      const dateBox = modalComboboxes.nth(0);
      const timeBox = modalComboboxes.nth(1);

      const existingDate = await dateBox.inputValue().catch(() => '20 Tháng 12, 2026');
      const localizedDate = formatDateForStudioLocale(slot.localDate, existingDate || '20 Tháng 12, 2026');
      await dateBox.click();
      await page.keyboard.press('Meta+A');
      await dateBox.fill(localizedDate);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);

      await timeBox.click();
      await page.keyboard.press('Meta+A');
      await timeBox.fill(slot.localTime);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);

      // Click "Xong" / "Done" to close the "Lựa chọn lịch đăng" modal
      const doneSelectors = selectors.scheduleModalDoneButtons ?? [
        "div[role='button'][aria-label='Xong']",
        "div[role='button'][aria-label='Done']",
      ];
      const doneBtn = await findFirstVisible(page, doneSelectors, 4000);
      if (doneBtn) {
        await doneBtn.locator.click();
        await page.waitForTimeout(1000);
      }
      return;
    }

    const dateInput = await findFirstVisible(page, selectors.scheduleDateInputs, 5000);
    if (dateInput) {
      await dateInput.locator.scrollIntoViewIfNeeded().catch(() => {});
      const existingVal = await dateInput.locator.inputValue().catch(() => '');
      const localizedDate = formatDateForStudioLocale(slot.localDate, existingVal || '19/12/2026');
      await dateInput.locator.click();
      await page.keyboard.press('Meta+A');
      await dateInput.locator.fill(localizedDate);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
    } else {
      const snap = await this.captureErrorSnapshot(page, 'schedule-modal-date');
      console.warn(`[facebook] Schedule date input not matched; snapshot saved to ${snap}`);
    }

    const [hourStr = '19', minuteStr = '00'] = slot.localTime.split(':');
    const hourInput = await findFirstVisible(page, selectors.scheduleHourInputs, 2500);
    const minuteInput = await findFirstVisible(page, selectors.scheduleMinuteInputs, 2500);

    if (hourInput && minuteInput) {
      await hourInput.locator.click();
      await page.keyboard.press('Meta+A');
      await hourInput.locator.fill(hourStr);
      await page.waitForTimeout(200);

      await minuteInput.locator.click();
      await page.keyboard.press('Meta+A');
      await minuteInput.locator.fill(minuteStr);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
      return;
    }

    const timeInput = await findFirstVisible(page, selectors.scheduleTimeInputs, 3000);
    if (timeInput) {
      await timeInput.locator.click();
      await page.keyboard.press('Meta+A');
      await timeInput.locator.fill(slot.localTime);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
    } else {
      console.warn('[facebook] Schedule time input not matched; verify time in Meta Business Suite.');
    }
  }

  async publish(req: PublishFacebookRequest): Promise<PlatformPublishState> {
    await fs.access(req.videoPath);
    const caption = buildPlatformCaption(req.metadata, 'facebook');

    if (req.dryRun) {
      console.log('\n[facebook][dry-run] Would publish Facebook Reel via Meta Business Suite:');
      console.log(`  Page URL:    ${this.config.facebookPageUrl}`);
      console.log(`  Composer:    ${this.config.facebookReelsComposerUrl}`);
      console.log(`  Video:       ${req.videoPath}`);
      console.log(`  Visibility:  ${req.visibility}`);
      if (req.visibility === 'schedule' && req.scheduleSlot) {
        console.log(
          `  Schedule At: ${req.scheduleSlot.localDate} ${req.scheduleSlot.localTime} (${req.scheduleSlot.timezone}) [${req.scheduleSlot.scheduledAtIso}]`,
        );
      }
      console.log(`  Caption:     ${caption.split('\n')[0]}... (${caption.length} chars)`);

      return {
        status: 'not_published',
        visibility: req.visibility,
        scheduledAt: req.scheduleSlot?.scheduledAtIso,
      };
    }

    if (req.visibility === 'unlisted') {
      console.warn('[facebook] Facebook Reels does not support "unlisted"; saving as draft instead.');
    }

    const selectors = await loadFacebookSelectors(this.config.facebookSelectorsPath);
    const ownsContext = !this.sharedContext;
    const context = this.sharedContext ?? (await openPersistentChrome(this.config.chromeProfileDir));
    const page = ownsContext
      ? (context.pages()[0] ?? (await context.newPage()))
      : await context.newPage();

    try {
      // 0. Ensure Chrome session is switched into the target Facebook Page profile
      await this.ensureSwitchedToPage(page, selectors);

      const targetUrl = this.config.facebookReelsComposerUrl || selectors.composerUrl;
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      await waitForManualAuthIfNeeded(page, selectors.authRedirectPatterns, 'Facebook Reels');
      await page.waitForTimeout(3500);

      // 1. Upload 9:16 video
      console.log(`[facebook] Uploading ${req.videoPath} to Page ${this.config.facebookPageId}...`);
      await this.attachVideoFile(page, req.videoPath, selectors);
      await page.waitForTimeout(2500);

      // 2. Wait for upload/Next button readiness
      await this.waitForUploadComplete(page, selectors);

      // 3. On facebook.com/reels/create, Caption is on the final step (after Next -> Next).
      //    On Meta Business Suite, Caption is on step 1. Support both layouts cleanly.
      const captionVisibleEarly = await findFirstVisible(page, selectors.captionTextboxes, 2000);
      if (captionVisibleEarly) {
        await this.fillCaption(page, selectors, caption);
        await this.advanceToShareStep(page, selectors);
      } else {
        await this.advanceToShareStep(page, selectors);
        await this.fillCaption(page, selectors, caption);
      }

      // 4. Select visibility (Schedule / Share now / Save as draft)
      const visOption = await findFirstVisible(page, selectors.visibilityOptions[req.visibility], 5000);
      if (visOption) {
        await visOption.locator.scrollIntoViewIfNeeded().catch(() => {});
        await visOption.locator.click();
        await page.waitForTimeout(800);
      } else if (req.visibility === 'schedule') {
        const snap = await this.captureErrorSnapshot(page, 'schedule-option');
        throw new Error(
          `Could not locate Facebook Reels Schedule option on ${targetUrl} (Facebook Web /reels/create may only support immediate Publish — retry with \`--visibility public\` or inspect screenshot). Debug screenshot: ${snap}`,
        );
      }

      if (req.visibility === 'schedule') {
        if (!req.scheduleSlot) {
          throw new Error('Schedule visibility requires a computed scheduleSlot.');
        }
        await this.fillScheduleDateTime(page, selectors, req.scheduleSlot);
      }

      // 5. Click Publish / Share / Schedule / Save as draft (wait if copyright check still disabling button)
      const submitBtn = await findFirstVisible(page, selectors.submitButtons[req.visibility], 10_000);
      if (!submitBtn) {
        const snap = await this.captureErrorSnapshot(page, `submit-${req.visibility}`);
        throw new Error(
          `Could not locate Facebook Reels submit button for "${req.visibility}". Debug screenshot: ${snap}`,
        );
      }

      const enableDeadline = Date.now() + 45_000;
      while (Date.now() < enableDeadline) {
        const ariaDisabled = await submitBtn.locator.getAttribute('aria-disabled').catch(() => null);
        if (ariaDisabled !== 'true') {
          break;
        }
        await page.waitForTimeout(1000);
      }

      await submitBtn.locator.scrollIntoViewIfNeeded().catch(() => {});
      await submitBtn.locator.click();

      // 6. Wait for confirmation banner or navigation away from composer
      const startUrl = page.url();
      const confirmDeadline = Date.now() + 25_000;
      while (Date.now() < confirmDeadline) {
        const confirmed = await findFirstVisible(page, selectors.successIndicators, 1500);
        if (confirmed || page.url() !== startUrl) {
          break;
        }
        await page.waitForTimeout(1000);
      }

      return {
        status: 'published',
        visibility: req.visibility,
        scheduledAt: req.scheduleSlot?.scheduledAtIso,
        videoUrl: this.config.facebookPageUrl,
        publishedAt: new Date().toISOString(),
      };
    } catch (err) {
      const snap = await this.captureErrorSnapshot(page, 'publish-error');
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Debug screenshot:')) {
        throw err;
      }
      throw new Error(`${msg} (Debug screenshot: ${snap})`);
    } finally {
      if (ownsContext) {
        await context.close();
      } else {
        await page.close().catch(() => {});
      }
    }
  }
}
