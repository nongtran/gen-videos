from __future__ import annotations

from pathlib import Path

import pytest

from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import PROJECT_ROOT, load_config
from english_video_py.pipeline.runner import PipelineSession
from english_video_py.producer.planner import load_briefs_from_path
from english_video_py.producer.runner import (
    GenerateProducedOptions,
    run_produced_compose_only_job,
    run_produced_generate_job,
)

EXAMPLES_DIR = PROJECT_ROOT / ".agents" / "skills" / "video-producer" / "examples"


@pytest.mark.parametrize("encoder", ["libx264", "videotoolbox"])
def test_producer_batch_monologue_and_dialogue_e2e(tmp_path: Path, encoder: str):
    cfg = load_config(output_dir_override=str(tmp_path))
    phil_brief = load_briefs_from_path(EXAMPLES_DIR / "philosophy.json")[0]
    funny_brief = load_briefs_from_path(EXAMPLES_DIR / "funny.json")[0]

    with PipelineSession(cfg) as session:
        # 1. Monologue philosophy (with spoken Hero Quote outro)
        phil_state, phil_tel = run_produced_generate_job(
            session,
            phil_brief,
            GenerateProducedOptions(
                video_provider="mock",
                mock_flow=True,
                mock_tts=True,
                use_gemini_prompts=False,
                encoder=encoder,  # type: ignore[arg-type]
            ),
        )
        assert phil_state.status == "composed"
        assert phil_state.format == "produced"
        assert phil_state.genre == "philosophy"
        assert phil_state.narrative_mode == "monologue"
        assert phil_state.final_video_path is not None
        phil_mp4 = Path(phil_state.final_video_path)
        assert phil_mp4.exists()
        assert "produced" in str(phil_mp4)
        assert phil_tel.compose_sec > 0

        phil_probe = probe_media(phil_mp4)
        assert phil_probe.width == 1080
        assert phil_probe.height == 1920
        assert phil_probe.has_audio is True
        assert phil_probe.video_codec == "h264"
        assert phil_probe.audio_codec == "aac"
        assert phil_probe.duration_sec >= 14.0

        # 2. Dialogue funny (silent visual outro hold + pauseBeforeSec punchline) in SAME session
        funny_state, funny_tel = run_produced_generate_job(
            session,
            funny_brief,
            GenerateProducedOptions(
                video_provider="mock",
                mock_flow=True,
                mock_tts=True,
                use_gemini_prompts=False,
                encoder=encoder,  # type: ignore[arg-type]
            ),
        )
        assert funny_state.status == "composed"
        assert funny_state.genre == "funny"
        assert funny_state.narrative_mode == "dialogue"
        assert funny_state.final_video_path is not None
        funny_mp4 = Path(funny_state.final_video_path)
        assert funny_mp4.exists()
        assert funny_tel.compose_sec > 0

        funny_probe = probe_media(funny_mp4)
        assert funny_probe.width == 1080
        assert funny_probe.height == 1920
        assert funny_probe.has_audio is True
        assert funny_probe.duration_sec >= 14.0

        # 3. Verify compose-only reuses clips cleanly
        recomposed, _ = run_produced_compose_only_job(
            session,
            phil_state.produced_id,
            mock_tts=True,
            force_tts=False,
            encoder=encoder,  # type: ignore[arg-type]
        )
        assert recomposed.status == "composed"
        assert recomposed.final_video_path == phil_state.final_video_path
