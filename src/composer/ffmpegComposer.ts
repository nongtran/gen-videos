import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ClipArtifact, Storyboard, TtsArtifact } from '../types/pipeline.js';
import type { RenderedOverlays } from '../renderer/overlayRenderer.js';
import { probeMedia, type MediaProbeInfo } from './ffprobe.js';

const execFileAsync = promisify(execFile);

export interface ComposeInput {
  storyboard: Storyboard;
  clips: [ClipArtifact, ClipArtifact, ClipArtifact];
  tts: [TtsArtifact, TtsArtifact, TtsArtifact];
  overlays: RenderedOverlays;
  outputPath: string;
}

export interface ComposeResult {
  outputPath: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export function buildComposeFilterGraph(
  storyboard: Storyboard,
  clipProbes: [MediaProbeInfo, MediaProbeInfo, MediaProbeInfo],
): string {
  const crossfade = storyboard.crossfadeSec;
  const trim0 = storyboard.scenes[0].clipTrimDurationSec;
  const trim1 = storyboard.scenes[1].clipTrimDurationSec;
  const trim2 = storyboard.scenes[2].clipTrimDurationSec;

  const xfadeOffset1 = Number((trim0 - crossfade).toFixed(3));
  const xfadeOffset2 = Number((trim0 + trim1 - crossfade * 2).toFixed(3));

  const lines: string[] = [];

  // 1. Normalize video clips to 1080x1920 @ 30fps, pad if shorter than required trim
  const trims = [trim0, trim1, trim2];
  for (let i = 0; i < 3; i++) {
    const probe = clipProbes[i]!;
    const targetTrim = trims[i]!;
    const padSec = probe.durationSec < targetTrim + 0.1
      ? Math.max(0.5, targetTrim - probe.durationSec + 0.5)
      : 0;
    const tpadPart = padSec > 0 ? `,tpad=stop_mode=clone:stop_duration=${padSec.toFixed(2)}` : '';

    lines.push(
      `[${i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1,format=yuv420p${tpadPart},trim=0:${targetTrim.toFixed(2)},setpts=PTS-STARTPTS[v${i}]`,
    );
  }

  // 2. Smooth video crossfades -> exact 20.0s base track
  lines.push(
    `[v0][v1]xfade=transition=fade:duration=${crossfade.toFixed(2)}:offset=${xfadeOffset1.toFixed(2)}[v01]`,
    `[v01][v2]xfade=transition=fade:duration=${crossfade.toFixed(2)}:offset=${xfadeOffset2.toFixed(2)}[vbase]`,
  );

  // 3. Normalize clip ambient audio (or generate silent track if missing) & duck to 15%
  for (let i = 0; i < 3; i++) {
    const probe = clipProbes[i]!;
    const targetTrim = trims[i]!;
    if (probe.hasAudio) {
      lines.push(
        `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=0:${targetTrim.toFixed(2)},asetpts=PTS-STARTPTS[ca${i}]`,
      );
    } else {
      lines.push(
        `anullsrc=r=48000:cl=stereo,atrim=0:${targetTrim.toFixed(2)},asetpts=PTS-STARTPTS[ca${i}]`,
      );
    }
  }

  lines.push(
    `[ca0][ca1]acrossfade=d=${crossfade.toFixed(2)}:c1=tri:c2=tri[ca01]`,
    `[ca01][ca2]acrossfade=d=${crossfade.toFixed(2)}:c1=tri:c2=tri,volume=0.15[amb]`,
  );

  // 4. Delay each US Neural TTS track to its scene offset & mix with ducked ambient audio
  for (let i = 0; i < 3; i++) {
    const delayMs = Math.round(storyboard.scenes[i]!.ttsStartSec * 1000);
    const inputIdx = 3 + i;
    lines.push(
      `[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay=${delayMs}|${delayMs}[tts${i}]`,
    );
  }

  lines.push(
    `[amb][tts0][tts1][tts2]amix=inputs=4:duration=first:dropout_transition=0:normalize=0,atrim=0:${storyboard.totalDurationSec},loudnorm=I=-14:TP=-1.5:LRA=11[aout]`,
  );

  // 5. Timed RGBA PNG overlays with smooth 0.25s alpha fade-in/fade-out
  lines.push(
    `[6:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1[ov_h]`,
    `[7:v]format=rgba,fade=t=in:st=0.25:d=0.25:alpha=1,fade=t=out:st=6.00:d=0.25:alpha=1[ov_1]`,
    `[8:v]format=rgba,fade=t=in:st=6.65:d=0.25:alpha=1,fade=t=out:st=13.50:d=0.25:alpha=1[ov_2]`,
    `[9:v]format=rgba,fade=t=in:st=14.15:d=0.25:alpha=1,fade=t=out:st=19.50:d=0.25:alpha=1[ov_3]`,
    `[vbase][ov_h]overlay=0:0:shortest=1[vc1]`,
    `[vc1][ov_1]overlay=0:0:enable='between(t,0.25,6.25)'[vc2]`,
    `[vc2][ov_2]overlay=0:0:enable='between(t,6.65,13.75)'[vc3]`,
    `[vc3][ov_3]overlay=0:0:enable='between(t,14.15,19.75)',format=yuv420p[vout]`,
  );

  return lines.join(';\n');
}

export async function composeShortVideo(input: ComposeInput): Promise<ComposeResult> {
  const clipPaths = input.clips.map((c) => {
    if (!c.filePath) {
      throw new Error(`Missing video clip path for Scene ${c.sceneIndex}`);
    }
    return c.filePath;
  }) as [string, string, string];

  const ttsPaths = input.tts.map((t) => {
    if (!t.filePath) {
      throw new Error(`Missing TTS audio path for Scene ${t.sceneIndex}`);
    }
    return t.filePath;
  }) as [string, string, string];

  const clipProbes = (await Promise.all(clipPaths.map((p) => probeMedia(p)))) as [
    MediaProbeInfo,
    MediaProbeInfo,
    MediaProbeInfo,
  ];

  const filterComplex = buildComposeFilterGraph(input.storyboard, clipProbes);
  await fs.mkdir(path.dirname(input.outputPath), { recursive: true });

  const totalSec = String(input.storyboard.totalDurationSec);

  const args: string[] = [
    '-y',
    '-i',
    clipPaths[0],
    '-i',
    clipPaths[1],
    '-i',
    clipPaths[2],
    '-i',
    ttsPaths[0],
    '-i',
    ttsPaths[1],
    '-i',
    ttsPaths[2],
    '-loop',
    '1',
    '-framerate',
    '30',
    '-t',
    totalSec,
    '-i',
    input.overlays.header,
    '-loop',
    '1',
    '-framerate',
    '30',
    '-t',
    totalSec,
    '-i',
    input.overlays.scene1,
    '-loop',
    '1',
    '-framerate',
    '30',
    '-t',
    totalSec,
    '-i',
    input.overlays.scene2,
    '-loop',
    '1',
    '-framerate',
    '30',
    '-t',
    totalSec,
    '-i',
    input.overlays.scene3,
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-crf',
    '18',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-t',
    totalSec,
    input.outputPath,
  ];

  await execFileAsync('ffmpeg', args, { maxBuffer: 20 * 1024 * 1024 });

  const finalProbe = await probeMedia(input.outputPath);
  if (!finalProbe.hasVideo || finalProbe.width !== 1080 || finalProbe.height !== 1920) {
    throw new Error(
      `Composed video failed verification: ${finalProbe.width}x${finalProbe.height}, duration=${finalProbe.durationSec}s`,
    );
  }

  return {
    outputPath: input.outputPath,
    durationSec: finalProbe.durationSec,
    width: finalProbe.width,
    height: finalProbe.height,
    hasAudio: finalProbe.hasAudio,
  };
}
