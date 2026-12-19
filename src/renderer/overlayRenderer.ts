import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Storyboard } from '../types/pipeline.js';
import {
  renderHeaderHtml,
  renderScene1HookHtml,
  renderScene2ExampleHtml,
  renderScene3TipHtml,
} from './overlayTemplates.js';

export interface RenderedOverlays {
  header: string;
  scene1: string;
  scene2: string;
  scene3: string;
}

export async function renderStoryboardOverlays(
  storyboard: Storyboard,
  jobDir: string,
): Promise<RenderedOverlays> {
  const overlaysDir = path.join(jobDir, 'overlays');
  await fs.mkdir(overlaysDir, { recursive: true });

  const outputs: RenderedOverlays = {
    header: path.join(overlaysDir, 'header.png'),
    scene1: path.join(overlaysDir, 'scene-1-hook.png'),
    scene2: path.join(overlaysDir, 'scene-2-example.png'),
    scene3: path.join(overlaysDir, 'scene-3-tip.png'),
  };

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1080, height: 1920 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const tasks: Array<{ html: string; outPath: string }> = [
      { html: renderHeaderHtml(storyboard), outPath: outputs.header },
      { html: renderScene1HookHtml(storyboard), outPath: outputs.scene1 },
      { html: renderScene2ExampleHtml(storyboard), outPath: outputs.scene2 },
      { html: renderScene3TipHtml(storyboard), outPath: outputs.scene3 },
    ];

    for (const task of tasks) {
      await page.setContent(task.html, { waitUntil: 'load' });
      await page.screenshot({
        path: task.outPath,
        omitBackground: true,
        type: 'png',
      });
    }

    await context.close();
  } finally {
    await browser.close();
  }

  return outputs;
}
