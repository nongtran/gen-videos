from __future__ import annotations

import re

from english_video_py.models import KeyPhrase, ProducedBeat, ProducedStoryboard, SpeakerProfile
from english_video_py.renderer.conversation_overlays import highlight_words_in_sentence
from english_video_py.renderer.overlay_templates import escape_html
from english_video_py.renderer.stickman_overlay_css import build_stickman_overlay_css


def _speaker_for_beat(storyboard: ProducedStoryboard, beat: ProducedBeat) -> SpeakerProfile:
    for sp in storyboard.speakers:
        if sp.id == beat.speaker_id:
            return sp
    return storyboard.speakers[0]


def _find_matching_key_phrase(
    storyboard: ProducedStoryboard, beat: ProducedBeat
) -> KeyPhrase | None:
    if not storyboard.key_phrases:
        return None
    if beat.highlight_phrase:
        target = beat.highlight_phrase.strip().lower()
        for kp in storyboard.key_phrases:
            if kp.phrase.strip().lower() == target or target in kp.phrase.strip().lower():
                return kp
    lower_en = beat.text_en.lower()
    for kp in storyboard.key_phrases:
        if kp.phrase.strip().lower() in lower_en:
            return kp
    return None


def _highlight_phrase_in_sentence(sentence: str, phrases: list[str]) -> str:
    clean_phrases = [p.strip() for p in phrases if p and p.strip()]
    if not clean_phrases:
        return escape_html(sentence)
    # Use longest-first case-insensitive phrase highlighting (handles multi-word idioms & inflections)
    safe = escape_html(sentence)
    pattern = "|".join(re.escape(escape_html(p)) for p in sorted(set(clean_phrases), key=len, reverse=True))
    regex = re.compile(rf"(?<!\w)({pattern})(?!\w)", re.IGNORECASE)
    highlighted = regex.sub(r'<span class="hl">\1</span>', safe)
    if '<span class="hl">' in highlighted:
        return highlighted
    return highlight_words_in_sentence(sentence, clean_phrases)


def _wrap_page(body_html: str, css: str, storyboard: ProducedStoryboard | None = None) -> str:
    surface_css = (
        build_stickman_overlay_css(
            storyboard.visual_style, accent_color=storyboard.palette.accent
        )
        if storyboard is not None
        else ""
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
    {css}
    {surface_css}
  </style>
</head>
<body>
  {body_html}
</body>
</html>"""


# ==============================================================================
# STYLE 1: LEARNING-CARD (daily-life & worklife)
# ==============================================================================


def _learning_card_css(storyboard: ProducedStoryboard) -> str:
    p = storyboard.palette
    sp_a = storyboard.speakers[0]
    sp_b = storyboard.speakers[1] if len(storyboard.speakers) > 1 else sp_a
    return f"""
    .scrim-top {{
      position: absolute; top: 0; left: 0; right: 0; height: 350px;
      background: linear-gradient(180deg, rgba(6, 10, 20, 0.72) 0%, rgba(6, 10, 20, 0.22) 60%, rgba(6, 10, 20, 0) 100%);
    }}
    .scrim-bottom {{
      position: absolute; bottom: 0; left: 0; right: 0; height: 900px;
      background: linear-gradient(0deg, rgba(6, 10, 20, 0.80) 0%, rgba(6, 10, 20, 0.34) 58%, rgba(6, 10, 20, 0) 100%);
    }}
    .header-stack {{
      position: absolute; top: 142px; left: 48px; right: 120px;
      display: flex; flex-direction: column; gap: 14px;
    }}
    .header-row {{ display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }}
    .level-pill {{
      padding: 9px 20px; border-radius: 999px;
      background: {p.badge_bg}; color: {p.badge_text};
      font-size: 26px; font-weight: 800; letter-spacing: 0.04em;
      box-shadow: 0 8px 24px rgba(0,0,0,0.35);
    }}
    .genre-pill {{
      display: inline-flex; align-items: center; gap: 10px;
      padding: 9px 22px; border-radius: 999px;
      background: rgba(12, 18, 32, 0.76); border: 1.5px solid rgba(255,255,255,0.22);
      font-size: 26px; font-weight: 700; color: #F8FAFC;
      box-shadow: 0 8px 24px rgba(0,0,0,0.32);
    }}
    .hook-title {{
      display: inline-block; align-self: flex-start;
      padding: 12px 24px; border-radius: 18px;
      background: rgba(10, 15, 28, 0.72); border-left: 5px solid {p.accent};
      font-size: 33px; font-weight: 800; line-height: 1.24; color: #FFFFFF;
      text-shadow: 0 2px 10px rgba(0,0,0,0.45); max-width: 880px;
    }}
    .step-tag {{
      position: absolute; top: 148px; right: 120px;
      font-size: 22px; font-weight: 700; color: rgba(255,255,255,0.92);
      background: rgba(12, 18, 32, 0.72); padding: 8px 18px; border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.18);
    }}
    .card-anchor {{
      position: absolute; left: 48px; right: 130px; bottom: 390px;
      display: flex; flex-direction: column; gap: 15px;
    }}
    .phrase-strip {{ display: flex; flex-wrap: wrap; gap: 10px; }}
    .phrase-chip {{
      padding: 7px 16px; border-radius: 999px; font-size: 22px; font-weight: 700;
      background: rgba(12, 18, 32, 0.68); border: 1.5px solid rgba(255,255,255,0.2);
      color: rgba(226, 232, 240, 0.78);
    }}
    .phrase-chip.active {{
      background: {p.badge_bg}; border-color: #FFFFFF; color: {p.badge_text};
      box-shadow: 0 6px 18px rgba(0,0,0,0.4);
    }}
    .dialogue-card {{
      position: relative; padding: 34px 36px 34px 44px; border-radius: 32px;
      background: rgba(11, 16, 30, 0.88); border: 2px solid rgba(255,255,255,0.18);
      box-shadow: 0 24px 60px rgba(0,0,0,0.58); overflow: hidden;
    }}
    .dialogue-card::before {{
      content: ""; position: absolute; top: 0; left: 0; bottom: 0; width: 11px;
      background: {p.accent};
    }}
    .dialogue-card.sp-a::before {{ background: {sp_a.accent_color}; }}
    .dialogue-card.sp-b::before {{ background: {sp_b.accent_color}; }}
    .speaker-header {{
      display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px;
    }}
    .speaker-badge {{ display: inline-flex; align-items: center; gap: 14px; }}
    .avatar-dot {{
      width: 46px; height: 46px; border-radius: 999px;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 23px; font-weight: 900; color: #0B101E;
    }}
    .sp-a .avatar-dot {{ background: {sp_a.accent_color}; }}
    .sp-b .avatar-dot {{ background: {sp_b.accent_color}; }}
    .speaker-name {{ font-size: 29px; font-weight: 800; }}
    .sp-a .speaker-name {{ color: {sp_a.accent_color}; }}
    .sp-b .speaker-name {{ color: {sp_b.accent_color}; }}
    .line-en {{
      font-size: 42px; font-weight: 800; line-height: 1.28; color: #FFFFFF; margin-bottom: 16px;
    }}
    .line-en.compact {{ font-size: 36px; }}
    .line-en .hl {{
      color: #FEF08A; background: rgba(250, 204, 21, 0.22);
      border: 1.5px solid rgba(250, 204, 21, 0.65); padding: 1px 12px; border-radius: 12px;
      display: inline-block;
    }}
    .phrase-callout {{
      display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px 14px;
      padding: 13px 18px; border-radius: 16px;
      background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.16);
      margin-bottom: 16px;
    }}
    .pc-phrase {{ font-size: 28px; font-weight: 800; color: #FEF08A; }}
    .pc-ipa {{ font-size: 23px; color: #CBD5E1; }}
    .pc-vi {{ font-size: 26px; font-weight: 600; color: #F8FAFC; }}
    .divider {{ height: 2px; background: rgba(255,255,255,0.14); margin: 14px 0; }}
    .line-vi {{ font-size: 32px; font-weight: 500; line-height: 1.38; color: #E2E8F0; }}
    .outro-kicker {{
      font-size: 26px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em;
      color: {p.accent}; margin-bottom: 18px;
    }}
    .outro-list {{ display: flex; flex-direction: column; gap: 14px; }}
    .outro-row {{
      padding: 15px 20px; border-radius: 18px;
      background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.14);
    }}
    .outro-phrase {{ font-size: 34px; font-weight: 900; color: #FFFFFF; }}
    .outro-vi {{ font-size: 28px; font-weight: 700; color: #FEF08A; margin-top: 4px; }}
    .cta-line {{ margin-top: 20px; font-size: 26px; font-weight: 700; color: {p.accent}; }}
    """


# ==============================================================================
# STYLE 2: PUNCHY-COMEDY (funny)
# ==============================================================================


def _punchy_comedy_css(storyboard: ProducedStoryboard) -> str:
    p = storyboard.palette
    sp_a = storyboard.speakers[0]
    sp_b = storyboard.speakers[1] if len(storyboard.speakers) > 1 else sp_a
    return f"""
    .scrim-top {{
      position: absolute; top: 0; left: 0; right: 0; height: 340px;
      background: linear-gradient(180deg, rgba(15, 6, 18, 0.72) 0%, rgba(15, 6, 18, 0) 100%);
    }}
    .scrim-bottom {{
      position: absolute; bottom: 0; left: 0; right: 0; height: 880px;
      background: linear-gradient(0deg, rgba(12, 6, 18, 0.84) 0%, rgba(12, 6, 18, 0.30) 56%, rgba(12, 6, 18, 0) 100%);
    }}
    .header-stack {{
      position: absolute; top: 140px; left: 48px; right: 120px;
      display: flex; flex-direction: column; gap: 14px;
    }}
    .comedy-pill {{
      display: inline-flex; align-items: center; gap: 10px; align-self: flex-start;
      padding: 10px 24px; border-radius: 999px;
      background: linear-gradient(135deg, #F43F5E 0%, #FB923C 100%);
      color: #FFFFFF; font-size: 27px; font-weight: 900; letter-spacing: 0.05em;
      text-transform: uppercase; box-shadow: 0 10px 28px rgba(244, 63, 94, 0.45);
    }}
    .hook-title {{
      display: inline-block; align-self: flex-start;
      padding: 12px 24px; border-radius: 18px;
      background: rgba(15, 10, 24, 0.78); border: 2px solid rgba(251, 146, 60, 0.55);
      font-size: 35px; font-weight: 900; line-height: 1.2; color: #FFFFFF;
      text-shadow: 0 3px 12px rgba(0,0,0,0.55); max-width: 880px;
    }}
    .card-anchor {{
      position: absolute; left: 48px; right: 130px; bottom: 390px;
      display: flex; flex-direction: column; gap: 14px;
    }}
    .twist-badge {{
      display: inline-flex; align-items: center; gap: 8px; align-self: flex-start;
      padding: 10px 22px; border-radius: 14px;
      background: #FACC15; color: #0F172A;
      font-size: 27px; font-weight: 950; letter-spacing: 0.06em; text-transform: uppercase;
      box-shadow: 0 10px 26px rgba(250, 204, 21, 0.42);
      transform: rotate(-1.5deg);
    }}
    .comedy-card {{
      position: relative; padding: 34px 36px; border-radius: 30px;
      background: rgba(16, 12, 28, 0.90);
      border: 3px solid rgba(255, 255, 255, 0.22);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.62);
    }}
    .comedy-card.sp-a {{ border-color: {sp_a.accent_color}; }}
    .comedy-card.sp-b {{ border-color: {sp_b.accent_color}; }}
    .speaker-tag {{
      display: inline-block; padding: 6px 16px; border-radius: 999px;
      font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.04em;
      margin-bottom: 16px; color: #0F172A; background: {p.accent};
    }}
    .sp-a .speaker-tag {{ background: {sp_a.accent_color}; }}
    .sp-b .speaker-tag {{ background: {sp_b.accent_color}; }}
    .line-en {{
      font-size: 46px; font-weight: 900; line-height: 1.22; color: #FFFFFF;
      text-shadow: 0 3px 14px rgba(0,0,0,0.45); margin-bottom: 16px;
    }}
    .line-en.compact {{ font-size: 39px; }}
    .line-en .hl {{ color: #FACC15; }}
    .line-vi {{
      font-size: 33px; font-weight: 700; line-height: 1.34; color: #FDE68A;
    }}
    .outro-kicker {{
      font-size: 30px; font-weight: 900; color: #FACC15; text-transform: uppercase;
      letter-spacing: 0.06em; margin-bottom: 14px;
    }}
    .outro-en {{ font-size: 42px; font-weight: 900; line-height: 1.25; color: #FFFFFF; margin-bottom: 14px; }}
    .outro-vi {{ font-size: 32px; font-weight: 700; line-height: 1.35; color: #FDE68A; margin-bottom: 18px; }}
    .cta-pill {{
      display: inline-block; padding: 14px 24px; border-radius: 18px;
      background: linear-gradient(135deg, #F43F5E 0%, #FB923C 100%);
      font-size: 28px; font-weight: 800; color: #FFFFFF;
    }}
    """


# ==============================================================================
# STYLE 3: CINEMATIC-PHILOSOPHY (philosophy)
# ==============================================================================


def _cinematic_philosophy_css(storyboard: ProducedStoryboard) -> str:
    p = storyboard.palette
    return f"""
    .scrim-top {{
      position: absolute; top: 0; left: 0; right: 0; height: 380px;
      background: linear-gradient(180deg, rgba(4, 7, 15, 0.76) 0%, rgba(4, 7, 15, 0.18) 65%, rgba(4, 7, 15, 0) 100%);
    }}
    .scrim-bottom {{
      position: absolute; bottom: 0; left: 0; right: 0; height: 980px;
      background: linear-gradient(0deg, rgba(4, 7, 15, 0.88) 0%, rgba(4, 7, 15, 0.45) 54%, rgba(4, 7, 15, 0) 100%);
    }}
    .cinema-header {{
      position: absolute; top: 152px; left: 68px; right: 120px;
      display: flex; flex-direction: column; gap: 12px;
    }}
    .cinema-kicker {{
      font-size: 22px; font-weight: 700; letter-spacing: 0.24em; text-transform: uppercase;
      color: #FDE68A; opacity: 0.92;
    }}
    .cinema-title {{
      font-family: Georgia, "New York", "Times New Roman", serif;
      font-size: 36px; font-weight: 700; font-style: italic; line-height: 1.26;
      color: rgba(255, 255, 255, 0.95); text-shadow: 0 3px 16px rgba(0, 0, 0, 0.65);
      max-width: 820px;
    }}
    .cinema-rule {{
      width: 72px; height: 2px; background: rgba(253, 230, 138, 0.65); margin-top: 4px;
    }}
    .cinema-anchor {{
      position: absolute; left: 68px; right: 132px; bottom: 410px;
      display: flex; flex-direction: column; gap: 20px;
    }}
    .cinema-box {{
      padding: 34px 36px; border-radius: 26px;
      background: rgba(6, 10, 20, 0.64);
      border: 1px solid rgba(253, 230, 138, 0.22);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }}
    .cinema-speaker {{
      font-size: 22px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
      color: #FDE68A; margin-bottom: 14px;
    }}
    .line-en {{
      font-family: Georgia, "New York", "Times New Roman", serif;
      font-size: 44px; font-weight: 700; line-height: 1.34; color: #FFFFFF;
      text-shadow: 0 3px 18px rgba(0, 0, 0, 0.7);
    }}
    .line-en.compact {{ font-size: 38px; }}
    .line-en .hl {{ color: #FDE68A; }}
    .thin-sep {{
      width: 96px; height: 2px;
      background: linear-gradient(90deg, rgba(253, 230, 138, 0.78), rgba(253, 230, 138, 0));
      margin: 20px 0 18px 0;
    }}
    .line-vi {{
      font-size: 31px; font-weight: 400; line-height: 1.44; color: rgba(226, 232, 240, 0.92);
    }}
    .progress-dots {{
      display: flex; align-items: center; gap: 10px; margin-top: 22px;
    }}
    .p-dot {{
      width: 10px; height: 10px; border-radius: 999px; background: rgba(255,255,255,0.24);
    }}
    .p-dot.active {{
      width: 30px; background: #FDE68A;
    }}
    .hero-quote-card {{
      padding: 44px 40px; border-radius: 28px;
      background: rgba(6, 10, 22, 0.80);
      border: 1.5px solid rgba(253, 230, 138, 0.36);
      box-shadow: 0 28px 72px rgba(0, 0, 0, 0.65);
    }}
    .quote-mark {{
      font-family: Georgia, serif; font-size: 88px; line-height: 0.7;
      color: rgba(253, 230, 138, 0.65); margin-bottom: 12px;
    }}
    .hero-kicker {{
      font-size: 22px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase;
      color: {p.accent}; margin-bottom: 16px;
    }}
    .hero-en {{
      font-family: Georgia, "New York", "Times New Roman", serif;
      font-size: 46px; font-weight: 700; line-height: 1.3; color: #FFFFFF; margin-bottom: 20px;
    }}
    .hero-vi {{
      font-size: 32px; font-weight: 500; line-height: 1.42; color: #FDE68A; margin-bottom: 22px;
    }}
    .hero-cta {{
      font-size: 24px; font-weight: 500; letter-spacing: 0.04em; color: rgba(203, 213, 225, 0.85);
    }}
    """


# ==============================================================================
# PUBLIC RENDER DISPATCHERS
# ==============================================================================


def render_produced_header_html(storyboard: ProducedStoryboard) -> str:
    if storyboard.overlay_style == "cinematic-philosophy":
        body = f"""
        <div class="scrim-top"></div>
        <div class="scrim-bottom"></div>
        <div class="cinema-header">
          <div class="cinema-kicker">{escape_html(storyboard.emoji)} {escape_html(storyboard.genre_label_en)}</div>
          <div class="cinema-title">{escape_html(storyboard.title_en)}</div>
          <div class="cinema-rule"></div>
        </div>
        """
        return _wrap_page(body, _cinematic_philosophy_css(storyboard), storyboard)

    if storyboard.overlay_style == "punchy-comedy":
        tag = storyboard.hook_tag or storyboard.genre_label_en
        body = f"""
        <div class="scrim-top"></div>
        <div class="scrim-bottom"></div>
        <div class="header-stack">
          <div class="comedy-pill">{escape_html(storyboard.emoji)} {escape_html(tag)}</div>
          <div class="hook-title">{escape_html(storyboard.title_en)}</div>
        </div>
        """
        return _wrap_page(body, _punchy_comedy_css(storyboard), storyboard)

    # Default: learning-card (daily-life & worklife)
    body = f"""
    <div class="scrim-top"></div>
    <div class="scrim-bottom"></div>
    <div class="header-stack">
      <div class="header-row">
        <div class="level-pill">{escape_html(storyboard.level)}</div>
        <div class="genre-pill">{escape_html(storyboard.emoji)} {escape_html(storyboard.genre_label_en)}</div>
      </div>
      <div class="hook-title">{escape_html(storyboard.title_en)}</div>
    </div>
    """
    return _wrap_page(body, _learning_card_css(storyboard), storyboard)


def render_produced_beat_html(storyboard: ProducedStoryboard, beat: ProducedBeat) -> str:
    speaker = _speaker_for_beat(storyboard, beat)
    is_dialogue = storyboard.narrative_mode == "dialogue"
    phrases_to_hl = [kp.phrase for kp in storyboard.key_phrases]
    if beat.highlight_phrase:
        phrases_to_hl.append(beat.highlight_phrase)
    highlighted_en = _highlight_phrase_in_sentence(beat.text_en, phrases_to_hl)
    compact_cls = " compact" if len(beat.text_en) > 74 else ""

    if storyboard.overlay_style == "cinematic-philosophy":
        dots = []
        for i in range(1, len(storyboard.beats) + 1):
            cls = "p-dot active" if i == beat.beat_index else "p-dot"
            dots.append(f'<span class="{cls}"></span>')
        sp_html = (
            f'<div class="cinema-speaker">{escape_html(speaker.name)}</div>'
            if is_dialogue
            else ""
        )
        body = f"""
        <div class="cinema-anchor">
          <div class="cinema-box">
            {sp_html}
            <div class="line-en{compact_cls}">{highlighted_en}</div>
            <div class="thin-sep"></div>
            <div class="line-vi">{escape_html(beat.text_vi)}</div>
            <div class="progress-dots">{"".join(dots)}</div>
          </div>
        </div>
        """
        return _wrap_page(body, _cinematic_philosophy_css(storyboard), storyboard)

    if storyboard.overlay_style == "punchy-comedy":
        sp_cls = "sp-b" if beat.speaker_id == "B" else "sp-a"
        badge_html = (
            f'<div class="twist-badge">⚡ {escape_html(beat.badge_text)}</div>'
            if beat.badge_text
            else ""
        )
        sp_label = speaker.name if is_dialogue else (storyboard.hook_tag or "POV")
        body = f"""
        <div class="card-anchor">
          {badge_html}
          <div class="comedy-card {sp_cls}">
            <div class="speaker-tag">{escape_html(sp_label)}</div>
            <div class="line-en{compact_cls}">“{highlighted_en}”</div>
            <div class="line-vi">{escape_html(beat.text_vi)}</div>
          </div>
        </div>
        """
        return _wrap_page(body, _punchy_comedy_css(storyboard), storyboard)

    # Default: learning-card
    sp_cls = "sp-b" if beat.speaker_id == "B" else "sp-a"
    matched_kp = _find_matching_key_phrase(storyboard, beat)
    strip_html = ""
    if storyboard.key_phrases:
        chips = []
        for kp in storyboard.key_phrases:
            is_active = matched_kp is not None and kp.phrase.lower() == matched_kp.phrase.lower()
            cls = "phrase-chip active" if is_active else "phrase-chip"
            prefix = "★ " if is_active else ""
            chips.append(f'<span class="{cls}">{prefix}{escape_html(kp.phrase)}</span>')
        strip_html = f'<div class="phrase-strip">{"".join(chips)}</div>'

    callout_html = ""
    if matched_kp is not None:
        ipa_html = f'<span class="pc-ipa">{escape_html(matched_kp.ipa)}</span>' if matched_kp.ipa else ""
        callout_html = f"""
        <div class="phrase-callout">
          <span class="pc-phrase">★ {escape_html(matched_kp.phrase)}</span>
          {ipa_html}
          <span class="pc-vi">— {escape_html(matched_kp.meaning_vi)}</span>
        </div>
        """

    avatar_letter = escape_html(speaker.name[:1].upper())
    speaker_block = (
        f"""
        <div class="speaker-header">
          <div class="speaker-badge">
            <div class="avatar-dot">{avatar_letter}</div>
            <div class="speaker-name">{escape_html(speaker.name)}</div>
          </div>
        </div>
        """
        if is_dialogue
        else f"""
        <div class="speaker-header">
          <div class="speaker-badge">
            <div class="speaker-name">{escape_html(storyboard.emoji)} {escape_html(storyboard.genre_label_vi)}</div>
          </div>
        </div>
        """
    )

    body = f"""
    <div class="step-tag">{beat.beat_index} / {len(storyboard.beats)}</div>
    <div class="card-anchor">
      {strip_html}
      <div class="dialogue-card {sp_cls}">
        {speaker_block}
        <div class="line-en{compact_cls}">“{highlighted_en}”</div>
        {callout_html}
        <div class="divider"></div>
        <div class="line-vi">{escape_html(beat.text_vi)}</div>
      </div>
    </div>
    """
    return _wrap_page(body, _learning_card_css(storyboard), storyboard)


def render_produced_outro_html(storyboard: ProducedStoryboard) -> str:
    if storyboard.overlay_style == "cinematic-philosophy":
        kicker = storyboard.outro_title or "LIFE REMINDER"
        quote_en = storyboard.outro_body_en or storyboard.title_en
        quote_vi = storyboard.outro_body_vi or storyboard.title_vi
        cta = storyboard.cta_text or ""
        body = f"""
        <div class="cinema-anchor">
          <div class="hero-quote-card">
            <div class="hero-kicker">{escape_html(kicker)}</div>
            <div class="quote-mark">“</div>
            <div class="hero-en">{escape_html(quote_en)}</div>
            <div class="hero-vi">{escape_html(quote_vi)}</div>
            {f'<div class="hero-cta">— {escape_html(cta)}</div>' if cta else ''}
          </div>
        </div>
        """
        return _wrap_page(body, _cinematic_philosophy_css(storyboard), storyboard)

    if storyboard.overlay_style == "punchy-comedy":
        kicker = storyboard.outro_title or "RELATABLE?"
        outro_en = storyboard.outro_body_en or "How real was that?"
        outro_vi = storyboard.outro_body_vi or ""
        cta = storyboard.cta_text or "Follow for more funny English!"
        body = f"""
        <div class="card-anchor">
          <div class="comedy-card sp-a">
            <div class="outro-kicker">😂 {escape_html(kicker)}</div>
            <div class="outro-en">{escape_html(outro_en)}</div>
            {f'<div class="outro-vi">{escape_html(outro_vi)}</div>' if outro_vi else ''}
            <div class="cta-pill">{escape_html(cta)}</div>
          </div>
        </div>
        """
        return _wrap_page(body, _punchy_comedy_css(storyboard), storyboard)

    # Default: learning-card
    kicker = storyboard.outro_title or "✨ Cụm từ thực chiến trong video"
    rows: list[str] = []
    if storyboard.key_phrases:
        for kp in storyboard.key_phrases:
            ipa_part = f" <span style='font-size:23px;color:#CBD5E1;font-weight:500'>{escape_html(kp.ipa)}</span>" if kp.ipa else ""
            rows.append(
                f"""
                <div class="outro-row">
                  <div class="outro-phrase">{escape_html(kp.phrase)}{ipa_part}</div>
                  <div class="outro-vi">→ {escape_html(kp.meaning_vi)}</div>
                </div>
                """
            )
    elif storyboard.outro_body_en:
        rows.append(
            f"""
            <div class="outro-row">
              <div class="outro-phrase">{escape_html(storyboard.outro_body_en)}</div>
              {f'<div class="outro-vi">→ {escape_html(storyboard.outro_body_vi)}</div>' if storyboard.outro_body_vi else ''}
            </div>
            """
        )

    cta = storyboard.cta_text or ""
    body = f"""
    <div class="step-tag">TỔNG KẾT</div>
    <div class="card-anchor">
      <div class="dialogue-card">
        <div class="outro-kicker">{escape_html(kicker)}</div>
        <div class="outro-list">{"".join(rows)}</div>
        {f'<div class="cta-line">★ {escape_html(cta)}</div>' if cta else ''}
      </div>
    </div>
    """
    return _wrap_page(body, _learning_card_css(storyboard), storyboard)
