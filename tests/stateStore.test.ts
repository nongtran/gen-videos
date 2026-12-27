import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  archivePublishedJobDir,
  createInitialJobState,
  getConversationsRootDir,
  getJobDir,
  getProducedRootDir,
  getPublishedJobDir,
  listReadyToPublishJobIds,
  resolveExistingJob,
  saveJobState,
} from '../src/pipeline/stateStore.js';

describe('stateStore published archive', () => {
  let tmpOut = '';

  afterAll(async () => {
    if (tmpOut) {
      await fs.rm(tmpOut, { recursive: true, force: true });
    }
  });

  it('archives published job into output/published/<id>, rebases state.json paths, and excludes it from ready list', async () => {
    tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-archive-test-'));
    const vocabId = 'v-test-archive';
    const activeDir = getJobDir(tmpOut, vocabId);
    await fs.mkdir(path.join(activeDir, 'clips'), { recursive: true });
    const finalPath = path.join(activeDir, 'final.mp4');
    await fs.writeFile(finalPath, 'fake-mp4');

    const state = createInitialJobState(vocabId, 'archive');
    state.status = 'published';
    state.finalVideoPath = finalPath;
    state.clips[0] = {
      sceneIndex: 1,
      status: 'completed',
      filePath: path.join(activeDir, 'clips', 'scene-1.mp4'),
    };
    state.youtube = {
      status: 'published',
      videoUrl: 'https://youtube.com/shorts/abc123',
    };
    await saveJobState(activeDir, state);

    const { archivedDir, updatedState } = await archivePublishedJobDir(tmpOut, vocabId, state);
    expect(archivedDir).toBe(getPublishedJobDir(tmpOut, vocabId));
    expect(updatedState.finalVideoPath).toBe(path.join(archivedDir, 'final.mp4'));
    expect(updatedState.clips[0]?.filePath).toBe(path.join(archivedDir, 'clips', 'scene-1.mp4'));

    const resolved = await resolveExistingJob(tmpOut, vocabId);
    expect(resolved?.isArchived).toBe(true);
    expect(resolved?.jobDir).toBe(archivedDir);

    const ready = await listReadyToPublishJobIds(tmpOut);
    expect(ready).toEqual([]);

    // Archived YouTube-only video must still appear as ready for Facebook / TikTok backfill
    const readyForSocial = await listReadyToPublishJobIds(tmpOut, ['facebook', 'tiktok']);
    expect(readyForSocial).toEqual([vocabId]);

    // Once published on Facebook and TikTok, it should no longer appear in ready list
    updatedState.facebook = { status: 'published', videoUrl: 'https://www.facebook.com/profile.php?id=61593581220023' };
    updatedState.tiktok = { status: 'published', videoUrl: 'https://www.tiktok.com/@learn.with.bi' };
    await saveJobState(archivedDir, updatedState);
    expect(await listReadyToPublishJobIds(tmpOut, ['facebook', 'tiktok'])).toEqual([]);
  });

  it('isolates output/conversations/ from vocab ready list and rebases conversation overlayPaths on archive', async () => {
    const rootOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-conv-state-'));
    try {
      const convRoot = getConversationsRootDir(rootOut);
      const convId = 'conv-work-life-p1';
      const convDir = getJobDir(convRoot, convId);
      await fs.mkdir(path.join(convDir, 'overlays'), { recursive: true });
      const finalPath = path.join(convDir, 'final.mp4');
      await fs.writeFile(finalPath, 'fake-conv-mp4');

      const state = createInitialJobState(convId, 'boundary, empathy, milestone');
      state.conversationId = convId;
      state.format = 'daily-conversation';
      state.status = 'composed';
      state.finalVideoPath = finalPath;
      state.overlayPaths = {
        header: path.join(convDir, 'overlays', 'header.png'),
        turns: [
          path.join(convDir, 'overlays', 'turn-1.png'),
          path.join(convDir, 'overlays', 'turn-2.png'),
        ],
        recap: path.join(convDir, 'overlays', 'recap.png'),
      };
      await saveJobState(convDir, state);

      // Root vocab ready list must NOT include conversations/
      expect(await listReadyToPublishJobIds(rootOut, ['youtube'])).toEqual([]);
      // Conversations root ready list MUST include convId
      expect(await listReadyToPublishJobIds(convRoot, ['youtube'])).toEqual([convId]);

      state.status = 'published';
      state.youtube = { status: 'published', videoUrl: 'https://youtube.com/shorts/conv1' };
      const { archivedDir, updatedState } = await archivePublishedJobDir(convRoot, convId, state);
      expect(archivedDir).toBe(path.join(convRoot, 'published', convId));
      expect(updatedState.overlayPaths?.turns).toEqual([
        path.join(archivedDir, 'overlays', 'turn-1.png'),
        path.join(archivedDir, 'overlays', 'turn-2.png'),
      ]);
      expect(updatedState.overlayPaths?.recap).toBe(path.join(archivedDir, 'overlays', 'recap.png'));
    } finally {
      await fs.rm(rootOut, { recursive: true, force: true });
    }
  });

  it('isolates output/produced/ from vocab ready list and rebases produced beats/outro overlays on archive', async () => {
    const rootOut = await fs.mkdtemp(path.join(os.tmpdir(), 'english-video-prod-state-'));
    try {
      const prodRoot = getProducedRootDir(rootOut);
      const prodId = 'prod-philosophy-quiet-growth-abc123';
      const prodDir = getJobDir(prodRoot, prodId);
      await fs.mkdir(path.join(prodDir, 'overlays'), { recursive: true });
      const finalPath = path.join(prodDir, 'final.mp4');
      await fs.writeFile(finalPath, 'fake-prod-mp4');

      const state = createInitialJobState(prodId, 'Why Quiet Growth Beats Loud Validation');
      state.producedId = prodId;
      state.format = 'produced';
      state.genre = 'philosophy';
      state.narrativeMode = 'monologue';
      state.status = 'composed';
      state.briefPath = path.join(prodDir, 'brief.json');
      state.finalVideoPath = finalPath;
      state.overlayPaths = {
        header: path.join(prodDir, 'overlays', 'header.png'),
        beats: [
          path.join(prodDir, 'overlays', 'beat-1.png'),
          path.join(prodDir, 'overlays', 'beat-2.png'),
        ],
        outro: path.join(prodDir, 'overlays', 'outro.png'),
      };
      await saveJobState(prodDir, state);

      // Root vocab ready list must NOT include produced/
      expect(await listReadyToPublishJobIds(rootOut, ['youtube'])).toEqual([]);
      // Produced root ready list MUST include prodId
      expect(await listReadyToPublishJobIds(prodRoot, ['youtube'])).toEqual([prodId]);

      state.status = 'published';
      state.youtube = { status: 'published', videoUrl: 'https://youtube.com/shorts/prod1' };
      const { archivedDir, updatedState } = await archivePublishedJobDir(prodRoot, prodId, state);
      expect(archivedDir).toBe(path.join(prodRoot, 'published', prodId));
      expect(updatedState.briefPath).toBe(path.join(archivedDir, 'brief.json'));
      expect(updatedState.overlayPaths?.beats).toEqual([
        path.join(archivedDir, 'overlays', 'beat-1.png'),
        path.join(archivedDir, 'overlays', 'beat-2.png'),
      ]);
      expect(updatedState.overlayPaths?.outro).toBe(path.join(archivedDir, 'overlays', 'outro.png'));
    } finally {
      await fs.rm(rootOut, { recursive: true, force: true });
    }
  });
});
