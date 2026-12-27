from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np


def extract_rms_envelope(audio_path: Path | str | None, fps: int = 30) -> list[float]:
    """Decodes an audio file via FFmpeg into 16kHz mono float32 PCM and returns
    a normalized per-frame [0.0..1.0] RMS envelope for smooth 3-state mouth lip-sync."""
    if not audio_path:
        return []
    path = Path(audio_path)
    if not path.exists() or path.stat().st_size == 0:
        return []

    sample_rate = 16000
    proc = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(path),
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "pipe:1",
        ],
        check=True,
        capture_output=True,
    )
    if not proc.stdout:
        return []

    samples = np.frombuffer(proc.stdout, dtype=np.float32)
    if samples.size == 0:
        return []

    hop = max(1, sample_rate // max(1, fps))
    num_frames = max(1, (samples.size + hop - 1) // hop)
    raw = np.zeros(num_frames, dtype=np.float32)

    for i in range(num_frames):
        chunk = samples[i * hop : (i + 1) * hop]
        if chunk.size > 0:
            raw[i] = float(np.sqrt(np.mean(chunk * chunk)))

    peak = float(np.percentile(raw, 96)) if raw.size >= 4 else float(np.max(raw))
    if peak <= 1e-6:
        return [0.0] * num_frames

    norm = np.clip(raw / peak, 0.0, 1.0)
    # 3-tap moving average for natural non-jittery lip motion
    if norm.size >= 3:
        kernel = np.array([0.2, 0.6, 0.2], dtype=np.float32)
        norm = np.convolve(norm, kernel, mode="same")

    return [round(float(v), 3) for v in norm]
