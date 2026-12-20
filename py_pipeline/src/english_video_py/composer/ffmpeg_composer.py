from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path

from english_video_py.composer.ffprobe import MediaProbeInfo, probe_media
from english_video_py.media.ken_burns import (
    build_ken_burns_filter,
    select_motion_preset_for_scene,
    video_encoder_args,
)
from english_video_py.media.prompt_builder import compute_base_seed
from english_video_py.models import (
    ClipArtifact,
    RenderedOverlays,
    Storyboard,
    TtsArtifact,
    VideoEncoderType,
)


@dataclass
class ComposeResult:
    output_path: Path
    duration_sec: float
    width: int
    height: int
    has_audio: bool


def build_compose_filter_graph(
    storyboard: Storyboard,
    clip_probes: list[MediaProbeInfo],
) -> str:
    crossfade = storyboard.crossfade_sec
    trims = [s.clip_trim_duration_sec for s in storyboard.scenes]
    xfade_offset_1 = round(trims[0] - crossfade, 3)
    xfade_offset_2 = round(trims[0] + trims[1] - crossfade * 2, 3)

    lines: list[str] = []

    # 1. Normalize video clips to 1080x1920 @ 30fps, pad if shorter than required trim
    for i in range(3):
        probe = clip_probes[i]
        target_trim = trims[i]
        pad_sec = max(0.5, target_trim - probe.duration_sec + 0.5) if probe.duration_sec < target_trim + 0.1 else 0.0
        tpad_part = f",tpad=stop_mode=clone:stop_duration={pad_sec:.2f}" if pad_sec > 0 else ""
        lines.append(
            f"[{i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,"
            f"fps=30,setsar=1,format=yuv420p{tpad_part},trim=0:{target_trim:.2f},setpts=PTS-STARTPTS[v{i}]"
        )

    # 2. Smooth video crossfades -> exact 20.0s base track
    lines.extend(
        [
            f"[v0][v1]xfade=transition=fade:duration={crossfade:.2f}:offset={xfade_offset_1:.2f}[v01]",
            f"[v01][v2]xfade=transition=fade:duration={crossfade:.2f}:offset={xfade_offset_2:.2f}[vbase]",
        ]
    )

    # 3. Normalize clip ambient audio (or generate silent track if missing) & duck to 15%
    for i in range(3):
        probe = clip_probes[i]
        target_trim = trims[i]
        if probe.has_audio:
            lines.append(
                f"[{i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                f"apad,atrim=0:{target_trim:.2f},asetpts=PTS-STARTPTS[ca{i}]"
            )
        else:
            lines.append(
                f"anullsrc=r=48000:cl=stereo,atrim=0:{target_trim:.2f},asetpts=PTS-STARTPTS[ca{i}]"
            )

    lines.extend(
        [
            f"[ca0][ca1]acrossfade=d={crossfade:.2f}:c1=tri:c2=tri[ca01]",
            f"[ca01][ca2]acrossfade=d={crossfade:.2f}:c1=tri:c2=tri,volume=0.15[amb]",
        ]
    )

    # 4. Delay each US Neural TTS track to its scene offset & mix with ducked ambient audio
    for i in range(3):
        delay_ms = round(storyboard.scenes[i].tts_start_sec * 1000)
        input_idx = 3 + i
        lines.append(
            f"[{input_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"adelay={delay_ms}|{delay_ms}[tts{i}]"
        )

    lines.append(
        f"[amb][tts0][tts1][tts2]amix=inputs=4:duration=first:dropout_transition=0:normalize=0,"
        f"atrim=0:{storyboard.total_duration_sec},loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )

    # 5. Timed RGBA PNG overlays with smooth 0.25s alpha fade-in/fade-out
    lines.extend(
        [
            "[6:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1[ov_h]",
            "[7:v]format=rgba,fade=t=in:st=0.25:d=0.25:alpha=1,fade=t=out:st=6.00:d=0.25:alpha=1[ov_1]",
            "[8:v]format=rgba,fade=t=in:st=6.65:d=0.25:alpha=1,fade=t=out:st=13.50:d=0.25:alpha=1[ov_2]",
            "[9:v]format=rgba,fade=t=in:st=14.15:d=0.25:alpha=1,fade=t=out:st=19.50:d=0.25:alpha=1[ov_3]",
            "[vbase][ov_h]overlay=0:0:shortest=1[vc1]",
            "[vc1][ov_1]overlay=0:0:enable='between(t,0.25,6.25)'[vc2]",
            "[vc2][ov_2]overlay=0:0:enable='between(t,6.65,13.75)'[vc3]",
            "[vc3][ov_3]overlay=0:0:enable='between(t,14.15,19.75)',format=yuv420p[vout]",
        ]
    )

    return ";\n".join(lines)


def build_single_pass_filter_graph(
    storyboard: Storyboard,
    *,
    has_ambient: bool = False,
) -> str:
    """Directly animates 3 PNGs via Ken Burns -> xfade -> overlays -> final.mp4 in ONE FFmpeg pass."""
    crossfade = storyboard.crossfade_sec
    trims = [s.clip_trim_duration_sec for s in storyboard.scenes]
    xfade_offset_1 = round(trims[0] - crossfade, 3)
    xfade_offset_2 = round(trims[0] + trims[1] - crossfade * 2, 3)
    base_seed = compute_base_seed(storyboard.vocab_id)

    lines: list[str] = []

    # 1. Ken Burns directly from 3 still PNG inputs [0:v], [1:v], [2:v]
    for i in range(3):
        scene = storyboard.scenes[i]
        target_trim = trims[i]
        preset = select_motion_preset_for_scene(scene.scene_index, base_seed)
        kb = build_ken_burns_filter(preset, duration_sec=target_trim + 0.1, fps=30)
        lines.append(f"[{i}:v]{kb},trim=0:{target_trim:.2f},setpts=PTS-STARTPTS[v{i}]")

    # 2. Crossfade
    lines.extend(
        [
            f"[v0][v1]xfade=transition=fade:duration={crossfade:.2f}:offset={xfade_offset_1:.2f}[v01]",
            f"[v01][v2]xfade=transition=fade:duration={crossfade:.2f}:offset={xfade_offset_2:.2f}[vbase]",
        ]
    )

    # 3. Ambient track (optional input [10:a] or silence)
    if has_ambient:
        lines.append(
            f"[10:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"atrim=0:{storyboard.total_duration_sec},asetpts=PTS-STARTPTS,volume=0.15[amb]"
        )
    else:
        lines.append(
            f"anullsrc=r=48000:cl=stereo,atrim=0:{storyboard.total_duration_sec},asetpts=PTS-STARTPTS[amb]"
        )

    # 4. TTS tracks [3:a], [4:a], [5:a]
    for i in range(3):
        delay_ms = round(storyboard.scenes[i].tts_start_sec * 1000)
        input_idx = 3 + i
        lines.append(
            f"[{input_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"adelay={delay_ms}|{delay_ms}[tts{i}]"
        )

    lines.append(
        f"[amb][tts0][tts1][tts2]amix=inputs=4:duration=first:dropout_transition=0:normalize=0,"
        f"atrim=0:{storyboard.total_duration_sec},loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )

    # 5. Overlays [6:v]..[9:v]
    lines.extend(
        [
            "[6:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1[ov_h]",
            "[7:v]format=rgba,fade=t=in:st=0.25:d=0.25:alpha=1,fade=t=out:st=6.00:d=0.25:alpha=1[ov_1]",
            "[8:v]format=rgba,fade=t=in:st=6.65:d=0.25:alpha=1,fade=t=out:st=13.50:d=0.25:alpha=1[ov_2]",
            "[9:v]format=rgba,fade=t=in:st=14.15:d=0.25:alpha=1,fade=t=out:st=19.50:d=0.25:alpha=1[ov_3]",
            "[vbase][ov_h]overlay=0:0:shortest=1[vc1]",
            "[vc1][ov_1]overlay=0:0:enable='between(t,0.25,6.25)'[vc2]",
            "[vc2][ov_2]overlay=0:0:enable='between(t,6.65,13.75)'[vc3]",
            "[vc3][ov_3]overlay=0:0:enable='between(t,14.15,19.75)',format=yuv420p[vout]",
        ]
    )

    return ";\n".join(lines)


def compose_short_video(
    *,
    storyboard: Storyboard,
    clips: list[ClipArtifact],
    tts: list[TtsArtifact],
    overlays: RenderedOverlays,
    output_path: Path,
    encoder: VideoEncoderType = "libx264",
) -> ComposeResult:
    clip_paths = [c.file_path for c in clips]
    if any(not p for p in clip_paths):
        raise ValueError("Missing video clip path in clips list")
    tts_paths = [t.file_path for t in tts]
    if any(not p for p in tts_paths):
        raise ValueError("Missing TTS audio path in tts list")

    clip_probes = [probe_media(p) for p in clip_paths]  # type: ignore[arg-type]
    filter_complex = build_compose_filter_graph(storyboard, clip_probes)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total_sec = str(storyboard.total_duration_sec)

    args: list[str] = [
        "ffmpeg",
        "-y",
        "-i", str(clip_paths[0]),
        "-i", str(clip_paths[1]),
        "-i", str(clip_paths[2]),
        "-i", str(tts_paths[0]),
        "-i", str(tts_paths[1]),
        "-i", str(tts_paths[2]),
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.header,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene1,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene2,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene3,
        "-filter_complex", filter_complex,
        "-map", "[vout]",
        "-map", "[aout]",
        *video_encoder_args(encoder, stage="compose"),
        "-c:a", "aac",
        "-b:a", "192k",
        "-ar", "48000",
        "-ac", "2",
        "-t", total_sec,
        str(output_path),
    ]

    subprocess.run(args, check=True, capture_output=True)

    final_probe = probe_media(output_path)
    if not final_probe.has_video or final_probe.width != 1080 or final_probe.height != 1920:
        raise RuntimeError(
            f"Composed video failed verification: {final_probe.width}x{final_probe.height}, "
            f"duration={final_probe.duration_sec}s"
        )

    return ComposeResult(
        output_path=output_path,
        duration_sec=final_probe.duration_sec,
        width=final_probe.width,
        height=final_probe.height,
        has_audio=final_probe.has_audio,
    )


def compose_short_video_single_pass(
    *,
    storyboard: Storyboard,
    image_paths: list[Path],
    tts: list[TtsArtifact],
    overlays: RenderedOverlays,
    output_path: Path,
    encoder: VideoEncoderType = "libx264",
    ambient_audio_path: str | None = None,
) -> ComposeResult:
    if len(image_paths) != 3:
        raise ValueError("Single-pass compose requires exactly 3 scene image paths.")
    tts_paths = [t.file_path for t in tts]
    if any(not p for p in tts_paths):
        raise ValueError("Missing TTS audio path in tts list")

    has_ambient = bool(ambient_audio_path and Path(ambient_audio_path).exists())
    filter_complex = build_single_pass_filter_graph(storyboard, has_ambient=has_ambient)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total_sec = str(storyboard.total_duration_sec)

    args: list[str] = [
        "ffmpeg",
        "-y",
        "-i", str(image_paths[0]),
        "-i", str(image_paths[1]),
        "-i", str(image_paths[2]),
        "-i", str(tts_paths[0]),
        "-i", str(tts_paths[1]),
        "-i", str(tts_paths[2]),
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.header,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene1,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene2,
        "-loop", "1", "-framerate", "30", "-t", total_sec, "-i", overlays.scene3,
    ]
    if has_ambient and ambient_audio_path:
        args.extend(["-stream_loop", "-1", "-i", ambient_audio_path])

    args.extend(
        [
            "-filter_complex", filter_complex,
            "-map", "[vout]",
            "-map", "[aout]",
            *video_encoder_args(encoder, stage="compose"),
            "-c:a", "aac",
            "-b:a", "192k",
            "-ar", "48000",
            "-ac", "2",
            "-t", total_sec,
            str(output_path),
        ]
    )

    subprocess.run(args, check=True, capture_output=True)

    final_probe = probe_media(output_path)
    if not final_probe.has_video or final_probe.width != 1080 or final_probe.height != 1920:
        raise RuntimeError(
            f"Single-pass composed video failed verification: {final_probe.width}x{final_probe.height}, "
            f"duration={final_probe.duration_sec}s"
        )

    return ComposeResult(
        output_path=output_path,
        duration_sec=final_probe.duration_sec,
        width=final_probe.width,
        height=final_probe.height,
        has_audio=final_probe.has_audio,
    )
