from __future__ import annotations

import subprocess
from pathlib import Path

from english_video_py.composer.ffprobe import probe_media


def generate_preview_contact_sheet(
    video_path: Path,
    output_path: Path,
    *,
    cols: int = 3,
    rows: int = 3,
    tile_width: int = 324,
) -> Path:
    """Generates a fast 3x3 Visual QA contact sheet PNG from final.mp4 (~0.3s)."""
    info = probe_media(video_path)
    total_tiles = max(1, cols * rows)
    duration = max(1.0, info.duration_sec)
    sample_fps = total_tiles / duration

    output_path.parent.mkdir(parents=True, exist_ok=True)
    vf = (
        f"fps={sample_fps:.4f},"
        f"scale={tile_width}:-1:flags=lanczos,"
        f"tile={cols}x{rows}:padding=8:margin=8:color=0x111827"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-vf",
            vf,
            str(output_path),
        ],
        check=True,
        capture_output=True,
    )
    return output_path
