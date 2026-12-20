import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeNextAvailableSlot,
  formatDateForStudioLocale,
  parseManualScheduleSlot,
  ScheduleLedgerStore,
  validateScheduleHorizon,
} from '../src/publisher/scheduleLedger.js';
import type { PublishScheduleLedger } from '../src/types/pipeline.js';

describe('scheduleLedger', () => {
  it('picks same-day evening slot when > 30 mins ahead and advances to next day once booked', () => {
    const ledger: PublishScheduleLedger = {
      timezone: 'Asia/Ho_Chi_Minh',
      dailyTimes: ['19:00'],
      entries: [],
    };

    // 2026-12-19 10:00 GMT+7 = 03:00Z
    const morning = new Date('2026-12-19T03:00:00.000Z');
    const first = computeNextAvailableSlot(ledger, morning);
    expect(first.localDate).toBe('2026-12-19');
    expect(first.localTime).toBe('19:00');
    expect(first.studioDateDisplay).toBe('Dec 19, 2026');
    expect(first.scheduledAtIso).toBe('2026-12-19T12:00:00.000Z');

    // After booking 2026-12-19 19:00, next slot moves to 2026-12-20 19:00
    ledger.entries.push({
      vocabId: 'v-1',
      word: 'boundary',
      scheduledAtIso: first.scheduledAtIso,
      localDate: first.localDate,
      localTime: first.localTime,
      timezone: first.timezone,
      status: 'published',
    });

    const second = computeNextAvailableSlot(ledger, morning);
    expect(second.localDate).toBe('2026-12-20');
    expect(second.localTime).toBe('19:00');
    expect(second.studioDateDisplay).toBe('Dec 20, 2026');
  });

  it('supports multiple daily slots and skips slots within 30 minutes of now', () => {
    const ledger: PublishScheduleLedger = {
      timezone: 'Asia/Ho_Chi_Minh',
      dailyTimes: ['12:00', '19:00'],
      entries: [],
    };

    // 2026-12-19 11:45 GMT+7 = 04:45Z (within 30m of 12:00 -> must pick 19:00)
    const almostNoon = new Date('2026-12-19T04:45:00.000Z');
    const slot = computeNextAvailableSlot(ledger, almostNoon);
    expect(slot.localDate).toBe('2026-12-19');
    expect(slot.localTime).toBe('19:00');
  });

  it('parses manual --schedule-at string in local timezone accurately', () => {
    const slot = parseManualScheduleSlot('2026-12-25 19:30', 'Asia/Ho_Chi_Minh');
    expect(slot.localDate).toBe('2026-12-25');
    expect(slot.localTime).toBe('19:30');
    expect(slot.scheduledAtIso).toBe('2026-12-25T12:30:00.000Z');
  });

  it('adapts date strings to Vietnamese, slash, ISO, and English YouTube Studio locales', () => {
    expect(formatDateForStudioLocale('2026-12-20', '19 Tháng 12, 2026')).toBe('20 Tháng 12, 2026');
    expect(formatDateForStudioLocale('2026-12-20', '19 thg 12, 2026')).toBe('20 thg 12, 2026');
    expect(formatDateForStudioLocale('2026-12-20', '19/12/2026')).toBe('20/12/2026');
    expect(formatDateForStudioLocale('2026-12-20', '2026-12-19')).toBe('2026-12-20');
    expect(formatDateForStudioLocale('2026-12-20', 'Dec 19, 2026')).toBe('Dec 20, 2026');
  });

  it('uses independent ledger files per platform and enforces TikTok 10-day / Facebook 29-day horizon', () => {
    const yt = new ScheduleLedgerStore('/tmp/out', 'Asia/Ho_Chi_Minh', ['19:00'], { platform: 'youtube' });
    const fb = new ScheduleLedgerStore('/tmp/out', 'Asia/Ho_Chi_Minh', ['19:00'], { platform: 'facebook' });
    const tt = new ScheduleLedgerStore('/tmp/out', 'Asia/Ho_Chi_Minh', ['19:00'], { platform: 'tiktok' });

    expect(path.basename(yt.getLedgerPath())).toBe('publish-schedule.json');
    expect(path.basename(fb.getLedgerPath())).toBe('publish-schedule-facebook.json');
    expect(path.basename(tt.getLedgerPath())).toBe('publish-schedule-tiktok.json');

    const now = new Date('2026-12-19T03:00:00.000Z'); // 2026-12-19 10:00 GMT+7
    const day12Slot = parseManualScheduleSlot('2026-12-31 19:00', 'Asia/Ho_Chi_Minh');
    expect(() => validateScheduleHorizon(day12Slot, 'tiktok', now)).toThrow(/10 days/);
    expect(() => validateScheduleHorizon(day12Slot, 'facebook', now)).not.toThrow();

    const day35Slot = parseManualScheduleSlot('2027-01-25 19:00', 'Asia/Ho_Chi_Minh');
    expect(() => validateScheduleHorizon(day35Slot, 'facebook', now)).toThrow(/29 days/);
    expect(() => validateScheduleHorizon(day35Slot, 'youtube', now)).not.toThrow();
  });
});
