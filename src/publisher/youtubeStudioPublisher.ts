import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import type { AppConfig } from '../config.js';
import type {
  PublishVisibility,
  YouTubeMetadata,
  YouTubePublishState,
} from '../types/pipeline.js';
import {
  findFirstVisible,
  openPersistentChrome,
  waitForManualAuthIfNeeded,
} from '../flow/browserSession.js';
import { formatDateForStudioLocale, type ComputedSlot } from './scheduleLedger.js';

export interface YouTubeSelectorConfig {
  studioUrl: string;
  authRedirectPatterns: string[];
  createButtons: string[];
  uploadMenuItems: string[];
  fileInputs: string[];
  titleTextboxes: string[];
  descriptionTextboxes: string[];
  playlistDropdownTrigger: string[];
  playlistNewButton: string[];
  playlistNewTitleInput: string[];
  playlistCreateConfirmButton: string[];
  playlistDoneButton: string[];
  notMadeForKidsRadio: string[];
  showMoreButton: string[];
  alteredContentYesRadio: string[];
  nextButton: string[];
  visibilityStepIndicators?: string[];
  visibilityStepBadges?: string[];
  visibilityRadios: Record<PublishVisibility, string[]>;
  scheduleDateTrigger: string[];
  scheduleDateInput: string[];
  scheduleTimeInput: string[];
  doneOrScheduleButton: string[];
  videoUrlLinks: string[];
  closePublishedDialogButton: string[];
}

export interface PublishVideoRequest {
  videoPath: string;
  metadata: YouTubeMetadata;
  visibility: PublishVisibility;
  scheduleSlot?: ComputedSlot;
  dryRun?: boolean;
}

export async function loadYouTubeSelectors(filePath: string): Promise<YouTubeSelectorConfig> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as YouTubeSelectorConfig;
}

export class YouTubeStudioPublisher {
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
    const screenshotPath = path.join(debugDir, `youtube-error-${safeStep}.png`);
    const domPath = path.join(debugDir, `youtube-error-${safeStep}-dom.json`);

    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});

    const domDump = await page
      .evaluate(() => {
        const nodes = Array.from(
          document.querySelectorAll(
            'button, ytcp-button, tp-yt-paper-radio-button, [role="radio"], [role="button"], input, ytcp-dropdown-trigger, #second-container, #second-container-expand-button',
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
            name: el.getAttribute('name') || '',
            role: el.getAttribute('role') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          }));
      })
      .catch(() => []);

    await fs.writeFile(domPath, JSON.stringify({ url: page.url(), stepName, elements: domDump }, null, 2), 'utf-8').catch(() => {});
    return screenshotPath;
  }

  private async scrollDialogToBottom(page: Page): Promise<void> {
    await page
      .evaluate(() => {
        const containers = Array.from(
          document.querySelectorAll('#scrollable-content, ytcp-uploads-dialog #dialog-content, .scrollable-content'),
        );
        for (const el of containers) {
          if (el.scrollHeight > el.clientHeight) {
            el.scrollTop = el.scrollHeight;
          }
        }
      })
      .catch(() => {});
    await page.waitForTimeout(300);
  }

  private async selectOrCreatePlaylist(
    page: Page,
    playlistName: string,
    selectors: YouTubeSelectorConfig,
  ): Promise<void> {
    const trigger = await findFirstVisible(page, selectors.playlistDropdownTrigger, 3500);
    if (!trigger) {
      console.warn(`[youtube] Playlist dropdown not visible; skipping playlist "${playlistName}".`);
      return;
    }

    // Dismiss any open or delayed hashtag/mention suggestions popup (e.g. #revenue) that can intercept clicks
    await page
      .evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        document
          .querySelectorAll('ytcp-social-suggestions-dropdown tp-yt-paper-dialog, ytcp-social-suggestions-dropdown #dialog')
          .forEach((el) => {
            const dlg = el as HTMLElement & { close?: () => void };
            if (typeof dlg.close === 'function') dlg.close();
          });
      })
      .catch(() => {});
    await page.waitForTimeout(350);

    await trigger.locator.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await trigger.locator.click({ timeout: 8000 });
    } catch {
      await page
        .evaluate(() => {
          document
            .querySelectorAll('ytcp-social-suggestions-dropdown tp-yt-paper-dialog, ytcp-social-suggestions-dropdown #dialog')
            .forEach((el) => {
              const dlg = el as HTMLElement & { close?: () => void };
              if (typeof dlg.close === 'function') dlg.close();
            });
        })
        .catch(() => {});
      await trigger.locator.click({ force: true });
    }
    await page.waitForTimeout(800);

    const existingCheckbox = page
      .locator(
        `ytcp-playlist-dialog ytcp-checkbox-group label:has-text("${playlistName}"), ytcp-playlist-dialog ytcp-ve:has-text("${playlistName}")`,
      )
      .first();

    if (await existingCheckbox.isVisible().catch(() => false)) {
      await existingCheckbox.click();
      await page.waitForTimeout(400);
    } else {
      const newBtn = await findFirstVisible(page, selectors.playlistNewButton, 2500);
      if (newBtn) {
        await newBtn.locator.click();
        await page.waitForTimeout(600);

        const titleInput = await findFirstVisible(page, selectors.playlistNewTitleInput, 3000);
        if (titleInput) {
          await titleInput.locator.fill(playlistName);
          await page.waitForTimeout(300);

          const createBtn = await findFirstVisible(page, selectors.playlistCreateConfirmButton, 3000);
          if (createBtn) {
            await createBtn.locator.click();
            await page.waitForTimeout(1500);
            const created = page
              .locator(
                `ytcp-playlist-dialog ytcp-checkbox-group label:has-text("${playlistName}"), ytcp-playlist-dialog ytcp-ve:has-text("${playlistName}")`,
              )
              .first();
            if (await created.isVisible().catch(() => false)) {
              await created.click().catch(() => {});
            }
          }
        }
      }
    }

    const doneBtn = await findFirstVisible(page, selectors.playlistDoneButton, 2500);
    if (doneBtn) {
      await doneBtn.locator.click();
      await page.waitForTimeout(400);
    }

    // Ensure playlist dialog is closed so it never intercepts subsequent clicks
    const stillOpen = await page.locator('ytcp-playlist-dialog').first().isVisible().catch(() => false);
    if (stillOpen) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
    }
  }

  private async fillEditableTextbox(page: Page, selectors: string[], value: string, label: string): Promise<void> {
    const found = await findFirstVisible(page, selectors, 8000);
    if (!found) {
      throw new Error(
        `Could not locate YouTube Studio ${label} field. Run \`npm run cli -- inspect-youtube\` to calibrate config/youtube-studio-selectors.json.`,
      );
    }

    await found.locator.scrollIntoViewIfNeeded().catch(() => {});
    await found.locator.click();
    await page.keyboard.press('Meta+A');
    await page.keyboard.press('Backspace');
    await found.locator.fill(value).catch(async () => {
      await page.keyboard.insertText(value);
    });
    await page.waitForTimeout(300);
  }

  private async advanceToVisibilityStep(page: Page, selectors: YouTubeSelectorConfig): Promise<void> {
    const indicators = selectors.visibilityStepIndicators ?? [
      'ytcp-video-visibility-select',
      '#privacy-radios',
      '#second-container-expand-button',
      '#schedule-radio-button',
    ];

    const isOnVisibility = async (): Promise<boolean> => {
      const hit = await findFirstVisible(page, indicators, 1200);
      return Boolean(hit);
    };

    // Click Next up to 5 times, stopping as soon as Visibility controls appear
    for (let step = 0; step < 5; step++) {
      if (await isOnVisibility()) {
        return;
      }

      const nextBtn = await findFirstVisible(page, selectors.nextButton, 4000);
      if (nextBtn) {
        await nextBtn.locator.click().catch(() => {});
        await page.waitForTimeout(1000);
      } else {
        break;
      }
    }

    if (await isOnVisibility()) {
      return;
    }

    // Fallback: click Visibility stepper badge directly (#step-badge-3 / "Chế độ hiển thị" / "Visibility")
    const badges = selectors.visibilityStepBadges ?? [
      '#step-badge-3',
      "button:has-text('Chế độ hiển thị')",
      "button:has-text('Visibility')",
    ];
    const badge = await findFirstVisible(page, badges, 3000);
    if (badge) {
      await badge.locator.click().catch(() => {});
      await page.waitForTimeout(1200);
    }
  }

  private async extractVideoUrl(page: Page, selectors: YouTubeSelectorConfig): Promise<string | undefined> {
    for (const sel of selectors.videoUrlLinks) {
      const loc = page.locator(sel).first();
      const href = await loc.getAttribute('href').catch(() => null);
      if (href && (href.includes('youtu.be') || href.includes('youtube.com'))) {
        return href;
      }
    }
    return undefined;
  }

  async publish(req: PublishVideoRequest): Promise<YouTubePublishState> {
    await fs.access(req.videoPath);

    if (req.dryRun) {
      console.log('\n[youtube][dry-run] Would publish to YouTube Studio with:');
      console.log(`  Video:       ${req.videoPath}`);
      console.log(`  Title:       ${req.metadata.title}`);
      console.log(`  Playlist:    ${req.metadata.playlistName}`);
      console.log(`  Kids:        Not Made for Kids`);
      console.log(`  AI Content:  Yes (Altered or synthetic content)`);
      console.log(`  Visibility:  ${req.visibility}`);
      if (req.visibility === 'schedule' && req.scheduleSlot) {
        console.log(
          `  Schedule At: ${req.scheduleSlot.localDate} ${req.scheduleSlot.localTime} (${req.scheduleSlot.timezone}) [${req.scheduleSlot.scheduledAtIso}]`,
        );
      }

      return {
        status: 'not_published',
        visibility: req.visibility,
        scheduledAt: req.scheduleSlot?.scheduledAtIso,
        playlistName: req.metadata.playlistName,
      };
    }

    const selectors = await loadYouTubeSelectors(this.config.youtubeSelectorsPath);
    const ownsContext = !this.sharedContext;
    const context = this.sharedContext ?? (await openPersistentChrome(this.config.chromeProfileDir));

    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(this.config.youtubeStudioUrl || selectors.studioUrl, {
        waitUntil: 'domcontentloaded',
      });
      await waitForManualAuthIfNeeded(page, selectors.authRedirectPatterns, 'YouTube Studio');
      await page.waitForTimeout(3000);

      // 1. Open Upload dialog
      const createBtn = await findFirstVisible(page, selectors.createButtons, 10_000);
      if (!createBtn) {
        const snap = await this.captureErrorSnapshot(page, 'create-button');
        throw new Error(
          `Could not locate YouTube Studio Create button. Debug screenshot: ${snap}`,
        );
      }
      await createBtn.locator.click();
      await page.waitForTimeout(700);

      const uploadItem = await findFirstVisible(page, selectors.uploadMenuItems, 5000);
      if (!uploadItem) {
        const snap = await this.captureErrorSnapshot(page, 'upload-menu');
        throw new Error(`Could not locate "Upload videos" menu item in YouTube Studio. Debug screenshot: ${snap}`);
      }
      await uploadItem.locator.click();
      await page.waitForTimeout(1000);

      // 2. Attach video file
      const fileInput = page.locator(selectors.fileInputs.join(', ')).first();
      await fileInput.setInputFiles(req.videoPath);
      console.log(`[youtube] Uploading ${req.videoPath}...`);

      // Wait for Details form to appear
      await findFirstVisible(page, selectors.titleTextboxes, 30_000);
      await page.waitForTimeout(1500);

      // 3. Fill Title & Description
      await this.fillEditableTextbox(page, selectors.titleTextboxes, req.metadata.title, 'Title');
      await this.fillEditableTextbox(
        page,
        selectors.descriptionTextboxes,
        req.metadata.description,
        'Description',
      );

      // 4. Select/Create CEFR Playlist
      await this.selectOrCreatePlaylist(page, req.metadata.playlistName, selectors);

      // 5. Scroll & select "No, it's not made for kids"
      await this.scrollDialogToBottom(page);
      const notKids = await findFirstVisible(page, selectors.notMadeForKidsRadio, 5000);
      if (notKids) {
        await notKids.locator.scrollIntoViewIfNeeded().catch(() => {});
        await notKids.locator.click();
        await page.waitForTimeout(400);
      }

      // 6. Click "Show more" and enable "Altered content" -> Yes
      const showMore = await findFirstVisible(page, selectors.showMoreButton, 3000);
      if (showMore) {
        await showMore.locator.scrollIntoViewIfNeeded().catch(() => {});
        await showMore.locator.click();
        await page.waitForTimeout(600);
      }

      const alteredYes = await findFirstVisible(page, selectors.alteredContentYesRadio, 4000);
      if (alteredYes) {
        await alteredYes.locator.scrollIntoViewIfNeeded().catch(() => {});
        await alteredYes.locator.click();
        await page.waitForTimeout(400);
      } else {
        console.warn('[youtube] Altered content radio not matched; verify in YouTube Studio before publish.');
      }

      // Capture preliminary video URL shown in sidebar
      let videoUrl = await this.extractVideoUrl(page, selectors);

      // 7. Advance cleanly until Visibility step is active
      await this.advanceToVisibilityStep(page, selectors);

      // 8. Select Visibility or Auto-Schedule (scroll dialog so Schedule card is visible)
      let visRadio = await findFirstVisible(page, selectors.visibilityRadios[req.visibility], 3000);
      if (!visRadio) {
        await this.scrollDialogToBottom(page);
        visRadio = await findFirstVisible(page, selectors.visibilityRadios[req.visibility], 5000);
      }

      if (!visRadio) {
        const snap = await this.captureErrorSnapshot(page, `visibility-${req.visibility}`);
        throw new Error(
          `Could not locate YouTube Studio visibility radio for "${req.visibility}". Debug screenshot saved to: ${snap}`,
        );
      }

      await visRadio.locator.scrollIntoViewIfNeeded().catch(() => {});
      await visRadio.locator.click();
      await page.waitForTimeout(800);

      if (req.visibility === 'schedule') {
        if (!req.scheduleSlot) {
          throw new Error('Schedule visibility requires a computed scheduleSlot.');
        }

        // If #second-container-expand-button only expanded the card, ensure #schedule-radio-button is also selected
        if (visRadio.selector === '#second-container-expand-button') {
          const innerRadio = await findFirstVisible(
            page,
            ['#schedule-radio-button #radioContainer', '#schedule-radio-button'],
            1500,
          );
          if (innerRadio) {
            await innerRadio.locator.click().catch(() => {});
            await page.waitForTimeout(500);
          }
        }

        const dateTrigger = await findFirstVisible(page, selectors.scheduleDateTrigger, 4000);
        if (dateTrigger) {
          await dateTrigger.locator.scrollIntoViewIfNeeded().catch(() => {});
          await dateTrigger.locator.click();
          await page.waitForTimeout(600);
        }

        const dateInput = await findFirstVisible(page, selectors.scheduleDateInput, 4000);
        if (dateInput) {
          await dateInput.locator.scrollIntoViewIfNeeded().catch(() => {});
          const existingVal = await dateInput.locator.inputValue().catch(() => '');
          const localizedDate = formatDateForStudioLocale(req.scheduleSlot.localDate, existingVal);
          await dateInput.locator.click();
          await page.keyboard.press('Meta+A');
          await dateInput.locator.fill(localizedDate);
          await page.keyboard.press('Enter');
          await page.waitForTimeout(500);
        }

        const timeInput = await findFirstVisible(page, selectors.scheduleTimeInput, 4000);
        if (timeInput) {
          await timeInput.locator.scrollIntoViewIfNeeded().catch(() => {});
          await timeInput.locator.click();
          await page.keyboard.press('Meta+A');
          await timeInput.locator.fill(req.scheduleSlot.localTime);
          await page.keyboard.press('Enter');
          await page.waitForTimeout(500);
        }
      }

      videoUrl = (await this.extractVideoUrl(page, selectors)) ?? videoUrl;

      // 9. Click Schedule / Save / Publish
      const doneBtn = await findFirstVisible(page, selectors.doneOrScheduleButton, 8000);
      if (!doneBtn) {
        const snap = await this.captureErrorSnapshot(page, 'done-button');
        throw new Error(`Could not locate Schedule/Save button in YouTube Studio. Debug screenshot: ${snap}`);
      }
      await doneBtn.locator.click();
      await page.waitForTimeout(4000);

      videoUrl = (await this.extractVideoUrl(page, selectors)) ?? videoUrl;

      const closeBtn = await findFirstVisible(page, selectors.closePublishedDialogButton, 4000);
      if (closeBtn) {
        await closeBtn.locator.click().catch(() => {});
      }

      return {
        status: 'published',
        visibility: req.visibility,
        scheduledAt: req.scheduleSlot?.scheduledAtIso,
        videoUrl,
        playlistName: req.metadata.playlistName,
        publishedAt: new Date().toISOString(),
      };
    } finally {
      if (ownsContext) {
        await context.close();
      }
    }
  }
}
