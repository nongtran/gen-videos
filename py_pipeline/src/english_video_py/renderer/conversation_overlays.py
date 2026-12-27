from __future__ import annotations

import re

from english_video_py.models import ConversationStoryboard, ConversationTurn
from english_video_py.renderer.overlay_templates import escape_html
from english_video_py.renderer.stickman_overlay_css import build_stickman_overlay_css


def _expand_word_variants(word: str) -> set[str]:
    trimmed = word.strip()
    if not trimmed:
        return set()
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
    return variants


def highlight_words_in_sentence(sentence: str, words: list[str]) -> str:
    """Single-pass longest-first highlighter supporting multi-word phrases and common English inflections."""
    safe_sentence = escape_html(sentence)
    all_variants: set[str] = set()
    for word in words:
        all_variants.update(_expand_word_variants(word))
    if not all_variants:
        return safe_sentence

    pattern = "|".join(re.escape(v) for v in sorted(all_variants, key=len, reverse=True))
    regex = re.compile(rf"\b({pattern})\b", re.IGNORECASE)
    return regex.sub(r'<span class="hl">\1</span>', safe_sentence)


def _wrap_conversation_page(body_html: str, storyboard: ConversationStoryboard) -> str:
    palette = storyboard.palette
    sp_a, sp_b = storyboard.speakers[0], storyboard.speakers[1]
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
      height: 360px;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.68) 0%, rgba(6, 10, 20, 0.22) 60%, rgba(6, 10, 20, 0) 100%);
    }}
    .scrim-bottom {{
      position: absolute;
      bottom: 0; left: 0; right: 0;
      height: 900px;
      background: linear-gradient(0deg, rgba(6, 10, 20, 0.78) 0%, rgba(6, 10, 20, 0.34) 58%, rgba(6, 10, 20, 0) 100%);
    }}

    /* Safe-zone top header */
    .header-stack {{
      position: absolute;
      top: 142px;
      left: 48px;
      right: 120px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }}
    .header-row {{
      display: flex;
      align-items: center;
      gap: 14px;
    }}
    .level-pill {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 22px;
      border-radius: 999px;
      background: {palette.badge_bg};
      color: {palette.badge_text};
      font-size: 28px;
      font-weight: 800;
      letter-spacing: 0.04em;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      flex-shrink: 0;
    }}
    .topic-pill {{
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 10px 24px;
      border-radius: 999px;
      background: rgba(12, 18, 32, 0.74);
      border: 1.5px solid rgba(255, 255, 255, 0.22);
      font-size: 26px;
      font-weight: 600;
      color: #F8FAFC;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
      max-width: 720px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }}
    .hook-title {{
      display: inline-block;
      align-self: flex-start;
      padding: 10px 22px;
      border-radius: 18px;
      background: rgba(10, 15, 28, 0.68);
      border-left: 5px solid {palette.accent};
      font-size: 32px;
      font-weight: 800;
      line-height: 1.25;
      color: #FFFFFF;
      text-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
      max-width: 880px;
    }}

    .turn-tag {{
      position: absolute;
      top: 148px;
      right: 120px;
      font-size: 23px;
      font-weight: 700;
      color: rgba(255, 255, 255, 0.9);
      background: rgba(12, 18, 32, 0.7);
      padding: 8px 18px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
    }}

    /* Safe-zone lower Dialogue Card stack */
    .card-anchor {{
      position: absolute;
      left: 48px;
      right: 130px;
      bottom: 390px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }}

    .vocab-strip {{
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }}
    .vocab-chip {{
      padding: 7px 16px;
      border-radius: 999px;
      font-size: 22px;
      font-weight: 700;
      background: rgba(12, 18, 32, 0.65);
      border: 1.5px solid rgba(255, 255, 255, 0.18);
      color: rgba(226, 232, 240, 0.72);
    }}
    .vocab-chip.heard {{
      background: rgba(15, 23, 42, 0.8);
      border-color: rgba(255, 255, 255, 0.36);
      color: #E2E8F0;
    }}
    .vocab-chip.active {{
      background: {palette.badge_bg};
      border-color: #FFFFFF;
      color: {palette.badge_text};
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.4);
    }}

    .dialogue-card {{
      position: relative;
      padding: 34px 38px 34px 44px;
      border-radius: 34px;
      background: rgba(11, 16, 30, 0.86);
      border: 2px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.58);
      overflow: hidden;
    }}
    .dialogue-card::before {{
      content: "";
      position: absolute;
      top: 0; left: 0; bottom: 0;
      width: 11px;
      background: {palette.accent};
    }}
    .dialogue-card.speaker-a::before {{
      background: {sp_a.accent_color};
    }}
    .dialogue-card.speaker-b::before {{
      background: {sp_b.accent_color};
    }}

    .speaker-header {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 18px;
    }}
    .speaker-badge {{
      display: inline-flex;
      align-items: center;
      gap: 14px;
    }}
    .avatar-dot {{
      width: 48px;
      height: 48px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      font-weight: 900;
      color: #0B101E;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    }}
    .speaker-a .avatar-dot {{
      background: {sp_a.accent_color};
    }}
    .speaker-b .avatar-dot {{
      background: {sp_b.accent_color};
    }}
    .speaker-name {{
      font-size: 30px;
      font-weight: 800;
      letter-spacing: 0.02em;
    }}
    .speaker-a .speaker-name {{
      color: {sp_a.accent_color};
    }}
    .speaker-b .speaker-name {{
      color: {sp_b.accent_color};
    }}
    .wave-dots {{
      display: inline-flex;
      align-items: center;
      gap: 6px;
      opacity: 0.85;
    }}
    .wave-bar {{
      width: 6px;
      border-radius: 999px;
      background: currentColor;
    }}
    .speaker-a .wave-dots {{ color: {sp_a.accent_color}; }}
    .speaker-b .wave-dots {{ color: {sp_b.accent_color}; }}

    .line-en {{
      font-size: 42px;
      font-weight: 800;
      line-height: 1.3;
      color: #FFFFFF;
      margin-bottom: 18px;
    }}
    .line-en.compact {{
      font-size: 36px;
    }}
    .line-en .hl {{
      color: #FEF08A;
      background: rgba(250, 204, 21, 0.22);
      border: 1.5px solid rgba(250, 204, 21, 0.65);
      padding: 1px 12px;
      border-radius: 12px;
      display: inline-block;
    }}

    .vocab-callout {{
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 10px 14px;
      padding: 14px 20px;
      border-radius: 18px;
      background: rgba(255, 255, 255, 0.09);
      border: 1px solid rgba(255, 255, 255, 0.16);
      margin-bottom: 18px;
    }}
    .vc-word {{
      font-size: 28px;
      font-weight: 800;
      color: #FEF08A;
    }}
    .vc-ipa {{
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 24px;
      color: #CBD5E1;
    }}
    .vc-meaning {{
      font-size: 26px;
      font-weight: 600;
      color: #F8FAFC;
    }}

    .divider {{
      height: 2px;
      background: rgba(255, 255, 255, 0.14);
      margin: 16px 0;
    }}
    .line-vi {{
      font-size: 32px;
      font-weight: 500;
      line-height: 1.38;
      color: #E2E8F0;
    }}

    /* Recap card */
    .recap-kicker {{
      font-size: 26px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: {palette.accent};
      margin-bottom: 18px;
    }}
    .recap-list {{
      display: flex;
      flex-direction: column;
      gap: 14px;
    }}
    .recap-row {{
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 14px 20px;
      border-radius: 18px;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.12);
    }}
    .recap-row-top {{
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 12px;
    }}
    .recap-w {{
      font-size: 34px;
      font-weight: 900;
      color: #FFFFFF;
    }}
    .recap-pos {{
      font-size: 22px;
      font-weight: 700;
      font-style: italic;
      color: {palette.accent};
    }}
    .recap-ipa {{
      font-family: "Lucida Grande", "Arial Unicode MS", -apple-system, sans-serif;
      font-size: 24px;
      color: #CBD5E1;
    }}
    .recap-vi {{
      font-size: 28px;
      font-weight: 700;
      color: #FEF08A;
    }}
    .cta-line {{
      margin-top: 20px;
      font-size: 26px;
      font-weight: 700;
      color: {palette.accent};
    }}
    {surface_css}
  </style>
</head>
<body>
  {body_html}
</body>
</html>"""


def render_conversation_header_html(storyboard: ConversationStoryboard) -> str:
    body = f"""
    <div class="scrim-top"></div>
    <div class="scrim-bottom"></div>
    <div class="header-stack">
      <div class="header-row">
        <div class="level-pill">{escape_html(storyboard.level)}</div>
        <div class="topic-pill">{escape_html(storyboard.emoji)} Daily Conversation • {escape_html(storyboard.topic)}</div>
      </div>
      <div class="hook-title">💬 {escape_html(storyboard.title_en)}</div>
    </div>
    """
    return _wrap_conversation_page(body, storyboard)


def render_conversation_turn_html(
    storyboard: ConversationStoryboard,
    turn: ConversationTurn,
    *,
    heard_vocab_ids: set[str] | None = None,
) -> str:
    heard = heard_vocab_ids or set()
    speaker_map = {s.id: s for s in storyboard.speakers}
    vocab_map = {v.vocab_id: v for v in storyboard.vocab_items}
    speaker = speaker_map[turn.speaker_id]
    speaker_cls = "speaker-a" if turn.speaker_id == "A" else "speaker-b"
    avatar_initial = escape_html(speaker.name[:1].upper())

    # Highlight target vocab word(s) in English sentence
    target_words = [v.word for v in storyboard.vocab_items]
    highlighted_en = highlight_words_in_sentence(turn.text_en, target_words)
    compact_cls = " compact" if len(turn.text_en) > 74 else ""

    # Vocab tracker strip
    chips_html: list[str] = []
    for ref in storyboard.vocab_items:
        if ref.vocab_id == turn.vocab_id_used:
            chips_html.append(f'<span class="vocab-chip active">★ {escape_html(ref.word)}</span>')
        elif ref.vocab_id in heard:
            chips_html.append(f'<span class="vocab-chip heard">✓ {escape_html(ref.word)}</span>')
        else:
            chips_html.append(f'<span class="vocab-chip">{escape_html(ref.word)}</span>')

    # Single-row inline vocab callout when this turn introduces a target vocab word
    callout_html = ""
    if turn.vocab_id_used and turn.vocab_id_used in vocab_map:
        ref = vocab_map[turn.vocab_id_used]
        callout_html = f"""
        <div class="vocab-callout">
          <span class="vc-word">★ {escape_html(ref.word)}</span>
          <span class="vc-ipa">{escape_html(ref.ipa)}</span>
          <span class="vc-meaning">— {escape_html(ref.meaning_vi)}</span>
        </div>
        """

    total_turns = len(storyboard.turns)
    body = f"""
    <div class="turn-tag">{turn.turn_index} / {total_turns} • HỘI THOẠI</div>
    <div class="card-anchor">
      <div class="vocab-strip">{"".join(chips_html)}</div>
      <div class="dialogue-card {speaker_cls}">
        <div class="speaker-header">
          <div class="speaker-badge">
            <div class="avatar-dot">{avatar_initial}</div>
            <div class="speaker-name">{escape_html(speaker.name)}</div>
          </div>
          <div class="wave-dots">
            <span class="wave-bar" style="height: 14px;"></span>
            <span class="wave-bar" style="height: 28px;"></span>
            <span class="wave-bar" style="height: 20px;"></span>
            <span class="wave-bar" style="height: 32px;"></span>
            <span class="wave-bar" style="height: 16px;"></span>
          </div>
        </div>
        <div class="line-en{compact_cls}">“{highlighted_en}”</div>
        {callout_html}
        <div class="divider"></div>
        <div class="line-vi">{escape_html(turn.text_vi)}</div>
      </div>
    </div>
    """
    return _wrap_conversation_page(body, storyboard)


def render_conversation_recap_html(storyboard: ConversationStoryboard) -> str:
    rows: list[str] = []
    for ref in storyboard.vocab_items:
        rows.append(
            f"""
            <div class="recap-row">
              <div class="recap-row-top">
                <span class="recap-w">{escape_html(ref.word)}</span>
                <span class="recap-pos">({escape_html(ref.part_of_speech)})</span>
                <span class="recap-ipa">{escape_html(ref.ipa)}</span>
              </div>
              <div class="recap-vi">→ {escape_html(ref.meaning_vi)}</div>
            </div>
            """
        )

    n_words = len(storyboard.vocab_items)
    body = f"""
    <div class="turn-tag">TỔNG KẾT • {n_words} TỪ</div>
    <div class="card-anchor">
      <div class="dialogue-card">
        <div class="recap-kicker">📝 Ôn nhanh {n_words} từ vựng vừa nghe</div>
        <div class="recap-list">{"".join(rows)}</div>
        <div class="cta-line">★ Lưu video để luyện nghe &amp; ôn từ mỗi ngày!</div>
      </div>
    </div>
    """
    return _wrap_conversation_page(body, storyboard)
