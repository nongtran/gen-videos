from __future__ import annotations

import json
import math
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import PROJECT_ROOT, AppConfig
from english_video_py.media.prompt_builder import compute_base_seed
from english_video_py.models import (
    ClipArtifact,
    ConversationStoryboard,
    ConversationTtsArtifact,
    ProducedStoryboard,
    ProducedTtsArtifact,
    Storyboard,
    TtsArtifact,
    VideoEncoderType,
    VisualStyleType,
)
from english_video_py.stickman.audio_sync import extract_rms_envelope
from english_video_py.stickman.sfx_planner import plan_scene_sfx_cues
from english_video_py.stickman.styles import resolve_node_render_style

NODE_RENDERER_SCRIPT = PROJECT_ROOT / "src" / "stickman" / "renderStickman.mjs"


def infer_stickman_action_and_reaction(
    *,
    text: str,
    emotion: str = "natural",
    badge_text: str | None = None,
    role: str = "",
    style_id: str = "b2-colorful",
) -> tuple[str, str | None]:
    """Deterministically picks a natural whole-body pose + optional reaction icon."""
    low = f"{text} {emotion} {badge_text or ''} {role}".lower()

    if badge_text and any(k in badge_text.lower() for k in ("twist", "caught", "wait", "reality")):
        return "plot_twist_freeze", "exclamation"
    if style_id == "b10-slice-of-life":
        if any(k in low for k in ("walk", "path", "step", "move")):
            return "walk_in", None
        if any(k in low for k in ("think", "quiet", "peace", "slow")):
            return "calm_gaze", None
        return "calm_gaze", None
    if any(k in low for k in ("shock", "wait—", "what?!", "disbelief", "who even")):
        return "shocked_lean_back", "exclamation"
    if any(k in low for k in ("tired", "exhaust", "snooze", "alarm", "45 minutes", "soul", "overwhelm", "stress")):
        return "facepalm_tired", "sweat"
    if any(k in low for k in ("?", "confused", "why ", "how ", "wonder")):
        return "shrug_confused", "question"
    if any(k in low for k in ("idea", "tip", "secret", "remember", "key ", "note", "trick")):
        return "point_up_idea", "lightbulb"
    if any(k in low for k in ("perfect", "awesome", "great", "celebrat", "conquer", "deserve", "yay", "sounds like a plan")):
        return "celebrate_arms_up", "sparkle"
    if any(k in low for k in ("coffee", "latte", "tea", "sip", "mug", "cafe")):
        return "sip_coffee", None
    if any(k in low for k in ("email", "slack", "laptop", "report", "slide", "deck", "code")):
        return "typing_laptop", None
    if any(k in low for k in ("boundary", "no,", "lot on my plate", "push back", "stop", "limit")):
        return "push_back_hand", "exclamation"
    if any(k in low for k in ("think", "consider", "reflect", "plan", "priority")):
        return "thinking_chin", "question"
    if role == "tip":
        return "point_up_idea", "lightbulb"
    return "talk_gesturing", None


def infer_stage_prop(text: str, setting: str = "", genre: str = "") -> str:
    hay = f"{text} {setting} {genre}".lower()
    if any(k in hay for k in ("coffee", "latte", "cafe", "tea", "mug", "brunch")):
        return "coffee_mug"
    if any(k in hay for k in ("alarm", "6 am", "2 am", "snooze", "wake up")):
        return "alarm_clock"
    if any(k in hay for k in ("laptop", "meeting", "slide", "email", "slack", "office", "report", "worklife")):
        return "laptop"
    if any(k in hay for k in ("clock", "deadline", "minute", "time", "schedule", "late")):
        return "clock"
    if any(k in hay for k in ("phone", "scroll", "texting", "notification", "app")):
        return "smartphone"
    if any(k in hay for k in ("checklist", "habit", "priority", "plan", "goal", "boundary", "step")):
        return "checklist"
    if any(k in hay for k in ("book", "study", "learn", "read", "vocab")):
        return "books"
    if any(k in hay for k in ("idea", "tip", "insight", "mindset")):
        return "lightbulb"
    return "none"


def infer_cast_accessories(
    *,
    genre: str = "",
    setting: str = "",
    explicit: dict[str, str] | None = None,
) -> dict[str, str]:
    acc = dict(explicit or {})
    hay = f"{genre} {setting}".lower()
    if not acc:
        if "worklife" in hay or "office" in hay or "boss" in hay or "manager" in hay:
            acc["B"] = "tie"
        elif "funny" in hay:
            acc["B"] = "beanie"
    return acc


def _run_node_stickman_worker(plan: dict[str, Any], job_dir: Path) -> None:
    if not NODE_RENDERER_SCRIPT.exists():
        raise FileNotFoundError(f"Stickman Node renderer not found: {NODE_RENDERER_SCRIPT}")
    plan_path = job_dir / "stickman-plan.json"
    plan_path.parent.mkdir(parents=True, exist_ok=True)
    plan_path.write_text(json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf-8")

    proc = subprocess.run(
        ["node", str(NODE_RENDERER_SCRIPT), str(plan_path)],
        cwd=str(PROJECT_ROOT),
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"Stickman renderer failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()}"
        )


def _finalize_clip_artifacts(scenes_payload: list[dict[str, Any]]) -> list[ClipArtifact]:
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    artifacts: list[ClipArtifact] = []
    for sc in scenes_payload:
        clip_path = Path(sc["outputClipPath"])
        probed = probe_media(clip_path)
        if not probed.has_video or probed.width != 1080 or probed.height != 1920:
            raise RuntimeError(
                f"Stickman clip failed verification ({probed.width}x{probed.height}): {clip_path}"
            )
        artifacts.append(
            ClipArtifact(
                sceneIndex=int(sc["sceneIndex"]),
                status="completed",
                filePath=str(clip_path),
                imagePath=sc.get("keyframePngPath"),
                durationSec=probed.duration_sec,
                provider="stickman",
                updatedAt=now_iso,
            )
        )
    return artifacts


def render_vocab_stickman_clips(
    *,
    storyboard: Storyboard,
    tts_artifacts: list[TtsArtifact],
    job_dir: Path,
    config: AppConfig,
    visual_style: VisualStyleType,
    encoder: VideoEncoderType,
    bg_plates: dict[int, Path] | None = None,
) -> list[ClipArtifact]:
    style_id = resolve_node_render_style(visual_style)
    fps = config.stickman_fps
    clips_dir = job_dir / "clips"
    images_dir = job_dir / "images"
    sfx_cache_dir = job_dir / "_sfx_cache"
    base_seed = compute_base_seed(storyboard.vocab_id)

    tts_by_scene = {t.scene_index: t for t in tts_artifacts}
    scenes_payload: list[dict[str, Any]] = []

    for scene in storyboard.scenes:
        tts_art = tts_by_scene.get(scene.scene_index)
        rms = extract_rms_envelope(tts_art.file_path if tts_art else None, fps=fps)
        local_tts_start = max(0.0, scene.tts_start_sec - scene.timeline_start_sec)
        tts_dur = float(tts_art.duration_sec or 3.5) if tts_art else 3.5

        action, reaction = infer_stickman_action_and_reaction(
            text=f"{storyboard.word} {storyboard.example} {scene.tts_text}",
            role=scene.role,
            style_id=style_id,
        )
        if scene.stickman_action:
            action = scene.stickman_action
        prop = scene.stickman_prop or infer_stage_prop(
            f"{storyboard.word} {storyboard.example} {storyboard.topic}",
            storyboard.character_anchor,
        )

        beats = [
            {
                "speakerId": "N",
                "localStartSec": round(local_tts_start, 3),
                "localEndSec": round(local_tts_start + tts_dur, 3),
                "action": action,
                "prop": prop,
                "reactionIcon": reaction,
                "highlightPhrase": storyboard.word if scene.scene_index in (1, 2) else None,
                "rms": rms,
            }
        ]
        target_dur = max(6.8, math.ceil(scene.clip_trim_duration_sec + 0.4))
        sfx_cues = plan_scene_sfx_cues(
            style_id=style_id,
            scene_index=scene.scene_index,
            scene_duration_sec=target_dur,
            beats=beats,
            sfx_dir=config.sfx_assets_dir,
            cache_dir=sfx_cache_dir,
            enabled=config.stickman_sfx_enabled,
        )

        # Clean ASCII sub-labels for B9 whiteboard drawing
        wb_keyword = storyboard.word.upper() if scene.scene_index == 1 else (
            f"IN ACTION" if scene.scene_index == 2 else "PRO TIP"
        )
        wb_sub = storyboard.part_of_speech.upper() if scene.scene_index == 1 else (
            storyboard.word if scene.scene_index == 2 else "REMEMBER!"
        )

        plate = bg_plates.get(scene.scene_index) if bg_plates else None
        scenes_payload.append(
            {
                "sceneIndex": scene.scene_index,
                "role": scene.role,
                "timelineStartSec": scene.timeline_start_sec,
                "durationSec": target_dur,
                "setting": storyboard.topic,
                "defaultAction": action,
                "defaultProp": prop,
                "whiteboardKeyword": wb_keyword,
                "whiteboardSubLabel": wb_sub,
                "bgPlatePath": str(plate) if plate and plate.exists() else None,
                "outputClipPath": str(clips_dir / f"scene-{scene.scene_index}.mp4"),
                "keyframePngPath": str(images_dir / f"scene-{scene.scene_index}.png"),
                "beats": beats,
                "sfxCues": sfx_cues,
            }
        )

    plan = {
        "styleId": style_id,
        "fps": fps,
        "encoder": encoder,
        "seed": base_seed,
        "isDialogue": False,
        "setting": storyboard.topic,
        "speakerAColor": storyboard.palette.accent,
        "ambientAudioPath": config.ambient_audio_path or None,
        "castAccessories": {},
        "scenes": scenes_payload,
    }
    _run_node_stickman_worker(plan, job_dir)
    return _finalize_clip_artifacts(scenes_payload)


def render_conversation_stickman_clips(
    *,
    storyboard: ConversationStoryboard,
    tts_artifacts: list[ConversationTtsArtifact],
    job_dir: Path,
    config: AppConfig,
    visual_style: VisualStyleType,
    encoder: VideoEncoderType,
    bg_plates: dict[int, Path] | None = None,
) -> list[ClipArtifact]:
    style_id = resolve_node_render_style(visual_style)
    fps = config.stickman_fps
    clips_dir = job_dir / "clips"
    images_dir = job_dir / "images"
    sfx_cache_dir = job_dir / "_sfx_cache"
    base_seed = compute_base_seed(storyboard.conversation_id)

    tts_by_turn = {t.turn_index: t for t in tts_artifacts if t.turn_index is not None}
    scenes_payload: list[dict[str, Any]] = []

    for scene in storyboard.scenes:
        scene_turns = [t for t in storyboard.turns if t.scene_index == scene.scene_index]
        beats: list[dict[str, Any]] = []
        for turn in scene_turns:
            t_art = tts_by_turn.get(turn.turn_index)
            rms = extract_rms_envelope(t_art.file_path if t_art else None, fps=fps)
            action, reaction = infer_stickman_action_and_reaction(
                text=turn.text_en,
                emotion=turn.emotion,
                role=scene.role,
                style_id=style_id,
            )
            if turn.stickman_action:
                action = turn.stickman_action
            prop = turn.stickman_prop or infer_stage_prop(turn.text_en, storyboard.setting, storyboard.topic)
            beats.append(
                {
                    "speakerId": turn.speaker_id,
                    "localStartSec": round(max(0.0, turn.start_sec - scene.timeline_start_sec), 3),
                    "localEndSec": round(max(0.2, turn.end_sec - scene.timeline_start_sec), 3),
                    "action": action,
                    "prop": prop,
                    "reactionIcon": reaction,
                    "highlightPhrase": turn.vocab_id_used,
                    "rms": rms,
                }
            )

        target_dur = max(5.0, math.ceil(scene.clip_trim_duration_sec + 0.5))
        sfx_cues = plan_scene_sfx_cues(
            style_id=style_id,
            scene_index=scene.scene_index,
            scene_duration_sec=target_dur,
            beats=beats,
            sfx_dir=config.sfx_assets_dir,
            cache_dir=sfx_cache_dir,
            enabled=config.stickman_sfx_enabled,
        )
        plate = bg_plates.get(scene.scene_index) if bg_plates else None
        vocab_words = [v.word for v in storyboard.vocab_items]
        wb_kw = vocab_words[min(scene.scene_index - 1, len(vocab_words) - 1)].upper() if vocab_words else "DIALOGUE"

        scenes_payload.append(
            {
                "sceneIndex": scene.scene_index,
                "role": scene.role,
                "timelineStartSec": scene.timeline_start_sec,
                "durationSec": target_dur,
                "setting": storyboard.setting,
                "defaultAction": "talk_gesturing",
                "defaultProp": infer_stage_prop(storyboard.title_en, storyboard.setting, storyboard.topic),
                "whiteboardKeyword": wb_kw,
                "whiteboardSubLabel": storyboard.level,
                "bgPlatePath": str(plate) if plate and plate.exists() else None,
                "outputClipPath": str(clips_dir / f"scene-{scene.scene_index}.mp4"),
                "keyframePngPath": str(images_dir / f"scene-{scene.scene_index}.png"),
                "beats": beats,
                "sfxCues": sfx_cues,
            }
        )

    plan = {
        "styleId": style_id,
        "fps": fps,
        "encoder": encoder,
        "seed": base_seed,
        "isDialogue": True,
        "setting": storyboard.setting,
        "speakerAColor": storyboard.speakers[0].accent_color,
        "speakerBColor": storyboard.speakers[1].accent_color,
        "ambientAudioPath": config.ambient_audio_path or None,
        "castAccessories": infer_cast_accessories(setting=storyboard.setting),
        "scenes": scenes_payload,
    }
    _run_node_stickman_worker(plan, job_dir)
    return _finalize_clip_artifacts(scenes_payload)


def render_produced_stickman_clips(
    *,
    storyboard: ProducedStoryboard,
    tts_artifacts: list[ProducedTtsArtifact],
    job_dir: Path,
    config: AppConfig,
    visual_style: VisualStyleType,
    encoder: VideoEncoderType,
    ambient_audio_path: str | None = None,
    bg_plates: dict[int, Path] | None = None,
) -> list[ClipArtifact]:
    style_id = resolve_node_render_style(visual_style)
    fps = config.stickman_fps
    clips_dir = job_dir / "clips"
    images_dir = job_dir / "images"
    sfx_cache_dir = job_dir / "_sfx_cache"
    base_seed = compute_base_seed(storyboard.produced_id)

    tts_by_beat = {t.beat_index: t for t in tts_artifacts if t.beat_index is not None}
    is_dialogue = storyboard.narrative_mode == "dialogue"
    scenes_payload: list[dict[str, Any]] = []

    for scene in storyboard.scenes:
        scene_beats = [b for b in storyboard.beats if b.scene_index == scene.scene_index]
        beats: list[dict[str, Any]] = []
        for beat in scene_beats:
            b_art = tts_by_beat.get(beat.beat_index)
            rms = extract_rms_envelope(b_art.file_path if b_art else None, fps=fps)
            action, reaction = infer_stickman_action_and_reaction(
                text=beat.text_en,
                emotion=beat.emotion,
                badge_text=beat.badge_text,
                role=scene.role,
                style_id=style_id,
            )
            if beat.stickman_action:
                action = beat.stickman_action
            prop = beat.stickman_prop or infer_stage_prop(beat.text_en, storyboard.setting, storyboard.genre)
            beats.append(
                {
                    "speakerId": beat.speaker_id,
                    "localStartSec": round(max(0.0, beat.start_sec - scene.timeline_start_sec), 3),
                    "localEndSec": round(max(0.2, beat.end_sec - scene.timeline_start_sec), 3),
                    "action": action,
                    "prop": prop,
                    "reactionIcon": reaction,
                    "badgeText": beat.badge_text,
                    "highlightPhrase": beat.highlight_phrase,
                    "rms": rms,
                }
            )

        target_dur = max(5.0, math.ceil(scene.clip_trim_duration_sec + 0.5))
        sfx_cues = plan_scene_sfx_cues(
            style_id=style_id,
            scene_index=scene.scene_index,
            scene_duration_sec=target_dur,
            beats=beats,
            sfx_dir=config.sfx_assets_dir,
            cache_dir=sfx_cache_dir,
            enabled=config.stickman_sfx_enabled,
        )
        plate = bg_plates.get(scene.scene_index) if bg_plates else None
        clean_kw = re.sub(r"[^A-Za-z0-9 \-]", "", storyboard.title_en).strip()[:18] or storyboard.genre.upper()
        wb_kw = clean_kw if scene.scene_index == 1 else (
            storyboard.key_phrases[0].phrase.upper()
            if storyboard.key_phrases and scene.scene_index == 2
            else scene.role.upper()
        )

        scenes_payload.append(
            {
                "sceneIndex": scene.scene_index,
                "role": scene.role,
                "timelineStartSec": scene.timeline_start_sec,
                "durationSec": target_dur,
                "setting": storyboard.setting,
                "defaultAction": "calm_gaze" if style_id == "b10-slice-of-life" else "talk_gesturing",
                "defaultProp": infer_stage_prop(storyboard.title_en, storyboard.setting, storyboard.genre),
                "whiteboardKeyword": wb_kw,
                "whiteboardSubLabel": storyboard.genre.upper(),
                "bgPlatePath": str(plate) if plate and plate.exists() else None,
                "outputClipPath": str(clips_dir / f"scene-{scene.scene_index}.mp4"),
                "keyframePngPath": str(images_dir / f"scene-{scene.scene_index}.png"),
                "beats": beats,
                "sfxCues": sfx_cues,
            }
        )

    sp_a = storyboard.speakers[0]
    sp_b = storyboard.speakers[1] if len(storyboard.speakers) > 1 else sp_a
    plan = {
        "styleId": style_id,
        "fps": fps,
        "encoder": encoder,
        "seed": base_seed,
        "isDialogue": is_dialogue,
        "setting": storyboard.setting,
        "speakerAColor": sp_a.accent_color,
        "speakerBColor": sp_b.accent_color,
        "ambientAudioPath": ambient_audio_path or None,
        "castAccessories": infer_cast_accessories(
            genre=storyboard.genre,
            setting=storyboard.setting,
            explicit=storyboard.cast_accessories,
        ),
        "scenes": scenes_payload,
    }
    _run_node_stickman_worker(plan, job_dir)
    return _finalize_clip_artifacts(scenes_payload)
