from __future__ import annotations

import json
import math
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.composer.ffmpeg_composer import (
    compose_short_video,
    compose_short_video_single_pass,
)
from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import AppConfig
from english_video_py.media.image_generator import (
    GeminiApiImageGenerator,
    PersistentMfluxGenerator,
    SceneImageGenerator,
    generate_mock_clip,
)
from english_video_py.media.ken_burns import (
    animate_image_to_clip,
    select_motion_preset_for_scene,
)
from english_video_py.media.prompt_builder import (
    build_b2_person_free_plate_prompt,
    build_still_image_prompt,
    compute_base_seed,
)
from english_video_py.models import (
    ClipArtifact,
    ClipProviderType,
    ComposeModeType,
    EnrichedVocabItem,
    JobState,
    RenderedOverlays,
    StageTelemetry,
    StickmanBgMode,
    Storyboard,
    TtsArtifact,
    VideoEncoderType,
    VisualStyleType,
)
from english_video_py.pipeline.state_store import (
    create_initial_job_state,
    get_job_dir,
    load_job_state,
    resolve_existing_job,
    save_job_state,
)
from english_video_py.planner import create_storyboard, save_storyboard_artifacts
from english_video_py.renderer.overlay_renderer import PersistentOverlayRenderer
from english_video_py.stickman.bridge import render_vocab_stickman_clips
from english_video_py.stickman.contact_sheet import generate_preview_contact_sheet
from english_video_py.stickman.styles import resolve_visual_style
from english_video_py.tts.tts_generator import PersistentTtsEngine, TtsGeneratorOptions


@dataclass
class GenerateJobOptions:
    video_provider: ClipProviderType | None = None
    visual_style: VisualStyleType | None = None
    stickman_bg_mode: StickmanBgMode | None = None
    mock_flow: bool = False
    mock_tts: bool = False
    use_gemini_prompts: bool = True
    force: bool = False
    encoder: VideoEncoderType | None = None
    compose_mode: ComposeModeType | None = None
    parallel_stages: bool | None = None


def _is_valid_image(path: Path) -> bool:
    return path.exists() and path.stat().st_size >= 4096


def _is_valid_video(path: Path) -> tuple[bool, float]:
    if not path.exists():
        return False, 0.0
    try:
        info = probe_media(path)
        return (info.has_video and info.duration_sec >= 2.0), info.duration_sec
    except Exception:
        return False, 0.0


class PipelineSession:
    """Holds long-lived MLX mflux model, Kokoro ONNX engine, and Chrome overlay renderer
    across all scenes and across every video in a batch."""

    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self._mflux_gen: PersistentMfluxGenerator | None = None
        self._gemini_img_gen: GeminiApiImageGenerator | None = None
        self.tts_engine = PersistentTtsEngine()
        self.overlay_renderer = PersistentOverlayRenderer()

    def __enter__(self) -> PipelineSession:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def close(self) -> None:
        self.overlay_renderer.close()

    def _get_image_generator(self, provider: ClipProviderType) -> SceneImageGenerator:
        if self._mflux_gen is None:
            self._mflux_gen = PersistentMfluxGenerator(self.config)
        if provider == "gemini-image":
            if self._gemini_img_gen is None:
                self._gemini_img_gen = GeminiApiImageGenerator(
                    self.config, local_fallback=self._mflux_gen
                )
            return self._gemini_img_gen
        return self._mflux_gen

    def plan_single_vocab(
        self,
        vocab: EnrichedVocabItem,
        *,
        use_gemini_prompts: bool = True,
        visual_style: VisualStyleType | None = None,
    ) -> tuple[Storyboard, Path, JobState]:
        job_dir = get_job_dir(self.config.output_dir, vocab.id)
        existing = load_job_state(job_dir)
        state = existing or create_initial_job_state(vocab.id, vocab.word)

        storyboard = create_storyboard(
            vocab,
            self.config,
            use_gemini=use_gemini_prompts,
            visual_style=visual_style,
        )
        sb_path, _, meta_path = save_storyboard_artifacts(storyboard, job_dir)
        state.storyboard_path = str(sb_path)
        state.metadata_path = str(meta_path)
        if state.status == "failed":
            state.status = "planned"
        save_job_state(job_dir, state)
        return storyboard, job_dir, state

    def run_generate_job(
        self,
        vocab: EnrichedVocabItem,
        options: GenerateJobOptions | None = None,
    ) -> tuple[JobState, StageTelemetry]:
        opts = options or GenerateJobOptions()
        provider: ClipProviderType = (
            "mock" if opts.mock_flow else (opts.video_provider or self.config.video_provider)
        )
        encoder: VideoEncoderType = opts.encoder or self.config.video_encoder
        compose_mode: ComposeModeType = opts.compose_mode or self.config.compose_mode
        parallel = self.config.parallel_stages if opts.parallel_stages is None else opts.parallel_stages

        telemetry = StageTelemetry(
            vocab_id=vocab.id,
            word=vocab.word,
            provider=provider,
            encoder=encoder,
            compose_mode=compose_mode,
            parallel_stages=parallel,
        )
        wall_t0 = time.perf_counter()

        resolved = resolve_existing_job(self.config.output_dir, vocab.id)
        job_dir = resolved[0] if resolved else get_job_dir(self.config.output_dir, vocab.id)
        existing_state = resolved[1] if resolved else None

        if (
            not opts.force
            and existing_state
            and existing_state.status in ("composed", "published")
            and existing_state.final_video_path
            and Path(existing_state.final_video_path).exists()
        ):
            print(f"[skip] {vocab.word} ({vocab.id}) already {existing_state.status} at {existing_state.final_video_path}")
            telemetry.total_wall_sec = time.perf_counter() - wall_t0
            return existing_state, telemetry

        print(f"\n=== [PY][{vocab.level}] {vocab.word} ({vocab.id}) ===")

        # 1. Load or plan storyboard
        plan_t0 = time.perf_counter()
        state = existing_state or create_initial_job_state(vocab.id, vocab.word)
        storyboard_file = job_dir / "storyboard.json"
        if not opts.force and storyboard_file.exists():
            storyboard = Storyboard.model_validate_json(storyboard_file.read_text(encoding="utf-8"))
            if opts.visual_style and opts.visual_style != "auto" and storyboard.visual_style != opts.visual_style:
                storyboard = storyboard.model_copy(update={"visual_style": opts.visual_style})
                save_storyboard_artifacts(storyboard, job_dir)
            elif storyboard.visual_style == "auto":
                resolved_st = resolve_visual_style(
                    self.config.stickman_style,
                    pipeline_format="vocab",
                    provider=provider,
                )
                storyboard = storyboard.model_copy(update={"visual_style": resolved_st})
                save_storyboard_artifacts(storyboard, job_dir)
        else:
            storyboard, job_dir, state = self.plan_single_vocab(
                vocab,
                use_gemini_prompts=opts.use_gemini_prompts,
                visual_style=opts.visual_style,
            )
        telemetry.plan_sec = time.perf_counter() - plan_t0

        state.status = "in_progress"
        state.last_error = None
        save_job_state(job_dir, state)

        tts_opts = TtsGeneratorOptions(
            provider=self.config.tts_provider,
            kokoro_voice=self.config.tts_kokoro_voice,
            kokoro_dtype=self.config.tts_kokoro_dtype,
            speed=self.config.tts_speed,
            voice=self.config.tts_voice,
            mac_voice=self.config.tts_mac_voice,
            mac_wpm=self.config.tts_mac_wpm,
            base_rate=self.config.tts_rate,
            gemini_api_key=self.config.gemini_api_key,
            use_mock=opts.mock_tts,
        )

        def _run_tts() -> tuple[list[TtsArtifact], float, float]:
            t0 = time.perf_counter()
            artifacts, load_sec = self.tts_engine.generate_storyboard_tts(
                storyboard,
                job_dir,
                tts_opts,
                existing=None if opts.force else state.tts,
            )
            return artifacts, load_sec, time.perf_counter() - t0

        def _run_overlays() -> tuple[RenderedOverlays, float]:
            t0 = time.perf_counter()
            rendered = self.overlay_renderer.render_storyboard_overlays(storyboard, job_dir)
            return rendered, time.perf_counter() - t0

        try:
            images_dir = job_dir / "images"
            clips_dir = job_dir / "clips"
            images_dir.mkdir(parents=True, exist_ok=True)
            clips_dir.mkdir(parents=True, exist_ok=True)

            base_seed = compute_base_seed(storyboard.vocab_id)
            image_paths: list[Path] = []
            clips: list[ClipArtifact] = [ClipArtifact(sceneIndex=1), ClipArtifact(sceneIndex=2), ClipArtifact(sceneIndex=3)]

            with ThreadPoolExecutor(max_workers=4, thread_name_prefix="py-pipe") as pool:
                tts_future: Future[tuple[list[TtsArtifact], float, float]] | None = None
                ov_future: Future[tuple[RenderedOverlays, float]] | None = None
                kb_futures: list[tuple[int, Future[tuple[ClipArtifact, float]]]] = []

                if provider == "stickman":
                    # Run TTS first so exact 30fps RMS envelopes drive stickman mouth lip-sync
                    tts_artifacts, tts_load_sec, tts_sec = _run_tts()
                    telemetry.tts_model_load_sec = tts_load_sec
                    telemetry.tts_sec = tts_sec
                    state.tts = tts_artifacts
                    save_job_state(job_dir, state)

                    if parallel:
                        ov_future = pool.submit(_run_overlays)

                    resolved_style = resolve_visual_style(
                        opts.visual_style or storyboard.visual_style,
                        pipeline_format="vocab",
                        provider="stickman",
                    )
                    bg_mode = opts.stickman_bg_mode or self.config.stickman_bg_mode
                    bg_plates: dict[int, Path] = {}
                    if bg_mode == "ai-plate" and resolved_style == "b2-colorful":
                        img_gen = self._get_image_generator("local-image")
                        for i, scene in enumerate(storyboard.scenes):
                            plate_path = images_dir / f"plate-{scene.scene_index}.png"
                            if not _is_valid_image(plate_path) or opts.force:
                                img_gen.generate_image(
                                    prompt=build_b2_person_free_plate_prompt(storyboard.topic, scene.role),
                                    output_path=plate_path,
                                    seed=base_seed + 100 + i,
                                )
                            bg_plates[scene.scene_index] = plate_path

                    t_sm = time.perf_counter()
                    print(f"  [stickman] Rendering 3 animated 9:16 scenes (style={resolved_style})...")
                    clips = render_vocab_stickman_clips(
                        storyboard=storyboard,
                        tts_artifacts=tts_artifacts,
                        job_dir=job_dir,
                        config=self.config,
                        visual_style=resolved_style,
                        encoder=encoder,
                        bg_plates=bg_plates or None,
                    )
                    telemetry.ken_burns_sec = [round((time.perf_counter() - t_sm) / 3.0, 4)] * 3
                elif parallel:
                    # Overlap CPU TTS + Overlay rendering with Apple Silicon GPU MLX image generation
                    tts_future = pool.submit(_run_tts)
                    ov_future = pool.submit(_run_overlays)

                # Stage 2: Generate clips/images (non-stickman providers)
                if provider == "stickman":
                    pass
                elif provider == "mock":
                    for i, scene in enumerate(storyboard.scenes):
                        clip_path = clips_dir / f"scene-{scene.scene_index}.mp4"
                        t0 = time.perf_counter()
                        generate_mock_clip(clip_path, scene.scene_index, duration_sec=8.0)
                        probed = probe_media(clip_path)
                        dt = time.perf_counter() - t0
                        telemetry.ken_burns_sec.append(dt)
                        clips[i] = ClipArtifact(
                            sceneIndex=scene.scene_index,
                            status="completed",
                            filePath=str(clip_path),
                            durationSec=probed.duration_sec,
                            provider="mock",
                            updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                        )
                else:
                    img_gen = self._get_image_generator(provider)
                    scene1_img_path: Path | None = None

                    for i, scene in enumerate(storyboard.scenes):
                        image_path = images_dir / f"scene-{scene.scene_index}.png"
                        clip_path = clips_dir / f"scene-{scene.scene_index}.mp4"
                        motion_preset = select_motion_preset_for_scene(scene.scene_index, base_seed)
                        image_paths.append(image_path)

                        # Level 1 checkpoint: reuse completed valid video clip (only in standard mode)
                        prev = None if opts.force else state.clips[i]
                        if (
                            compose_mode == "standard"
                            and prev
                            and prev.status == "completed"
                            and prev.file_path
                        ):
                            valid_vid, _ = _is_valid_video(Path(prev.file_path))
                            if valid_vid:
                                if scene.scene_index == 1 and _is_valid_image(image_path):
                                    scene1_img_path = image_path
                                clips[i] = prev
                                telemetry.image_gen_sec.append(0.0)
                                telemetry.ken_burns_sec.append(0.0)
                                continue

                        # Level 2 checkpoint: reuse cached still image on resume (when existing state exists)
                        reuse_cached_image = (not opts.force) and bool(existing_state) and _is_valid_image(image_path)
                        if not reuse_cached_image:
                            still_prompt = build_still_image_prompt(scene, storyboard)
                            scene_seed = base_seed + i
                            print(
                                f"  [{img_gen.provider_name}] Generating Scene {scene.scene_index}/3 "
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
                            print(f"  [{img_gen.provider_name}] Reusing cached Scene {scene.scene_index}/3 image")
                            telemetry.image_gen_sec.append(0.0)

                        if scene.scene_index == 1:
                            scene1_img_path = image_path

                        if compose_mode == "standard":
                            target_dur = max(8, math.ceil(scene.clip_trim_duration_sec + 0.4))

                            def _animate_scene(
                                idx=i,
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
                                    ambient_audio_path=self.config.ambient_audio_path or None,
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
                                state.clips[i] = art
                                save_job_state(job_dir, state)
                        else:
                            # Single-pass skips intermediate clips/scene-*.mp4
                            clips[i] = ClipArtifact(
                                sceneIndex=scene.scene_index,
                                status="completed",
                                imagePath=str(image_path),
                                motionPreset=motion_preset,
                                provider=provider,
                                updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                            )
                            telemetry.ken_burns_sec.append(0.0)

                # Collect overlapped Ken Burns futures
                if kb_futures:
                    kb_times = [0.0, 0.0, 0.0]
                    for idx, fut in kb_futures:
                        art, kb_sec = fut.result()
                        clips[idx] = art
                        kb_times[idx] = kb_sec
                    telemetry.ken_burns_sec = kb_times

                state.clips = clips
                save_job_state(job_dir, state)

                # Collect or run TTS (skip if already computed for stickman)
                if provider != "stickman":
                    if tts_future is not None:
                        tts_artifacts, tts_load_sec, tts_sec = tts_future.result()
                    else:
                        tts_artifacts, tts_load_sec, tts_sec = _run_tts()
                    telemetry.tts_model_load_sec = tts_load_sec
                    telemetry.tts_sec = tts_sec
                    state.tts = tts_artifacts
                    save_job_state(job_dir, state)

                # Collect or run Overlays
                if ov_future is not None:
                    overlays, ov_sec = ov_future.result()
                else:
                    overlays, ov_sec = _run_overlays()
                telemetry.overlays_sec = ov_sec
                state.overlay_paths = overlays
                save_job_state(job_dir, state)

            # Stage 5: Final FFmpeg Compose
            comp_t0 = time.perf_counter()
            final_video_path = job_dir / "final.mp4"
            if compose_mode == "single-pass" and provider not in ("mock", "stickman") and len(image_paths) == 3:
                composed = compose_short_video_single_pass(
                    storyboard=storyboard,
                    image_paths=image_paths,
                    tts=tts_artifacts,
                    overlays=overlays,
                    output_path=final_video_path,
                    encoder=encoder,
                    ambient_audio_path=self.config.ambient_audio_path or None,
                )
            else:
                composed = compose_short_video(
                    storyboard=storyboard,
                    clips=clips,
                    tts=tts_artifacts,
                    overlays=overlays,
                    output_path=final_video_path,
                    encoder=encoder,
                )
            telemetry.compose_sec = time.perf_counter() - comp_t0

            state.final_video_path = str(composed.output_path)
            state.final_duration_sec = composed.duration_sec
            try:
                sheet = generate_preview_contact_sheet(composed.output_path, job_dir / "preview-sheet.png")
                state.preview_sheet_path = str(sheet)
            except Exception as sheet_err:
                print(f"  [warn] Contact sheet generation skipped: {sheet_err}")
            state.status = "composed"
            save_job_state(job_dir, state)

            telemetry.total_wall_sec = time.perf_counter() - wall_t0
            print(
                f"✓ [PY] Done: {composed.output_path} ({composed.width}x{composed.height}, "
                f"{composed.duration_sec:.2f}s) in {telemetry.total_wall_sec:.2f}s"
            )
            return state, telemetry
        except Exception as err:
            state.status = "failed"
            state.last_error = str(err)
            save_job_state(job_dir, state)
            raise

    def run_compose_only_job(
        self,
        vocab_id: str,
        *,
        mock_tts: bool = False,
        force_tts: bool = False,
        encoder: VideoEncoderType | None = None,
    ) -> tuple[JobState, StageTelemetry]:
        resolved = resolve_existing_job(self.config.output_dir, vocab_id)
        if not resolved:
            raise RuntimeError(f'No existing job state found for "{vocab_id}" in {self.config.output_dir}')
        job_dir, state, _ = resolved
        storyboard = Storyboard.model_validate_json((job_dir / "storyboard.json").read_text(encoding="utf-8"))

        enc = encoder or self.config.video_encoder
        telemetry = StageTelemetry(
            vocab_id=vocab_id,
            word=storyboard.word,
            provider="compose-only",
            encoder=enc,
            compose_mode="standard",
            parallel_stages=self.config.parallel_stages,
        )
        t_wall = time.perf_counter()

        tts_opts = TtsGeneratorOptions(
            provider=self.config.tts_provider,
            kokoro_voice=self.config.tts_kokoro_voice,
            kokoro_dtype=self.config.tts_kokoro_dtype,
            speed=self.config.tts_speed,
            voice=self.config.tts_voice,
            mac_voice=self.config.tts_mac_voice,
            mac_wpm=self.config.tts_mac_wpm,
            base_rate=self.config.tts_rate,
            gemini_api_key=self.config.gemini_api_key,
            use_mock=mock_tts,
        )

        t0 = time.perf_counter()
        tts_artifacts, tts_load = self.tts_engine.generate_storyboard_tts(
            storyboard, job_dir, tts_opts, existing=None if force_tts else state.tts
        )
        telemetry.tts_model_load_sec = tts_load
        telemetry.tts_sec = time.perf_counter() - t0
        state.tts = tts_artifacts

        t0 = time.perf_counter()
        overlays = self.overlay_renderer.render_storyboard_overlays(storyboard, job_dir)
        telemetry.overlays_sec = time.perf_counter() - t0
        state.overlay_paths = overlays

        t0 = time.perf_counter()
        final_video_path = job_dir / "final.mp4"
        composed = compose_short_video(
            storyboard=storyboard,
            clips=state.clips,
            tts=tts_artifacts,
            overlays=overlays,
            output_path=final_video_path,
            encoder=enc,
        )
        telemetry.compose_sec = time.perf_counter() - t0

        state.final_video_path = str(composed.output_path)
        state.final_duration_sec = composed.duration_sec
        state.status = "composed"
        save_job_state(job_dir, state)
        telemetry.total_wall_sec = time.perf_counter() - t_wall
        return state, telemetry


def write_telemetry_json(path: Path, records: list[StageTelemetry]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps([r.to_dict() for r in records], indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
