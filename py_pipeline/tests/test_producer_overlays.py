from __future__ import annotations

from pathlib import Path

from english_video_py.config import PROJECT_ROOT, load_config
from english_video_py.producer.overlays import (
    render_produced_beat_html,
    render_produced_header_html,
    render_produced_outro_html,
)
from english_video_py.producer.planner import create_produced_storyboard, load_briefs_from_path

EXAMPLES_DIR = PROJECT_ROOT / ".agents" / "skills" / "video-producer" / "examples"


def test_render_overlays_for_all_three_styles(tmp_path: Path):
    cfg = load_config(output_dir_override=str(tmp_path))

    # 1. learning-card (worklife)
    work_brief = load_briefs_from_path(EXAMPLES_DIR / "worklife.json")[0]
    work_sb, _ = create_produced_storyboard(work_brief, cfg, use_gemini=False)
    assert work_sb.overlay_style == "learning-card"

    hdr = render_produced_header_html(work_sb)
    assert "Worklife English" in hdr
    assert "B2" in hdr

    beat_html = render_produced_beat_html(work_sb, work_sb.beats[1])
    assert '<span class="hl">a lot on my plate</span>' in beat_html
    assert "phrase-callout" in beat_html

    outro_html = render_produced_outro_html(work_sb)
    assert "a lot on my plate" in outro_html
    assert "circle back" in outro_html

    # 2. punchy-comedy (funny)
    funny_brief = load_briefs_from_path(EXAMPLES_DIR / "funny.json")[0]
    funny_sb, _ = create_produced_storyboard(funny_brief, cfg, use_gemini=False)
    assert funny_sb.overlay_style == "punchy-comedy"

    funny_hdr = render_produced_header_html(funny_sb)
    assert "OFFICE COMEDY" in funny_hdr

    twist_beat = next(b for b in funny_sb.beats if b.badge_text == "PLOT TWIST")
    twist_html = render_produced_beat_html(funny_sb, twist_beat)
    assert "twist-badge" in twist_html
    assert "PLOT TWIST" in twist_html

    funny_outro = render_produced_outro_html(funny_sb)
    assert "TOO REAL?" in funny_outro
    assert "cta-pill" in funny_outro

    # 3. cinematic-philosophy (philosophy)
    phil_brief = load_briefs_from_path(EXAMPLES_DIR / "philosophy.json")[0]
    phil_sb, _ = create_produced_storyboard(phil_brief, cfg, use_gemini=False)
    assert phil_sb.overlay_style == "cinematic-philosophy"

    phil_hdr = render_produced_header_html(phil_sb)
    assert "cinema-header" in phil_hdr

    phil_beat = render_produced_beat_html(phil_sb, phil_sb.beats[0])
    assert "cinema-box" in phil_beat
    assert "progress-dots" in phil_beat

    phil_outro = render_produced_outro_html(phil_sb)
    assert "hero-quote-card" in phil_outro
    assert "Quiet growth always outlasts loud validation." in phil_outro
