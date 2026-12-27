import fs from 'node:fs/promises';
import path from 'node:path';
import type { JobState, PlatformPublishState, PublishPlatform } from '../types/pipeline.js';

export const PUBLISHED_SUBDIR = 'published';
export const CONVERSATIONS_SUBDIR = 'conversations';
export const PRODUCED_SUBDIR = 'produced';

export function getConversationsRootDir(outputDir: string): string {
  return path.join(outputDir, CONVERSATIONS_SUBDIR);
}

export function getProducedRootDir(outputDir: string): string {
  return path.join(outputDir, PRODUCED_SUBDIR);
}

export function getPlatformPublishState(
  state: JobState,
  platform: PublishPlatform,
): PlatformPublishState {
  if (platform === 'youtube') {
    return state.youtube ?? { status: 'not_published' };
  }
  return state[platform] ?? { status: 'not_published' };
}

export function createInitialJobState(vocabId: string, word: string): JobState {
  return {
    vocabId,
    word,
    status: 'planned',
    clips: [
      { sceneIndex: 1, status: 'pending' },
      { sceneIndex: 2, status: 'pending' },
      { sceneIndex: 3, status: 'pending' },
    ],
    tts: [
      { sceneIndex: 1, status: 'pending' },
      { sceneIndex: 2, status: 'pending' },
      { sceneIndex: 3, status: 'pending' },
    ],
    youtube: {
      status: 'not_published',
    },
    updatedAt: new Date().toISOString(),
  };
}

export function getJobDir(outputDir: string, vocabId: string): string {
  return path.join(outputDir, vocabId);
}

export function getPublishedJobDir(outputDir: string, vocabId: string): string {
  return path.join(outputDir, PUBLISHED_SUBDIR, vocabId);
}

export function getStatePath(jobDir: string): string {
  return path.join(jobDir, 'state.json');
}

export async function loadJobState(jobDir: string): Promise<JobState | null> {
  try {
    const raw = await fs.readFile(getStatePath(jobDir), 'utf-8');
    return JSON.parse(raw) as JobState;
  } catch {
    return null;
  }
}

/**
 * Looks up an existing job directory in output/<vocabId> first, then output/published/<vocabId>.
 */
export async function resolveExistingJob(
  outputDir: string,
  vocabId: string,
): Promise<{ jobDir: string; state: JobState; isArchived: boolean } | null> {
  const activeDir = getJobDir(outputDir, vocabId);
  const activeState = await loadJobState(activeDir);
  if (activeState) {
    return { jobDir: activeDir, state: activeState, isArchived: false };
  }

  const publishedDir = getPublishedJobDir(outputDir, vocabId);
  const publishedState = await loadJobState(publishedDir);
  if (publishedState) {
    return { jobDir: publishedDir, state: publishedState, isArchived: true };
  }

  return null;
}

export async function saveJobState(jobDir: string, state: JobState): Promise<void> {
  await fs.mkdir(jobDir, { recursive: true });
  state.updatedAt = new Date().toISOString();
  const statePath = getStatePath(jobDir);
  const tmpPath = `${statePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  await fs.rename(tmpPath, statePath);
}

function rebasePath(filePath: string | undefined, fromDir: string, toDir: string): string | undefined {
  if (!filePath) return filePath;
  const rel = path.relative(fromDir, filePath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return filePath;
  }
  return path.join(toDir, rel);
}

export function rebaseJobStatePaths(state: JobState, fromDir: string, toDir: string): JobState {
  const next: JobState = {
    ...state,
    briefPath: rebasePath(state.briefPath, fromDir, toDir),
    storyboardPath: rebasePath(state.storyboardPath, fromDir, toDir),
    metadataPath: rebasePath(state.metadataPath, fromDir, toDir),
    finalVideoPath: rebasePath(state.finalVideoPath, fromDir, toDir),
    clips: state.clips.map((c) => ({
      ...c,
      filePath: rebasePath(c.filePath, fromDir, toDir),
      imagePath: rebasePath(c.imagePath, fromDir, toDir),
    })),
    tts: state.tts.map((t) => {
      const rec = t as { filePath?: string };
      return {
        ...t,
        filePath: rebasePath(rec.filePath, fromDir, toDir),
      };
    }),
  };

  if (state.overlayPaths) {
    next.overlayPaths = {
      header: rebasePath(state.overlayPaths.header, fromDir, toDir) ?? state.overlayPaths.header,
      ...(state.overlayPaths.scene1
        ? { scene1: rebasePath(state.overlayPaths.scene1, fromDir, toDir) ?? state.overlayPaths.scene1 }
        : {}),
      ...(state.overlayPaths.scene2
        ? { scene2: rebasePath(state.overlayPaths.scene2, fromDir, toDir) ?? state.overlayPaths.scene2 }
        : {}),
      ...(state.overlayPaths.scene3
        ? { scene3: rebasePath(state.overlayPaths.scene3, fromDir, toDir) ?? state.overlayPaths.scene3 }
        : {}),
      ...(Array.isArray(state.overlayPaths.turns)
        ? {
            turns: state.overlayPaths.turns.map(
              (p) => rebasePath(p, fromDir, toDir) ?? p,
            ),
          }
        : {}),
      ...(state.overlayPaths.recap
        ? { recap: rebasePath(state.overlayPaths.recap, fromDir, toDir) ?? state.overlayPaths.recap }
        : {}),
      ...(Array.isArray(state.overlayPaths.beats)
        ? {
            beats: state.overlayPaths.beats.map(
              (p) => rebasePath(p, fromDir, toDir) ?? p,
            ),
          }
        : {}),
      ...(state.overlayPaths.outro
        ? { outro: rebasePath(state.overlayPaths.outro, fromDir, toDir) ?? state.overlayPaths.outro }
        : {}),
    };
  }

  return next;
}

/**
 * Moves a published job directory from output/<vocabId> to output/published/<vocabId>
 * and updates all stored paths inside state.json.
 */
export async function archivePublishedJobDir(
  outputDir: string,
  vocabId: string,
  state: JobState,
): Promise<{ archivedDir: string; updatedState: JobState }> {
  const fromDir = getJobDir(outputDir, vocabId);
  const toDir = getPublishedJobDir(outputDir, vocabId);

  if (path.resolve(fromDir) === path.resolve(toDir)) {
    return { archivedDir: toDir, updatedState: state };
  }

  // Already archived? Just save state cleanly
  const fromExists = await fs
    .access(fromDir)
    .then(() => true)
    .catch(() => false);
  if (!fromExists) {
    const updatedState = rebaseJobStatePaths(state, fromDir, toDir);
    await saveJobState(toDir, updatedState);
    return { archivedDir: toDir, updatedState };
  }

  await fs.mkdir(path.dirname(toDir), { recursive: true });
  await fs.rm(toDir, { recursive: true, force: true }).catch(() => {});
  await fs.rename(fromDir, toDir);

  const updatedState = rebaseJobStatePaths(state, fromDir, toDir);
  await saveJobState(toDir, updatedState);
  return { archivedDir: toDir, updatedState };
}

export async function listReadyToPublishJobIds(
  outputDir: string,
  platforms: PublishPlatform[] = ['youtube'],
): Promise<string[]> {
  const readySet = new Set<string>();
  const includeArchived = platforms.some((p) => p !== 'youtube');

  const scanDir = async (dirPath: string, skipPublishedSubdir: boolean): Promise<void> => {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('_')) {
          continue;
        }
        if (
          skipPublishedSubdir &&
          (entry.name === PUBLISHED_SUBDIR ||
            entry.name === CONVERSATIONS_SUBDIR ||
            entry.name === PRODUCED_SUBDIR)
        ) {
          continue;
        }
        const jobDir = path.join(dirPath, entry.name);
        const state = await loadJobState(jobDir);
        if (!state) continue;

        const needsPublish = platforms.some(
          (platform) => getPlatformPublishState(state, platform).status !== 'published',
        );
        if (!needsPublish) continue;

        const candidateVideo = state.finalVideoPath ?? path.join(jobDir, 'final.mp4');
        try {
          await fs.access(candidateVideo);
          readySet.add(state.vocabId);
        } catch {
          // Final file missing
        }
      }
    } catch {
      // Directory missing
    }
  };

  await scanDir(outputDir, true);
  if (includeArchived) {
    await scanDir(path.join(outputDir, PUBLISHED_SUBDIR), false);
  }

  return Array.from(readySet).sort();
}
