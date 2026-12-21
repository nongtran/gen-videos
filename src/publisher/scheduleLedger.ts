import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type {
  ContentFormat,
  PublishPlatform,
  PublishScheduleLedger,
  ScheduledSlotEntry,
} from '../types/pipeline.js';

export interface PlatformScheduleRule {
  filename: string;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  label: string;
}

export const PLATFORM_SCHEDULE_RULES: Record<PublishPlatform, PlatformScheduleRule> = {
  youtube: {
    filename: 'publish-schedule.json',
    minLeadMinutes: 30,
    maxAdvanceDays: 365,
    label: 'YouTube Studio',
  },
  facebook: {
    filename: 'publish-schedule-facebook.json',
    minLeadMinutes: 25,
    maxAdvanceDays: 29,
    label: 'Meta Business Suite (Facebook Reels)',
  },
  tiktok: {
    filename: 'publish-schedule-tiktok.json',
    minLeadMinutes: 20,
    maxAdvanceDays: 10,
    label: 'TikTok Studio',
  },
};

export interface ComputedSlot {
  scheduledAtIso: string;
  localDate: string; // YYYY-MM-DD
  localTime: string; // HH:mm
  studioDateDisplay: string; // e.g., "Dec 20, 2026"
  timezone: string;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getTimezoneParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = fmt.formatToParts(date);
  const getNum = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');

  return {
    year: getNum('year'),
    month: getNum('month'),
    day: getNum('day'),
    hour: getNum('hour') % 24,
    minute: getNum('minute'),
  };
}

/**
 * Converts a wall-clock date/time in an IANA timezone to a UTC Date instance.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const actual = getTimezoneParts(new Date(utcGuess), timeZone);
  const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0);
  const offsetMs = actualAsUtc - utcGuess;
  return new Date(utcGuess - offsetMs);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatStudioDate(year: number, month: number, day: number): string {
  return `${SHORT_MONTHS[month - 1] ?? 'Jan'} ${day}, ${year}`;
}

/**
 * Adapts a YYYY-MM-DD local date to match the active YouTube Studio date input locale
 * (e.g., Vietnamese "19 thg 12, 2026", numeric "19/12/2026", ISO "2026-12-19", or English "Dec 19, 2026").
 */
export function formatDateForStudioLocale(localDate: string, existingInputValue: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  if (!match) return localDate;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const sample = existingInputValue.trim();

  if (/tháng/i.test(sample)) {
    return `${day} Tháng ${month}, ${year}`;
  }
  if (/thg/i.test(sample)) {
    return `${day} thg ${month}, ${year}`;
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(sample)) {
    return `${pad2(day)}/${pad2(month)}/${year}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(sample)) {
    return localDate;
  }
  return formatStudioDate(year, month, day);
}

export function parseDailyTimes(times: string[]): Array<{ hour: number; minute: number; label: string }> {
  const parsed = times
    .map((t) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
      if (!m) return null;
      const hour = Number(m[1]);
      const minute = Number(m[2]);
      if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
      return { hour, minute, label: `${pad2(hour)}:${pad2(minute)}` };
    })
    .filter((v): v is { hour: number; minute: number; label: string } => v !== null)
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));

  return parsed.length > 0 ? parsed : [{ hour: 19, minute: 0, label: '19:00' }];
}

export function computeNextAvailableSlot(
  ledger: PublishScheduleLedger,
  now: Date = new Date(),
  minLeadMinutes = 30,
  maxAdvanceDays = 365,
): ComputedSlot {
  const tz = ledger.timezone || 'Asia/Ho_Chi_Minh';
  const slotsPerDay = parseDailyTimes(ledger.dailyTimes);
  const bookedKeys = new Set(ledger.entries.map((e) => `${e.localDate} ${e.localTime}`));
  const earliestMs = now.getTime() + minLeadMinutes * 60_000;
  const latestMs = now.getTime() + maxAdvanceDays * 86_400_000;

  const startLocal = getTimezoneParts(now, tz);
  const baseUtcDay = Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day);

  for (let dayOffset = 0; dayOffset <= maxAdvanceDays; dayOffset++) {
    const candidateDay = new Date(baseUtcDay + dayOffset * 86_400_000);
    const year = candidateDay.getUTCFullYear();
    const month = candidateDay.getUTCMonth() + 1;
    const day = candidateDay.getUTCDate();
    const localDate = `${year}-${pad2(month)}-${pad2(day)}`;

    for (const slot of slotsPerDay) {
      const key = `${localDate} ${slot.label}`;
      if (bookedKeys.has(key)) continue;

      const utcDate = zonedWallTimeToUtc(year, month, day, slot.hour, slot.minute, tz);
      if (utcDate.getTime() < earliestMs) continue;
      if (utcDate.getTime() > latestMs) continue;

      return {
        scheduledAtIso: utcDate.toISOString(),
        localDate,
        localTime: slot.label,
        studioDateDisplay: formatStudioDate(year, month, day),
        timezone: tz,
      };
    }
  }

  throw new Error(
    `Could not find an available publication slot within the next ${maxAdvanceDays} days.`,
  );
}

export function validateScheduleHorizon(
  slot: ComputedSlot,
  platform: PublishPlatform,
  now: Date = new Date(),
): void {
  const rule = PLATFORM_SCHEDULE_RULES[platform];
  const slotMs = new Date(slot.scheduledAtIso).getTime();
  const minMs = now.getTime() + rule.minLeadMinutes * 60_000;
  const maxMs = now.getTime() + rule.maxAdvanceDays * 86_400_000;

  if (slotMs < minMs) {
    throw new Error(
      `${rule.label} requires scheduling at least ${rule.minLeadMinutes} minutes in the future (got ${slot.localDate} ${slot.localTime} ${slot.timezone}).`,
    );
  }
  if (slotMs > maxMs) {
    throw new Error(
      `${rule.label} only allows scheduling up to ${rule.maxAdvanceDays} days ahead (got ${slot.localDate} ${slot.localTime} ${slot.timezone}). Try fewer videos with --limit or add more daily slots in .env.`,
    );
  }
}

export function parseManualScheduleSlot(raw: string, timeZone: string): ComputedSlot {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) {
    throw new Error(`Invalid --schedule-at format "${raw}". Expected "YYYY-MM-DD HH:mm" (e.g. "2026-12-20 19:00").`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);

  const utcDate = zonedWallTimeToUtc(year, month, day, hour, minute, timeZone);
  return {
    scheduledAtIso: utcDate.toISOString(),
    localDate: `${year}-${pad2(month)}-${pad2(day)}`,
    localTime: `${pad2(hour)}:${pad2(minute)}`,
    studioDateDisplay: formatStudioDate(year, month, day),
    timezone: timeZone,
  };
}

export interface ScheduleLedgerOptions {
  platform?: PublishPlatform;
  filename?: string;
  minLeadMinutes?: number;
  maxAdvanceDays?: number;
}

export class ScheduleLedgerStore {
  private readonly ledgerPath: string;
  private readonly timezone: string;
  private readonly dailyTimes: string[];
  private readonly platform: PublishPlatform;
  private readonly minLeadMinutes: number;
  private readonly maxAdvanceDays: number;

  constructor(
    outputDir: string,
    timezone: string,
    dailyTimes: string[],
    options: ScheduleLedgerOptions = {},
  ) {
    this.platform = options.platform ?? 'youtube';
    const rule = PLATFORM_SCHEDULE_RULES[this.platform];
    this.ledgerPath = path.join(outputDir, options.filename ?? rule.filename);
    this.timezone = timezone;
    this.dailyTimes = dailyTimes;
    this.minLeadMinutes = options.minLeadMinutes ?? rule.minLeadMinutes;
    this.maxAdvanceDays = options.maxAdvanceDays ?? rule.maxAdvanceDays;
  }

  getLedgerPath(): string {
    return this.ledgerPath;
  }

  async load(): Promise<PublishScheduleLedger> {
    try {
      const raw = await fs.readFile(this.ledgerPath, 'utf-8');
      const parsed = JSON.parse(raw) as PublishScheduleLedger;
      return {
        timezone: this.timezone,
        dailyTimes: this.dailyTimes,
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      };
    } catch {
      return {
        timezone: this.timezone,
        dailyTimes: this.dailyTimes,
        entries: [],
      };
    }
  }

  async save(ledger: PublishScheduleLedger): Promise<void> {
    await fs.mkdir(path.dirname(this.ledgerPath), { recursive: true });
    await fs.writeFile(this.ledgerPath, JSON.stringify(ledger, null, 2), 'utf-8');
  }

  async previewNextSlot(manualScheduleAt?: string, now: Date = new Date()): Promise<ComputedSlot> {
    if (manualScheduleAt) {
      const slot = parseManualScheduleSlot(manualScheduleAt, this.timezone);
      validateScheduleHorizon(slot, this.platform, now);
      return slot;
    }
    const ledger = await this.load();
    try {
      return computeNextAvailableSlot(ledger, now, this.minLeadMinutes, this.maxAdvanceDays);
    } catch {
      const rule = PLATFORM_SCHEDULE_RULES[this.platform];
      throw new Error(
        `No available schedule slot on ${rule.label} within its ${this.maxAdvanceDays}-day window. Use --limit to batch fewer videos, add more daily times in .env, or use --visibility public.`,
      );
    }
  }

  async recordPublishedSlot(
    vocabId: string,
    word: string,
    slot: ComputedSlot,
    videoUrl?: string,
    format?: ContentFormat,
  ): Promise<void> {
    const ledger = await this.load();
    const filtered = ledger.entries.filter((e) => e.vocabId !== vocabId);
    const entry: ScheduledSlotEntry = {
      vocabId,
      word,
      ...(format ? { format } : {}),
      scheduledAtIso: slot.scheduledAtIso,
      localDate: slot.localDate,
      localTime: slot.localTime,
      timezone: slot.timezone,
      videoUrl,
      status: 'published',
    };
    filtered.push(entry);
    ledger.entries = filtered;
    await this.save(ledger);
  }
}

export function createPlatformLedgerStore(
  platform: PublishPlatform,
  config: AppConfig,
  options: { dailyTimesOverride?: string[] } = {},
): ScheduleLedgerStore {
  switch (platform) {
    case 'youtube':
      return new ScheduleLedgerStore(
        config.outputDir,
        config.youtubeScheduleTimezone,
        options.dailyTimesOverride ?? config.youtubeScheduleTimes,
        { platform: 'youtube' },
      );
    case 'facebook':
      return new ScheduleLedgerStore(
        config.outputDir,
        config.facebookScheduleTimezone,
        options.dailyTimesOverride ?? config.facebookScheduleTimes,
        { platform: 'facebook' },
      );
    case 'tiktok':
      return new ScheduleLedgerStore(
        config.outputDir,
        config.tiktokScheduleTimezone,
        options.dailyTimesOverride ?? config.tiktokScheduleTimes,
        { platform: 'tiktok' },
      );
  }
}
