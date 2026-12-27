from __future__ import annotations

import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from english_video_py.config import AppConfig


@dataclass
class GeneratedImageResult:
    image_path: Path
    width: int
    height: int
    seed: int
    model: str
    model_load_sec: float = 0.0
    inference_sec: float = 0.0


class SceneImageGenerator(Protocol):
    provider_name: str

    def generate_image(
        self,
        *,
        prompt: str,
        output_path: Path,
        seed: int,
        reference_image_path: Path | None = None,
    ) -> GeneratedImageResult: ...


class PersistentMfluxGenerator:
    """In-process Apple Silicon MLX image generator (mflux ZImage / Flux1 + optional Flux1Kontext).

    Loads model weights ONCE per process and reuses them across all scenes
    and across all videos in a batch, clearing MLX Metal cache between calls.
    When `reference_image_path` is provided and `local_ref_image_mode` is 'auto' or 'kontext',
    uses local Flux1Kontext for identity-preserving scene editing and gracefully falls back to
    the base text-to-image model if Kontext weights are unavailable.
    """

    provider_name = "local-image"

    def __init__(self, config: AppConfig) -> None:
        self._config = config
        self._model = None
        self._model_key: tuple[str, int] | None = None
        self._kontext_model = None
        self._kontext_unavailable = False

    def _release_base_model(self) -> None:
        if self._model is not None:
            import mlx.core as mx

            self._model = None
            self._model_key = None
            mx.clear_cache()

    def _release_kontext_model(self) -> None:
        if self._kontext_model is not None:
            import mlx.core as mx

            self._kontext_model = None
            mx.clear_cache()

    def _ensure_model(self) -> tuple[object, float]:
        self._release_kontext_model()
        key = (self._config.local_image_model, self._config.local_image_quantize)
        if self._model is not None and self._model_key == key:
            return self._model, 0.0

        t0 = time.perf_counter()
        from mflux.models.common.config.model_config import ModelConfig

        if self._config.local_image_model == "schnell":
            from mflux.models.flux.variants.txt2img.flux import Flux1

            self._model = Flux1(
                quantize=self._config.local_image_quantize,
                model_config=ModelConfig.schnell(),
            )
        else:
            from mflux.models.z_image.variants.z_image import ZImage

            self._model = ZImage(
                quantize=self._config.local_image_quantize,
                model_config=ModelConfig.z_image_turbo(),
            )

        self._model_key = key
        load_sec = time.perf_counter() - t0
        print(
            f"  [mflux-inproc] Loaded {self._config.local_image_model} "
            f"(q{self._config.local_image_quantize}) in {load_sec:.2f}s"
        )
        return self._model, load_sec

    def _ensure_kontext_model(self) -> tuple[object | None, float]:
        if self._kontext_unavailable:
            return None, 0.0
        if self._kontext_model is not None:
            return self._kontext_model, 0.0

        self._release_base_model()
        t0 = time.perf_counter()
        try:
            from mflux.models.flux.variants.kontext.flux_kontext import Flux1Kontext

            self._kontext_model = Flux1Kontext(
                quantize=self._config.local_image_quantize,
            )
            load_sec = time.perf_counter() - t0
            print(
                f"  [mflux-kontext] Loaded Flux1Kontext "
                f"(q{self._config.local_image_quantize}) in {load_sec:.2f}s"
            )
            return self._kontext_model, load_sec
        except Exception as err:
            self._kontext_unavailable = True
            print(
                f"  [mflux-kontext] Unavailable ({err}); falling back to "
                f"{self._config.local_image_model} text-to-image."
            )
            return None, 0.0

    def generate_image(
        self,
        *,
        prompt: str,
        output_path: Path,
        seed: int,
        reference_image_path: Path | None = None,
    ) -> GeneratedImageResult:
        import mlx.core as mx

        output_path.parent.mkdir(parents=True, exist_ok=True)
        use_kontext = (
            reference_image_path is not None
            and reference_image_path.exists()
            and self._config.local_ref_image_mode in ("auto", "kontext")
            and not self._kontext_unavailable
        )

        if use_kontext and reference_image_path is not None:
            kontext, load_sec = self._ensure_kontext_model()
            if kontext is not None:
                kontext_prompt = (
                    "REFERENCE IDENTITY & STICKMAN/2D ART-STYLE LOCK: Keep the EXACT same character design and art style from the reference image "
                    "(identical white round stickman head or 2D face, uniform dark stick limbs, exact proportions, linework, and room/environment palette). "
                    "Do NOT convert stick figures into photorealistic humans, keep strictly the exact number of characters (no extra people), and zero text/speech bubbles. "
                    + prompt
                )
                t0 = time.perf_counter()
                try:
                    generated = kontext.generate_image(  # type: ignore[attr-defined]
                        seed=seed,
                        prompt=kontext_prompt,
                        width=self._config.local_ref_image_width,
                        height=self._config.local_ref_image_height,
                        guidance=self._config.local_ref_image_guidance,
                        image_path=reference_image_path,
                        num_inference_steps=self._config.local_ref_image_steps,
                    )
                    generated.save(path=output_path, export_json_metadata=False)
                    inference_sec = time.perf_counter() - t0
                    mx.clear_cache()

                    if output_path.exists() and output_path.stat().st_size >= 4096:
                        return GeneratedImageResult(
                            image_path=output_path,
                            width=self._config.local_ref_image_width,
                            height=self._config.local_ref_image_height,
                            seed=seed,
                            model=f"mflux-kontext:q{self._config.local_image_quantize}",
                            model_load_sec=load_sec,
                            inference_sec=inference_sec,
                        )
                except Exception as err:
                    self._kontext_unavailable = True
                    self._release_kontext_model()
                    print(
                        f"  [mflux-kontext] Inference failed ({err}); falling back to "
                        f"{self._config.local_image_model}."
                    )

        model, load_sec = self._ensure_model()

        t0 = time.perf_counter()
        generated = model.generate_image(  # type: ignore[attr-defined]
            seed=seed,
            prompt=prompt,
            width=self._config.local_image_width,
            height=self._config.local_image_height,
            num_inference_steps=self._config.local_image_steps,
        )
        generated.save(path=output_path, export_json_metadata=False)
        inference_sec = time.perf_counter() - t0

        # Release temporary Metal buffers while keeping model weights resident
        mx.clear_cache()

        if not output_path.exists() or output_path.stat().st_size < 4096:
            raise RuntimeError(f"mflux finished but output image is missing or too small: {output_path}")

        return GeneratedImageResult(
            image_path=output_path,
            width=self._config.local_image_width,
            height=self._config.local_image_height,
            seed=seed,
            model=f"mflux-inproc:{self._config.local_image_model}:q{self._config.local_image_quantize}",
            model_load_sec=load_sec,
            inference_sec=inference_sec,
        )


def _is_cloud_capacity_or_quota_error(err: Exception) -> bool:
    msg = str(err).upper()
    return any(
        token in msg
        for token in (
            "503",
            "429",
            "UNAVAILABLE",
            "RESOURCE_EXHAUSTED",
            "NO CAPACITY",
            "QUOTA",
            "RATE LIMIT",
        )
    )


class GeminiApiImageGenerator:
    """Cloud image generator via google-genai SDK with automatic local mflux fallback on 429/503."""

    provider_name = "gemini-image"

    def __init__(
        self,
        config: AppConfig,
        local_fallback: PersistentMfluxGenerator | None = None,
    ) -> None:
        self._config = config
        self._local_fallback = local_fallback
        self._cloud_exhausted = False

    def generate_image(
        self,
        *,
        prompt: str,
        output_path: Path,
        seed: int,
        reference_image_path: Path | None = None,
    ) -> GeneratedImageResult:
        if self._cloud_exhausted and self._local_fallback is not None:
            return self._local_fallback.generate_image(
                prompt=prompt,
                output_path=output_path,
                seed=seed,
                reference_image_path=reference_image_path,
            )

        if not self._config.gemini_api_key:
            if self._local_fallback is not None:
                print("  [gemini-image] GEMINI_API_KEY missing; falling back to local mflux generator.")
                self._cloud_exhausted = True
                return self._local_fallback.generate_image(
                    prompt=prompt,
                    output_path=output_path,
                    seed=seed,
                    reference_image_path=reference_image_path,
                )
            raise RuntimeError("GEMINI_API_KEY is required when using --provider gemini-image.")

        from google import genai
        from google.genai import types

        output_path.parent.mkdir(parents=True, exist_ok=True)
        t0 = time.perf_counter()
        client = genai.Client(api_key=self._config.gemini_api_key)

        parts: list[object] = []
        if reference_image_path and reference_image_path.exists():
            parts.append(
                types.Part.from_bytes(
                    data=reference_image_path.read_bytes(),
                    mime_type="image/png",
                )
            )
            parts.append(
                "REFERENCE IMAGE IDENTITY & STICKMAN/2D ART-STYLE LOCK: Keep the EXACT same minimalist stickman or 2D illustrated character(s) and art style from the reference image above "
                "(identical head shape, eyes, linework, proportions, and environment palette). "
                "Do NOT switch to photorealism, do NOT swap cast members, and do NOT add extra people. "
                "Generate the next scene strictly in 9:16 vertical portrait framing with zero text or speech bubbles: " + prompt
            )
        else:
            parts.append(prompt)

        try:
            response = client.models.generate_content(
                model=self._config.gemini_image_model,
                contents=parts,
                config=types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types.ImageConfig(aspect_ratio="9:16"),
                ),
            )
        except Exception as err:
            if self._local_fallback is not None and _is_cloud_capacity_or_quota_error(err):
                self._cloud_exhausted = True
                print(
                    f"  [gemini-image] Cloud image server unavailable/quota exhausted; "
                    f"automatically falling back to local mflux generator."
                )
                return self._local_fallback.generate_image(
                    prompt=prompt,
                    output_path=output_path,
                    seed=seed,
                    reference_image_path=reference_image_path,
                )
            raise

        image_bytes: bytes | None = None
        for cand in response.candidates or []:
            for part in (cand.content.parts if cand.content else []) or []:
                inline = getattr(part, "inline_data", None)
                if inline and inline.data and (inline.mime_type or "").startswith("image/"):
                    image_bytes = inline.data
                    break
            if image_bytes:
                break

        if not image_bytes:
            raise RuntimeError(f'Gemini image model "{self._config.gemini_image_model}" returned no image data.')

        output_path.write_bytes(image_bytes)
        return GeneratedImageResult(
            image_path=output_path,
            width=1080,
            height=1920,
            seed=seed,
            model=self._config.gemini_image_model,
            inference_sec=time.perf_counter() - t0,
        )


def generate_mock_clip(output_path: Path, scene_index: int, duration_sec: float = 8.0) -> None:
    """Generates a deterministic synthetic 9:16 30fps MP4 clip matching MockFlowDriver."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    colors = {1: "0x1e293b", 2: "0x172554", 3: "0x064e3b", 4: "0x312e81"}
    color = colors.get(scene_index, "0x1e293b")
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c={color}:s=1080x1920:r=30:d={duration_sec:.2f}",
            "-f",
            "lavfi",
            "-i",
            f"anullsrc=r=48000:cl=stereo:d={duration_sec:.2f}",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-shortest",
            str(output_path),
        ],
        check=True,
        capture_output=True,
    )


def check_local_environment() -> dict[str, object]:
    from english_video_py.config import PROJECT_ROOT

    ffmpeg_path = shutil.which("ffmpeg")
    ffprobe_path = shutil.which("ffprobe")
    node_path = shutil.which("node")
    mflux_ok = False
    mflux_err: str | None = None
    try:
        import mflux  # noqa: F401
        mflux_ok = True
    except Exception as err:
        mflux_err = str(err)

    kokoro_ok = False
    try:
        import kokoro_onnx  # noqa: F401
        kokoro_ok = True
    except Exception:
        kokoro_ok = False

    stickman_canvas_ok = False
    if node_path:
        try:
            res = subprocess.run(
                [node_path, "-e", "import('@napi-rs/canvas').then(() => process.exit(0)).catch(() => process.exit(1))"],
                cwd=str(PROJECT_ROOT),
                capture_output=True,
                timeout=5,
            )
            stickman_canvas_ok = res.returncode == 0
        except Exception:
            stickman_canvas_ok = False

    return {
        "ok": bool(ffmpeg_path and ffprobe_path and (stickman_canvas_ok or mflux_ok)),
        "ffmpeg": ffmpeg_path,
        "ffprobe": ffprobe_path,
        "node": node_path,
        "stickmanCanvas": stickman_canvas_ok,
        "mfluxInProcess": mflux_ok,
        "mfluxError": mflux_err,
        "kokoroOnnx": kokoro_ok,
    }
