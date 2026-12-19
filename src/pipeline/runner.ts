import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type {
  ClipProviderType,
  JobState,
  PublishVisibility,
  Storyboard,
  YouTubeMetadata,
} from '../types/pipeline.js';
import { createStoryboard, saveStoryboardArtifacts } from '../planner/storyboardPlanner.js';
import { GoogleFlowDriver, MockFlowDriver, type VideoClipProvider } from '../flow/flowDriver.js';
import {
  GeminiApiImageGenerator,
  MfluxLocalImageGenerator,
} from '../media/imageGenerator.js';
import { KenBurnsImageClipProvider } from '../media/imageClipProvider.js';
import { generateStoryboardTts } from '../tts/ttsGenerator.js';
import { renderStoryboardOverlays } from '../renderer/overlayRenderer.js';
import { composeShortVideo } from '../composer/ffmpegComposer.js';
import { ScheduleLedgerStore } from '../publisher/scheduleLedger.js';
import { YouTubeStudioPublisher } from '../publisher/youtubeStudioPublisher.js';
import {
  archivePublishedJobDir,
  createInitialJobState,
  getJobDir,
  loadJobState,
  resolveExistingJob,
  saveJobState,
} from './stateStore.js';

export interface GenerateJobOptions {
  videoProvider?: ClipProviderType;
  mockFlow?: boolean;
  mockTts?: boolean;
  useGeminiPrompts?: boolean;
  force?: boolean;
  publish?: boolean;
  visibility?: PublishVisibility;
  scheduleAt?: string;
  dryRunPublish?: boolean;
}

export function createVideoClipProvider(
  config: AppConfig,
  options: Pick<GenerateJobOptions, 'mockFlow' | 'videoProvider'> = {},
): { provider: VideoClipProvider; providerType: ClipProviderType; label: string } {
  const providerType: ClipProviderType = options.mockFlow
    ? 'mock'
    : (options.videoProvider ?? config.videoProvider);

  switch (providerType) {
    case 'local-image':
      return {
        provider: new KenBurnsImageClipProvider(new MfluxLocalImageGenerator(config), config),
        providerType,
        label: `Local AI Image (${config.localImageModel} q${config.localImageQuantize}) + Ken Burns FFmpeg`,
      };
    case 'gemini-image':
      return {
        provider: new KenBurnsImageClipProvider(new GeminiApiImageGenerator(config), config),
        providerType,
        label: `Gemini Image API (${config.geminiImageModel}) + Ken Burns FFmpeg`,
      };
    case 'google-flow':
      return {
        provider: new GoogleFlowDriver(config),
        providerType,
        label: 'Google Flow',
      };
    case 'mock':
      return {
        provider: new MockFlowDriver(),
        providerType,
        label: 'MockFlowDriver',
      };
  }
}

export interface PublishJobOptions {
  visibility?: PublishVisibility;
  scheduleAt?: string;
  dryRun?: boolean;
  force?: boolean;
}

export async function planSingleVocab(
  vocab: EnrichedVocabItem,
  config: AppConfig,
  options: { useGeminiPrompts?: boolean } = {},
): Promise<{ storyboard: Storyboard; jobDir: string; state: JobState }> {
  const jobDir = getJobDir(config.outputDir, vocab.id);
  const existing = await loadJobState(jobDir);
  const state = existing ?? createInitialJobState(vocab.id, vocab.word);

  const storyboard = await createStoryboard(vocab, config, {
    useGemini: options.useGeminiPrompts ?? true,
  });
  const saved = await saveStoryboardArtifacts(storyboard, jobDir);

  state.storyboardPath = saved.storyboardPath;
  state.metadataPath = saved.metadataPath;
  if (state.status === 'failed') {
    state.status = 'planned';
  }
  await saveJobState(jobDir, state);

  return { storyboard, jobDir, state };
}

export async function runGenerateJob(
  vocab: EnrichedVocabItem,
  config: AppConfig,
  options: GenerateJobOptions = {},
): Promise<JobState> {
  const resolved = await resolveExistingJob(config.outputDir, vocab.id);
  const jobDir = resolved?.jobDir ?? getJobDir(config.outputDir, vocab.id);
  const existingState = resolved?.state ?? null;

  const alreadyComposed =
    existingState &&
    (existingState.status === 'composed' || existingState.status === 'published') &&
    Boolean(existingState.finalVideoPath);

  if (!options.force && alreadyComposed && existingState.finalVideoPath) {
    try {
      await fs.access(existingState.finalVideoPath);
      if (options.publish && existingState.youtube.status !== 'published') {
        console.log(`[resume-publish] ${vocab.word} (${vocab.id}) already composed; publishing to YouTube...`);
        return runPublishJob(vocab.id, config, {
          visibility: options.visibility ?? 'schedule',
          scheduleAt: options.scheduleAt,
          dryRun: options.dryRunPublish,
          force: options.force,
        });
      }
      console.log(
        `[skip] ${vocab.word} (${vocab.id}) already ${existingState.status} at ${existingState.finalVideoPath}`,
      );
      return existingState;
    } catch {
      // Missing final file, continue
    }
  }

  console.log(`\n=== [${vocab.level}] ${vocab.word} (${vocab.id}) ===`);

  // 1. Plan storyboard (re-use existing storyboard.json unless --force)
  let storyboard: Storyboard;
  let state = existingState ?? createInitialJobState(vocab.id, vocab.word);
  const storyboardFile = path.join(jobDir, 'storyboard.json');

  if (!options.force) {
    try {
      const raw = await fs.readFile(storyboardFile, 'utf-8');
      storyboard = JSON.parse(raw) as Storyboard;
    } catch {
      const planned = await planSingleVocab(vocab, config, {
        useGeminiPrompts: options.useGeminiPrompts,
      });
      storyboard = planned.storyboard;
      state = planned.state;
    }
  } else {
    const planned = await planSingleVocab(vocab, config, {
      useGeminiPrompts: options.useGeminiPrompts,
    });
    storyboard = planned.storyboard;
    state = planned.state;
  }

  state.status = 'in_progress';
  state.lastError = undefined;
  await saveJobState(jobDir, state);

  try {
    // 2. Generate 3 vertical 9:16 video clips via configured VideoClipProvider
    const { provider, label } = createVideoClipProvider(config, {
      mockFlow: options.mockFlow,
      videoProvider: options.videoProvider,
    });

    console.log(`[stage 2/5] Generating 3 vertical clips via ${label}...`);
    const clips = await provider.generateClips(
      storyboard,
      jobDir,
      options.force ? undefined : state.clips,
      {
        onSceneCompleted: async (clipArtifact) => {
          state.clips[clipArtifact.sceneIndex - 1] = clipArtifact;
          await saveJobState(jobDir, state);
          console.log(
            `  ✓ Scene ${clipArtifact.sceneIndex} saved (${clipArtifact.durationSec?.toFixed(2)}s)`,
          );
        },
      },
    );
    state.clips = clips;
    await saveJobState(jobDir, state);

    // 3. Generate US English TTS voiceovers
    console.log(
      `[stage 3/5] Generating US English TTS (provider=${options.mockTts ? 'mock-sine' : config.ttsProvider})...`,
    );
    const tts = await generateStoryboardTts(
      storyboard,
      jobDir,
      {
        provider: config.ttsProvider,
        voice: config.ttsVoice,
        macVoice: config.ttsMacVoice,
        baseRate: config.ttsRate,
        geminiApiKey: config.geminiApiKey,
        useMock: options.mockTts,
      },
      options.force ? undefined : state.tts,
    );
    state.tts = tts;
    await saveJobState(jobDir, state);
    for (const t of tts) {
      console.log(`  ✓ TTS Scene ${t.sceneIndex} (${t.durationSec?.toFixed(2)}s, rate=${t.rateUsed})`);
    }

    // 4. Render 4 transparent RGBA PNG overlays via Chromium
    console.log('[stage 4/5] Rendering 1080x1920 RGBA overlays...');
    const overlays = await renderStoryboardOverlays(storyboard, jobDir);
    state.overlayPaths = overlays;
    await saveJobState(jobDir, state);

    // 5. Compose exact 20s vertical video via FFmpeg
    console.log('[stage 5/5] Composing 20.0s 9:16 final.mp4 via FFmpeg...');
    const finalVideoPath = path.join(jobDir, 'final.mp4');
    const composed = await composeShortVideo({
      storyboard,
      clips,
      tts,
      overlays,
      outputPath: finalVideoPath,
    });

    state.finalVideoPath = composed.outputPath;
    state.finalDurationSec = composed.durationSec;
    state.status = 'composed';
    await saveJobState(jobDir, state);
    console.log(
      `✓ Done: ${composed.outputPath} (${composed.width}x${composed.height}, ${composed.durationSec.toFixed(2)}s)`,
    );

    // 6. Optional YouTube Studio Auto-Publish
    if (options.publish) {
      state = await runPublishJob(vocab.id, config, {
        visibility: options.visibility ?? 'schedule',
        scheduleAt: options.scheduleAt,
        dryRun: options.dryRunPublish,
        force: options.force,
      });
    }

    return state;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    state.status = 'failed';
    state.lastError = message;
    await saveJobState(jobDir, state);
    throw err;
  }
}

export async function runComposeOnlyJob(
  vocabId: string,
  config: AppConfig,
  options: { mockTts?: boolean; forceTts?: boolean } = {},
): Promise<JobState> {
  const resolved = await resolveExistingJob(config.outputDir, vocabId);
  if (!resolved) {
    throw new Error(`No existing job state found for "${vocabId}" in ${config.outputDir}`);
  }
  const { jobDir, state } = resolved;

  const storyboardRaw = await fs.readFile(path.join(jobDir, 'storyboard.json'), 'utf-8');
  const storyboard = JSON.parse(storyboardRaw) as Storyboard;

  const tts = await generateStoryboardTts(
    storyboard,
    jobDir,
    {
      provider: config.ttsProvider,
      voice: config.ttsVoice,
      macVoice: config.ttsMacVoice,
      baseRate: config.ttsRate,
      geminiApiKey: config.geminiApiKey,
      useMock: options.mockTts,
    },
    options.forceTts ? undefined : state.tts,
  );
  state.tts = tts;

  const overlays = await renderStoryboardOverlays(storyboard, jobDir);
  state.overlayPaths = overlays;

  const finalVideoPath = path.join(jobDir, 'final.mp4');
  const composed = await composeShortVideo({
    storyboard,
    clips: state.clips,
    tts,
    overlays,
    outputPath: finalVideoPath,
  });

  state.finalVideoPath = composed.outputPath;
  state.finalDurationSec = composed.durationSec;
  state.status = 'composed';
  await saveJobState(jobDir, state);

  console.log(
    `✓ Re-composed: ${composed.outputPath} (${composed.width}x${composed.height}, ${composed.durationSec.toFixed(2)}s)`,
  );
  return state;
}

export async function runPublishJob(
  vocabId: string,
  config: AppConfig,
  options: PublishJobOptions = {},
): Promise<JobState> {
  const resolved = await resolveExistingJob(config.outputDir, vocabId);
  if (!resolved || !resolved.state.finalVideoPath) {
    throw new Error(`No composed final.mp4 found for "${vocabId}". Run \`generate\` first.`);
  }
  const { jobDir, state, isArchived } = resolved;
  const videoPath = resolved.state.finalVideoPath;

  if (state.youtube.status === 'published' && !options.force && !options.dryRun) {
    console.log(
      `[youtube][skip] ${state.word} (${vocabId}) already published (${state.youtube.videoUrl ?? 'scheduled'}). Use --force to re-upload.`,
    );
    return state;
  }

  const metadataRaw = await fs.readFile(path.join(jobDir, 'metadata.json'), 'utf-8');
  const metadata = JSON.parse(metadataRaw) as YouTubeMetadata;

  const visibility = options.visibility ?? 'schedule';
  const ledgerStore = new ScheduleLedgerStore(
    config.outputDir,
    config.youtubeScheduleTimezone,
    config.youtubeScheduleTimes,
  );

  const scheduleSlot =
    visibility === 'schedule' ? await ledgerStore.previewNextSlot(options.scheduleAt) : undefined;

  const publisher = new YouTubeStudioPublisher(config);
  const result = await publisher.publish({
    videoPath,
    metadata,
    visibility,
    scheduleSlot,
    dryRun: options.dryRun,
  });

  if (!options.dryRun) {
    state.youtube = result;
    let finalState = state;
    if (result.status === 'published') {
      state.status = 'published';
      if (scheduleSlot) {
        await ledgerStore.recordPublishedSlot(vocabId, state.word, scheduleSlot, result.videoUrl);
      }
      if (!isArchived) {
        const archived = await archivePublishedJobDir(config.outputDir, vocabId, state);
        finalState = archived.updatedState;
        console.log(`  ↳ Archived to ${archived.archivedDir}`);
      } else {
        await saveJobState(jobDir, state);
      }
    } else {
      await saveJobState(jobDir, state);
    }
    console.log(
      `✓ YouTube Studio ${visibility}: ${finalState.word} -> ${result.videoUrl ?? '(URL pending)'}${
        scheduleSlot ? ` @ ${scheduleSlot.localDate} ${scheduleSlot.localTime} ${scheduleSlot.timezone}` : ''
      }`,
    );
    return finalState;
  }

  return state;
}
