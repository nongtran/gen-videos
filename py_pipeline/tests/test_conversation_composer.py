from __future__ import annotations

from pathlib import Path

import pytest

from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import load_config
from english_video_py.conversation_grouper import build_conversation_groups
from english_video_py.models import EnrichedVocabItem
from english_video_py.pipeline.conversation_runner import (
    GenerateConversationOptions,
    run_conversation_compose_only_job,
    run_conversation_generate_job,
)
from english_video_py.pipeline.runner import PipelineSession


def _sample_items() -> list[EnrichedVocabItem]:
    words = [
        ("boundary", "/ˈbaʊndri/", "Giới hạn, ranh giới"),
        ("empathy", "/ˈempəθi/", "Sự đồng cảm"),
        ("milestone", "/ˈmaɪlstoʊn/", "Cột mốc quan trọng"),
    ]
    return [
        EnrichedVocabItem(
            id=f"v-conv-test-{i}-{w}",
            word=w,
            ipa=ipa,
            partOfSpeech="noun",
            meaningVi=vi,
            definitionEn=f"Meaning of {w}",
            example=f"We really need {w} to build a healthy team culture.",
            exampleVi=f"Chúng ta thực sự cần {vi} để xây dựng văn hóa nhóm lành mạnh.",
            usageTip=f"Use {w} naturally.",
            level="B2",
            topic="Work-Life Balance",
            source="Work-Life Balance",
            journeyId="journey-work-life",
            journeyTitle="Work-Life Harmony",
            storySetting="Cozy afternoon coffee shop",
            theme="amber",
            emoji="⚖️",
            sourceJsonFile="work-life.json",
        )
        for i, (w, ipa, vi) in enumerate(words, start=1)
    ]


@pytest.mark.parametrize("encoder", ["libx264", "videotoolbox"])
def test_conversation_generate_and_compose_e2e(tmp_path: Path, encoder: str):
    config = load_config(output_dir_override=str(tmp_path))
    pack = build_conversation_groups(_sample_items(), group_size=3)[0]

    with PipelineSession(config) as session:
        state, telemetry = run_conversation_generate_job(
            session,
            pack,
            GenerateConversationOptions(
                video_provider="mock",
                mock_flow=True,
                mock_tts=True,
                use_gemini_prompts=False,
                encoder=encoder,  # type: ignore[arg-type]
            ),
        )

        assert state.status == "composed"
        assert state.format == "daily-conversation"
        assert state.final_video_path is not None
        final_path = Path(state.final_video_path)
        assert final_path.exists()
        assert "conversations" in str(final_path)
        assert telemetry.compose_sec > 0

        probed = probe_media(final_path)
        assert probed.width == 1080
        assert probed.height == 1920
        assert probed.has_audio is True
        assert probed.video_codec == "h264"
        assert probed.audio_codec == "aac"
        assert probed.duration_sec >= 15.0

        # Verify compose-only reuses clips and succeeds cleanly
        recomposed, _ = run_conversation_compose_only_job(
            session,
            pack.conversation_id,
            mock_tts=True,
            force_tts=False,
            encoder=encoder,  # type: ignore[arg-type]
        )
        assert recomposed.status == "composed"
        assert recomposed.final_video_path == state.final_video_path
