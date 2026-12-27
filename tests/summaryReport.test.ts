import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EnrichedVocabItem } from '../src/types/vocab.js';
import {
  archivePublishedJobDir,
  createInitialJobState,
  getConversationsRootDir,
  getJobDir,
  getProducedRootDir,
  saveJobState,
} from '../src/pipeline/stateStore.js';
import { ScheduleLedgerStore } from '../src/publisher/scheduleLedger.js';
import {
  buildPipelineSummary,
  formatSummaryMarkdown,
  getSummaryPath,
  writeSummaryFile,
} from '../src/pipeline/summaryReport.js';

function makeVocab(id: string, word: string, level: EnrichedVocabItem['level'], meaningVi: string): EnrichedVocabItem {
  return {
    id,
    word,
    ipa: `/${word}/`,
    partOfSpeech: 'noun',
    meaningVi,
    definitionEn: `Definition of ${word}`,
    example: `Example using ${word}.`,
    exampleVi: `Ví dụ cho ${word}.`,
    usageTip: `Tip for ${word}.`,
    level,
    topic: 'General',
    source: 'Lesson 1',
    journeyId: 'journey-1',
    journeyTitle: 'Journey 1',
    storySetting: 'Office',
    theme: 'indigo',
    emoji: '✨',
    sourceJsonFile: 'lesson-1.json',
  };
}

describe('summaryReport', () => {
  let tmpOut = '';

  afterAll(async () => {
    if (tmpOut) {
      await fs.rm(tmpOut, { recursive: true, force: true });
    }
  });

  it('computes total, created, ready-to-publish, published, and incomplete counts accurately', async () => {
    tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-summary-test-'));

    const vocabItems: EnrichedVocabItem[] = [
      makeVocab('v-1-empathy', 'empathy', 'B2', 'sự đồng cảm'),
      makeVocab('v-2-peers', 'peers', 'B1', 'bạn đồng trang lứa'),
      makeVocab('v-3-decline', 'decline', 'B1', 'suy giảm'),
      makeVocab('v-4-resilient', 'resilient', 'C1', 'kiên cường'),
    ];

    // 1. Published & archived job
    const pubDir = getJobDir(tmpOut, 'v-1-empathy');
    await fs.mkdir(pubDir, { recursive: true });
    const pubFinal = path.join(pubDir, 'final.mp4');
    await fs.writeFile(pubFinal, 'mp4-data');
    const pubState = createInitialJobState('v-1-empathy', 'empathy');
    pubState.status = 'published';
    pubState.finalVideoPath = pubFinal;
    pubState.youtube = {
      status: 'published',
      visibility: 'schedule',
      scheduledAt: '2027-01-04T12:00:00.000Z',
      videoUrl: 'https://youtube.com/shorts/Bh1-131rI6Y',
      playlistName: 'English Shorts B2',
      publishedAt: '2026-12-19T14:48:11.583Z',
    };
    pubState.facebook = {
      status: 'published',
      visibility: 'schedule',
      scheduledAt: '2026-12-20T12:00:00.000Z',
      videoUrl: 'https://www.facebook.com/profile.php?id=61593581220023',
      publishedAt: '2026-12-19T15:00:00.000Z',
    };
    await saveJobState(pubDir, pubState);
    await archivePublishedJobDir(tmpOut, 'v-1-empathy', pubState);

    const ledger = new ScheduleLedgerStore(tmpOut, 'Asia/Ho_Chi_Minh', ['19:00']);
    await ledger.recordPublishedSlot(
      'v-1-empathy',
      'empathy',
      {
        scheduledAtIso: '2027-01-04T12:00:00.000Z',
        localDate: '2027-01-04',
        localTime: '19:00',
        studioDateDisplay: 'Jan 4, 2027',
        timezone: 'Asia/Ho_Chi_Minh',
      },
      'https://youtube.com/shorts/Bh1-131rI6Y',
    );

    // 2. Composed (created) but not yet published job
    const readyDir = getJobDir(tmpOut, 'v-2-peers');
    await fs.mkdir(readyDir, { recursive: true });
    const readyFinal = path.join(readyDir, 'final.mp4');
    await fs.writeFile(readyFinal, 'mp4-data');
    const readyState = createInitialJobState('v-2-peers', 'peers');
    readyState.status = 'composed';
    readyState.finalVideoPath = readyFinal;
    await saveJobState(readyDir, readyState);

    // 3. Failed job (no final.mp4)
    const failedDir = getJobDir(tmpOut, 'v-3-decline');
    await fs.mkdir(failedDir, { recursive: true });
    const failedState = createInitialJobState('v-3-decline', 'decline');
    failedState.status = 'failed';
    failedState.lastError = 'Mock error';
    await saveJobState(failedDir, failedState);

    const summary = await buildPipelineSummary({
      outputDir: tmpOut,
      vocabItems,
      timezone: 'Asia/Ho_Chi_Minh',
      dailyTimes: ['19:00'],
    });

    expect(summary.totalNeeded).toBe(4);
    expect(summary.totalCreated).toBe(2);
    expect(summary.totalPublished).toBe(1);
    expect(summary.totalPublishedFacebook).toBe(1);
    expect(summary.totalPublishedTikTok).toBe(0);
    expect(summary.totalReadyToPublish).toBe(1);
    expect(summary.totalRemaining).toBe(2);
    expect(summary.totalIncomplete).toBe(1);

    expect(summary.publishedVideos).toHaveLength(1);
    expect(summary.publishedVideos[0]).toMatchObject({
      vocabId: 'v-1-empathy',
      word: 'empathy',
      level: 'B2',
      meaningVi: 'sự đồng cảm',
      scheduledLocal: '2027-01-04 19:00',
      videoUrl: 'https://youtube.com/shorts/Bh1-131rI6Y',
    });

    expect(summary.readyToPublishVideos).toHaveLength(1);
    expect(summary.readyToPublishVideos[0]).toMatchObject({
      vocabId: 'v-2-peers',
      word: 'peers',
      level: 'B1',
    });

    const md = formatSummaryMarkdown(summary);
    expect(md).toContain('Tổng số video cần tạo');
    expect(md).toContain('**4**');
    expect(md).toContain('**2**');
    expect(md).toContain('**1**');
    expect(md).toContain('### Level B2 (1)');
    expect(md).toContain('https://youtube.com/shorts/Bh1-131rI6Y');
    expect(md).toContain('empathy');
    expect(md).toContain('peers');

    const writtenPath = await writeSummaryFile(tmpOut, summary);
    expect(writtenPath).toBe(getSummaryPath(tmpOut));
    const diskContent = await fs.readFile(writtenPath, 'utf-8');
    expect(diskContent).toBe(md);
  });

  it('falls back to cached vocab catalog when RESOURCES_DIR becomes unreadable', async () => {
    const cacheOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-summary-cache-'));
    try {
      const vocabItems = [
        makeVocab('v-a', 'alpha', 'A2', 'a'),
        makeVocab('v-b', 'beta', 'B1', 'b'),
        makeVocab('v-c', 'gamma', 'C1', 'c'),
      ];
      const first = await buildPipelineSummary({ outputDir: cacheOut, vocabItems });
      expect(first.totalNeeded).toBe(3);

      const second = await buildPipelineSummary({
        outputDir: cacheOut,
        resourcesDir: path.join(cacheOut, 'does-not-exist'),
      });
      expect(second.vocabCatalogAvailable).toBe(true);
      expect(second.totalNeeded).toBe(3);
      expect(second.byLevel.map((r) => r.level)).toEqual(['A2', 'B1', 'C1']);
    } finally {
      await fs.rm(cacheOut, { recursive: true, force: true });
    }
  });

  it('groups published videos by CEFR level in A1 -> A2 -> B1 -> B2 -> C1 order', () => {
    const md = formatSummaryMarkdown({
      generatedAt: '2026-12-20T08:00:00.000Z',
      timezone: 'Asia/Ho_Chi_Minh',
      vocabCatalogAvailable: true,
      totalNeeded: 4,
      totalCreated: 4,
      totalPublished: 4,
      totalPublishedFacebook: 0,
      totalPublishedTikTok: 0,
      totalReadyToPublish: 0,
      totalRemaining: 0,
      totalIncomplete: 0,
      byLevel: [],
      readyToPublishVideos: [],
      publishedVideos: [
        { vocabId: 'v-c1', word: 'resilient', level: 'C1', meaningVi: 'kiên cường' },
        { vocabId: 'v-b2', word: 'empathy', level: 'B2', meaningVi: 'đồng cảm' },
        { vocabId: 'v-a1', word: 'hello', level: 'A1', meaningVi: 'xin chào' },
        { vocabId: 'v-b1', word: 'revenue', level: 'B1', meaningVi: 'doanh thu' },
      ],
      conversations: {
        byLevel: [],
        totalCreated: 0,
        totalPublished: 0,
        totalPublishedFacebook: 0,
        totalPublishedTikTok: 0,
        totalReadyToPublish: 0,
        totalIncomplete: 0,
        publishedVideos: [],
        readyToPublishVideos: [],
      },
      produced: {
        byGenre: [],
        totalCreated: 0,
        totalPublished: 0,
        totalPublishedFacebook: 0,
        totalPublishedTikTok: 0,
        totalReadyToPublish: 0,
        totalIncomplete: 0,
        publishedVideos: [],
        readyToPublishVideos: [],
      },
    });

    const idxA1 = md.indexOf('### Level A1 (1)');
    const idxB1 = md.indexOf('### Level B1 (1)');
    const idxB2 = md.indexOf('### Level B2 (1)');
    const idxC1 = md.indexOf('### Level C1 (1)');
    expect(idxA1).toBeGreaterThan(-1);
    expect(idxB1).toBeGreaterThan(idxA1);
    expect(idxB2).toBeGreaterThan(idxB1);
    expect(idxC1).toBeGreaterThan(idxB2);
  });

  it('separates Daily Conversation metrics & shared ledger entries from Vocab Spotlight totals', async () => {
    const rootOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-conv-summary-'));
    try {
      const vocabItems = [makeVocab('v-1-empathy', 'empathy', 'B2', 'sự đồng cảm')];
      const convRoot = getConversationsRootDir(rootOut);

      // Composed conversation ready to publish
      const readyConvDir = getJobDir(convRoot, 'conv-work-p1');
      await fs.mkdir(readyConvDir, { recursive: true });
      const readyFinal = path.join(readyConvDir, 'final.mp4');
      await fs.writeFile(readyFinal, 'mp4');
      const readyState = createInitialJobState('conv-work-p1', 'boundary, empathy, milestone');
      readyState.conversationId = 'conv-work-p1';
      readyState.format = 'daily-conversation';
      readyState.title = 'Đặt ranh giới nơi công sở';
      readyState.level = 'B2';
      readyState.vocabWords = ['boundary', 'empathy', 'milestone'];
      readyState.status = 'composed';
      readyState.finalVideoPath = readyFinal;
      readyState.finalDurationSec = 36.4;
      await saveJobState(readyConvDir, readyState);

      // Published conversation recorded in shared YouTube schedule ledger
      const ledger = new ScheduleLedgerStore(rootOut, 'Asia/Ho_Chi_Minh', ['12:00']);
      await ledger.recordPublishedSlot(
        'conv-work-p2',
        'resilience, burnout, delegation',
        {
          scheduledAtIso: '2027-01-05T05:00:00.000Z',
          localDate: '2027-01-05',
          localTime: '12:00',
          studioDateDisplay: 'Jan 5, 2027',
          timezone: 'Asia/Ho_Chi_Minh',
        },
        'https://youtube.com/shorts/convPub2',
        'daily-conversation',
      );

      const summary = await buildPipelineSummary({
        outputDir: rootOut,
        vocabItems,
        timezone: 'Asia/Ho_Chi_Minh',
        dailyTimes: ['19:00'],
      });

      // Vocab Spotlight totals must NOT be polluted by conversation jobs or ledger entries
      expect(summary.totalCreated).toBe(0);
      expect(summary.totalPublished).toBe(0);

      // Daily Conversation totals must reflect both jobs accurately
      expect(summary.conversations.totalCreated).toBe(2);
      expect(summary.conversations.totalReadyToPublish).toBe(1);
      expect(summary.conversations.totalPublished).toBe(1);

      const b2Row = summary.conversations.byLevel.find((r) => r.level === 'B2');
      expect(b2Row).toMatchObject({ created: 1, published: 0, readyToPublish: 1, incomplete: 0 });
      const unknownRow = summary.conversations.byLevel.find((r) => r.level === 'Khác');
      expect(unknownRow).toMatchObject({ created: 1, published: 1 });
      expect(summary.conversations.byLevel.map((r) => r.level)).toEqual(['B2', 'Khác']);

      const md = formatSummaryMarkdown(summary);
      expect(md).toContain('## Tổng quan video hội thoại (Conversation)');
      expect(md.indexOf('## Tổng quan video hội thoại (Conversation)')).toBeLessThan(
        md.indexOf('## Video từ vựng (Vocab) theo trình độ (CEFR)'),
      );
      expect(md).toContain('## Video hội thoại (Conversation) theo trình độ (CEFR)');
      expect(md.indexOf('## Video hội thoại (Conversation) theo trình độ (CEFR)')).toBeLessThan(
        md.indexOf('## Daily Conversation Videos'),
      );
      expect(md).toContain('| B2 | 1 | 0 | 0 | 0 | 1 | 0 |');
      expect(md).toContain('## Daily Conversation Videos');
      expect(md).toContain('Đặt ranh giới nơi công sở');
      expect(md).toContain('https://youtube.com/shorts/convPub2');
    } finally {
      await fs.rm(rootOut, { recursive: true, force: true });
    }
  });

  it('separates Producer (context-driven) metrics by genre from Vocab & Conversation totals', async () => {
    const rootOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-prod-summary-'));
    try {
      const vocabItems = [makeVocab('v-1-empathy', 'empathy', 'B2', 'sự đồng cảm')];
      const prodRoot = getProducedRootDir(rootOut);

      // Composed funny video ready to publish
      const funnyDir = getJobDir(prodRoot, 'prod-funny-sync-111111');
      await fs.mkdir(funnyDir, { recursive: true });
      const funnyFinal = path.join(funnyDir, 'final.mp4');
      await fs.writeFile(funnyFinal, 'mp4');
      const funnyState = createInitialJobState('prod-funny-sync-111111', 'Quick 5-Minute Sync');
      funnyState.producedId = 'prod-funny-sync-111111';
      funnyState.format = 'produced';
      funnyState.genre = 'funny';
      funnyState.narrativeMode = 'dialogue';
      funnyState.title = 'Quick 5-Minute Sync';
      funnyState.level = 'B1';
      funnyState.status = 'composed';
      funnyState.finalVideoPath = funnyFinal;
      funnyState.finalDurationSec = 31.2;
      await saveJobState(funnyDir, funnyState);

      // Published philosophy video in shared ledger at 16:00
      const ledger = new ScheduleLedgerStore(rootOut, 'Asia/Ho_Chi_Minh', ['16:00']);
      await ledger.recordPublishedSlot(
        'prod-philosophy-quiet-222222',
        'Quiet Growth Beats Loud Validation',
        {
          scheduledAtIso: '2027-01-06T09:00:00.000Z',
          localDate: '2027-01-06',
          localTime: '16:00',
          studioDateDisplay: 'Jan 6, 2027',
          timezone: 'Asia/Ho_Chi_Minh',
        },
        'https://youtube.com/shorts/prodPhil1',
        'produced',
      );

      const summary = await buildPipelineSummary({
        outputDir: rootOut,
        vocabItems,
        timezone: 'Asia/Ho_Chi_Minh',
        dailyTimes: ['19:00'],
      });

      // Must NOT leak into vocab or conversation counts
      expect(summary.totalCreated).toBe(0);
      expect(summary.totalPublished).toBe(0);
      expect(summary.conversations.totalCreated).toBe(0);

      // Must populate produced genre breakdown cleanly
      expect(summary.produced.totalCreated).toBe(2);
      expect(summary.produced.totalReadyToPublish).toBe(1);
      expect(summary.produced.totalPublished).toBe(1);
      expect(summary.produced.byGenre.map((r) => r.genre)).toEqual(['funny', 'philosophy']);

      const md = formatSummaryMarkdown(summary);
      expect(md).toContain('## Video Producer theo thể loại (Context-Driven)');
      expect(md).toContain('| `funny` | 1 | 0 | 0 | 0 | 1 | 0 |');
      expect(md).toContain('| `philosophy` | 1 | 1 | 0 | 0 | 0 | 0 |');
      expect(md).toContain('## Video Producer (Context-Driven)');
      expect(md).toContain('Quick 5-Minute Sync');
      expect(md).toContain('https://youtube.com/shorts/prodPhil1');
    } finally {
      await fs.rm(rootOut, { recursive: true, force: true });
    }
  });
});
