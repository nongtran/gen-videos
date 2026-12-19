import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeMedia, type MediaProbeInfo } from '../composer/ffprobe.js';
import type { KenBurnsMotionPreset } from '../types/pipeline.js';

const execFileAsync = promisify(execFile);

export interface AnimateImageOptions {
  imagePath: string;
  outputPath: string;
  preset: KenBurnsMotionPreset;
  durationSec?: number;
  fps?: number;
  ambientAudioPath?: string;
  ambientAudioOffsetSec?: number;
}

export function selectMotionPresetForScene(
  sceneIndex: 1 | 2 | 3,
  baseSeed: number,
): KenBurnsMotionPreset {
  if (sceneIndex === 1) return 'dolly-in';
  if (sceneIndex === 2) return baseSeed % 2 === 0 ? 'pan-right' : 'pan-left';
  return 'pull-back';
}

/**
 * Builds an FFmpeg video filter graph that upscales the still image to 2x (2160x3840)
 * before applying zoompan -> 1080x1920 @ 30fps, eliminating integer-rounding jitter.
 * The vertical anchor stays slightly above center (0.42) to keep subjects clear of the
 * bottom Shorts glass-card overlay.
 */
export function buildKenBurnsFilter(
  preset: KenBurnsMotionPreset,
  durationSec = 8,
  fps = 30,
): string {
  const totalFrames = Math.max(30, Math.round(durationSec * fps));
  const denom = Math.max(1, totalFrames - 1);
  const yCenter = `max(0,min(ih-ih/zoom,ih*0.42-(ih/zoom/2)))`;

  let zoomExpr: string;
  let xExpr: string;

  switch (preset) {
    case 'dolly-in':
      zoomExpr = `1+0.14*(on/${denom})`;
      xExpr = 'iw/2-(iw/zoom/2)';
      break;
    case 'pull-back':
      zoomExpr = `1.14-0.14*(on/${denom})`;
      xExpr = 'iw/2-(iw/zoom/2)';
      break;
    case 'pan-right':
      zoomExpr = '1.14';
      xExpr = `(iw-iw/zoom)*(on/${denom})`;
      break;
    case 'pan-left':
      zoomExpr = '1.14';
      xExpr = `(iw-iw/zoom)*(1-on/${denom})`;
      break;
  }

  return [
    'scale=2160:3840:force_original_aspect_ratio=increase:flags=lanczos',
    'crop=2160:3840',
    `zoompan=z='${zoomExpr}':x='${xExpr}':y='${yCenter}':d=${totalFrames}:s=1080x1920:fps=${fps}`,
    'setsar=1',
    'format=yuv420p',
  ].join(',');
}

async function fileExists(filePath?: string): Promise<boolean> {
  if (!filePath) return false;
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function animateImageToClip(
  options: AnimateImageOptions,
): Promise<MediaProbeInfo> {
  const durationSec = options.durationSec ?? 8;
  const fps = options.fps ?? 30;
  const filter = buildKenBurnsFilter(options.preset, durationSec, fps);

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });

  const hasAmbient = await fileExists(options.ambientAudioPath);
  const args: string[] = ['-y', '-i', options.imagePath];

  if (hasAmbient && options.ambientAudioPath) {
    const offset = Math.max(0, options.ambientAudioOffsetSec ?? 0);
    args.push('-stream_loop', '-1', '-ss', offset.toFixed(2), '-i', options.ambientAudioPath);
  }

  args.push('-vf', filter, '-map', '0:v:0');

  if (hasAmbient) {
    args.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2');
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-t',
    durationSec.toFixed(2),
    options.outputPath,
  );

  await execFileAsync('ffmpeg', args, { maxBuffer: 20 * 1024 * 1024 });

  const probed = await probeMedia(options.outputPath);
  if (!probed.hasVideo || probed.width !== 1080 || probed.height !== 1920 || probed.durationSec < 2.0) {
    throw new Error(
      `Ken Burns clip failed verification (${probed.width}x${probed.height}, ${probed.durationSec.toFixed(2)}s): ${options.outputPath}`,
    );
  }

  return probed;
}
