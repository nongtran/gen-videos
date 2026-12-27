import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { parseVideoProvider } from '../src/config.js';
import { probeMedia } from '../src/composer/ffprobe.js';
import { buildTemplateStoryboard } from '../src/planner/templatePlanner.js';
import { buildMfluxArgs, type GenerateImageParams, type GeneratedImageResult, type SceneImageGenerator } from '../src/media/imageGenerator.js';
import { buildStillImagePrompt, computeBaseSeed } from '../src/media/imagePromptBuilder.js';
import { buildKenBurnsFilter, selectMotionPresetForScene } from '../src/media/kenBurnsAnimator.js';
import { KenBurnsImageClipProvider } from '../src/media/imageClipProvider.js';
import type { EnrichedVocabItem } from '../src/types/vocab.js';

const execFileAsync = promisify(execFile);

const SAMPLE_VOCAB: EnrichedVocabItem = {
  id: 'v-test-invitation',
  word: 'invitation',
  ipa: '/ˌɪnvɪˈteɪʃn/',
  partOfSpeech: 'noun',
  meaningVi: 'lời mời',
  definitionEn: 'a written or verbal request inviting someone to go somewhere',
  example: 'Thank you for the invitation, but I am really tired.',
  exampleVi: 'Cảm ơn lời mời của bạn, nhưng tôi thực sự rất mệt.',
  usageTip: "Động từ đi kèm thường là 'accept' hoặc 'decline'.",
  level: 'B1',
  topic: 'Business Communication',
  source: 'Business Result',
  journeyId: 'journey-business',
  journeyTitle: 'Business Communication Essentials',
  storySetting: 'Barcelona creative studio',
  theme: 'sky',
  emoji: '🥂',
  sourceJsonFile: 'business.json',
};

class StubPngImageGenerator implements SceneImageGenerator {
  readonly providerName = 'local-image' as const;
  calls: GenerateImageParams[] = [];

  async generateImage(params: GenerateImageParams): Promise<GeneratedImageResult> {
    this.calls.push(params);
    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });
    const palette = ['0x0C4A6E', '0x1E1B4B', '0x064E3B'];
    const color = palette[(this.calls.length - 1) % palette.length]!;
    // Generate a real 720x1280 PNG with texture noise (> 4KB) so FFmpeg zoompan exercises real pixels
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=720x1280:d=1`,
      '-vf',
      'noise=alls=18:allf=u,vignette=PI/4',
      '-frames:v',
      '1',
      params.outputPath,
    ]);

    return {
      imagePath: params.outputPath,
      width: 720,
      height: 1280,
      seed: params.seed,
      model: 'stub:png',
    };
  }
}

describe('imagePromptBuilder, kenBurnsAnimator & config parsing', () => {
  it('computes deterministic positive seeds per vocabId', () => {
    const s1 = computeBaseSeed('v-work-life-bala-3-boundary');
    const s2 = computeBaseSeed('v-work-life-bala-3-boundary');
    const s3 = computeBaseSeed('v-business-resul-6-invitation');

    expect(s1).toBe(s2);
    expect(s1).toBeGreaterThan(0);
    expect(s1).not.toBe(s3);
  });

  it('strips video-only audio/motion directives and injects characterAnchor for pronouns', () => {
    const sb = buildTemplateStoryboard(SAMPLE_VOCAB);
    sb.characterAnchor = 'A 30-year-old woman in a sleek navy blazer in a sunlit Barcelona studio';
    sb.scenes[1].flowPrompt =
      'Vertical 9:16 medium shot. The same woman sits at her desk rubbing her eyes. Subtle ambient sounds of a quiet office and a deep sigh. Zero spoken dialogue, no lip-sync, no on-screen text, no watermarks.';

    const stillPrompt = buildStillImagePrompt(sb.scenes[1], sb);

    expect(stillPrompt).toContain('sleek navy blazer');
    expect(stillPrompt.toLowerCase()).not.toContain('ambient sound');
    expect(stillPrompt.toLowerCase()).not.toContain('spoken dialogue');
    expect(stillPrompt.toLowerCase()).not.toContain('lip-sync');
    expect(stillPrompt.toLowerCase()).toContain('9:16');
    expect(stillPrompt.toLowerCase()).toContain('zero text');
  });

  it('builds mflux CLI arguments for z-image-turbo and schnell models', () => {
    const zArgs = buildMfluxArgs(
      {
        localImageModel: 'z-image-turbo',
        localImageWidth: 720,
        localImageHeight: 1280,
        localImageSteps: 9,
        localImageQuantize: 4,
      },
      { prompt: 'hello', outputPath: '/tmp/out.png', seed: 42 },
    );
    expect(zArgs).not.toContain('--model');
    expect(zArgs).toContain('--quantize');
    expect(zArgs).toContain('4');
    expect(zArgs).toContain('/tmp/out.png');

    const sArgs = buildMfluxArgs(
      {
        localImageModel: 'schnell',
        localImageWidth: 720,
        localImageHeight: 1280,
        localImageSteps: 4,
        localImageQuantize: 8,
      },
      { prompt: 'hello', outputPath: '/tmp/out2.png', seed: 99 },
    );
    expect(sArgs.slice(0, 2)).toEqual(['--model', 'schnell']);
  });

  it('builds jitter-free 2x Lanczos Ken Burns filter strings for all 4 presets', () => {
    for (const preset of ['dolly-in', 'pan-right', 'pan-left', 'pull-back'] as const) {
      const filter = buildKenBurnsFilter(preset, 8, 30);
      expect(filter).toContain('scale=2160:3840');
      expect(filter).toContain('flags=lanczos');
      expect(filter).toContain('s=1080x1920');
      expect(filter).toContain('d=240');
      expect(filter).toContain('fps=30');
    }

    expect(selectMotionPresetForScene(1, 10)).toBe('dolly-in');
    expect(selectMotionPresetForScene(2, 10)).toBe('pan-right');
    expect(selectMotionPresetForScene(2, 11)).toBe('pan-left');
    expect(selectMotionPresetForScene(3, 10)).toBe('pull-back');
  });

  it('parses video provider aliases and rejects unknown providers', () => {
    expect(parseVideoProvider(undefined)).toBe('stickman');
    expect(parseVideoProvider('stick')).toBe('stickman');
    expect(parseVideoProvider('local')).toBe('local-image');
    expect(parseVideoProvider('flow')).toBe('google-flow');
    expect(parseVideoProvider('gemini-image')).toBe('gemini-image');
    expect(parseVideoProvider('mock')).toBe('mock');
    expect(() => parseVideoProvider('unknown-provider')).toThrow(/Invalid video provider/);
  });
});

describe('KenBurnsImageClipProvider integration & 2-level checkpointing', () => {
  let tmpDir = '';

  afterAll(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates 3 1080x1920 Ken Burns clips and reuses cached clips & images on resume', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-kb-test-'));
    const storyboard = buildTemplateStoryboard(SAMPLE_VOCAB);
    // Keep clipTrimDurationSec small so the test finishes fast while exercising full FFmpeg encode
    storyboard.scenes[0].clipTrimDurationSec = 2.0;
    storyboard.scenes[1].clipTrimDurationSec = 2.0;
    storyboard.scenes[2].clipTrimDurationSec = 2.0;

    const stubGen = new StubPngImageGenerator();
    const provider = new KenBurnsImageClipProvider(stubGen);

    const completedIndices: number[] = [];
    const clips = await provider.generateClips(storyboard, tmpDir, undefined, {
      onSceneCompleted: (artifact) => {
        completedIndices.push(artifact.sceneIndex);
      },
    });

    expect(stubGen.calls).toHaveLength(3);
    expect(completedIndices).toEqual([1, 2, 3]);
    // Scene 2 and 3 receive Scene 1's image as visual reference
    expect(stubGen.calls[0]!.referenceImagePath).toBeUndefined();
    expect(stubGen.calls[1]!.referenceImagePath).toBe(clips[0].imagePath);
    expect(stubGen.calls[2]!.referenceImagePath).toBe(clips[0].imagePath);

    for (const clip of clips) {
      expect(clip.status).toBe('completed');
      expect(clip.provider).toBe('local-image');
      expect(clip.filePath).toBeTruthy();
      expect(clip.imagePath).toBeTruthy();
      expect(clip.motionPreset).toBeTruthy();

      const probed = await probeMedia(clip.filePath!);
      expect(probed.hasVideo).toBe(true);
      expect(probed.width).toBe(1080);
      expect(probed.height).toBe(1920);
      expect(probed.durationSec).toBeGreaterThanOrEqual(7.5);
    }

    // Resume Level 1: passing existing clips should make 0 new image calls
    await provider.generateClips(storyboard, tmpDir, clips);
    expect(stubGen.calls).toHaveLength(3);

    // Resume Level 2: delete Scene 2 MP4 clip only -> should reuse Scene 2 PNG without calling generator again
    await fs.rm(clips[1].filePath!, { force: true });
    const resumed = await provider.generateClips(storyboard, tmpDir, clips);
    expect(stubGen.calls).toHaveLength(3);
    expect((await probeMedia(resumed[1].filePath!)).hasVideo).toBe(true);
  }, 60_000);
});
