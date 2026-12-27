// B9 Whiteboard Single-Pen Live-Sketch Engine (JS port of b9_sketch_kit.py)
// Enforces peak_simultaneous_writing === 1 via SerialPenQueue + supports live-editor marquee drag!

import { clamp, lerp, EASE } from './mathAndEasing.mjs';

export const B9_COLORS = {
  bg: '#FEFEFC',
  ink: '#161616',
  red: '#B82924',
  gray: '#878A90',
  selBlue: '#4A86E8',
  handleInk: '#314867',
};

export function arcPts(cx, cy, rx, ry, deg0, deg1, n = 14) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const deg = lerp(deg0, deg1, i / n);
    const rad = (deg * Math.PI) / 180;
    pts.push([cx + Math.cos(rad) * rx, cy + Math.sin(rad) * ry]);
  }
  return pts;
}

/**
 * Smooth rounded mixed-case monoline pen alphabet (circular/elliptical arcs, zero polygons).
 */
export function buildRoundedGlyph(ch) {
  switch (ch) {
    case ' ':
      return { adv: 0.42, strokes: [] };
    case 'a':
      return { adv: 0.62, strokes: [arcPts(0.28, 0.67, 0.23, 0.33, 320, -35, 14), [[0.51, 0.34], [0.51, 1.0]]] };
    case 'b':
      return { adv: 0.62, strokes: [[[0.08, 0.02], [0.08, 1.0]], arcPts(0.31, 0.67, 0.23, 0.33, -145, 145, 14)] };
    case 'c':
      return { adv: 0.54, strokes: [arcPts(0.3, 0.67, 0.22, 0.33, -45, -315, 12)] };
    case 'd':
      return { adv: 0.62, strokes: [arcPts(0.29, 0.67, 0.23, 0.33, 325, -35, 14), [[0.52, 0.02], [0.52, 1.0]]] };
    case 'e':
      return { adv: 0.58, strokes: [[[0.07, 0.66], [0.51, 0.66], ...arcPts(0.29, 0.67, 0.22, 0.33, 0, -315, 14)]] };
    case 'f':
      return { adv: 0.38, strokes: [[...arcPts(0.26, 0.18, 0.14, 0.16, -20, -180, 8), [0.12, 1.0]], [[0.02, 0.38], [0.3, 0.38]]] };
    case 'g':
      return { adv: 0.62, strokes: [arcPts(0.29, 0.67, 0.23, 0.33, 325, -35, 14), [[0.52, 0.34], [0.52, 1.12], ...arcPts(0.29, 1.12, 0.23, 0.22, 0, 155, 10)]] };
    case 'h':
      return { adv: 0.6, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.08, 0.56], ...arcPts(0.3, 0.56, 0.22, 0.22, -180, 0, 10), [0.52, 1.0]]] };
    case 'i':
      return { adv: 0.26, strokes: [[[0.13, 0.35], [0.13, 1.0]], arcPts(0.13, 0.14, 0.03, 0.03, 0, 360, 6)] };
    case 'j':
      return { adv: 0.3, strokes: [[[0.18, 0.35], [0.18, 1.14], ...arcPts(0.06, 1.14, 0.12, 0.18, 0, 150, 8)], arcPts(0.18, 0.14, 0.03, 0.03, 0, 360, 6)] };
    case 'k':
      return { adv: 0.54, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.46, 0.36], [0.1, 0.68], [0.48, 1.0]]] };
    case 'l':
      return { adv: 0.26, strokes: [[[0.13, 0.02], [0.13, 1.0]]] };
    case 'm':
      return {
        adv: 0.88,
        strokes: [
          [[0.07, 0.35], [0.07, 1.0]],
          [[0.07, 0.54], ...arcPts(0.25, 0.54, 0.18, 0.2, -180, 0, 8), [0.43, 1.0]],
          [[0.43, 0.54], ...arcPts(0.61, 0.54, 0.18, 0.2, -180, 0, 8), [0.79, 1.0]],
        ],
      };
    case 'n':
      return { adv: 0.6, strokes: [[[0.08, 0.35], [0.08, 1.0]], [[0.08, 0.56], ...arcPts(0.3, 0.56, 0.22, 0.22, -180, 0, 10), [0.52, 1.0]]] };
    case 'o':
      return { adv: 0.6, strokes: [arcPts(0.3, 0.67, 0.23, 0.33, -90, 270, 14)] };
    case 'p':
      return { adv: 0.62, strokes: [[[0.08, 0.35], [0.08, 1.32]], arcPts(0.31, 0.67, 0.23, 0.33, -145, 145, 14)] };
    case 'q':
      return { adv: 0.62, strokes: [arcPts(0.29, 0.67, 0.23, 0.33, 325, -35, 14), [[0.52, 0.35], [0.52, 1.32]]] };
    case 'r':
      return { adv: 0.4, strokes: [[[0.08, 0.35], [0.08, 1.0]], [[0.08, 0.56], ...arcPts(0.26, 0.54, 0.16, 0.2, -175, -35, 8)]] };
    case 's':
      return { adv: 0.5, strokes: [[...arcPts(0.25, 0.51, 0.19, 0.16, -25, -265, 9), ...arcPts(0.25, 0.83, 0.2, 0.17, -95, 155, 9)]] };
    case 't':
      return { adv: 0.38, strokes: [[[0.17, 0.1], [0.17, 0.88], ...arcPts(0.27, 0.88, 0.1, 0.12, 180, 65, 6)], [[0.04, 0.36], [0.32, 0.36]]] };
    case 'u':
      return { adv: 0.6, strokes: [[[0.08, 0.35], [0.08, 0.78], ...arcPts(0.3, 0.78, 0.22, 0.22, 180, 0, 10)], [[0.52, 0.35], [0.52, 1.0]]] };
    case 'v':
      return { adv: 0.52, strokes: [[[0.05, 0.35], [0.26, 1.0], [0.47, 0.35]]] };
    case 'w':
      return { adv: 0.78, strokes: [[[0.04, 0.35], [0.2, 1.0], [0.39, 0.46], [0.58, 1.0], [0.74, 0.35]]] };
    case 'x':
      return { adv: 0.52, strokes: [[[0.06, 0.35], [0.46, 1.0]], [[0.46, 0.35], [0.06, 1.0]]] };
    case 'y':
      return { adv: 0.54, strokes: [[[0.06, 0.35], [0.27, 0.98]], [[0.48, 0.35], [0.16, 1.32]]] };
    case 'z':
      return { adv: 0.5, strokes: [[[0.06, 0.36], [0.44, 0.36], [0.06, 1.0], [0.45, 1.0]]] };
    case 'A':
      return { adv: 0.68, strokes: [[[0.05, 1.0], [0.34, 0.02], [0.63, 1.0]], [[0.15, 0.66], [0.53, 0.66]]] };
    case 'B':
      return { adv: 0.64, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.08, 0.02], [0.35, 0.02], ...arcPts(0.35, 0.26, 0.22, 0.24, -90, 90, 10), [0.08, 0.5]], [[0.35, 0.5], ...arcPts(0.37, 0.75, 0.24, 0.25, -90, 90, 10), [0.08, 1.0]]] };
    case 'C':
      return { adv: 0.66, strokes: [arcPts(0.36, 0.51, 0.28, 0.49, -45, -315, 14)] };
    case 'D':
      return { adv: 0.68, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.08, 0.02], [0.32, 0.02], ...arcPts(0.32, 0.51, 0.3, 0.49, -90, 90, 14), [0.08, 1.0]]] };
    case 'E':
      return { adv: 0.58, strokes: [[[0.5, 0.02], [0.08, 0.02], [0.08, 1.0], [0.52, 1.0]], [[0.08, 0.5], [0.44, 0.5]]] };
    case 'F':
      return { adv: 0.54, strokes: [[[0.48, 0.02], [0.08, 0.02], [0.08, 1.0]], [[0.08, 0.5], [0.42, 0.5]]] };
    case 'G':
      return { adv: 0.7, strokes: [[...arcPts(0.37, 0.51, 0.29, 0.49, -42, -325, 14), [0.62, 0.54], [0.38, 0.54]]] };
    case 'H':
      return { adv: 0.68, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.6, 0.02], [0.6, 1.0]], [[0.08, 0.5], [0.6, 0.5]]] };
    case 'I':
      return { adv: 0.28, strokes: [[[0.14, 0.02], [0.14, 1.0]]] };
    case 'J':
      return { adv: 0.46, strokes: [[[0.36, 0.02], [0.36, 0.74], ...arcPts(0.2, 0.74, 0.16, 0.26, 0, 165, 10)]] };
    case 'K':
      return { adv: 0.62, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.54, 0.02], [0.1, 0.52], [0.56, 1.0]]] };
    case 'L':
      return { adv: 0.52, strokes: [[[0.08, 0.02], [0.08, 1.0], [0.48, 1.0]]] };
    case 'M':
      return { adv: 0.82, strokes: [[[0.06, 1.0], [0.06, 0.02], [0.41, 0.64], [0.76, 0.02], [0.76, 1.0]]] };
    case 'N':
      return { adv: 0.68, strokes: [[[0.08, 1.0], [0.08, 0.02], [0.6, 1.0], [0.6, 0.02]]] };
    case 'O':
      return { adv: 0.72, strokes: [arcPts(0.36, 0.51, 0.3, 0.49, -90, 270, 16)] };
    case 'P':
      return { adv: 0.62, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.08, 0.02], [0.34, 0.02], ...arcPts(0.34, 0.28, 0.22, 0.26, -90, 90, 10), [0.08, 0.54]]] };
    case 'Q':
      return { adv: 0.72, strokes: [arcPts(0.36, 0.51, 0.3, 0.49, -90, 270, 16), [[0.44, 0.74], [0.68, 1.04]]] };
    case 'R':
      return { adv: 0.64, strokes: [[[0.08, 0.02], [0.08, 1.0]], [[0.08, 0.02], [0.34, 0.02], ...arcPts(0.34, 0.28, 0.22, 0.26, -90, 90, 10), [0.08, 0.54]], [[0.32, 0.54], [0.58, 1.0]]] };
    case 'S':
      return { adv: 0.6, strokes: [[...arcPts(0.3, 0.26, 0.22, 0.24, -20, -265, 10), ...arcPts(0.3, 0.74, 0.24, 0.25, -95, 160, 10)]] };
    case 'T':
      return { adv: 0.62, strokes: [[[0.04, 0.02], [0.58, 0.02]], [[0.31, 0.02], [0.31, 1.0]]] };
    case 'U':
      return { adv: 0.68, strokes: [[[0.08, 0.02], [0.08, 0.68], ...arcPts(0.34, 0.68, 0.26, 0.32, 180, 0, 12), [0.6, 0.02]]] };
    case 'V':
      return { adv: 0.64, strokes: [[[0.06, 0.02], [0.32, 1.0], [0.58, 0.02]]] };
    case 'W':
      return { adv: 0.88, strokes: [[[0.05, 0.02], [0.22, 1.0], [0.44, 0.36], [0.66, 1.0], [0.83, 0.02]]] };
    case 'X':
      return { adv: 0.62, strokes: [[[0.06, 0.02], [0.56, 1.0]], [[0.56, 0.02], [0.06, 1.0]]] };
    case 'Y':
      return { adv: 0.62, strokes: [[[0.06, 0.02], [0.31, 0.52], [0.56, 0.02]], [[0.31, 0.52], [0.31, 1.0]]] };
    case 'Z':
      return { adv: 0.58, strokes: [[[0.06, 0.02], [0.52, 0.02], [0.06, 1.0], [0.54, 1.0]]] };
    case '!':
      return { adv: 0.28, strokes: [[[0.14, 0.02], [0.14, 0.72]], arcPts(0.14, 0.94, 0.03, 0.03, 0, 360, 6)] };
    case '?':
      return { adv: 0.54, strokes: [[...arcPts(0.26, 0.24, 0.2, 0.22, -160, 60, 10), [0.26, 0.68]], arcPts(0.26, 0.94, 0.03, 0.03, 0, 360, 6)] };
    case '-':
      return { adv: 0.42, strokes: [[[0.06, 0.56], [0.36, 0.56]]] };
    case '.':
      return { adv: 0.24, strokes: [arcPts(0.12, 0.94, 0.03, 0.03, 0, 360, 6)] };
    default:
      return { adv: 0.42, strokes: [] };
  }
}

export function measurePenText(text, size) {
  let w = 0;
  for (const ch of text) {
    w += buildRoundedGlyph(ch).adv * size;
  }
  return w;
}

/**
 * Global single-pen stroke queue enforcing peak_simultaneous_writing === 1.
 */
export class SerialPenQueue {
  constructor(startSec = 0.0) {
    this.cursor = startSec;
    this.strokes = [];
    this.drags = [];
  }

  pause(sec) {
    this.cursor += Math.max(0, sec);
  }

  addStroke(points, { gid = 'sketch', color = B9_COLORS.ink, width = 5.0, duration = 0.16, lift = 0.02 } = {}) {
    if (!points || points.length < 2) return null;
    const start = Number(this.cursor.toFixed(4));
    const end = Number((start + Math.max(0.02, duration)).toFixed(4));
    const item = {
      id: `s-${this.strokes.length + 1}`,
      gid,
      points,
      color,
      width,
      start,
      end,
    };
    this.strokes.push(item);
    this.cursor = end + Math.max(0.005, lift);
    return item;
  }

  /**
   * Adds rounded-arc handwritten text strokes centered around (cx, y).
   */
  addWord(text, cx, y, size, { gid = 'word', color = B9_COLORS.ink, width = 5.2, totalDuration = 0.72 } = {}) {
    const clean = String(text || '').trim().slice(0, 22);
    if (!clean) return { x0: cx, y0: y, x1: cx, y1: y + size };
    const totalW = measurePenText(clean, size);
    const startX = cx - totalW * 0.5;
    let x = startX;

    const allPaths = [];
    for (const ch of clean) {
      const { adv, strokes } = buildRoundedGlyph(ch);
      for (const st of strokes) {
        allPaths.push(st.map(([px, py]) => [x + px * size, y + py * size]));
      }
      x += adv * size;
    }

    const n = Math.max(1, allPaths.length);
    const perStroke = Math.max(0.022, (totalDuration * 0.85) / n);
    const lift = Math.max(0.005, (totalDuration * 0.15) / n);
    for (const pts of allPaths) {
      this.addStroke(pts, { gid, color, width, duration: perStroke, lift });
    }
    return { x0: startX - 14, y0: y - 10, x1: startX + totalW + 14, y1: y + size + 16 };
  }

  /**
   * Schedules a paused-pen live-editor drag (blue marquee + 8 square handles + white arrow cursor).
   */
  addEditorDrag({ gid, bounds, dx, dy, duration = 0.75, holdAcquire = 0.16, holdRelease = 0.14 }) {
    const start = Number(this.cursor.toFixed(4));
    const moveStart = Number((start + holdAcquire).toFixed(4));
    const moveEnd = Number((moveStart + duration).toFixed(4));
    const end = Number((moveEnd + holdRelease).toFixed(4));
    const op = { gid, bounds, dx, dy, start, moveStart, moveEnd, end };
    this.drags.push(op);
    this.cursor = end + 0.05;
    return op;
  }

  /**
   * Verifies the strict B9 single-pen invariant: peak_simultaneous_writing <= 1 and
   * no writing overlaps an editor drag operation.
   */
  verifyNoOverlap() {
    const events = [];
    for (const s of this.strokes) {
      events.push([s.start, 1]);
      events.push([s.end, -1]);
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let active = 0;
    let peak = 0;
    for (const [, delta] of events) {
      active += delta;
      if (active > peak) peak = active;
    }
    let dragOverlap = false;
    for (const d of this.drags) {
      for (const s of this.strokes) {
        if (s.start < d.end - 1e-4 && s.end > d.start + 1e-4) {
          dragOverlap = true;
        }
      }
    }
    return { ok: peak <= 1 && !dragOverlap, peakSimultaneousWriting: peak, dragOverlap };
  }

  _groupOffset(gid, t) {
    let ox = 0;
    let oy = 0;
    for (const d of this.drags) {
      if (d.gid !== gid) continue;
      if (t >= d.moveEnd) {
        ox += d.dx;
        oy += d.dy;
      } else if (t > d.moveStart) {
        const u = EASE.inOutCubic(clamp((t - d.moveStart) / Math.max(1e-4, d.moveEnd - d.moveStart)));
        ox += d.dx * u;
        oy += d.dy * u;
      }
    }
    return [ox, oy];
  }

  /**
   * Renders all visible strokes up to time `t`, plus active pen nib or editor drag marquee/cursor.
   */
  render(ctx, t) {
    let activeTip = null;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of this.strokes) {
      if (t < s.start) continue;
      const [ox, oy] = this._groupOffset(s.gid, t);
      const rawU = clamp((t - s.start) / Math.max(1e-4, s.end - s.start), 0, 1);
      const u = rawU >= 1 ? 1 : EASE.smooth(rawU);

      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      const tip = drawPartialPolyline(ctx, s.points, u, ox, oy);
      if (rawU < 1 && tip) {
        activeTip = { x: tip[0], y: tip[1], color: s.color };
      }
    }

    // Active pen nib dot (single pen tip)
    if (activeTip) {
      ctx.fillStyle = activeTip.color;
      ctx.beginPath();
      ctx.arc(activeTip.x, activeTip.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active live-editor marquee + 8 square handles + white arrow cursor
    for (const d of this.drags) {
      if (t < d.start || t > d.end) continue;
      const [ox, oy] = this._groupOffset(d.gid, t);
      const bx0 = d.bounds.x0 + ox;
      const by0 = d.bounds.y0 + oy;
      const bx1 = d.bounds.x1 + ox;
      const by1 = d.bounds.y1 + oy;
      const bw = bx1 - bx0;
      const bh = by1 - by0;

      ctx.fillStyle = 'rgba(74, 134, 232, 0.08)';
      ctx.fillRect(bx0, by0, bw, bh);
      ctx.strokeStyle = B9_COLORS.selBlue;
      ctx.lineWidth = 2.2;
      ctx.strokeRect(bx0, by0, bw, bh);

      // 8 square handles
      const hs = 9;
      const handles = [
        [bx0, by0],
        [(bx0 + bx1) * 0.5, by0],
        [bx1, by0],
        [bx1, (by0 + by1) * 0.5],
        [bx1, by1],
        [(bx0 + bx1) * 0.5, by1],
        [bx0, by1],
        [bx0, (by0 + by1) * 0.5],
      ];
      for (const [hx, hy] of handles) {
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = B9_COLORS.handleInk;
        ctx.lineWidth = 2;
        ctx.fillRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
        ctx.strokeRect(hx - hs * 0.5, hy - hs * 0.5, hs, hs);
      }

      // White arrow cursor with dark contour + subtle halo
      drawEditorCursor(ctx, bx1 - 14, by1 - 10);
    }

    ctx.restore();
  }
}

function drawPartialPolyline(ctx, points, progress, ox, oy) {
  if (points.length < 2 || progress <= 0) return null;
  let totalLen = 0;
  const segLens = [];
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segLens.push(l);
    totalLen += l;
  }
  const target = totalLen * progress;
  let acc = 0;
  ctx.beginPath();
  ctx.moveTo(points[0][0] + ox, points[0][1] + oy);
  let tip = [points[0][0] + ox, points[0][1] + oy];

  for (let i = 1; i < points.length; i++) {
    const l = segLens[i - 1];
    if (acc + l <= target || progress >= 0.999) {
      const px = points[i][0] + ox;
      const py = points[i][1] + oy;
      ctx.lineTo(px, py);
      tip = [px, py];
      acc += l;
    } else {
      const rem = l > 1e-6 ? (target - acc) / l : 0;
      const px = lerp(points[i - 1][0], points[i][0], rem) + ox;
      const py = lerp(points[i - 1][1], points[i][1], rem) + oy;
      ctx.lineTo(px, py);
      tip = [px, py];
      break;
    }
  }
  ctx.stroke();
  return tip;
}

export function drawEditorCursor(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  const poly = [
    [0, 0],
    [0, 26],
    [7, 20],
    [13, 30],
    [17, 28],
    [11, 18],
    [20, 18],
  ];
  // Outer soft halo
  ctx.beginPath();
  poly.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Dark contour + white fill
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#161616';
  ctx.lineWidth = 2.4;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
