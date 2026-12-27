import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type {
  ClipArtifact,
  ClipProviderType,
  ContentFormat,
  JobState,
  PublishPlatform,
  PublishVisibility,
  Storyboard,
  TtsArtifact,
  YouTubeMetadata,
} from '../types/pipeline.js';
import { ALL_PUBLISH_PLATFORMS } from '../types/pipeline.js';
import { createStoryboard, saveStoryboardArtifacts } from '../planner/storyboardPlanner.js';
import { openPersistentChrome } from '../flow/browserSession.js';
import { GoogleFlowDriver, MockFlowDriver, type VideoClipProvider } from '../flow/flowDriver.js';
import {
  GeminiApiImageGenerator,
  MfluxLocalImageGenerator,
} from '../media/imageGenerator.js';
import { KenBurnsImageClipProvider } from '../media/imageClipProvider.js';
import { generateStoryboardTts } from '../tts/ttsGenerator.js';
import { renderStoryboardOverlays } from '../renderer/overlayRenderer.js';
import { composeShortVideo } from '../composer/ffmpegComposer.js';
import { createPlatformLedgerStore, type ComputedSlot } from '../publisher/scheduleLedger.js';
import { YouTubeStudioPublisher } from '../publisher/youtubeStudioPublisher.js';
import { FacebookReelsPublisher } from '../publisher/facebookReelsPublisher.js';
import { TikTokStudioPublisher } from '../publisher/tiktokStudioPublisher.js';
import {
  archivePublishedJobDir,
  createInitialJobState,
  getConversationsRootDir,
  getJobDir,
  getPlatformPublishState,
  getProducedRootDir,
  loadJobState,
  resolveExistingJob,
  saveJobState,
} from './stateStore.js';
import { updateSummaryFile } from './summaryReport.js';

async function safeRefreshSummary(config: AppConfig): Promise<void> {
  try {
    const { summaryPath } = await updateSummaryFile(config);
    console.log(`  ↳ Updated summary: ${summaryPath}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[warn] Failed to update summary file: ${message}`);
  }
}

export interface GenerateJobOptions {
  videoProvider?: ClipProviderType;
  mockFlow?: boolean;
  mockTts?: boolean;
  useGeminiPrompts?: boolean;
  force?: boolean;
  publish?: boolean;
  platforms?: PublishPlatform[];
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
    case 'stickman':
      throw new Error(
        'Stickman provider runs through the default Python + Node Canvas pipeline. Omit --engine node to use --provider stickman.',
      );
  }
}

export interface PublishJobOptions {
  platforms?: PublishPlatform[];
  visibility?: PublishVisibility;
  scheduleAt?: string;
  dryRun?: boolean;
  force?: boolean;
  contentFormat?: ContentFormat;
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
      const targetPlatforms = options.platforms ?? [...ALL_PUBLISH_PLATFORMS];
      const hasPendingPlatform = targetPlatforms.some(
        (p) => getPlatformPublishState(existingState, p).status !== 'published',
      );
      if (options.publish && hasPendingPlatform) {
        console.log(
          `[resume-publish] ${vocab.word} (${vocab.id}) already composed; publishing to ${targetPlatforms.join(', ')}...`,
        );
        return runPublishJob(vocab.id, config, {
          platforms: targetPlatforms,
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
      options.force ? undefined : (state.clips as [ClipArtifact, ClipArtifact, ClipArtifact]),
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
      `[stage 3/5] Generating US English TTS (provider=${options.mockTts ? 'mock-sine' : config.ttsProvider}, speed=${config.ttsSpeed}x)...`,
    );
    const tts = await generateStoryboardTts(
      storyboard,
      jobDir,
      {
        provider: config.ttsProvider,
        kokoroVoice: config.ttsKokoroVoice,
        kokoroDtype: config.ttsKokoroDtype,
        speed: config.ttsSpeed,
        voice: config.ttsVoice,
        macVoice: config.ttsMacVoice,
        macWpm: config.ttsMacWpm,
        baseRate: config.ttsRate,
        geminiApiKey: config.geminiApiKey,
        useMock: options.mockTts,
      },
      options.force ? undefined : (state.tts as [TtsArtifact, TtsArtifact, TtsArtifact]),
    );
    state.tts = tts;
    await saveJobState(jobDir, state);
    for (const t of tts) {
      console.log(
        `  ✓ TTS Scene ${t.sceneIndex} (${t.durationSec?.toFixed(2)}s, voice=${t.voice}, rate=${t.rateUsed})`,
      );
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
    await safeRefreshSummary(config);

    // 6. Optional Multi-Platform Auto-Publish (YouTube / Facebook / TikTok)
    if (options.publish) {
      state = await runPublishJob(vocab.id, config, {
        platforms: options.platforms ?? [...ALL_PUBLISH_PLATFORMS],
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
      kokoroVoice: config.ttsKokoroVoice,
      kokoroDtype: config.ttsKokoroDtype,
      speed: config.ttsSpeed,
      voice: config.ttsVoice,
      macVoice: config.ttsMacVoice,
      macWpm: config.ttsMacWpm,
      baseRate: config.ttsRate,
      geminiApiKey: config.geminiApiKey,
      useMock: options.mockTts,
    },
    options.forceTts ? undefined : (state.tts as [TtsArtifact, TtsArtifact, TtsArtifact]),
  );
  state.tts = tts;
  for (const t of tts) {
    console.log(
      `  ✓ TTS Scene ${t.sceneIndex} (${t.durationSec?.toFixed(2)}s, voice=${t.voice}, rate=${t.rateUsed})`,
    );
  }

  const overlays = await renderStoryboardOverlays(storyboard, jobDir);
  state.overlayPaths = overlays;

  const finalVideoPath = path.join(jobDir, 'final.mp4');
  const composed = await composeShortVideo({
    storyboard,
    clips: state.clips as [ClipArtifact, ClipArtifact, ClipArtifact],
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
  await safeRefreshSummary(config);
  return state;
}

export async function runProducedFlowClipsJob(
  producedId: string,
  config: AppConfig,
  options: { force?: boolean } = {},
): Promise<JobState> {
  const producedRoot = getProducedRootDir(config.outputDir);
  const resolved = await resolveExistingJob(producedRoot, producedId);
  if (!resolved) {
    throw new Error(`No planned produced job found for "${producedId}" in ${producedRoot}`);
  }
  const { jobDir, state } = resolved;
  const storyboardRaw = await fs.readFile(path.join(jobDir, 'storyboard.json'), 'utf-8');
  const storyboard = JSON.parse(storyboardRaw) as {
    scenes: Array<{ sceneIndex: number; flowPrompt: string }>;
  };

  state.status = 'in_progress';
  state.lastError = undefined;
  await saveJobState(jobDir, state);

  const driver = new GoogleFlowDriver(config);
  const clips = await driver.generateClipsForPrompts(
    storyboard.scenes,
    jobDir,
    options.force ? undefined : state.clips,
    {
      onSceneCompleted: async (clipArtifact) => {
        const idx = clipArtifact.sceneIndex - 1;
        state.clips[idx] = clipArtifact;
        await saveJobState(jobDir, state);
        console.log(
          `  ✓ [flow] Scene ${clipArtifact.sceneIndex} saved (${clipArtifact.durationSec?.toFixed(2)}s)`,
        );
      },
    },
  );
  state.clips = clips;
  await saveJobState(jobDir, state);
  return state;
}

export async function runPublishJob(
  vocabId: string,
  config: AppConfig,
  options: PublishJobOptions = {},
): Promise<JobState> {
  const isProduced =
    options.contentFormat === 'produced' || vocabId.startsWith('prod-');
  const isConversation =
    !isProduced &&
    (options.contentFormat === 'daily-conversation' || vocabId.startsWith('conv-'));
  const jobsRootDir = isProduced
    ? getProducedRootDir(config.outputDir)
    : isConversation
      ? getConversationsRootDir(config.outputDir)
      : config.outputDir;
  const contentFormat: ContentFormat = isProduced
    ? 'produced'
    : isConversation
      ? 'daily-conversation'
      : 'vocab';

  const resolved = await resolveExistingJob(jobsRootDir, vocabId);
  if (!resolved || !resolved.state.finalVideoPath) {
    const hintCmd = isProduced
      ? 'produce generate'
      : isConversation
        ? 'conversation generate'
        : 'generate';
    throw new Error(
      `No composed final.mp4 found for "${vocabId}". Run \`${hintCmd}\` first.`,
    );
  }
  let currentJobDir = resolved.jobDir;
  let currentState = resolved.state;
  let isArchived = resolved.isArchived;
  let videoPath = resolved.state.finalVideoPath;

  const requestedPlatforms =
    options.platforms && options.platforms.length > 0
      ? options.platforms
      : [...ALL_PUBLISH_PLATFORMS];

  const pendingPlatforms: PublishPlatform[] = [];
  for (const platform of requestedPlatforms) {
    const existing = getPlatformPublishState(currentState, platform);
    if (existing.status === 'published' && !options.force && !options.dryRun) {
      console.log(
        `[${platform}][skip] ${currentState.word} (${vocabId}) already published (${existing.videoUrl ?? 'scheduled'}). Use --force to re-upload.`,
      );
    } else {
      pendingPlatforms.push(platform);
    }
  }

  if (pendingPlatforms.length === 0) {
    return currentState;
  }

  const metadataRaw = await fs.readFile(path.join(currentJobDir, 'metadata.json'), 'utf-8');
  const metadata = JSON.parse(metadataRaw) as YouTubeMetadata;
  const visibility = options.visibility ?? 'schedule';

  // Compute slots up-front so horizon errors (e.g. TikTok 10d / Facebook 29d) fail fast before opening Chrome
  const slotByPlatform = new Map<PublishPlatform, ComputedSlot | undefined>();
  const ledgerByPlatform = new Map<PublishPlatform, ReturnType<typeof createPlatformLedgerStore>>();

  const platformErrors: Array<{ platform: PublishPlatform; error: string }> = [];
  const runnablePlatforms: PublishPlatform[] = [];

  const getDailyTimesOverride = (platform: PublishPlatform): string[] | undefined => {
    if (isProduced) {
      if (platform === 'youtube') return config.prodYoutubeScheduleTimes;
      if (platform === 'facebook') return config.prodFacebookScheduleTimes;
      return config.prodTiktokScheduleTimes;
    }
    if (!isConversation) return undefined;
    if (platform === 'youtube') return config.convYoutubeScheduleTimes;
    if (platform === 'facebook') return config.convFacebookScheduleTimes;
    return config.convTiktokScheduleTimes;
  };

  for (const platform of pendingPlatforms) {
    const ledgerStore = createPlatformLedgerStore(platform, config, {
      dailyTimesOverride: getDailyTimesOverride(platform),
    });
    ledgerByPlatform.set(platform, ledgerStore);
    if (visibility === 'schedule') {
      try {
        const slot = await ledgerStore.previewNextSlot(options.scheduleAt);
        slotByPlatform.set(platform, slot);
        runnablePlatforms.push(platform);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        platformErrors.push({ platform, error: msg });
        console.error(`[${platform}][error] ${currentState.word} (${vocabId}): ${msg}`);
      }
    } else {
      slotByPlatform.set(platform, undefined);
      runnablePlatforms.push(platform);
    }
  }

  if (runnablePlatforms.length === 0) {
    if (platformErrors.length > 0) {
      throw new Error(
        platformErrors.map((e) => `[${e.platform}] ${e.error}`).join(' | '),
      );
    }
    return currentState;
  }

  const sharedContext = options.dryRun
    ? undefined
    : await openPersistentChrome(config.chromeProfileDir);

  let anyPublished = false;

  try {
    for (const platform of runnablePlatforms) {
      const scheduleSlot = slotByPlatform.get(platform);
      const ledgerStore = ledgerByPlatform.get(platform)!;

      try {
        if (platform === 'youtube') {
          const publisher = new YouTubeStudioPublisher(config, sharedContext);
          const result = await publisher.publish({
            videoPath,
            metadata,
            visibility,
            scheduleSlot,
            dryRun: options.dryRun,
          });

          if (!options.dryRun) {
            currentState.youtube = result;
            if (result.status === 'published') {
              anyPublished = true;
              currentState.status = 'published';
              if (scheduleSlot) {
                await ledgerStore.recordPublishedSlot(
                  vocabId,
                  currentState.word,
                  scheduleSlot,
                  result.videoUrl,
                  contentFormat,
                );
              }
              if (!isArchived) {
                const archived = await archivePublishedJobDir(
                  jobsRootDir,
                  vocabId,
                  currentState,
                );
                currentJobDir = archived.archivedDir;
                currentState = archived.updatedState;
                videoPath = currentState.finalVideoPath ?? videoPath;
                isArchived = true;
                console.log(`  ↳ Archived to ${archived.archivedDir}`);
              } else {
                await saveJobState(currentJobDir, currentState);
              }
            } else {
              await saveJobState(currentJobDir, currentState);
            }
            console.log(
              `✓ YouTube Studio ${visibility}: ${currentState.word} -> ${result.videoUrl ?? '(URL pending)'}${
                scheduleSlot
                  ? ` @ ${scheduleSlot.localDate} ${scheduleSlot.localTime} ${scheduleSlot.timezone}`
                  : ''
              }`,
            );
          }
        } else if (platform === 'facebook') {
          const publisher = new FacebookReelsPublisher(config, sharedContext);
          const result = await publisher.publish({
            videoPath,
            metadata,
            visibility,
            scheduleSlot,
            dryRun: options.dryRun,
          });

          if (!options.dryRun) {
            currentState.facebook = result;
            if (result.status === 'published') {
              anyPublished = true;
              if (scheduleSlot) {
                await ledgerStore.recordPublishedSlot(
                  vocabId,
                  currentState.word,
                  scheduleSlot,
                  result.videoUrl,
                  contentFormat,
                );
              }
            }
            await saveJobState(currentJobDir, currentState);
            console.log(
              `✓ Facebook Reels ${visibility}: ${currentState.word} -> ${result.videoUrl ?? config.facebookPageUrl}${
                scheduleSlot
                  ? ` @ ${scheduleSlot.localDate} ${scheduleSlot.localTime} ${scheduleSlot.timezone}`
                  : ''
              }`,
            );
          }
        } else if (platform === 'tiktok') {
          const publisher = new TikTokStudioPublisher(config, sharedContext);
          const result = await publisher.publish({
            videoPath,
            metadata,
            visibility,
            scheduleSlot,
            dryRun: options.dryRun,
          });

          if (!options.dryRun) {
            currentState.tiktok = result;
            if (result.status === 'published') {
              anyPublished = true;
              if (scheduleSlot) {
                await ledgerStore.recordPublishedSlot(
                  vocabId,
                  currentState.word,
                  scheduleSlot,
                  result.videoUrl,
                  contentFormat,
                );
              }
            }
            await saveJobState(currentJobDir, currentState);
            console.log(
              `✓ TikTok Studio ${visibility}: ${currentState.word} -> ${result.videoUrl ?? config.tiktokChannelUrl}${
                scheduleSlot
                  ? ` @ ${scheduleSlot.localDate} ${scheduleSlot.localTime} ${scheduleSlot.timezone}`
                  : ''
              }`,
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        platformErrors.push({ platform, error: msg });
        console.error(`[${platform}][error] Failed publishing ${currentState.word} (${vocabId}): ${msg}`);
        if (!options.dryRun) {
          const failedState = {
            ...getPlatformPublishState(currentState, platform),
            status: 'failed' as const,
            error: msg,
          };
          if (platform === 'youtube') {
            currentState.youtube = failedState;
          } else {
            currentState[platform] = failedState;
          }
          await saveJobState(currentJobDir, currentState);
        }
      }
    }
  } finally {
    if (sharedContext) {
      await sharedContext.close();
    }
  }

  if (!options.dryRun && anyPublished) {
    await safeRefreshSummary(config);
  }

  if (platformErrors.length > 0) {
    throw new Error(
      platformErrors.map((e) => `[${e.platform}] ${e.error}`).join(' | '),
    );
  }

  return currentState;
}
