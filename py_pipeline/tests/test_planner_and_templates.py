from english_video_py.models import EnrichedVocabItem
from english_video_py.planner import (
    build_template_storyboard,
    shorten_definition_for_recap,
)
from english_video_py.renderer.overlay_templates import (
    extract_scene3_spoken_definition,
    highlight_word_in_sentence,
    render_scene3_tip_html,
)
from english_video_py.tts.tts_generator import (
    speed_to_edge_rate,
    speed_to_mac_wpm,
    split_speech_segments,
)

SAMPLE_VOCAB = EnrichedVocabItem(
    id="v-test-boundary",
    word="boundary",
    ipa="/ˈbaʊndri/",
    partOfSpeech="noun",
    meaningVi="Giới hạn, ranh giới",
    definitionEn="A clear limit that indicates where professional work ends and personal life begins.",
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


def test_shorten_definition_14_words_and_dangling_end_word_trim():
    # 13 words -> kept verbatim without cutting off
    assert (
        shorten_definition_for_recap(
            "A clear limit that indicates where professional work ends and personal life begins."
        )
        == "A clear limit that indicates where professional work ends and personal life begins"
    )
    # 15+ words ending on dangling 'or' -> trimmed cleanly
    long_def = "Helping someone feel supported and safe when they are feeling very sad, worried, or stressed out."
    res = shorten_definition_for_recap(long_def)
    assert not res.lower().endswith(" or")
    assert not res.endswith(",")


def test_highlight_word_in_sentence_handles_inflections():
    html = highlight_word_in_sentence(
        "Setting clear boundaries is essential for personal peace.",
        "boundary",
    )
    assert '<span class="hl">boundaries</span>' in html


def test_scene3_bilingual_definition_overlay_parity():
    sb = build_template_storyboard(SAMPLE_VOCAB, "English Shorts")
    spoken_def = extract_scene3_spoken_definition(sb)
    html = render_scene3_tip_html(sb)

    assert spoken_def == "A clear limit that indicates where professional work ends and personal life begins."
    assert "3 / 3 • ĐỊNH NGHĨA" in html
    assert "📖 Giải nghĩa &amp; Ghi nhớ" in html
    assert f'<div class="def-en">{spoken_def}</div>' in html
    assert f'<div class="def-vi">→ {SAMPLE_VOCAB.meaning_vi}</div>' in html
    assert SAMPLE_VOCAB.word in html
    assert SAMPLE_VOCAB.ipa in html
    assert "set boundaries" in html


def test_scene3_hides_tip_block_when_usage_tip_empty():
    sb = build_template_storyboard(SAMPLE_VOCAB, "English Shorts").model_copy(update={"usage_tip": "   "})
    html = render_scene3_tip_html(sb)
    assert '<div class="tip-note">' not in html


def test_storyboard_camel_case_schema_compatibility():
    sb = build_template_storyboard(SAMPLE_VOCAB, "English Shorts")
    payload = sb.to_camel_dict()
    assert payload["vocabId"] == "v-test-boundary"
    assert payload["totalDurationSec"] == 20
    assert payload["aspectRatio"] == "9:16"
    assert len(payload["scenes"]) == 3
    assert payload["scenes"][2]["ttsStartSec"] == 14.4
    assert payload["youtube"]["playlistName"] == "English Shorts B2"


def test_tts_helpers():
    assert split_speech_segments("empathy. ... empathy.") == ["empathy.", "empathy."]
    assert speed_to_edge_rate(0.88) == "-12%"
    assert speed_to_mac_wpm(0.88) == 145
