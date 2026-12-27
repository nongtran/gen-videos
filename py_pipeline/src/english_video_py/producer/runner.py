from __future__ import annotations

import math
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.composer.ffmpeg_composer import compose_produced_video
from english_video_py.composer.ffprobe import probe_media
from english_video_py.media.image_generator import generate_mock_clip
from english_video_py.media.ken_burns import (
    animate_image_to_clip,
    select_motion_preset_for_scene,
)
from english_video_py.media.prompt_builder import (
    build_b2_person_free_plate_prompt,
    build_produced_still_prompt,
    compute_base_seed,
)
from english_video_py.models import (
    ClipArtifact,
    ClipProviderType,
    ProducedJobState,
    ProducedRenderedOverlays,
    ProducedStoryboard,
    ProducerBrief,
    StageTelemetry,
    StickmanBgMode,
    VideoEncoderType,
    VisualStyleType,
)
from english_video_py.pipeline.runner import PipelineSession, _is_valid_image, _is_valid_video
from english_video_py.producer.blueprints import (
    get_genre_blueprint,
    load_genre_registry,
    resolve_ambient_audio_for_genre,
)
from english_video_py.producer.planner import (
    create_produced_storyboard,
    resolve_produced_timeline,
    save_produced_artifacts,
)
from english_video_py.producer.state_store import (
    create_initial_produced_state,
    get_produced_job_dir,
    load_produced_job_state,
    resolve_existing_produced_job,
    save_produced_job_state,
)
from english_video_py.producer.validator import QualityReport, validate_produced_storyboard
from english_video_py.stickman.bridge import render_produced_stickman_clips
from english_video_py.stickman.contact_sheet import generate_preview_contact_sheet
from english_video_py.stickman.styles import resolve_visual_style
from english_video_py.tts.tts_generator import TtsGeneratorOptions


@dataclass
class GenerateProducedOptions:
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
    produced_id_override: str | None = None


def _build_speaker_tts_options_map(
    session: PipelineSession,
    storyboard: ProducedStoryboard,
    *,
    mock_tts: bool,
) -> dict[str, TtsGeneratorOptions]:
    cfg = session.config
    opts_map: dict[str, TtsGeneratorOptions] = {}
    for sp in storyboard.speakers:
        opts_map[sp.id] = TtsGeneratorOptions(
            provider=cfg.tts_provider,
            kokoro_voice=sp.voice_kokoro,
            kokoro_dtype=cfg.tts_kokoro_dtype,
            speed=storyboard.tts_speed,
            voice=sp.voice_edge,
            mac_voice=sp.voice_mac,
            mac_wpm=cfg.tts_mac_wpm,
            base_rate="+0%",
            gemini_api_key=cfg.gemini_api_key,
            gemini_voice=sp.voice_gemini,
            use_mock=mock_tts,
        )
    return opts_map


def _print_quality_report(report: QualityReport) -> None:
    for err in report.errors:
        print(f"  [qc][error] {err}")
    for warn in report.warnings:
        print(f"  [qc][warn]  {warn}")


def plan_produced_job(
    session: PipelineSession,
    brief: ProducerBrief,
    *,
    use_gemini_prompts: bool = True,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
    produced_id_override: str | None = None,
    visual_style: VisualStyleType | None = None,
) -> tuple[ProducedStoryboard, Path, ProducedJobState, QualityReport]:
    registry = load_genre_registry(session.config.producer_genres_config_path)
    storyboard, blueprint = create_produced_storyboard(
        brief,
        session.config,
        registry=registry,
        use_gemini=use_gemini_prompts,
        voice_a_override=voice_a_override,
        voice_b_override=voice_b_override,
        produced_id_override=produced_id_override,
        visual_style=visual_style,
    )
    job_dir = get_produced_job_dir(session.config.output_dir, storyboard.produced_id)
    existing = load_produced_job_state(job_dir)

    qc_report = validate_produced_storyboard(
        storyboard,
        blueprint,
        output_dir=session.config.output_dir,
    )
    _print_quality_report(qc_report)
    if not qc_report.ok:
        raise ValueError("Producer QC validation failed: " + " | ".join(qc_report.errors))

    state = existing or create_initial_produced_state(
        produced_id=storyboard.produced_id,
        genre=storyboard.genre,
        narrative_mode=storyboard.narrative_mode,
        title=storyboard.title_en,
        level=storyboard.level,
        context=storyboard.context,
        num_scenes=len(storyboard.scenes),
    )
    state.genre = storyboard.genre
    state.narrative_mode = storyboard.narrative_mode
    state.title = storyboard.title_en
    state.word = storyboard.title_en
    state.level = storyboard.level
    state.context = storyboard.context

    sb_path, _, meta_path, brief_path = save_produced_artifacts(storyboard, brief, job_dir)
    state.brief_path = str(brief_path) if brief_path else state.brief_path
    state.storyboard_path = str(sb_path)
    state.metadata_path = str(meta_path)
    if state.status == "failed":
        state.status = "planned"
    save_produced_job_state(job_dir, state)
    return storyboard, job_dir, state, qc_report


def run_produced_generate_job(
    session: PipelineSession,
    brief: ProducerBrief | None = None,
    options: GenerateProducedOptions | None = None,
) -> tuple[ProducedJobState, StageTelemetry]:
    opts = options or GenerateProducedOptions()
    provider: ClipProviderType = (
        "mock" if opts.mock_flow else (opts.video_provider or session.config.video_provider)
    )
    encoder: VideoEncoderType = opts.encoder or session.config.video_encoder
    parallel = session.config.parallel_stages if opts.parallel_stages is None else opts.parallel_stages
    wall_t0 = time.perf_counter()
    registry = load_genre_registry(session.config.producer_genres_config_path)

    # 1. Resolve or plan storyboard
    plan_t0 = time.perf_counter()
    existing_state: ProducedJobState | None = None
    job_dir: Path | None = None
    storyboard: ProducedStoryboard | None = None

    if brief is None:
        if not opts.produced_id_override:
            raise ValueError("Provide either a ProducerBrief or produced_id_override.")
        resolved = resolve_existing_produced_job(session.config.output_dir, opts.produced_id_override)
        if not resolved:
            raise RuntimeError(
                f'No existing produced job found for "{opts.produced_id_override}" in {session.config.output_dir / "produced"}'
            )
        job_dir, existing_state, _ = resolved
        sb_file = job_dir / "storyboard.json"
        storyboard = ProducedStoryboard.model_validate_json(sb_file.read_text(encoding="utf-8"))
        if opts.visual_style and opts.visual_style != "auto" and storyboard.visual_style != opts.visual_style:
            storyboard = storyboard.model_copy(update={"visual_style": opts.visual_style})
        state = existing_state
    else:
        storyboard, job_dir, state, _ = plan_produced_job(
            session,
            brief,
            use_gemini_prompts=opts.use_gemini_prompts,
            voice_a_override=opts.voice_a_override,
            voice_b_override=opts.voice_b_override,
            produced_id_override=opts.produced_id_override,
            visual_style=opts.visual_style,
        )
        resolved_existing = resolve_existing_produced_job(
            session.config.output_dir, storyboard.produced_id
        )
        if resolved_existing:
            existing_state = resolved_existing[1]
            if resolved_existing[2]:  # archived
                job_dir = resolved_existing[0]
                state = existing_state

    assert storyboard is not None and job_dir is not None
    blueprint = get_genre_blueprint(storyboard.genre, registry)

    telemetry = StageTelemetry(
        vocab_id=storyboard.produced_id,
        word=storyboard.title_en,
        provider=provider,
        encoder=encoder,
        compose_mode="standard",
        parallel_stages=parallel,
    )
    telemetry.plan_sec = time.perf_counter() - plan_t0

    if (
        not opts.force
        and existing_state
        and existing_state.status in ("composed", "published")
        and existing_state.final_video_path
        and Path(existing_state.final_video_path).exists()
    ):
        print(
            f"[skip] {storyboard.produced_id} ({storyboard.title_en}) already "
            f"{existing_state.status} at {existing_state.final_video_path}"
        )
        telemetry.total_wall_sec = time.perf_counter() - wall_t0
        return existing_state, telemetry

    print(
        f"\n=== [PY][PRODUCE][{storyboard.genre}/{storyboard.narrative_mode}][{storyboard.level}] "
        f"{storyboard.produced_id} — {storyboard.title_en} ==="
    )

    state.status = "in_progress"
    state.last_error = None
    save_produced_job_state(job_dir, state)

    try:
        # 2. TTS FIRST (exact spoken durations drive beat timings + scene lengths)
        tts_t0 = time.perf_counter()
        speaker_opts = _build_speaker_tts_options_map(session, storyboard, mock_tts=opts.mock_tts)
        tts_artifacts, tts_load_sec = session.tts_engine.generate_produced_tts(
            storyboard,
            job_dir,
            speaker_opts,
            existing=None if opts.force else state.tts,
        )
        telemetry.tts_model_load_sec = tts_load_sec
        telemetry.tts_sec = time.perf_counter() - tts_t0
        state.tts = tts_artifacts

        beat_durs = [
            float(a.duration_sec or 2.4) for a in tts_artifacts if a.beat_index is not None
        ]
        outro_art = next((a for a in tts_artifacts if a.key == "outro"), None)
        outro_dur = float(outro_art.duration_sec) if outro_art and outro_art.duration_sec else None
        storyboard = resolve_produced_timeline(
            storyboard, beat_durations=beat_durs, outro_duration=outro_dur
        )
        save_produced_artifacts(storyboard, brief, job_dir)
        save_produced_job_state(job_dir, state)
        print(
            f"  [tts] {len(beat_durs)} beat(s){' + outro' if outro_art else ''} synthesized -> "
            f"total timeline {storyboard.total_duration_sec:.2f}s"
        )

        # 3. Overlap GPU image gen + CPU Ken Burns (with per-genre ambient track) + Playwright Overlays
        images_dir = job_dir / "images"
        clips_dir = job_dir / "clips"
        images_dir.mkdir(parents=True, exist_ok=True)
        clips_dir.mkdir(parents=True, exist_ok=True)

        ambient_track = resolve_ambient_audio_for_genre(storyboard.genre, session.config)
        if ambient_track:
            print(f"  [audio] Using genre ambient track: {Path(ambient_track).name}")

        base_seed = compute_base_seed(storyboard.produced_id)
        num_scenes = len(storyboard.scenes)
        clips: list[ClipArtifact] = [ClipArtifact(sceneIndex=i) for i in range(1, num_scenes + 1)]

        def _run_overlays() -> tuple[ProducedRenderedOverlays, float]:
            t0 = time.perf_counter()
            rendered = session.overlay_renderer.render_produced_overlays(storyboard, job_dir)
            return rendered, time.perf_counter() - t0

        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="prod-pipe") as pool:
            ov_future: Future[tuple[ProducedRenderedOverlays, float]] | None = None
            kb_futures: list[tuple[int, Future[tuple[ClipArtifact, float]]]] = []

            if parallel:
                ov_future = pool.submit(_run_overlays)

            if provider == "stickman":
                resolved_style = resolve_visual_style(
                    opts.visual_style or storyboard.visual_style,
                    pipeline_format="produced",
                    genre=storyboard.genre,
                    blueprint_style=blueprint.default_stickman_style,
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
                print(
                    f"  [stickman] Rendering {num_scenes} animated {storyboard.genre} scenes "
                    f"(style={resolved_style})..."
                )
                clips = render_produced_stickman_clips(
                    storyboard=storyboard,
                    tts_artifacts=tts_artifacts,
                    job_dir=job_dir,
                    config=session.config,
                    visual_style=resolved_style,
                    encoder=encoder,
                    ambient_audio_path=ambient_track,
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

                    reuse_cached = (not opts.force) and bool(existing_state) and _is_valid_image(image_path)
                    if not reuse_cached:
                        still_prompt = build_produced_still_prompt(
                            scene, storyboard, blueprint.still_photo_directive
                        )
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
                            ambient_audio_path=ambient_track,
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
            save_produced_job_state(job_dir, state)

            if ov_future is not None:
                overlays, ov_sec = ov_future.result()
            else:
                overlays, ov_sec = _run_overlays()
            telemetry.overlays_sec = ov_sec
            state.overlay_paths = overlays
            save_produced_job_state(job_dir, state)

        # 4. Final Dynamic FFmpeg Compose
        comp_t0 = time.perf_counter()
        final_video_path = job_dir / "final.mp4"
        composed = compose_produced_video(
            storyboard=storyboard,
            clips=clips,
            tts=tts_artifacts,
            overlays=overlays,
            output_path=final_video_path,
            encoder=encoder,
        )
        telemetry.compose_sec = time.perf_counter() - comp_t0

        state.title = storyboard.title_en
        state.word = storyboard.title_en
        state.final_video_path = str(composed.output_path)
        state.final_duration_sec = composed.duration_sec
        try:
            sheet = generate_preview_contact_sheet(composed.output_path, job_dir / "preview-sheet.png")
            state.preview_sheet_path = str(sheet)
        except Exception as sheet_err:
            print(f"  [warn] Contact sheet generation skipped: {sheet_err}")
        state.status = "composed"
        save_produced_job_state(job_dir, state)

        telemetry.total_wall_sec = time.perf_counter() - wall_t0
        print(
            f"✓ [PY][PRODUCE] Done: {composed.output_path} ({composed.width}x{composed.height}, "
            f"{composed.duration_sec:.2f}s) in {telemetry.total_wall_sec:.2f}s"
        )
        return state, telemetry
    except Exception as err:
        state.status = "failed"
        state.last_error = str(err)
        save_produced_job_state(job_dir, state)
        raise


def run_produced_compose_only_job(
    session: PipelineSession,
    produced_id: str,
    *,
    mock_tts: bool = False,
    force_tts: bool = False,
    encoder: VideoEncoderType | None = None,
) -> tuple[ProducedJobState, StageTelemetry]:
    resolved = resolve_existing_produced_job(session.config.output_dir, produced_id)
    if not resolved:
        raise RuntimeError(
            f'No existing produced job found for "{produced_id}" in {session.config.output_dir / "produced"}'
        )
    job_dir, state, _ = resolved
    storyboard = ProducedStoryboard.model_validate_json(
        (job_dir / "storyboard.json").read_text(encoding="utf-8")
    )
    enc = encoder or session.config.video_encoder
    telemetry = StageTelemetry(
        vocab_id=produced_id,
        word=storyboard.title_en,
        provider="compose-only",
        encoder=enc,
        compose_mode="standard",
        parallel_stages=session.config.parallel_stages,
    )
    t_wall = time.perf_counter()

    t0 = time.perf_counter()
    speaker_opts = _build_speaker_tts_options_map(session, storyboard, mock_tts=mock_tts)
    tts_artifacts, tts_load = session.tts_engine.generate_produced_tts(
        storyboard,
        job_dir,
        speaker_opts,
        existing=None if force_tts else state.tts,
    )
    telemetry.tts_model_load_sec = tts_load
    telemetry.tts_sec = time.perf_counter() - t0
    state.tts = tts_artifacts

    beat_durs = [float(a.duration_sec or 2.4) for a in tts_artifacts if a.beat_index is not None]
    outro_art = next((a for a in tts_artifacts if a.key == "outro"), None)
    outro_dur = float(outro_art.duration_sec) if outro_art and outro_art.duration_sec else None
    storyboard = resolve_produced_timeline(
        storyboard, beat_durations=beat_durs, outro_duration=outro_dur
    )
    save_produced_artifacts(storyboard, None, job_dir)

    t0 = time.perf_counter()
    overlays = session.overlay_renderer.render_produced_overlays(storyboard, job_dir)
    telemetry.overlays_sec = time.perf_counter() - t0
    state.overlay_paths = overlays

    t0 = time.perf_counter()
    final_video_path = job_dir / "final.mp4"
    composed = compose_produced_video(
        storyboard=storyboard,
        clips=state.clips,
        tts=tts_artifacts,
        overlays=overlays,
        output_path=final_video_path,
        encoder=enc,
    )
    telemetry.compose_sec = time.perf_counter() - t0

    state.title = storyboard.title_en
    state.word = storyboard.title_en
    state.final_video_path = str(composed.output_path)
    state.final_duration_sec = composed.duration_sec
    state.status = "composed"
    save_produced_job_state(job_dir, state)
    telemetry.total_wall_sec = time.perf_counter() - t_wall
    return state, telemetry
