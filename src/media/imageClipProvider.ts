import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import { probeMedia } from '../composer/ffprobe.js';
import type { GenerateClipsCallbacks, VideoClipProvider } from '../flow/flowDriver.js';
import type { ClipArtifact, Storyboard } from '../types/pipeline.js';
import type { SceneImageGenerator } from './imageGenerator.js';
import { buildStillImagePrompt, computeBaseSeed } from './imagePromptBuilder.js';
import { animateImageToClip, selectMotionPresetForScene } from './kenBurnsAnimator.js';

async function isValidVideoFile(filePath: string): Promise<{ valid: boolean; durationSec: number }> {
  try {
    await fs.access(filePath);
    const info = await probeMedia(filePath);
    return { valid: info.hasVideo && info.durationSec >= 2.0, durationSec: info.durationSec };
  } catch {
    return { valid: false, durationSec: 0 };
  }
}

async function isValidImageFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size >= 4096;
  } catch {
    return false;
  }
}

/**
 * Generates 3 vertical 9:16 AI still images (local MLX or Gemini Image API)
 * and animates them into smooth 30fps 1080x1920 clips with FFmpeg Ken Burns motion.
 * Supports 2-level checkpointing: reuses completed clips and cached images on resume.
 */
export class KenBurnsImageClipProvider implements VideoClipProvider {
  private readonly imageGenerator: SceneImageGenerator;
  private readonly ambientAudioPath: string;

  constructor(
    imageGenerator: SceneImageGenerator,
    config?: Pick<AppConfig, 'ambientAudioPath'>,
  ) {
    this.imageGenerator = imageGenerator;
    this.ambientAudioPath = config?.ambientAudioPath ?? '';
  }

  async generateClips(
    storyboard: Storyboard,
    jobDir: string,
    existing?: [ClipArtifact, ClipArtifact, ClipArtifact],
    callbacks?: GenerateClipsCallbacks,
  ): Promise<[ClipArtifact, ClipArtifact, ClipArtifact]> {
    const imagesDir = path.join(jobDir, 'images');
    const clipsDir = path.join(jobDir, 'clips');
    await Promise.all([
      fs.mkdir(imagesDir, { recursive: true }),
      fs.mkdir(clipsDir, { recursive: true }),
    ]);

    const baseSeed = computeBaseSeed(storyboard.vocabId);
    const artifacts: ClipArtifact[] = [];
    let scene1ImagePath: string | undefined;

    for (let i = 0; i < 3; i++) {
      const scene = storyboard.scenes[i]!;
      const imagePath = path.join(imagesDir, `scene-${scene.sceneIndex}.png`);
      const clipPath = path.join(clipsDir, `scene-${scene.sceneIndex}.mp4`);
      const motionPreset = selectMotionPresetForScene(scene.sceneIndex, baseSeed);

      // Level 1 checkpoint: reuse completed valid video clip
      const prev = existing?.[i];
      if (prev?.status === 'completed' && prev.filePath) {
        const check = await isValidVideoFile(prev.filePath);
        if (check.valid) {
          if (scene.sceneIndex === 1 && (await isValidImageFile(imagePath))) {
            scene1ImagePath = imagePath;
          }
          artifacts.push(prev);
          continue;
        }
      }

      // Level 2 checkpoint: reuse cached still image on resume (when existing state was passed)
      const reuseCachedImage = Boolean(existing) && (await isValidImageFile(imagePath));
      if (!reuseCachedImage) {
        const stillPrompt = buildStillImagePrompt(scene, storyboard);
        const sceneSeed = baseSeed + i;
        console.log(
          `  [${this.imageGenerator.providerName}] Generating Scene ${scene.sceneIndex}/3 (${scene.role}) image (seed=${sceneSeed})...`,
        );
        await this.imageGenerator.generateImage({
          prompt: stillPrompt,
          outputPath: imagePath,
          seed: sceneSeed,
          referenceImagePath: scene.sceneIndex > 1 ? scene1ImagePath : undefined,
        });
      } else {
        console.log(
          `  [${this.imageGenerator.providerName}] Reusing cached Scene ${scene.sceneIndex}/3 image: ${imagePath}`,
        );
      }

      if (scene.sceneIndex === 1) {
        scene1ImagePath = imagePath;
      }

      const targetClipDurationSec = Math.max(8, Math.ceil(scene.clipTrimDurationSec + 0.4));
      console.log(
        `  [ken-burns] Animating Scene ${scene.sceneIndex}/3 (${motionPreset}, ${targetClipDurationSec}s, 1080x1920 @ 30fps)...`,
      );
      const probed = await animateImageToClip({
        imagePath,
        outputPath: clipPath,
        preset: motionPreset,
        durationSec: targetClipDurationSec,
        fps: 30,
        ambientAudioPath: this.ambientAudioPath || undefined,
        ambientAudioOffsetSec: scene.timelineStartSec,
      });

      const artifact: ClipArtifact = {
        sceneIndex: scene.sceneIndex,
        status: 'completed',
        filePath: clipPath,
        imagePath,
        motionPreset,
        durationSec: probed.durationSec,
        provider: this.imageGenerator.providerName,
        updatedAt: new Date().toISOString(),
      };

      artifacts.push(artifact);
      await callbacks?.onSceneCompleted?.(artifact);
    }

    return artifacts as [ClipArtifact, ClipArtifact, ClipArtifact];
  }
}
