import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type { JobState, ScheduledSlotEntry, Storyboard } from '../types/pipeline.js';
import { loadAllVocab } from '../loader/vocabLoader.js';
import { ScheduleLedgerStore } from '../publisher/scheduleLedger.js';
import { loadJobState, PUBLISHED_SUBDIR } from './stateStore.js';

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
      if (!isArchived && entry.name === PUBLISHED_SUBDIR) {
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

export async function buildPipelineSummary(options: BuildSummaryOptions): Promise<PipelineSummaryData> {
  const timezone = options.timezone ?? 'Asia/Ho_Chi_Minh';
  const dailyTimes = options.dailyTimes ?? ['19:00'];

  let vocabItems: EnrichedVocabItem[] = [];
  let vocabCatalogAvailable = false;

  if (options.vocabItems) {
    vocabItems = options.vocabItems;
    vocabCatalogAvailable = true;
  } else if (options.resourcesDir) {
    try {
      const loaded = await loadAllVocab(options.resourcesDir);
      vocabItems = loaded.items;
      vocabCatalogAvailable = true;
    } catch {
      vocabCatalogAvailable = false;
    }
  }

  const vocabById = new Map<string, EnrichedVocabItem>();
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

  // Include any published entries recorded in publish-schedule.json that don't have a local job dir
  for (const entry of ledger.entries) {
    if (entry.status !== 'published' || publishedMap.has(entry.vocabId)) {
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

  if (data.byLevel.length > 0) {
    lines.push('## Tiến độ theo trình độ (CEFR)');
    lines.push('');
    lines.push('| Level | Tổng cần tạo | Đã tạo | Đã publish | Còn lại |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const row of data.byLevel) {
      lines.push(`| ${row.level} | ${row.total} | ${row.created} | ${row.published} | ${row.remaining} |`);
    }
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
