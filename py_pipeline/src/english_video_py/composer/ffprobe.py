from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass
class MediaProbeInfo:
    duration_sec: float
    width: int
    height: int
    fps: float
    has_video: bool
    has_audio: bool
    video_codec: str | None = None
    audio_codec: str | None = None
    bit_rate: int | None = None
    size_bytes: int | None = None


def _parse_frame_rate(raw: str | None) -> float:
    if not raw or raw == "0/0":
        return 30.0
    if "/" in raw:
        parts = raw.split("/", 1)
        try:
            num = float(parts[0])
            den = float(parts[1])
            if den > 0:
                return num / den
        except ValueError:
            return 30.0
    try:
        val = float(raw)
        return val if val > 0 else 30.0
    except ValueError:
        return 30.0


def probe_media(file_path: Path | str) -> MediaProbeInfo:
    path_str = str(file_path)
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path_str,
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(proc.stdout)
    streams = data.get("streams") or []
    fmt = data.get("format") or {}

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    raw_duration = (
        fmt.get("duration")
        or (video_stream or {}).get("duration")
        or (audio_stream or {}).get("duration")
        or "0"
    )
    try:
        duration_sec = float(raw_duration)
    except ValueError:
        duration_sec = 0.0

    try:
        bit_rate = int(fmt.get("bit_rate")) if fmt.get("bit_rate") else None
    except (TypeError, ValueError):
        bit_rate = None

    try:
        size_bytes = int(fmt.get("size")) if fmt.get("size") else None
    except (TypeError, ValueError):
        size_bytes = None

    return MediaProbeInfo(
        duration_sec=duration_sec,
        width=int((video_stream or {}).get("width") or 0),
        height=int((video_stream or {}).get("height") or 0),
        fps=_parse_frame_rate(
            (video_stream or {}).get("avg_frame_rate") or (video_stream or {}).get("r_frame_rate")
        ),
        has_video=video_stream is not None,
        has_audio=audio_stream is not None,
        video_codec=(video_stream or {}).get("codec_name"),
        audio_codec=(audio_stream or {}).get("codec_name"),
        bit_rate=bit_rate,
        size_bytes=size_bytes,
    )
