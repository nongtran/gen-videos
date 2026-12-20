import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { chromium, type BrowserContext, type Locator, type Page } from 'playwright';
import type { AppConfig } from '../config.js';
import type { PublishPlatform } from '../types/pipeline.js';
import { ALL_PUBLISH_PLATFORMS } from '../types/pipeline.js';

export async function openPersistentChrome(profileDir: string): Promise<BrowserContext> {
  await fs.mkdir(profileDir, { recursive: true });
  return chromium.launchPersistentContext(profileDir, {
    channel: 'chrome',
    headless: false,
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
}

export async function findFirstVisible(
  page: Page,
  selectors: string[],
  timeoutPerSelectorMs = 2500,
): Promise<{ locator: Locator; selector: string } | null> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    try {
      await locator.waitFor({ state: 'visible', timeout: timeoutPerSelectorMs });
      return { locator, selector };
    } catch {
      // Try next selector
    }
  }
  return null;
}

export async function waitForManualAuthIfNeeded(
  page: Page,
  authPatterns: string[],
  serviceName: string,
): Promise<void> {
  const isAuthUrl = (url: string): boolean =>
    authPatterns.some((pattern) => url.toLowerCase().includes(pattern.toLowerCase()));

  if (!isAuthUrl(page.url())) {
    return;
  }

  console.log(
    `\n[auth] ${serviceName} yêu cầu đăng nhập hoặc xác minh trên trình duyệt Chrome đang mở.`,
  );
  console.log(`[auth] Vui lòng hoàn tất đăng nhập thủ công trong cửa sổ Chrome (tối đa 5 phút)...`);

  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(2000);
    if (!isAuthUrl(page.url())) {
      console.log(`[auth] Đã phát hiện đăng nhập ${serviceName} thành công.`);
      await page.waitForTimeout(2000);
      return;
    }
  }

  throw new Error(`Timed out waiting for manual sign-in for ${serviceName}.`);
}

export async function runAuthSession(
  config: AppConfig,
  platforms: PublishPlatform[] = [...ALL_PUBLISH_PLATFORMS],
): Promise<void> {
  console.log(`[auth] Opening Chrome with persistent profile: ${config.chromeProfileDir}`);
  const context = await openPersistentChrome(config.chromeProfileDir);

  try {
    const tabNotes: string[] = [];
    let tabIdx = 0;

    const openTab = async (url: string, note: string): Promise<void> => {
      const page = tabIdx === 0 ? (context.pages()[0] ?? (await context.newPage())) : await context.newPage();
      tabIdx++;
      await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
      tabNotes.push(`${tabIdx}. Tab ${tabIdx} (${url}): ${note}`);
    };

    if (platforms.includes('youtube')) {
      await openTab(
        config.youtubeStudioUrl,
        'Kiểm tra đã đăng nhập đúng kênh YouTube Studio muốn đăng Shorts.',
      );
    }
    if (platforms.includes('facebook')) {
      await openTab(
        config.facebookPageUrl,
        `Đăng nhập Facebook & chuyển sang Page (${config.facebookPageUrl}), sau đó kiểm tra mở được ${config.facebookReelsComposerUrl}.`,
      );
    }
    if (platforms.includes('tiktok')) {
      await openTab(
        config.tiktokStudioUrl,
        `Đăng nhập TikTok & xác nhận đúng kênh (${config.tiktokChannelUrl}) trên TikTok Studio.`,
      );
    }

    console.log('\n=== HƯỚNG DẪN ĐĂNG NHẬP 1 LẦN ===');
    for (const line of tabNotes) {
      console.log(line);
    }
    console.log(
      `${tabIdx + 1}. Sau khi tất cả các tab đã đăng nhập xong, quay lại terminal này và nhấn ENTER để lưu phiên.\n`,
    );

    const rl = readline.createInterface({ input, output });
    await rl.question('Nhấn ENTER khi bạn đã đăng nhập xong... ');
    rl.close();
  } finally {
    await context.close();
  }

  console.log('[auth] Đã lưu phiên Chrome thành công.');
}

export interface DomInspectSummary {
  url: string;
  title: string;
  capturedAt: string;
  elements: Array<{
    tag: string;
    id: string;
    role: string;
    ariaLabel: string;
    name: string;
    placeholder: string;
    text: string;
    href: string;
  }>;
}

export type InspectPageTag = 'flow' | 'youtube' | 'facebook' | 'tiktok';

const INSPECT_SERVICE_LABELS: Record<InspectPageTag, string> = {
  flow: 'Google Flow',
  youtube: 'YouTube Studio',
  facebook: 'Meta Business Suite (Facebook)',
  tiktok: 'TikTok Studio',
};

export async function runInspectPage(
  config: AppConfig,
  targetUrl: string,
  authPatterns: string[],
  tag: InspectPageTag,
): Promise<{ screenshotPath: string; domJsonPath: string; elementCount: number }> {
  const debugDir = path.join(config.outputDir, '_debug');
  await fs.mkdir(debugDir, { recursive: true });

  const context = await openPersistentChrome(config.chromeProfileDir);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await waitForManualAuthIfNeeded(page, authPatterns, INSPECT_SERVICE_LABELS[tag]);
    await page.waitForTimeout(4000);

    const screenshotPath = path.join(debugDir, `${tag}-inspect.png`);
    const domJsonPath = path.join(debugDir, `${tag}-dom.json`);

    if (tag === 'flow') {
      const skipBtn = page.getByRole('button', { name: /^(Skip|Bỏ qua)$/i }).first();
      if (await skipBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await skipBtn.click({ force: true }).catch(() => {});
        await page.waitForTimeout(800);
      }
      const projectsTab = page.locator('#flow-home-page-0-tab-projects').first();
      if (await projectsTab.isVisible({ timeout: 4000 }).catch(() => false)) {
        await projectsTab.click().catch(() => {});
        await page.waitForTimeout(2500);
      }
      const newProj = await findFirstVisible(
        page,
        [
          "button:has-text('Dự án mới')",
          "button:has-text('New project')",
          "a:has-text('Dự án mới')",
          "a:has-text('New project')",
        ],
        4000,
      );
      if (newProj) {
        await newProj.locator.click().catch(() => {});
        await page.waitForTimeout(5000);
        const genSettingsBtn = await findFirstVisible(
          page,
          [
            "button[aria-label='Điều kiện kích hoạt cài đặt']",
            "button[aria-label*='settings' i]:has-text('x')",
            "button:has-text('Nano Banana')",
            "button:has-text('Veo')",
          ],
          4000,
        );
        if (genSettingsBtn) {
          await genSettingsBtn.locator.click().catch(() => {});
          await page.waitForTimeout(1200);
        }
      }
    }

    await page.screenshot({ path: screenshotPath, fullPage: true });

    const elements = await page.evaluate(() => {
      const selector = [
        'button',
        'textarea',
        'input',
        '[role="button"]',
        '[role="textbox"]',
        '[role="combobox"]',
        '[role="radio"]',
        '[role="option"]',
        'ytcp-button',
        'tp-yt-paper-radio-button',
        'a[href]',
      ].join(',');

      const nodes = Array.from(document.querySelectorAll(selector));
      return nodes
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .slice(0, 250)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || '',
          role: el.getAttribute('role') || '',
          ariaLabel: el.getAttribute('aria-label') || '',
          name: el.getAttribute('name') || '',
          placeholder: el.getAttribute('placeholder') || '',
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100),
          href: el.getAttribute('href') || '',
        }));
    });

    const summary: DomInspectSummary = {
      url: page.url(),
      title: await page.title(),
      capturedAt: new Date().toISOString(),
      elements,
    };

    await fs.writeFile(domJsonPath, JSON.stringify(summary, null, 2), 'utf-8');
    return {
      screenshotPath,
      domJsonPath,
      elementCount: elements.length,
    };
  } finally {
    await context.close();
  }
}
