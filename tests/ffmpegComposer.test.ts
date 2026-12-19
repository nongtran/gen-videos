import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTemplateStoryboard } from '../src/planner/templatePlanner.js';
import { MockFlowDriver } from '../src/flow/flowDriver.js';
import { generateStoryboardTts } from '../src/tts/ttsGenerator.js';
import { renderStoryboardOverlays } from '../src/renderer/overlayRenderer.js';
import { composeShortVideo } from '../src/composer/ffmpegComposer.js';
import { probeMedia } from '../src/composer/ffprobe.js';
import type { EnrichedVocabItem } from '../src/types/vocab.js';

const SAMPLE_VOCAB: EnrichedVocabItem = {
  id: 'v-test-boundary',
  word: 'boundary',
  ipa: '/ˈbaʊndri/',
  partOfSpeech: 'noun',
  meaningVi: 'Giới hạn, ranh giới',
  definitionEn: 'A clear limit between professional work and personal life.',
  example: 'Setting clear boundaries is essential for personal peace.',
  exampleVi: 'Thiết lập ranh giới rõ ràng là điều cần thiết cho sự bình yên cá nhân.',
  usageTip: "Thường dùng trong cụm 'set boundaries'.",
  level: 'B2',
  topic: 'Work-Life Balance',
  source: 'Work-Life Balance',
  journeyId: 'journey-work-life-balance',
  journeyTitle: 'Mastering Work-Life Balance Harmony',
  storySetting: 'Office sunset discussion',
  theme: 'amber',
  emoji: '⚖️',
  sourceJsonFile: 'work-life-balance.json',
};

describe('ffmpegComposer end-to-end integration', () => {
  let tmpDir = '';

  afterAll(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('composes a valid 1080x1920 20.0s H.264 + AAC short video with real Chromium PNG overlays', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-test-'));
    const storyboard = buildTemplateStoryboard(SAMPLE_VOCAB);

    const mockFlow = new MockFlowDriver();
    const clips = await mockFlow.generateClips(storyboard, tmpDir);

    const tts = await generateStoryboardTts(storyboard, tmpDir, {
      voice: 'mock',
      baseRate: '+0%',
      useMock: true,
    });

    const overlays = await renderStoryboardOverlays(storyboard, tmpDir);
    const outPath = path.join(tmpDir, 'final.mp4');

    const result = await composeShortVideo({
      storyboard,
      clips,
      tts,
      overlays,
      outputPath: outPath,
    });

    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.hasAudio).toBe(true);
    expect(result.durationSec).toBeGreaterThanOrEqual(19.85);
    expect(result.durationSec).toBeLessThanOrEqual(20.15);

    const probed = await probeMedia(outPath);
    expect(probed.videoCodec).toBe('h264');
    expect(probed.audioCodec).toBe('aac');
  }, 60_000);
});
