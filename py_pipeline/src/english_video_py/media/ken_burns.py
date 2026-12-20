from __future__ import annotations

import subprocess
from pathlib import Path

from english_video_py.composer.ffprobe import MediaProbeInfo, probe_media
from english_video_py.models import KenBurnsMotionPreset, VideoEncoderType


def select_motion_preset_for_scene(scene_index: int, base_seed: int) -> KenBurnsMotionPreset:
    if scene_index == 1:
        return "dolly-in"
    if scene_index == 2:
        return "pan-right" if base_seed % 2 == 0 else "pan-left"
    return "pull-back"


def build_ken_burns_filter(
    preset: KenBurnsMotionPreset,
    duration_sec: float = 8.0,
    fps: int = 30,
) -> str:
    total_frames = max(30, round(duration_sec * fps))
    denom = max(1, total_frames - 1)
    y_center = "max(0,min(ih-ih/zoom,ih*0.42-(ih/zoom/2)))"

    if preset == "dolly-in":
        zoom_expr = f"1+0.14*(on/{denom})"
        x_expr = "iw/2-(iw/zoom/2)"
    elif preset == "pull-back":
        zoom_expr = f"1.14-0.14*(on/{denom})"
        x_expr = "iw/2-(iw/zoom/2)"
    elif preset == "pan-right":
        zoom_expr = "1.14"
        x_expr = f"(iw-iw/zoom)*(on/{denom})"
    else:  # pan-left
        zoom_expr = "1.14"
        x_expr = f"(iw-iw/zoom)*(1-on/{denom})"

    return ",".join(
        [
            "scale=2160:3840:force_original_aspect_ratio=increase:flags=lanczos",
            "crop=2160:3840",
            f"zoompan=z='{zoom_expr}':x='{x_expr}':y='{y_center}':d={total_frames}:s=1080x1920:fps={fps}",
            "setsar=1",
            "format=yuv420p",
        ]
    )


def video_encoder_args(encoder: VideoEncoderType, *, stage: str) -> list[str]:
    if encoder == "videotoolbox":
        # High-quality Apple Silicon Media Engine H.264 hardware encode (VMAF >= 95)
        q = "75" if stage == "clip" else "72"
        return [
            "-c:v",
            "h264_videotoolbox",
            "-q:v",
            q,
            "-allow_sw",
            "0",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
        ]

    if stage == "clip":
        return [
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "17",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
        ]

    return [
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-preset",
        "medium",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
    ]


def animate_image_to_clip(
    *,
    image_path: Path,
    output_path: Path,
    preset: KenBurnsMotionPreset,
    duration_sec: float = 8.0,
    fps: int = 30,
    encoder: VideoEncoderType = "libx264",
    ambient_audio_path: str | None = None,
    ambient_audio_offset_sec: float = 0.0,
) -> MediaProbeInfo:
    flt = build_ken_burns_filter(preset, duration_sec, fps)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    has_ambient = bool(ambient_audio_path and Path(ambient_audio_path).exists())
    args: list[str] = ["ffmpeg", "-y", "-i", str(image_path)]

    if has_ambient and ambient_audio_path:
        offset = max(0.0, ambient_audio_offset_sec)
        args.extend(["-stream_loop", "-1", "-ss", f"{offset:.2f}", "-i", ambient_audio_path])

    args.extend(["-vf", flt, "-map", "0:v:0"])

    if has_ambient:
        args.extend(["-map", "1:a:0", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"])

    args.extend(video_encoder_args(encoder, stage="clip"))
    args.extend(["-t", f"{duration_sec:.2f}", str(output_path)])

    subprocess.run(args, check=True, capture_output=True)

    probed = probe_media(output_path)
    if not probed.has_video or probed.width != 1080 or probed.height != 1920 or probed.duration_sec < 2.0:
        raise RuntimeError(
            f"Ken Burns clip failed verification ({probed.width}x{probed.height}, "
            f"{probed.duration_sec:.2f}s): {output_path}"
        )
    return probed
