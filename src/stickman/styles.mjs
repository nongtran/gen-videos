// Stickman Visual Style Specs & macOS Handwriting Font Registration
// Faithfully aligned with doorlessai/stickman-video-director B1 / B2 / B9 / B10 specs

import fs from 'node:fs';
import { GlobalFonts } from '@napi-rs/canvas';

let fontsRegistered = false;

export function ensureStickmanFontsRegistered() {
  if (fontsRegistered) return;
  fontsRegistered = true;

  const candidates = [
    ['/System/Library/Fonts/Supplemental/Chalkboard.ttc', 'Chalkboard'],
    ['/System/Library/Fonts/Supplemental/ChalkboardSE.ttc', 'Chalkboard SE'],
    ['/System/Library/Fonts/Supplemental/Bradley Hand Bold.ttf', 'Bradley Hand'],
    ['/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf', 'Arial Rounded'],
    ['/System/Library/Fonts/SFNSRounded.ttf', 'SF Pro Rounded'],
  ];

  for (const [fontPath, family] of candidates) {
    try {
      if (fs.existsSync(fontPath)) {
        GlobalFonts.registerFromPath(fontPath, family);
      }
    } catch {
      // Fall back gracefully to system sans-serif
    }
  }
}

export const STICKMAN_STYLES = {
  'b1-minimal': {
    id: 'b1-minimal',
    bgColor: '#FDFDFC',
    gridColor: 'rgba(76, 90, 105, 0.055)',
    gridSize: 64,
    inkColor: '#161616',
    softInk: '#595F5A',
    headFill: '#FDFDFC',
    torsoMode: 'single-line',
    eyeStyle: 'oval',
    limbWidth: 6.2,
    headStrokeWidth: 5.0,
    markerYellow: '#FACC15',
    markerRed: '#DC2626',
    markerGreen: '#16A34A',
    markerNavy: '#1E3A8A',
    accentColor: '#DC2626',
    darkMode: false,
    handFont: '"Chalkboard SE", "Chalkboard", "Arial Rounded", sans-serif',
  },
  'b2-colorful': {
    id: 'b2-colorful',
    bgColor: '#F4EFE4',
    gridColor: null,
    gridSize: 0,
    inkColor: '#2B2622',
    softInk: '#6B635B',
    headFill: '#FFFDF8',
    torsoMode: 'tapered-white',
    eyeStyle: 'dot',
    limbWidth: 6.0,
    headStrokeWidth: 4.5,
    markerYellow: '#EAB308',
    markerRed: '#C97B63',
    markerGreen: '#6F8F72',
    markerNavy: '#475569',
    accentColor: '#C97B63',
    darkMode: false,
    handFont: '"Chalkboard SE", "Chalkboard", "Arial Rounded", sans-serif',
  },
  'b9-whiteboard': {
    id: 'b9-whiteboard',
    bgColor: '#FEFEFC',
    gridColor: null,
    gridSize: 0,
    inkColor: '#161616',
    softInk: '#565656',
    headFill: '#FEFEFC',
    torsoMode: 'single-line',
    eyeStyle: 'dot',
    limbWidth: 5.5,
    headStrokeWidth: 4.5,
    markerYellow: '#FACC15',
    markerRed: '#B82924',
    markerGreen: '#15803D',
    markerNavy: '#1E3A8A',
    accentColor: '#B82924',
    darkMode: false,
    handFont: '"Chalkboard SE", "Chalkboard", "Arial Rounded", sans-serif',
  },
  'b10-slice-of-life': {
    id: 'b10-slice-of-life',
    bgColor: '#0B1220',
    bgColorBottom: '#18243A',
    gridColor: null,
    gridSize: 0,
    inkColor: '#E2E8F0',
    softInk: '#94A3B8',
    headFill: '#F8FAFC',
    torsoMode: 'luminous-white',
    eyeStyle: 'minimal-dark',
    limbWidth: 5.8,
    headStrokeWidth: 3.0,
    glowColor: 'rgba(125, 211, 252, 0.34)',
    warmGlowColor: 'rgba(253, 230, 138, 0.22)',
    markerYellow: '#FDE68A',
    markerRed: '#FB7185',
    markerGreen: '#6EE7B7',
    markerNavy: '#7DD3FC',
    accentColor: '#FDE68A',
    darkMode: true,
    handFont: 'Georgia, "SF Pro Rounded", sans-serif',
  },
};

export function getStyleSpec(styleId) {
  return STICKMAN_STYLES[styleId] || STICKMAN_STYLES['b2-colorful'];
}
