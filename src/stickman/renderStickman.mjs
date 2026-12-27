#!/usr/bin/env node
// Node @napi-rs/canvas 2D Stickman Video Clip Renderer
// Invoked from Python pipeline: node src/stickman/renderStickman.mjs <plan.json>
// Streams 1080x1920 30fps raw RGBA frames directly into FFmpeg (h264_videotoolbox / libx264),
// mixes optional ambient + CC0 Foley SFX cues, and saves mid-scene keyframe PNGs.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { clamp, seg, drawHandArrow } from './mathAndEasing.mjs';
import { ensureStickmanFontsRegistered, getStyleSpec } from './styles.mjs';
import { drawStickman } from './puppetRig.mjs';
import { SerialPenQueue, B9_COLORS, arcPts } from './whiteboardPen.mjs';
import { buildStaticBackdrop, drawB10Particles, drawStageProp } from './sceneBackdrops.mjs';

const W = 1080;
const H = 1920;

function videoEncoderArgs(encoder) {
  if (encoder === 'videotoolbox') {
    return [
      '-c:v', 'h264_videotoolbox',
      '-q:v', '75',
      '-allow_sw', '0',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
    ];
  }
  return [
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '18',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
  ];
}

/**
 * Builds a B9 Whiteboard single-pen stroke schedule for a scene.
 * In Scene 1 of vocab/whiteboard, enforces Fast-Hook Opening: hero word + stickman
 * strokes finish within <= 1.2s so frame 1 is immediately active!
 */
export function buildB9ScenePenQueue(scene, style) {
  const pen = new SerialPenQueue(0.04);
  const label = (scene.whiteboardKeyword || scene.focusLabel || '').trim();
  const subLabel = (scene.whiteboardSubLabel || '').trim();
  const isScene1 = scene.sceneIndex === 1;
  const isScene2 = scene.sceneIndex === 2;

  // 1. Fast-Hook Keyword Header on Whiteboard (finishes <= 0.72s in Scene 1!)
  let wordBounds = null;
  if (label) {
    const wordSize = label.length > 14 ? 54 : label.length > 9 ? 66 : 78;
    wordBounds = pen.addWord(label, W * 0.5, 405, wordSize, {
      gid: 'headline',
      color: B9_COLORS.ink,
      width: 5.8,
      totalDuration: isScene1 ? 0.68 : 0.78,
    });
    // Crisp red emphasis underline
    pen.addStroke(
      [
        [wordBounds.x0 + 10, wordBounds.y1 + 6],
        [wordBounds.x1 - 10, wordBounds.y1 + 2],
      ],
      { gid: 'headline', color: B9_COLORS.red, width: 6.2, duration: 0.16, lift: 0.03 },
    );
  }

  // 2. Curved pointer arrow from keyword down to stickman / prop stage
  pen.addStroke(
    [
      [W * 0.5 - 60, 525],
      [W * 0.5 - 125, 585],
      [W * 0.5 - 105, 650],
    ],
    { gid: 'arrow-1', color: B9_COLORS.red, width: 4.8, duration: 0.22, lift: 0.04 },
  );

  // 3. Draw contextual diagram box / icon on right side of stage
  const boxX0 = 640;
  const boxY0 = 640;
  const boxX1 = 930;
  const boxY1 = 830;
  pen.addStroke(
    [
      [boxX0, boxY0],
      [boxX1, boxY0],
      [boxX1, boxY1],
      [boxX0, boxY1],
      [boxX0, boxY0],
    ],
    { gid: 'diagram-card', color: B9_COLORS.ink, width: 4.2, duration: 0.42, lift: 0.04 },
  );

  if (subLabel) {
    pen.addWord(subLabel.slice(0, 14), (boxX0 + boxX1) * 0.5, boxY0 + 68, 42, {
      gid: 'diagram-card',
      color: B9_COLORS.ink,
      width: 4.0,
      totalDuration: 0.58,
    });
  } else {
    // Draw a crisp checkmark or lightbulb circle inside diagram card
    pen.addStroke(arcPts(785, 735, 42, 42, -90, 270, 18), {
      gid: 'diagram-card',
      color: B9_COLORS.red,
      width: 4.4,
      duration: 0.34,
      lift: 0.04,
    });
    pen.addStroke(
      [
        [764, 738],
        [780, 754],
        [812, 716],
      ],
      { gid: 'diagram-card', color: style.markerGreen || '#15803D', width: 5.2, duration: 0.22, lift: 0.04 },
    );
  }

  // 4. Live-Editor Drag in Scene 2 (moves diagram-card cleanly into final aligned position!)
  if (isScene2 && scene.durationSec >= 3.2) {
    pen.pause(0.18);
    pen.addEditorDrag({
      gid: 'diagram-card',
      bounds: { x0: boxX0 - 8, y0: boxY0 - 8, x1: boxX1 + 8, y1: boxY1 + 8 },
      dx: -42,
      dy: 32,
      duration: 0.72,
    });
  }

  return pen;
}

function resolveActiveBeat(scene, localT) {
  const beats = scene.beats || [];
  if (beats.length === 0) return null;
  for (const b of beats) {
    if (localT >= b.localStartSec - 0.15 && localT <= b.localEndSec + 0.25) {
      return b;
    }
  }
  // Return last beat before localT, or first beat
  let chosen = beats[0];
  for (const b of beats) {
    if (b.localStartSec <= localT) chosen = b;
  }
  return chosen;
}

function sampleRms(beat, localT, fps) {
  if (!beat || !Array.isArray(beat.rms) || beat.rms.length === 0) return 0;
  if (localT < beat.localStartSec || localT > beat.localEndSec) return 0;
  const idx = Math.floor((localT - beat.localStartSec) * fps);
  if (idx < 0 || idx >= beat.rms.length) return 0;
  return beat.rms[idx] || 0;
}

async function renderSceneClip(scene, plan) {
  const style = getStyleSpec(plan.styleId);
  const fps = plan.fps || 30;
  const durationSec = Math.max(2.0, Number(scene.durationSec || 6.0));
  const totalFrames = Math.max(30, Math.round(durationSec * fps));
  const outputPath = scene.outputClipPath;
  const keyframePath = scene.keyframePngPath;

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  if (keyframePath) fs.mkdirSync(path.dirname(keyframePath), { recursive: true });

  const backdrop = await buildStaticBackdrop(style, {
    setting: scene.setting || plan.setting || '',
    bgPlatePath: scene.bgPlatePath || null,
    seed: (plan.seed || 101) + scene.sceneIndex * 31,
  });

  const penQueue = style.id === 'b9-whiteboard' ? buildB9ScenePenQueue(scene, style) : null;

  // Build FFmpeg command (raw rgba video pipe + optional ambient + SFX cues)
  const ffArgs = [
    '-y',
    '-f', 'rawvideo',
    '-vcodec', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${W}x${H}`,
    '-r', String(fps),
    '-i', 'pipe:0',
  ];

  const validSfx = (scene.sfxCues || []).filter((c) => c.filePath && fs.existsSync(c.filePath));
  const hasAmbient = Boolean(plan.ambientAudioPath && fs.existsSync(plan.ambientAudioPath));
  const filterLines = [];
  const audioLabels = [];
  let nextInputIdx = 1;

  if (hasAmbient) {
    const offset = Math.max(0, Number(scene.timelineStartSec || 0));
    ffArgs.push('-stream_loop', '-1', '-ss', offset.toFixed(2), '-i', plan.ambientAudioPath);
    filterLines.push(
      `[${nextInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
      `atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS[amb]`,
    );
    audioLabels.push('[amb]');
    nextInputIdx++;
  } else {
    filterLines.push(
      `anullsrc=r=48000:cl=stereo,atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS[sil]`,
    );
    audioLabels.push('[sil]');
  }

  for (let i = 0; i < validSfx.length; i++) {
    const cue = validSfx[i];
    ffArgs.push('-i', cue.filePath);
    const delayMs = Math.max(0, Math.round((cue.offsetSec || 0) * 1000));
    const vol = clamp(Number(cue.volume ?? 0.45), 0.05, 1.5);
    filterLines.push(
      `[${nextInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
      `volume=${vol.toFixed(2)},adelay=${delayMs}|${delayMs}[sfx${i}]`,
    );
    audioLabels.push(`[sfx${i}]`);
    nextInputIdx++;
  }

  if (audioLabels.length > 1) {
    filterLines.push(
      `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=first:dropout_transition=0:normalize=0,` +
      `atrim=0:${durationSec.toFixed(3)}[aout]`,
    );
  } else {
    filterLines.push(`${audioLabels[0]}anull[aout]`);
  }

  ffArgs.push(
    '-filter_complex', filterLines.join(';'),
    '-map', '0:v:0',
    '-map', '[aout]',
    ...videoEncoderArgs(plan.encoder || 'libx264'),
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '48000',
    '-ac', '2',
    '-t', durationSec.toFixed(3),
    outputPath,
  );

  const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (chunk) => {
    ffErr += chunk.toString();
  });

  const ffDone = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${ffErr.slice(-600)}`));
    });
  });

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const keyframeIndex = Math.min(totalFrames - 1, Math.max(12, Math.round(totalFrames * 0.42)));
  const isDialogue = Boolean(plan.isDialogue);
  const castAccessories = plan.castAccessories || {};

  for (let frame = 0; frame < totalFrames; frame++) {
    const localT = frame / fps;
    const globalT = (scene.timelineStartSec || 0) + localT;
    const activeBeat = resolveActiveBeat(scene, localT);

    // Subtle 2.5D camera push on scenic backdrops (B2/B10)
    ctx.save();
    if (style.id === 'b2-colorful' || style.id === 'b10-slice-of-life') {
      const camZoom = 1 + 0.035 * (frame / Math.max(1, totalFrames - 1));
      ctx.translate(W * 0.5, H * 0.42);
      ctx.scale(camZoom, camZoom);
      ctx.translate(-W * 0.5, -H * 0.42);
    }
    ctx.drawImage(backdrop, 0, 0);
    ctx.restore();

    // B10 atmospheric particles
    if (style.id === 'b10-slice-of-life') {
      drawB10Particles(ctx, globalT, (plan.seed || 101) + scene.sceneIndex);
    }

    // B9 Whiteboard progressive single-pen strokes + live editor drag
    if (penQueue) {
      penQueue.render(ctx, localT);
    }

    // Stage prop (non-whiteboard or companion prop)
    const propName = (activeBeat && activeBeat.prop) || scene.defaultProp || 'none';
    if (propName !== 'none' && style.id !== 'b9-whiteboard') {
      const propX = isDialogue ? 540 : 770;
      const propY = isDialogue ? 800 : 760;
      const popScale = seg(localT, 0.08, 0.36, 'outBack');
      drawStageProp(ctx, {
        prop: propName,
        x: propX,
        y: propY,
        t: globalT,
        scale: 1.05 * Math.max(0.01, popScale),
        style,
        seed: (plan.seed || 101) + scene.sceneIndex * 17,
      });

      // B1 Minimal marker pointer arrow linking speaker to prop
      if (style.id === 'b1-minimal' && !isDialogue) {
        drawHandArrow(ctx, 510, 700, 695, 745, {
          curve: -36,
          color: style.markerRed,
          lineWidth: 5,
          progress: seg(localT, 0.25, 0.72, 'outCubic'),
        });
      }
    }

    // Characters (1-speaker monologue/vocab OR 2-speaker dialogue)
    const activeSpeaker = activeBeat ? activeBeat.speakerId : 'N';
    const rms = sampleRms(activeBeat, localT, fps);
    const activePose = (activeBeat && activeBeat.action) || scene.defaultAction || 'talk_gesturing';
    const reactionIcon = (activeBeat && activeBeat.reactionIcon) || null;
    const isB10 = style.id === 'b10-slice-of-life';

    if (isDialogue) {
      // Speaker A (Co-Host, left) & Speaker B (Bi, right)
      const focusRole = scene.role || 'establishing';
      const aSpeaking = activeSpeaker === 'A' && rms > 0.04;
      const bSpeaking = activeSpeaker === 'B' && rms > 0.04;

      const scaleA = focusRole === 'focus-a' || focusRole === 'speaker-a' ? 1.24 : 1.1;
      const scaleB = focusRole === 'focus-b' || focusRole === 'speaker-b' ? 1.24 : 1.1;
      const xA = focusRole === 'focus-a' || focusRole === 'speaker-a' ? 375 : 315;
      const xB = focusRole === 'focus-b' || focusRole === 'speaker-b' ? 705 : 765;

      drawStickman(ctx, {
        style,
        x: xA,
        footY: 960,
        scale: scaleA,
        facing: 1,
        role: isB10 ? 'silhouette' : 'cohost',
        accessory: castAccessories.A || 'none',
        accentColor: plan.speakerAColor || '#38BDF8',
        pose: activeSpeaker === 'A' ? activePose : (bSpeaking ? 'nod_agree' : 'calm_gaze'),
        t: globalT,
        isSpeaking: aSpeaking,
        rms: aSpeaking ? rms : 0,
        seed: (plan.seed || 101) + 1,
        reactionIcon: activeSpeaker === 'A' ? reactionIcon : null,
      });

      drawStickman(ctx, {
        style,
        x: xB,
        footY: 960,
        scale: scaleB,
        facing: -1,
        role: isB10 ? 'silhouette' : 'bi',
        accessory: castAccessories.B || 'none',
        accentColor: plan.speakerBColor || '#FBBF24',
        pose: activeSpeaker === 'B' ? activePose : (aSpeaking ? 'nod_agree' : 'calm_gaze'),
        t: globalT,
        isSpeaking: bSpeaking,
        rms: bSpeaking ? rms : 0,
        seed: (plan.seed || 101) + 2,
        reactionIcon: activeSpeaker === 'B' ? reactionIcon : null,
      });
    } else {
      // Single Lead Character (Bi — or luminous silhouette in B10)
      const charX = style.id === 'b9-whiteboard' ? 340 : (propName !== 'none' ? 370 : 540);
      const entryScale = style.id === 'b9-whiteboard'
        ? seg(localT, 0.0, 0.32, 'outBack')
        : 1.0;

      drawStickman(ctx, {
        style,
        x: charX,
        footY: 960,
        scale: 1.25 * Math.max(0.05, entryScale),
        facing: 1,
        role: isB10 ? 'silhouette' : 'bi',
        accessory: castAccessories.N || castAccessories.B || 'none',
        accentColor: plan.speakerAColor || '#F59E0B',
        pose: activePose,
        t: globalT,
        isSpeaking: rms > 0.04,
        rms,
        seed: (plan.seed || 101) + scene.sceneIndex,
        reactionIcon,
      });
    }

    // Save clean mid-scene keyframe thumbnail
    if (keyframePath && frame === keyframeIndex) {
      fs.writeFileSync(keyframePath, canvas.toBuffer('image/png'));
    }

    const rawRgba = Buffer.from(canvas.data());
    if (!ff.stdin.write(rawRgba)) {
      await new Promise((resolve) => ff.stdin.once('drain', resolve));
    }
  }

  ff.stdin.end();
  await ffDone;
}

async function main() {
  const planPath = process.argv[2];
  if (!planPath) {
    console.error('Usage: node src/stickman/renderStickman.mjs <plan.json>');
    process.exit(1);
  }
  ensureStickmanFontsRegistered();
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf-8'));

  for (const scene of plan.scenes || []) {
    await renderSceneClip(scene, plan);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  main().catch((err) => {
    console.error('[stickman-renderer] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
