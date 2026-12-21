from __future__ import annotations

from english_video_py.conversation_grouper import (
    build_conversation_groups,
    build_manual_group,
    partition_group_sizes,
)
from english_video_py.conversation_planner import (
    _GeminiTurnPayload,
    _validate_and_map_gemini_turns,
    build_template_conversation_storyboard,
    resolve_conversation_timeline,
    select_speakers_for_pack,
)
from english_video_py.models import EnrichedVocabItem
from english_video_py.renderer.conversation_overlays import (
    highlight_words_in_sentence,
    render_conversation_header_html,
    render_conversation_recap_html,
    render_conversation_turn_html,
)


def _make_vocab(idx: int, word: str, *, journey: str = "j-work", topic: str = "Work-Life Balance", level: str = "B2") -> EnrichedVocabItem:
    return EnrichedVocabItem(
        id=f"v-{journey}-{idx}-{word.replace(' ', '-')}",
        word=word,
        ipa=f"/{word}/",
        partOfSpeech="noun",
        meaningVi=f"Nghĩa của {word}",
        definitionEn=f"Definition of {word}",
        example=f"Using {word} in daily life makes communication much clearer.",
        exampleVi=f"Dùng {word} hàng ngày giúp giao tiếp rõ ràng hơn.",
        usageTip=f"Tip for {word}",
        level=level,  # type: ignore[arg-type]
        topic=topic,
        source=topic,
        journeyId=journey,
        journeyTitle=f"Journey {topic}",
        storySetting="Sunlit coffee shop table",
        theme="indigo",
        emoji="💬",
        sourceJsonFile=f"{journey}.json",
    )


def test_partition_group_sizes_balances_remainders():
    assert partition_group_sizes(3, target_size=4) == [3]
    assert partition_group_sizes(4, target_size=4) == [4]
    assert partition_group_sizes(5, target_size=4) == [5]
    assert partition_group_sizes(6, target_size=4) == [3, 3]
    assert partition_group_sizes(7, target_size=4) == [4, 3]
    assert partition_group_sizes(9, target_size=4) == [5, 4]


def test_build_conversation_groups_and_manual_pack():
    items = [
        _make_vocab(1, "boundary"),
        _make_vocab(2, "empathy"),
        _make_vocab(3, "milestone"),
        _make_vocab(4, "resilience"),
        _make_vocab(5, "burnout"),
        _make_vocab(6, "delegation"),
    ]
    packs = build_conversation_groups(items, group_size=4)
    assert len(packs) == 2
    assert [len(p.items) for p in packs] == [3, 3]
    assert packs[0].conversation_id == "conv-j-work-p1"
    assert packs[1].conversation_id == "conv-j-work-p2"

    manual = build_manual_group(items, words=["boundary", "empathy", "burnout"])
    assert manual.conversation_id.startswith("conv-custom-boundary-")
    assert manual.words == ["boundary", "empathy", "burnout"]


def test_voice_cast_rotation_and_override():
    items = [_make_vocab(i, w) for i, w in enumerate(["boundary", "empathy", "milestone"], start=1)]
    pack = build_conversation_groups(items, group_size=3)[0]
    sp_default = select_speakers_for_pack(pack)
    assert len(sp_default) == 2
    assert sp_default[0].id == "A" and sp_default[1].id == "B"
    assert sp_default[0].voice_kokoro != sp_default[1].voice_kokoro

    sp_override = select_speakers_for_pack(pack, voice_a_override="af_sky", voice_b_override="am_liam")
    assert sp_override[0].voice_kokoro == "af_sky"
    assert sp_override[1].voice_kokoro == "am_liam"


def test_template_storyboard_covers_all_vocab_and_resolves_timeline():
    items = [
        _make_vocab(1, "boundary"),
        _make_vocab(2, "empathy"),
        _make_vocab(3, "milestone"),
        _make_vocab(4, "workplace diversity"),
    ]
    pack = build_conversation_groups(items, group_size=4)[0]
    sb = build_template_conversation_storyboard(pack)

    assert sb.format == "daily-conversation"
    assert len(sb.turns) == 6
    assert len(sb.scenes) == 4
    # Strictly alternating A / B
    assert [t.speaker_id for t in sb.turns] == ["A", "B", "A", "B", "A", "B"]
    # 100% vocab coverage
    used_ids = {t.vocab_id_used for t in sb.turns if t.vocab_id_used}
    assert used_ids == {v.vocab_id for v in sb.vocab_items}
    assert sb.turns[0].start_sec == 0.4

    # Resolve with concrete TTS durations
    resolved = resolve_conversation_timeline(
        sb,
        turn_durations=[3.0, 4.0, 3.5, 4.2, 3.8, 3.2],
        recap_duration=4.0,
    )
    assert resolved.turns[0].start_sec == 0.4
    assert resolved.turns[0].end_sec == 3.4
    assert resolved.turns[1].start_sec > resolved.turns[0].end_sec
    assert resolved.recap_start_sec > resolved.turns[-1].end_sec
    assert 27.0 <= resolved.total_duration_sec <= 45.0
    assert resolved.scenes[-1].timeline_end_sec == resolved.total_duration_sec


def test_gemini_turn_validator_enforces_max_one_vocab_per_turn_and_coverage():
    items = [_make_vocab(1, "boundary"), _make_vocab(2, "empathy"), _make_vocab(3, "milestone")]
    pack = build_conversation_groups(items, group_size=3)[0]
    sb = build_template_conversation_storyboard(pack)

    bad_turns = [
        _GeminiTurnPayload(speakerId="A", textEn="Setting boundaries and empathy together helps.", textVi="Ranh giới và đồng cảm."),
        _GeminiTurnPayload(speakerId="B", textEn="Totally agree with you.", textVi="Hoàn toàn đồng ý."),
        _GeminiTurnPayload(speakerId="A", textEn="Let us celebrate every day.", textVi="Hãy ăn mừng mỗi ngày."),
        _GeminiTurnPayload(speakerId="B", textEn="Sounds like a great plan.", textVi="Nghe hay đấy."),
        _GeminiTurnPayload(speakerId="A", textEn="See you tomorrow morning.", textVi="Hẹn gặp sáng mai."),
        _GeminiTurnPayload(speakerId="B", textEn="Bye for now!", textVi="Tạm biệt!"),
    ]
    mapped, errs = _validate_and_map_gemini_turns(bad_turns, sb.vocab_items)
    assert mapped is None
    assert any("multiple target words" in e for e in errs)
    assert any("milestone" in e for e in errs)


def test_dialogue_overlay_rendering_and_multiword_highlight():
    highlighted = highlight_words_in_sentence(
        "Workplace diversity and clear boundaries matter.",
        ["workplace diversity", "boundary"],
    )
    assert '<span class="hl">Workplace diversity</span>' in highlighted
    assert '<span class="hl">boundaries</span>' in highlighted

    items = [_make_vocab(1, "boundary"), _make_vocab(2, "empathy"), _make_vocab(3, "milestone")]
    pack = build_conversation_groups(items, group_size=3)[0]
    sb = build_template_conversation_storyboard(pack)

    header_html = render_conversation_header_html(sb)
    assert "Daily Conversation" in header_html
    assert sb.title_vi in header_html

    vocab_turn = next(t for t in sb.turns if t.vocab_id_used is not None)
    turn_html = render_conversation_turn_html(sb, vocab_turn, heard_vocab_ids=set())
    assert "vocab-callout" in turn_html
    assert '<span class="hl">' in turn_html
    assert vocab_turn.text_vi in turn_html

    recap_html = render_conversation_recap_html(sb)
    assert "TỔNG KẾT • 3 TỪ" in recap_html
    for v in sb.vocab_items:
        assert v.word in recap_html
        assert v.meaning_vi in recap_html
