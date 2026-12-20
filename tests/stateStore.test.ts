import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  archivePublishedJobDir,
  createInitialJobState,
  getJobDir,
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
    expect(updatedState.clips[0].filePath).toBe(path.join(archivedDir, 'clips', 'scene-1.mp4'));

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
});
