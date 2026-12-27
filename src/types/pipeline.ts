import type { CEFRLevel, JourneyTheme } from './vocab.js';

export type SceneRole = 'hook' | 'example' | 'tip';

export interface ThemePalette {
  name: JourneyTheme;
  accent: string;
  accentSoft: string;
  badgeBg: string;
  badgeText: string;
  gradientFrom: string;
  gradientTo: string;
}

export interface ScenePlan {
  sceneIndex: 1 | 2 | 3;
  role: SceneRole;
  timelineStartSec: number;
  timelineEndSec: number;
  clipTrimDurationSec: number;
  ttsStartSec: number;
  ttsMaxDurationSec: number;
  ttsText: string;
  flowPrompt: string;
}

export interface YouTubeMetadata {
  title: string;
  description: string;
  tags: string[];
  playlistName: string;
  madeForKids: false;
  alteredContent: true;
  language: 'vi-EN';
}

export interface Storyboard {
  vocabId: string;
  word: string;
  ipa: string;
  partOfSpeech: string;
  meaningVi: string;
  definitionEn: string;
  example: string;
  exampleVi: string;
  usageTip: string;
  level: CEFRLevel;
  topic: string;
  emoji: string;
  theme: JourneyTheme;
  palette: ThemePalette;
  totalDurationSec: 20;
  crossfadeSec: number;
  aspectRatio: '9:16';
  promptSource: 'gemini' | 'template';
  characterAnchor: string;
  scenes: [ScenePlan, ScenePlan, ScenePlan];
  youtube: YouTubeMetadata;
  createdAt: string;
}

export type ArtifactStatus = 'pending' | 'completed' | 'failed';

export type ClipProviderType = 'stickman' | 'local-image' | 'gemini-image' | 'google-flow' | 'mock';

export type VisualStyleType =
  | 'auto'
  | '2d-animation'
  | 'b1-minimal'
  | 'b2-colorful'
  | 'b9-whiteboard'
  | 'b10-slice-of-life'
  | 'a1-classic'
  | 'a4-cozy'
  | 'photo';

export type StickmanBgMode = 'procedural' | 'ai-plate';

export type KenBurnsMotionPreset = 'dolly-in' | 'pan-right' | 'pan-left' | 'pull-back';

export interface ClipArtifact {
  sceneIndex: number;
  status: ArtifactStatus;
  filePath?: string;
  imagePath?: string;
  motionPreset?: KenBurnsMotionPreset;
  durationSec?: number;
  provider?: ClipProviderType;
  updatedAt?: string;
  error?: string;
}

export interface TtsArtifact {
  sceneIndex: 1 | 2 | 3;
  status: ArtifactStatus;
  filePath?: string;
  durationSec?: number;
  voice?: string;
  rateUsed?: string;
  updatedAt?: string;
}

export type PublishVisibility = 'schedule' | 'private' | 'unlisted' | 'public';

export type PublishPlatform = 'youtube' | 'facebook' | 'tiktok';

export const ALL_PUBLISH_PLATFORMS: readonly PublishPlatform[] = [
  'youtube',
  'facebook',
  'tiktok',
] as const;

export interface PlatformPublishState {
  status: 'not_published' | 'published' | 'failed';
  visibility?: PublishVisibility;
  scheduledAt?: string;
  videoUrl?: string;
  publishedAt?: string;
  error?: string;
}

export interface YouTubePublishState extends PlatformPublishState {
  playlistName?: string;
}

export type ContentFormat = 'vocab' | 'daily-conversation' | 'produced';

export type NarrativeMode = 'monologue' | 'dialogue';

export interface JobState {
  vocabId: string;
  conversationId?: string;
  producedId?: string;
  format?: ContentFormat;
  genre?: string;
  narrativeMode?: NarrativeMode;
  title?: string;
  level?: CEFRLevel;
  vocabWords?: string[];
  context?: string;
  word: string;
  status: 'planned' | 'in_progress' | 'composed' | 'published' | 'failed';
  briefPath?: string;
  storyboardPath?: string;
  metadataPath?: string;
  clips: ClipArtifact[];
  tts: Array<TtsArtifact | Record<string, unknown>>;
  overlayPaths?: {
    header: string;
    scene1?: string;
    scene2?: string;
    scene3?: string;
    turns?: string[];
    recap?: string;
    beats?: string[];
    outro?: string;
  };
  finalVideoPath?: string;
  finalDurationSec?: number;
  previewSheetPath?: string;
  youtube: YouTubePublishState;
  facebook?: PlatformPublishState;
  tiktok?: PlatformPublishState;
  updatedAt: string;
  lastError?: string;
}

export interface ScheduledSlotEntry {
  vocabId: string;
  word: string;
  format?: ContentFormat;
  scheduledAtIso: string;
  localDate: string;
  localTime: string;
  timezone: string;
  videoUrl?: string;
  status: 'reserved' | 'published';
}

export interface PublishScheduleLedger {
  timezone: string;
  dailyTimes: string[];
  entries: ScheduledSlotEntry[];
}
