import { describe, expect, it } from 'vitest';
import { parseStickmanBgMode, parseVideoProvider, parseVisualStyle } from '../src/config.js';
import { twoBoneIK, seg, kf } from '../src/stickman/mathAndEasing.mjs';
import { SerialPenQueue } from '../src/stickman/whiteboardPen.mjs';
import { buildB9ScenePenQueue } from '../src/stickman/renderStickman.mjs';
import { getStyleSpec } from '../src/stickman/styles.mjs';

describe('Stickman config parsers', () => {
  it('defaults video provider to stickman and supports all providers', () => {
    expect(parseVideoProvider(undefined)).toBe('stickman');
    expect(parseVideoProvider('stickman')).toBe('stickman');
    expect(parseVideoProvider('stick')).toBe('stickman');
    expect(parseVideoProvider('local-image')).toBe('local-image');
    expect(parseVideoProvider('flow')).toBe('google-flow');
    expect(parseVideoProvider('mock')).toBe('mock');
  });

  it('parses visual styles and aliases', () => {
    expect(parseVisualStyle(undefined)).toBe('auto');
    expect(parseVisualStyle('b1')).toBe('b1-minimal');
    expect(parseVisualStyle('b2-colorful')).toBe('b2-colorful');
    expect(parseVisualStyle('whiteboard')).toBe('b9-whiteboard');
    expect(parseVisualStyle('b10')).toBe('b10-slice-of-life');
    expect(parseVisualStyle('a4')).toBe('a4-cozy');
    expect(parseVisualStyle('photo')).toBe('photo');
    expect(parseStickmanBgMode('ai-plate')).toBe('ai-plate');
    expect(parseStickmanBgMode(undefined)).toBe('procedural');
  });
});

describe('2-bone analytical IK & easing', () => {
  it('clamps extreme targets inside reach envelope without NaN', () => {
    const far = twoBoneIK(0, 0, 500, 500, 60, 60, 1);
    expect(Number.isFinite(far.midX)).toBe(true);
    expect(Number.isFinite(far.endY)).toBe(true);
    const reach = Math.hypot(far.endX - far.rootX, far.endY - far.rootY);
    expect(reach).toBeLessThanOrEqual(120);

    const zero = twoBoneIK(10, 20, 10, 20, 50, 50, -1);
    expect(Number.isFinite(zero.midX)).toBe(true);
    expect(Number.isFinite(zero.midY)).toBe(true);
  });

  it('interpolates keyframes and segments monotonically', () => {
    expect(seg(0.5, 0, 1, 'linear')).toBeCloseTo(0.5, 5);
    expect(kf(0.5, [[0, 0], [1, 100, 'linear']])).toBeCloseTo(50, 4);
  });
});

describe('B9 SerialPenQueue single-pen schedule & fast-hook', () => {
  it('enforces peak_simultaneous_writing === 1 with zero drag overlap', () => {
    const style = getStyleSpec('b9-whiteboard');
    const q1 = buildB9ScenePenQueue(
      {
        sceneIndex: 1,
        durationSec: 6.5,
        whiteboardKeyword: 'BOUNDARY',
        whiteboardSubLabel: 'NOUN',
      },
      style,
    );
    const check1 = q1.verifyNoOverlap();
    expect(check1.ok).toBe(true);
    expect(check1.peakSimultaneousWriting).toBe(1);
    expect(check1.dragOverlap).toBe(false);

    // Fast-hook guarantee: headline word + red underline finish within <= 1.2s in Scene 1
    const headlineStrokes = q1.strokes.filter((s) => s.gid === 'headline');
    expect(headlineStrokes.length).toBeGreaterThan(0);
    const headlineEnd = Math.max(...headlineStrokes.map((s) => s.end));
    expect(headlineEnd).toBeLessThanOrEqual(1.2);

    // Scene 2 includes a live-editor drag with zero stroke overlap
    const q2 = buildB9ScenePenQueue(
      {
        sceneIndex: 2,
        durationSec: 6.5,
        whiteboardKeyword: 'IN ACTION',
        whiteboardSubLabel: 'BOUNDARY',
      },
      style,
    );
    const check2 = q2.verifyNoOverlap();
    expect(check2.ok).toBe(true);
    expect(q2.drags.length).toBe(1);
  });

  it('detects manual overlap if corrupted', () => {
    const pen = new SerialPenQueue(0);
    pen.addStroke([[0, 0], [10, 10]], { duration: 0.5 });
    pen.strokes.push({
      id: 'bad',
      gid: 'x',
      points: [[0, 0], [5, 5]],
      color: '#161616',
      width: 4,
      start: 0.1,
      end: 0.4,
    });
    expect(pen.verifyNoOverlap().ok).toBe(false);
  });
});
