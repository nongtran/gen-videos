// Articulated 2-Bone IK Stickman Puppet Rig for @learn.with.bi
// Signature Cast: Bi (2 curved top hair tufts) + Co-Host (cute side bun/ponytail)
// + optional role accessories (tie, glasses, beanie, cap) + clean B10 luminous silhouette.

import { clamp, twoBoneIK, drawOrganicCircle } from './mathAndEasing.mjs';

/**
 * Computes hand targets, body lean, head tilt, walkPhase, and facial expression
 * for 14 expressive whole-body poses.
 */
function resolvePoseGeometry({
  pose = 'talk_gesturing',
  t = 0,
  facing = 1,
  isSpeaking = false,
  rms = 0,
  scale = 1,
}) {
  const s = scale;
  const f = facing >= 0 ? 1 : -1;
  const talkPulse = isSpeaking ? Math.sin(t * 11.5) * (0.4 + rms * 0.9) : 0;
  const breath = Math.sin(t * 2.4) * 3.5 * s;

  let bodyLean = 0;
  let headTilt = Math.sin(t * 1.9) * 0.04;
  let walkPhase = null;
  let expr = isSpeaking ? 'talk' : 'calm';

  // Default relaxed hands (relative to character origin (x, footY))
  let lh = { dx: -44 * s, dy: -165 * s, bend: 1 };
  let rh = { dx: 44 * s, dy: -165 * s, bend: -1 };

  switch (pose) {
    case 'talk_gesturing': {
      bodyLean = f * 0.04;
      headTilt = talkPulse * 0.06;
      if (f > 0) {
        rh = { dx: (76 + talkPulse * 20) * s, dy: (-215 - Math.abs(talkPulse) * 26) * s, bend: -1 };
        lh = { dx: -38 * s, dy: (-168 + breath) * s, bend: 1 };
      } else {
        lh = { dx: (-76 - talkPulse * 20) * s, dy: (-215 - Math.abs(talkPulse) * 26) * s, bend: 1 };
        rh = { dx: 38 * s, dy: (-168 + breath) * s, bend: -1 };
      }
      expr = isSpeaking ? 'happy_talk' : 'calm';
      break;
    }
    case 'point_up_idea': {
      bodyLean = -f * 0.03;
      headTilt = -f * 0.08;
      const bounce = Math.sin(t * 6.5) * 8 * s;
      if (f > 0) {
        rh = { dx: 54 * s, dy: (-325 + bounce) * s, bend: -1 };
        lh = { dx: -46 * s, dy: -175 * s, bend: 1 };
      } else {
        lh = { dx: -54 * s, dy: (-325 + bounce) * s, bend: 1 };
        rh = { dx: 46 * s, dy: -175 * s, bend: -1 };
      }
      expr = 'excited';
      break;
    }
    case 'shrug_confused': {
      bodyLean = 0;
      headTilt = 0.14 * f;
      const bob = Math.sin(t * 4.5) * 6 * s;
      lh = { dx: -82 * s, dy: (-228 + bob) * s, bend: -1 };
      rh = { dx: 82 * s, dy: (-228 + bob) * s, bend: 1 };
      expr = 'confused';
      break;
    }
    case 'shocked_lean_back': {
      bodyLean = -f * 0.14;
      headTilt = -f * 0.12;
      const jitter = Math.sin(t * 20) * 3 * s;
      lh = { dx: (-56 + jitter) * s, dy: -268 * s, bend: 1 };
      rh = { dx: (56 - jitter) * s, dy: -268 * s, bend: -1 };
      expr = 'shocked';
      break;
    }
    case 'plot_twist_freeze': {
      bodyLean = -f * 0.08;
      headTilt = f * 0.06;
      lh = { dx: -72 * s, dy: -242 * s, bend: 1 };
      rh = { dx: 72 * s, dy: -242 * s, bend: -1 };
      expr = 'deadpan';
      break;
    }
    case 'facepalm_tired': {
      bodyLean = f * 0.08;
      headTilt = f * 0.16;
      if (f > 0) {
        rh = { dx: 18 * s, dy: -282 * s, bend: -1 };
        lh = { dx: -42 * s, dy: -158 * s, bend: 1 };
      } else {
        lh = { dx: -18 * s, dy: -282 * s, bend: 1 };
        rh = { dx: 42 * s, dy: -158 * s, bend: -1 };
      }
      expr = 'tired';
      break;
    }
    case 'celebrate_arms_up': {
      const cheer = Math.sin(t * 9.0) * 14 * s;
      bodyLean = 0;
      headTilt = Math.sin(t * 5.0) * 0.07;
      lh = { dx: -78 * s, dy: (-322 + cheer) * s, bend: 1 };
      rh = { dx: 78 * s, dy: (-322 - cheer) * s, bend: -1 };
      expr = 'grin';
      break;
    }
    case 'thinking_chin': {
      bodyLean = f * 0.03;
      headTilt = -f * 0.1;
      if (f > 0) {
        rh = { dx: 18 * s, dy: -252 * s, bend: -1 };
        lh = { dx: -36 * s, dy: -182 * s, bend: 1 };
      } else {
        lh = { dx: -18 * s, dy: -252 * s, bend: 1 };
        rh = { dx: 36 * s, dy: -182 * s, bend: -1 };
      }
      expr = 'thinking';
      break;
    }
    case 'sip_coffee': {
      const sip = Math.sin(t * 2.2) * 0.5 + 0.5;
      bodyLean = f * 0.03;
      headTilt = -f * 0.04 * sip;
      if (f > 0) {
        rh = { dx: 48 * s, dy: (-228 - sip * 32) * s, bend: -1 };
        lh = { dx: -40 * s, dy: -165 * s, bend: 1 };
      } else {
        lh = { dx: -48 * s, dy: (-228 - sip * 32) * s, bend: 1 };
        rh = { dx: 40 * s, dy: -165 * s, bend: -1 };
      }
      expr = 'calm';
      break;
    }
    case 'typing_laptop': {
      const tapL = Math.sin(t * 16) * 5 * s;
      const tapR = Math.cos(t * 16) * 5 * s;
      bodyLean = f * 0.09;
      headTilt = f * 0.1;
      lh = { dx: (f * 52 - 14) * s, dy: (-196 + tapL) * s, bend: 1 };
      rh = { dx: (f * 52 + 14) * s, dy: (-196 + tapR) * s, bend: -1 };
      expr = 'focused';
      break;
    }
    case 'walk_in': {
      walkPhase = t * 6.5;
      bodyLean = f * 0.08;
      const swing = Math.sin(walkPhase) * 34 * s;
      lh = { dx: (-24 + swing) * s, dy: -164 * s, bend: 1 };
      rh = { dx: (24 - swing) * s, dy: -164 * s, bend: -1 };
      expr = 'calm';
      break;
    }
    case 'push_back_hand': {
      bodyLean = -f * 0.06;
      headTilt = -f * 0.04;
      if (f > 0) {
        rh = { dx: 96 * s, dy: -222 * s, bend: -1 };
        lh = { dx: -38 * s, dy: -168 * s, bend: 1 };
      } else {
        lh = { dx: -96 * s, dy: -222 * s, bend: 1 };
        rh = { dx: 38 * s, dy: -168 * s, bend: -1 };
      }
      expr = 'firm';
      break;
    }
    case 'nod_agree': {
      bodyLean = f * 0.04;
      headTilt = f * (0.04 + Math.sin(t * 6.5) * 0.11);
      lh = { dx: -40 * s, dy: -168 * s, bend: 1 };
      rh = { dx: 44 * s, dy: -186 * s, bend: -1 };
      expr = 'grin';
      break;
    }
    case 'calm_gaze':
    default: {
      bodyLean = f * 0.02;
      headTilt = Math.sin(t * 1.2) * 0.04;
      lh = { dx: -36 * s, dy: (-164 + breath) * s, bend: 1 };
      rh = { dx: 36 * s, dy: (-164 + breath) * s, bend: -1 };
      expr = 'calm';
      break;
    }
  }

  return { bodyLean, headTilt, walkPhase, lh, rh, expr, breath };
}

/**
 * Draws an articulated 2-bone IK stickman character.
 */
export function drawStickman(ctx, opts) {
  const {
    style,
    x,
    footY,
    scale = 1.0,
    facing = 1,
    role = 'bi', // 'bi' | 'cohost' | 'silhouette'
    accessory = 'none', // 'none' | 'tie' | 'glasses' | 'beanie' | 'cap'
    accentColor = '#38BDF8',
    pose = 'talk_gesturing',
    t = 0,
    isSpeaking = false,
    rms = 0,
    seed = 42,
    emotionOverride = null,
    reactionIcon = null,
  } = opts;

  const s = scale;
  const f = facing >= 0 ? 1 : -1;
  const geom = resolvePoseGeometry({ pose, t, facing: f, isSpeaking, rms, scale: s });
  const expr = emotionOverride || geom.expr;

  const legUpper = 62 * s;
  const legLower = 62 * s;
  const torsoLen = 104 * s;
  const armUpper = 56 * s;
  const armLower = 54 * s;
  const headR = 44 * s;

  const walkBob = geom.walkPhase !== null ? Math.abs(Math.sin(geom.walkPhase)) * 8 * s : 0;
  const hipY = footY - (legUpper + legLower) + 8 * s - walkBob;
  const hipX = x;
  const shX = hipX + Math.sin(geom.bodyLean) * torsoLen;
  const shY = hipY - Math.cos(geom.bodyLean) * torsoLen + geom.breath * 0.5;
  const headX = shX + Math.sin(geom.bodyLean) * (headR + 10 * s);
  const headY = shY - Math.cos(geom.bodyLean) * (headR + 10 * s);

  const ink = style.inkColor;
  const limbW = style.limbWidth * s;
  const isB10 = style.id === 'b10-slice-of-life';

  ctx.save();

  // Subtle floor shadow under feet
  ctx.save();
  ctx.fillStyle = isB10 ? 'rgba(0, 0, 0, 0.35)' : 'rgba(22, 22, 22, 0.10)';
  ctx.beginPath();
  ctx.ellipse(x, footY + 4 * s, 46 * s, 10 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // B10 soft atmospheric rim glow behind character
  if (isB10) {
    ctx.save();
    const grad = ctx.createRadialGradient(shX, shY - 20 * s, 10 * s, shX, shY - 10 * s, 185 * s);
    grad.addColorStop(0, style.glowColor || 'rgba(125,211,252,0.28)');
    grad.addColorStop(1, 'rgba(125,211,252,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(shX, shY - 10 * s, 185 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 1. Legs (2-bone analytical IK)
  const hipSpread = 15 * s;
  for (const side of [-1, 1]) {
    const hx = hipX + side * hipSpread;
    let fx = hipX + side * (hipSpread + 8 * s);
    let fy = footY;
    if (geom.walkPhase !== null) {
      const ph = geom.walkPhase + (side === 1 ? 0 : Math.PI);
      fx = hipX + Math.sin(ph) * 34 * s;
      fy = footY - Math.max(0, -Math.cos(ph)) * 18 * s;
    }
    const leg = twoBoneIK(hx, hipY, fx, fy, legUpper, legLower, -f);
    ctx.strokeStyle = isB10 ? '#CBD5E1' : ink;
    ctx.lineWidth = limbW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(leg.rootX, leg.rootY);
    ctx.lineTo(leg.midX, leg.midY);
    ctx.lineTo(leg.endX, leg.endY);
    ctx.stroke();

    // Small oval foot
    ctx.fillStyle = isB10 ? '#E2E8F0' : ink;
    ctx.beginPath();
    ctx.ellipse(leg.endX + f * 7 * s, leg.endY, 12 * s, 5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Back arm
  const drawArm = (side) => {
    const isLeft = side === 'left';
    const sx = shX + (isLeft ? -14 * s : 14 * s);
    const target = isLeft ? geom.lh : geom.rh;
    const tx = x + target.dx;
    const ty = footY + target.dy;
    const arm = twoBoneIK(sx, shY + 8 * s, tx, ty, armUpper, armLower, target.bend);
    ctx.strokeStyle = isB10 ? '#E2E8F0' : ink;
    ctx.lineWidth = limbW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(arm.rootX, arm.rootY);
    ctx.lineTo(arm.midX, arm.midY);
    ctx.lineTo(arm.endX, arm.endY);
    ctx.stroke();

    // Small oval hand
    ctx.fillStyle = isB10 ? '#F8FAFC' : style.headFill;
    ctx.strokeStyle = isB10 ? '#94A3B8' : ink;
    ctx.lineWidth = 3.2 * s;
    ctx.beginPath();
    ctx.arc(arm.endX, arm.endY, 7.5 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };

  drawArm(f > 0 ? 'left' : 'right');

  // 3. Torso (style-authentic)
  if (style.torsoMode === 'single-line') {
    ctx.strokeStyle = ink;
    ctx.lineWidth = limbW * 1.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(shX, shY);
    ctx.quadraticCurveTo((shX + hipX) * 0.5 + f * 4 * s, (shY + hipY) * 0.5, hipX, hipY);
    ctx.stroke();
  } else {
    // Tapered slim white-filled torso (B2 & B10)
    ctx.save();
    ctx.fillStyle = style.headFill;
    ctx.strokeStyle = isB10 ? '#CBD5E1' : ink;
    ctx.lineWidth = style.headStrokeWidth * s;
    ctx.lineJoin = 'round';
    const topW = 19 * s;
    const botW = 24 * s;
    ctx.beginPath();
    ctx.moveTo(shX - topW, shY + 4 * s);
    ctx.quadraticCurveTo(shX, shY - 6 * s, shX + topW, shY + 4 * s);
    ctx.lineTo(hipX + botW, hipY + 4 * s);
    ctx.quadraticCurveTo(hipX, hipY + 12 * s, hipX - botW, hipY + 4 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Subtle collar / scarf accent for Co-Host in B2/B1 or tie accessory
  if (!isB10 && role === 'cohost') {
    ctx.save();
    ctx.fillStyle = accentColor;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.6 * s;
    ctx.beginPath();
    ctx.ellipse(shX, shY + 4 * s, 18 * s, 7 * s, geom.bodyLean, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (!isB10 && accessory === 'tie') {
    ctx.save();
    ctx.fillStyle = '#DC2626';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.4 * s;
    ctx.beginPath();
    ctx.moveTo(shX, shY + 8 * s);
    ctx.lineTo(shX + 8 * s, shY + 24 * s);
    ctx.lineTo(shX, shY + 56 * s);
    ctx.lineTo(shX - 8 * s, shY + 24 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 4. Front arm
  drawArm(f > 0 ? 'right' : 'left');

  // 5. Head + Hair + Face + Accessories
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(geom.headTilt);

  // Co-Host cute side hair bun/ponytail behind head
  if (!isB10 && role === 'cohost') {
    const bunX = -f * (headR * 0.92);
    const bunY = -headR * 0.34;
    ctx.fillStyle = '#2B2622';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.2 * s;
    ctx.beginPath();
    ctx.arc(bunX, bunY, 15 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Cute ribbon tie
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(bunX + f * 9 * s, bunY + 4 * s, 5.5 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // Head circle (organic ink)
  drawOrganicCircle(ctx, 0, 0, headR, headR * 0.96, {
    wobble: isB10 ? 0.4 : 1.5 * s,
    seed: seed + 13,
    fillStyle: style.headFill,
    strokeStyle: isB10 ? '#E2E8F0' : ink,
    lineWidth: style.headStrokeWidth * s,
  });

  // Signature Bi 2 curved top hair tufts (from stickman-video-director B1)
  if (!isB10 && role === 'bi' && accessory !== 'beanie' && accessory !== 'cap') {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4.6 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4 * s, -headR * 0.94);
    ctx.quadraticCurveTo(-16 * s, -headR * 1.48, 4 * s, -headR * 1.52);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(6 * s, -headR * 0.92);
    ctx.quadraticCurveTo(18 * s, -headR * 1.42, 26 * s, -headR * 1.28);
    ctx.stroke();
  }

  // Optional beanie / cap accessories
  if (!isB10 && accessory === 'beanie') {
    ctx.fillStyle = '#EF4444';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.5 * s;
    ctx.beginPath();
    ctx.arc(0, -8 * s, headR * 1.02, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -headR * 1.12, 8 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (!isB10 && accessory === 'cap') {
    ctx.fillStyle = '#2563EB';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3.2 * s;
    ctx.beginPath();
    ctx.arc(0, -10 * s, headR * 0.98, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(f * 10 * s, -12 * s);
    ctx.lineTo(f * (headR + 24 * s), -8 * s);
    ctx.lineWidth = 6 * s;
    ctx.stroke();
  }

  // Facial features (shifted slightly toward facing direction)
  const faceShiftX = f * 9 * s;
  const eyeY = -6 * s;
  const eyeGap = 13 * s;
  const blinkCycle = (t + (seed % 7) * 0.4) % 3.8;
  const isBlinking = blinkCycle > 3.66;
  const faceInk = isB10 ? '#1E293B' : ink;

  // Eyes
  ctx.fillStyle = faceInk;
  ctx.strokeStyle = faceInk;
  ctx.lineWidth = 3.2 * s;
  for (const side of [-1, 1]) {
    const ex = faceShiftX + side * eyeGap;
    if (isBlinking || expr === 'tired') {
      ctx.beginPath();
      ctx.moveTo(ex - 6 * s, eyeY);
      ctx.lineTo(ex + 6 * s, eyeY + (expr === 'tired' ? 2 * s : 0));
      ctx.stroke();
    } else if (expr === 'shocked') {
      ctx.beginPath();
      ctx.arc(ex, eyeY, 6.5 * s, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = faceInk;
      ctx.beginPath();
      ctx.arc(ex, eyeY, 2.5 * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (style.eyeStyle === 'oval') {
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, 3.6 * s, 7.2 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(ex, eyeY, 4.4 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Optional glasses
  if (!isB10 && accessory === 'glasses') {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.8 * s;
    for (const side of [-1, 1]) {
      const ex = faceShiftX + side * eyeGap;
      ctx.beginPath();
      ctx.arc(ex, eyeY, 10.5 * s, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(faceShiftX - 2.5 * s, eyeY);
    ctx.lineTo(faceShiftX + 2.5 * s, eyeY);
    ctx.stroke();
  }

  // Expressive eyebrows (skip in ultra-minimal B10 calm)
  if (!isB10 || expr !== 'calm') {
    ctx.strokeStyle = faceInk;
    ctx.lineWidth = 3.0 * s;
    ctx.lineCap = 'round';
    const browY = eyeY - 14 * s;
    if (expr === 'confused' || expr === 'thinking') {
      ctx.beginPath();
      ctx.moveTo(faceShiftX - eyeGap - 7 * s, browY + 3 * s);
      ctx.lineTo(faceShiftX - eyeGap + 6 * s, browY - 1 * s);
      ctx.moveTo(faceShiftX + eyeGap - 6 * s, browY - 6 * s);
      ctx.lineTo(faceShiftX + eyeGap + 7 * s, browY - 4 * s);
      ctx.stroke();
    } else if (expr === 'shocked' || expr === 'excited') {
      for (const side of [-1, 1]) {
        const ex = faceShiftX + side * eyeGap;
        ctx.beginPath();
        ctx.arc(ex, browY + 2 * s, 8 * s, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    } else if (expr === 'firm' || expr === 'deadpan') {
      ctx.beginPath();
      ctx.moveTo(faceShiftX - eyeGap - 7 * s, browY);
      ctx.lineTo(faceShiftX - eyeGap + 7 * s, browY + 2 * s);
      ctx.moveTo(faceShiftX + eyeGap - 7 * s, browY + 2 * s);
      ctx.lineTo(faceShiftX + eyeGap + 7 * s, browY);
      ctx.stroke();
    }
  }

  // Mouth (3-state audio-RMS lip-sync + emotion shapes)
  const mouthY = 14 * s;
  const mouthState = isSpeaking ? (rms > 0.34 ? 'open' : rms > 0.11 ? 'half' : 'closed') : 'closed';
  ctx.strokeStyle = faceInk;
  ctx.fillStyle = faceInk;
  ctx.lineWidth = 3.2 * s;
  ctx.lineCap = 'round';

  if (mouthState === 'open') {
    ctx.beginPath();
    ctx.ellipse(faceShiftX, mouthY + 2 * s, 9.5 * s, 7.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (mouthState === 'half') {
    ctx.beginPath();
    ctx.ellipse(faceShiftX, mouthY + 1 * s, 8 * s, 4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expr === 'shocked') {
    ctx.beginPath();
    ctx.ellipse(faceShiftX, mouthY + 3 * s, 6.5 * s, 9.5 * s, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (expr === 'grin' || expr === 'excited' || expr === 'happy_talk') {
    ctx.beginPath();
    ctx.arc(faceShiftX, mouthY - 3 * s, 11 * s, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  } else if (expr === 'tired' || expr === 'confused') {
    ctx.beginPath();
    ctx.arc(faceShiftX, mouthY + 9 * s, 9 * s, 1.2 * Math.PI, 1.8 * Math.PI);
    ctx.stroke();
  } else if (expr === 'deadpan' || expr === 'firm' || expr === 'focused') {
    ctx.beginPath();
    ctx.moveTo(faceShiftX - 9 * s, mouthY + 2 * s);
    ctx.lineTo(faceShiftX + 9 * s, mouthY + 2 * s);
    ctx.stroke();
  } else {
    // Warm subtle smile
    ctx.beginPath();
    ctx.arc(faceShiftX, mouthY - 4 * s, 8.5 * s, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();
  }

  ctx.restore(); // end head transform

  // 6. Optional floating reaction icon above/beside head
  if (reactionIcon) {
    drawReactionMark(ctx, {
      type: reactionIcon,
      x: headX + f * 66 * s,
      y: headY - 46 * s + Math.sin(t * 5.2) * 5 * s,
      scale: s,
      style,
    });
  }

  ctx.restore();
}

export function drawReactionMark(ctx, { type, x, y, scale = 1, style }) {
  const s = scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (type === 'question') {
    ctx.font = `bold ${Math.round(52 * s)}px ${style.handFont}`;
    ctx.fillStyle = style.markerRed;
    ctx.fillText('?', -12 * s, 16 * s);
  } else if (type === 'exclamation') {
    ctx.font = `bold ${Math.round(54 * s)}px ${style.handFont}`;
    ctx.fillStyle = style.markerRed;
    ctx.fillText('!', -8 * s, 16 * s);
  } else if (type === 'lightbulb') {
    ctx.fillStyle = style.markerYellow;
    ctx.strokeStyle = style.inkColor;
    ctx.lineWidth = 3.2 * s;
    ctx.beginPath();
    ctx.arc(0, -6 * s, 17 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = style.softInk;
    ctx.fillRect(-7 * s, 10 * s, 14 * s, 9 * s);
    ctx.strokeRect(-7 * s, 10 * s, 14 * s, 9 * s);
    // Rays
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      ctx.strokeStyle = style.markerYellow;
      ctx.lineWidth = 3.2 * s;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * 23 * s, -6 * s + Math.sin(ang) * 23 * s);
      ctx.lineTo(Math.cos(ang) * 32 * s, -6 * s + Math.sin(ang) * 32 * s);
      ctx.stroke();
    }
  } else if (type === 'sweat') {
    ctx.fillStyle = '#38BDF8';
    ctx.strokeStyle = style.inkColor;
    ctx.lineWidth = 2.6 * s;
    ctx.beginPath();
    ctx.moveTo(0, -16 * s);
    ctx.quadraticCurveTo(13 * s, 4 * s, 0, 16 * s);
    ctx.quadraticCurveTo(-13 * s, 4 * s, 0, -16 * s);
    ctx.fill();
    ctx.stroke();
  } else if (type === 'sparkle') {
    ctx.fillStyle = style.markerYellow;
    ctx.strokeStyle = style.inkColor;
    ctx.lineWidth = 2.2 * s;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 18 * s : 6 * s;
      const a = (i / 8) * Math.PI * 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (type === 'stress') {
    ctx.strokeStyle = style.markerRed;
    ctx.lineWidth = 3.6 * s;
    ctx.beginPath();
    ctx.moveTo(-14 * s, -12 * s);
    ctx.lineTo(-4 * s, -2 * s);
    ctx.lineTo(-14 * s, 8 * s);
    ctx.moveTo(14 * s, -12 * s);
    ctx.lineTo(4 * s, -2 * s);
    ctx.lineTo(14 * s, 8 * s);
    ctx.stroke();
  }
  ctx.restore();
}
