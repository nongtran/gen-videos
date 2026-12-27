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
    ConversationRenderedOverlays,
    ConversationStoryboard,
    ConversationTtsArtifact,
    ProducedRenderedOverlays,
    ProducedStoryboard,
    ProducedTtsArtifact,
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


def build_conversation_compose_filter_graph(
    storyboard: ConversationStoryboard,
    clip_probes: list[MediaProbeInfo],
    tts_artifacts: list[ConversationTtsArtifact],
) -> tuple[str, list[tuple[str, float]]]:
    """Builds dynamic N-scene / M-turn FFmpeg filter graph and returns (filter_complex, overlay_input_specs)."""
    num_scenes = len(storyboard.scenes)
    if len(clip_probes) != num_scenes:
        raise ValueError(f"Expected {num_scenes} clip probes, got {len(clip_probes)}")

    crossfade = storyboard.crossfade_sec
    trims = [s.clip_trim_duration_sec for s in storyboard.scenes]
    total_sec = storyboard.total_duration_sec
    lines: list[str] = []

    # 1. Normalize N video clips to 1080x1920 @ 30fps, pad if shorter than trim
    for i in range(num_scenes):
        probe = clip_probes[i]
        target_trim = trims[i]
        pad_sec = (
            max(0.5, target_trim - probe.duration_sec + 0.5)
            if probe.duration_sec < target_trim + 0.1
            else 0.0
        )
        tpad_part = f",tpad=stop_mode=clone:stop_duration={pad_sec:.2f}" if pad_sec > 0 else ""
        lines.append(
            f"[{i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,"
            f"fps=30,setsar=1,format=yuv420p{tpad_part},trim=0:{target_trim:.3f},setpts=PTS-STARTPTS[v{i}]"
        )

    # 2. Chain xfade across all N scenes -> [vbase]
    prev_v = "v0"
    acc_dur = trims[0]
    for i in range(1, num_scenes):
        offset = round(max(0.1, acc_dur - crossfade), 3)
        out_label = "vbase" if i == num_scenes - 1 else f"vx{i}"
        lines.append(
            f"[{prev_v}][v{i}]xfade=transition=fade:duration={crossfade:.2f}:offset={offset:.3f}[{out_label}]"
        )
        prev_v = out_label
        acc_dur = acc_dur + trims[i] - crossfade

    # 3. Normalize clip ambient audio (or generate silence) & duck to 14%
    for i in range(num_scenes):
        probe = clip_probes[i]
        target_trim = trims[i]
        if probe.has_audio:
            lines.append(
                f"[{i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                f"apad,atrim=0:{target_trim:.3f},asetpts=PTS-STARTPTS[ca{i}]"
            )
        else:
            lines.append(
                f"anullsrc=r=48000:cl=stereo,atrim=0:{target_trim:.3f},asetpts=PTS-STARTPTS[ca{i}]"
            )

    prev_a = "ca0"
    for i in range(1, num_scenes):
        is_last = i == num_scenes - 1
        out_label = "amb" if is_last else f"cax{i}"
        vol_part = ",volume=0.14" if is_last else ""
        lines.append(
            f"[{prev_a}][ca{i}]acrossfade=d={crossfade:.2f}:c1=tri:c2=tri{vol_part}[{out_label}]"
        )
        prev_a = out_label

    # 4. Delay every turn TTS + recap TTS to its exact timeline start
    turn_by_idx = {t.turn_index: t for t in storyboard.turns}
    tts_labels: list[str] = []
    for k, art in enumerate(tts_artifacts):
        input_idx = num_scenes + k
        if art.turn_index is not None and art.turn_index in turn_by_idx:
            start_sec = turn_by_idx[art.turn_index].start_sec
        else:
            start_sec = storyboard.recap_start_sec
        delay_ms = max(0, round(start_sec * 1000))
        label = f"tts{k}"
        tts_labels.append(f"[{label}]")
        lines.append(
            f"[{input_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"adelay={delay_ms}|{delay_ms}[{label}]"
        )

    amix_inputs = 1 + len(tts_labels)
    lines.append(
        f"[amb]{''.join(tts_labels)}amix=inputs={amix_inputs}:duration=first:dropout_transition=0:normalize=0,"
        f"atrim=0:{total_sec:.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )

    # 5. Windowed RGBA PNG overlays (header + turn 1..M + recap)
    ov_base_idx = num_scenes + len(tts_artifacts)
    overlay_windows: list[tuple[str, float]] = []

    # Header overlay spans full video
    overlay_windows.append(("header", total_sec))
    lines.append(f"[{ov_base_idx}:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1[ov_h]")
    lines.append("[vbase][ov_h]overlay=0:0:shortest=1[vc0]")
    prev_vc = "vc0"

    # Turn overlays: active from (start_sec - 0.12) to (end_sec + 0.18), clamped to avoid overlap
    num_turns = len(storyboard.turns)
    for idx, turn in enumerate(storyboard.turns):
        in_idx = ov_base_idx + 1 + idx
        win_start = max(0.15, round(turn.start_sec - 0.12, 3))
        next_limit = (
            round(storyboard.turns[idx + 1].start_sec - 0.14, 3)
            if idx + 1 < num_turns
            else round(storyboard.recap_start_sec - 0.15, 3)
        )
        win_end = min(next_limit, round(turn.end_sec + 0.22, 3))
        win_end = max(win_start + 0.5, win_end)
        win_dur = round(win_end - win_start, 3)
        fade_d = min(0.16, round(win_dur * 0.2, 3))
        fade_out_st = max(0.05, round(win_dur - fade_d, 3))

        overlay_windows.append((f"turn-{turn.turn_index}", win_dur + 0.12))
        ov_lbl = f"ov_t{idx}"
        next_vc = f"vc_t{idx}"
        lines.append(
            f"[{in_idx}:v]format=rgba,fade=t=in:st=0:d={fade_d:.3f}:alpha=1,"
            f"fade=t=out:st={fade_out_st:.3f}:d={fade_d:.3f}:alpha=1,"
            f"setpts=PTS-STARTPTS+{win_start:.3f}/TB[{ov_lbl}]"
        )
        lines.append(
            f"[{prev_vc}][{ov_lbl}]overlay=0:0:enable='between(t,{win_start:.3f},{win_end:.3f})':eof_action=pass[{next_vc}]"
        )
        prev_vc = next_vc

    # Recap overlay
    recap_in_idx = ov_base_idx + 1 + num_turns
    recap_start = max(0.2, round(storyboard.recap_start_sec - 0.12, 3))
    recap_end = round(max(recap_start + 0.6, total_sec - 0.15), 3)
    recap_dur = round(recap_end - recap_start, 3)
    recap_fade = min(0.22, round(recap_dur * 0.2, 3))
    recap_fade_out = max(0.05, round(recap_dur - recap_fade, 3))

    overlay_windows.append(("recap", recap_dur + 0.15))
    lines.append(
        f"[{recap_in_idx}:v]format=rgba,fade=t=in:st=0:d={recap_fade:.3f}:alpha=1,"
        f"fade=t=out:st={recap_fade_out:.3f}:d={recap_fade:.3f}:alpha=1,"
        f"setpts=PTS-STARTPTS+{recap_start:.3f}/TB[ov_recap]"
    )
    lines.append(
        f"[{prev_vc}][ov_recap]overlay=0:0:enable='between(t,{recap_start:.3f},{recap_end:.3f})':eof_action=pass,"
        "format=yuv420p[vout]"
    )

    return ";\n".join(lines), overlay_windows


def compose_conversation_video(
    *,
    storyboard: ConversationStoryboard,
    clips: list[ClipArtifact],
    tts: list[ConversationTtsArtifact],
    overlays: ConversationRenderedOverlays,
    output_path: Path,
    encoder: VideoEncoderType = "libx264",
) -> ComposeResult:
    clip_paths = [c.file_path for c in clips]
    if len(clip_paths) != len(storyboard.scenes) or any(not p for p in clip_paths):
        raise ValueError("Missing video clip path(s) in conversation clips list")
    tts_paths = [t.file_path for t in tts]
    if any(not p for p in tts_paths):
        raise ValueError("Missing TTS audio path(s) in conversation tts list")
    if len(overlays.turns) != len(storyboard.turns):
        raise ValueError(
            f"Expected {len(storyboard.turns)} turn overlays, got {len(overlays.turns)}"
        )

    clip_probes = [probe_media(p) for p in clip_paths]  # type: ignore[arg-type]
    filter_complex, overlay_windows = build_conversation_compose_filter_graph(
        storyboard, clip_probes, tts
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total_sec_str = f"{storyboard.total_duration_sec:.3f}"

    args: list[str] = ["ffmpeg", "-y"]
    for p in clip_paths:
        args.extend(["-i", str(p)])
    for p in tts_paths:
        args.extend(["-i", str(p)])

    overlay_paths = [overlays.header, *overlays.turns, overlays.recap]
    for ov_path, (_, win_dur) in zip(overlay_paths, overlay_windows, strict=True):
        args.extend(["-loop", "1", "-framerate", "30", "-t", f"{win_dur:.3f}", "-i", str(ov_path)])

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
            "-t", total_sec_str,
            str(output_path),
        ]
    )

    subprocess.run(args, check=True, capture_output=True)

    final_probe = probe_media(output_path)
    if not final_probe.has_video or final_probe.width != 1080 or final_probe.height != 1920:
        raise RuntimeError(
            f"Composed conversation video failed verification: {final_probe.width}x{final_probe.height}, "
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


def build_produced_compose_filter_graph(
    storyboard: ProducedStoryboard,
    clip_probes: list[MediaProbeInfo],
    tts_artifacts: list[ProducedTtsArtifact],
    has_outro_overlay: bool,
) -> tuple[str, list[tuple[str, float]]]:
    """Builds dynamic N-scene / M-beat (+ optional outro) FFmpeg filter graph for ProducedStoryboard."""
    num_scenes = len(storyboard.scenes)
    if len(clip_probes) != num_scenes:
        raise ValueError(f"Expected {num_scenes} clip probes, got {len(clip_probes)}")

    crossfade = storyboard.crossfade_sec
    trims = [s.clip_trim_duration_sec for s in storyboard.scenes]
    total_sec = storyboard.total_duration_sec
    amb_vol = max(0.05, min(0.35, float(storyboard.ambient_volume)))
    lines: list[str] = []

    # 1. Normalize N video clips to 1080x1920 @ 30fps, pad if shorter than trim
    for i in range(num_scenes):
        probe = clip_probes[i]
        target_trim = trims[i]
        pad_sec = (
            max(0.5, target_trim - probe.duration_sec + 0.5)
            if probe.duration_sec < target_trim + 0.1
            else 0.0
        )
        tpad_part = f",tpad=stop_mode=clone:stop_duration={pad_sec:.2f}" if pad_sec > 0 else ""
        lines.append(
            f"[{i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,"
            f"fps=30,setsar=1,format=yuv420p{tpad_part},trim=0:{target_trim:.3f},setpts=PTS-STARTPTS[v{i}]"
        )

    # 2. Chain xfade across all N scenes -> [vbase]
    prev_v = "v0"
    acc_dur = trims[0]
    for i in range(1, num_scenes):
        offset = round(max(0.1, acc_dur - crossfade), 3)
        out_label = "vbase" if i == num_scenes - 1 else f"vx{i}"
        lines.append(
            f"[{prev_v}][v{i}]xfade=transition=fade:duration={crossfade:.2f}:offset={offset:.3f}[{out_label}]"
        )
        prev_v = out_label
        acc_dur = acc_dur + trims[i] - crossfade

    # 3. Normalize clip ambient audio (or generate silence) & duck to per-genre ambient_volume
    for i in range(num_scenes):
        probe = clip_probes[i]
        target_trim = trims[i]
        if probe.has_audio:
            lines.append(
                f"[{i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                f"apad,atrim=0:{target_trim:.3f},asetpts=PTS-STARTPTS[ca{i}]"
            )
        else:
            lines.append(
                f"anullsrc=r=48000:cl=stereo,atrim=0:{target_trim:.3f},asetpts=PTS-STARTPTS[ca{i}]"
            )

    prev_a = "ca0"
    for i in range(1, num_scenes):
        is_last = i == num_scenes - 1
        out_label = "amb" if is_last else f"cax{i}"
        vol_part = f",volume={amb_vol:.2f}" if is_last else ""
        lines.append(
            f"[{prev_a}][ca{i}]acrossfade=d={crossfade:.2f}:c1=tri:c2=tri{vol_part}[{out_label}]"
        )
        prev_a = out_label

    # 4. Delay every beat TTS + optional outro TTS to its exact timeline start
    beat_by_idx = {b.beat_index: b for b in storyboard.beats}
    tts_labels: list[str] = []
    for k, art in enumerate(tts_artifacts):
        input_idx = num_scenes + k
        if art.beat_index is not None and art.beat_index in beat_by_idx:
            start_sec = beat_by_idx[art.beat_index].start_sec
        else:
            start_sec = storyboard.outro_start_sec
        delay_ms = max(0, round(start_sec * 1000))
        label = f"tts{k}"
        tts_labels.append(f"[{label}]")
        lines.append(
            f"[{input_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            f"adelay={delay_ms}|{delay_ms}[{label}]"
        )

    amix_inputs = 1 + len(tts_labels)
    lines.append(
        f"[amb]{''.join(tts_labels)}amix=inputs={amix_inputs}:duration=first:dropout_transition=0:normalize=0,"
        f"atrim=0:{total_sec:.3f},loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )

    # 5. Windowed RGBA PNG overlays (header + beat 1..M + optional outro)
    ov_base_idx = num_scenes + len(tts_artifacts)
    overlay_windows: list[tuple[str, float]] = []

    overlay_windows.append(("header", total_sec))
    lines.append(f"[{ov_base_idx}:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1[ov_h]")
    lines.append("[vbase][ov_h]overlay=0:0:shortest=1[vc0]")
    prev_vc = "vc0"

    num_beats = len(storyboard.beats)
    for idx, beat in enumerate(storyboard.beats):
        in_idx = ov_base_idx + 1 + idx
        win_start = max(0.15, round(beat.start_sec - 0.12, 3))
        if idx + 1 < num_beats:
            next_limit = round(storyboard.beats[idx + 1].start_sec - 0.14, 3)
        elif has_outro_overlay:
            next_limit = round(storyboard.outro_start_sec - 0.15, 3)
        else:
            next_limit = round(total_sec - 0.12, 3)

        win_end = min(next_limit, round(beat.end_sec + 0.24, 3))
        win_end = max(win_start + 0.45, win_end)
        win_dur = round(win_end - win_start, 3)
        fade_d = min(0.16, round(win_dur * 0.2, 3))
        fade_out_st = max(0.05, round(win_dur - fade_d, 3))

        overlay_windows.append((f"beat-{beat.beat_index}", win_dur + 0.12))
        ov_lbl = f"ov_b{idx}"
        is_final_layer = (not has_outro_overlay) and (idx == num_beats - 1)
        next_vc = "vout" if is_final_layer else f"vc_b{idx}"
        fmt_suffix = ",format=yuv420p" if is_final_layer else ""
        lines.append(
            f"[{in_idx}:v]format=rgba,fade=t=in:st=0:d={fade_d:.3f}:alpha=1,"
            f"fade=t=out:st={fade_out_st:.3f}:d={fade_d:.3f}:alpha=1,"
            f"setpts=PTS-STARTPTS+{win_start:.3f}/TB[{ov_lbl}]"
        )
        lines.append(
            f"[{prev_vc}][{ov_lbl}]overlay=0:0:enable='between(t,{win_start:.3f},{win_end:.3f})':eof_action=pass{fmt_suffix}[{next_vc}]"
        )
        prev_vc = next_vc

    if has_outro_overlay:
        outro_in_idx = ov_base_idx + 1 + num_beats
        outro_start = max(0.2, round(storyboard.outro_start_sec - 0.12, 3))
        outro_end = round(max(outro_start + 0.6, total_sec - 0.12), 3)
        outro_dur = round(outro_end - outro_start, 3)
        outro_fade = min(0.24, round(outro_dur * 0.2, 3))
        outro_fade_out = max(0.05, round(outro_dur - outro_fade, 3))

        overlay_windows.append(("outro", outro_dur + 0.15))
        lines.append(
            f"[{outro_in_idx}:v]format=rgba,fade=t=in:st=0:d={outro_fade:.3f}:alpha=1,"
            f"fade=t=out:st={outro_fade_out:.3f}:d={outro_fade:.3f}:alpha=1,"
            f"setpts=PTS-STARTPTS+{outro_start:.3f}/TB[ov_outro]"
        )
        lines.append(
            f"[{prev_vc}][ov_outro]overlay=0:0:enable='between(t,{outro_start:.3f},{outro_end:.3f})':eof_action=pass,"
            "format=yuv420p[vout]"
        )

    return ";\n".join(lines), overlay_windows


def compose_produced_video(
    *,
    storyboard: ProducedStoryboard,
    clips: list[ClipArtifact],
    tts: list[ProducedTtsArtifact],
    overlays: ProducedRenderedOverlays,
    output_path: Path,
    encoder: VideoEncoderType = "libx264",
) -> ComposeResult:
    clip_paths = [c.file_path for c in clips]
    if len(clip_paths) != len(storyboard.scenes) or any(not p for p in clip_paths):
        raise ValueError("Missing video clip path(s) in produced clips list")
    tts_paths = [t.file_path for t in tts]
    if any(not p for p in tts_paths):
        raise ValueError("Missing TTS audio path(s) in produced tts list")
    if len(overlays.beats) != len(storyboard.beats):
        raise ValueError(
            f"Expected {len(storyboard.beats)} beat overlays, got {len(overlays.beats)}"
        )

    has_outro_overlay = bool(overlays.outro and storyboard.outro_duration_sec > 0)
    clip_probes = [probe_media(p) for p in clip_paths]  # type: ignore[arg-type]
    filter_complex, overlay_windows = build_produced_compose_filter_graph(
        storyboard, clip_probes, tts, has_outro_overlay=has_outro_overlay
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total_sec_str = f"{storyboard.total_duration_sec:.3f}"

    args: list[str] = ["ffmpeg", "-y"]
    for p in clip_paths:
        args.extend(["-i", str(p)])
    for p in tts_paths:
        args.extend(["-i", str(p)])

    overlay_paths = [overlays.header, *overlays.beats]
    if has_outro_overlay and overlays.outro:
        overlay_paths.append(overlays.outro)

    for ov_path, (_, win_dur) in zip(overlay_paths, overlay_windows, strict=True):
        args.extend(["-loop", "1", "-framerate", "30", "-t", f"{win_dur:.3f}", "-i", str(ov_path)])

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
            "-t", total_sec_str,
            str(output_path),
        ]
    )

    subprocess.run(args, check=True, capture_output=True)

    final_probe = probe_media(output_path)
    if not final_probe.has_video or final_probe.width != 1080 or final_probe.height != 1920:
        raise RuntimeError(
            f"Composed produced video failed verification: {final_probe.width}x{final_probe.height}, "
            f"duration={final_probe.duration_sec}s"
        )

    return ComposeResult(
        output_path=output_path,
        duration_sec=final_probe.duration_sec,
        width=final_probe.width,
        height=final_probe.height,
        has_audio=final_probe.has_audio,
    )
