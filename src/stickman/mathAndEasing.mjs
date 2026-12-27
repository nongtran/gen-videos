// Math, Easing, Seeded PRNG, 2-Bone Analytical IK & Organic Hand-Drawn Stroke Primitives
// Modeled on doorlessai/stickman-video-director (b-code-motion-kit.mjs & b9_sketch_kit.py)

export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;

export const EASE = {
  linear: (t) => t,
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t) => 1 + 2.5 * (t - 1) ** 3 + 1.5 * (t - 1) ** 2,
  smooth: (t) => t * t * (3 - 2 * t),
};

export function seg(t, t0, t1, easeName = 'outCubic') {
  if (t <= t0) return 0;
  if (t >= t1) return 1;
  const fn = EASE[easeName] || EASE.outCubic;
  return fn((t - t0) / Math.max(1e-6, t1 - t0));
}

export function kf(t, keys) {
  if (!keys || keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1, easeName = 'inOutCubic'] = keys[i];
      return lerp(v0, v1, seg(t, t0, t1, easeName));
    }
  }
  return keys[keys.length - 1][1];
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Exact 2-bone analytical Inverse Kinematics.
 * Smoothly clamps target inside the reach envelope so limbs never detach or stretch.
 */
export function twoBoneIK(rootX, rootY, targetX, targetY, len1, len2, bendDir = 1) {
  let dx = targetX - rootX;
  let dy = targetY - rootY;
  let dist = Math.hypot(dx, dy);
  const minR = Math.abs(len1 - len2) + 2;
  const maxR = len1 + len2 - 2;
  if (dist < 1e-4) {
    dx = 1;
    dy = 0;
    dist = minR;
  }
  if (dist > maxR) {
    dx = (dx / dist) * maxR;
    dy = (dy / dist) * maxR;
    dist = maxR;
  } else if (dist < minR) {
    dx = (dx / dist) * minR;
    dy = (dy / dist) * minR;
    dist = minR;
  }
  const ux = dx / dist;
  const uy = dy / dist;
  const along = (len1 * len1 - len2 * len2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, len1 * len1 - along * along));
  const midX = rootX + along * ux - bendDir * h * uy;
  const midY = rootY + along * uy + bendDir * h * ux;
  const endX = rootX + dx;
  const endY = rootY + dy;
  const foreAngle = Math.atan2(endY - midY, endX - midX);
  return { rootX, rootY, midX, midY, endX, endY, foreAngle };
}

/**
 * Draws a slightly irregular hand-drawn line between two points using a deterministic seed
 * so lines feel inked on paper without random high-frequency strobe.
 */
export function drawOrganicLine(ctx, x1, y1, x2, y2, { wobble = 1.6, seed = 1 } = {}) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  if (dist < 1) return;
  const rand = mulberry32(seed);
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const nx = -(y2 - y1) / dist;
  const ny = (x2 - x1) / dist;
  const offset = (rand() - 0.5) * 2 * wobble;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx + nx * offset, my + ny * offset, x2, y2);
  ctx.stroke();
}

/**
 * Draws an organic hand-drawn circle/oval using 8 cubic-smoothed segments.
 */
export function drawOrganicCircle(
  ctx,
  cx,
  cy,
  rx,
  ry = rx,
  { wobble = 1.4, seed = 7, fillStyle = null, strokeStyle = null, lineWidth = 4 } = {},
) {
  const rand = mulberry32(seed);
  const n = 16;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2;
    const j = (rand() - 0.5) * wobble;
    pts.push([cx + Math.cos(ang) * (rx + j), cy + Math.sin(ang) * (ry + j)]);
  }
  ctx.beginPath();
  const startMidX = (pts[n - 1][0] + pts[0][0]) * 0.5;
  const startMidY = (pts[n - 1][1] + pts[0][1]) * 0.5;
  ctx.moveTo(startMidX, startMidY);
  for (let i = 0; i < n; i++) {
    const next = pts[(i + 1) % n];
    const midX = (pts[i][0] + next[0]) * 0.5;
    const midY = (pts[i][1] + next[1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
  }
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/**
 * Draws a curved hand-drawn marker pointer arrow with optional progress [0..1].
 */
export function drawHandArrow(
  ctx,
  x1,
  y1,
  x2,
  y2,
  { curve = -42, color = '#DC2626', lineWidth = 5, progress = 1, headSize = 18 } = {},
) {
  const p = clamp(progress, 0, 1);
  if (p <= 0.01) return;
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const cx = mx - (dy / dist) * curve;
  const cy = my + (dx / dist) * curve;

  const steps = Math.max(8, Math.round(24 * p));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let lastX = x1;
  let lastY = y1;
  let prevX = x1;
  let prevY = y1;
  for (let i = 0; i <= steps; i++) {
    const u = (i / steps) * p;
    const inv = 1 - u;
    const px = inv * inv * x1 + 2 * inv * u * cx + u * u * x2;
    const py = inv * inv * y1 + 2 * inv * u * cy + u * u * y2;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
    prevX = lastX;
    prevY = lastY;
    lastX = px;
    lastY = py;
  }
  ctx.stroke();

  if (p > 0.78) {
    const headAlpha = seg(p, 0.78, 1.0, 'outCubic');
    const ang = Math.atan2(lastY - prevY, lastX - prevX);
    const hs = headSize * headAlpha;
    ctx.beginPath();
    ctx.moveTo(lastX - Math.cos(ang - 0.52) * hs, lastY - Math.sin(ang - 0.52) * hs);
    ctx.lineTo(lastX, lastY);
    ctx.lineTo(lastX - Math.cos(ang + 0.52) * hs, lastY - Math.sin(ang + 0.52) * hs);
    ctx.stroke();
  }
  ctx.restore();
}
