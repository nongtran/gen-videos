import type { Storyboard } from '../types/pipeline.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Highlights the target vocab word (or common English inflections like boundary -> boundaries,
 * procrastinate -> procrastinating) inside the example sentence.
 */
export function highlightWordInSentence(sentence: string, word: string): string {
  const safeSentence = escapeHtml(sentence);
  const trimmed = word.trim();
  if (!trimmed) return safeSentence;

  const variants = new Set<string>([trimmed]);
  if (trimmed.length >= 4 && !trimmed.includes(' ')) {
    if (trimmed.endsWith('y')) {
      variants.add(`${trimmed.slice(0, -1)}ies`);
      variants.add(`${trimmed.slice(0, -1)}ied`);
    }
    if (trimmed.endsWith('e')) {
      variants.add(`${trimmed.slice(0, -1)}ing`);
      variants.add(`${trimmed}d`);
      variants.add(`${trimmed}s`);
    } else {
      variants.add(`${trimmed}s`);
      variants.add(`${trimmed}es`);
      variants.add(`${trimmed}ed`);
      variants.add(`${trimmed}ing`);
    }
  }

  const pattern = Array.from(variants)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');

  const regex = new RegExp(`\\b(${pattern})\\b`, 'gi');
  return safeSentence.replace(regex, '<span class="hl">$1</span>');
}

function wrapPage(bodyHtml: string, storyboard: Storyboard): string {
  const { palette } = storyboard;
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1920px;
      background: transparent !important;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      color: #FFFFFF;
    }

    /* Subtle top & bottom gradient scrims for guaranteed contrast without muddying video */
    .scrim-top {
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 320px;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.58) 0%, rgba(6, 10, 20, 0) 100%);
    }
    .scrim-bottom {
      position: absolute;
      bottom: 0; left: 0; right: 0;
      height: 820px;
      background: linear-gradient(0deg, rgba(6, 10, 20, 0.72) 0%, rgba(6, 10, 20, 0.28) 55%, rgba(6, 10, 20, 0) 100%);
    }

    /* Safe-zone header pill (below top 140px status area) */
    .header-wrap {
      position: absolute;
      top: 150px;
      left: 56px;
      right: 120px;
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .level-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 12px 24px;
      border-radius: 999px;
      background: ${palette.badgeBg};
      color: ${palette.badgeText};
      font-size: 30px;
      font-weight: 800;
      letter-spacing: 0.04em;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      flex-shrink: 0;
    }
    .topic-pill {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 12px 26px;
      border-radius: 999px;
      background: rgba(12, 18, 32, 0.72);
      border: 1.5px solid rgba(255, 255, 255, 0.22);
      font-size: 28px;
      font-weight: 600;
      color: #F8FAFC;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
      max-width: 680px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Safe-zone main lower card: leaves bottom 390px free for Shorts caption/bar and right 135px free for Like/Share icons */
    .card-anchor {
      position: absolute;
      left: 56px;
      right: 135px;
      bottom: 400px;
    }
    .glass-card {
      position: relative;
      padding: 40px 44px;
      border-radius: 36px;
      background: rgba(11, 16, 30, 0.82);
      border: 2px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      overflow: hidden;
    }
    .glass-card::before {
      content: "";
      position: absolute;
      top: 0; left: 0; bottom: 0;
      width: 10px;
      background: ${palette.accent};
    }

    .kicker {
      font-size: 26px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: ${palette.accent};
      margin-bottom: 14px;
    }
    .word-row {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 18px;
      margin-bottom: 14px;
    }
    .word-title {
      font-size: 76px;
      font-weight: 900;
      line-height: 1.08;
      letter-spacing: -0.02em;
      color: #FFFFFF;
      text-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    }
    .word-title.compact {
      font-size: 62px;
    }
    .pos-tag {
      padding: 8px 20px;
      border-radius: 14px;
      background: ${palette.accentSoft};
      border: 1.5px solid ${palette.accent};
      color: ${palette.accent};
      font-size: 28px;
      font-weight: 700;
      font-style: italic;
    }
    .ipa-text {
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 38px;
      font-weight: 500;
      color: #CBD5E1;
      margin-bottom: 24px;
    }
    .divider {
      height: 2px;
      background: rgba(255, 255, 255, 0.14);
      margin: 22px 0;
    }
    .meaning-vi {
      font-size: 46px;
      font-weight: 800;
      line-height: 1.25;
      color: #FEF08A;
    }

    .example-en {
      font-size: 44px;
      font-weight: 800;
      line-height: 1.32;
      color: #FFFFFF;
      margin-bottom: 22px;
    }
    .example-en .hl {
      color: ${palette.accent};
      background: ${palette.accentSoft};
      padding: 2px 12px;
      border-radius: 12px;
      display: inline-block;
    }
    .example-vi {
      font-size: 34px;
      font-weight: 500;
      line-height: 1.4;
      color: #E2E8F0;
    }

    .recap-strip {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
      margin-bottom: 16px;
    }
    .recap-word {
      font-size: 40px;
      font-weight: 900;
      color: ${palette.accent};
      letter-spacing: -0.01em;
    }
    .recap-ipa {
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 28px;
      color: #CBD5E1;
    }
    .def-en {
      font-size: 38px;
      font-weight: 800;
      line-height: 1.32;
      color: #FFFFFF;
      margin-bottom: 14px;
    }
    .def-vi {
      font-size: 34px;
      font-weight: 700;
      line-height: 1.32;
      color: #FEF08A;
    }
    .tip-note {
      font-size: 28px;
      font-weight: 500;
      line-height: 1.38;
      color: #E2E8F0;
    }
    .cta-line {
      margin-top: 16px;
      font-size: 26px;
      font-weight: 700;
      color: ${palette.accent};
      letter-spacing: 0.01em;
    }

    /* Subtle scene progress dots inside header */
    .scene-tag {
      position: absolute;
      top: 158px;
      right: 135px;
      font-size: 24px;
      font-weight: 700;
      color: rgba(255, 255, 255, 0.85);
      background: rgba(12, 18, 32, 0.65);
      padding: 8px 18px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
    }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

export function renderHeaderHtml(storyboard: Storyboard): string {
  const html = `
    <div class="scrim-top"></div>
    <div class="scrim-bottom"></div>
    <div class="header-wrap">
      <div class="level-pill">${escapeHtml(storyboard.level)}</div>
      <div class="topic-pill">${escapeHtml(storyboard.emoji)} ${escapeHtml(storyboard.topic)}</div>
    </div>
  `;
  return wrapPage(html, storyboard);
}

export function renderScene1HookHtml(storyboard: Storyboard): string {
  const compactClass = storyboard.word.length > 13 ? ' compact' : '';
  const html = `
    <div class="scene-tag">1 / 3 • TỪ VỰNG</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">20s Vocab Spotlight</div>
        <div class="word-row">
          <div class="word-title${compactClass}">${escapeHtml(storyboard.word)}</div>
          <div class="pos-tag">${escapeHtml(storyboard.partOfSpeech)}</div>
        </div>
        <div class="ipa-text">${escapeHtml(storyboard.ipa)}</div>
        <div class="divider"></div>
        <div class="meaning-vi">${escapeHtml(storyboard.meaningVi)}</div>
      </div>
    </div>
  `;
  return wrapPage(html, storyboard);
}

export function renderScene2ExampleHtml(storyboard: Storyboard): string {
  const highlighted = highlightWordInSentence(storyboard.example, storyboard.word);
  const html = `
    <div class="scene-tag">2 / 3 • NGỮ CẢNH</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">Ví dụ thực tế</div>
        <div class="example-en">“${highlighted}”</div>
        <div class="divider"></div>
        <div class="example-vi">${escapeHtml(storyboard.exampleVi)}</div>
      </div>
    </div>
  `;
  return wrapPage(html, storyboard);
}

/**
 * Extracts the exact English definition spoken in Scene 3 TTS (`"${word}. ${shortDef}."`),
 * falling back to `storyboard.definitionEn`, and normalizes leading capitalization & period.
 */
export function extractScene3SpokenDefinition(storyboard: Storyboard): string {
  const ttsText = storyboard.scenes[2]?.ttsText?.trim() ?? '';
  const wordPrefix = new RegExp(`^${escapeRegExp(storyboard.word.trim())}\\s*[.:!?-]+\\s*`, 'i');
  const fromTts = ttsText ? ttsText.replace(wordPrefix, '').trim() : '';
  const raw = fromTts && fromTts.toLowerCase() !== storyboard.word.trim().toLowerCase()
    ? fromTts
    : storyboard.definitionEn.trim();

  if (!raw) return '';
  const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

export function renderScene3TipHtml(storyboard: Storyboard): string {
  const spokenDefEn = extractScene3SpokenDefinition(storyboard);
  const tipBlock = storyboard.usageTip.trim()
    ? `<div class="divider"></div><div class="tip-note">💡 ${escapeHtml(storyboard.usageTip)}</div>`
    : '';
  const html = `
    <div class="scene-tag">3 / 3 • ĐỊNH NGHĨA</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">📖 Giải nghĩa &amp; Ghi nhớ</div>
        <div class="recap-strip">
          <span class="recap-word">${escapeHtml(storyboard.word)}</span>
          <span class="recap-ipa">${escapeHtml(storyboard.ipa)}</span>
        </div>
        <div class="def-en">${escapeHtml(spokenDefEn)}</div>
        <div class="def-vi">→ ${escapeHtml(storyboard.meaningVi)}</div>
        ${tipBlock}
        <div class="cta-line">★ Lưu video để ôn 1 từ mới mỗi ngày!</div>
      </div>
    </div>
  `;
  return wrapPage(html, storyboard);
}
