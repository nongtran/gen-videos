import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type { JobState, ScheduledSlotEntry, Storyboard } from '../types/pipeline.js';
import { loadAllVocab } from '../loader/vocabLoader.js';
import { ScheduleLedgerStore } from '../publisher/scheduleLedger.js';
import {
  CONVERSATIONS_SUBDIR,
  getConversationsRootDir,
  getProducedRootDir,
  loadJobState,
  PRODUCED_SUBDIR,
  PUBLISHED_SUBDIR,
} from './stateStore.js';

export const SUMMARY_FILENAME = 'SUMMARY.md';

export interface PublishedVideoEntry {
  vocabId: string;
  word: string;
  level?: string;
  meaningVi?: string;
  visibility?: string;
  scheduledLocal?: string;
  scheduledAtIso?: string;
  publishedAt?: string;
  videoUrl?: string;
  playlistName?: string;
  facebookStatus?: 'not_published' | 'published' | 'failed';
  facebookScheduledLocal?: string;
  facebookUrl?: string;
  tiktokStatus?: 'not_published' | 'published' | 'failed';
  tiktokScheduledLocal?: string;
  tiktokUrl?: string;
}

export interface CreatedPendingVideoEntry {
  vocabId: string;
  word: string;
  level?: string;
  meaningVi?: string;
  finalVideoPath?: string;
  updatedAt?: string;
}

export interface LevelBreakdownEntry {
  level: string;
  total: number;
  created: number;
  published: number;
  remaining: number;
}

export interface ConversationSummaryEntry {
  conversationId: string;
  title: string;
  level?: string;
  vocabWords: string[];
  durationSec?: number;
  scheduledLocal?: string;
  scheduledAtIso?: string;
  publishedAt?: string;
  videoUrl?: string;
  facebookStatus?: 'not_published' | 'published' | 'failed';
  facebookScheduledLocal?: string;
  facebookUrl?: string;
  tiktokStatus?: 'not_published' | 'published' | 'failed';
  tiktokScheduledLocal?: string;
  tiktokUrl?: string;
  updatedAt?: string;
}

export interface ConversationLevelBreakdownEntry {
  level: string;
  created: number;
  published: number;
  publishedFacebook: number;
  publishedTikTok: number;
  readyToPublish: number;
  incomplete: number;
}

export interface ConversationPipelineSummaryData {
  byLevel: ConversationLevelBreakdownEntry[];
  totalCreated: number;
  totalPublished: number;
  totalPublishedFacebook: number;
  totalPublishedTikTok: number;
  totalReadyToPublish: number;
  totalIncomplete: number;
  publishedVideos: ConversationSummaryEntry[];
  readyToPublishVideos: ConversationSummaryEntry[];
}

export interface ProducedSummaryEntry {
  producedId: string;
  title: string;
  genre: string;
  narrativeMode?: string;
  level?: string;
  durationSec?: number;
  scheduledLocal?: string;
  scheduledAtIso?: string;
  publishedAt?: string;
  videoUrl?: string;
  facebookStatus?: 'not_published' | 'published' | 'failed';
  facebookScheduledLocal?: string;
  facebookUrl?: string;
  tiktokStatus?: 'not_published' | 'published' | 'failed';
  tiktokScheduledLocal?: string;
  tiktokUrl?: string;
  updatedAt?: string;
}

export interface ProducedGenreBreakdownEntry {
  genre: string;
  created: number;
  published: number;
  publishedFacebook: number;
  publishedTikTok: number;
  readyToPublish: number;
  incomplete: number;
}

export interface ProducedPipelineSummaryData {
  byGenre: ProducedGenreBreakdownEntry[];
  totalCreated: number;
  totalPublished: number;
  totalPublishedFacebook: number;
  totalPublishedTikTok: number;
  totalReadyToPublish: number;
  totalIncomplete: number;
  publishedVideos: ProducedSummaryEntry[];
  readyToPublishVideos: ProducedSummaryEntry[];
}

export interface PipelineSummaryData {
  generatedAt: string;
  timezone: string;
  vocabCatalogAvailable: boolean;
  totalNeeded: number;
  totalCreated: number;
  totalPublished: number;
  totalPublishedFacebook: number;
  totalPublishedTikTok: number;
  totalReadyToPublish: number;
  totalRemaining: number;
  totalIncomplete: number;
  byLevel: LevelBreakdownEntry[];
  publishedVideos: PublishedVideoEntry[];
  readyToPublishVideos: CreatedPendingVideoEntry[];
  conversations: ConversationPipelineSummaryData;
  produced: ProducedPipelineSummaryData;
}

export interface BuildSummaryOptions {
  outputDir: string;
  resourcesDir?: string;
  vocabItems?: EnrichedVocabItem[];
  timezone?: string;
  dailyTimes?: string[];
}

interface ScannedJob {
  vocabId: string;
  jobDir: string;
  state: JobState;
  isArchived: boolean;
  hasFinalVideo: boolean;
  finalVideoPath?: string;
}

export function getSummaryPath(outputDir: string): string {
  return path.join(outputDir, SUMMARY_FILENAME);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function loadStoryboardFallback(jobDir: string): Promise<Pick<Storyboard, 'level' | 'meaningVi'> | null> {
  try {
    const raw = await fs.readFile(path.join(jobDir, 'storyboard.json'), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<Storyboard>;
    if (parsed.level || parsed.meaningVi) {
      return {
        level: parsed.level ?? 'B1',
        meaningVi: parsed.meaningVi ?? '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function scanJobsInDir(dirPath: string, isArchived: boolean): Promise<ScannedJob[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const jobs: ScannedJob[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) {
        continue;
      }
      if (
        !isArchived &&
        (entry.name === PUBLISHED_SUBDIR ||
          entry.name === CONVERSATIONS_SUBDIR ||
          entry.name === PRODUCED_SUBDIR)
      ) {
        continue;
      }

      const jobDir = path.join(dirPath, entry.name);
      const state = await loadJobState(jobDir);
      if (!state) continue;

      const candidatePaths = [
        state.finalVideoPath,
        path.join(jobDir, 'final.mp4'),
      ].filter((p): p is string => Boolean(p));

      let resolvedFinalPath: string | undefined;
      for (const candidate of candidatePaths) {
        if (await fileExists(candidate)) {
          resolvedFinalPath = candidate;
          break;
        }
      }

      jobs.push({
        vocabId: state.vocabId,
        jobDir,
        state,
        isArchived,
        hasFinalVideo: Boolean(resolvedFinalPath),
        finalVideoPath: resolvedFinalPath ?? state.finalVideoPath,
      });
    }

    return jobs;
  } catch {
    return [];
  }
}

function formatDateTimeInTz(isoString: string, timeZone: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;

  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(date);
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}`;
  } catch {
    return isoString;
  }
}

function escapeMdCell(value: string | undefined): string {
  if (!value) return '-';
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '-';
}

function formatPercent(part: number, total: number): string {
  if (total <= 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

type CatalogEntry = Pick<EnrichedVocabItem, 'id' | 'word' | 'level' | 'meaningVi'>;

export const CATALOG_CACHE_FILENAME = 'vocab-catalog-cache.json';

const CEFR_LEVEL_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

async function saveCatalogCache(outputDir: string, items: CatalogEntry[]): Promise<void> {
  try {
    await fs.mkdir(outputDir, { recursive: true });
    const cachePath = path.join(outputDir, CATALOG_CACHE_FILENAME);
    const payload = {
      updatedAt: new Date().toISOString(),
      total: items.length,
      items: items.map(({ id, word, level, meaningVi }) => ({ id, word, level, meaningVi })),
    };
    await fs.writeFile(`${cachePath}.tmp`, JSON.stringify(payload, null, 2), 'utf-8');
    await fs.rename(`${cachePath}.tmp`, cachePath);
  } catch {
    // Cache is best-effort
  }
}

async function loadCatalogCache(outputDir: string): Promise<CatalogEntry[] | null> {
  try {
    const raw = await fs.readFile(path.join(outputDir, CATALOG_CACHE_FILENAME), 'utf-8');
    const parsed = JSON.parse(raw) as { items?: CatalogEntry[] };
    return Array.isArray(parsed.items) ? parsed.items : null;
  } catch {
    return null;
  }
}

export async function buildPipelineSummary(options: BuildSummaryOptions): Promise<PipelineSummaryData> {
  const timezone = options.timezone ?? 'Asia/Ho_Chi_Minh';
  const dailyTimes = options.dailyTimes ?? ['19:00'];

  let vocabItems: CatalogEntry[] = [];
  let vocabCatalogAvailable = false;

  if (options.vocabItems) {
    vocabItems = options.vocabItems;
    vocabCatalogAvailable = true;
  } else if (options.resourcesDir) {
    try {
      const loaded = await loadAllVocab(options.resourcesDir);
      if (loaded.items.length > 0) {
        vocabItems = loaded.items;
        vocabCatalogAvailable = true;
      }
    } catch {
      vocabCatalogAvailable = false;
    }
  }

  if (vocabCatalogAvailable) {
    await saveCatalogCache(options.outputDir, vocabItems);
  } else {
    const cached = await loadCatalogCache(options.outputDir);
    if (cached && cached.length > 0) {
      vocabItems = cached;
      vocabCatalogAvailable = true;
    }
  }

  const vocabById = new Map<string, CatalogEntry>();
  for (const item of vocabItems) {
    vocabById.set(item.id, item);
  }

  const [activeJobs, archivedJobs] = await Promise.all([
    scanJobsInDir(options.outputDir, false),
    scanJobsInDir(path.join(options.outputDir, PUBLISHED_SUBDIR), true),
  ]);

  const ledgerStore = new ScheduleLedgerStore(options.outputDir, timezone, dailyTimes, {
    platform: 'youtube',
  });
  const fbLedgerStore = new ScheduleLedgerStore(options.outputDir, timezone, dailyTimes, {
    platform: 'facebook',
  });
  const ttLedgerStore = new ScheduleLedgerStore(options.outputDir, timezone, dailyTimes, {
    platform: 'tiktok',
  });
  const [ledger, fbLedger, ttLedger] = await Promise.all([
    ledgerStore.load(),
    fbLedgerStore.load(),
    ttLedgerStore.load(),
  ]);
  const ledgerById = new Map<string, ScheduledSlotEntry>();
  for (const entry of ledger.entries) {
    ledgerById.set(entry.vocabId, entry);
  }
  const fbLedgerById = new Map<string, ScheduledSlotEntry>();
  for (const entry of fbLedger.entries) {
    fbLedgerById.set(entry.vocabId, entry);
  }
  const ttLedgerById = new Map<string, ScheduledSlotEntry>();
  for (const entry of ttLedger.entries) {
    ttLedgerById.set(entry.vocabId, entry);
  }

  // Merge jobs by vocabId; prefer published/archived state if duplicated
  const jobById = new Map<string, ScannedJob>();
  for (const job of activeJobs) {
    jobById.set(job.vocabId, job);
  }
  for (const job of archivedJobs) {
    const existing = jobById.get(job.vocabId);
    const existingPublished =
      existing && (existing.state.status === 'published' || existing.state.youtube.status === 'published');
    if (!existing || !existingPublished) {
      jobById.set(job.vocabId, job);
    }
  }

  const publishedMap = new Map<string, PublishedVideoEntry>();
  const readyMap = new Map<string, CreatedPendingVideoEntry>();
  const createdIds = new Set<string>();
  const publishedIds = new Set<string>();
  const publishedFacebookIds = new Set<string>();
  const publishedTikTokIds = new Set<string>();
  let totalIncomplete = 0;

  for (const job of jobById.values()) {
    const { state, jobDir, hasFinalVideo } = job;
    const vocab = vocabById.get(job.vocabId);
    const fallback = !vocab ? await loadStoryboardFallback(jobDir) : null;
    const level = vocab?.level ?? fallback?.level;
    const meaningVi = vocab?.meaningVi ?? fallback?.meaningVi;
    const ledgerEntry = ledgerById.get(job.vocabId);
    const fbLedgerEntry = fbLedgerById.get(job.vocabId);
    const ttLedgerEntry = ttLedgerById.get(job.vocabId);

    const isFacebookPublished =
      state.facebook?.status === 'published' || fbLedgerEntry?.status === 'published';
    const isTikTokPublished =
      state.tiktok?.status === 'published' || ttLedgerEntry?.status === 'published';

    if (isFacebookPublished) publishedFacebookIds.add(job.vocabId);
    if (isTikTokPublished) publishedTikTokIds.add(job.vocabId);

    const isPublished =
      job.isArchived ||
      state.status === 'published' ||
      state.youtube.status === 'published' ||
      ledgerEntry?.status === 'published';

    const isCreated =
      isPublished ||
      isFacebookPublished ||
      isTikTokPublished ||
      (hasFinalVideo && (state.status === 'composed' || Boolean(state.finalVideoPath)));

    if (isPublished) {
      publishedIds.add(job.vocabId);
      createdIds.add(job.vocabId);

      const scheduledLocal = ledgerEntry
        ? `${ledgerEntry.localDate} ${ledgerEntry.localTime}`
        : state.youtube.scheduledAt
          ? formatDateTimeInTz(state.youtube.scheduledAt, timezone)
          : undefined;

      const facebookScheduledLocal = fbLedgerEntry
        ? `${fbLedgerEntry.localDate} ${fbLedgerEntry.localTime}`
        : state.facebook?.scheduledAt
          ? formatDateTimeInTz(state.facebook.scheduledAt, timezone)
          : undefined;

      const tiktokScheduledLocal = ttLedgerEntry
        ? `${ttLedgerEntry.localDate} ${ttLedgerEntry.localTime}`
        : state.tiktok?.scheduledAt
          ? formatDateTimeInTz(state.tiktok.scheduledAt, timezone)
          : undefined;

      publishedMap.set(job.vocabId, {
        vocabId: job.vocabId,
        word: state.word || vocab?.word || ledgerEntry?.word || job.vocabId,
        level,
        meaningVi,
        visibility: state.youtube.visibility ?? (ledgerEntry ? 'schedule' : undefined),
        scheduledLocal,
        scheduledAtIso: ledgerEntry?.scheduledAtIso ?? state.youtube.scheduledAt,
        publishedAt: state.youtube.publishedAt,
        videoUrl: state.youtube.videoUrl ?? ledgerEntry?.videoUrl,
        playlistName: state.youtube.playlistName,
        facebookStatus: isFacebookPublished ? 'published' : (state.facebook?.status ?? 'not_published'),
        facebookScheduledLocal,
        facebookUrl: state.facebook?.videoUrl ?? fbLedgerEntry?.videoUrl,
        tiktokStatus: isTikTokPublished ? 'published' : (state.tiktok?.status ?? 'not_published'),
        tiktokScheduledLocal,
        tiktokUrl: state.tiktok?.videoUrl ?? ttLedgerEntry?.videoUrl,
      });
    } else if (isCreated) {
      createdIds.add(job.vocabId);
      readyMap.set(job.vocabId, {
        vocabId: job.vocabId,
        word: state.word || vocab?.word || job.vocabId,
        level,
        meaningVi,
        finalVideoPath: job.finalVideoPath,
        updatedAt: state.updatedAt,
      });
    } else {
      totalIncomplete++;
    }
  }

  // Include any published vocab entries recorded in publish-schedule.json that don't have a local job dir
  const isConversationEntry = (entry: ScheduledSlotEntry): boolean =>
    entry.format === 'daily-conversation' || entry.vocabId.startsWith('conv-');
  const isProducedEntry = (entry: ScheduledSlotEntry): boolean =>
    entry.format === 'produced' || entry.vocabId.startsWith('prod-');

  for (const entry of ledger.entries) {
    if (
      entry.status !== 'published' ||
      publishedMap.has(entry.vocabId) ||
      isConversationEntry(entry) ||
      isProducedEntry(entry)
    ) {
      continue;
    }
    const vocab = vocabById.get(entry.vocabId);
    publishedIds.add(entry.vocabId);
    createdIds.add(entry.vocabId);
    publishedMap.set(entry.vocabId, {
      vocabId: entry.vocabId,
      word: entry.word || vocab?.word || entry.vocabId,
      level: vocab?.level,
      meaningVi: vocab?.meaningVi,
      visibility: 'schedule',
      scheduledLocal: `${entry.localDate} ${entry.localTime}`,
      scheduledAtIso: entry.scheduledAtIso,
      videoUrl: entry.videoUrl,
    });
  }

  const publishedVideos = Array.from(publishedMap.values()).sort((a, b) => {
    const keyA = a.scheduledAtIso ?? a.publishedAt ?? '';
    const keyB = b.scheduledAtIso ?? b.publishedAt ?? '';
    if (keyA !== keyB) return keyA.localeCompare(keyB);
    return a.vocabId.localeCompare(b.vocabId);
  });

  const readyToPublishVideos = Array.from(readyMap.values()).sort((a, b) => {
    const keyA = a.updatedAt ?? '';
    const keyB = b.updatedAt ?? '';
    if (keyA !== keyB) return keyB.localeCompare(keyA);
    return a.vocabId.localeCompare(b.vocabId);
  });

  const levelOrder = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const levelMap = new Map<string, LevelBreakdownEntry>();
  if (vocabCatalogAvailable) {
    for (const item of vocabItems) {
      const existing = levelMap.get(item.level) ?? {
        level: item.level,
        total: 0,
        created: 0,
        published: 0,
        remaining: 0,
      };
      existing.total++;
      if (createdIds.has(item.id)) existing.created++;
      if (publishedIds.has(item.id)) existing.published++;
      levelMap.set(item.level, existing);
    }
    for (const row of levelMap.values()) {
      row.remaining = Math.max(0, row.total - row.created);
    }
  }

  const byLevel = Array.from(levelMap.values()).sort((a, b) => {
    const idxA = levelOrder.indexOf(a.level);
    const idxB = levelOrder.indexOf(b.level);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    return a.level.localeCompare(b.level);
  });

  const totalNeeded = vocabCatalogAvailable ? vocabItems.length : Math.max(createdIds.size, jobById.size);
  const totalCreated = createdIds.size;
  const totalPublished = publishedIds.size;
  const totalPublishedFacebook = publishedFacebookIds.size;
  const totalPublishedTikTok = publishedTikTokIds.size;
  const totalReadyToPublish = readyToPublishVideos.length;
  const totalRemaining = Math.max(0, totalNeeded - totalCreated);

  // Scan Daily Conversation jobs in output/conversations/ & output/conversations/published/
  const convRoot = getConversationsRootDir(options.outputDir);
  const [convActiveJobs, convArchivedJobs] = await Promise.all([
    scanJobsInDir(convRoot, false),
    scanJobsInDir(path.join(convRoot, PUBLISHED_SUBDIR), true),
  ]);

  const convJobById = new Map<string, ScannedJob>();
  for (const job of convActiveJobs) {
    convJobById.set(job.vocabId, job);
  }
  for (const job of convArchivedJobs) {
    const existing = convJobById.get(job.vocabId);
    const existingPublished =
      existing && (existing.state.status === 'published' || existing.state.youtube.status === 'published');
    if (!existing || !existingPublished) {
      convJobById.set(job.vocabId, job);
    }
  }

  const convPublishedMap = new Map<string, ConversationSummaryEntry>();
  const convReadyMap = new Map<string, ConversationSummaryEntry>();
  const convCreatedIds = new Set<string>();
  const convPublishedIds = new Set<string>();
  const convPublishedFbIds = new Set<string>();
  const convPublishedTtIds = new Set<string>();
  let convIncomplete = 0;
  const convLevelById = new Map<string, string>();
  const convIncompleteIds = new Set<string>();

  for (const job of convJobById.values()) {
    const { state, hasFinalVideo } = job;
    const convId = state.conversationId ?? job.vocabId;
    if (state.level) convLevelById.set(convId, state.level);
    const ledgerEntry = ledgerById.get(convId);
    const fbLedgerEntry = fbLedgerById.get(convId);
    const ttLedgerEntry = ttLedgerById.get(convId);

    const isFbPublished =
      state.facebook?.status === 'published' || fbLedgerEntry?.status === 'published';
    const isTtPublished =
      state.tiktok?.status === 'published' || ttLedgerEntry?.status === 'published';
    if (isFbPublished) convPublishedFbIds.add(convId);
    if (isTtPublished) convPublishedTtIds.add(convId);

    const isPublished =
      job.isArchived ||
      state.status === 'published' ||
      state.youtube.status === 'published' ||
      ledgerEntry?.status === 'published';
    const isCreated =
      isPublished ||
      isFbPublished ||
      isTtPublished ||
      (hasFinalVideo && (state.status === 'composed' || Boolean(state.finalVideoPath)));

    const words =
      state.vocabWords && state.vocabWords.length > 0
        ? state.vocabWords
        : state.word
          ? state.word.split(',').map((w) => w.trim()).filter(Boolean)
          : [];

    if (isPublished) {
      convPublishedIds.add(convId);
      convCreatedIds.add(convId);
      convPublishedMap.set(convId, {
        conversationId: convId,
        title: state.title || state.word || convId,
        level: state.level,
        vocabWords: words,
        durationSec: state.finalDurationSec,
        scheduledLocal: ledgerEntry
          ? `${ledgerEntry.localDate} ${ledgerEntry.localTime}`
          : state.youtube.scheduledAt
            ? formatDateTimeInTz(state.youtube.scheduledAt, timezone)
            : undefined,
        scheduledAtIso: ledgerEntry?.scheduledAtIso ?? state.youtube.scheduledAt,
        publishedAt: state.youtube.publishedAt,
        videoUrl: state.youtube.videoUrl ?? ledgerEntry?.videoUrl,
        facebookStatus: isFbPublished ? 'published' : (state.facebook?.status ?? 'not_published'),
        facebookScheduledLocal: fbLedgerEntry
          ? `${fbLedgerEntry.localDate} ${fbLedgerEntry.localTime}`
          : state.facebook?.scheduledAt
            ? formatDateTimeInTz(state.facebook.scheduledAt, timezone)
            : undefined,
        facebookUrl: state.facebook?.videoUrl ?? fbLedgerEntry?.videoUrl,
        tiktokStatus: isTtPublished ? 'published' : (state.tiktok?.status ?? 'not_published'),
        tiktokScheduledLocal: ttLedgerEntry
          ? `${ttLedgerEntry.localDate} ${ttLedgerEntry.localTime}`
          : state.tiktok?.scheduledAt
            ? formatDateTimeInTz(state.tiktok.scheduledAt, timezone)
            : undefined,
        tiktokUrl: state.tiktok?.videoUrl ?? ttLedgerEntry?.videoUrl,
        updatedAt: state.updatedAt,
      });
    } else if (isCreated) {
      convCreatedIds.add(convId);
      convReadyMap.set(convId, {
        conversationId: convId,
        title: state.title || state.word || convId,
        level: state.level,
        vocabWords: words,
        durationSec: state.finalDurationSec,
        updatedAt: state.updatedAt,
      });
    } else {
      convIncomplete++;
      convIncompleteIds.add(convId);
    }
  }

  for (const entry of ledger.entries) {
    if (entry.status !== 'published' || !isConversationEntry(entry) || convPublishedMap.has(entry.vocabId)) {
      continue;
    }
    convPublishedIds.add(entry.vocabId);
    convCreatedIds.add(entry.vocabId);
    convPublishedMap.set(entry.vocabId, {
      conversationId: entry.vocabId,
      title: entry.word || entry.vocabId,
      vocabWords: entry.word ? entry.word.split(',').map((w) => w.trim()).filter(Boolean) : [],
      scheduledLocal: `${entry.localDate} ${entry.localTime}`,
      scheduledAtIso: entry.scheduledAtIso,
      videoUrl: entry.videoUrl,
    });
  }

  const convPublishedVideos = Array.from(convPublishedMap.values()).sort((a, b) => {
    const keyA = a.scheduledAtIso ?? a.publishedAt ?? '';
    const keyB = b.scheduledAtIso ?? b.publishedAt ?? '';
    if (keyA !== keyB) return keyA.localeCompare(keyB);
    return a.conversationId.localeCompare(b.conversationId);
  });
  const convReadyVideos = Array.from(convReadyMap.values()).sort((a, b) => {
    const keyA = a.updatedAt ?? '';
    const keyB = b.updatedAt ?? '';
    if (keyA !== keyB) return keyB.localeCompare(keyA);
    return a.conversationId.localeCompare(b.conversationId);
  });

  const convLevelMap = new Map<string, ConversationLevelBreakdownEntry>();
  const bumpConvLevel = (
    ids: Iterable<string>,
    field: Exclude<keyof ConversationLevelBreakdownEntry, 'level'>,
  ): void => {
    for (const id of ids) {
      const lvl = convLevelById.get(id)?.trim() || 'Khác';
      const row = convLevelMap.get(lvl) ?? {
        level: lvl,
        created: 0,
        published: 0,
        publishedFacebook: 0,
        publishedTikTok: 0,
        readyToPublish: 0,
        incomplete: 0,
      };
      row[field]++;
      convLevelMap.set(lvl, row);
    }
  };
  bumpConvLevel(convCreatedIds, 'created');
  bumpConvLevel(convPublishedIds, 'published');
  bumpConvLevel(convPublishedFbIds, 'publishedFacebook');
  bumpConvLevel(convPublishedTtIds, 'publishedTikTok');
  bumpConvLevel(convReadyMap.keys(), 'readyToPublish');
  bumpConvLevel(convIncompleteIds, 'incomplete');
  const convByLevel = Array.from(convLevelMap.values()).sort((a, b) => {
    const idxA = CEFR_LEVEL_ORDER.indexOf(a.level);
    const idxB = CEFR_LEVEL_ORDER.indexOf(b.level);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.level.localeCompare(b.level);
  });

  const conversations: ConversationPipelineSummaryData = {
    byLevel: convByLevel,
    totalCreated: convCreatedIds.size,
    totalPublished: convPublishedIds.size,
    totalPublishedFacebook: convPublishedFbIds.size,
    totalPublishedTikTok: convPublishedTtIds.size,
    totalReadyToPublish: convReadyVideos.length,
    totalIncomplete: convIncomplete,
    publishedVideos: convPublishedVideos,
    readyToPublishVideos: convReadyVideos,
  };

  // Scan Context-Driven Produced videos in output/produced/ & output/produced/published/
  const prodRoot = getProducedRootDir(options.outputDir);
  const [prodActiveJobs, prodArchivedJobs] = await Promise.all([
    scanJobsInDir(prodRoot, false),
    scanJobsInDir(path.join(prodRoot, PUBLISHED_SUBDIR), true),
  ]);

  const prodJobById = new Map<string, ScannedJob>();
  for (const job of prodActiveJobs) {
    prodJobById.set(job.vocabId, job);
  }
  for (const job of prodArchivedJobs) {
    const existing = prodJobById.get(job.vocabId);
    const existingPublished =
      existing && (existing.state.status === 'published' || existing.state.youtube.status === 'published');
    if (!existing || !existingPublished) {
      prodJobById.set(job.vocabId, job);
    }
  }

  const prodPublishedMap = new Map<string, ProducedSummaryEntry>();
  const prodReadyMap = new Map<string, ProducedSummaryEntry>();
  const prodCreatedIds = new Set<string>();
  const prodPublishedIds = new Set<string>();
  const prodPublishedFbIds = new Set<string>();
  const prodPublishedTtIds = new Set<string>();
  const prodGenreById = new Map<string, string>();
  const prodIncompleteIds = new Set<string>();
  let prodIncomplete = 0;

  for (const job of prodJobById.values()) {
    const { state, hasFinalVideo } = job;
    const prodId = state.producedId ?? job.vocabId;
    const genre = state.genre?.trim() || 'other';
    prodGenreById.set(prodId, genre);

    const ledgerEntry = ledgerById.get(prodId);
    const fbLedgerEntry = fbLedgerById.get(prodId);
    const ttLedgerEntry = ttLedgerById.get(prodId);

    const isFbPublished =
      state.facebook?.status === 'published' || fbLedgerEntry?.status === 'published';
    const isTtPublished =
      state.tiktok?.status === 'published' || ttLedgerEntry?.status === 'published';
    if (isFbPublished) prodPublishedFbIds.add(prodId);
    if (isTtPublished) prodPublishedTtIds.add(prodId);

    const isPublished =
      job.isArchived ||
      state.status === 'published' ||
      state.youtube.status === 'published' ||
      ledgerEntry?.status === 'published';
    const isCreated =
      isPublished ||
      isFbPublished ||
      isTtPublished ||
      (hasFinalVideo && (state.status === 'composed' || Boolean(state.finalVideoPath)));

    if (isPublished) {
      prodPublishedIds.add(prodId);
      prodCreatedIds.add(prodId);
      prodPublishedMap.set(prodId, {
        producedId: prodId,
        title: state.title || state.word || prodId,
        genre,
        narrativeMode: state.narrativeMode,
        level: state.level,
        durationSec: state.finalDurationSec,
        scheduledLocal: ledgerEntry
          ? `${ledgerEntry.localDate} ${ledgerEntry.localTime}`
          : state.youtube.scheduledAt
            ? formatDateTimeInTz(state.youtube.scheduledAt, timezone)
            : undefined,
        scheduledAtIso: ledgerEntry?.scheduledAtIso ?? state.youtube.scheduledAt,
        publishedAt: state.youtube.publishedAt,
        videoUrl: state.youtube.videoUrl ?? ledgerEntry?.videoUrl,
        facebookStatus: isFbPublished ? 'published' : (state.facebook?.status ?? 'not_published'),
        facebookScheduledLocal: fbLedgerEntry
          ? `${fbLedgerEntry.localDate} ${fbLedgerEntry.localTime}`
          : state.facebook?.scheduledAt
            ? formatDateTimeInTz(state.facebook.scheduledAt, timezone)
            : undefined,
        facebookUrl: state.facebook?.videoUrl ?? fbLedgerEntry?.videoUrl,
        tiktokStatus: isTtPublished ? 'published' : (state.tiktok?.status ?? 'not_published'),
        tiktokScheduledLocal: ttLedgerEntry
          ? `${ttLedgerEntry.localDate} ${ttLedgerEntry.localTime}`
          : state.tiktok?.scheduledAt
            ? formatDateTimeInTz(state.tiktok.scheduledAt, timezone)
            : undefined,
        tiktokUrl: state.tiktok?.videoUrl ?? ttLedgerEntry?.videoUrl,
        updatedAt: state.updatedAt,
      });
    } else if (isCreated) {
      prodCreatedIds.add(prodId);
      prodReadyMap.set(prodId, {
        producedId: prodId,
        title: state.title || state.word || prodId,
        genre,
        narrativeMode: state.narrativeMode,
        level: state.level,
        durationSec: state.finalDurationSec,
        updatedAt: state.updatedAt,
      });
    } else {
      prodIncomplete++;
      prodIncompleteIds.add(prodId);
    }
  }

  for (const entry of ledger.entries) {
    if (entry.status !== 'published' || !isProducedEntry(entry) || prodPublishedMap.has(entry.vocabId)) {
      continue;
    }
    const inferredGenre = entry.vocabId.split('-')[1] || 'other';
    prodGenreById.set(entry.vocabId, inferredGenre);
    prodPublishedIds.add(entry.vocabId);
    prodCreatedIds.add(entry.vocabId);
    prodPublishedMap.set(entry.vocabId, {
      producedId: entry.vocabId,
      title: entry.word || entry.vocabId,
      genre: inferredGenre,
      scheduledLocal: `${entry.localDate} ${entry.localTime}`,
      scheduledAtIso: entry.scheduledAtIso,
      videoUrl: entry.videoUrl,
    });
  }

  const prodPublishedVideos = Array.from(prodPublishedMap.values()).sort((a, b) => {
    const keyA = a.scheduledAtIso ?? a.publishedAt ?? '';
    const keyB = b.scheduledAtIso ?? b.publishedAt ?? '';
    if (keyA !== keyB) return keyA.localeCompare(keyB);
    return a.producedId.localeCompare(b.producedId);
  });
  const prodReadyVideos = Array.from(prodReadyMap.values()).sort((a, b) => {
    const keyA = a.updatedAt ?? '';
    const keyB = b.updatedAt ?? '';
    if (keyA !== keyB) return keyB.localeCompare(keyA);
    return a.producedId.localeCompare(b.producedId);
  });

  const GENRE_ORDER = ['daily-life', 'worklife', 'funny', 'philosophy'];
  const prodGenreMap = new Map<string, ProducedGenreBreakdownEntry>();
  const bumpProdGenre = (
    ids: Iterable<string>,
    field: Exclude<keyof ProducedGenreBreakdownEntry, 'genre'>,
  ): void => {
    for (const id of ids) {
      const g = prodGenreById.get(id)?.trim() || 'other';
      const row = prodGenreMap.get(g) ?? {
        genre: g,
        created: 0,
        published: 0,
        publishedFacebook: 0,
        publishedTikTok: 0,
        readyToPublish: 0,
        incomplete: 0,
      };
      row[field]++;
      prodGenreMap.set(g, row);
    }
  };
  bumpProdGenre(prodCreatedIds, 'created');
  bumpProdGenre(prodPublishedIds, 'published');
  bumpProdGenre(prodPublishedFbIds, 'publishedFacebook');
  bumpProdGenre(prodPublishedTtIds, 'publishedTikTok');
  bumpProdGenre(prodReadyMap.keys(), 'readyToPublish');
  bumpProdGenre(prodIncompleteIds, 'incomplete');
  const prodByGenre = Array.from(prodGenreMap.values()).sort((a, b) => {
    const idxA = GENRE_ORDER.indexOf(a.genre);
    const idxB = GENRE_ORDER.indexOf(b.genre);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.genre.localeCompare(b.genre);
  });

  const produced: ProducedPipelineSummaryData = {
    byGenre: prodByGenre,
    totalCreated: prodCreatedIds.size,
    totalPublished: prodPublishedIds.size,
    totalPublishedFacebook: prodPublishedFbIds.size,
    totalPublishedTikTok: prodPublishedTtIds.size,
    totalReadyToPublish: prodReadyVideos.length,
    totalIncomplete: prodIncomplete,
    publishedVideos: prodPublishedVideos,
    readyToPublishVideos: prodReadyVideos,
  };

  return {
    generatedAt: new Date().toISOString(),
    timezone,
    vocabCatalogAvailable,
    totalNeeded,
    totalCreated,
    totalPublished,
    totalPublishedFacebook,
    totalPublishedTikTok,
    totalReadyToPublish,
    totalRemaining,
    totalIncomplete,
    byLevel,
    publishedVideos,
    readyToPublishVideos,
    conversations,
    produced,
  };
}

export function formatSummaryMarkdown(data: PipelineSummaryData): string {
  const lines: string[] = [];
  const updatedDisplay = `${formatDateTimeInTz(data.generatedAt, data.timezone)} (${data.timezone})`;

  lines.push('# Video Pipeline Summary');
  lines.push('');
  lines.push(`> Cập nhật lần cuối: **${updatedDisplay}**`);
  if (!data.vocabCatalogAvailable) {
    lines.push('> _Lưu ý: Không thể đọc thư mục từ vựng nguồn (`RESOURCES_DIR`), tổng số video đang tính dựa trên thư mục `output/`._');
  }
  lines.push('');

  lines.push('## Tổng quan');
  lines.push('');
  lines.push('| Chỉ số | Số lượng | Tỷ lệ |');
  lines.push('| --- | ---: | ---: |');
  lines.push(`| Tổng số video cần tạo | **${data.totalNeeded}** | 100% |`);
  lines.push(`| Số video đã tạo (có \`final.mp4\`) | **${data.totalCreated}** | ${formatPercent(data.totalCreated, data.totalNeeded)} |`);
  lines.push(`| Số video đã publish lên YouTube | **${data.totalPublished}** | ${formatPercent(data.totalPublished, data.totalNeeded)} |`);
  lines.push(`| Số video đã publish lên Facebook Reels | **${data.totalPublishedFacebook}** | ${formatPercent(data.totalPublishedFacebook, data.totalNeeded)} |`);
  lines.push(`| Số video đã publish lên TikTok | **${data.totalPublishedTikTok}** | ${formatPercent(data.totalPublishedTikTok, data.totalNeeded)} |`);
  lines.push(`| Số video đã tạo, chờ publish | **${data.totalReadyToPublish}** | ${formatPercent(data.totalReadyToPublish, data.totalNeeded)} |`);
  lines.push(`| Số video chưa tạo | **${data.totalRemaining}** | ${formatPercent(data.totalRemaining, data.totalNeeded)} |`);
  if (data.totalIncomplete > 0) {
    lines.push(`| Job đang tạo dở / lỗi (chưa có \`final.mp4\`) | **${data.totalIncomplete}** | - |`);
  }
  lines.push('');

  const convOverview = data.conversations;
  if (convOverview && (convOverview.totalCreated > 0 || convOverview.totalIncomplete > 0)) {
    lines.push('## Tổng quan video hội thoại (Conversation)');
    lines.push('');
    lines.push('| Chỉ số | Số lượng |');
    lines.push('| --- | ---: |');
    lines.push(`| Số video hội thoại đã tạo (có \`final.mp4\`) | **${convOverview.totalCreated}** |`);
    lines.push(`| Đã publish YouTube Shorts | **${convOverview.totalPublished}** |`);
    lines.push(`| Đã publish Facebook Reels | **${convOverview.totalPublishedFacebook}** |`);
    lines.push(`| Đã publish TikTok | **${convOverview.totalPublishedTikTok}** |`);
    lines.push(`| Đã tạo, chờ publish | **${convOverview.totalReadyToPublish}** |`);
    if (convOverview.totalIncomplete > 0) {
      lines.push(`| Job hội thoại đang dở / lỗi | **${convOverview.totalIncomplete}** |`);
    }
    lines.push('');
  }

  if (data.byLevel.length > 0) {
    lines.push('## Video từ vựng (Vocab) theo trình độ (CEFR)');
    lines.push('');
    lines.push('| Level | Tổng cần tạo | Đã tạo | Đã publish | Còn lại |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const row of data.byLevel) {
      lines.push(`| ${row.level} | ${row.total} | ${row.created} | ${row.published} | ${row.remaining} |`);
    }
    lines.push('');
  }

  const convTop = data.conversations;
  if (convTop && convTop.byLevel.length > 0) {
    lines.push('## Video hội thoại (Conversation) theo trình độ (CEFR)');
    lines.push('');
    lines.push('| Level | Đã tạo | YouTube | Facebook | TikTok | Chờ publish | Đang dở / lỗi |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const row of convTop.byLevel) {
      lines.push(
        `| ${row.level} | ${row.created} | ${row.published} | ${row.publishedFacebook} | ${row.publishedTikTok} | ${row.readyToPublish} | ${row.incomplete} |`,
      );
    }
    lines.push(
      `| **Tổng** | **${convTop.totalCreated}** | **${convTop.totalPublished}** | **${convTop.totalPublishedFacebook}** | **${convTop.totalPublishedTikTok}** | **${convTop.totalReadyToPublish}** | **${convTop.totalIncomplete}** |`,
    );
    lines.push('');
  }

  const prodTop = data.produced;
  if (prodTop && (prodTop.totalCreated > 0 || prodTop.totalIncomplete > 0)) {
    lines.push('## Video Producer theo thể loại (Context-Driven)');
    lines.push('');
    lines.push('| Thể loại | Đã tạo | YouTube | Facebook | TikTok | Chờ publish | Đang dở / lỗi |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const row of prodTop.byGenre) {
      lines.push(
        `| \`${row.genre}\` | ${row.created} | ${row.published} | ${row.publishedFacebook} | ${row.publishedTikTok} | ${row.readyToPublish} | ${row.incomplete} |`,
      );
    }
    lines.push(
      `| **Tổng** | **${prodTop.totalCreated}** | **${prodTop.totalPublished}** | **${prodTop.totalPublishedFacebook}** | **${prodTop.totalPublishedTikTok}** | **${prodTop.totalReadyToPublish}** | **${prodTop.totalIncomplete}** |`,
    );
    lines.push('');
  }

  if (data.readyToPublishVideos.length > 0) {
    lines.push(`## Video đã tạo, chờ publish (${data.readyToPublishVideos.length})`);
    lines.push('');
    lines.push('| # | Word | Level | Nghĩa (VI) | Vocab ID |');
    lines.push('| ---: | --- | --- | --- | --- |');
    data.readyToPublishVideos.forEach((item, idx) => {
      lines.push(
        `| ${idx + 1} | **${escapeMdCell(item.word)}** | ${escapeMdCell(item.level)} | ${escapeMdCell(item.meaningVi)} | \`${item.vocabId}\` |`,
      );
    });
    lines.push('');
  }

  lines.push(`## Danh sách video đã publish lên YouTube (${data.publishedVideos.length})`);
  lines.push('');
  if (data.publishedVideos.length === 0) {
    lines.push('_Chưa có video nào được publish lên YouTube._');
    lines.push('');
  } else {
    const levelOrder = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
    const grouped = new Map<string, PublishedVideoEntry[]>();
    for (const item of data.publishedVideos) {
      const key = item.level?.trim() || 'Khác';
      const bucket = grouped.get(key) ?? [];
      bucket.push(item);
      grouped.set(key, bucket);
    }

    const sortedLevels = Array.from(grouped.keys()).sort((a, b) => {
      const idxA = levelOrder.indexOf(a);
      const idxB = levelOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });

    for (const level of sortedLevels) {
      const items = grouped.get(level) ?? [];
      lines.push(`### Level ${level} (${items.length})`);
      lines.push('');
      lines.push('| # | Word | Nghĩa (VI) | Lịch đăng / Published | YouTube | Facebook | TikTok | Vocab ID |');
      lines.push('| ---: | --- | --- | --- | --- | --- | --- | --- |');
      items.forEach((item, idx) => {
        const timeStr =
          item.scheduledLocal ??
          (item.publishedAt ? formatDateTimeInTz(item.publishedAt, data.timezone) : '-');
        const ytCell = item.videoUrl ? `[Shorts](${item.videoUrl})` : '-';
        const fbCell =
          item.facebookStatus === 'published'
            ? item.facebookUrl
              ? `[Reels](${item.facebookUrl})${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
              : `✓${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
            : '-';
        const ttCell =
          item.tiktokStatus === 'published'
            ? item.tiktokUrl
              ? `[TikTok](${item.tiktokUrl})${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
              : `✓${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
            : '-';
        lines.push(
          `| ${idx + 1} | **${escapeMdCell(item.word)}** | ${escapeMdCell(item.meaningVi)} | ${escapeMdCell(timeStr)} | ${ytCell} | ${fbCell} | ${ttCell} | \`${item.vocabId}\` |`,
        );
      });
      lines.push('');
    }
  }

  const conv = data.conversations;
  if (conv && (conv.totalCreated > 0 || conv.totalIncomplete > 0)) {
    lines.push('---');
    lines.push('');
    lines.push('## Daily Conversation Videos');
    lines.push('');
    if (conv.readyToPublishVideos.length > 0) {
      lines.push(`### Hội thoại đã tạo, chờ publish (${conv.readyToPublishVideos.length})`);
      lines.push('');
      lines.push('| # | Tiêu đề | Level | Từ vựng | Thời lượng | Conversation ID |');
      lines.push('| ---: | --- | --- | --- | ---: | --- |');
      conv.readyToPublishVideos.forEach((item, idx) => {
        const dur = item.durationSec ? `${item.durationSec.toFixed(1)}s` : '-';
        lines.push(
          `| ${idx + 1} | **${escapeMdCell(item.title)}** | ${escapeMdCell(item.level)} | ${escapeMdCell(item.vocabWords.join(', '))} | ${dur} | \`${item.conversationId}\` |`,
        );
      });
      lines.push('');
    }

    if (conv.publishedVideos.length > 0) {
      lines.push(`### Hội thoại đã publish (${conv.publishedVideos.length})`);
      lines.push('');
      lines.push('| # | Tiêu đề | Level | Từ vựng | Lịch đăng | YouTube | Facebook | TikTok | Conversation ID |');
      lines.push('| ---: | --- | --- | --- | --- | --- | --- | --- | --- |');
      conv.publishedVideos.forEach((item, idx) => {
        const timeStr =
          item.scheduledLocal ??
          (item.publishedAt ? formatDateTimeInTz(item.publishedAt, data.timezone) : '-');
        const ytCell = item.videoUrl ? `[Shorts](${item.videoUrl})` : '-';
        const fbCell =
          item.facebookStatus === 'published'
            ? item.facebookUrl
              ? `[Reels](${item.facebookUrl})${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
              : `✓${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
            : '-';
        const ttCell =
          item.tiktokStatus === 'published'
            ? item.tiktokUrl
              ? `[TikTok](${item.tiktokUrl})${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
              : `✓${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
            : '-';
        lines.push(
          `| ${idx + 1} | **${escapeMdCell(item.title)}** | ${escapeMdCell(item.level)} | ${escapeMdCell(item.vocabWords.join(', '))} | ${escapeMdCell(timeStr)} | ${ytCell} | ${fbCell} | ${ttCell} | \`${item.conversationId}\` |`,
        );
      });
      lines.push('');
    }
  }

  const prod = data.produced;
  if (prod && (prod.totalCreated > 0 || prod.totalIncomplete > 0)) {
    lines.push('---');
    lines.push('');
    lines.push('## Video Producer (Context-Driven)');
    lines.push('');
    if (prod.readyToPublishVideos.length > 0) {
      lines.push(`### Video Producer đã tạo, chờ publish (${prod.readyToPublishVideos.length})`);
      lines.push('');
      lines.push('| # | Tiêu đề | Thể loại | Mode | Level | Thời lượng | Produced ID |');
      lines.push('| ---: | --- | --- | --- | --- | ---: | --- |');
      prod.readyToPublishVideos.forEach((item, idx) => {
        const dur = item.durationSec ? `${item.durationSec.toFixed(1)}s` : '-';
        lines.push(
          `| ${idx + 1} | **${escapeMdCell(item.title)}** | \`${escapeMdCell(item.genre)}\` | ${escapeMdCell(item.narrativeMode)} | ${escapeMdCell(item.level)} | ${dur} | \`${item.producedId}\` |`,
        );
      });
      lines.push('');
    }

    if (prod.publishedVideos.length > 0) {
      lines.push(`### Video Producer đã publish (${prod.publishedVideos.length})`);
      lines.push('');
      lines.push('| # | Tiêu đề | Thể loại | Lịch đăng | YouTube | Facebook | TikTok | Produced ID |');
      lines.push('| ---: | --- | --- | --- | --- | --- | --- | --- |');
      prod.publishedVideos.forEach((item, idx) => {
        const timeStr =
          item.scheduledLocal ??
          (item.publishedAt ? formatDateTimeInTz(item.publishedAt, data.timezone) : '-');
        const ytCell = item.videoUrl ? `[Shorts](${item.videoUrl})` : '-';
        const fbCell =
          item.facebookStatus === 'published'
            ? item.facebookUrl
              ? `[Reels](${item.facebookUrl})${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
              : `✓${item.facebookScheduledLocal ? ` (${item.facebookScheduledLocal})` : ''}`
            : '-';
        const ttCell =
          item.tiktokStatus === 'published'
            ? item.tiktokUrl
              ? `[TikTok](${item.tiktokUrl})${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
              : `✓${item.tiktokScheduledLocal ? ` (${item.tiktokScheduledLocal})` : ''}`
            : '-';
        lines.push(
          `| ${idx + 1} | **${escapeMdCell(item.title)}** | \`${escapeMdCell(item.genre)}\` | ${escapeMdCell(timeStr)} | ${ytCell} | ${fbCell} | ${ttCell} | \`${item.producedId}\` |`,
        );
      });
      lines.push('');
    }
  }

  return lines.join('\n');
}

export async function writeSummaryFile(outputDir: string, data: PipelineSummaryData): Promise<string> {
  await fs.mkdir(outputDir, { recursive: true });
  const summaryPath = getSummaryPath(outputDir);
  const tmpPath = `${summaryPath}.tmp`;
  const markdown = formatSummaryMarkdown(data);
  await fs.writeFile(tmpPath, markdown, 'utf-8');
  await fs.rename(tmpPath, summaryPath);
  return summaryPath;
}

export async function updateSummaryFile(
  config: AppConfig,
  options: { vocabItems?: EnrichedVocabItem[] } = {},
): Promise<{ summaryPath: string; data: PipelineSummaryData }> {
  const data = await buildPipelineSummary({
    outputDir: config.outputDir,
    resourcesDir: config.resourcesDir,
    vocabItems: options.vocabItems,
    timezone: config.youtubeScheduleTimezone,
    dailyTimes: config.youtubeScheduleTimes,
  });
  const summaryPath = await writeSummaryFile(config.outputDir, data);
  return { summaryPath, data };
}
