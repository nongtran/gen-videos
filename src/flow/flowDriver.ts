import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BrowserContext, Page } from 'playwright';
import type { AppConfig } from '../config.js';
import { probeMedia } from '../composer/ffprobe.js';
import type { ClipArtifact, ScenePlan, Storyboard } from '../types/pipeline.js';
import {
  findFirstVisible,
  openPersistentChrome,
  waitForManualAuthIfNeeded,
} from './browserSession.js';

const execFileAsync = promisify(execFile);

export interface FlowSelectorConfig {
  flowUrl: string;
  authRedirectPatterns: string[];
  dismissTourButtons?: string[];
  projectsTabButtons?: string[];
  newProjectButtons: string[];
  settingsButtons: string[];
  appSettingsButtons?: string[];
  silentVideoToggleButtons?: string[];
  failedCardTexts?: string[];
  outOfCreditsTexts?: string[];
  videoModeButtons?: string[];
  aspectRatioDropdownButtons?: string[];
  aspectRatioPortraitOptions: string[];
  outputsPerPromptOneOptions: string[];
  modelSelectors: string[];
  promptInput: string[];
  generateButtons: string[];
  videoElements: string[];
  galleryThumbnailSelectors?: string[];
  downloadButtons: string[];
  downloadMenuOptions?: string[];
  backToProjectButtons?: string[];
}

export interface GenerateClipsCallbacks {
  onSceneCompleted?: (artifact: ClipArtifact) => Promise<void> | void;
}

export interface VideoClipProvider {
  generateClips(
    storyboard: Storyboard,
    jobDir: string,
    existing?: [ClipArtifact, ClipArtifact, ClipArtifact],
    callbacks?: GenerateClipsCallbacks,
  ): Promise<[ClipArtifact, ClipArtifact, ClipArtifact]>;
}

export async function loadFlowSelectors(filePath: string): Promise<FlowSelectorConfig> {
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw) as FlowSelectorConfig;
}

async function fileExistsAndValidVideo(filePath: string): Promise<{ valid: boolean; durationSec: number }> {
  try {
    await fs.access(filePath);
    const info = await probeMedia(filePath);
    return { valid: info.hasVideo && info.durationSec >= 2.0, durationSec: info.durationSec };
  } catch {
    return { valid: false, durationSec: 0 };
  }
}

export class MockFlowDriver implements VideoClipProvider {
  async generateClips(
    storyboard: Storyboard,
    jobDir: string,
    existing?: [ClipArtifact, ClipArtifact, ClipArtifact],
    callbacks?: GenerateClipsCallbacks,
  ): Promise<[ClipArtifact, ClipArtifact, ClipArtifact]> {
    const clipsDir = path.join(jobDir, 'clips');
    await fs.mkdir(clipsDir, { recursive: true });

    const sceneColors = [
      storyboard.palette.gradientFrom.replace('#', '0x'),
      storyboard.palette.gradientTo.replace('#', '0x'),
      '0x172554',
    ];

    const artifacts: ClipArtifact[] = [];

    for (let i = 0; i < 3; i++) {
      const scene = storyboard.scenes[i]!;
      const prev = existing?.[i];
      if (prev?.status === 'completed' && prev.filePath) {
        const check = await fileExistsAndValidVideo(prev.filePath);
        if (check.valid) {
          artifacts.push(prev);
          continue;
        }
      }

      const clipPath = path.join(clipsDir, `scene-${scene.sceneIndex}.mp4`);
      const bgColor = sceneColors[i] ?? '0x0F172A';
      const freq = 140 + i * 25;

      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=${bgColor}:s=720x1280:r=30:d=8`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=${freq}:duration=8`,
        '-filter_complex',
        '[0:v]vignette=PI/4,noise=alls=4:allf=t+u[v];[1:a]volume=0.06[a]',
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        clipPath,
      ]);

      const info = await probeMedia(clipPath);
      const artifact: ClipArtifact = {
        sceneIndex: scene.sceneIndex,
        status: 'completed',
        filePath: clipPath,
        durationSec: info.durationSec,
        provider: 'mock',
        updatedAt: new Date().toISOString(),
      };
      artifacts.push(artifact);
      await callbacks?.onSceneCompleted?.(artifact);
    }

    return artifacts as [ClipArtifact, ClipArtifact, ClipArtifact];
  }
}

/**
 * Automates Google Flow Web UI (flow.google.com) via Playwright with a persistent Chrome profile.
 */
export class GoogleFlowDriver implements VideoClipProvider {
  private readonly config: AppConfig;
  private context?: BrowserContext;

  constructor(config: AppConfig, sharedContext?: BrowserContext) {
    this.config = config;
    this.context = sharedContext;
  }

  private async captureFlowDebugSnapshot(page: Page, stepName: string): Promise<string> {
    const debugDir = path.join(this.config.outputDir, '_debug');
    await fs.mkdir(debugDir, { recursive: true });
    const safe = stepName.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    const imgPath = path.join(debugDir, `flow-error-${safe}.png`);
    await page.screenshot({ path: imgPath, fullPage: true }).catch(() => {});
    return imgPath;
  }

  private async collectGalleryThumbnails(page: Page, selectors: FlowSelectorConfig): Promise<string[]> {
    const thumbSelectors = selectors.galleryThumbnailSelectors ?? [
      "img[alt*='video' i][src*='/asb/']",
      "img[src*='/asb/']",
    ];
    return page.evaluate((sels) => {
      const urls = new Set<string>();
      for (const sel of sels) {
        const imgs = Array.from(document.querySelectorAll(sel)) as HTMLImageElement[];
        for (const img of imgs) {
          const rect = img.getBoundingClientRect();
          if (rect.width >= 80 && rect.height >= 80 && img.src) {
            urls.add(img.src);
          }
        }
        if (urls.size > 0) break;
      }
      return Array.from(urls);
    }, thumbSelectors);
  }

  private async openProjectWorkspace(page: Page, selectors: FlowSelectorConfig): Promise<void> {
    const skipTour = page.getByRole('button', { name: /^(Skip|Bỏ qua)$/i }).first();
    if (await skipTour.isVisible({ timeout: 2500 }).catch(() => false)) {
      await skipTour.click({ force: true }).catch(() => {});
      await page.waitForTimeout(700);
    }

    if (page.url().includes('/project/')) {
      return;
    }

    const projTab = await findFirstVisible(
      page,
      selectors.projectsTabButtons ?? ['#flow-home-page-0-tab-projects'],
      4000,
    );
    if (projTab) {
      await projTab.locator.click().catch(() => {});
      await page.waitForTimeout(2000);
    }

    const newProjBtn = await findFirstVisible(page, selectors.newProjectButtons, 5000);
    if (newProjBtn) {
      await newProjBtn.locator.click();
      await page.waitForURL(/\/project\//, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(3000);
    }
  }

  private async ensureSilentVideoSetting(page: Page, selectors: FlowSelectorConfig): Promise<void> {
    const appSettingsBtn = await findFirstVisible(
      page,
      selectors.appSettingsButtons ?? ["button[aria-label='Cài đặt']", "button[aria-label='Settings']"],
      3000,
    );
    if (!appSettingsBtn) {
      return;
    }

    await appSettingsBtn.locator.click().catch(() => {});
    await page.waitForTimeout(800);

    const toggle = await findFirstVisible(
      page,
      selectors.silentVideoToggleButtons ?? [
        "button[role='switch'][aria-label*='không có âm thanh' i]",
        "button[role='switch'][aria-label*='without audio' i]",
      ],
      3000,
    );

    if (toggle) {
      const checked = await toggle.locator.getAttribute('aria-checked').catch(() => null);
      if (checked !== 'true') {
        await toggle.locator.click();
        await page.waitForTimeout(400);
        console.log('[flow] Enabled "Return videos without audio" in Flow Settings.');
      }
    }

    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
  }

  private async countFailedCards(page: Page, selectors: FlowSelectorConfig): Promise<number> {
    const phrases = selectors.failedCardTexts ?? [
      'Không thành công',
      'Không tạo được',
      'Generation failed',
      'Unable to generate',
    ];
    return page.evaluate((needles) => {
      const lowerNeedles = needles.map((n) => n.toLowerCase());
      const candidates = Array.from(document.querySelectorAll('div, article, section'));
      let count = 0;
      for (const el of candidates) {
        if (el.children.length > 6) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 80 || rect.width > 320 || rect.height < 120 || rect.height > 420) continue;
        const txt = (el.textContent || '').toLowerCase();
        if (lowerNeedles.some((needle) => txt.includes(needle))) {
          count++;
        }
      }
      return count;
    }, phrases);
  }

  private async hasOutOfCreditsWarning(page: Page, selectors: FlowSelectorConfig): Promise<boolean> {
    const phrases = selectors.outOfCreditsTexts ?? ['hết tín dụng', 'out of credits', 'not enough credits'];
    return page.evaluate((needles) => {
      const bodyText = (document.body.innerText || '').toLowerCase();
      return needles.some((n) => bodyText.includes(n.toLowerCase()));
    }, phrases);
  }

  private async configureFlowSettings(page: Page, selectors: FlowSelectorConfig): Promise<void> {
    const settingsBtn = await findFirstVisible(page, selectors.settingsButtons, 6000);
    if (!settingsBtn) {
      const snap = await this.captureFlowDebugSnapshot(page, 'settings-button');
      throw new Error(
        `Could not locate Google Flow settings trigger button. Debug screenshot: ${snap}`,
      );
    }

    await settingsBtn.locator.click();
    await page.waitForTimeout(900);

    // 1. Switch from Image ("Hình ảnh") to Video ("Video")
    const videoMode = await findFirstVisible(
      page,
      selectors.videoModeButtons ?? ["button[role='radio']:has-text('Video')"],
      3000,
    );
    if (videoMode) {
      await videoMode.locator.click();
      await page.waitForTimeout(800);
    } else {
      console.warn('[flow] Could not click Video radio inside settings popover.');
    }

    // 2. Select 9:16 Portrait radio directly (in Video mode it is a direct radio button)
    const directPortrait = await findFirstVisible(page, selectors.aspectRatioPortraitOptions, 2000);
    if (directPortrait) {
      await directPortrait.locator.scrollIntoViewIfNeeded().catch(() => {});
      await directPortrait.locator.click();
      await page.waitForTimeout(400);
    } else {
      const aspectDropdown = await findFirstVisible(
        page,
        selectors.aspectRatioDropdownButtons ?? ["button[aria-label^='Tỷ lệ khung hình']"],
        2000,
      );
      if (aspectDropdown) {
        await aspectDropdown.locator.click();
        await page.waitForTimeout(400);
        const opt = await findFirstVisible(page, selectors.aspectRatioPortraitOptions, 2500);
        if (opt) {
          await opt.locator.click();
          await page.waitForTimeout(400);
        }
      }
    }

    // 3. Select x1 output per prompt (saves 50% credits vs default x2!)
    const x1Radio = page.getByRole('radio', { name: 'x1', exact: true }).first();
    if (await x1Radio.isVisible({ timeout: 2500 }).catch(() => false)) {
      await x1Radio.scrollIntoViewIfNeeded().catch(() => {});
      await x1Radio.click({ force: true });
      await page.waitForTimeout(400);
    } else {
      const outputsOne = await findFirstVisible(page, selectors.outputsPerPromptOneOptions, 2500);
      if (outputsOne) {
        await outputsOne.locator.scrollIntoViewIfNeeded().catch(() => {});
        await outputsOne.locator.click({ force: true });
        await page.waitForTimeout(400);
      } else {
        console.warn('[flow] Could not click x1 output count — verify credit multiplier in Flow.');
      }
    }

    // Close settings popover
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);

    const badgeText = await settingsBtn.locator.textContent().catch(() => '');
    console.log(`[flow] Active settings badge: "${(badgeText ?? '').replace(/\s+/g, ' ').trim()}"`);
  }

  private async openCardAndDownload(
    page: Page,
    freshThumbnailSrc: string,
    destPath: string,
    selectors: FlowSelectorConfig,
  ): Promise<void> {
    // Click the freshly generated video thumbnail in the project gallery
    const thumbLocator = page.locator(`img[src="${freshThumbnailSrc}"]`).first();
    await thumbLocator.waitFor({ state: 'visible', timeout: 10_000 });
    await thumbLocator.click();
    await page.waitForURL(/\/edit\//, { timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(2500);

    const dlBtn = await findFirstVisible(page, selectors.downloadButtons, 8000);
    if (!dlBtn) {
      const snap = await this.captureFlowDebugSnapshot(page, 'download-button');
      throw new Error(`Could not locate Flow Download button in video editor. Debug screenshot: ${snap}`);
    }

    // Clicking Download either triggers an immediate download OR opens a resolution submenu (e.g. 720p)
    const downloadPromise = page.waitForEvent('download', { timeout: 90_000 });
    await dlBtn.locator.click();

    // Check briefly if a submenu appeared instead of immediate download
    const menuOpt = await findFirstVisible(
      page,
      selectors.downloadMenuOptions ?? [
        "[role='menuitem']:has-text('720p')",
        "[role='menuitem']:has-text('MP4')",
        "[role='menuitem']:first-of-type",
      ],
      2500,
    );
    if (menuOpt) {
      await menuOpt.locator.click().catch(() => {});
    }

    const download = await downloadPromise;
    await download.saveAs(destPath);

    // Navigate back to the project gallery for the next scene
    const backBtn = await findFirstVisible(
      page,
      selectors.backToProjectButtons ?? [
        "button[aria-label='Nút quay lại để quay về trang trước']",
        "button:text-is('Xong')",
        "button:has-text('arrow_back')",
      ],
      5000,
    );
    if (backBtn) {
      await backBtn.locator.click();
      await page.waitForTimeout(2500);
    } else {
      await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForTimeout(2500);
    }
  }

  private async generateSingleScene(
    page: Page,
    scene: Pick<ScenePlan, 'flowPrompt'> & { sceneIndex: number; role?: string },
    clipPath: string,
    selectors: FlowSelectorConfig,
    totalScenes = 3,
  ): Promise<ClipArtifact> {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const beforeThumbs = new Set(await this.collectGalleryThumbnails(page, selectors));
      const beforeFailed = await this.countFailedCards(page, selectors);

      const promptField = await findFirstVisible(page, selectors.promptInput, 8000);
      if (!promptField) {
        const snap = await this.captureFlowDebugSnapshot(page, `scene-${scene.sceneIndex}-prompt`);
        throw new Error(`Could not locate Google Flow prompt textbox. Debug screenshot: ${snap}`);
      }

      const retryLabel = attempt > 1 ? ` (retry ${attempt}/${maxAttempts})` : '';
      console.log(`[flow] Submitting Scene ${scene.sceneIndex}/${totalScenes} (${scene.role ?? 'scene'})${retryLabel}...`);
      await promptField.locator.click();
      await page.keyboard.press('Meta+A');
      await page.keyboard.press('Backspace');
      await promptField.locator.fill(scene.flowPrompt).catch(async () => {
        await page.keyboard.insertText(scene.flowPrompt);
      });
      await page.waitForTimeout(500);

      const genBtn = await findFirstVisible(page, selectors.generateButtons, 5000);
      if (!genBtn) {
        const outOfCredits = await this.hasOutOfCreditsWarning(page, selectors);
        const snap = await this.captureFlowDebugSnapshot(page, `scene-${scene.sceneIndex}-generate`);
        if (outOfCredits) {
          throw new Error(
            `Google Flow out of AI credits (Generate button replaced by warning). Top up credits or switch account via \`npm run cli -- auth\`. Debug screenshot: ${snap}`,
          );
        }
        throw new Error(`Could not locate Google Flow Generate button. Debug screenshot: ${snap}`);
      }

      await genBtn.locator.click();

      const deadline = Date.now() + this.config.flowGenerationTimeoutMs;
      let freshThumbnailSrc: string | null = null;
      let failedEarly = false;

      while (Date.now() < deadline) {
        await page.waitForTimeout(3500);
        const currentThumbs = await this.collectGalleryThumbnails(page, selectors);
        const fresh = currentThumbs.find((src) => !beforeThumbs.has(src));
        if (fresh) {
          freshThumbnailSrc = fresh;
          break;
        }

        const currentFailed = await this.countFailedCards(page, selectors);
        if (currentFailed > beforeFailed) {
          failedEarly = true;
          break;
        }
      }

      if (freshThumbnailSrc) {
        console.log(`[flow] Scene ${scene.sceneIndex} ready in gallery. Opening & downloading clip...`);
        await this.openCardAndDownload(page, freshThumbnailSrc, clipPath, selectors);

        const check = await fileExistsAndValidVideo(clipPath);
        if (!check.valid) {
          throw new Error(
            `Downloaded Flow clip for Scene ${scene.sceneIndex} failed ffprobe validation: ${clipPath}`,
          );
        }

        return {
          sceneIndex: scene.sceneIndex,
          status: 'completed',
          filePath: clipPath,
          durationSec: check.durationSec,
          provider: 'google-flow',
          updatedAt: new Date().toISOString(),
        };
      }

      if (failedEarly && attempt < maxAttempts) {
        console.warn(`[flow] Scene ${scene.sceneIndex} returned a Flow generation error card; retrying once immediately...`);
        await page.waitForTimeout(2000);
        continue;
      }

      const snap = await this.captureFlowDebugSnapshot(
        page,
        `scene-${scene.sceneIndex}-${failedEarly ? 'failed' : 'timeout'}`,
      );
      throw new Error(
        failedEarly
          ? `Google Flow reported a generation error on Scene ${scene.sceneIndex} after ${attempt} attempt(s). Debug screenshot: ${snap}`
          : `Timed out after ${Math.round(this.config.flowGenerationTimeoutMs / 1000)}s waiting for Google Flow Scene ${scene.sceneIndex} video. Debug screenshot: ${snap}`,
      );
    }

    throw new Error(`Unexpected exit generating Scene ${scene.sceneIndex}.`);
  }

  async generateClipsForPrompts(
    scenes: Array<{ sceneIndex: number; flowPrompt: string; role?: string }>,
    jobDir: string,
    existing?: ClipArtifact[],
    callbacks?: GenerateClipsCallbacks,
  ): Promise<ClipArtifact[]> {
    const clipsDir = path.join(jobDir, 'clips');
    await fs.mkdir(clipsDir, { recursive: true });

    const count = scenes.length;
    const artifacts: Array<ClipArtifact | null> = Array.from({ length: count }, () => null);
    let pendingCount = 0;

    for (let i = 0; i < count; i++) {
      const prev = existing?.[i];
      if (prev?.status === 'completed' && prev.filePath) {
        const check = await fileExistsAndValidVideo(prev.filePath);
        if (check.valid) {
          artifacts[i] = prev;
          continue;
        }
      }
      pendingCount++;
    }

    if (pendingCount === 0) {
      return artifacts as ClipArtifact[];
    }

    const selectors = await loadFlowSelectors(this.config.flowSelectorsPath);
    const ownsContext = !this.context;
    const context = this.context ?? (await openPersistentChrome(this.config.chromeProfileDir));

    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(this.config.flowUrl || selectors.flowUrl, { waitUntil: 'domcontentloaded' });
      await waitForManualAuthIfNeeded(page, selectors.authRedirectPatterns, 'Google Flow');
      await page.waitForTimeout(3000);

      await this.openProjectWorkspace(page, selectors);
      await this.ensureSilentVideoSetting(page, selectors);
      await this.configureFlowSettings(page, selectors);

      for (let i = 0; i < count; i++) {
        if (artifacts[i]) continue;

        const scene = scenes[i]!;
        const clipPath = path.join(clipsDir, `scene-${scene.sceneIndex}.mp4`);
        const artifact = await this.generateSingleScene(page, scene, clipPath, selectors, count);
        artifacts[i] = artifact;
        await callbacks?.onSceneCompleted?.(artifact);

        if (i < count - 1 && this.config.flowSceneDelayMs > 0) {
          await page.waitForTimeout(this.config.flowSceneDelayMs);
        }
      }
    } finally {
      if (ownsContext) {
        await context.close();
      }
    }

    return artifacts as ClipArtifact[];
  }

  async generateClips(
    storyboard: Storyboard,
    jobDir: string,
    existing?: [ClipArtifact, ClipArtifact, ClipArtifact],
    callbacks?: GenerateClipsCallbacks,
  ): Promise<[ClipArtifact, ClipArtifact, ClipArtifact]> {
    const res = await this.generateClipsForPrompts(
      storyboard.scenes,
      jobDir,
      existing,
      callbacks,
    );
    return res as [ClipArtifact, ClipArtifact, ClipArtifact];
  }
}
