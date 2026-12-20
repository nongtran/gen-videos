from pathlib import Path

import pytest
from PIL import Image

from english_video_py.composer.ffmpeg_composer import (
    compose_short_video,
    compose_short_video_single_pass,
)
from english_video_py.composer.ffprobe import probe_media
from english_video_py.media.image_generator import generate_mock_clip
from english_video_py.models import ClipArtifact, EnrichedVocabItem
from english_video_py.planner import build_template_storyboard
from english_video_py.renderer.overlay_renderer import PersistentOverlayRenderer
from english_video_py.tts.tts_generator import PersistentTtsEngine, TtsGeneratorOptions

SAMPLE_VOCAB = EnrichedVocabItem(
    id="v-test-boundary",
    word="boundary",
    ipa="/ˈbaʊndri/",
    partOfSpeech="noun",
    meaningVi="Giới hạn, ranh giới",
    definitionEn="A clear limit between professional work and personal life.",
    example="Setting clear boundaries is essential for personal peace.",
    exampleVi="Thiết lập ranh giới rõ ràng là điều cần thiết cho sự bình yên cá nhân.",
    usageTip="Thường dùng trong cụm 'set boundaries'.",
    level="B2",
    topic="Work-Life Balance",
    source="Work-Life Balance",
    journeyId="journey-work-life-balance",
    journeyTitle="Mastering Work-Life Balance Harmony",
    storySetting="Office sunset discussion",
    theme="amber",
    emoji="⚖️",
    sourceJsonFile="work-life-balance.json",
)


@pytest.mark.parametrize("encoder", ["libx264", "videotoolbox"])
def test_standard_compose_e2e(tmp_path: Path, encoder: str):
    sb = build_template_storyboard(SAMPLE_VOCAB)
    clips_dir = tmp_path / "clips"
    clips: list[ClipArtifact] = []
    for i in (1, 2, 3):
        p = clips_dir / f"scene-{i}.mp4"
        generate_mock_clip(p, i, duration_sec=8.0)
        clips.append(ClipArtifact(sceneIndex=i, status="completed", filePath=str(p), durationSec=8.0))

    tts_engine = PersistentTtsEngine()
    tts, _ = tts_engine.generate_storyboard_tts(sb, tmp_path, TtsGeneratorOptions(use_mock=True))

    renderer = PersistentOverlayRenderer()
    try:
        overlays = renderer.render_storyboard_overlays(sb, tmp_path)
    finally:
        renderer.close()

    out_path = tmp_path / f"final-{encoder}.mp4"
    res = compose_short_video(
        storyboard=sb,
        clips=clips,
        tts=tts,
        overlays=overlays,
        output_path=out_path,
        encoder=encoder,  # type: ignore[arg-type]
    )

    assert res.width == 1080
    assert res.height == 1920
    assert res.has_audio is True
    assert 19.85 <= res.duration_sec <= 20.15

    probed = probe_media(out_path)
    assert probed.video_codec == "h264"
    assert probed.audio_codec == "aac"


def test_single_pass_compose_e2e(tmp_path: Path):
    sb = build_template_storyboard(SAMPLE_VOCAB)
    images_dir = tmp_path / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    image_paths: list[Path] = []
    colors = [(30, 41, 59), (23, 37, 84), (6, 78, 59)]
    for i, rgb in enumerate(colors, start=1):
        p = images_dir / f"scene-{i}.png"
        Image.new("RGB", (720, 1280), rgb).save(p)
        image_paths.append(p)

    tts_engine = PersistentTtsEngine()
    tts, _ = tts_engine.generate_storyboard_tts(sb, tmp_path, TtsGeneratorOptions(use_mock=True))

    renderer = PersistentOverlayRenderer()
    try:
        overlays = renderer.render_storyboard_overlays(sb, tmp_path)
    finally:
        renderer.close()

    out_path = tmp_path / "final-single-pass.mp4"
    res = compose_short_video_single_pass(
        storyboard=sb,
        image_paths=image_paths,
        tts=tts,
        overlays=overlays,
        output_path=out_path,
        encoder="videotoolbox",
    )

    assert res.width == 1080
    assert res.height == 1920
    assert res.has_audio is True
    assert 19.85 <= res.duration_sec <= 20.15
