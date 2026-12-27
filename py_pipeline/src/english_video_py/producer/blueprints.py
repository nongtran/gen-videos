from __future__ import annotations

import json
import re
from dataclasses import dataclass, replace
from pathlib import Path

from english_video_py.config import AppConfig
from english_video_py.conversation_planner import VOICE_CAST_PAIRS, VoiceCastPair
from english_video_py.media.prompt_builder import compute_base_seed
from english_video_py.models import (
    CEFRLevel,
    JourneyTheme,
    NarrativeMode,
    OverlayStyleType,
    SpeakerProfile,
    ThemePalette,
    VisualStyleType,
)
from english_video_py.planner import THEME_PALETTES


@dataclass(frozen=True)
class NarratorVoicePreset:
    name: str
    gender: str  # "female" | "male"
    kokoro: str
    edge: str
    gemini: str
    mac: str
    accent: str


MONOLOGUE_VOICES: dict[str, tuple[NarratorVoicePreset, ...]] = {
    "warm-reflective": (
        NarratorVoicePreset(
            name="Narrator",
            gender="male",
            kokoro="am_michael",
            edge="en-US-AndrewMultilingualNeural",
            gemini="Charon",
            mac="Daniel",
            accent="#F59E0B",
        ),
        NarratorVoicePreset(
            name="Narrator",
            gender="female",
            kokoro="af_heart",
            edge="en-US-AvaMultilingualNeural",
            gemini="Kore",
            mac="Samantha",
            accent="#C084FC",
        ),
    ),
    "conversational": (
        NarratorVoicePreset(
            name="Maya",
            gender="female",
            kokoro="af_heart",
            edge="en-US-AvaMultilingualNeural",
            gemini="Kore",
            mac="Samantha",
            accent="#38BDF8",
        ),
        NarratorVoicePreset(
            name="Alex",
            gender="male",
            kokoro="am_michael",
            edge="en-US-AndrewMultilingualNeural",
            gemini="Puck",
            mac="Daniel",
            accent="#FBBF24",
        ),
    ),
    "pro-confident": (
        NarratorVoicePreset(
            name="Elena",
            gender="female",
            kokoro="af_nova",
            edge="en-US-JennyNeural",
            gemini="Leda",
            mac="Samantha",
            accent="#818CF8",
        ),
        NarratorVoicePreset(
            name="Liam",
            gender="male",
            kokoro="am_adam",
            edge="en-US-GuyNeural",
            gemini="Fenrir",
            mac="Daniel",
            accent="#38BDF8",
        ),
    ),
    "punchy-comedy": (
        NarratorVoicePreset(
            name="Chloe",
            gender="female",
            kokoro="af_bella",
            edge="en-US-EmmaMultilingualNeural",
            gemini="Aoede",
            mac="Samantha",
            accent="#FB7185",
        ),
        NarratorVoicePreset(
            name="Noah",
            gender="male",
            kokoro="am_fenrir",
            edge="en-US-BrianMultilingualNeural",
            gemini="Puck",
            mac="Daniel",
            accent="#FBBF24",
        ),
    ),
}


@dataclass(frozen=True)
class GenreBlueprint:
    slug: str
    label_en: str
    label_vi: str
    emoji: str
    description: str
    default_mode: NarrativeMode
    default_level: CEFRLevel
    overlay_style: OverlayStyleType
    theme: JourneyTheme
    default_tts_speed: float
    beat_gap_sec: float
    outro_gap_sec: float
    ambient_volume: float
    playlist_name: str
    voice_preset_key: str
    dialogue_pair_index: int
    still_photo_directive: str
    default_hashtags: tuple[str, ...]
    keywords: tuple[str, ...]
    writer_rules: str
    default_cta_text: str
    default_stickman_style: VisualStyleType = "b2-colorful"


BUILTIN_GENRE_BLUEPRINTS: dict[str, GenreBlueprint] = {
    "daily-life": GenreBlueprint(
        slug="daily-life",
        label_en="Daily Life English",
        label_vi="Đời sống tiếng Anh",
        emoji="☕",
        description="Relatable everyday English moments (cafe, errands, friends, weekend plans) with 2-3 natural expressions.",
        default_mode="dialogue",
        default_level="B1",
        overlay_style="learning-card",
        theme="amber",
        default_tts_speed=0.94,
        beat_gap_sec=0.36,
        outro_gap_sec=0.45,
        ambient_volume=0.14,
        playlist_name="Daily Life English",
        voice_preset_key="conversational",
        dialogue_pair_index=0,
        still_photo_directive=(
            "Cute modern 2D cartoon / slice-of-life anime illustration, clean expressive linework, warm pastel cel-shading, Studio Ghibli and modern webtoon aesthetic, "
            "vertical 9:16 portrait composition, adorable charming young adult character(s) with cute expressive 2D faces (clean natural look, no nose rings, no facial piercings), "
            "positioned in the upper-middle third with clean uncluttered negative space at top 15% and bottom 35% for captions, "
            "warm sunlit cozy everyday atmosphere, zero text, no signs, no speech bubbles, no logos, no watermarks."
        ),
        default_hashtags=(
            "#shorts",
            "#dailylifeenglish",
            "#hoctienganh",
            "#tienganhgiaotiep",
            "#englishspeaking",
            "#learnenglish",
        ),
        keywords=(
            "daily",
            "life",
            "đời sống",
            "hàng ngày",
            "cà phê",
            "coffee",
            "quán ăn",
            "siêu thị",
            "bạn bè",
            "cuối tuần",
            "weekend",
            "shopping",
            "hàng xóm",
            "neighbor",
            "gym",
            "du lịch",
            "travel",
        ),
        writer_rules=(
            "Write a warm, authentic everyday English moment that viewers immediately recognize from real life. "
            "Weave in 2 to 3 natural, high-frequency spoken phrases/idioms (NOT textbook-stiff English) and explain them in keyPhrases. "
            "Start Beat 1 right in the middle of the situation—no 'Hi, how are you? I am fine.' filler."
        ),
        default_cta_text="Lưu video để dùng ngay cụm từ này trong giao tiếp hàng ngày!",
        default_stickman_style="b2-colorful",
    ),
    "worklife": GenreBlueprint(
        slug="worklife",
        label_en="Worklife English",
        label_vi="Tiếng Anh công sở",
        emoji="💼",
        description="Practical workplace English: meetings, deadlines, pushing back politely, Slack/email tone, and office dynamics.",
        default_mode="dialogue",
        default_level="B2",
        overlay_style="learning-card",
        theme="indigo",
        default_tts_speed=0.94,
        beat_gap_sec=0.36,
        outro_gap_sec=0.45,
        ambient_volume=0.13,
        playlist_name="Worklife English",
        voice_preset_key="pro-confident",
        dialogue_pair_index=2,
        still_photo_directive=(
            "Crisp modern 2D cartoon / contemporary webtoon office illustration, clean sleek line art, soft warm cel-shading, vibrant editorial illustration style, "
            "vertical 9:16 portrait framing, cute friendly polished young professional 2D character(s) with warm expressive faces (no nose rings, no facial piercings), "
            "in the upper-middle third with clean negative space at top 15% and bottom 35% for subtitles, "
            "bright sunlit modern office background, zero text, no laptop screen text, no speech bubbles, no logos, no watermarks."
        ),
        default_hashtags=(
            "#shorts",
            "#worklifeenglish",
            "#businessenglish",
            "#tienganhcongso",
            "#hoctienganh",
            "#officeenglish",
        ),
        keywords=(
            "work",
            "worklife",
            "công sở",
            "văn phòng",
            "office",
            "sếp",
            "boss",
            "manager",
            "meeting",
            "họp",
            "deadline",
            "phỏng vấn",
            "interview",
            "email",
            "slack",
            "đồng nghiệp",
            "coworker",
            "remote",
            "wfh",
            "lương",
            "salary",
            "task",
            "project",
        ),
        writer_rules=(
            "Write a sharp, realistic workplace interaction or career tip that solves a real office headache "
            "(e.g., setting boundaries, pushing back politely, handling sudden scope creep, speaking up in meetings). "
            "Highlight 2 to 3 polished, native-sounding corporate/worklife phrases in keyPhrases that Vietnamese professionals can use tomorrow."
        ),
        default_cta_text="Lưu lại để áp dụng ngay trong buổi họp / email tuần này!",
        default_stickman_style="b2-colorful",
    ),
    "funny": GenreBlueprint(
        slug="funny",
        label_en="Funny English",
        label_vi="Tiếng Anh hài hước",
        emoji="😂",
        description="Punchy observational comedy, awkward relatable moments, dry sarcasm, and crisp plot twists in natural English.",
        default_mode="dialogue",
        default_level="B1",
        overlay_style="punchy-comedy",
        theme="rose",
        default_tts_speed=1.00,
        beat_gap_sec=0.26,
        outro_gap_sec=0.38,
        ambient_volume=0.12,
        playlist_name="Funny English",
        voice_preset_key="punchy-comedy",
        dialogue_pair_index=1,
        still_photo_directive=(
            "Vibrant expressive 2D cartoon comedy illustration, modern stylized 2D animation / webtoon art style, crisp clean linework, lively cel-shading and rich pop colors, "
            "vertical 9:16 framing, super cute charming 2D character(s) with clean faces (no nose rings, no facial piercings) and hilarious animated comedic facial expressions "
            "in the upper-middle third with clean negative space at top 15% and bottom 35%, "
            "zero text, no comic speech bubbles, no sound-effect letters, no captions, no logos, no watermarks."
        ),
        default_hashtags=(
            "#shorts",
            "#funnyenglish",
            "#englishcomedy",
            "#relatable",
            "#hoctienganhquaVIDEO",
            "#hoctienganh",
        ),
        keywords=(
            "funny",
            "hài",
            "hài hước",
            "comedy",
            "joke",
            "meme",
            "cười",
            "twist",
            "sarcasm",
            "awkward",
            "oái oăm",
            "thứ 2",
            "monday",
            "lười",
            "procrastinate",
            "skit",
            "cà khịa",
        ),
        writer_rules=(
            "Write a genuinely funny, fast-paced short comedy bit (setup -> escalation -> unexpected punchline/twist). "
            "Keep lines snappy (6-14 words). Put a crisp badgeText like 'WAIT FOR IT' or 'PLOT TWIST' and pauseBeforeSec=0.45 on the punchline beat! "
            "Translate textVi with witty, natural Vietnamese comedic rhythm (never stiff literal translation). "
            "End with a playful CTA instead of a textbook vocabulary recap."
        ),
        default_cta_text="Tag đứa bạn y hệt tình huống này vào đây! 😂",
        default_stickman_style="b1-minimal",
    ),
    "philosophy": GenreBlueprint(
        slug="philosophy",
        label_en="Life Philosophy",
        label_vi="Triết lý cuộc sống",
        emoji="🌙",
        description="Thought-provoking reflections on life, quiet growth, resilience, mindfulness, and stoic wisdom with cinematic pacing.",
        default_mode="monologue",
        default_level="B2",
        overlay_style="cinematic-philosophy",
        theme="violet",
        default_tts_speed=0.84,
        beat_gap_sec=0.58,
        outro_gap_sec=0.65,
        ambient_volume=0.18,
        playlist_name="Life Philosophy English",
        voice_preset_key="warm-reflective",
        dialogue_pair_index=0,
        still_photo_directive=(
            "Painterly 2D anime-film illustration, luminous Makoto Shinkai and Studio Ghibli inspired cinematic 2D art style, warm golden-hour twilight sky and atmospheric soft lighting, "
            "vertical 9:16 portrait composition, serene cute 2D illustrated character (clean face, no facial piercings) or poetic silhouette "
            "in the upper-middle third with generous calm negative space at top 18% and bottom 36% for minimalist typography, "
            "hand-painted dreamy background textures, deep contemplative mood, zero text, no quotes on image, no logos, no watermarks."
        ),
        default_hashtags=(
            "#shorts",
            "#lifephilosophy",
            "#englishquotes",
            "#mindset",
            "#trietlycuocsong",
            "#hoctienganh",
        ),
        keywords=(
            "philosophy",
            "triết lý",
            "ý nghĩa",
            "cuộc sống",
            "chiêm nghiệm",
            "stoic",
            "mindful",
            "kiên nhẫn",
            "patience",
            "growth",
            "trưởng thành",
            "hạnh phúc",
            "happiness",
            "buông bỏ",
            "let go",
            "quote",
            "chữa lành",
            "healing",
            "wisdom",
            "tĩnh lặng",
            "silence",
        ),
        writer_rules=(
            "Write a deeply resonant, poetic yet crystal-clear philosophical reflection in natural English (5 to 7 measured beats). "
            "Open with a quiet, arresting perspective shift in Beat 1. Build smoothly toward one unforgettable closing insight (Hero Quote) placed in outroBodyEn + outroBodyVi. "
            "Use pauseBeforeSec=0.45 before the turning-point beat. Avoid cliché motivational fluff; favor grounded, memorable metaphors and graceful Vietnamese translations."
        ),
        default_cta_text="Lưu lại cho những ngày bạn cần một khoảng lặng.",
        default_stickman_style="b10-slice-of-life",
    ),
}


def normalize_genre_slug(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", raw.strip().lower()).strip("-")
    aliases = {
        "daily": "daily-life",
        "dailylife": "daily-life",
        "doi-song": "daily-life",
        "life": "daily-life",
        "work": "worklife",
        "work-life": "worklife",
        "office": "worklife",
        "cong-so": "worklife",
        "comedy": "funny",
        "humor": "funny",
        "hai": "funny",
        "hai-huoc": "funny",
        "triet-ly": "philosophy",
        "mindset": "philosophy",
        "wisdom": "philosophy",
        "quotes": "philosophy",
    }
    return aliases.get(slug, slug)


def load_genre_registry(config_path: Path | None = None) -> dict[str, GenreBlueprint]:
    """Loads built-in genre blueprints and merges any user-defined overrides/extensions from JSON."""
    registry: dict[str, GenreBlueprint] = dict(BUILTIN_GENRE_BLUEPRINTS)
    if not config_path or not config_path.exists():
        return registry

    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
    except Exception as err:
        print(f"[producer] Warning: could not parse {config_path} ({err}); using built-in genres only.")
        return registry

    genres_obj = raw.get("genres") if isinstance(raw, dict) else None
    if not isinstance(genres_obj, dict):
        return registry

    for raw_slug, spec in genres_obj.items():
        if not isinstance(spec, dict):
            continue
        slug = normalize_genre_slug(str(raw_slug))
        if not slug:
            continue

        base = registry.get(slug)
        if base is not None:
            # Partial override of existing built-in genre
            updates: dict[str, object] = {}
            field_map = {
                "labelEn": "label_en",
                "labelVi": "label_vi",
                "emoji": "emoji",
                "description": "description",
                "defaultMode": "default_mode",
                "defaultLevel": "default_level",
                "overlayStyle": "overlay_style",
                "theme": "theme",
                "defaultTtsSpeed": "default_tts_speed",
                "beatGapSec": "beat_gap_sec",
                "outroGapSec": "outro_gap_sec",
                "ambientVolume": "ambient_volume",
                "playlistName": "playlist_name",
                "voicePresetKey": "voice_preset_key",
                "dialoguePairIndex": "dialogue_pair_index",
                "stillPhotoDirective": "still_photo_directive",
                "writerRules": "writer_rules",
                "defaultCtaText": "default_cta_text",
                "stickmanStyle": "default_stickman_style",
            }
            for camel, snake in field_map.items():
                if camel in spec and spec[camel] is not None:
                    updates[snake] = spec[camel]
            if isinstance(spec.get("defaultHashtags"), list):
                updates["default_hashtags"] = tuple(str(x) for x in spec["defaultHashtags"])
            if isinstance(spec.get("keywords"), list):
                updates["keywords"] = tuple(str(x) for x in spec["keywords"])
            registry[slug] = replace(base, **updates)  # type: ignore[arg-type]
        else:
            # Brand new custom genre inheriting sensible defaults from daily-life
            fallback = BUILTIN_GENRE_BLUEPRINTS["daily-life"]
            overlay_style = spec.get("overlayStyle", fallback.overlay_style)
            if overlay_style not in ("learning-card", "punchy-comedy", "cinematic-philosophy"):
                overlay_style = fallback.overlay_style
            theme = spec.get("theme", fallback.theme)
            if theme not in THEME_PALETTES:
                theme = fallback.theme
            default_mode = spec.get("defaultMode", "monologue")
            if default_mode not in ("monologue", "dialogue"):
                default_mode = "monologue"
            default_level = spec.get("defaultLevel", "B1")
            if default_level not in ("A1", "A2", "B1", "B2", "C1"):
                default_level = "B1"

            label_en = str(spec.get("labelEn") or slug.replace("-", " ").title())
            registry[slug] = GenreBlueprint(
                slug=slug,
                label_en=label_en,
                label_vi=str(spec.get("labelVi") or label_en),
                emoji=str(spec.get("emoji") or "🎬"),
                description=str(spec.get("description") or f"Custom English video genre: {label_en}"),
                default_mode=default_mode,  # type: ignore[arg-type]
                default_level=default_level,  # type: ignore[arg-type]
                overlay_style=overlay_style,  # type: ignore[arg-type]
                theme=theme,  # type: ignore[arg-type]
                default_tts_speed=float(spec.get("defaultTtsSpeed", fallback.default_tts_speed)),
                beat_gap_sec=float(spec.get("beatGapSec", fallback.beat_gap_sec)),
                outro_gap_sec=float(spec.get("outroGapSec", fallback.outro_gap_sec)),
                ambient_volume=float(spec.get("ambientVolume", fallback.ambient_volume)),
                playlist_name=str(spec.get("playlistName") or label_en),
                voice_preset_key=str(spec.get("voicePresetKey") or "conversational"),
                dialogue_pair_index=int(spec.get("dialoguePairIndex", 0)) % len(VOICE_CAST_PAIRS),
                still_photo_directive=str(
                    spec.get("stillPhotoDirective") or fallback.still_photo_directive
                ),
                default_hashtags=tuple(
                    str(x) for x in (spec.get("defaultHashtags") or fallback.default_hashtags)
                ),
                keywords=tuple(str(x) for x in (spec.get("keywords") or (slug,))),
                writer_rules=str(spec.get("writerRules") or fallback.writer_rules),
                default_cta_text=str(spec.get("defaultCtaText") or fallback.default_cta_text),
                default_stickman_style=spec.get("stickmanStyle") or fallback.default_stickman_style,  # type: ignore[arg-type]
            )

    return registry


def get_genre_blueprint(
    genre: str,
    registry: dict[str, GenreBlueprint] | None = None,
) -> GenreBlueprint:
    reg = registry if registry is not None else BUILTIN_GENRE_BLUEPRINTS
    slug = normalize_genre_slug(genre)
    if slug not in reg:
        available = ", ".join(sorted(reg.keys()))
        raise ValueError(f'Unknown video genre "{genre}". Available genres: {available}')
    return reg[slug]


def infer_genre_from_context(
    context: str,
    registry: dict[str, GenreBlueprint] | None = None,
) -> str:
    reg = registry if registry is not None else BUILTIN_GENRE_BLUEPRINTS
    lower = context.lower()
    best_slug = "daily-life"
    best_score = 0
    for slug, bp in reg.items():
        score = sum(1 for kw in bp.keywords if kw.lower() in lower)
        if score > best_score:
            best_score = score
            best_slug = slug
    return best_slug


_DIALOGUE_CUES = (
    "hội thoại",
    "đối thoại",
    "2 người",
    "hai người",
    "skit",
    "dialogue",
    "conversation",
    "chatting",
    "with boss",
    "with manager",
    "with a friend",
    "với sếp",
    "với đồng nghiệp",
    "với bạn",
    "hỏi và trả lời",
    "coworker",
    "barista",
)

_MONOLOGUE_CUES = (
    "độc thoại",
    "monologue",
    "narrator",
    "storytime",
    "pov",
    "quote",
    "triết lý",
    "chiêm nghiệm",
    "bài học cuộc sống",
    "reflection",
    "solo",
    "1 giọng",
    "một giọng",
)


def resolve_narrative_mode(
    blueprint: GenreBlueprint,
    requested_mode: str | None,
    context: str = "",
) -> NarrativeMode:
    if requested_mode in ("monologue", "dialogue"):
        return requested_mode  # type: ignore[return-value]
    lower = context.lower()
    dialogue_hits = sum(1 for cue in _DIALOGUE_CUES if cue in lower)
    monologue_hits = sum(1 for cue in _MONOLOGUE_CUES if cue in lower)
    if dialogue_hits > monologue_hits:
        return "dialogue"
    if monologue_hits > dialogue_hits:
        return "monologue"
    return blueprint.default_mode


def get_palette_for_blueprint(blueprint: GenreBlueprint) -> ThemePalette:
    return THEME_PALETTES.get(blueprint.theme, THEME_PALETTES["indigo"])


def select_speakers_for_producer(
    *,
    blueprint: GenreBlueprint,
    mode: NarrativeMode,
    seed_key: str,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
) -> list[SpeakerProfile]:
    seed = compute_base_seed(seed_key)

    if mode == "monologue":
        presets = MONOLOGUE_VOICES.get(blueprint.voice_preset_key, MONOLOGUE_VOICES["conversational"])
        preset = presets[seed % len(presets)]
        kokoro = (voice_a_override or preset.kokoro).strip()
        edge = (
            voice_a_override.strip()
            if voice_a_override and "-" in voice_a_override
            else preset.edge
        )
        return [
            SpeakerProfile(
                id="N",
                name=preset.name,
                gender=preset.gender,  # type: ignore[arg-type]
                role="Narrator",
                accentColor=preset.accent,
                voiceKokoro=kokoro,
                voiceEdge=edge,
                voiceGemini=preset.gemini,
                voiceMac=preset.mac,
            )
        ]

    # Dialogue: rotate deterministically starting from the genre's signature pair
    pair_idx = (blueprint.dialogue_pair_index + (seed % len(VOICE_CAST_PAIRS))) % len(
        VOICE_CAST_PAIRS
    )
    pair: VoiceCastPair = VOICE_CAST_PAIRS[pair_idx]
    a_kokoro = (voice_a_override or pair.female_kokoro).strip()
    b_kokoro = (voice_b_override or pair.male_kokoro).strip()
    a_edge = (
        voice_a_override.strip()
        if voice_a_override and "-" in voice_a_override
        else pair.female_edge
    )
    b_edge = (
        voice_b_override.strip()
        if voice_b_override and "-" in voice_b_override
        else pair.male_edge
    )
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
            voiceMac="Samantha",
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
            voiceMac="Daniel",
        ),
    ]


def resolve_ambient_audio_for_genre(genre: str, config: AppConfig) -> str | None:
    """Resolves genre-specific ambient track: .env PROD_AMBIENT_<GENRE> -> assets/ambient/<genre>.* -> AMBIENT_AUDIO_PATH."""
    slug = normalize_genre_slug(genre)

    env_track = config.prod_ambient_by_genre.get(slug)
    if env_track and Path(env_track).exists():
        return env_track

    if config.ambient_assets_dir.exists():
        for ext in ("mp3", "wav", "m4a"):
            candidate = config.ambient_assets_dir / f"{slug}.{ext}"
            if candidate.exists():
                return str(candidate)

    if config.ambient_audio_path and Path(config.ambient_audio_path).exists():
        return config.ambient_audio_path

    return None
