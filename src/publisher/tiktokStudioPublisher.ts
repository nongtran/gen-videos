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
import type { ComputedSlot } from './scheduleLedger.js';
import { buildPlatformCaption } from './socialCaption.js';

export interface TikTokSelectorConfig {
  studioUrl: string;
  authRedirectPatterns: string[];
  fileInputs: string[];
  uploadCompleteIndicators: string[];
  captionEditors: string[];
  showMoreButtons: string[];
  aiContentToggles: string[];
  visibilityDropdownTriggers: string[];
  visibilityMenuOptions: Record<PublishVisibility, string[]>;
  scheduleRadios: string[];
  scheduleDateTriggers: string[];
  scheduleTimeTriggers: string[];
  submitButtons: Record<PublishVisibility, string[]>;
  confirmModalButtons: string[];
  successIndicators: string[];
}

export interface PublishTikTokRequest {
  videoPath: string;
  metadata: YouTubeMetadata;
  visibility: PublishVisibility;
  scheduleSlot?: ComputedSlot;
  dryRun?: boolean;
}

export async function loadTikTokSelectors(filePath: string): Promise<TikTokSelectorConfig> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as TikTokSelectorConfig;
}

export class TikTokStudioPublisher {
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
    const screenshotPath = path.join(debugDir, `tiktok-error-${safeStep}.png`);
    const domPath = path.join(debugDir, `tiktok-error-${safeStep}-dom.json`);

    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});

    const domDump = await page
      .evaluate(() => {
        const nodes = Array.from(
          document.querySelectorAll(
            'button, input, textarea, [role="button"], [role="radio"], [role="switch"], [role="combobox"], [contenteditable="true"], a[href]',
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
            dataE2e: el.getAttribute('data-e2e') || '',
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

  private async waitForUploadComplete(
    page: Page,
    selectors: TikTokSelectorConfig,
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
    console.warn('[tiktok] Upload completion indicator not matched within timeout; continuing...');
  }

  private async dismissBlockingOverlays(page: Page): Promise<void> {
    const joyrideSelectors = [
      "#react-joyride-portal button[data-action='skip']",
      "#react-joyride-portal button[data-action='close']",
      "#react-joyride-portal button[aria-label*='Close' i]",
      "#react-joyride-portal button[aria-label*='Skip' i]",
      "#react-joyride-portal button:has-text('Got it')",
      "#react-joyride-portal button:has-text('Skip')",
      "#react-joyride-portal button:has-text('Đã hiểu')",
      "#react-joyride-portal button:has-text('Bỏ qua')",
      "#react-joyride-portal button:has-text('Đóng')",
      ".react-joyride__tooltip button",
    ];

    for (let attempt = 0; attempt < 3; attempt++) {
      const hasJoyride = await page
        .locator('#react-joyride-portal, .react-joyride__overlay')
        .first()
        .isVisible({ timeout: 800 })
        .catch(() => false);
      if (!hasJoyride) {
        return;
      }

      const dismissBtn = await findFirstVisible(page, joyrideSelectors, 1000);
      if (dismissBtn) {
        await dismissBtn.locator.click({ force: true }).catch(() => {});
        await page.waitForTimeout(400);
      } else {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(300);
      }
    }

    // Fallback: remove lingering react-joyride portal so it cannot intercept pointer events
    await page
      .evaluate(() => {
        document.querySelectorAll('#react-joyride-portal, .react-joyride__overlay').forEach((el) => {
          el.remove();
        });
      })
      .catch(() => {});
  }

  private async fillCaption(
    page: Page,
    selectors: TikTokSelectorConfig,
    caption: string,
  ): Promise<void> {
    await this.dismissBlockingOverlays(page);
    const editor = await findFirstVisible(page, selectors.captionEditors, 15_000);
    if (!editor) {
      const snap = await this.captureErrorSnapshot(page, 'caption-editor');
      throw new Error(
        `Could not locate TikTok Studio caption editor. Run \`npm run cli -- inspect-tiktok\`. Debug screenshot: ${snap}`,
      );
    }

    await editor.locator.scrollIntoViewIfNeeded().catch(() => {});
    await editor.locator.click();
    await page.keyboard.press('Meta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(caption);
    await page.waitForTimeout(500);
  }

  private async toggleAiContentIfAvailable(
    page: Page,
    selectors: TikTokSelectorConfig,
  ): Promise<void> {
    const showMore = await findFirstVisible(page, selectors.showMoreButtons, 2500);
    if (showMore) {
      await showMore.locator.scrollIntoViewIfNeeded().catch(() => {});
      await showMore.locator.click().catch(() => {});
      await page.waitForTimeout(500);
    }

    const toggle = await findFirstVisible(page, selectors.aiContentToggles, 2500);
    if (!toggle) {
      return;
    }

    const isChecked = await toggle.locator
      .evaluate((el) => {
        if (el instanceof HTMLInputElement) return el.checked;
        return el.getAttribute('aria-checked') === 'true';
      })
      .catch(() => false);

    if (!isChecked) {
      await toggle.locator.scrollIntoViewIfNeeded().catch(() => {});
      await toggle.locator.click().catch(() => {});
      await page.waitForTimeout(300);
    }
  }

  private async setVisibilityIfNeeded(
    page: Page,
    selectors: TikTokSelectorConfig,
    visibility: PublishVisibility,
  ): Promise<void> {
    if (visibility === 'public' || visibility === 'schedule') {
      return;
    }

    const trigger = await findFirstVisible(page, selectors.visibilityDropdownTriggers, 4000);
    if (!trigger) {
      console.warn(`[tiktok] Visibility dropdown not found; keeping default visibility.`);
      return;
    }

    await trigger.locator.scrollIntoViewIfNeeded().catch(() => {});
    await trigger.locator.click();
    await page.waitForTimeout(500);

    const opt = await findFirstVisible(page, selectors.visibilityMenuOptions[visibility], 3000);
    if (opt) {
      await opt.locator.click();
      await page.waitForTimeout(400);
    }
  }

  private async configureSchedule(
    page: Page,
    selectors: TikTokSelectorConfig,
    slot: ComputedSlot,
  ): Promise<void> {
    const scheduleRadio = await findFirstVisible(page, selectors.scheduleRadios, 6000);
    if (!scheduleRadio) {
      const snap = await this.captureErrorSnapshot(page, 'schedule-radio');
      throw new Error(
        `Could not locate TikTok Studio Schedule radio button. Run \`npm run cli -- inspect-tiktok\`. Debug screenshot: ${snap}`,
      );
    }

    await scheduleRadio.locator.scrollIntoViewIfNeeded().catch(() => {});
    await scheduleRadio.locator.click();
    await page.waitForTimeout(800);

    const [, monthStr = '1', dayStr = '1'] = slot.localDate.split('-');
    const targetDayNum = Number(dayStr);
    const [hourStr = '19', minuteStr = '00'] = slot.localTime.split(':');

    // Date selection: try direct input first, then calendar day button
    const dateTrigger = await findFirstVisible(page, selectors.scheduleDateTriggers, 4000);
    if (dateTrigger) {
      await dateTrigger.locator.scrollIntoViewIfNeeded().catch(() => {});
      const isReadonly = await dateTrigger.locator
        .evaluate((el) => el.hasAttribute('readonly'))
        .catch(() => true);

      await dateTrigger.locator.click();
      await page.waitForTimeout(500);

      if (!isReadonly) {
        await page.keyboard.press('Meta+A');
        await dateTrigger.locator.fill(slot.localDate).catch(async () => {
          await page.keyboard.insertText(slot.localDate);
        });
        await page.keyboard.press('Enter');
      } else {
        // Click matching day cell inside TikTok calendar popup
        const dayCell = page
          .locator(
            `span.day.valid:text-is("${targetDayNum}"), div[role='gridcell']:not([aria-disabled='true']):text-is("${targetDayNum}"), button:not([disabled]):text-is("${targetDayNum}")`,
          )
          .first();
        if (await dayCell.isVisible({ timeout: 2500 }).catch(() => false)) {
          await dayCell.click();
        } else {
          console.warn(
            `[tiktok] Could not click calendar day ${targetDayNum} (month ${monthStr}); verify scheduled date.`,
          );
        }
      }
      await page.waitForTimeout(400);
    }

    // Time selection: try direct input or dropdown hour/minute columns
    const timeTrigger = await findFirstVisible(page, selectors.scheduleTimeTriggers, 4000);
    if (timeTrigger) {
      await timeTrigger.locator.scrollIntoViewIfNeeded().catch(() => {});
      const isReadonly = await timeTrigger.locator
        .evaluate((el) => el.hasAttribute('readonly'))
        .catch(() => true);

      await timeTrigger.locator.click();
      await page.waitForTimeout(500);

      if (!isReadonly) {
        await page.keyboard.press('Meta+A');
        await timeTrigger.locator.fill(slot.localTime).catch(async () => {
          await page.keyboard.insertText(slot.localTime);
        });
        await page.keyboard.press('Enter');
      } else {
        const hourOpt = page.locator(`.tiktok-timepicker-left span:text-is("${hourStr}"), [role='option']:text-is("${hourStr}")`).first();
        if (await hourOpt.isVisible({ timeout: 2000 }).catch(() => false)) {
          await hourOpt.click();
          await page.waitForTimeout(250);
        }
        const minOpt = page.locator(`.tiktok-timepicker-right span:text-is("${minuteStr}"), [role='option']:text-is("${minuteStr}")`).first();
        if (await minOpt.isVisible({ timeout: 2000 }).catch(() => false)) {
          await minOpt.click();
          await page.waitForTimeout(250);
        }
      }
    }
  }

  async publish(req: PublishTikTokRequest): Promise<PlatformPublishState> {
    await fs.access(req.videoPath);
    const caption = buildPlatformCaption(req.metadata, 'tiktok');

    if (req.dryRun) {
      console.log('\n[tiktok][dry-run] Would publish to TikTok Studio:');
      console.log(`  Channel:     ${this.config.tiktokChannelUrl}`);
      console.log(`  Studio URL:  ${this.config.tiktokStudioUrl}`);
      console.log(`  Video:       ${req.videoPath}`);
      console.log(`  AI Content:  ${req.metadata.alteredContent ? 'Yes' : 'No'}`);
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
      console.warn('[tiktok] TikTok does not support "unlisted"; using "Only you" (private) instead.');
    }

    const selectors = await loadTikTokSelectors(this.config.tiktokSelectorsPath);
    const ownsContext = !this.sharedContext;
    const context = this.sharedContext ?? (await openPersistentChrome(this.config.chromeProfileDir));
    const page = ownsContext
      ? (context.pages()[0] ?? (await context.newPage()))
      : await context.newPage();

    try {
      const targetUrl = this.config.tiktokStudioUrl || selectors.studioUrl;
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      await waitForManualAuthIfNeeded(page, selectors.authRedirectPatterns, 'TikTok Studio');
      await page.waitForTimeout(3500);
      await this.dismissBlockingOverlays(page);

      // 1. Attach video file
      const fileInput = page.locator(selectors.fileInputs.join(', ')).first();
      await fileInput.waitFor({ state: 'attached', timeout: 15_000 }).catch(async () => {
        const snap = await this.captureErrorSnapshot(page, 'file-input');
        throw new Error(
          `Could not locate TikTok Studio file upload input. Run \`npm run cli -- inspect-tiktok\`. Debug screenshot: ${snap}`,
        );
      });
      await fileInput.setInputFiles(req.videoPath);
      console.log(`[tiktok] Uploading ${req.videoPath} to ${this.config.tiktokChannelUrl}...`);

      // 2. Wait for caption editor and upload completion
      await this.waitForUploadComplete(page, selectors);
      await this.dismissBlockingOverlays(page);
      await this.fillCaption(page, selectors, caption);

      // 3. Mark AI-generated content if enabled in metadata
      if (req.metadata.alteredContent) {
        await this.toggleAiContentIfAvailable(page, selectors);
      }

      // 4. Visibility & Schedule
      await this.setVisibilityIfNeeded(page, selectors, req.visibility);
      if (req.visibility === 'schedule') {
        if (!req.scheduleSlot) {
          throw new Error('Schedule visibility requires a computed scheduleSlot.');
        }
        await this.configureSchedule(page, selectors, req.scheduleSlot);
      }

      // 5. Submit Post / Schedule
      await this.dismissBlockingOverlays(page);
      const submitBtn = await findFirstVisible(page, selectors.submitButtons[req.visibility], 10_000);
      if (!submitBtn) {
        const snap = await this.captureErrorSnapshot(page, `submit-${req.visibility}`);
        throw new Error(
          `Could not locate TikTok Studio submit button for "${req.visibility}". Debug screenshot: ${snap}`,
        );
      }

      await submitBtn.locator.scrollIntoViewIfNeeded().catch(() => {});
      await submitBtn.locator.click();
      await page.waitForTimeout(1500);

      // Optional confirmation modal (e.g. copyright check still running or schedule confirm)
      const confirmBtn = await findFirstVisible(page, selectors.confirmModalButtons, 3000);
      if (confirmBtn) {
        await confirmBtn.locator.click().catch(() => {});
        await page.waitForTimeout(1500);
      }

      // 6. Wait for confirmation banner or navigation to Manage posts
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
        videoUrl: this.config.tiktokChannelUrl,
        publishedAt: new Date().toISOString(),
      };
    } finally {
      if (ownsContext) {
        await context.close();
      } else {
        await page.close().catch(() => {});
      }
    }
  }
}
