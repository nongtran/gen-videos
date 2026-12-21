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
    """In-process Apple Silicon MLX image generator (mflux ZImage / Flux1).

    Loads model weights ONCE per process and reuses them across all 3 scenes
    and across all videos in a batch, clearing MLX Metal cache between calls.
    """

    provider_name = "local-image"

    def __init__(self, config: AppConfig) -> None:
        self._config = config
        self._model = None
        self._model_key: tuple[str, int] | None = None

    def _ensure_model(self) -> tuple[object, float]:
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


class GeminiApiImageGenerator:
    """Cloud image generator via google-genai SDK."""

    provider_name = "gemini-image"

    def __init__(self, config: AppConfig) -> None:
        self._config = config

    def generate_image(
        self,
        *,
        prompt: str,
        output_path: Path,
        seed: int,
        reference_image_path: Path | None = None,
    ) -> GeneratedImageResult:
        if not self._config.gemini_api_key:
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
                "Keep the exact same person, clothing, lighting palette, and cinematic photographic style "
                "as the reference image above. " + prompt
            )
        else:
            parts.append(prompt)

        response = client.models.generate_content(
            model=self._config.gemini_image_model,
            contents=parts,
            config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
        )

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
    ffmpeg_path = shutil.which("ffmpeg")
    ffprobe_path = shutil.which("ffprobe")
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

    return {
        "ok": bool(ffmpeg_path and ffprobe_path and mflux_ok),
        "ffmpeg": ffmpeg_path,
        "ffprobe": ffprobe_path,
        "mfluxInProcess": mflux_ok,
        "mfluxError": mflux_err,
        "kokoroOnnx": kokoro_ok,
    }
