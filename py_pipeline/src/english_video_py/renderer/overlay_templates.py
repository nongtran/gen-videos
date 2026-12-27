from __future__ import annotations

import html as html_mod
import re

from english_video_py.models import Storyboard
from english_video_py.renderer.stickman_overlay_css import build_stickman_overlay_css


def escape_html(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#39;")
    )


def highlight_word_in_sentence(sentence: str, word: str) -> str:
    """Highlights the target vocab word (and common English inflections) inside the example sentence."""
    safe_sentence = escape_html(sentence)
    trimmed = word.strip()
    if not trimmed:
        return safe_sentence

    variants: set[str] = {trimmed}
    if len(trimmed) >= 4 and " " not in trimmed:
        if trimmed.endswith("y"):
            variants.add(f"{trimmed[:-1]}ies")
            variants.add(f"{trimmed[:-1]}ied")
        if trimmed.endswith("e"):
            variants.add(f"{trimmed[:-1]}ing")
            variants.add(f"{trimmed}d")
            variants.add(f"{trimmed}s")
        else:
            variants.add(f"{trimmed}s")
            variants.add(f"{trimmed}es")
            variants.add(f"{trimmed}ed")
            variants.add(f"{trimmed}ing")

    pattern = "|".join(re.escape(v) for v in sorted(variants, key=len, reverse=True))
    regex = re.compile(rf"\b({pattern})\b", re.IGNORECASE)
    return regex.sub(r'<span class="hl">\1</span>', safe_sentence)


def _wrap_page(body_html: str, storyboard: Storyboard) -> str:
    palette = storyboard.palette
    surface_css = build_stickman_overlay_css(
        storyboard.visual_style, accent_color=palette.accent
    )
    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      width: 1080px;
      height: 1920px;
      background: transparent !important;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      color: #FFFFFF;
    }}

    .scrim-top {{
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 320px;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.58) 0%, rgba(6, 10, 20, 0) 100%);
    }}
    .scrim-bottom {{
      position: absolute;
      bottom: 0; left: 0; right: 0;
      height: 820px;
      background: linear-gradient(0deg, rgba(6, 10, 20, 0.72) 0%, rgba(6, 10, 20, 0.28) 55%, rgba(6, 10, 20, 0) 100%);
    }}

    .header-wrap {{
      position: absolute;
      top: 150px;
      left: 56px;
      right: 120px;
      display: flex;
      align-items: center;
      gap: 16px;
    }}
    .level-pill {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 12px 24px;
      border-radius: 999px;
      background: {palette.badge_bg};
      color: {palette.badge_text};
      font-size: 30px;
      font-weight: 800;
      letter-spacing: 0.04em;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      flex-shrink: 0;
    }}
    .topic-pill {{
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
    }}

    .card-anchor {{
      position: absolute;
      left: 56px;
      right: 135px;
      bottom: 400px;
    }}
    .glass-card {{
      position: relative;
      padding: 40px 44px;
      border-radius: 36px;
      background: rgba(11, 16, 30, 0.82);
      border: 2px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      overflow: hidden;
    }}
    .glass-card::before {{
      content: "";
      position: absolute;
      top: 0; left: 0; bottom: 0;
      width: 10px;
      background: {palette.accent};
    }}

    .kicker {{
      font-size: 26px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: {palette.accent};
      margin-bottom: 14px;
    }}
    .word-row {{
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 18px;
      margin-bottom: 14px;
    }}
    .word-title {{
      font-size: 76px;
      font-weight: 900;
      line-height: 1.08;
      letter-spacing: -0.02em;
      color: #FFFFFF;
      text-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    }}
    .word-title.compact {{
      font-size: 62px;
    }}
    .pos-tag {{
      padding: 8px 20px;
      border-radius: 14px;
      background: {palette.accent_soft};
      border: 1.5px solid {palette.accent};
      color: {palette.accent};
      font-size: 28px;
      font-weight: 700;
      font-style: italic;
    }}
    .ipa-text {{
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 38px;
      font-weight: 500;
      color: #CBD5E1;
      margin-bottom: 24px;
    }}
    .divider {{
      height: 2px;
      background: rgba(255, 255, 255, 0.14);
      margin: 22px 0;
    }}
    .meaning-vi {{
      font-size: 46px;
      font-weight: 800;
      line-height: 1.25;
      color: #FEF08A;
    }}

    .example-en {{
      font-size: 44px;
      font-weight: 800;
      line-height: 1.32;
      color: #FFFFFF;
      margin-bottom: 22px;
    }}
    .example-en .hl {{
      color: {palette.accent};
      background: {palette.accent_soft};
      padding: 2px 12px;
      border-radius: 12px;
      display: inline-block;
    }}
    .example-vi {{
      font-size: 34px;
      font-weight: 500;
      line-height: 1.4;
      color: #E2E8F0;
    }}

    .recap-strip {{
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
      margin-bottom: 16px;
    }}
    .recap-word {{
      font-size: 40px;
      font-weight: 900;
      color: {palette.accent};
      letter-spacing: -0.01em;
    }}
    .recap-ipa {{
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 28px;
      color: #CBD5E1;
    }}
    .def-en {{
      font-size: 38px;
      font-weight: 800;
      line-height: 1.32;
      color: #FFFFFF;
      margin-bottom: 14px;
    }}
    .def-vi {{
      font-size: 34px;
      font-weight: 700;
      line-height: 1.32;
      color: #FEF08A;
    }}
    .tip-note {{
      font-size: 28px;
      font-weight: 500;
      line-height: 1.38;
      color: #E2E8F0;
    }}
    .cta-line {{
      margin-top: 16px;
      font-size: 26px;
      font-weight: 700;
      color: {palette.accent};
      letter-spacing: 0.01em;
    }}

    .scene-tag {{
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
    }}
    {surface_css}
  </style>
</head>
<body>
  {body_html}
</body>
</html>"""


def render_header_html(storyboard: Storyboard) -> str:
    body = f"""
    <div class="scrim-top"></div>
    <div class="scrim-bottom"></div>
    <div class="header-wrap">
      <div class="level-pill">{escape_html(storyboard.level)}</div>
      <div class="topic-pill">{escape_html(storyboard.emoji)} {escape_html(storyboard.topic)}</div>
    </div>
    """
    return _wrap_page(body, storyboard)


def render_scene1_hook_html(storyboard: Storyboard) -> str:
    compact_class = " compact" if len(storyboard.word) > 13 else ""
    body = f"""
    <div class="scene-tag">1 / 3 • TỪ VỰNG</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">20s Vocab Spotlight</div>
        <div class="word-row">
          <div class="word-title{compact_class}">{escape_html(storyboard.word)}</div>
          <div class="pos-tag">{escape_html(storyboard.part_of_speech)}</div>
        </div>
        <div class="ipa-text">{escape_html(storyboard.ipa)}</div>
        <div class="divider"></div>
        <div class="meaning-vi">{escape_html(storyboard.meaning_vi)}</div>
      </div>
    </div>
    """
    return _wrap_page(body, storyboard)


def render_scene2_example_html(storyboard: Storyboard) -> str:
    highlighted = highlight_word_in_sentence(storyboard.example, storyboard.word)
    body = f"""
    <div class="scene-tag">2 / 3 • NGỮ CẢNH</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">Ví dụ thực tế</div>
        <div class="example-en">“{highlighted}”</div>
        <div class="divider"></div>
        <div class="example-vi">{escape_html(storyboard.example_vi)}</div>
      </div>
    </div>
    """
    return _wrap_page(body, storyboard)


def extract_scene3_spoken_definition(storyboard: Storyboard) -> str:
    """Extracts the exact English definition spoken in Scene 3 TTS (`"${word}. ${shortDef}."`),
    falling back to `storyboard.definition_en`, and normalizes leading capitalization & period.
    """
    tts_text = storyboard.scenes[2].tts_text.strip() if len(storyboard.scenes) >= 3 else ""
    word_prefix = re.compile(rf"^{re.escape(storyboard.word.strip())}\s*[.:!?-]+\s*", re.IGNORECASE)
    from_tts = word_prefix.sub("", tts_text).strip() if tts_text else ""
    raw = (
        from_tts
        if from_tts and from_tts.lower() != storyboard.word.strip().lower()
        else storyboard.definition_en.strip()
    )
    if not raw:
        return ""
    capitalized = raw[0].upper() + raw[1:]
    return capitalized if re.search(r"[.!?]$", capitalized) else f"{capitalized}."


def render_scene3_tip_html(storyboard: Storyboard) -> str:
    spoken_def_en = extract_scene3_spoken_definition(storyboard)
    tip_block = (
        f'<div class="divider"></div><div class="tip-note">💡 {escape_html(storyboard.usage_tip)}</div>'
        if storyboard.usage_tip.strip()
        else ""
    )
    body = f"""
    <div class="scene-tag">3 / 3 • ĐỊNH NGHĨA</div>
    <div class="card-anchor">
      <div class="glass-card">
        <div class="kicker">📖 Giải nghĩa &amp; Ghi nhớ</div>
        <div class="recap-strip">
          <span class="recap-word">{escape_html(storyboard.word)}</span>
          <span class="recap-ipa">{escape_html(storyboard.ipa)}</span>
        </div>
        <div class="def-en">{escape_html(spoken_def_en)}</div>
        <div class="def-vi">→ {escape_html(storyboard.meaning_vi)}</div>
        {tip_block}
        <div class="cta-line">★ Lưu video để ôn 1 từ mới mỗi ngày!</div>
      </div>
    </div>
    """
    return _wrap_page(body, storyboard)


# Keep html_mod imported cleanly if needed
_ = html_mod
