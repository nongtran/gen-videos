from __future__ import annotations

import json
from pathlib import Path

from english_video_py.config import PROJECT_ROOT, load_config
from english_video_py.models import ProducerBrief
from english_video_py.producer.blueprints import (
    BUILTIN_GENRE_BLUEPRINTS,
    get_genre_blueprint,
    infer_genre_from_context,
    load_genre_registry,
    resolve_ambient_audio_for_genre,
    resolve_narrative_mode,
)
from english_video_py.producer.planner import (
    create_produced_storyboard,
    format_produced_script_txt,
    load_briefs_from_path,
    resolve_produced_timeline,
)
from english_video_py.producer.state_store import (
    create_initial_produced_state,
    get_produced_job_dir,
    save_produced_job_state,
)
from english_video_py.producer.validator import (
    find_similar_produced_jobs,
    validate_produced_storyboard,
)

EXAMPLES_DIR = PROJECT_ROOT / ".agents" / "skills" / "video-producer" / "examples"


def test_builtin_genres_and_custom_json_extension(tmp_path: Path):
    custom_cfg = tmp_path / "producer-genres.json"
    custom_cfg.write_text(
        json.dumps(
            {
                "genres": {
                    "funny": {"defaultTtsSpeed": 1.04},
                    "travel": {
                        "labelEn": "Travel English",
                        "labelVi": "Tiếng Anh du lịch",
                        "emoji": "✈️",
                        "defaultMode": "dialogue",
                        "overlayStyle": "learning-card",
                        "theme": "sky",
                        "keywords": ["airport", "flight", "du lịch"],
                    },
                }
            }
        ),
        encoding="utf-8",
    )

    reg = load_genre_registry(custom_cfg)
    assert set(BUILTIN_GENRE_BLUEPRINTS.keys()).issubset(reg.keys())
    for slug in BUILTIN_GENRE_BLUEPRINTS:
        directive = BUILTIN_GENRE_BLUEPRINTS[slug].still_photo_directive.lower()
        assert "2d" in directive
        assert "no facial piercings" in directive
    assert "travel" in reg
    assert reg["travel"].label_en == "Travel English"
    assert reg["travel"].overlay_style == "learning-card"
    # Partial override preserves built-in fields
    assert reg["funny"].default_tts_speed == 1.04
    assert reg["funny"].overlay_style == "punchy-comedy"

    assert infer_genre_from_context("Hỏi đường ở airport khi du lịch", reg) == "travel"
    assert infer_genre_from_context("Sếp giao thêm deadline gấp trong buổi họp", reg) == "worklife"
    assert infer_genre_from_context("Triết lý về sự kiên nhẫn trong cuộc sống", reg) == "philosophy"
    assert infer_genre_from_context("Video hài hước về sáng thứ 2", reg) == "funny"


def test_resolve_narrative_mode():
    funny_bp = get_genre_blueprint("funny")
    phil_bp = get_genre_blueprint("philosophy")

    assert resolve_narrative_mode(funny_bp, "monologue", "any") == "monologue"
    assert resolve_narrative_mode(phil_bp, "auto", "triết lý sống về kiên nhẫn") == "monologue"
    assert resolve_narrative_mode(funny_bp, "auto", "hội thoại 2 người với sếp") == "dialogue"
    assert resolve_narrative_mode(funny_bp, "auto", "POV độc thoại sáng thứ 2") == "monologue"


def test_resolve_ambient_audio_priority(tmp_path: Path):
    ambient_dir = tmp_path / "ambient"
    ambient_dir.mkdir()
    genre_file = ambient_dir / "philosophy.mp3"
    genre_file.write_bytes(b"fake-mp3")
    env_override = tmp_path / "override.mp3"
    env_override.write_bytes(b"fake-override")
    fallback_file = tmp_path / "global.mp3"
    fallback_file.write_bytes(b"fake-global")

    cfg = load_config(output_dir_override=str(tmp_path))
    cfg.ambient_assets_dir = ambient_dir
    cfg.ambient_audio_path = str(fallback_file)
    cfg.prod_ambient_by_genre = {}

    # 1. Auto-discovers assets/ambient/philosophy.mp3
    assert resolve_ambient_audio_for_genre("philosophy", cfg) == str(genre_file)
    # 2. Falls back to global AMBIENT_AUDIO_PATH when genre file missing
    assert resolve_ambient_audio_for_genre("funny", cfg) == str(fallback_file)
    # 3. .env PROD_AMBIENT_PHILOSOPHY takes highest precedence
    cfg.prod_ambient_by_genre = {"philosophy": str(env_override)}
    assert resolve_ambient_audio_for_genre("philosophy", cfg) == str(env_override)


def test_load_all_four_example_briefs_and_plan(tmp_path: Path):
    briefs = load_briefs_from_path(EXAMPLES_DIR)
    assert len(briefs) == 4
    genres = {b.genre for b in briefs}
    assert genres == {"daily-life", "worklife", "funny", "philosophy"}

    cfg = load_config(output_dir_override=str(tmp_path))
    for brief in briefs:
        sb, bp = create_produced_storyboard(brief, cfg, use_gemini=False)
        assert sb.prompt_source == "agent-brief"
        assert sb.produced_id.startswith(f"prod-{bp.slug}-")
        assert sb.total_duration_sec > 15.0
        report = validate_produced_storyboard(sb, bp, output_dir=tmp_path)
        assert report.ok, f"Unexpected QC errors for {brief.genre}: {report.errors}"
        script_txt = format_produced_script_txt(sb)
        assert sb.title_en in script_txt
        assert sb.produced_id in script_txt


def test_template_fallback_all_genres_and_pause_timeline(tmp_path: Path):
    cfg = load_config(output_dir_override=str(tmp_path))
    for genre, mode in (
        ("daily-life", "dialogue"),
        ("worklife", "monologue"),
        ("funny", "dialogue"),
        ("philosophy", "monologue"),
    ):
        brief = ProducerBrief(
            genre=genre,
            mode=mode,  # type: ignore[arg-type]
            level="B2",
            context=f"Test context for {genre} in {mode} mode",
        )
        sb, bp = create_produced_storyboard(brief, cfg, use_gemini=False)
        assert sb.prompt_source == "template"
        assert sb.narrative_mode == mode
        assert sb.level == "B2"
        report = validate_produced_storyboard(sb, bp)
        assert report.ok

        # Check monotonic beat timings & pause_before_sec preservation
        resolved = resolve_produced_timeline(
            sb, beat_durations=[2.5] * len(sb.beats), outro_duration=2.8
        )
        for i in range(1, len(resolved.beats)):
            prev = resolved.beats[i - 1]
            cur = resolved.beats[i]
            expected_gap = resolved.beat_gap_sec + cur.pause_before_sec
            assert round(cur.start_sec - prev.end_sec, 2) == round(expected_gap, 2)


def test_duplicate_detection_flags_similar_existing_job(tmp_path: Path):
    pid = "prod-philosophy-quiet-growth-111111"
    job_dir = get_produced_job_dir(tmp_path, pid)
    st = create_initial_produced_state(
        produced_id=pid,
        genre="philosophy",
        narrative_mode="monologue",
        title="Why Quiet Growth Beats Loud Validation",
        level="B2",
        context="Personal growth happens quietly when nobody is watching",
    )
    save_produced_job_state(job_dir, st)

    dups = find_similar_produced_jobs(
        title_en="Why Quiet Growth Beats Loud Validation",
        context="Personal growth happens quietly when nobody is watching",
        output_dir=tmp_path,
        exclude_id="prod-philosophy-new-222222",
    )
    assert len(dups) == 1
    assert dups[0].produced_id == pid
    assert dups[0].similarity >= 0.9


def test_gemini_image_auto_falls_back_to_local_on_503_capacity_error(tmp_path: Path, monkeypatch):
    from english_video_py.media.image_generator import (
        GeminiApiImageGenerator,
        GeneratedImageResult,
        _is_cloud_capacity_or_quota_error,
    )

    assert _is_cloud_capacity_or_quota_error(RuntimeError("HTTP 503 UNAVAILABLE: No capacity available"))
    assert _is_cloud_capacity_or_quota_error(RuntimeError("429 RESOURCE_EXHAUSTED quota"))
    assert not _is_cloud_capacity_or_quota_error(ValueError("bad prompt"))

    class _DummyLocalFallback:
        def __init__(self) -> None:
            self.calls = 0

        def generate_image(self, *, prompt: str, output_path: Path, seed: int, reference_image_path=None):
            self.calls += 1
            output_path.write_bytes(b"png-bytes" * 600)
            return GeneratedImageResult(
                image_path=output_path,
                width=720,
                height=1280,
                seed=seed,
                model="mflux-kontext:q4",
            )

    cfg = load_config(output_dir_override=str(tmp_path))
    cfg.gemini_api_key = ""  # triggers immediate local fallback
    fallback = _DummyLocalFallback()
    gen = GeminiApiImageGenerator(cfg, local_fallback=fallback)  # type: ignore[arg-type]

    out = tmp_path / "scene-2.png"
    res = gen.generate_image(prompt="test scene", output_path=out, seed=123)
    assert fallback.calls == 1
    assert res.model == "mflux-kontext:q4"
    assert out.exists()
