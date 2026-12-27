#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { Command } from 'commander';
import {
  loadConfig,
  parsePublishPlatforms,
  parseStickmanBgMode,
  parseTtsProvider,
  parseTtsSpeed,
  parseVideoProvider,
  parseVisualStyle,
} from './config.js';
import { CEFRLevelSchema, type CEFRLevel } from './types/vocab.js';
import type { PublishVisibility } from './types/pipeline.js';
import { filterVocab, loadAllVocab } from './loader/vocabLoader.js';
import { runAuthSession, runInspectPage } from './flow/browserSession.js';
import { loadFlowSelectors } from './flow/flowDriver.js';
import { checkLocalImageEnvironment } from './media/imageGenerator.js';
import { synthesizePreviewTts } from './tts/ttsGenerator.js';
import { loadYouTubeSelectors } from './publisher/youtubeStudioPublisher.js';
import { loadFacebookSelectors } from './publisher/facebookReelsPublisher.js';
import { loadTikTokSelectors } from './publisher/tiktokStudioPublisher.js';
import {
  planSingleVocab,
  runComposeOnlyJob,
  runGenerateJob,
  runProducedFlowClipsJob,
  runPublishJob,
} from './pipeline/runner.js';
import {
  parseVideoEngine,
  runPythonCompose,
  runPythonConversationCommand,
  runPythonGenerateBatch,
  runPythonProduceCommand,
  shouldUsePythonEngine,
} from './pipeline/pythonBridge.js';
import {
  getConversationsRootDir,
  getProducedRootDir,
  listReadyToPublishJobIds,
  loadJobState,
} from './pipeline/stateStore.js';
import { updateSummaryFile } from './pipeline/summaryReport.js';

function parseLevel(val?: string): CEFRLevel | undefined {
  if (!val) return undefined;
  const upper = val.toUpperCase();
  const parsed = CEFRLevelSchema.safeParse(upper);
  if (!parsed.success) {
    throw new Error(`Invalid CEFR level "${val}". Allowed: A1, A2, B1, B2, C1.`);
  }
  return parsed.data;
}

function parseVisibility(val?: string): PublishVisibility {
  const v = (val ?? 'schedule').toLowerCase();
  if (v === 'schedule' || v === 'private' || v === 'unlisted' || v === 'public') {
    return v;
  }
  throw new Error(`Invalid visibility "${val}". Allowed: schedule, private, unlisted, public.`);
}

const program = new Command();
program
  .name('english-video')
  .description('Automated 9:16 20s English Vocab Spotlight Short Video & YouTube Shorts Auto-Schedule CLI')
  .version('1.0.0');

program
  .command('auth')
  .description('Launch persistent Chrome profile once to sign into YouTube Studio, Meta Business Suite (Facebook), and TikTok Studio')
  .option('--platform <platforms>', 'Platforms to open: all | youtube,facebook,tiktok', 'all')
  .action(async (opts) => {
    const config = loadConfig();
    const platforms = parsePublishPlatforms(opts.platform);
    await runAuthSession(config, platforms);
  });

program
  .command('check-local-image')
  .description('Verify local Apple Silicon AI image generator (mflux) and FFmpeg are ready')
  .action(async () => {
    const config = loadConfig();
    const status = await checkLocalImageEnvironment(config);
    console.log(`Active local image model: ${status.model} (q${config.localImageQuantize}, ${config.localImageSteps} steps, ${config.localImageWidth}x${config.localImageHeight})`);
    console.log(`mflux binary: ${status.mfluxBinaryPath ?? '(not found)'}`);
    console.log(`ffmpeg:       ${status.ffmpegPath ?? '(not found)'}`);
    console.log(`ffprobe:      ${status.ffprobePath ?? '(not found)'}`);
    if (!status.ok) {
      console.error(`\n✗ Not ready: ${status.error}`);
      process.exitCode = 1;
      return;
    }
    console.log('\n✓ Local AI Image + Ken Burns environment is ready (0-cost, no Google Flow required).');
  });

program
  .command('inspect-flow')
  .description('Capture live Google Flow DOM controls & screenshot for calibrating config/flow-selectors.json')
  .action(async () => {
    const config = loadConfig();
    const selectors = await loadFlowSelectors(config.flowSelectorsPath);
    const res = await runInspectPage(config, config.flowUrl, selectors.authRedirectPatterns, 'flow');
    console.log(`Captured ${res.elementCount} visible controls.`);
    console.log(`DOM JSON:   ${res.domJsonPath}`);
    console.log(`Screenshot: ${res.screenshotPath}`);
  });

program
  .command('inspect-youtube')
  .description('Capture live YouTube Studio DOM controls & screenshot for calibrating config/youtube-studio-selectors.json')
  .action(async () => {
    const config = loadConfig();
    const selectors = await loadYouTubeSelectors(config.youtubeSelectorsPath);
    const res = await runInspectPage(
      config,
      config.youtubeStudioUrl,
      selectors.authRedirectPatterns,
      'youtube',
    );
    console.log(`Captured ${res.elementCount} visible controls.`);
    console.log(`DOM JSON:   ${res.domJsonPath}`);
    console.log(`Screenshot: ${res.screenshotPath}`);
  });

program
  .command('inspect-facebook')
  .description('Capture live Meta Business Suite Reels Composer DOM controls & screenshot for calibrating config/facebook-reels-selectors.json')
  .action(async () => {
    const config = loadConfig();
    const selectors = await loadFacebookSelectors(config.facebookSelectorsPath);
    const res = await runInspectPage(
      config,
      config.facebookReelsComposerUrl,
      selectors.authRedirectPatterns,
      'facebook',
    );
    console.log(`Captured ${res.elementCount} visible controls.`);
    console.log(`DOM JSON:   ${res.domJsonPath}`);
    console.log(`Screenshot: ${res.screenshotPath}`);
  });

program
  .command('inspect-tiktok')
  .description('Capture live TikTok Studio Upload DOM controls & screenshot for calibrating config/tiktok-studio-selectors.json')
  .action(async () => {
    const config = loadConfig();
    const selectors = await loadTikTokSelectors(config.tiktokSelectorsPath);
    const res = await runInspectPage(
      config,
      config.tiktokStudioUrl,
      selectors.authRedirectPatterns,
      'tiktok',
    );
    console.log(`Captured ${res.elementCount} visible controls.`);
    console.log(`DOM JSON:   ${res.domJsonPath}`);
    console.log(`Screenshot: ${res.screenshotPath}`);
  });

program
  .command('list')
  .description('List available vocabulary items from learn-english/src/data/generated')
  .option('--level <level>', 'Filter by CEFR level (A2, B1, B2, C1)')
  .option('--topic <topic>', 'Filter by topic keyword')
  .option('--file <file>', 'Filter by source JSON file name')
  .option('--word <word>', 'Filter by word substring')
  .option('--limit <n>', 'Max items to display', '20')
  .option('--offset <n>', 'Skip first N items', '0')
  .action(async (opts) => {
    const config = loadConfig();
    const loaded = await loadAllVocab(config.resourcesDir);
    const filtered = filterVocab(loaded.items, {
      level: parseLevel(opts.level),
      topic: opts.topic,
      file: opts.file,
      word: opts.word,
      offset: Number(opts.offset),
      limit: Number(opts.limit),
    });

    console.log(
      `Loaded ${loaded.items.length} vocab items from ${loaded.filesScanned} files. Showing ${filtered.length}:\n`,
    );
    for (const item of filtered) {
      console.log(
        `[${item.level}] ${item.word.padEnd(22)} ${item.ipa.padEnd(24)} | ${item.meaningVi} (${item.id})`,
      );
    }
  });

program
  .command('plan')
  .description('Generate storyboard.json, prompts.txt, and metadata.json without opening Chrome')
  .option('--id <id>', 'Exact vocab ID')
  .option('--word <word>', 'Vocab word')
  .option('--level <level>', 'Filter by CEFR level')
  .option('--topic <topic>', 'Filter by topic')
  .option('--file <file>', 'Filter by source JSON file')
  .option('--limit <n>', 'Max items to plan', '1')
  .option('--no-ai-prompts', 'Disable Gemini Flash enhancement and force deterministic template prompts')
  .action(async (opts) => {
    const config = loadConfig();
    const loaded = await loadAllVocab(config.resourcesDir);
    const selected = filterVocab(loaded.items, {
      id: opts.id,
      word: opts.word,
      level: parseLevel(opts.level),
      topic: opts.topic,
      file: opts.file,
      limit: Number(opts.limit),
    });

    if (selected.length === 0) {
      console.error('No matching vocabulary items found.');
      process.exitCode = 1;
      return;
    }

    for (const vocab of selected) {
      const { storyboard, jobDir } = await planSingleVocab(vocab, config, {
        useGeminiPrompts: opts.aiPrompts,
      });
      console.log(`✓ Planned [${storyboard.promptSource}]: ${vocab.word} -> ${jobDir}`);
    }
  });

program
  .command('generate')
  .description('Run end-to-end 20s 9:16 video generation (Local AI Image + Ken Burns / Gemini Image / Flow + US Neural TTS + RGBA overlays + FFmpeg)')
  .option('--id <id>', 'Exact vocab ID')
  .option('--word <word>', 'Vocab word')
  .option('--level <level>', 'Filter by CEFR level')
  .option('--topic <topic>', 'Filter by topic')
  .option('--file <file>', 'Filter by source JSON file')
  .option('--limit <n>', 'Max videos to generate', '1')
  .option('--offset <n>', 'Skip first N matching items', '0')
  .option('--provider <provider>', 'Clip provider: stickman | local-image | gemini-image | flow | mock (defaults to VIDEO_PROVIDER in .env)')
  .option('--style <style>', 'Visual style: auto | b1-minimal | b2-colorful | b9-whiteboard | b10-slice-of-life | a1-classic | a4-cozy | photo')
  .option('--bg-mode <mode>', 'Stickman scenic background mode: procedural | ai-plate')
  .option('--no-sfx', 'Disable stickman CC0 Foley SFX cues')
  .option('--mock-flow', 'Use local FFmpeg synthetic 9:16 clips (shorthand for --provider mock)', false)
  .option('--mock-tts', 'Use synthetic tone audio instead of live Edge TTS (offline testing)', false)
  .option('--no-ai-prompts', 'Disable Gemini Flash enhancement and use deterministic templates')
  .option('--publish', 'Automatically upload & schedule to YouTube, Facebook Reels, and TikTok after composing', false)
  .option('--platform <platforms>', 'Target publish platforms: all | youtube,facebook,tiktok', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm" in local timezone')
  .option('--dry-run-publish', 'Preview publish payloads without opening browser', false)
  .option('--force', 'Re-generate all artifacts even if already completed', false)
  .option('--engine <engine>', 'Video generation engine: python (default) | node')
  .option('--encoder <encoder>', 'Python FFmpeg encoder: videotoolbox (default) | libx264')
  .option('--compose-mode <mode>', 'Python compose mode: standard (default) | single-pass')
  .option('--max-consecutive-failures <n>', 'Abort batch after N consecutive video failures (e.g. out of credits)', '3')
  .action(async (opts) => {
    const config = loadConfig();
    const loaded = await loadAllVocab(config.resourcesDir);
    const selected = filterVocab(loaded.items, {
      id: opts.id,
      word: opts.word,
      level: parseLevel(opts.level),
      topic: opts.topic,
      file: opts.file,
      offset: Number(opts.offset),
      limit: Number(opts.limit),
    });

    if (selected.length === 0) {
      console.error('No matching vocabulary items found.');
      process.exitCode = 1;
      return;
    }

    const maxConsecutiveFailures = Math.max(1, Number(opts.maxConsecutiveFailures ?? 3));
    const videoProvider = opts.provider ? parseVideoProvider(opts.provider) : undefined;
    const effectiveProvider = opts.mockFlow ? 'mock' : (videoProvider ?? config.videoProvider);
    const engine = parseVideoEngine(opts.engine);

    if (shouldUsePythonEngine(engine, effectiveProvider)) {
      console.log(
        `Starting Python pipeline generation for ${selected.length} vocab item(s) (provider=${effectiveProvider})...`,
      );
      const exitCode = await runPythonGenerateBatch({
        vocabIds: selected.map((v) => v.id),
        config,
        provider: effectiveProvider,
        visualStyle: opts.style ? parseVisualStyle(opts.style) : undefined,
        bgMode: opts.bgMode ? parseStickmanBgMode(opts.bgMode) : undefined,
        noSfx: opts.sfx === false,
        mockFlow: Boolean(opts.mockFlow),
        mockTts: Boolean(opts.mockTts),
        useGeminiPrompts: opts.aiPrompts,
        force: Boolean(opts.force),
        encoder: opts.encoder,
        composeMode: opts.composeMode,
        maxConsecutiveFailures,
      });

      try {
        const { summaryPath } = await updateSummaryFile(config);
        console.log(`  ↳ Updated summary: ${summaryPath}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[warn] Failed to update summary file: ${msg}`);
      }

      let publishFailures = 0;
      if (opts.publish) {
        const platforms = parsePublishPlatforms(opts.platform);
        const visibility = parseVisibility(opts.visibility);
        for (const vocab of selected) {
          try {
            await runPublishJob(vocab.id, config, {
              platforms,
              visibility,
              scheduleAt: opts.scheduleAt,
              dryRun: Boolean(opts.dryRunPublish),
              force: Boolean(opts.force),
            });
          } catch (err) {
            publishFailures++;
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[error] Failed publishing ${vocab.word} (${vocab.id}): ${msg}`);
          }
        }
      }

      if (exitCode !== 0 || publishFailures > 0) {
        process.exitCode = 1;
      }
      return;
    }

    console.log(`Starting Node.js generation for ${selected.length} vocab item(s)...`);
    let failures = 0;
    let consecutiveFailures = 0;

    for (const vocab of selected) {
      try {
        await runGenerateJob(vocab, config, {
          videoProvider,
          mockFlow: Boolean(opts.mockFlow),
          mockTts: Boolean(opts.mockTts),
          useGeminiPrompts: opts.aiPrompts,
          force: Boolean(opts.force),
          publish: Boolean(opts.publish),
          platforms: parsePublishPlatforms(opts.platform),
          visibility: parseVisibility(opts.visibility),
          scheduleAt: opts.scheduleAt,
          dryRunPublish: Boolean(opts.dryRunPublish),
        });
        consecutiveFailures = 0;
      } catch (err) {
        failures++;
        consecutiveFailures++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[error] Failed on ${vocab.word} (${vocab.id}): ${msg}`);
        if (consecutiveFailures >= maxConsecutiveFailures) {
          console.error(
            `[abort] Stopping batch after ${consecutiveFailures} consecutive failures (check active video provider or credentials).`,
          );
          break;
        }
      }
    }

    if (failures > 0) {
      process.exitCode = 1;
    }
  });

program
  .command('compose')
  .description('Re-render overlays and re-compose final.mp4 from already-downloaded Flow clips')
  .option('--id <id>', 'Exact vocab ID')
  .option('--word <word>', 'Vocab word')
  .option('--mock-tts', 'Use mock TTS tone audio', false)
  .option('--force-tts', 'Re-synthesize TTS tracks even if already present', false)
  .option('--engine <engine>', 'Video compose engine: python (default) | node')
  .option('--encoder <encoder>', 'Python FFmpeg encoder: videotoolbox (default) | libx264')
  .action(async (opts) => {
    const config = loadConfig();
    let targetId: string | undefined = opts.id;

    if (!targetId && opts.word) {
      const loaded = await loadAllVocab(config.resourcesDir);
      const found = filterVocab(loaded.items, { word: opts.word, limit: 1 })[0];
      targetId = found?.id;
    }

    if (!targetId) {
      console.error('Provide --id <vocabId> or --word <word>.');
      process.exitCode = 1;
      return;
    }

    const engine = parseVideoEngine(opts.engine);
    if (engine === 'python') {
      const exitCode = await runPythonCompose({
        vocabId: targetId,
        config,
        mockTts: Boolean(opts.mockTts),
        forceTts: Boolean(opts.forceTts),
        encoder: opts.encoder,
      });
      try {
        const { summaryPath } = await updateSummaryFile(config);
        console.log(`  ↳ Updated summary: ${summaryPath}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[warn] Failed to update summary file: ${msg}`);
      }
      if (exitCode !== 0) {
        process.exitCode = 1;
      }
      return;
    }

    await runComposeOnlyJob(targetId, config, {
      mockTts: Boolean(opts.mockTts),
      forceTts: Boolean(opts.forceTts),
    });
  });

program
  .command('publish')
  .description('Upload and auto-schedule composed final.mp4 videos to YouTube Studio, Facebook Reels, and TikTok Studio')
  .option('--id <id>', 'Exact vocab ID')
  .option('--word <word>', 'Vocab word')
  .option('--all-ready', 'Publish all locally composed videos not yet published on target platform(s) (includes archived output/published/ for Facebook/TikTok)', false)
  .option('--limit <n>', 'Max videos to publish when using --all-ready (useful for TikTok 10-day schedule cap)')
  .option('--platform <platforms>', 'Target platforms: all | youtube,facebook,tiktok (aliases: yt,fb,tt)', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm"')
  .option('--dry-run', 'Preview schedule slot & metadata without launching browser', false)
  .option('--force', 'Re-upload even if already marked published', false)
  .action(async (opts) => {
    const config = loadConfig();
    const platforms = parsePublishPlatforms(opts.platform);
    const targetIds: string[] = [];

    if (opts.allReady) {
      const ready = await listReadyToPublishJobIds(config.outputDir, platforms);
      const limit = opts.limit ? Math.max(1, Number(opts.limit)) : undefined;
      targetIds.push(...(limit ? ready.slice(0, limit) : ready));
    } else if (opts.id) {
      targetIds.push(opts.id);
    } else if (opts.word) {
      const loaded = await loadAllVocab(config.resourcesDir);
      const found = filterVocab(loaded.items, { word: opts.word, limit: 1 })[0];
      if (found) targetIds.push(found.id);
    }

    if (targetIds.length === 0) {
      console.error(
        `No composed videos found to publish for platform(s) [${platforms.join(', ')}]. Specify --id, --word, or --all-ready.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(`Publishing ${targetIds.length} video(s) to [${platforms.join(', ')}]...`);

    let failures = 0;
    for (const id of targetIds) {
      try {
        await runPublishJob(id, config, {
          platforms,
          visibility: parseVisibility(opts.visibility),
          scheduleAt: opts.scheduleAt,
          dryRun: Boolean(opts.dryRun),
          force: Boolean(opts.force),
        });
      } catch (err) {
        failures++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[error] Failed publishing ${id}: ${msg}`);
      }
    }

    if (failures > 0) {
      process.exitCode = 1;
    }
  });

program
  .command('test-tts')
  .description('Generate a quick US English TTS audio sample to audition voice & speed (default: Kokoro af_heart @ 0.88x)')
  .option('--provider <provider>', 'TTS provider: auto | kokoro | edge | gemini | macos')
  .option('--voice <voice>', 'Kokoro voice (af_heart, af_bella, am_michael, am_fenrir...) or Edge voice')
  .option('--speed <speed>', 'Playback speed multiplier (e.g. 0.82, 0.88, 0.95)')
  .option('--text <text>', 'Custom sample text', 'empathy. ... empathy. ... Leaders need empathy to connect with their team.')
  .action(async (opts) => {
    const config = loadConfig();
    const provider = opts.provider ? parseTtsProvider(opts.provider) : config.ttsProvider;
    const kokoroVoice = (opts.voice ?? config.ttsKokoroVoice).trim();
    const speed = opts.speed ? parseTtsSpeed(opts.speed, config.ttsSpeed) : config.ttsSpeed;
    const safeVoice = kokoroVoice.replace(/[^a-z0-9_-]+/gi, '_');
    const outPath = path.join(config.outputDir, '_tts-preview', `${safeVoice}-${speed.toFixed(2)}.mp3`);

    console.log(`Synthesizing TTS preview (provider=${provider}, voice=${kokoroVoice}, speed=${speed.toFixed(2)}x)...`);
    const edgeVoice =
      opts.voice && opts.voice.includes('-') ? opts.voice.trim() : config.ttsVoice;
    const res = await synthesizePreviewTts(opts.text, outPath, {
      provider,
      kokoroVoice,
      kokoroDtype: config.ttsKokoroDtype,
      speed,
      voice: edgeVoice,
      macVoice: config.ttsMacVoice,
      macWpm: config.ttsMacWpm,
      baseRate: config.ttsRate,
      geminiApiKey: config.geminiApiKey,
    });
    console.log(`✓ Preview saved: ${res.filePath} (${res.durationSec.toFixed(2)}s, voice=${res.voice}, rate=${res.rateUsed})`);
  });

program
  .command('summary')
  .description('Generate/refresh output/SUMMARY.md with total, created, and published video overview')
  .action(async () => {
    const config = loadConfig();
    const { summaryPath, data } = await updateSummaryFile(config);
    console.log(`✓ Summary updated: ${summaryPath}`);
    console.log(`  - Tổng số video cần tạo:    ${data.totalNeeded}`);
    console.log(`  - Số video đã tạo:          ${data.totalCreated}`);
    console.log(`  - Đã publish YouTube:       ${data.totalPublished}`);
    console.log(`  - Đã publish Facebook:      ${data.totalPublishedFacebook}`);
    console.log(`  - Đã publish TikTok:        ${data.totalPublishedTikTok}`);
  console.log(`  - Đã tạo, chờ publish YT:   ${data.totalReadyToPublish}`);
    console.log(`  - Còn lại chưa tạo:         ${data.totalRemaining}`);
    if (data.conversations.totalCreated > 0) {
      console.log(`  - Hội thoại đã tạo:         ${data.conversations.totalCreated}`);
      console.log(`  - Hội thoại đã publish YT:  ${data.conversations.totalPublished}`);
      console.log(`  - Hội thoại chờ publish YT: ${data.conversations.totalReadyToPublish}`);
    }
    if (data.produced.totalCreated > 0) {
      console.log(`  - Producer đã tạo:          ${data.produced.totalCreated}`);
      console.log(`  - Producer đã publish YT:   ${data.produced.totalPublished}`);
      console.log(`  - Producer chờ publish YT:  ${data.produced.totalReadyToPublish}`);
    }
  });

const conversationCmd = program
  .command('conversation')
  .description('Real Daily Conversation 9:16 short video pipeline (3-5 vocab words per 30-45s episode)');

conversationCmd
  .command('list')
  .description('List auto-grouped 3-5 word Daily Conversation packs from the vocab catalog')
  .option('--level <level>', 'Filter by CEFR level (A2, B1, B2, C1)')
  .option('--topic <topic>', 'Filter by topic keyword')
  .option('--file <file>', 'Filter by source JSON file name')
  .option('--journey <journey>', 'Filter by journey ID')
  .option('--group-size <n>', 'Target words per conversation (3-5)')
  .option('--limit <n>', 'Max packs to display', '20')
  .option('--offset <n>', 'Skip first N packs', '0')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = [];
    if (opts.level) args.push('--level', parseLevel(opts.level)!);
    if (opts.topic) args.push('--topic', opts.topic);
    if (opts.file) args.push('--file', opts.file);
    if (opts.journey) args.push('--journey', opts.journey);
    if (opts.groupSize) args.push('--group-size', String(opts.groupSize));
    if (opts.limit) args.push('--limit', String(opts.limit));
    if (opts.offset) args.push('--offset', String(opts.offset));
    const exitCode = await runPythonConversationCommand('list', args, config);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

conversationCmd
  .command('plan')
  .description('Plan Daily Conversation storyboard.json, script.txt, and metadata.json')
  .option('--id <convId>', 'Exact conversation pack ID')
  .option('--words <words>', 'Comma-separated words for a custom conversation pack (e.g. boundary,empathy,peers)')
  .option('--ids <vocabIds>', 'Comma-separated vocab IDs for a custom pack')
  .option('--level <level>', 'Filter by CEFR level')
  .option('--topic <topic>', 'Filter by topic')
  .option('--file <file>', 'Filter by source JSON file')
  .option('--journey <journey>', 'Filter by journey ID')
  .option('--group-size <n>', 'Target words per conversation (3-5)')
  .option('--limit <n>', 'Max packs to plan', '1')
  .option('--offset <n>', 'Skip first N packs', '0')
  .option('--no-ai-prompts', 'Disable Gemini Flash script generation and use deterministic template')
  .option('--voice-a <voice>', 'Override Speaker A voice (Kokoro or Edge)')
  .option('--voice-b <voice>', 'Override Speaker B voice (Kokoro or Edge)')
  .option('--style <style>', 'Visual style: auto | b1-minimal | b2-colorful | b9-whiteboard | b10-slice-of-life | a1-classic | a4-cozy | photo')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = [];
    if (opts.id) args.push('--id', opts.id);
    if (opts.words) args.push('--words', opts.words);
    if (opts.ids) args.push('--ids', opts.ids);
    if (opts.level) args.push('--level', parseLevel(opts.level)!);
    if (opts.topic) args.push('--topic', opts.topic);
    if (opts.file) args.push('--file', opts.file);
    if (opts.journey) args.push('--journey', opts.journey);
    if (opts.groupSize) args.push('--group-size', String(opts.groupSize));
    if (opts.limit) args.push('--limit', String(opts.limit));
    if (opts.offset) args.push('--offset', String(opts.offset));
    if (opts.aiPrompts === false) args.push('--no-ai-prompts');
    if (opts.voiceA) args.push('--voice-a', opts.voiceA);
    if (opts.voiceB) args.push('--voice-b', opts.voiceB);
    if (opts.style) args.push('--style', parseVisualStyle(opts.style));
    const exitCode = await runPythonConversationCommand('plan', args, config);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

conversationCmd
  .command('generate')
  .description('Generate 30-45s 9:16 Real Daily Conversation short video(s) with dual-voice TTS & Dialogue Cards')
  .option('--id <convId>', 'Exact conversation pack ID')
  .option('--words <words>', 'Comma-separated words for a custom conversation pack')
  .option('--ids <vocabIds>', 'Comma-separated vocab IDs for a custom pack')
  .option('--level <level>', 'Filter by CEFR level')
  .option('--topic <topic>', 'Filter by topic')
  .option('--file <file>', 'Filter by source JSON file')
  .option('--journey <journey>', 'Filter by journey ID')
  .option('--group-size <n>', 'Target words per conversation (3-5)')
  .option('--limit <n>', 'Max videos to generate', '1')
  .option('--offset <n>', 'Skip first N matching packs', '0')
  .option('--provider <provider>', 'Clip provider: stickman | local-image | gemini-image | mock')
  .option('--style <style>', 'Visual style: auto | b1-minimal | b2-colorful | b9-whiteboard | b10-slice-of-life | a1-classic | a4-cozy | photo')
  .option('--bg-mode <mode>', 'Stickman scenic background mode: procedural | ai-plate')
  .option('--no-sfx', 'Disable stickman CC0 Foley SFX cues')
  .option('--mock-flow', 'Use synthetic 9:16 clips (shorthand for --provider mock)', false)
  .option('--mock-tts', 'Use synthetic tone audio instead of neural TTS', false)
  .option('--no-ai-prompts', 'Disable Gemini Flash script generation and use deterministic template')
  .option('--voice-a <voice>', 'Override Speaker A voice (Kokoro or Edge)')
  .option('--voice-b <voice>', 'Override Speaker B voice (Kokoro or Edge)')
  .option('--force', 'Re-generate all artifacts even if already completed', false)
  .option('--encoder <encoder>', 'FFmpeg encoder: videotoolbox (default) | libx264')
  .option('--max-consecutive-failures <n>', 'Abort batch after N consecutive failures', '3')
  .option('--publish', 'Automatically upload & schedule ready conversation videos after generating', false)
  .option('--platform <platforms>', 'Target publish platforms: all | youtube,facebook,tiktok', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm" in local timezone')
  .option('--dry-run-publish', 'Preview publish payloads without opening browser', false)
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = [];
    if (opts.id) args.push('--id', opts.id);
    if (opts.words) args.push('--words', opts.words);
    if (opts.ids) args.push('--ids', opts.ids);
    if (opts.level) args.push('--level', parseLevel(opts.level)!);
    if (opts.topic) args.push('--topic', opts.topic);
    if (opts.file) args.push('--file', opts.file);
    if (opts.journey) args.push('--journey', opts.journey);
    if (opts.groupSize) args.push('--group-size', String(opts.groupSize));
    if (opts.limit) args.push('--limit', String(opts.limit));
    if (opts.offset) args.push('--offset', String(opts.offset));
    if (opts.provider) args.push('--provider', parseVideoProvider(opts.provider));
    if (opts.style) args.push('--style', parseVisualStyle(opts.style));
    if (opts.bgMode) args.push('--bg-mode', parseStickmanBgMode(opts.bgMode));
    if (opts.sfx === false) args.push('--no-sfx');
    if (opts.mockFlow) args.push('--mock-flow');
    if (opts.mockTts) args.push('--mock-tts');
    if (opts.aiPrompts === false) args.push('--no-ai-prompts');
    if (opts.voiceA) args.push('--voice-a', opts.voiceA);
    if (opts.voiceB) args.push('--voice-b', opts.voiceB);
    if (opts.force) args.push('--force');
    if (opts.encoder) args.push('--encoder', opts.encoder);
    if (opts.maxConsecutiveFailures) {
      args.push('--max-consecutive-failures', String(opts.maxConsecutiveFailures));
    }

    const exitCode = await runPythonConversationCommand('generate', args, config);

    try {
      const { summaryPath } = await updateSummaryFile(config);
      console.log(`  ↳ Updated summary: ${summaryPath}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[warn] Failed to update summary file: ${msg}`);
    }

    let publishFailures = 0;
    if (opts.publish && exitCode === 0) {
      const platforms = parsePublishPlatforms(opts.platform);
      const visibility = parseVisibility(opts.visibility);
      const convRoot = getConversationsRootDir(config.outputDir);
      const targetIds = opts.id
        ? [opts.id]
        : await listReadyToPublishJobIds(convRoot, platforms);

      for (const convId of targetIds.slice(0, Number(opts.limit ?? 1))) {
        try {
          await runPublishJob(convId, config, {
            platforms,
            visibility,
            scheduleAt: opts.scheduleAt,
            dryRun: Boolean(opts.dryRunPublish),
            force: Boolean(opts.force),
            contentFormat: 'daily-conversation',
          });
        } catch (err) {
          publishFailures++;
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[error] Failed publishing conversation ${convId}: ${msg}`);
        }
      }
    }

    if (exitCode !== 0 || publishFailures > 0) {
      process.exitCode = 1;
    }
  });

conversationCmd
  .command('compose')
  .description('Re-render Dialogue Card overlays / TTS and re-compose final.mp4 from existing clips')
  .requiredOption('--id <convId>', 'Conversation pack ID')
  .option('--mock-tts', 'Use mock TTS tone audio', false)
  .option('--force-tts', 'Re-synthesize TTS tracks even if already present', false)
  .option('--encoder <encoder>', 'FFmpeg encoder: videotoolbox (default) | libx264')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = ['--id', opts.id];
    if (opts.mockTts) args.push('--mock-tts');
    if (opts.forceTts) args.push('--force-tts');
    if (opts.encoder) args.push('--encoder', opts.encoder);

    const exitCode = await runPythonConversationCommand('compose', args, config);
    try {
      const { summaryPath } = await updateSummaryFile(config);
      console.log(`  ↳ Updated summary: ${summaryPath}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[warn] Failed to update summary file: ${msg}`);
    }
    if (exitCode !== 0) process.exitCode = exitCode;
  });

conversationCmd
  .command('publish')
  .description('Upload and auto-schedule composed Daily Conversation videos to YouTube, Facebook Reels, and TikTok')
  .option('--id <convId>', 'Exact conversation ID')
  .option('--all-ready', 'Publish all composed conversation videos not yet published on target platform(s)', false)
  .option('--limit <n>', 'Max videos to publish when using --all-ready')
  .option('--platform <platforms>', 'Target platforms: all | youtube,facebook,tiktok (aliases: yt,fb,tt)', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm"')
  .option('--dry-run', 'Preview schedule slot & metadata without launching browser', false)
  .option('--force', 'Re-upload even if already marked published', false)
  .action(async (opts) => {
    const config = loadConfig();
    const platforms = parsePublishPlatforms(opts.platform);
    const convRoot = getConversationsRootDir(config.outputDir);
    const targetIds: string[] = [];

    if (opts.allReady) {
      const ready = await listReadyToPublishJobIds(convRoot, platforms);
      const limit = opts.limit ? Math.max(1, Number(opts.limit)) : undefined;
      targetIds.push(...(limit ? ready.slice(0, limit) : ready));
    } else if (opts.id) {
      targetIds.push(opts.id);
    }

    if (targetIds.length === 0) {
      console.error(
        `No composed conversation videos found to publish for platform(s) [${platforms.join(', ')}]. Specify --id or --all-ready.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(`Publishing ${targetIds.length} Daily Conversation video(s) to [${platforms.join(', ')}]...`);
    let failures = 0;
    for (const convId of targetIds) {
      try {
        await runPublishJob(convId, config, {
          platforms,
          visibility: parseVisibility(opts.visibility),
          scheduleAt: opts.scheduleAt,
          dryRun: Boolean(opts.dryRun),
          force: Boolean(opts.force),
          contentFormat: 'daily-conversation',
        });
      } catch (err) {
        failures++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[error] Failed publishing conversation ${convId}: ${msg}`);
      }
    }

    if (failures > 0) {
      process.exitCode = 1;
    }
  });

async function listProducedIdsUpdatedSince(outputDir: string, sinceIso: string): Promise<string[]> {
  const root = getProducedRootDir(outputDir);
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const ids: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name === 'published') continue;
      const st = await loadJobState(path.join(root, entry.name));
      if (st && st.updatedAt >= sinceIso) {
        ids.push(st.producedId ?? st.vocabId);
      }
    }
    return ids.sort();
  } catch {
    return [];
  }
}

const produceCmd = program
  .command('produce')
  .description(
    'Context-driven 9:16 English Video Producer (daily-life, worklife, funny, philosophy + custom genres)',
  );

produceCmd
  .command('genres')
  .description('List all built-in and custom video producer genres (config/producer-genres.json)')
  .action(async () => {
    const config = loadConfig();
    const exitCode = await runPythonProduceCommand('genres', [], config);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

produceCmd
  .command('list')
  .description('List produced video jobs and status in output/produced/')
  .option('--genre <genre>', 'Filter by genre slug (daily-life, worklife, funny, philosophy, ...)')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = [];
    if (opts.genre) args.push('--genre', opts.genre);
    const exitCode = await runPythonProduceCommand('list', args, config);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

produceCmd
  .command('plan')
  .description('Plan storyboard.json, script.txt, metadata.json from free-form context or brief(s)')
  .option('--context <text>', 'Free-form topic, situation, story, or quote')
  .option('--brief <path>', 'Path to a single ProducerBrief JSON file')
  .option('--batch <path>', 'Path to a batch JSON array/object or folder of brief JSONs')
  .option('--genre <genre>', 'Genre slug: daily-life | worklife | funny | philosophy | custom | auto', 'auto')
  .option('--mode <mode>', 'Narrative mode: auto | monologue | dialogue', 'auto')
  .option('--level <level>', 'Target CEFR level (A2, B1, B2, C1)')
  .option('--slug <slug>', 'Optional custom slug for producedId')
  .option('--id <prodId>', 'Optional explicit producedId')
  .option('--no-ai-prompts', 'Disable Gemini Flash and use deterministic template')
  .option('--voice-a <voice>', 'Override Narrator / Speaker A voice (Kokoro or Edge)')
  .option('--voice-b <voice>', 'Override Speaker B voice (Kokoro or Edge)')
  .option('--style <style>', 'Visual style: auto | b1-minimal | b2-colorful | b9-whiteboard | b10-slice-of-life | a1-classic | a4-cozy | photo')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = [];
    if (opts.context) args.push('--context', opts.context);
    if (opts.brief) args.push('--brief', opts.brief);
    if (opts.batch) args.push('--batch', opts.batch);
    if (opts.genre) args.push('--genre', opts.genre);
    if (opts.mode) args.push('--mode', opts.mode);
    if (opts.level) args.push('--level', parseLevel(opts.level)!);
    if (opts.slug) args.push('--slug', opts.slug);
    if (opts.id) args.push('--id', opts.id);
    if (opts.aiPrompts === false) args.push('--no-ai-prompts');
    if (opts.voiceA) args.push('--voice-a', opts.voiceA);
    if (opts.voiceB) args.push('--voice-b', opts.voiceB);
    if (opts.style) args.push('--style', parseVisualStyle(opts.style));
    const exitCode = await runPythonProduceCommand('plan', args, config);
    if (exitCode !== 0) process.exitCode = exitCode;
  });

produceCmd
  .command('generate')
  .description(
    'Generate 25-45s 9:16 produced video(s) from context, brief JSON, batch folder/file, or planned ID',
  )
  .option('--context <text>', 'Free-form topic, situation, story, or quote')
  .option('--brief <path>', 'Path to a single ProducerBrief JSON file')
  .option('--batch <path>', 'Path to a batch JSON array/object or folder of brief JSONs')
  .option('--id <prodId>', 'Existing planned producedId to render')
  .option('--genre <genre>', 'Genre slug: daily-life | worklife | funny | philosophy | custom | auto', 'auto')
  .option('--mode <mode>', 'Narrative mode: auto | monologue | dialogue', 'auto')
  .option('--level <level>', 'Target CEFR level (A2, B1, B2, C1)')
  .option('--slug <slug>', 'Optional custom slug for producedId')
  .option('--provider <provider>', 'Clip provider: stickman | local-image | gemini-image | flow | mock')
  .option('--style <style>', 'Visual style: auto | b1-minimal | b2-colorful | b9-whiteboard | b10-slice-of-life | a1-classic | a4-cozy | photo')
  .option('--bg-mode <mode>', 'Stickman scenic background mode: procedural | ai-plate')
  .option('--no-sfx', 'Disable stickman CC0 Foley SFX cues')
  .option('--mock-flow', 'Use synthetic 9:16 clips (shorthand for --provider mock)', false)
  .option('--mock-tts', 'Use synthetic tone audio instead of neural TTS', false)
  .option('--no-ai-prompts', 'Disable Gemini Flash and use deterministic template')
  .option('--voice-a <voice>', 'Override Narrator / Speaker A voice (Kokoro or Edge)')
  .option('--voice-b <voice>', 'Override Speaker B voice (Kokoro or Edge)')
  .option('--force', 'Re-generate all artifacts even if already completed', false)
  .option('--encoder <encoder>', 'FFmpeg encoder: videotoolbox (default) | libx264')
  .option('--max-consecutive-failures <n>', 'Abort batch after N consecutive failures', '3')
  .option('--publish', 'Automatically upload & schedule composed produced video(s) after generating', false)
  .option('--platform <platforms>', 'Target publish platforms: all | youtube,facebook,tiktok', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm" in local timezone')
  .option('--dry-run-publish', 'Preview publish payloads without opening browser', false)
  .action(async (opts) => {
    const config = loadConfig();
    const effectiveProvider = opts.mockFlow
      ? 'mock'
      : opts.provider
        ? parseVideoProvider(opts.provider)
        : config.videoProvider;

    const startedIso = new Date().toISOString();
    let exitCode = 0;

    if (effectiveProvider === 'google-flow') {
      // Hybrid Google Flow bridge: Python plan -> Node FlowDriver clips -> Python compose
      let targetIds: string[] = [];
      if (opts.context || opts.brief || opts.batch) {
        const planArgs: string[] = [];
        if (opts.context) planArgs.push('--context', opts.context);
        if (opts.brief) planArgs.push('--brief', opts.brief);
        if (opts.batch) planArgs.push('--batch', opts.batch);
        if (opts.genre) planArgs.push('--genre', opts.genre);
        if (opts.mode) planArgs.push('--mode', opts.mode);
        if (opts.level) planArgs.push('--level', parseLevel(opts.level)!);
        if (opts.slug) planArgs.push('--slug', opts.slug);
        if (opts.id) planArgs.push('--id', opts.id);
        if (opts.aiPrompts === false) planArgs.push('--no-ai-prompts');
        if (opts.voiceA) planArgs.push('--voice-a', opts.voiceA);
        if (opts.voiceB) planArgs.push('--voice-b', opts.voiceB);

        const planCode = await runPythonProduceCommand('plan', planArgs, config);
        if (planCode !== 0) {
          process.exitCode = planCode;
          return;
        }
        targetIds = opts.id
          ? [opts.id]
          : await listProducedIdsUpdatedSince(config.outputDir, startedIso);
      } else if (opts.id) {
        targetIds = [opts.id];
      } else {
        console.error('Provide --context, --brief, --batch, or --id.');
        process.exitCode = 1;
        return;
      }

      for (const prodId of targetIds) {
        try {
          await runProducedFlowClipsJob(prodId, config, { force: Boolean(opts.force) });
          const compArgs = ['--id', prodId];
          if (opts.mockTts) compArgs.push('--mock-tts');
          if (opts.force) compArgs.push('--force-tts');
          if (opts.encoder) compArgs.push('--encoder', opts.encoder);
          const compCode = await runPythonProduceCommand('compose', compArgs, config);
          if (compCode !== 0) exitCode = compCode;
        } catch (err) {
          exitCode = 1;
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[error] Failed Flow produce on ${prodId}: ${msg}`);
        }
      }
    } else {
      const args: string[] = [];
      if (opts.context) args.push('--context', opts.context);
      if (opts.brief) args.push('--brief', opts.brief);
      if (opts.batch) args.push('--batch', opts.batch);
      if (opts.id) args.push('--id', opts.id);
      if (opts.genre) args.push('--genre', opts.genre);
      if (opts.mode) args.push('--mode', opts.mode);
      if (opts.level) args.push('--level', parseLevel(opts.level)!);
      if (opts.slug) args.push('--slug', opts.slug);
      if (opts.provider) args.push('--provider', effectiveProvider);
      if (opts.style) args.push('--style', parseVisualStyle(opts.style));
      if (opts.bgMode) args.push('--bg-mode', parseStickmanBgMode(opts.bgMode));
      if (opts.sfx === false) args.push('--no-sfx');
      if (opts.mockFlow) args.push('--mock-flow');
      if (opts.mockTts) args.push('--mock-tts');
      if (opts.aiPrompts === false) args.push('--no-ai-prompts');
      if (opts.voiceA) args.push('--voice-a', opts.voiceA);
      if (opts.voiceB) args.push('--voice-b', opts.voiceB);
      if (opts.force) args.push('--force');
      if (opts.encoder) args.push('--encoder', opts.encoder);
      if (opts.maxConsecutiveFailures) {
        args.push('--max-consecutive-failures', String(opts.maxConsecutiveFailures));
      }

      exitCode = await runPythonProduceCommand('generate', args, config);
    }

    try {
      const { summaryPath } = await updateSummaryFile(config);
      console.log(`  ↳ Updated summary: ${summaryPath}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[warn] Failed to update summary file: ${msg}`);
    }

    let publishFailures = 0;
    if (opts.publish && exitCode === 0) {
      const platforms = parsePublishPlatforms(opts.platform);
      const visibility = parseVisibility(opts.visibility);
      const prodRoot = getProducedRootDir(config.outputDir);
      const targetIds = opts.id
        ? [opts.id]
        : await listReadyToPublishJobIds(prodRoot, platforms);

      for (const prodId of targetIds) {
        try {
          await runPublishJob(prodId, config, {
            platforms,
            visibility,
            scheduleAt: opts.scheduleAt,
            dryRun: Boolean(opts.dryRunPublish),
            force: Boolean(opts.force),
            contentFormat: 'produced',
          });
        } catch (err) {
          publishFailures++;
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[error] Failed publishing produced video ${prodId}: ${msg}`);
        }
      }
    }

    if (exitCode !== 0 || publishFailures > 0) {
      process.exitCode = 1;
    }
  });

produceCmd
  .command('compose')
  .description('Re-render overlays / TTS and re-compose final.mp4 from existing clips')
  .requiredOption('--id <prodId>', 'Produced job ID')
  .option('--mock-tts', 'Use mock TTS tone audio', false)
  .option('--force-tts', 'Re-synthesize TTS tracks even if already present', false)
  .option('--encoder <encoder>', 'FFmpeg encoder: videotoolbox (default) | libx264')
  .action(async (opts) => {
    const config = loadConfig();
    const args: string[] = ['--id', opts.id];
    if (opts.mockTts) args.push('--mock-tts');
    if (opts.forceTts) args.push('--force-tts');
    if (opts.encoder) args.push('--encoder', opts.encoder);

    const exitCode = await runPythonProduceCommand('compose', args, config);
    try {
      const { summaryPath } = await updateSummaryFile(config);
      console.log(`  ↳ Updated summary: ${summaryPath}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[warn] Failed to update summary file: ${msg}`);
    }
    if (exitCode !== 0) process.exitCode = exitCode;
  });

produceCmd
  .command('publish')
  .description('Upload and auto-schedule composed produced videos to YouTube, Facebook Reels, and TikTok (16:00 slot)')
  .option('--id <prodId>', 'Exact produced video ID')
  .option('--all-ready', 'Publish all composed produced videos not yet published on target platform(s)', false)
  .option('--limit <n>', 'Max videos to publish when using --all-ready')
  .option('--platform <platforms>', 'Target platforms: all | youtube,facebook,tiktok (aliases: yt,fb,tt)', 'all')
  .option('--visibility <mode>', 'Publish visibility: schedule | private | unlisted | public', 'schedule')
  .option('--schedule-at <datetime>', 'Manual schedule time "YYYY-MM-DD HH:mm"')
  .option('--dry-run', 'Preview schedule slot & metadata without launching browser', false)
  .option('--force', 'Re-upload even if already marked published', false)
  .action(async (opts) => {
    const config = loadConfig();
    const platforms = parsePublishPlatforms(opts.platform);
    const prodRoot = getProducedRootDir(config.outputDir);
    const targetIds: string[] = [];

    if (opts.allReady) {
      const ready = await listReadyToPublishJobIds(prodRoot, platforms);
      const limit = opts.limit ? Math.max(1, Number(opts.limit)) : undefined;
      targetIds.push(...(limit ? ready.slice(0, limit) : ready));
    } else if (opts.id) {
      targetIds.push(opts.id);
    }

    if (targetIds.length === 0) {
      console.error(
        `No composed produced videos found to publish for platform(s) [${platforms.join(', ')}]. Specify --id or --all-ready.`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(`Publishing ${targetIds.length} produced video(s) to [${platforms.join(', ')}]...`);
    let failures = 0;
    for (const prodId of targetIds) {
      try {
        await runPublishJob(prodId, config, {
          platforms,
          visibility: parseVisibility(opts.visibility),
          scheduleAt: opts.scheduleAt,
          dryRun: Boolean(opts.dryRun),
          force: Boolean(opts.force),
          contentFormat: 'produced',
        });
      } catch (err) {
        failures++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[error] Failed publishing produced video ${prodId}: ${msg}`);
      }
    }

    if (failures > 0) {
      process.exitCode = 1;
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
