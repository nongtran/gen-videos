from __future__ import annotations

from pathlib import Path

from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import PROJECT_ROOT, load_config
from english_video_py.conversation_grouper import build_conversation_groups
from english_video_py.media.prompt_builder import build_still_image_prompt
from english_video_py.models import EnrichedVocabItem
from english_video_py.pipeline.conversation_runner import (
    GenerateConversationOptions,
    run_conversation_generate_job,
)
from english_video_py.pipeline.runner import GenerateJobOptions, PipelineSession
from english_video_py.planner import build_template_storyboard
from english_video_py.producer.planner import load_briefs_from_path
from english_video_py.producer.runner import (
    GenerateProducedOptions,
    run_produced_compose_only_job,
    run_produced_generate_job,
)
from english_video_py.renderer.stickman_overlay_css import build_stickman_overlay_css
from english_video_py.stickman.styles import get_overlay_surface, resolve_visual_style

EXAMPLES_DIR = PROJECT_ROOT / ".agents" / "skills" / "video-producer" / "examples"

SAMPLE_VOCAB = EnrichedVocabItem(
    id="v-stickman-boundary",
    word="boundary",
    ipa="/ˈbaʊndri/",
    partOfSpeech="noun",
    meaningVi="Ranh giới, giới hạn",
    definitionEn="A clear limit between work and personal life.",
    example="Setting clear boundaries protects your peace of mind.",
    exampleVi="Đặt ranh giới rõ ràng giúp bảo vệ sự bình yên của bạn.",
    usageTip="Thường dùng trong cụm 'set boundaries'.",
    level="B2",
    topic="Work-Life Balance",
    source="Work-Life Balance",
    journeyId="journey-work-life-balance",
    journeyTitle="Work-Life Balance",
    storySetting="Bright modern office",
    theme="amber",
    emoji="⚖️",
    sourceJsonFile="work-life-balance.json",
)


def test_style_resolver_and_overlay_surfaces():
    assert resolve_visual_style("auto", pipeline_format="vocab") == "b9-whiteboard"
    assert resolve_visual_style("auto", pipeline_format="daily-conversation") == "b2-colorful"
    assert resolve_visual_style("auto", pipeline_format="produced", genre="funny") == "b1-minimal"
    assert resolve_visual_style("auto", pipeline_format="produced", genre="philosophy") == "b10-slice-of-life"
    assert resolve_visual_style("auto", pipeline_format="produced", genre="worklife") == "b2-colorful"
    assert resolve_visual_style("b1-minimal", pipeline_format="vocab") == "b1-minimal"

    assert get_overlay_surface("b1-minimal") == "paper-boxless"
    assert get_overlay_surface("b9-whiteboard") == "paper-boxless"
    assert get_overlay_surface("b2-colorful") == "paper-card"
    assert get_overlay_surface("b10-slice-of-life") == "dark-cinema"
    assert get_overlay_surface("photo") == "photo"

    assert build_stickman_overlay_css("photo") == ""
    assert "display: none !important;" in build_stickman_overlay_css("b9-whiteboard")
    assert "rgba(255, 253, 247, 0.96)" in build_stickman_overlay_css("b2-colorful")


def test_mode_a_stickman_prompt_directives():
    sb_cozy = build_template_storyboard(SAMPLE_VOCAB).model_copy(update={"visual_style": "a4-cozy"})
    p_cozy = build_still_image_prompt(sb_cozy.scenes[0], sb_cozy)
    assert "Cozy A4 style" in p_cozy

    sb_classic = build_template_storyboard(SAMPLE_VOCAB).model_copy(update={"visual_style": "a1-classic"})
    p_classic = build_still_image_prompt(sb_classic.scenes[0], sb_classic)
    assert "Classic A1 style" in p_classic


def test_stickman_e2e_vocab_conversation_and_producer(tmp_path: Path):
    cfg = load_config(output_dir_override=str(tmp_path))
    funny_brief = load_briefs_from_path(EXAMPLES_DIR / "funny.json")[0]
    phil_brief = load_briefs_from_path(EXAMPLES_DIR / "philosophy.json")[0]

    with PipelineSession(cfg) as session:
        # 1. Vocab Spotlight -> B9 Whiteboard
        v_state, _ = session.run_generate_job(
            SAMPLE_VOCAB,
            GenerateJobOptions(
                video_provider="stickman",
                visual_style="b9-whiteboard",
                mock_tts=True,
                use_gemini_prompts=False,
                encoder="libx264",
            ),
        )
        assert v_state.status == "composed"
        assert v_state.final_video_path and Path(v_state.final_video_path).exists()
        assert v_state.preview_sheet_path and Path(v_state.preview_sheet_path).exists()
        v_probe = probe_media(Path(v_state.final_video_path))
        assert (v_probe.width, v_probe.height) == (1080, 1920)
        assert v_probe.has_audio is True
        assert 19.5 <= v_probe.duration_sec <= 20.5

        # 2. Producer Funny -> B1 Minimal Paper
        f_state, _ = run_produced_generate_job(
            session,
            funny_brief,
            GenerateProducedOptions(
                video_provider="stickman",
                visual_style="b1-minimal",
                mock_tts=True,
                use_gemini_prompts=False,
                encoder="libx264",
            ),
        )
        assert f_state.status == "composed"
        assert f_state.final_video_path and Path(f_state.final_video_path).exists()
        assert f_state.preview_sheet_path and Path(f_state.preview_sheet_path).exists()
        f_probe = probe_media(Path(f_state.final_video_path))
        assert (f_probe.width, f_probe.height) == (1080, 1920)
        assert f_probe.has_audio is True

        # 3. Producer Philosophy -> B10 Slice-of-Life Twilight + Compose-only reuse
        p_state, _ = run_produced_generate_job(
            session,
            phil_brief,
            GenerateProducedOptions(
                video_provider="stickman",
                visual_style="b10-slice-of-life",
                mock_tts=True,
                use_gemini_prompts=False,
                encoder="libx264",
            ),
        )
        assert p_state.status == "composed"
        assert p_state.preview_sheet_path and Path(p_state.preview_sheet_path).exists()
        recomposed, _ = run_produced_compose_only_job(
            session,
            p_state.produced_id,
            mock_tts=True,
            encoder="libx264",
        )
        assert recomposed.status == "composed"

        # 4. Daily Conversation -> B2 Colorful Hand-Drawn
        items = [
            SAMPLE_VOCAB,
            SAMPLE_VOCAB.model_copy(update={"id": "v-stickman-empathy", "word": "empathy", "meaningVi": "Sự đồng cảm"}),
            SAMPLE_VOCAB.model_copy(update={"id": "v-stickman-peers", "word": "peers", "meaningVi": "Đồng nghiệp"}),
        ]
        pack = build_conversation_groups(items, group_size=3)[0]
        c_state, _ = run_conversation_generate_job(
            session,
            pack,
            GenerateConversationOptions(
                video_provider="stickman",
                visual_style="b2-colorful",
                mock_tts=True,
                use_gemini_prompts=False,
                encoder="libx264",
            ),
        )
        assert c_state.status == "composed"
        assert c_state.final_video_path and Path(c_state.final_video_path).exists()
        assert c_state.preview_sheet_path and Path(c_state.preview_sheet_path).exists()
        c_probe = probe_media(Path(c_state.final_video_path))
        assert (c_probe.width, c_probe.height) == (1080, 1920)
        assert c_probe.has_audio is True
