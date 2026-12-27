// Cached Static Scene Backdrops, Optional B2 AI Plate Loader, Particles & Hand-Drawn Props
// Designed for 1080x1920 9:16 portrait safe zones:
//   Top 0..310px: Header / Title
//   Middle 310..1180px: Stickman Performance Stage
//   Bottom 1180..1920px: Bilingual EN-VI Subtitles + Shorts/TikTok UI safe margin

import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mulberry32, drawOrganicLine, drawOrganicCircle } from './mathAndEasing.mjs';

const W = 1080;
const H = 1920;

/**
 * Infers a cozy room/environment preset from scene setting/prompt text.
 */
export function detectEnvironmentKind(setting = '') {
  const s = String(setting).toLowerCase();
  if (/office|desk|meeting|work|slack|laptop|cowork|boss|conference/.test(s)) return 'office';
  if (/cafe|coffee|latte|brunch|bakery|restaurant|tea/.test(s)) return 'cafe';
  if (/park|street|walk|tree|garden|lakeside|pier|sunrise|horizon|mountain|beach|outdoor/.test(s)) return 'outdoor';
  if (/bed|bedroom|morning|alarm|pillow|home|apartment|living|sofa|night|room/.test(s)) return 'home';
  return 'studio';
}

/**
 * Pre-renders the static 1080x1920 background layer ONCE per scene for fast 30fps compositing.
 */
export async function buildStaticBackdrop(style, { setting = '', bgPlatePath = null, seed = 101 } = {}) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Optional AI person-free watercolor room plate (--bg-mode ai-plate for B2)
  if (bgPlatePath && fs.existsSync(bgPlatePath)) {
    try {
      const img = await loadImage(bgPlatePath);
      const scale = Math.max(W / img.width, H / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, (W - dw) * 0.5, (H - dh) * 0.5, dw, dh);
      // Soft warm paper veil at bottom so ivory cards pop cleanly
      const veil = ctx.createLinearGradient(0, 1120, 0, H);
      veil.addColorStop(0, 'rgba(244, 239, 228, 0.0)');
      veil.addColorStop(0.45, 'rgba(244, 239, 228, 0.52)');
      veil.addColorStop(1, 'rgba(244, 239, 228, 0.84)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 1120, W, H - 1120);
      return canvas;
    } catch {
      // Fall back to procedural Canvas backdrop
    }
  }

  if (style.id === 'b10-slice-of-life') {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#070D19');
    grad.addColorStop(0.55, '#132038');
    grad.addColorStop(1, '#090F1C');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Distant twilight moon / horizon glow
    const glow = ctx.createRadialGradient(540, 620, 30, 540, 620, 520);
    glow.addColorStop(0, 'rgba(253, 230, 138, 0.16)');
    glow.addColorStop(0.5, 'rgba(125, 211, 252, 0.08)');
    glow.addColorStop(1, 'rgba(11, 18, 32, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Subtle glowing moon crescent
    ctx.save();
    ctx.fillStyle = 'rgba(254, 243, 199, 0.85)';
    ctx.beginPath();
    ctx.arc(820, 420, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B1324';
    ctx.beginPath();
    ctx.arc(834, 412, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Soft minimalist horizon floor line
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(80, 970);
    ctx.lineTo(1000, 970);
    ctx.stroke();

    // Static distant stars
    const rand = mulberry32(seed + 77);
    for (let i = 0; i < 38; i++) {
      const sx = 60 + rand() * 960;
      const sy = 120 + rand() * 580;
      const sr = 1.2 + rand() * 2.2;
      ctx.fillStyle = `rgba(248, 250, 252, ${(0.25 + rand() * 0.55).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas;
  }

  // Light paper / whiteboard base fill
  ctx.fillStyle = style.bgColor;
  ctx.fillRect(0, 0, W, H);

  if (style.id === 'b9-whiteboard') {
    // Borderless pure whiteboard (#FEFEFC)
    return canvas;
  }

  if (style.id === 'b1-minimal') {
    // Ultra-faint 64px broad grid above bottom caption band (y < 1260)
    ctx.strokeStyle = style.gridColor;
    ctx.lineWidth = 1.0;
    for (let gx = 64; gx < W; gx += 64) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, 1260);
      ctx.stroke();
    }
    for (let gy = 64; gy < 1260; gy += 64) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
      ctx.stroke();
    }
    // Subtle hand-drawn floor anchor
    ctx.strokeStyle = 'rgba(22, 22, 22, 0.22)';
    ctx.lineWidth = 3;
    drawOrganicLine(ctx, 130, 970, 950, 970, { wobble: 2.2, seed: seed + 3 });
    return canvas;
  }

  // B2 Colorful Hand-Drawn: warm matte paper + soft watercolor room wash + fine ink scenery
  const env = detectEnvironmentKind(setting);
  drawB2WatercolorRoom(ctx, env, style, seed);
  return canvas;
}

function drawB2WatercolorRoom(ctx, env, style, seed) {
  const ink = style.inkColor;

  // Soft watercolor wall wash in stage area
  const wallColor =
    env === 'office'
      ? 'rgba(148, 163, 184, 0.14)'
      : env === 'cafe'
        ? 'rgba(217, 167, 90, 0.15)'
        : env === 'outdoor'
          ? 'rgba(143, 168, 147, 0.16)'
          : 'rgba(201, 123, 99, 0.12)';

  ctx.fillStyle = wallColor;
  ctx.fillRect(0, 290, W, 670);

  // Warm wooden floor strip
  ctx.fillStyle = env === 'outdoor' ? 'rgba(143, 168, 147, 0.24)' : 'rgba(176, 137, 104, 0.20)';
  ctx.fillRect(0, 958, W, 105);

  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.2;
  drawOrganicLine(ctx, 40, 960, 1040, 960, { wobble: 1.8, seed: seed + 1 });

  // Environment-specific hand-drawn background window / props (subtle, uncluttered)
  if (env === 'cafe') {
    // Sunlit cafe window on upper left
    ctx.fillStyle = 'rgba(254, 243, 199, 0.55)';
    ctx.fillRect(110, 355, 230, 250);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.0;
    ctx.strokeRect(110, 355, 230, 250);
    drawOrganicLine(ctx, 225, 355, 225, 605, { wobble: 1.2, seed: seed + 2 });
    drawOrganicLine(ctx, 110, 480, 340, 480, { wobble: 1.2, seed: seed + 3 });

    // Potted plant on right
    ctx.fillStyle = '#C97B63';
    ctx.beginPath();
    ctx.moveTo(855, 958);
    ctx.lineTo(843, 886);
    ctx.lineTo(923, 886);
    ctx.lineTo(911, 958);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#8FA893';
    for (const [dx, dy, rx, ry] of [
      [-18, -32, 22, 12],
      [18, -38, 22, 12],
      [0, -56, 16, 26],
    ]) {
      drawOrganicCircle(ctx, 883 + dx, 886 + dy, rx, ry, {
        wobble: 1.4,
        seed: seed + dx + 10,
        fillStyle: '#8FA893',
        strokeStyle: ink,
        lineWidth: 2.5,
      });
    }
  } else if (env === 'office') {
    // Minimalist office window + wall clock
    ctx.fillStyle = 'rgba(224, 242, 254, 0.55)';
    ctx.fillRect(680, 385, 270, 280);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.0;
    ctx.strokeRect(680, 385, 270, 280);
    drawOrganicLine(ctx, 815, 385, 815, 665, { wobble: 1.0, seed: seed + 5 });

    // Wall clock
    drawOrganicCircle(ctx, 210, 470, 44, 44, {
      wobble: 1.2,
      seed: seed + 8,
      fillStyle: '#FFFDF8',
      strokeStyle: ink,
      lineWidth: 3.0,
    });
    drawOrganicLine(ctx, 210, 470, 210, 444, { wobble: 0.4, seed: seed + 9 });
    drawOrganicLine(ctx, 210, 470, 232, 476, { wobble: 0.4, seed: seed + 10 });
  } else if (env === 'outdoor') {
    // Soft sun + hand-drawn clouds
    drawOrganicCircle(ctx, 830, 430, 46, 46, {
      wobble: 1.4,
      seed: seed + 12,
      fillStyle: 'rgba(250, 204, 21, 0.45)',
      strokeStyle: '#D97706',
      lineWidth: 2.8,
    });
    // Fluffy cloud
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(210, 460, 34, Math.PI * 0.5, Math.PI * 1.5);
    ctx.arc(246, 440, 40, Math.PI, 0);
    ctx.arc(288, 460, 30, Math.PI * 1.5, Math.PI * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Cozy home/studio lamp + framed picture
    ctx.fillStyle = 'rgba(253, 224, 71, 0.25)';
    ctx.beginPath();
    ctx.moveTo(860, 520);
    ctx.lineTo(780, 680);
    ctx.lineTo(940, 680);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#D9A75A';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(835, 520);
    ctx.lineTo(885, 520);
    ctx.lineTo(902, 565);
    ctx.lineTo(818, 565);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    drawOrganicLine(ctx, 860, 565, 860, 958, { wobble: 1.5, seed: seed + 15 });
  }
}

/**
 * Draws gentle animated atmospheric particles for B10 Slice-of-Life (fireflies/rain).
 */
export function drawB10Particles(ctx, t, seed = 11) {
  const rand = mulberry32(seed + 500);
  ctx.save();
  for (let i = 0; i < 22; i++) {
    const baseX = 70 + rand() * 940;
    const baseY = 300 + rand() * 820;
    const speed = 12 + rand() * 24;
    const phase = rand() * Math.PI * 2;
    const px = baseX + Math.sin(t * 0.9 + phase) * 26;
    const py = ((baseY - t * speed) % 840 + 840) % 840 + 280;
    const alpha = 0.22 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2.2 + phase));
    const r = 2.2 + rand() * 3.0;
    ctx.fillStyle = i % 3 === 0 ? `rgba(253, 230, 138, ${alpha.toFixed(2)})` : `rgba(125, 211, 252, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Draws a contextual hand-drawn stage prop in the stickman stage (y = 330..1120).
 */
export function drawStageProp(ctx, { prop, x, y, t = 0, scale = 1, style, seed = 9 }) {
  if (!prop || prop === 'none') return;
  const s = scale;
  const ink = style.inkColor;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3.8 * s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (prop === 'coffee_mug') {
    ctx.fillStyle = style.darkMode ? '#FDE68A' : '#FFFDF8';
    ctx.fillRect(-26 * s, -22 * s, 52 * s, 56 * s);
    ctx.strokeRect(-26 * s, -22 * s, 52 * s, 56 * s);
    ctx.beginPath();
    ctx.arc(26 * s, 4 * s, 14 * s, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.stroke();
    // Rising steam waves
    ctx.strokeStyle = style.softInk;
    ctx.lineWidth = 2.6 * s;
    for (const sx of [-10, 6]) {
      const wave = Math.sin(t * 4.5 + sx) * 5 * s;
      ctx.beginPath();
      ctx.moveTo(sx * s, -30 * s);
      ctx.quadraticCurveTo((sx + wave) * s, -48 * s, sx * s, -64 * s);
      ctx.stroke();
    }
  } else if (prop === 'laptop') {
    // Desk + open laptop
    ctx.fillStyle = style.darkMode ? '#1E293B' : '#E2E8F0';
    ctx.fillRect(-54 * s, -46 * s, 108 * s, 68 * s);
    ctx.strokeRect(-54 * s, -46 * s, 108 * s, 68 * s);
    ctx.fillStyle = style.darkMode ? '#334155' : '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(-66 * s, 24 * s);
    ctx.lineTo(66 * s, 24 * s);
    ctx.lineTo(78 * s, 38 * s);
    ctx.lineTo(-78 * s, 38 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (prop === 'clock' || prop === 'alarm_clock') {
    const ring = prop === 'alarm_clock' ? Math.sin(t * 28) * 3 * s : 0;
    ctx.translate(ring, 0);
    drawOrganicCircle(ctx, 0, 0, 44 * s, 44 * s, {
      wobble: 1.2 * s,
      seed,
      fillStyle: style.darkMode ? '#1E293B' : '#FFFDF8',
      strokeStyle: ink,
      lineWidth: 3.8 * s,
    });
    // Animated minute hand
    const ang = t * 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -24 * s);
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang) * 28 * s, Math.sin(ang) * 28 * s);
    ctx.stroke();
    if (prop === 'alarm_clock') {
      ctx.fillStyle = style.markerRed;
      ctx.beginPath();
      ctx.arc(-28 * s, -36 * s, 12 * s, 0, Math.PI * 2);
      ctx.arc(28 * s, -36 * s, 12 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (prop === 'smartphone') {
    ctx.fillStyle = style.darkMode ? '#0F172A' : '#1E293B';
    ctx.fillRect(-24 * s, -44 * s, 48 * s, 88 * s);
    ctx.strokeRect(-24 * s, -44 * s, 48 * s, 88 * s);
    ctx.fillStyle = style.darkMode ? 'rgba(56, 189, 248, 0.55)' : '#E0F2FE';
    ctx.fillRect(-18 * s, -34 * s, 36 * s, 62 * s);
  } else if (prop === 'checklist') {
    ctx.fillStyle = style.darkMode ? '#1E293B' : '#FFFDF8';
    ctx.fillRect(-44 * s, -54 * s, 88 * s, 108 * s);
    ctx.strokeRect(-44 * s, -54 * s, 88 * s, 108 * s);
    for (let i = 0; i < 3; i++) {
      const ly = (-28 + i * 28) * s;
      ctx.strokeStyle = style.markerGreen;
      ctx.beginPath();
      ctx.moveTo(-30 * s, ly);
      ctx.lineTo(-22 * s, ly + 8 * s);
      ctx.lineTo(-10 * s, ly - 8 * s);
      ctx.stroke();
      ctx.strokeStyle = style.softInk;
      ctx.beginPath();
      ctx.moveTo(0, ly);
      ctx.lineTo(30 * s, ly);
      ctx.stroke();
    }
  } else if (prop === 'lightbulb') {
    const pulse = 1 + Math.sin(t * 5) * 0.06;
    ctx.scale(pulse, pulse);
    ctx.fillStyle = style.markerYellow;
    ctx.beginPath();
    ctx.arc(0, -10 * s, 30 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = style.softInk;
    ctx.fillRect(-12 * s, 20 * s, 24 * s, 14 * s);
    ctx.strokeRect(-12 * s, 20 * s, 24 * s, 14 * s);
  } else if (prop === 'books') {
    const colors = [style.markerRed, style.markerNavy, style.markerGreen];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = colors[i];
      ctx.fillRect(-48 * s, (12 - i * 22) * s, 96 * s, 20 * s);
      ctx.strokeRect(-48 * s, (12 - i * 22) * s, 96 * s, 20 * s);
    }
  }
  ctx.restore();
}
