from __future__ import annotations

import math
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.composer.ffmpeg_composer import compose_conversation_video
from english_video_py.composer.ffprobe import probe_media
from english_video_py.conversation_grouper import VocabGroupPack
from english_video_py.conversation_planner import (
    create_conversation_storyboard,
    resolve_conversation_timeline,
    save_conversation_artifacts,
)
from english_video_py.media.image_generator import generate_mock_clip
from english_video_py.media.ken_burns import (
    animate_image_to_clip,
    select_motion_preset_for_scene,
)
from english_video_py.media.prompt_builder import (
    build_b2_person_free_plate_prompt,
    build_conversation_still_prompt,
    compute_base_seed,
)
from english_video_py.models import (
    ClipArtifact,
    ClipProviderType,
    ConversationJobState,
    ConversationRenderedOverlays,
    ConversationStoryboard,
    StageTelemetry,
    StickmanBgMode,
    VideoEncoderType,
    VisualStyleType,
)
from english_video_py.pipeline.conversation_state_store import (
    create_initial_conversation_state,
    get_conversation_job_dir,
    load_conversation_job_state,
    resolve_existing_conversation_job,
    save_conversation_job_state,
)
from english_video_py.pipeline.runner import PipelineSession, _is_valid_image, _is_valid_video
from english_video_py.stickman.bridge import render_conversation_stickman_clips
from english_video_py.stickman.contact_sheet import generate_preview_contact_sheet
from english_video_py.stickman.styles import resolve_visual_style
from english_video_py.tts.tts_generator import TtsGeneratorOptions


@dataclass
class GenerateConversationOptions:
    video_provider: ClipProviderType | None = None
    visual_style: VisualStyleType | None = None
    stickman_bg_mode: StickmanBgMode | None = None
    mock_flow: bool = False
    mock_tts: bool = False
    use_gemini_prompts: bool = True
    force: bool = False
    encoder: VideoEncoderType | None = None
    parallel_stages: bool | None = None
    voice_a_override: str | None = None
    voice_b_override: str | None = None


def _build_speaker_tts_options(
    session: PipelineSession,
    storyboard: ConversationStoryboard,
    *,
    mock_tts: bool,
) -> tuple[TtsGeneratorOptions, TtsGeneratorOptions]:
    cfg = session.config
    sp_a, sp_b = storyboard.speakers[0], storyboard.speakers[1]
    opts_a = TtsGeneratorOptions(
        provider=cfg.tts_provider,
        kokoro_voice=sp_a.voice_kokoro,
        kokoro_dtype=cfg.tts_kokoro_dtype,
        speed=cfg.conv_tts_speed,
        voice=sp_a.voice_edge,
        mac_voice=sp_a.voice_mac,
        mac_wpm=cfg.tts_mac_wpm,
        base_rate="+0%",
        gemini_api_key=cfg.gemini_api_key,
        gemini_voice=sp_a.voice_gemini,
        use_mock=mock_tts,
    )
    opts_b = TtsGeneratorOptions(
        provider=cfg.tts_provider,
        kokoro_voice=sp_b.voice_kokoro,
        kokoro_dtype=cfg.tts_kokoro_dtype,
        speed=cfg.conv_tts_speed,
        voice=sp_b.voice_edge,
        mac_voice=sp_b.voice_mac,
        mac_wpm=cfg.tts_mac_wpm,
        base_rate="+0%",
        gemini_api_key=cfg.gemini_api_key,
        gemini_voice=sp_b.voice_gemini,
        use_mock=mock_tts,
    )
    return opts_a, opts_b


def plan_conversation_pack(
    session: PipelineSession,
    pack: VocabGroupPack,
    *,
    use_gemini_prompts: bool = True,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
    visual_style: VisualStyleType | None = None,
) -> tuple[ConversationStoryboard, Path, ConversationJobState]:
    job_dir = get_conversation_job_dir(session.config.output_dir, pack.conversation_id)
    existing = load_conversation_job_state(job_dir)

    storyboard = create_conversation_storyboard(
        pack,
        session.config,
        use_gemini=use_gemini_prompts,
        voice_a_override=voice_a_override,
        voice_b_override=voice_b_override,
        visual_style=visual_style,
    )
    state = existing or create_initial_conversation_state(
        conversation_id=pack.conversation_id,
        title=storyboard.title_en,
        level=pack.level,
        vocab_words=pack.words,
        num_scenes=len(storyboard.scenes),
    )
    state.title = storyboard.title_en
    state.word = ", ".join(pack.words)
    state.vocab_words = pack.words

    sb_path, _, meta_path = save_conversation_artifacts(storyboard, job_dir)
    state.storyboard_path = str(sb_path)
    state.metadata_path = str(meta_path)
    if state.status == "failed":
        state.status = "planned"
    save_conversation_job_state(job_dir, state)
    return storyboard, job_dir, state


def run_conversation_generate_job(
    session: PipelineSession,
    pack: VocabGroupPack,
    options: GenerateConversationOptions | None = None,
) -> tuple[ConversationJobState, StageTelemetry]:
    opts = options or GenerateConversationOptions()
    provider: ClipProviderType = (
        "mock" if opts.mock_flow else (opts.video_provider or session.config.video_provider)
    )
    encoder: VideoEncoderType = opts.encoder or session.config.video_encoder
    parallel = session.config.parallel_stages if opts.parallel_stages is None else opts.parallel_stages

    telemetry = StageTelemetry(
        vocab_id=pack.conversation_id,
        word=", ".join(pack.words),
        provider=provider,
        encoder=encoder,
        compose_mode="standard",
        parallel_stages=parallel,
    )
    wall_t0 = time.perf_counter()

    resolved = resolve_existing_conversation_job(session.config.output_dir, pack.conversation_id)
    job_dir = resolved[0] if resolved else get_conversation_job_dir(session.config.output_dir, pack.conversation_id)
    existing_state = resolved[1] if resolved else None

    if (
        not opts.force
        and existing_state
        and existing_state.status in ("composed", "published")
        and existing_state.final_video_path
        and Path(existing_state.final_video_path).exists()
    ):
        print(
            f"[skip] {pack.conversation_id} ({', '.join(pack.words)}) already "
            f"{existing_state.status} at {existing_state.final_video_path}"
        )
        telemetry.total_wall_sec = time.perf_counter() - wall_t0
        return existing_state, telemetry

    print(f"\n=== [PY][CONV][{pack.level}] {pack.conversation_id} ({', '.join(pack.words)}) ===")

    # 1. Load or plan conversation storyboard
    plan_t0 = time.perf_counter()
    storyboard_file = job_dir / "storyboard.json"
    if not opts.force and storyboard_file.exists():
        storyboard = ConversationStoryboard.model_validate_json(
            storyboard_file.read_text(encoding="utf-8")
        )
        if opts.visual_style and opts.visual_style != "auto" and storyboard.visual_style != opts.visual_style:
            storyboard = storyboard.model_copy(update={"visual_style": opts.visual_style})
        elif storyboard.visual_style == "auto":
            resolved_st = resolve_visual_style(
                session.config.stickman_style,
                pipeline_format="daily-conversation",
                provider=provider,
            )
            storyboard = storyboard.model_copy(update={"visual_style": resolved_st})
        state = existing_state or create_initial_conversation_state(
            conversation_id=pack.conversation_id,
            title=storyboard.title_en,
            level=pack.level,
            vocab_words=pack.words,
            num_scenes=len(storyboard.scenes),
        )
    else:
        storyboard, job_dir, state = plan_conversation_pack(
            session,
            pack,
            use_gemini_prompts=opts.use_gemini_prompts,
            voice_a_override=opts.voice_a_override,
            voice_b_override=opts.voice_b_override,
            visual_style=opts.visual_style,
        )
    telemetry.plan_sec = time.perf_counter() - plan_t0

    state.status = "in_progress"
    state.last_error = None
    save_conversation_job_state(job_dir, state)

    try:
        # 2. TTS FIRST (exact spoken durations drive the conversation timeline)
        tts_t0 = time.perf_counter()
        opts_a, opts_b = _build_speaker_tts_options(session, storyboard, mock_tts=opts.mock_tts)
        tts_artifacts, tts_load_sec = session.tts_engine.generate_conversation_tts(
            storyboard,
            job_dir,
            opts_a,
            opts_b,
            existing=None if opts.force else state.tts,
        )
        telemetry.tts_model_load_sec = tts_load_sec
        telemetry.tts_sec = time.perf_counter() - tts_t0
        state.tts = tts_artifacts

        turn_durs = [
            float(a.duration_sec or 2.5) for a in tts_artifacts if a.turn_index is not None
        ]
        recap_art = next((a for a in tts_artifacts if a.key == "recap"), None)
        recap_dur = float(recap_art.duration_sec or 3.5) if recap_art else 3.5
        storyboard = resolve_conversation_timeline(
            storyboard, turn_durations=turn_durs, recap_duration=recap_dur
        )
        save_conversation_artifacts(storyboard, job_dir)
        save_conversation_job_state(job_dir, state)
        print(
            f"  [tts] {len(turn_durs)} turns + recap synthesized -> "
            f"total timeline {storyboard.total_duration_sec:.2f}s"
        )

        # 3. Overlap GPU image generation with CPU Ken Burns + Playwright Dialogue Overlays
        images_dir = job_dir / "images"
        clips_dir = job_dir / "clips"
        images_dir.mkdir(parents=True, exist_ok=True)
        clips_dir.mkdir(parents=True, exist_ok=True)

        base_seed = compute_base_seed(storyboard.conversation_id)
        num_scenes = len(storyboard.scenes)
        clips: list[ClipArtifact] = [
            ClipArtifact(sceneIndex=i) for i in range(1, num_scenes + 1)
        ]

        def _run_overlays() -> tuple[ConversationRenderedOverlays, float]:
            t0 = time.perf_counter()
            rendered = session.overlay_renderer.render_conversation_overlays(storyboard, job_dir)
            return rendered, time.perf_counter() - t0

        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="conv-pipe") as pool:
            ov_future: Future[tuple[ConversationRenderedOverlays, float]] | None = None
            kb_futures: list[tuple[int, Future[tuple[ClipArtifact, float]]]] = []

            if parallel:
                ov_future = pool.submit(_run_overlays)

            if provider == "stickman":
                resolved_style = resolve_visual_style(
                    opts.visual_style or storyboard.visual_style,
                    pipeline_format="daily-conversation",
                    provider="stickman",
                )
                bg_mode = opts.stickman_bg_mode or session.config.stickman_bg_mode
                bg_plates: dict[int, Path] = {}
                if bg_mode == "ai-plate" and resolved_style == "b2-colorful":
                    img_gen = session._get_image_generator("local-image")
                    for i, scene in enumerate(storyboard.scenes):
                        plate_path = images_dir / f"plate-{scene.scene_index}.png"
                        if not _is_valid_image(plate_path) or opts.force:
                            img_gen.generate_image(
                                prompt=build_b2_person_free_plate_prompt(storyboard.setting, scene.role),
                                output_path=plate_path,
                                seed=base_seed + 100 + i,
                            )
                        bg_plates[scene.scene_index] = plate_path

                t_sm = time.perf_counter()
                print(f"  [stickman] Rendering {num_scenes} animated conversation scenes (style={resolved_style})...")
                clips = render_conversation_stickman_clips(
                    storyboard=storyboard,
                    tts_artifacts=tts_artifacts,
                    job_dir=job_dir,
                    config=session.config,
                    visual_style=resolved_style,
                    encoder=encoder,
                    bg_plates=bg_plates or None,
                )
                telemetry.ken_burns_sec = [round((time.perf_counter() - t_sm) / max(1, num_scenes), 4)] * num_scenes
            elif provider == "mock":
                for i, scene in enumerate(storyboard.scenes):
                    clip_path = clips_dir / f"scene-{scene.scene_index}.mp4"
                    target_dur = max(4.0, math.ceil(scene.clip_trim_duration_sec + 0.5))
                    t0 = time.perf_counter()
                    generate_mock_clip(clip_path, scene.scene_index, duration_sec=target_dur)
                    probed = probe_media(clip_path)
                    telemetry.ken_burns_sec.append(time.perf_counter() - t0)
                    clips[i] = ClipArtifact(
                        sceneIndex=scene.scene_index,
                        status="completed",
                        filePath=str(clip_path),
                        durationSec=probed.duration_sec,
                        provider="mock",
                        updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                    )
            else:
                img_gen = session._get_image_generator(provider)
                scene1_img_path: Path | None = None

                for i, scene in enumerate(storyboard.scenes):
                    image_path = images_dir / f"scene-{scene.scene_index}.png"
                    clip_path = clips_dir / f"scene-{scene.scene_index}.mp4"
                    motion_preset = select_motion_preset_for_scene(scene.scene_index, base_seed + i)
                    target_dur = max(5.0, math.ceil(scene.clip_trim_duration_sec + 0.5))

                    prev = (
                        state.clips[i]
                        if (not opts.force and i < len(state.clips))
                        else None
                    )
                    if prev and prev.status == "completed" and prev.file_path:
                        valid_vid, vid_dur = _is_valid_video(Path(prev.file_path))
                        if valid_vid and vid_dur >= scene.clip_trim_duration_sec - 0.1:
                            if scene.scene_index == 1 and _is_valid_image(image_path):
                                scene1_img_path = image_path
                            clips[i] = prev
                            telemetry.image_gen_sec.append(0.0)
                            telemetry.ken_burns_sec.append(0.0)
                            continue

                    reuse_cached_image = (not opts.force) and bool(existing_state) and _is_valid_image(image_path)
                    if not reuse_cached_image:
                        still_prompt = build_conversation_still_prompt(scene, storyboard)
                        scene_seed = base_seed + i
                        print(
                            f"  [{img_gen.provider_name}] Generating Scene {scene.scene_index}/{num_scenes} "
                            f"({scene.role}) image (seed={scene_seed})..."
                        )
                        res = img_gen.generate_image(
                            prompt=still_prompt,
                            output_path=image_path,
                            seed=scene_seed,
                            reference_image_path=scene1_img_path if scene.scene_index > 1 else None,
                        )
                        telemetry.mflux_model_load_sec += res.model_load_sec
                        telemetry.image_gen_sec.append(res.inference_sec)
                    else:
                        print(
                            f"  [{img_gen.provider_name}] Reusing cached Scene {scene.scene_index}/{num_scenes} image"
                        )
                        telemetry.image_gen_sec.append(0.0)

                    if scene.scene_index == 1:
                        scene1_img_path = image_path

                    def _animate_scene(
                        sc=scene,
                        img_p=image_path,
                        clp_p=clip_path,
                        preset=motion_preset,
                        dur=target_dur,
                    ) -> tuple[ClipArtifact, float]:
                        t_kb = time.perf_counter()
                        probed = animate_image_to_clip(
                            image_path=img_p,
                            output_path=clp_p,
                            preset=preset,
                            duration_sec=dur,
                            fps=30,
                            encoder=encoder,
                            ambient_audio_path=session.config.ambient_audio_path or None,
                            ambient_audio_offset_sec=sc.timeline_start_sec,
                        )
                        kb_sec = time.perf_counter() - t_kb
                        art = ClipArtifact(
                            sceneIndex=sc.scene_index,
                            status="completed",
                            filePath=str(clp_p),
                            imagePath=str(img_p),
                            motionPreset=preset,
                            durationSec=probed.duration_sec,
                            provider=provider,
                            updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                        )
                        return art, kb_sec

                    if parallel:
                        kb_futures.append((i, pool.submit(_animate_scene)))
                    else:
                        art, kb_sec = _animate_scene()
                        clips[i] = art
                        telemetry.ken_burns_sec.append(kb_sec)

            if kb_futures:
                kb_times = [0.0] * num_scenes
                for idx, fut in kb_futures:
                    art, kb_sec = fut.result()
                    clips[idx] = art
                    kb_times[idx] = kb_sec
                telemetry.ken_burns_sec = kb_times

            state.clips = clips
            save_conversation_job_state(job_dir, state)

            if ov_future is not None:
                overlays, ov_sec = ov_future.result()
            else:
                overlays, ov_sec = _run_overlays()
            telemetry.overlays_sec = ov_sec
            state.overlay_paths = overlays
            save_conversation_job_state(job_dir, state)

        # 4. Final Dynamic FFmpeg Compose
        comp_t0 = time.perf_counter()
        final_video_path = job_dir / "final.mp4"
        composed = compose_conversation_video(
            storyboard=storyboard,
            clips=clips,
            tts=tts_artifacts,
            overlays=overlays,
            output_path=final_video_path,
            encoder=encoder,
        )
        telemetry.compose_sec = time.perf_counter() - comp_t0

        state.title = storyboard.title_en
        state.final_video_path = str(composed.output_path)
        state.final_duration_sec = composed.duration_sec
        try:
            sheet = generate_preview_contact_sheet(composed.output_path, job_dir / "preview-sheet.png")
            state.preview_sheet_path = str(sheet)
        except Exception as sheet_err:
            print(f"  [warn] Contact sheet generation skipped: {sheet_err}")
        state.status = "composed"
        save_conversation_job_state(job_dir, state)

        telemetry.total_wall_sec = time.perf_counter() - wall_t0
        print(
            f"✓ [PY][CONV] Done: {composed.output_path} ({composed.width}x{composed.height}, "
            f"{composed.duration_sec:.2f}s) in {telemetry.total_wall_sec:.2f}s"
        )
        return state, telemetry
    except Exception as err:
        state.status = "failed"
        state.last_error = str(err)
        save_conversation_job_state(job_dir, state)
        raise


def run_conversation_compose_only_job(
    session: PipelineSession,
    conversation_id: str,
    *,
    mock_tts: bool = False,
    force_tts: bool = False,
    encoder: VideoEncoderType | None = None,
) -> tuple[ConversationJobState, StageTelemetry]:
    resolved = resolve_existing_conversation_job(session.config.output_dir, conversation_id)
    if not resolved:
        raise RuntimeError(
            f'No existing conversation job found for "{conversation_id}" in '
            f'{session.config.output_dir / "conversations"}'
        )
    job_dir, state, _ = resolved
    storyboard = ConversationStoryboard.model_validate_json(
        (job_dir / "storyboard.json").read_text(encoding="utf-8")
    )
    enc = encoder or session.config.video_encoder
    telemetry = StageTelemetry(
        vocab_id=conversation_id,
        word=state.word,
        provider="compose-only",
        encoder=enc,
        compose_mode="standard",
        parallel_stages=session.config.parallel_stages,
    )
    t_wall = time.perf_counter()

    t0 = time.perf_counter()
    opts_a, opts_b = _build_speaker_tts_options(session, storyboard, mock_tts=mock_tts)
    tts_artifacts, tts_load = session.tts_engine.generate_conversation_tts(
        storyboard,
        job_dir,
        opts_a,
        opts_b,
        existing=None if force_tts else state.tts,
    )
    telemetry.tts_model_load_sec = tts_load
    telemetry.tts_sec = time.perf_counter() - t0
    state.tts = tts_artifacts

    turn_durs = [float(a.duration_sec or 2.5) for a in tts_artifacts if a.turn_index is not None]
    recap_art = next((a for a in tts_artifacts if a.key == "recap"), None)
    recap_dur = float(recap_art.duration_sec or 3.5) if recap_art else 3.5
    storyboard = resolve_conversation_timeline(
        storyboard, turn_durations=turn_durs, recap_duration=recap_dur
    )
    save_conversation_artifacts(storyboard, job_dir)

    t0 = time.perf_counter()
    overlays = session.overlay_renderer.render_conversation_overlays(storyboard, job_dir)
    telemetry.overlays_sec = time.perf_counter() - t0
    state.overlay_paths = overlays

    t0 = time.perf_counter()
    final_video_path = job_dir / "final.mp4"
    composed = compose_conversation_video(
        storyboard=storyboard,
        clips=state.clips,
        tts=tts_artifacts,
        overlays=overlays,
        output_path=final_video_path,
        encoder=enc,
    )
    telemetry.compose_sec = time.perf_counter() - t0

    state.title = storyboard.title_en
    state.final_video_path = str(composed.output_path)
    state.final_duration_sec = composed.duration_sec
    state.status = "composed"
    save_conversation_job_state(job_dir, state)
    telemetry.total_wall_sec = time.perf_counter() - t_wall
    return state, telemetry
