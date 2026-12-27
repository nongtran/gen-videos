from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError

from english_video_py.config import AppConfig
from english_video_py.conversation_grouper import VocabGroupPack
from english_video_py.media.prompt_builder import compute_base_seed
from english_video_py.models import (
    ConversationScenePlan,
    ConversationStoryboard,
    ConversationTurn,
    ConversationVocabRef,
    SpeakerProfile,
    VisualStyleType,
    YouTubeMetadata,
)
from english_video_py.stickman.styles import resolve_visual_style
from english_video_py.planner import (
    NO_TEXT_NO_SPEECH_DIRECTIVE,
    SAFETY_SUFFIX,
    THEME_PALETTES,
    _sanitize_hashtag,
    _select_archetype,
)

INTRO_LEAD_SEC = 0.40
TURN_GAP_SEC = 0.38
RECAP_GAP_SEC = 0.45
OUTRO_TAIL_SEC = 0.60
DEFAULT_CROSSFADE_SEC = 0.30
MIN_RECAP_HOLD_SEC = 3.50


@dataclass(frozen=True)
class VoiceCastPair:
    female_name: str
    male_name: str
    female_kokoro: str
    male_kokoro: str
    female_edge: str
    male_edge: str
    female_gemini: str
    male_gemini: str
    female_accent: str
    male_accent: str


VOICE_CAST_PAIRS: tuple[VoiceCastPair, ...] = (
    VoiceCastPair(
        female_name="Maya",
        male_name="Alex",
        female_kokoro="af_heart",
        male_kokoro="am_michael",
        female_edge="en-US-AvaMultilingualNeural",
        male_edge="en-US-AndrewMultilingualNeural",
        female_gemini="Kore",
        male_gemini="Puck",
        female_accent="#38BDF8",
        male_accent="#FBBF24",
    ),
    VoiceCastPair(
        female_name="Chloe",
        male_name="Noah",
        female_kokoro="af_bella",
        male_kokoro="am_fenrir",
        female_edge="en-US-EmmaMultilingualNeural",
        male_edge="en-US-BrianMultilingualNeural",
        female_gemini="Aoede",
        male_gemini="Charon",
        female_accent="#34D399",
        male_accent="#FB7185",
    ),
    VoiceCastPair(
        female_name="Elena",
        male_name="Liam",
        female_kokoro="af_nova",
        male_kokoro="am_adam",
        female_edge="en-US-JennyNeural",
        male_edge="en-US-GuyNeural",
        female_gemini="Leda",
        male_gemini="Fenrir",
        female_accent="#C084FC",
        male_accent="#38BDF8",
    ),
)


def select_speakers_for_pack(
    pack: VocabGroupPack,
    config: AppConfig | None = None,
    *,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
) -> list[SpeakerProfile]:
    """Deterministically selects one of 3 curated US male/female cast pairs, honoring env/CLI overrides."""
    seed = compute_base_seed(pack.conversation_id)
    pair = VOICE_CAST_PAIRS[seed % len(VOICE_CAST_PAIRS)]

    a_kokoro = (voice_a_override or (config.conv_voice_a_kokoro if config else "") or pair.female_kokoro).strip()
    b_kokoro = (voice_b_override or (config.conv_voice_b_kokoro if config else "") or pair.male_kokoro).strip()
    a_edge = (
        (voice_a_override if voice_a_override and "-" in voice_a_override else "")
        or (config.conv_voice_a_edge if config else "")
        or pair.female_edge
    ).strip()
    b_edge = (
        (voice_b_override if voice_b_override and "-" in voice_b_override else "")
        or (config.conv_voice_b_edge if config else "")
        or pair.male_edge
    ).strip()
    a_mac = (config.conv_voice_a_mac if config else "Samantha").strip() or "Samantha"
    b_mac = (config.conv_voice_b_mac if config else "Daniel").strip() or "Daniel"

    return [
        SpeakerProfile(
            id="A",
            name=pair.female_name,
            gender="female",
            role="Speaker A",
            accentColor=pair.female_accent,
            voiceKokoro=a_kokoro,
            voiceEdge=a_edge,
            voiceGemini=pair.female_gemini,
            voiceMac=a_mac,
        ),
        SpeakerProfile(
            id="B",
            name=pair.male_name,
            gender="male",
            role="Speaker B",
            accentColor=pair.male_accent,
            voiceKokoro=b_kokoro,
            voiceEdge=b_edge,
            voiceGemini=pair.male_gemini,
            voiceMac=b_mac,
        ),
    ]


def build_word_match_regex(word: str) -> re.Pattern[str]:
    """Builds a case-insensitive word-boundary regex matching a vocab word or common English inflections."""
    trimmed = word.strip()
    variants: set[str] = {trimmed}
    if len(trimmed) >= 4 and " " not in trimmed:
        if trimmed.endswith("y"):
            variants.add(f"{trimmed[:-1]}ies")
            variants.add(f"{trimmed[:-1]}ied")
        if trimmed.endswith("e"):
            variants.add(f"{trimmed[:-1]}ing")
            variants.add(f"{trimmed}d")
            variants.add(f"{trimmed}s")
        else:
            variants.add(f"{trimmed}s")
            variants.add(f"{trimmed}es")
            variants.add(f"{trimmed}ed")
            variants.add(f"{trimmed}ing")
    pattern = "|".join(re.escape(v) for v in sorted(variants, key=len, reverse=True))
    return re.compile(rf"\b({pattern})\b", re.IGNORECASE)


def find_matched_vocab_ids(sentence: str, vocab_refs: list[ConversationVocabRef]) -> list[str]:
    matched: list[str] = []
    for ref in vocab_refs:
        if build_word_match_regex(ref.word).search(sentence):
            matched.append(ref.vocab_id)
    return matched


def build_recap_tts_text(vocab_refs: list[ConversationVocabRef]) -> str:
    words_joined = ". ... ".join(ref.word.strip() for ref in vocab_refs)
    return f"Quick recap: {words_joined}."


def build_conversation_youtube_metadata(
    *,
    pack: VocabGroupPack,
    title_en: str,
    turns: list[ConversationTurn],
    speakers: list[SpeakerProfile],
    playlist_prefix: str = "Daily Conversation",
) -> YouTubeMetadata:
    speaker_names = {s.id: s.name for s in speakers}
    n_words = len(pack.items)
    title = f"{title_en} — {n_words} {pack.level} Words in Real Daily Conversation #shorts"
    if len(title) > 100:
        title = f"{title_en[:58].rstrip()} ({pack.level} Daily Conversation) #shorts"[:100]

    topic_tag = _sanitize_hashtag(pack.topic)
    word_tags = [_sanitize_hashtag(item.word) for item in pack.items[:4]]
    raw_hashtags = [
        "#shorts",
        "#hoctienganh",
        "#luyennghetienganh",
        "#hoithoaitienganh",
        "#dailyconversation",
        f"#english{pack.level.lower()}",
        topic_tag,
        *word_tags,
    ]
    hashtags: list[str] = []
    for tag in raw_hashtags:
        if tag and tag not in hashtags:
            hashtags.append(tag)

    lines: list[str] = [
        f"💬 Daily Conversation ({pack.level}) — {title_en}",
        f"📚 Chủ đề: {pack.topic}",
        "",
        "📝 Từ vựng trong hội thoại:",
    ]
    for item in pack.items:
        lines.append(f"• {item.word} {item.ipa} ({item.part_of_speech}): {item.meaning_vi}")

    lines.extend(["", "🗣️ Kịch bản hội thoại:"])
    for turn in turns:
        name = speaker_names.get(turn.speaker_id, turn.speaker_id)
        lines.append(f"{name}: {turn.text_en}")
        lines.append(f"→ {turn.text_vi}")

    lines.extend(
        [
            "",
            "Lưu video lại để luyện nghe & ôn từ mỗi ngày nhé!",
            " ".join(hashtags[:10]),
        ]
    )

    tags = [
        "hoc tieng anh",
        "hoi thoai tieng anh",
        "luyen nghe tieng anh",
        "daily english conversation",
        "youtube shorts",
        f"english {pack.level}",
        pack.topic.lower(),
        *[item.word.lower() for item in pack.items],
    ]

    return YouTubeMetadata(
        title=title,
        description="\n".join(lines),
        tags=tags,
        playlistName=f"{playlist_prefix} {pack.level}",
        madeForKids=False,
        alteredContent=True,
        language="vi-EN",
    )


def _estimate_speech_duration(text: str, words_per_sec: float = 2.65) -> float:
    words = len(text.split())
    return round(max(1.8, min(6.0, words / words_per_sec + 0.45)), 2)


def resolve_conversation_timeline(
    storyboard: ConversationStoryboard,
    turn_durations: list[float] | None = None,
    recap_duration: float | None = None,
) -> ConversationStoryboard:
    """Computes exact monotonic turn timings, recap start, scene spans, and total duration."""
    cursor = INTRO_LEAD_SEC
    updated_turns: list[ConversationTurn] = []

    for idx, turn in enumerate(storyboard.turns):
        dur = (
            float(turn_durations[idx])
            if turn_durations and idx < len(turn_durations) and turn_durations[idx] > 0.2
            else _estimate_speech_duration(turn.text_en)
        )
        start_sec = round(cursor, 3)
        end_sec = round(start_sec + dur, 3)
        updated_turns.append(
            turn.model_copy(
                update={
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                    "tts_duration_sec": round(dur, 3),
                }
            )
        )
        cursor = end_sec + TURN_GAP_SEC

    # Recap starts after the last turn + breath gap
    recap_start_sec = round(updated_turns[-1].end_sec + RECAP_GAP_SEC, 3)
    raw_recap_dur = (
        float(recap_duration)
        if recap_duration and recap_duration > 0.2
        else _estimate_speech_duration(storyboard.recap_tts_text, words_per_sec=1.9)
    )
    recap_hold = max(MIN_RECAP_HOLD_SEC, round(raw_recap_dur + OUTRO_TAIL_SEC, 3))
    total_duration_sec = round(recap_start_sec + recap_hold, 2)

    # Map each visual scene (1..N) to cover its assigned dialogue turns seamlessly
    crossfade = storyboard.crossfade_sec
    num_scenes = len(storyboard.scenes)

    # Compute boundary points between scenes using turn ranges
    scene_starts: list[float] = [0.0]
    for s_idx in range(2, num_scenes + 1):
        matching = [t for t in updated_turns if t.scene_index >= s_idx]
        if matching:
            boundary = max(scene_starts[-1] + 2.5, round(matching[0].start_sec - 0.15, 3))
        else:
            boundary = max(scene_starts[-1] + 2.5, round(recap_start_sec - 0.15, 3))
        # Ensure we leave at least 2.5s for remaining scenes
        max_allowed = total_duration_sec - (num_scenes - s_idx + 1) * 2.5
        boundary = min(boundary, max_allowed)
        scene_starts.append(round(boundary, 3))

    updated_scenes: list[ConversationScenePlan] = []
    for i, scene in enumerate(storyboard.scenes):
        st = scene_starts[i]
        en = scene_starts[i + 1] if i + 1 < num_scenes else total_duration_sec
        # Every scene except the last needs +crossfade so xfade chaining yields exact total_duration_sec
        trim_dur = round((en - st) + (crossfade if i < num_scenes - 1 else 0.0), 3)
        updated_scenes.append(
            scene.model_copy(
                update={
                    "timeline_start_sec": st,
                    "timeline_end_sec": en,
                    "clip_trim_duration_sec": trim_dur,
                }
            )
        )

    return storyboard.model_copy(
        update={
            "turns": updated_turns,
            "scenes": updated_scenes,
            "recap_start_sec": recap_start_sec,
            "recap_duration_sec": round(recap_hold, 3),
            "total_duration_sec": total_duration_sec,
        }
    )


def _assign_scene_index(turn_pos: int, total_turns: int, num_scenes: int = 4) -> int:
    if num_scenes <= 3:
        ratio = turn_pos / max(1, total_turns)
        if ratio < 0.34:
            return 1
        if ratio < 0.68:
            return 2
        return 3
    # 4-angle shot grammar: 1 (establishing) -> 2 (speaker A) -> 3 (speaker B) -> 4 (wrap-up)
    ratio = turn_pos / max(1, total_turns)
    if ratio < 0.25:
        return 1
    if ratio < 0.55:
        return 2
    if ratio < 0.82:
        return 3
    return 4


def build_template_conversation_storyboard(
    pack: VocabGroupPack,
    *,
    config: AppConfig | None = None,
    playlist_prefix: str | None = None,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
) -> ConversationStoryboard:
    """Deterministic zero-cost fallback builder weaving each vocab's real example into a 6-8 turn dialogue."""
    palette = THEME_PALETTES.get(pack.theme, THEME_PALETTES["indigo"])
    archetype = _select_archetype(pack.items[0])
    speakers = select_speakers_for_pack(
        pack,
        config,
        voice_a_override=voice_a_override,
        voice_b_override=voice_b_override,
    )
    sp_a, sp_b = speakers[0], speakers[1]
    vocab_refs = [
        ConversationVocabRef(
            vocabId=item.id,
            word=item.word,
            ipa=item.ipa,
            partOfSpeech=item.part_of_speech,
            meaningVi=item.meaning_vi,
            definitionEn=item.definition_en,
            level=item.level,
        )
        for item in pack.items
    ]

    # Build 6-8 alternating turns: 1 natural opener + 1 turn per vocab item + 1 natural closing reaction
    raw_turns: list[tuple[str, str, str | None, str]] = [
        (
            f"Hey {sp_b.name}, did you have a minute to talk about {pack.topic.lower()}?",
            f"Này {sp_b.name}, cậu có rảnh chút để nói về chủ đề {pack.topic} không?",
            None,
            "curious",
        )
    ]

    for item in pack.items:
        raw_turns.append((item.example.strip(), item.example_vi.strip(), item.id, "engaged"))

    raw_turns.append(
        (
            "That makes total sense. Thanks for sharing your perspective!",
            "Nghe hoàn toàn hợp lý đấy. Cảm ơn cậu đã chia sẻ góc nhìn nhé!",
            None,
            "warm",
        )
    )

    # Ensure at least 6 turns for 3-word packs by adding a mid-conversation reaction
    if len(raw_turns) < 6:
        raw_turns.insert(
            3,
            (
                "Really? I hadn't thought about it that way before.",
                "Thật sao? Trước giờ mình chưa từng nghĩ theo hướng đó.",
                None,
                "surprised",
            ),
        )

    turns: list[ConversationTurn] = []
    total_turns = len(raw_turns)
    for idx, (en, vi, v_id, emotion) in enumerate(raw_turns):
        speaker_id = "A" if idx % 2 == 0 else "B"
        turns.append(
            ConversationTurn(
                turnIndex=idx + 1,
                speakerId=speaker_id,  # type: ignore[arg-type]
                textEn=en,
                textVi=vi,
                vocabIdUsed=v_id,
                sceneIndex=_assign_scene_index(idx, total_turns, num_scenes=4),
                emotion=emotion,
            )
        )

    character_anchor = (
        f"Strictly two cute, expressive 2D slice-of-life anime young adults with clean natural faces (no nose ring, no septum ring, no facial piercings): "
        f"{sp_a.name}, a cute 27-year-old woman with dark-brown hair in a soft olive jacket over a cream knit top, "
        f"and {sp_b.name}, a cute friendly 29-year-old man with neat dark hair in a navy overshirt over a white t-shirt, "
        f"chatting warmly in {archetype.environment} with luminous Studio Ghibli / modern webtoon pastel cel-shading"
    )
    raw_setting = pack.story_setting.strip()
    setting = raw_setting if (raw_setting and raw_setting.isascii()) else archetype.environment

    scenes = [
        ConversationScenePlan(
            sceneIndex=1,
            role="establishing",
            flowPrompt=(
                f"Scene 1 (Establishing Two-Shot): Cozy 2D anime medium two-shot of {character_anchor}. "
                f"Both are seated comfortably across from each other starting an engaging everyday conversation about {pack.topic}. "
                f"Strictly two characters, no extra people. {NO_TEXT_NO_SPEECH_DIRECTIVE}"
            ),
        ),
        ConversationScenePlan(
            sceneIndex=2,
            role="speaker-a",
            flowPrompt=(
                f"Scene 2 (Over-the-Shoulder Speaker A): Warm 2D anime medium close-up focused on {sp_a.name} "
                f"from {character_anchor}, gesturing expressively with an engaging smile while listening and reacting in {setting}. "
                f"{NO_TEXT_NO_SPEECH_DIRECTIVE}"
            ),
        ),
        ConversationScenePlan(
            sceneIndex=3,
            role="speaker-b",
            flowPrompt=(
                f"Scene 3 (Reverse Over-the-Shoulder Speaker B): Warm 2D anime medium close-up focused on {sp_b.name} "
                f"from {character_anchor}, leaning slightly forward with a thoughtful, friendly expression in {setting}. "
                f"{NO_TEXT_NO_SPEECH_DIRECTIVE}"
            ),
        ),
        ConversationScenePlan(
            sceneIndex=4,
            role="wrap-up",
            flowPrompt=(
                f"Scene 4 (Warm Wrap-Up Two-Shot): Warm 2D anime medium two-shot of {character_anchor} smiling relaxedly together "
                f"as their friendly conversation concludes in soft golden light in {setting}. Strictly two characters, no extra people. "
                f"{NO_TEXT_NO_SPEECH_DIRECTIVE}"
            ),
        ),
    ]

    title_vi = f"Hội thoại thực tế: {pack.topic}"[:52]
    title_en = pack.topic[:52]
    recap_tts = build_recap_tts_text(vocab_refs)
    effective_prefix = playlist_prefix or (config.conv_playlist_prefix if config else "Daily Conversation")

    base = ConversationStoryboard(
        conversationId=pack.conversation_id,
        titleEn=title_en,
        titleVi=title_vi,
        setting=setting,
        level=pack.level,
        topic=pack.topic,
        journeyId=pack.journey_id,
        emoji=pack.emoji,
        theme=pack.theme,
        palette=palette,
        speakers=speakers,
        vocabItems=vocab_refs,
        turns=turns,
        scenes=scenes,
        recapTtsText=recap_tts,
        crossfadeSec=DEFAULT_CROSSFADE_SEC,
        promptSource="template",
        characterAnchor=character_anchor,
        youtube=build_conversation_youtube_metadata(
            pack=pack,
            title_en=title_en,
            turns=turns,
            speakers=speakers,
            playlist_prefix=effective_prefix,
        ),
        createdAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )
    return resolve_conversation_timeline(base)


class _GeminiTurnPayload(BaseModel):
    speakerId: str
    textEn: str = Field(min_length=4)
    textVi: str = Field(min_length=4)
    vocabWordUsed: str | None = None
    emotion: str = "natural"


class _GeminiConversationResponse(BaseModel):
    titleEn: str = Field(min_length=5)
    titleVi: str = Field(min_length=5)
    setting: str = Field(min_length=10)
    characterAnchor: str = Field(min_length=20)
    turns: list[_GeminiTurnPayload] = Field(min_length=6, max_length=8)
    scene1Prompt: str = Field(min_length=30)
    scene2Prompt: str = Field(min_length=30)
    scene3Prompt: str = Field(min_length=30)
    scene4Prompt: str = Field(min_length=30)


def _validate_and_map_gemini_turns(
    payload_turns: list[_GeminiTurnPayload],
    vocab_refs: list[ConversationVocabRef],
) -> tuple[list[ConversationTurn] | None, list[str]]:
    """Validates 100% vocab coverage, A/B alternation, and <=1 target vocab per turn."""
    errors: list[str] = []
    covered_ids: set[str] = set()
    mapped: list[ConversationTurn] = []
    total = len(payload_turns)

    for idx, raw in enumerate(payload_turns):
        expected_speaker = "A" if idx % 2 == 0 else "B"
        matched_ids = find_matched_vocab_ids(raw.textEn, vocab_refs)

        if len(matched_ids) > 1:
            errors.append(
                f"Turn {idx + 1} contains multiple target words ({len(matched_ids)}); keep max 1 target word per turn."
            )
            chosen_id = matched_ids[0]
        elif len(matched_ids) == 1:
            chosen_id = matched_ids[0]
        else:
            chosen_id = None

        if chosen_id:
            covered_ids.add(chosen_id)

        mapped.append(
            ConversationTurn(
                turnIndex=idx + 1,
                speakerId=expected_speaker,  # type: ignore[arg-type]
                textEn=raw.textEn.strip(),
                textVi=raw.textVi.strip(),
                vocabIdUsed=chosen_id,
                sceneIndex=_assign_scene_index(idx, total, num_scenes=4),
                emotion=(raw.emotion or "natural").strip(),
            )
        )

    missing_words = [ref.word for ref in vocab_refs if ref.vocab_id not in covered_ids]
    if missing_words:
        errors.append(f"Missing target vocabulary word(s) in dialogue: {', '.join(missing_words)}")

    if errors:
        return None, errors
    return mapped, []


def enhance_conversation_with_gemini(
    base: ConversationStoryboard,
    pack: VocabGroupPack,
    *,
    api_key: str,
    model: str,
    playlist_prefix: str = "Daily Conversation",
) -> ConversationStoryboard:
    if not api_key:
        return base

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        sp_a, sp_b = base.speakers[0], base.speakers[1]

        system_instruction = "\n".join(
            [
                "You are an expert American English dialogue writer and vertical short-film director for YouTube Shorts / TikTok / Reels.",
                f"Write ONE realistic, lively, everyday conversation between {sp_a.name} (Speaker A, female) and {sp_b.name} (Speaker B, male) that naturally weaves in ALL target English vocabulary words.",
                "Strict Rules:",
                "1. Exactly 6 to 8 turns, strictly alternating A, B, A, B, A, B...",
                "2. Turn 1 must jump straight into a relatable, attention-grabbing everyday moment (NO greeting filler like 'Hello how are you? I am fine.').",
                "3. Each turn must be concise (7 to 16 English words) so the full conversation + recap lands in 30-42 seconds.",
                "4. EVERY target vocabulary word MUST appear naturally at least once (exact form or natural English inflection).",
                "5. CRITICAL: Use AT MOST ONE target vocabulary word per turn so the on-screen Dialogue Card stays clean. Spread the target words across different turns, with 1-3 natural reaction/setup turns.",
                "6. Provide natural, conversational Vietnamese translations (textVi) — NOT stiff word-for-word translations.",
                "7. Provide a catchy, punchy English hook title (titleEn, max 46 characters) displayed on-screen in the video header, plus its Vietnamese equivalent (titleVi).",
                "8. Provide 4 cohesive, cute modern 2D animation / slice-of-life anime 9:16 visual scene prompts (Studio Ghibli / contemporary webtoon style, clean natural faces with NO nose rings and NO facial piercings) sharing the EXACT same two characters, hairstyles, outfits, lighting, and location:",
                "   - scene1Prompt: Medium establishing two-shot of strictly both characters (no extra people) starting the conversation.",
                f"   - scene2Prompt: Warm 2D anime medium close-up focused on {sp_a.name} reacting/speaking.",
                f"   - scene3Prompt: Warm 2D anime medium close-up focused on {sp_b.name} responding.",
                "   - scene4Prompt: Warm 2D anime medium two-shot of strictly both characters (no extra people) smiling/wrapping up.",
                "9. Visual prompts must be purely visual 2D illustration descriptions: NEVER mention audio, talking, lip-sync, speech bubbles, subtitles, or text/logos.",
                "10. Return ONLY valid JSON matching the exact schema:",
                '{ "titleEn": string, "titleVi": string, "setting": string, "characterAnchor": string, "turns": [{"speakerId": "A"|"B", "textEn": string, "textVi": string, "vocabWordUsed": string|null, "emotion": string}], "scene1Prompt": string, "scene2Prompt": string, "scene3Prompt": string, "scene4Prompt": string }',
            ]
        )

        payload = {
            "level": pack.level,
            "topic": pack.topic,
            "journeyTitle": pack.journey_title,
            "storySetting": pack.story_setting,
            "speakers": {"A": sp_a.name, "B": sp_b.name},
            "targetVocab": [
                {
                    "word": item.word,
                    "partOfSpeech": item.part_of_speech,
                    "meaningVi": item.meaning_vi,
                    "definitionEn": item.definition_en,
                }
                for item in pack.items
            ],
        }

        def _call_gemini(prompt_text: str) -> str:
            candidate_models: list[str] = [model]
            for fallback_model in ("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"):
                if fallback_model not in candidate_models:
                    candidate_models.append(fallback_model)

            last_err: Exception | None = None
            for m in candidate_models:
                for retry in range(2):
                    try:
                        resp = client.models.generate_content(
                            model=m,
                            contents=prompt_text,
                            config=types.GenerateContentConfig(
                                system_instruction=system_instruction,
                                response_mime_type="application/json",
                                temperature=0.75,
                            ),
                        )
                        return (resp.text or "").strip()
                    except Exception as err:
                        last_err = err
                        msg = str(err)
                        if "404" in msg or "NOT_FOUND" in msg:
                            break  # try next model immediately
                        if "503" in msg or "UNAVAILABLE" in msg or "429" in msg:
                            if retry == 0:
                                time.sleep(2.0)
                                continue
                            break  # try next fallback model
                        raise
            if last_err is not None:
                raise last_err
            return ""

        def _ensure_clean(prompt: str) -> str:
            lower = prompt.lower()
            if "no on-screen text" in lower and "9:16" in lower:
                return prompt.strip()
            return f"{prompt.strip()} {SAFETY_SUFFIX}"

        feedback = ""
        parsed: _GeminiConversationResponse | None = None
        mapped_turns: list[ConversationTurn] | None = None

        for attempt in range(2):
            user_prompt = json.dumps(payload, ensure_ascii=False)
            if feedback:
                user_prompt += f"\n\nFix these validation errors from your previous draft: {feedback}"

            raw_text = _call_gemini(user_prompt)
            if not raw_text:
                return base

            candidate = _GeminiConversationResponse.model_validate_json(raw_text)
            turns_ok, errs = _validate_and_map_gemini_turns(candidate.turns, base.vocab_items)
            if turns_ok is not None:
                parsed = candidate
                mapped_turns = turns_ok
                break
            feedback = " ".join(errs)
            if attempt == 1:
                print(
                    f"[conv-planner] Gemini draft still had validation issues ({feedback}); falling back to template."
                )
                return base

        if parsed is None or mapped_turns is None:
            return base

        updated_scenes = [
            base.scenes[0].model_copy(update={"flow_prompt": _ensure_clean(parsed.scene1Prompt)}),
            base.scenes[1].model_copy(update={"flow_prompt": _ensure_clean(parsed.scene2Prompt)}),
            base.scenes[2].model_copy(update={"flow_prompt": _ensure_clean(parsed.scene3Prompt)}),
            base.scenes[3].model_copy(update={"flow_prompt": _ensure_clean(parsed.scene4Prompt)}),
        ]

        title_en = parsed.titleEn.strip()[:56]
        title_vi = parsed.titleVi.strip()[:60]
        updated = base.model_copy(
            update={
                "prompt_source": "gemini",
                "title_en": title_en,
                "title_vi": title_vi,
                "setting": parsed.setting.strip(),
                "character_anchor": parsed.characterAnchor.strip(),
                "turns": mapped_turns,
                "scenes": updated_scenes,
                "youtube": build_conversation_youtube_metadata(
                    pack=pack,
                    title_en=title_en,
                    turns=mapped_turns,
                    speakers=base.speakers,
                    playlist_prefix=playlist_prefix,
                ),
            }
        )
        return resolve_conversation_timeline(updated)
    except (Exception, ValidationError) as err:
        print(f"[conv-planner] Gemini conversation planning failed ({err}); falling back to template planner.")
        return base


def create_conversation_storyboard(
    pack: VocabGroupPack,
    config: AppConfig,
    *,
    use_gemini: bool = True,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
    visual_style: VisualStyleType | None = None,
) -> ConversationStoryboard:
    resolved_style = resolve_visual_style(
        visual_style or config.stickman_style,
        pipeline_format="daily-conversation",
        provider=config.video_provider,
    )
    base = build_template_conversation_storyboard(
        pack,
        config=config,
        playlist_prefix=config.conv_playlist_prefix,
        voice_a_override=voice_a_override,
        voice_b_override=voice_b_override,
    ).model_copy(update={"visual_style": resolved_style})
    if not (use_gemini and config.gemini_api_key):
        return base
    return enhance_conversation_with_gemini(
        base,
        pack,
        api_key=config.gemini_api_key,
        model=config.gemini_model,
        playlist_prefix=config.conv_playlist_prefix,
    )


def format_conversation_script_txt(storyboard: ConversationStoryboard) -> str:
    speaker_map = {s.id: s for s in storyboard.speakers}
    vocab_map = {v.vocab_id: v for v in storyboard.vocab_items}
    lines = [
        f"=== REAL DAILY CONVERSATION STORYBOARD (9:16, ~{storyboard.total_duration_sec:.1f}s) ===",
        f"ID: {storyboard.conversation_id} [{storyboard.level}]",
        f"Title (VI): {storyboard.title_vi}",
        f"Title (EN): {storyboard.title_en}",
        f"Topic: {storyboard.topic}",
        f"Setting: {storyboard.setting}",
        f"Prompt Source: {storyboard.prompt_source}",
        f"Speakers: A={speaker_map['A'].name} ({speaker_map['A'].voice_kokoro}) | B={speaker_map['B'].name} ({speaker_map['B'].voice_kokoro})",
        f"Character Anchor: {storyboard.character_anchor}",
        "",
        "--- TARGET VOCABULARY ---",
    ]
    for v in storyboard.vocab_items:
        lines.append(f"  • {v.word} {v.ipa} ({v.part_of_speech}) — {v.meaning_vi}")

    lines.extend(["", "--- DIALOGUE TURNS ---"])
    for turn in storyboard.turns:
        sp = speaker_map[turn.speaker_id]
        vocab_tag = ""
        if turn.vocab_id_used and turn.vocab_id_used in vocab_map:
            vocab_tag = f" [VOCAB: {vocab_map[turn.vocab_id_used].word}]"
        lines.extend(
            [
                f"Turn {turn.turn_index} [{turn.start_sec:.2f}s–{turn.end_sec:.2f}s | Scene {turn.scene_index}] {sp.name} ({turn.speaker_id}){vocab_tag}:",
                f"  EN: {turn.text_en}",
                f"  VI: {turn.text_vi}",
            ]
        )

    lines.extend(
        [
            "",
            f"--- RECAP OUTRO [{storyboard.recap_start_sec:.2f}s–{storyboard.total_duration_sec:.2f}s] ---",
            f"  TTS: {storyboard.recap_tts_text}",
            "",
            "--- VISUAL SCENES ---",
        ]
    )
    for sc in storyboard.scenes:
        lines.extend(
            [
                f"Scene {sc.scene_index} ({sc.role} | {sc.timeline_start_sec:.2f}s–{sc.timeline_end_sec:.2f}s, trim={sc.clip_trim_duration_sec:.2f}s):",
                f"  {sc.flow_prompt}",
                "",
            ]
        )

    lines.extend(
        [
            "--- YOUTUBE / SOCIAL METADATA ---",
            f"Title: {storyboard.youtube.title}",
            f"Playlist: {storyboard.youtube.playlist_name}",
            "",
            storyboard.youtube.description,
            "",
        ]
    )
    return "\n".join(lines)


def save_conversation_artifacts(
    storyboard: ConversationStoryboard,
    job_dir: Path,
) -> tuple[Path, Path, Path]:
    job_dir.mkdir(parents=True, exist_ok=True)
    storyboard_path = job_dir / "storyboard.json"
    script_path = job_dir / "script.txt"
    metadata_path = job_dir / "metadata.json"

    storyboard_path.write_text(
        json.dumps(storyboard.to_camel_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    script_path.write_text(format_conversation_script_txt(storyboard), encoding="utf-8")
    metadata_path.write_text(
        json.dumps(storyboard.youtube.to_camel_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return storyboard_path, script_path, metadata_path
