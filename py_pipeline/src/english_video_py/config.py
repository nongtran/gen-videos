from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv

from english_video_py.models import (
    ClipProviderType,
    ComposeModeType,
    StickmanBgMode,
    VideoEncoderType,
    VisualStyleType,
)

LocalImageModel = Literal["z-image-turbo", "schnell"]
LocalRefImageMode = Literal["auto", "kontext", "off"]
TtsProviderType = Literal["auto", "kokoro", "edge", "gemini", "macos"]
KokoroDtype = Literal["fp32", "fp16", "q8", "q4", "q4f16"]

# Root of the english-video repository (parent of py_pipeline/)
PY_PACKAGE_DIR = Path(__file__).resolve().parent
PY_PIPELINE_ROOT = PY_PACKAGE_DIR.parent.parent
PROJECT_ROOT = PY_PIPELINE_ROOT.parent


@dataclass
class AppConfig:
    resources_dir: Path
    output_dir: Path
    gemini_api_key: str
    gemini_model: str
    video_provider: ClipProviderType
    local_image_model: LocalImageModel
    local_image_quantize: int
    local_image_steps: int
    local_image_width: int
    local_image_height: int
    gemini_image_model: str
    ambient_audio_path: str
    tts_provider: TtsProviderType
    tts_kokoro_voice: str
    tts_kokoro_dtype: KokoroDtype
    tts_speed: float
    tts_voice: str
    tts_mac_voice: str
    tts_mac_wpm: int
    tts_rate: str
    youtube_playlist_prefix: str
    video_encoder: VideoEncoderType = "videotoolbox"
    compose_mode: ComposeModeType = "standard"
    parallel_stages: bool = True
    conv_group_size: int = 4
    conv_tts_speed: float = 0.94
    conv_voice_a_kokoro: str = ""
    conv_voice_b_kokoro: str = ""
    conv_voice_a_edge: str = ""
    conv_voice_b_edge: str = ""
    conv_voice_a_mac: str = "Samantha"
    conv_voice_b_mac: str = "Daniel"
    conv_playlist_prefix: str = "Daily Conversation"
    producer_genres_config_path: Path = field(
        default_factory=lambda: PROJECT_ROOT / "config" / "producer-genres.json"
    )
    ambient_assets_dir: Path = field(default_factory=lambda: PROJECT_ROOT / "assets" / "ambient")
    prod_ambient_by_genre: dict[str, str] = field(default_factory=dict)
    prod_playlist_prefix: str = ""
    local_ref_image_mode: LocalRefImageMode = "auto"
    local_ref_image_steps: int = 8
    local_ref_image_guidance: float = 2.5
    local_ref_image_width: int = 576
    local_ref_image_height: int = 1024
    stickman_style: VisualStyleType = "auto"
    stickman_bg_mode: StickmanBgMode = "procedural"
    stickman_sfx_enabled: bool = True
    stickman_fps: int = 30
    sfx_assets_dir: Path = field(default_factory=lambda: PROJECT_ROOT / "assets" / "sfx")


def _resolve_maybe_relative(value: str | None, fallback: str) -> Path:
    raw = (value or "").strip() or fallback
    p = Path(raw)
    return p if p.is_absolute() else (PROJECT_ROOT / p).resolve()


def _resolve_optional_path(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    p = Path(raw)
    return str(p if p.is_absolute() else (PROJECT_ROOT / p).resolve())


def parse_tts_provider(raw: str | None) -> TtsProviderType:
    v = (raw or "auto").strip().lower()
    if v in ("kokoro", "edge", "gemini", "macos"):
        return v  # type: ignore[return-value]
    return "auto"


def parse_kokoro_dtype(raw: str | None) -> KokoroDtype:
    v = (raw or "q8").strip().lower()
    if v in ("fp32", "fp16", "q8", "q4", "q4f16"):
        return v  # type: ignore[return-value]
    return "q8"


def parse_tts_speed(raw: str | None, fallback: float = 0.88) -> float:
    try:
        n = float(raw) if raw is not None and raw.strip() != "" else fallback
    except ValueError:
        return fallback
    return round(min(1.5, max(0.5, n)), 2)


def parse_video_provider(raw: str | None) -> ClipProviderType:
    v = (raw or "stickman").strip().lower()
    if v in ("stickman", "stick", "stick-man"):
        return "stickman"
    if v in ("local-image", "local"):
        return "local-image"
    if v in ("gemini-image", "gemini"):
        return "gemini-image"
    if v in ("google-flow", "flow"):
        return "google-flow"
    if v == "mock":
        return "mock"
    raise ValueError(
        f'Invalid video provider "{raw}". Allowed: stickman, local-image, gemini-image, flow (or google-flow), mock.'
    )


def parse_visual_style(raw: str | None) -> VisualStyleType:
    v = (raw or "auto").strip().lower()
    aliases: dict[str, VisualStyleType] = {
        "auto": "auto",
        "2d": "2d-animation",
        "2d-animation": "2d-animation",
        "2d-anime": "2d-animation",
        "anime": "2d-animation",
        "cartoon": "2d-animation",
        "webtoon": "2d-animation",
        "b1": "b1-minimal",
        "b1-minimal": "b1-minimal",
        "minimal": "b1-minimal",
        "b2": "b2-colorful",
        "b2-colorful": "b2-colorful",
        "colorful": "b2-colorful",
        "b9": "b9-whiteboard",
        "b9-whiteboard": "b9-whiteboard",
        "whiteboard": "b9-whiteboard",
        "b10": "b10-slice-of-life",
        "b10-slice-of-life": "b10-slice-of-life",
        "slice-of-life": "b10-slice-of-life",
        "philosophy": "b10-slice-of-life",
        "a1": "a1-classic",
        "a1-classic": "a1-classic",
        "a4": "a4-cozy",
        "a4-cozy": "a4-cozy",
        "cozy": "a4-cozy",
        "photo": "photo",
        "photorealistic": "photo",
    }
    if v in aliases:
        return aliases[v]
    raise ValueError(
        f'Invalid visual style "{raw}". Allowed: auto, b1-minimal, b2-colorful, b9-whiteboard, b10-slice-of-life, a1-classic, a4-cozy, photo.'
    )


def parse_stickman_bg_mode(raw: str | None) -> StickmanBgMode:
    v = (raw or "procedural").strip().lower()
    if v in ("ai-plate", "ai", "plate", "hybrid"):
        return "ai-plate"
    return "procedural"


def parse_local_image_model(raw: str | None) -> LocalImageModel:
    v = (raw or "z-image-turbo").strip().lower()
    if v in ("schnell", "flux-schnell"):
        return "schnell"
    return "z-image-turbo"


def parse_local_ref_image_mode(raw: str | None) -> LocalRefImageMode:
    v = (raw or "auto").strip().lower()
    if v in ("off", "false", "0", "none", "disabled"):
        return "off"
    if v in ("kontext", "flux-kontext"):
        return "kontext"
    return "auto"


def _parse_positive_float(raw: str | None, fallback: float) -> float:
    try:
        n = float(raw or "")
        return n if n > 0 else fallback
    except ValueError:
        return fallback


def parse_video_encoder(raw: str | None) -> VideoEncoderType:
    v = (raw or "videotoolbox").strip().lower()
    if v in ("libx264", "x264", "cpu", "sw"):
        return "libx264"
    return "videotoolbox"


def parse_compose_mode(raw: str | None) -> ComposeModeType:
    v = (raw or "standard").strip().lower()
    if v in ("single-pass", "singlepass", "direct"):
        return "single-pass"
    return "standard"


def _parse_positive_int(raw: str | None, fallback: int) -> int:
    try:
        n = int(raw or "")
        return n if n > 0 else fallback
    except ValueError:
        return fallback


def parse_conv_group_size(raw: str | None, fallback: int = 4) -> int:
    n = _parse_positive_int(raw, fallback)
    return max(3, min(5, n))


def load_config(output_dir_override: str | None = None) -> AppConfig:
    env_file = PROJECT_ROOT / ".env"
    if env_file.exists():
        load_dotenv(env_file, override=False)

    local_image_model = parse_local_image_model(os.getenv("LOCAL_IMAGE_MODEL"))
    default_steps = 4 if local_image_model == "schnell" else 9

    output_dir = (
        _resolve_maybe_relative(output_dir_override, "./output")
        if output_dir_override
        else _resolve_maybe_relative(os.getenv("OUTPUT_DIR"), "./output")
    )

    prod_ambient_by_genre: dict[str, str] = {}
    for env_key, env_val in os.environ.items():
        if env_key.startswith("PROD_AMBIENT_") and env_val and env_val.strip():
            genre_slug = env_key[len("PROD_AMBIENT_") :].strip().lower().replace("_", "-")
            resolved_path = _resolve_optional_path(env_val)
            if genre_slug and resolved_path:
                prod_ambient_by_genre[genre_slug] = resolved_path

    return AppConfig(
        resources_dir=_resolve_maybe_relative(
            os.getenv("RESOURCES_DIR"),
            "/Users/nongtran/Documents/Working/learn-english/src/data/generated",
        ),
        output_dir=output_dir,
        gemini_api_key=(os.getenv("GEMINI_API_KEY") or "").strip(),
        gemini_model=(os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip(),
        video_provider=parse_video_provider(os.getenv("VIDEO_PROVIDER")),
        local_image_model=local_image_model,
        local_image_quantize=_parse_positive_int(os.getenv("LOCAL_IMAGE_QUANTIZE"), 4),
        local_image_steps=_parse_positive_int(os.getenv("LOCAL_IMAGE_STEPS"), default_steps),
        local_image_width=_parse_positive_int(os.getenv("LOCAL_IMAGE_WIDTH"), 720),
        local_image_height=_parse_positive_int(os.getenv("LOCAL_IMAGE_HEIGHT"), 1280),
        local_ref_image_mode=parse_local_ref_image_mode(os.getenv("LOCAL_REF_IMAGE_MODE")),
        local_ref_image_steps=_parse_positive_int(os.getenv("LOCAL_REF_IMAGE_STEPS"), 8),
        local_ref_image_guidance=_parse_positive_float(os.getenv("LOCAL_REF_IMAGE_GUIDANCE"), 2.5),
        local_ref_image_width=_parse_positive_int(os.getenv("LOCAL_REF_IMAGE_WIDTH"), 576),
        local_ref_image_height=_parse_positive_int(os.getenv("LOCAL_REF_IMAGE_HEIGHT"), 1024),
        gemini_image_model=(os.getenv("GEMINI_IMAGE_MODEL") or "gemini-3.1-flash-lite-image").strip(),
        ambient_audio_path=_resolve_optional_path(os.getenv("AMBIENT_AUDIO_PATH")),
        tts_provider=parse_tts_provider(os.getenv("TTS_PROVIDER")),
        tts_kokoro_voice=(os.getenv("TTS_KOKORO_VOICE") or "af_heart").strip(),
        tts_kokoro_dtype=parse_kokoro_dtype(os.getenv("TTS_KOKORO_DTYPE")),
        tts_speed=parse_tts_speed(os.getenv("TTS_SPEED"), 0.88),
        tts_voice=(os.getenv("TTS_VOICE") or "en-US-AndrewMultilingualNeural").strip(),
        tts_mac_voice=(os.getenv("TTS_MAC_VOICE") or "Samantha").strip(),
        tts_mac_wpm=_parse_positive_int(os.getenv("TTS_MAC_WPM"), 145),
        tts_rate=(os.getenv("TTS_RATE") or "-12%").strip(),
        youtube_playlist_prefix=(os.getenv("YOUTUBE_PLAYLIST_PREFIX") or "English Shorts").strip(),
        video_encoder=parse_video_encoder(os.getenv("PY_VIDEO_ENCODER")),
        compose_mode=parse_compose_mode(os.getenv("PY_COMPOSE_MODE")),
        parallel_stages=(os.getenv("PY_PARALLEL_STAGES") or "true").strip().lower() not in ("0", "false", "no"),
        conv_group_size=parse_conv_group_size(os.getenv("CONV_GROUP_SIZE"), 4),
        conv_tts_speed=parse_tts_speed(os.getenv("CONV_TTS_SPEED"), 0.94),
        conv_voice_a_kokoro=(os.getenv("CONV_VOICE_A_KOKORO") or "").strip(),
        conv_voice_b_kokoro=(os.getenv("CONV_VOICE_B_KOKORO") or "").strip(),
        conv_voice_a_edge=(os.getenv("CONV_VOICE_A_EDGE") or "").strip(),
        conv_voice_b_edge=(os.getenv("CONV_VOICE_B_EDGE") or "").strip(),
        conv_voice_a_mac=(os.getenv("CONV_VOICE_A_MAC") or "Samantha").strip(),
        conv_voice_b_mac=(os.getenv("CONV_VOICE_B_MAC") or "Daniel").strip(),
        conv_playlist_prefix=(os.getenv("CONV_PLAYLIST_PREFIX") or "Daily Conversation").strip(),
        producer_genres_config_path=_resolve_maybe_relative(
            os.getenv("PRODUCER_GENRES_CONFIG"),
            "./config/producer-genres.json",
        ),
        ambient_assets_dir=_resolve_maybe_relative(
            os.getenv("AMBIENT_ASSETS_DIR"),
            "./assets/ambient",
        ),
        prod_ambient_by_genre=prod_ambient_by_genre,
        prod_playlist_prefix=(os.getenv("PROD_PLAYLIST_PREFIX") or "").strip(),
        stickman_style=parse_visual_style(os.getenv("STICKMAN_STYLE")),
        stickman_bg_mode=parse_stickman_bg_mode(os.getenv("STICKMAN_BG_MODE")),
        stickman_sfx_enabled=(os.getenv("STICKMAN_SFX") or "true").strip().lower()
        not in ("0", "false", "no", "off"),
        stickman_fps=_parse_positive_int(os.getenv("STICKMAN_FPS"), 30),
        sfx_assets_dir=_resolve_maybe_relative(os.getenv("SFX_ASSETS_DIR"), "./assets/sfx"),
    )
