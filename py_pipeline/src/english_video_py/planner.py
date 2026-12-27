from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError

from english_video_py.config import AppConfig
from english_video_py.models import (
    EnrichedVocabItem,
    JourneyTheme,
    ScenePlan,
    Storyboard,
    ThemePalette,
    VisualStyleType,
    YouTubeMetadata,
)
from english_video_py.stickman.styles import resolve_visual_style

THEME_PALETTES: dict[JourneyTheme, ThemePalette] = {
    "emerald": ThemePalette(
        name="emerald",
        accent="#34D399",
        accentSoft="rgba(52, 211, 153, 0.22)",
        badgeBg="rgba(16, 185, 129, 0.92)",
        badgeText="#052E16",
        gradientFrom="#064E3B",
        gradientTo="#022C22",
    ),
    "indigo": ThemePalette(
        name="indigo",
        accent="#818CF8",
        accentSoft="rgba(129, 140, 248, 0.24)",
        badgeBg="rgba(99, 102, 241, 0.92)",
        badgeText="#FFFFFF",
        gradientFrom="#1E1B4B",
        gradientTo="#0F172A",
    ),
    "sky": ThemePalette(
        name="sky",
        accent="#38BDF8",
        accentSoft="rgba(56, 189, 248, 0.22)",
        badgeBg="rgba(14, 165, 233, 0.92)",
        badgeText="#082F49",
        gradientFrom="#0C4A6E",
        gradientTo="#082F49",
    ),
    "amber": ThemePalette(
        name="amber",
        accent="#FBBF24",
        accentSoft="rgba(251, 191, 36, 0.24)",
        badgeBg="rgba(245, 158, 11, 0.94)",
        badgeText="#1C1917",
        gradientFrom="#451A03",
        gradientTo="#1C1917",
    ),
    "rose": ThemePalette(
        name="rose",
        accent="#FB7185",
        accentSoft="rgba(251, 113, 133, 0.24)",
        badgeBg="rgba(244, 63, 94, 0.92)",
        badgeText="#FFFFFF",
        gradientFrom="#4C0519",
        gradientTo="#1F1016",
    ),
    "violet": ThemePalette(
        name="violet",
        accent="#C084FC",
        accentSoft="rgba(192, 132, 252, 0.24)",
        badgeBg="rgba(168, 85, 247, 0.92)",
        badgeText="#FFFFFF",
        gradientFrom="#2E1065",
        gradientTo="#110A24",
    ),
}

NO_TEXT_NO_SPEECH_DIRECTIVE = (
    "Vertical 9:16 framing, generous clean breathing room at the top 15% and bottom 30% for captions. "
    "Silent visual-only video, no audio, zero spoken dialogue, no lip-syncing, absolutely no on-screen text, "
    "no speech bubbles, no subtitles, no logos, no watermarks. Modern 2D anime / slice-of-life animation style, "
    "clean expressive linework, warm pastel cel-shading, smooth stabilized camera motion."
)

SAFETY_SUFFIX = (
    "Vertical 9:16 composition with clean breathing space at top 15% and bottom 30% for captions. "
    "Silent visual-only video, no audio, zero spoken dialogue, no lip-sync, no on-screen text, "
    "no subtitles, no logos, no watermarks."
)

DANGLING_END_WORDS = frozenset(
    {
        "a", "an", "the", "and", "or", "but", "of", "to", "for", "with",
        "in", "on", "at", "by", "from", "as", "into", "that", "which", "who", "where",
    }
)


@dataclass(frozen=True)
class VisualArchetype:
    keywords: tuple[str, ...]
    character_anchor: str
    environment: str
    ambient_audio: str


VISUAL_ARCHETYPES: tuple[VisualArchetype, ...] = (
    VisualArchetype(
        keywords=("work", "business", "career", "office", "corporate", "meeting", "job", "interview", "negotiating", "delegat", "leader"),
        character_anchor="a cute expressive 2D anime young professional with clean natural face (no nose ring, no facial piercings) in a tailored beige blazer over a crisp white shirt inside a sunlit modern glass office with warm wood accents and indoor plants",
        environment="sunlit contemporary 2D anime creative office and cozy café workspace during golden hour",
        ambient_audio="soft office ambience, distant coffee shop murmur, gentle keyboard taps",
    ),
    VisualArchetype(
        keywords=("time", "procrastin", "habit", "balance", "stress", "health", "confidence", "mind", "self"),
        character_anchor="a cute thoughtful 2D anime young adult with clean natural face (no nose ring, no facial piercings) in a cozy cream knit sweater inside a warm sunlit minimalist home studio with a notebook and ceramic mug",
        environment="warm sunlit 2D anime minimalist desk and peaceful balcony overlooking a leafy street",
        ambient_audio="gentle clock tick, soft breeze outside window, calm lo-fi room tone",
    ),
    VisualArchetype(
        keywords=("nature", "eco", "net-zero", "climate", "environment", "universe", "colour"),
        character_anchor="a cute expressive 2D anime young explorer with clean natural face (no nose ring, no facial piercings) wearing an olive earth-tone jacket over a cream tee amidst crisp golden morning sunlight",
        environment="lush painterly 2D anime green park, sunlit botanical greenhouse, and wide golden sky",
        ambient_audio="soft morning birdsong, light wind rustling leaves",
    ),
    VisualArchetype(
        keywords=("ai", "it", "tech", "data", "digital", "social", "media", "future", "modern"),
        character_anchor="a cute curious 2D anime young tech designer with clean natural face (no nose ring, no facial piercings) wearing a soft slate-blue cardigan in a sleek contemporary studio lit by warm desk lamp and soft blue twilight glow",
        environment="modern 2D anime design studio with warm twilight city bokeh lights through tall windows",
        ambient_audio="subtle ambient studio hum, gentle rain on glass",
    ),
    VisualArchetype(
        keywords=("art", "culture", "global", "travel", "study", "debate", "presentation", "communication", "selling", "advertising", "stock", "wealth", "crime"),
        character_anchor="a cute warm 2D anime young adult with clean natural face (no nose ring, no facial piercings) wearing a camel trench coat over a cream sweater walking through a vibrant sunlit city gallery and cozy café terrace",
        environment="painterly 2D anime sunlit urban street, modern library, and warm café terrace",
        ambient_audio="gentle city street ambience, soft café background murmur",
    ),
)


def _select_archetype(vocab: EnrichedVocabItem) -> VisualArchetype:
    haystack = f"{vocab.topic} {vocab.journey_title} {vocab.source} {vocab.example}".lower()
    for archetype in VISUAL_ARCHETYPES:
        if any(kw in haystack for kw in archetype.keywords):
            return archetype
    return VISUAL_ARCHETYPES[0]


def _capitalize_word(word: str) -> str:
    if not word:
        return word
    return word[0].upper() + word[1:]


def shorten_definition_for_recap(definition_en: str) -> str:
    """Ports shortenDefinitionForRecap (14-word cap + DANGLING_END_WORDS stripping)."""
    cleaned = re.sub(r"\.$", "", definition_en.strip())
    first_clause = cleaned.split(";")[0].strip() if ";" in cleaned else cleaned
    words = first_clause.split()
    if len(words) <= 14:
        return first_clause
    sliced = words[:14]
    while len(sliced) > 5 and re.sub(r",+$", "", sliced[-1]).lower() in DANGLING_END_WORDS:
        sliced.pop()
    return re.sub(r"[,;:\-]+$", "", " ".join(sliced)).strip()


def _sanitize_hashtag(text: str) -> str:
    normalized = unicodedata.normalize("NFD", text)
    stripped = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    alnum = re.sub(r"[^a-zA-Z0-9]+", "", stripped).lower()
    return f"#{alnum}" if alnum else ""


def build_youtube_metadata(vocab: EnrichedVocabItem, playlist_prefix: str) -> YouTubeMetadata:
    display_word = _capitalize_word(vocab.word)
    title = f'What does "{display_word}" mean? {vocab.level} English Vocabulary in 20s #shorts'
    if len(title) > 100:
        title = f"{display_word} ({vocab.level}) — 20s English Vocabulary #shorts"[:100]

    topic_tag = _sanitize_hashtag(vocab.topic)
    word_tag = _sanitize_hashtag(vocab.word)
    raw_hashtags = [
        "#shorts",
        "#hoctienganh",
        "#tuvungtienganh",
        "#learnenglish",
        f"#english{vocab.level.lower()}",
        "#ielts",
        topic_tag,
        word_tag,
    ]
    hashtags: list[str] = []
    for tag in raw_hashtags:
        if tag and tag not in hashtags:
            hashtags.append(tag)

    description = "\n".join(
        [
            f"✨ Từ vựng hôm nay ({vocab.level}): {display_word} {vocab.ipa} ({vocab.part_of_speech})",
            f"🇻🇳 Nghĩa: {vocab.meaning_vi}",
            f"📖 Định nghĩa: {vocab.definition_en}",
            "",
            "💬 Ví dụ thực tế:",
            f'EN: "{vocab.example}"',
            f'VI: "{vocab.example_vi}"',
            "",
            f"💡 Mẹo dùng nhanh: {vocab.usage_tip}",
            f"📚 Chủ đề: {vocab.topic}",
            "",
            "Lưu video lại để ôn tập mỗi ngày nhé!",
            " ".join(hashtags),
        ]
    )

    tags = [
        "hoc tieng anh",
        "tu vung tieng anh",
        "learn english",
        "english vocabulary",
        "youtube shorts",
        f"english {vocab.level}",
        vocab.word.lower(),
        vocab.topic.lower(),
    ]

    return YouTubeMetadata(
        title=title,
        description=description,
        tags=tags,
        playlistName=f"{playlist_prefix} {vocab.level}",
        madeForKids=False,
        alteredContent=True,
        language="vi-EN",
    )


def build_template_storyboard(
    vocab: EnrichedVocabItem,
    playlist_prefix: str = "English Shorts",
) -> Storyboard:
    palette = THEME_PALETTES.get(vocab.theme, THEME_PALETTES["indigo"])
    archetype = _select_archetype(vocab)
    short_def = shorten_definition_for_recap(vocab.definition_en)
    clean_example = vocab.example.strip()

    scenes = [
        ScenePlan(
            sceneIndex=1,
            role="hook",
            timelineStartSec=0,
            timelineEndSec=6.5,
            clipTrimDurationSec=6.8,
            ttsStartSec=0.4,
            ttsMaxDurationSec=5.5,
            ttsText=f"{vocab.word}. ... {vocab.word}.",
            flowPrompt=" ".join(
                [
                    f"Scene 1 (Opening Hook): Medium close-up shot of {archetype.character_anchor}.",
                    f'Visual mood evokes the concept of "{vocab.word}" ({vocab.definition_en}) in the context of {vocab.topic}.',
                    "Slow gentle dolly-in camera movement, expressive natural body language, warm golden-hour rim lighting, shallow depth of field.",
                    NO_TEXT_NO_SPEECH_DIRECTIVE,
                ]
            ),
        ),
        ScenePlan(
            sceneIndex=2,
            role="example",
            timelineStartSec=6.5,
            timelineEndSec=14.0,
            clipTrimDurationSec=7.8,
            ttsStartSec=6.9,
            ttsMaxDurationSec=6.6,
            ttsText=clean_example,
            flowPrompt=" ".join(
                [
                    f"Scene 2 (Real-Life Context): Same character ({archetype.character_anchor}) in {archetype.environment}.",
                    f'Visual storytelling vividly depicting the moment: "{clean_example}".',
                    "Smooth cinematic tracking shot, authentic everyday gestures, rich natural textures, cohesive color grading matching Scene 1.",
                    NO_TEXT_NO_SPEECH_DIRECTIVE,
                ]
            ),
        ),
        ScenePlan(
            sceneIndex=3,
            role="tip",
            timelineStartSec=14.0,
            timelineEndSec=20.0,
            clipTrimDurationSec=6.0,
            ttsStartSec=14.4,
            ttsMaxDurationSec=5.1,
            ttsText=f"{vocab.word}. {short_def}.",
            flowPrompt=" ".join(
                [
                    f'Scene 3 (Resolution & Takeaway): Same character ({archetype.character_anchor}) in a calm, confident resolution moment related to {vocab.topic} and "{vocab.word}".',
                    "Warm uplifting sunlight, subtle slow camera pullback, peaceful satisfied expression, cinematic bokeh background.",
                    NO_TEXT_NO_SPEECH_DIRECTIVE,
                ]
            ),
        ),
    ]

    return Storyboard(
        vocabId=vocab.id,
        word=vocab.word,
        ipa=vocab.ipa,
        partOfSpeech=vocab.part_of_speech,
        meaningVi=vocab.meaning_vi,
        definitionEn=vocab.definition_en,
        example=clean_example,
        exampleVi=vocab.example_vi,
        usageTip=vocab.usage_tip,
        level=vocab.level,
        topic=vocab.topic,
        emoji=vocab.emoji,
        theme=vocab.theme,
        palette=palette,
        totalDurationSec=20,
        crossfadeSec=0.3,
        aspectRatio="9:16",
        promptSource="template",
        characterAnchor=archetype.character_anchor,
        scenes=scenes,
        youtube=build_youtube_metadata(vocab, playlist_prefix),
        createdAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


class _GeminiPromptsResponse(BaseModel):
    characterAnchor: str = Field(min_length=10)
    scene1Prompt: str = Field(min_length=30)
    scene2Prompt: str = Field(min_length=30)
    scene3Prompt: str = Field(min_length=30)


def enhance_storyboard_with_gemini(
    base: Storyboard,
    vocab: EnrichedVocabItem,
    *,
    api_key: str,
    model: str,
) -> Storyboard:
    if not api_key:
        return base

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        system_instruction = "\n".join(
            [
                "You are an award-winning 2D anime / webtoon short-film director crafting 3 cohesive visual prompts for vertical 9:16 vocabulary videos.",
                "Turn even abstract B2/C1 English vocabulary into concrete, relatable, visually unmistakable 2D animated human scenes (Studio Ghibli / modern webtoon aesthetic).",
                "Rules:",
                "1. Keep the EXACT same cute 2D animated character appearance, hairstyle, outfit colors, lighting, and cohesive visual world across all 3 scenes. Character must have a clean natural face (no nose ring, no septum ring, no facial piercings).",
                "2. Purely visual silent 2D animation storytelling. NEVER mention sounds, audio, music, spoken dialogue, talking to camera, speech bubbles, or on-screen text/subtitles/signs with words.",
                "3. Keep each prompt concise (45-85 words), painterly 2D anime / cartoon style with warm cel-shading, and framed for 9:16 vertical mobile screens.",
                '4. Return valid JSON matching: { "characterAnchor": string, "scene1Prompt": string, "scene2Prompt": string, "scene3Prompt": string }.',
            ]
        )

        user_prompt = json.dumps(
            {
                "word": vocab.word,
                "partOfSpeech": vocab.part_of_speech,
                "level": vocab.level,
                "topic": vocab.topic,
                "definitionEn": vocab.definition_en,
                "example": vocab.example,
                "storySetting": vocab.story_setting,
                "sceneRoles": {
                    "scene1": "Hook (0-6.5s): Eye-catching visual metaphor or relatable everyday moment introducing the concept.",
                    "scene2": f'Example (6.5-14s): Concrete action depicting "{vocab.example}".',
                    "scene3": "Takeaway (14-20s): Warm, memorable resolution shot reinforcing the word.",
                },
            }
        )

        try:
            response = client.models.generate_content(
                model=model,
                contents=user_prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    temperature=0.7,
                ),
            )
        except Exception as first_err:
            if "404" in str(first_err) and model != "gemini-3.5-flash-lite":
                response = client.models.generate_content(
                    model="gemini-3.5-flash-lite",
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        response_mime_type="application/json",
                        temperature=0.7,
                    ),
                )
            else:
                raise
        raw_text = (response.text or "").strip()
        if not raw_text:
            return base

        parsed = _GeminiPromptsResponse.model_validate_json(raw_text)

        def ensure_clean(prompt: str) -> str:
            lower = prompt.lower()
            if "no on-screen text" in lower and "9:16" in lower:
                return prompt.strip()
            return f"{prompt.strip()} {SAFETY_SUFFIX}"

        updated_scenes = [
            base.scenes[0].model_copy(update={"flow_prompt": ensure_clean(parsed.scene1Prompt)}),
            base.scenes[1].model_copy(update={"flow_prompt": ensure_clean(parsed.scene2Prompt)}),
            base.scenes[2].model_copy(update={"flow_prompt": ensure_clean(parsed.scene3Prompt)}),
        ]
        return base.model_copy(
            update={
                "prompt_source": "gemini",
                "character_anchor": parsed.characterAnchor,
                "scenes": updated_scenes,
            }
        )
    except (Exception, ValidationError) as err:
        print(f"[planner] Gemini prompt enhancement failed ({err}); falling back to template planner.")
        return base


def create_storyboard(
    vocab: EnrichedVocabItem,
    config: AppConfig,
    *,
    use_gemini: bool = True,
    visual_style: VisualStyleType | None = None,
) -> Storyboard:
    resolved_style = resolve_visual_style(
        visual_style or config.stickman_style,
        pipeline_format="vocab",
        provider=config.video_provider,
    )
    base = build_template_storyboard(vocab, config.youtube_playlist_prefix).model_copy(
        update={"visual_style": resolved_style}
    )
    if not (use_gemini and config.gemini_api_key):
        return base
    return enhance_storyboard_with_gemini(
        base,
        vocab,
        api_key=config.gemini_api_key,
        model=config.gemini_model,
    )


def format_prompts_txt(storyboard: Storyboard) -> str:
    lines = [
        "=== VOCAB SPOTLIGHT STORYBOARD (9:16, 20s) ===",
        f"Word: {storyboard.word} {storyboard.ipa} ({storyboard.part_of_speech}) [{storyboard.level}]",
        f"Meaning (VI): {storyboard.meaning_vi}",
        f"Example: {storyboard.example}",
        f"Prompt Source: {storyboard.prompt_source}",
        f"Character Anchor: {storyboard.character_anchor}",
        "",
    ]

    for scene in storyboard.scenes:
        lines.extend(
            [
                f"--- SCENE {scene.scene_index} ({scene.role.upper()} | {scene.timeline_start_sec}s - {scene.timeline_end_sec}s) ---",
                "[Google Flow Prompt]",
                scene.flow_prompt,
                "",
                f"[US Neural TTS @ {scene.tts_start_sec}s]",
                scene.tts_text,
                "",
            ]
        )

    lines.extend(
        [
            "--- YOUTUBE SHORTS METADATA ---",
            f"Title: {storyboard.youtube.title}",
            f"Playlist: {storyboard.youtube.playlist_name}",
            f"Made for Kids: {str(storyboard.youtube.made_for_kids).lower()}",
            f"Altered Content: {str(storyboard.youtube.altered_content).lower()}",
            "",
            storyboard.youtube.description,
            "",
        ]
    )
    return "\n".join(lines)


def save_storyboard_artifacts(storyboard: Storyboard, job_dir: Path) -> tuple[Path, Path, Path]:
    job_dir.mkdir(parents=True, exist_ok=True)
    storyboard_path = job_dir / "storyboard.json"
    prompts_path = job_dir / "prompts.txt"
    metadata_path = job_dir / "metadata.json"

    storyboard_path.write_text(
        json.dumps(storyboard.to_camel_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    prompts_path.write_text(format_prompts_txt(storyboard), encoding="utf-8")
    metadata_path.write_text(
        json.dumps(storyboard.youtube.to_camel_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return storyboard_path, prompts_path, metadata_path
