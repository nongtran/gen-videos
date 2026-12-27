from english_video_py.media.ken_burns import (
    build_ken_burns_filter,
    select_motion_preset_for_scene,
)
from english_video_py.media.prompt_builder import (
    build_still_image_prompt,
    compute_base_seed,
)
from english_video_py.models import EnrichedVocabItem
from english_video_py.planner import build_template_storyboard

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


def test_compute_base_seed_deterministic_positive_31bit():
    seed1 = compute_base_seed("v-b1-b2-level-un-3-emotional-su")
    seed2 = compute_base_seed("v-b1-b2-level-un-3-emotional-su")
    assert seed1 == seed2
    assert 1 <= seed1 < 2**31


def test_build_still_image_prompt_strips_video_directives_and_anchors():
    sb = build_template_storyboard(SAMPLE_VOCAB)
    p1 = build_still_image_prompt(sb.scenes[0], sb)
    p2 = build_still_image_prompt(sb.scenes[1], sb)

    assert "dolly-in" not in p1.lower()
    assert "no lip-sync" not in p1.lower()
    assert "2D animation / slice-of-life anime illustration" in p1
    assert "no facial piercings" in p1.lower()
    assert "Consistent subject and setting:" in p2

    # Legacy explicit photo mode remains supported
    sb_photo = sb.model_copy(update={"visual_style": "photo"})
    p1_photo = build_still_image_prompt(sb_photo.scenes[0], sb_photo)
    assert "Photorealistic 35mm editorial still photography" in p1_photo


def test_motion_preset_and_ken_burns_filter():
    seed = compute_base_seed("v-test-boundary")
    assert select_motion_preset_for_scene(1, seed) == "dolly-in"
    assert select_motion_preset_for_scene(2, seed) in ("pan-right", "pan-left")
    assert select_motion_preset_for_scene(3, seed) == "pull-back"

    flt = build_ken_burns_filter("dolly-in", duration_sec=8, fps=30)
    assert "scale=2160:3840" in flt
    assert "zoompan=" in flt
    assert "s=1080x1920:fps=30" in flt
