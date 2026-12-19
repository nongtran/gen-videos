import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClipProviderType } from './types/pipeline.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');

export type LocalImageModel = 'z-image-turbo' | 'schnell';

export interface AppConfig {
  resourcesDir: string;
  outputDir: string;
  chromeProfileDir: string;
  flowSelectorsPath: string;
  youtubeSelectorsPath: string;
  geminiApiKey: string;
  geminiModel: string;
  videoProvider: ClipProviderType;
  localImageModel: LocalImageModel;
  localImageQuantize: number;
  localImageSteps: number;
  localImageWidth: number;
  localImageHeight: number;
  geminiImageModel: string;
  ambientAudioPath: string;
  flowUrl: string;
  flowModelPreference: string;
  flowGenerationTimeoutMs: number;
  flowSceneDelayMs: number;
  ttsProvider: 'auto' | 'edge' | 'gemini' | 'macos';
  ttsVoice: string;
  ttsMacVoice: string;
  ttsRate: string;
  youtubeStudioUrl: string;
  youtubeScheduleTimezone: string;
  youtubeScheduleTimes: string[];
  youtubePlaylistPrefix: string;
}

function resolveMaybeRelative(value: string, fallback: string): string {
  const raw = value.trim() || fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

function resolveOptionalPath(value?: string): string {
  const raw = (value ?? '').trim();
  if (!raw) return '';
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

function parseTtsProvider(raw?: string): AppConfig['ttsProvider'] {
  const v = (raw ?? 'auto').trim().toLowerCase();
  if (v === 'edge' || v === 'gemini' || v === 'macos') return v;
  return 'auto';
}

export function parseVideoProvider(raw?: string): ClipProviderType {
  const v = (raw ?? 'local-image').trim().toLowerCase();
  if (v === 'local-image' || v === 'local') return 'local-image';
  if (v === 'gemini-image' || v === 'gemini') return 'gemini-image';
  if (v === 'google-flow' || v === 'flow') return 'google-flow';
  if (v === 'mock') return 'mock';
  throw new Error(
    `Invalid video provider "${raw}". Allowed: local-image, gemini-image, flow (or google-flow), mock.`,
  );
}

function parseLocalImageModel(raw?: string): LocalImageModel {
  const v = (raw ?? 'z-image-turbo').trim().toLowerCase();
  if (v === 'schnell' || v === 'flux-schnell') return 'schnell';
  return 'z-image-turbo';
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function loadConfig(): AppConfig {
  const rawTimes = (process.env.YOUTUBE_SCHEDULE_TIMES ?? '19:00')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const localImageModel = parseLocalImageModel(process.env.LOCAL_IMAGE_MODEL);
  const defaultSteps = localImageModel === 'schnell' ? 4 : 9;

  return {
    resourcesDir: resolveMaybeRelative(
      process.env.RESOURCES_DIR ?? '',
      '/Users/nongtran/Documents/Working/learn-english/src/data/generated',
    ),
    outputDir: resolveMaybeRelative(process.env.OUTPUT_DIR ?? '', './output'),
    chromeProfileDir: resolveMaybeRelative(process.env.CHROME_PROFILE_DIR ?? '', './.chrome-profile'),
    flowSelectorsPath: path.resolve(PROJECT_ROOT, 'config/flow-selectors.json'),
    youtubeSelectorsPath: path.resolve(PROJECT_ROOT, 'config/youtube-studio-selectors.json'),
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim(),
    videoProvider: parseVideoProvider(process.env.VIDEO_PROVIDER),
    localImageModel,
    localImageQuantize: parsePositiveInt(process.env.LOCAL_IMAGE_QUANTIZE, 4),
    localImageSteps: parsePositiveInt(process.env.LOCAL_IMAGE_STEPS, defaultSteps),
    localImageWidth: parsePositiveInt(process.env.LOCAL_IMAGE_WIDTH, 720),
    localImageHeight: parsePositiveInt(process.env.LOCAL_IMAGE_HEIGHT, 1280),
    geminiImageModel: (process.env.GEMINI_IMAGE_MODEL ?? 'gemini-3.1-flash-lite-image').trim(),
    ambientAudioPath: resolveOptionalPath(process.env.AMBIENT_AUDIO_PATH),
    flowUrl: (process.env.FLOW_URL ?? 'https://labs.google/fx/tools/flow').trim(),
    flowModelPreference: (process.env.FLOW_MODEL_PREFERENCE ?? 'Veo 3.1 - Fast').trim(),
    flowGenerationTimeoutMs: Number(process.env.FLOW_GENERATION_TIMEOUT_MS ?? 240_000),
    flowSceneDelayMs: Number(process.env.FLOW_SCENE_DELAY_MS ?? 5_000),
    ttsProvider: parseTtsProvider(process.env.TTS_PROVIDER),
    ttsVoice: (process.env.TTS_VOICE ?? 'en-US-AndrewMultilingualNeural').trim(),
    ttsMacVoice: (process.env.TTS_MAC_VOICE ?? 'Samantha').trim(),
    ttsRate: (process.env.TTS_RATE ?? '+0%').trim(),
    youtubeStudioUrl: (process.env.YOUTUBE_STUDIO_URL ?? 'https://studio.youtube.com').trim(),
    youtubeScheduleTimezone: (process.env.YOUTUBE_SCHEDULE_TIMEZONE ?? 'Asia/Ho_Chi_Minh').trim(),
    youtubeScheduleTimes: rawTimes.length > 0 ? rawTimes : ['19:00'],
    youtubePlaylistPrefix: (process.env.YOUTUBE_PLAYLIST_PREFIX ?? 'English Shorts').trim(),
  };
}
