import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ClipProviderType,
  PublishPlatform,
  StickmanBgMode,
  VisualStyleType,
} from './types/pipeline.js';
import { ALL_PUBLISH_PLATFORMS } from './types/pipeline.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');

export type LocalImageModel = 'z-image-turbo' | 'schnell';
export type TtsProviderType = 'auto' | 'kokoro' | 'edge' | 'gemini' | 'macos';
export type KokoroDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export interface AppConfig {
  resourcesDir: string;
  outputDir: string;
  chromeProfileDir: string;
  flowSelectorsPath: string;
  youtubeSelectorsPath: string;
  facebookSelectorsPath: string;
  tiktokSelectorsPath: string;
  geminiApiKey: string;
  geminiModel: string;
  videoProvider: ClipProviderType;
  stickmanStyle: VisualStyleType;
  stickmanBgMode: StickmanBgMode;
  stickmanSfxEnabled: boolean;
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
  ttsProvider: TtsProviderType;
  ttsKokoroVoice: string;
  ttsKokoroDtype: KokoroDtype;
  ttsSpeed: number;
  ttsVoice: string;
  ttsMacVoice: string;
  ttsMacWpm: number;
  ttsRate: string;
  youtubeStudioUrl: string;
  youtubeScheduleTimezone: string;
  youtubeScheduleTimes: string[];
  youtubePlaylistPrefix: string;
  facebookPageId: string;
  facebookPageUrl: string;
  facebookReelsComposerUrl: string;
  facebookScheduleTimezone: string;
  facebookScheduleTimes: string[];
  tiktokChannelUrl: string;
  tiktokStudioUrl: string;
  tiktokScheduleTimezone: string;
  tiktokScheduleTimes: string[];
  convGroupSize: number;
  convTtsSpeed: number;
  convPlaylistPrefix: string;
  convYoutubeScheduleTimes: string[];
  convFacebookScheduleTimes: string[];
  convTiktokScheduleTimes: string[];
  prodYoutubeScheduleTimes: string[];
  prodFacebookScheduleTimes: string[];
  prodTiktokScheduleTimes: string[];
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

export function parseTtsProvider(raw?: string): TtsProviderType {
  const v = (raw ?? 'auto').trim().toLowerCase();
  if (v === 'kokoro' || v === 'edge' || v === 'gemini' || v === 'macos') return v;
  return 'auto';
}

export function parseKokoroDtype(raw?: string): KokoroDtype {
  const v = (raw ?? 'q8').trim().toLowerCase();
  if (v === 'fp32' || v === 'fp16' || v === 'q8' || v === 'q4' || v === 'q4f16') return v;
  return 'q8';
}

export function parseTtsSpeed(raw?: string, fallback = 0.88): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1.5, Math.max(0.5, Number(n.toFixed(2))));
}

export function parseVideoProvider(raw?: string): ClipProviderType {
  const v = (raw ?? 'local-image').trim().toLowerCase();
  if (v === 'stickman' || v === 'stick' || v === 'stick-man') return 'stickman';
  if (v === 'local-image' || v === 'local') return 'local-image';
  if (v === 'gemini-image' || v === 'gemini') return 'gemini-image';
  if (v === 'google-flow' || v === 'flow') return 'google-flow';
  if (v === 'mock') return 'mock';
  throw new Error(
    `Invalid video provider "${raw}". Allowed: stickman, local-image, gemini-image, flow (or google-flow), mock.`,
  );
}

export function parseVisualStyle(raw?: string): VisualStyleType {
  const v = (raw ?? 'auto').trim().toLowerCase();
  const aliases: Record<string, VisualStyleType> = {
    auto: 'auto',
    '2d': '2d-animation',
    '2d-animation': '2d-animation',
    '2d-anime': '2d-animation',
    anime: '2d-animation',
    cartoon: '2d-animation',
    webtoon: '2d-animation',
    b1: 'b1-minimal',
    'b1-minimal': 'b1-minimal',
    minimal: 'b1-minimal',
    b2: 'b2-colorful',
    'b2-colorful': 'b2-colorful',
    colorful: 'b2-colorful',
    b9: 'b9-whiteboard',
    'b9-whiteboard': 'b9-whiteboard',
    whiteboard: 'b9-whiteboard',
    b10: 'b10-slice-of-life',
    'b10-slice-of-life': 'b10-slice-of-life',
    'slice-of-life': 'b10-slice-of-life',
    philosophy: 'b10-slice-of-life',
    a1: 'a1-classic',
    'a1-classic': 'a1-classic',
    a4: 'a4-cozy',
    'a4-cozy': 'a4-cozy',
    cozy: 'a4-cozy',
    photo: 'photo',
    photorealistic: 'photo',
  };
  const matched = aliases[v];
  if (matched) return matched;
  throw new Error(
    `Invalid visual style "${raw}". Allowed: auto, 2d-animation, b1-minimal, b2-colorful, b9-whiteboard, b10-slice-of-life, a1-classic, a4-cozy, photo.`,
  );
}

export function parseStickmanBgMode(raw?: string): StickmanBgMode {
  const v = (raw ?? 'procedural').trim().toLowerCase();
  if (v === 'ai-plate' || v === 'ai' || v === 'plate' || v === 'hybrid') return 'ai-plate';
  return 'procedural';
}

function parseLocalImageModel(raw?: string): LocalImageModel {
  const v = (raw ?? 'z-image-turbo').trim().toLowerCase();
  if (v === 'schnell' || v === 'flux-schnell') return 'schnell';
  return 'z-image-turbo';
}

export function parsePublishPlatforms(raw?: string): PublishPlatform[] {
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'all') {
    return [...ALL_PUBLISH_PLATFORMS];
  }

  const seen = new Set<PublishPlatform>();
  const tokens = raw
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  for (const token of tokens) {
    if (token === 'all') {
      for (const p of ALL_PUBLISH_PLATFORMS) seen.add(p);
    } else if (token === 'youtube' || token === 'yt') {
      seen.add('youtube');
    } else if (token === 'facebook' || token === 'fb') {
      seen.add('facebook');
    } else if (token === 'tiktok' || token === 'tt') {
      seen.add('tiktok');
    } else {
      throw new Error(
        `Invalid publish platform "${token}". Allowed: youtube (yt), facebook (fb), tiktok (tt), all.`,
      );
    }
  }

  if (seen.size === 0) {
    return [...ALL_PUBLISH_PLATFORMS];
  }

  return ALL_PUBLISH_PLATFORMS.filter((p) => seen.has(p));
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseTimeList(raw: string | undefined, fallback: string[]): string[] {
  const parsed = (raw ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : fallback;
}

export function loadConfig(): AppConfig {
  const youtubeScheduleTimes = parseTimeList(process.env.YOUTUBE_SCHEDULE_TIMES, ['19:00']);
  const facebookPageId = (process.env.FACEBOOK_PAGE_ID ?? '61593581220023').trim();
  const facebookPageUrl = (
    process.env.FACEBOOK_PAGE_URL ?? `https://www.facebook.com/profile.php?id=${facebookPageId}`
  ).trim();
  const facebookReelsComposerUrl = (
    process.env.FACEBOOK_REELS_COMPOSER_URL ?? 'https://www.facebook.com/reels/create'
  ).trim();
  const facebookScheduleTimezone = (
    process.env.FACEBOOK_SCHEDULE_TIMEZONE ??
    process.env.YOUTUBE_SCHEDULE_TIMEZONE ??
    'Asia/Ho_Chi_Minh'
  ).trim();
  const facebookScheduleTimes = parseTimeList(
    process.env.FACEBOOK_SCHEDULE_TIMES,
    youtubeScheduleTimes,
  );
  const tiktokScheduleTimezone = (
    process.env.TIKTOK_SCHEDULE_TIMEZONE ??
    process.env.YOUTUBE_SCHEDULE_TIMEZONE ??
    'Asia/Ho_Chi_Minh'
  ).trim();
  const tiktokScheduleTimes = parseTimeList(
    process.env.TIKTOK_SCHEDULE_TIMES,
    youtubeScheduleTimes,
  );
  const convYoutubeScheduleTimes = parseTimeList(
    process.env.CONV_YOUTUBE_SCHEDULE_TIMES,
    ['12:00'],
  );
  const convFacebookScheduleTimes = parseTimeList(
    process.env.CONV_FACEBOOK_SCHEDULE_TIMES,
    convYoutubeScheduleTimes,
  );
  const convTiktokScheduleTimes = parseTimeList(
    process.env.CONV_TIKTOK_SCHEDULE_TIMES,
    convYoutubeScheduleTimes,
  );
  const prodYoutubeScheduleTimes = parseTimeList(
    process.env.PROD_YOUTUBE_SCHEDULE_TIMES,
    ['16:00'],
  );
  const prodFacebookScheduleTimes = parseTimeList(
    process.env.PROD_FACEBOOK_SCHEDULE_TIMES,
    prodYoutubeScheduleTimes,
  );
  const prodTiktokScheduleTimes = parseTimeList(
    process.env.PROD_TIKTOK_SCHEDULE_TIMES,
    prodYoutubeScheduleTimes,
  );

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
    facebookSelectorsPath: path.resolve(PROJECT_ROOT, 'config/facebook-reels-selectors.json'),
    tiktokSelectorsPath: path.resolve(PROJECT_ROOT, 'config/tiktok-studio-selectors.json'),
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim(),
    videoProvider: parseVideoProvider(process.env.VIDEO_PROVIDER),
    stickmanStyle: parseVisualStyle(process.env.STICKMAN_STYLE),
    stickmanBgMode: parseStickmanBgMode(process.env.STICKMAN_BG_MODE),
    stickmanSfxEnabled: !['0', 'false', 'no', 'off'].includes(
      (process.env.STICKMAN_SFX ?? 'true').trim().toLowerCase(),
    ),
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
    ttsKokoroVoice: (process.env.TTS_KOKORO_VOICE ?? 'af_heart').trim(),
    ttsKokoroDtype: parseKokoroDtype(process.env.TTS_KOKORO_DTYPE),
    ttsSpeed: parseTtsSpeed(process.env.TTS_SPEED, 0.88),
    ttsVoice: (process.env.TTS_VOICE ?? 'en-US-AndrewMultilingualNeural').trim(),
    ttsMacVoice: (process.env.TTS_MAC_VOICE ?? 'Samantha').trim(),
    ttsMacWpm: parsePositiveInt(process.env.TTS_MAC_WPM, 145),
    ttsRate: (process.env.TTS_RATE ?? '-12%').trim(),
    youtubeStudioUrl: (process.env.YOUTUBE_STUDIO_URL ?? 'https://studio.youtube.com').trim(),
    youtubeScheduleTimezone: (process.env.YOUTUBE_SCHEDULE_TIMEZONE ?? 'Asia/Ho_Chi_Minh').trim(),
    youtubeScheduleTimes,
    youtubePlaylistPrefix: (process.env.YOUTUBE_PLAYLIST_PREFIX ?? 'English Shorts').trim(),
    facebookPageId,
    facebookPageUrl,
    facebookReelsComposerUrl,
    facebookScheduleTimezone,
    facebookScheduleTimes,
    tiktokChannelUrl: (process.env.TIKTOK_CHANNEL_URL ?? 'https://www.tiktok.com/@learn.with.bi').trim(),
    tiktokStudioUrl: (
      process.env.TIKTOK_STUDIO_URL ?? 'https://www.tiktok.com/tiktokstudio/upload?from=webapp'
    ).trim(),
    tiktokScheduleTimezone,
    tiktokScheduleTimes,
    convGroupSize: Math.min(5, Math.max(3, parsePositiveInt(process.env.CONV_GROUP_SIZE, 4))),
    convTtsSpeed: parseTtsSpeed(process.env.CONV_TTS_SPEED, 0.94),
    convPlaylistPrefix: (process.env.CONV_PLAYLIST_PREFIX ?? 'Daily Conversation').trim(),
    convYoutubeScheduleTimes,
    convFacebookScheduleTimes,
    convTiktokScheduleTimes,
    prodYoutubeScheduleTimes,
    prodFacebookScheduleTimes,
    prodTiktokScheduleTimes,
  };
}
