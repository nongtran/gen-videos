from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf


def _ensure_fallback_sfx(cache_dir: Path, kind: str) -> Path:
    """Synthesizes a tiny clean procedural WAV fallback if a CC0 asset is missing."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    out = cache_dir / f"fallback-{kind}.wav"
    if out.exists() and out.stat().st_size > 256:
        return out

    sr = 48000
    if kind == "pop":
        t = np.linspace(0, 0.11, int(sr * 0.11), dtype=np.float32)
        freq = 320 + 480 * np.exp(-t * 32)
        wave = 0.25 * np.sin(2 * np.pi * freq * t) * np.exp(-t * 28)
    elif kind == "whoosh":
        n = int(sr * 0.22)
        rng = np.random.default_rng(7)
        noise = rng.standard_normal(n).astype(np.float32)
        env = np.sin(np.linspace(0, np.pi, n, dtype=np.float32)) ** 2
        wave = 0.12 * noise * env
    elif kind == "twist":
        t = np.linspace(0, 0.26, int(sr * 0.26), dtype=np.float32)
        freq = 240 * np.exp(-t * 5.0) + 120
        wave = 0.30 * np.sin(2 * np.pi * freq * t) * np.exp(-t * 9.0)
    else:  # pen / paper
        n = int(sr * 0.14)
        rng = np.random.default_rng(19)
        noise = rng.standard_normal(n).astype(np.float32)
        env = np.exp(-np.linspace(0, 5, n, dtype=np.float32))
        wave = 0.08 * noise * env

    sf.write(str(out), wave, sr, subtype="PCM_16")
    return out


def resolve_sfx_file(sfx_dir: Path, kind: str, cache_dir: Path) -> str:
    """Looks up curated CC0 Foley file in assets/sfx/ with procedural fallback."""
    candidates: dict[str, tuple[str, ...]] = {
        "paper": ("paper-flip-1.ogg", "paper-flip-2.ogg", "cloth-rustle.ogg"),
        "whoosh": ("whoosh-1.wav", "whoosh-2.wav"),
        "pop": ("pop-1.ogg", "pop-2.ogg", "confirm.ogg"),
        "confirm": ("confirm.ogg", "pop-1.ogg"),
        "pen": ("pen-tick.ogg", "erase.wav", "paper-flip-2.ogg"),
        "twist": ("boing.mp3", "thud.ogg"),
        "thud": ("thud.ogg", "pop-2.ogg"),
    }
    for name in candidates.get(kind, ("pop-1.ogg",)):
        p = sfx_dir / name
        if p.exists() and p.stat().st_size > 128:
            return str(p)
    return str(_ensure_fallback_sfx(cache_dir, kind))


def plan_scene_sfx_cues(
    *,
    style_id: str,
    scene_index: int,
    scene_duration_sec: float,
    beats: list[dict[str, Any]],
    sfx_dir: Path,
    cache_dir: Path,
    enabled: bool = True,
) -> list[dict[str, Any]]:
    """Plans gentle, story-aligned CC0 Foley cues for a single stickman scene."""
    if not enabled:
        return []

    cues: list[dict[str, Any]] = []

    # 1. Subtle scene entry Foley
    if style_id == "b9-whiteboard":
        cues.append(
            {
                "filePath": resolve_sfx_file(sfx_dir, "pen", cache_dir),
                "offsetSec": 0.06,
                "volume": 0.34,
            }
        )
        if scene_index == 2 and scene_duration_sec >= 3.2:
            cues.append(
                {
                    "filePath": resolve_sfx_file(sfx_dir, "paper", cache_dir),
                    "offsetSec": min(scene_duration_sec - 0.6, 2.2),
                    "volume": 0.30,
                }
            )
    elif style_id == "b10-slice-of-life":
        # Keep philosophy serene — only ultra-soft entry cloth/whoosh
        cues.append(
            {
                "filePath": resolve_sfx_file(sfx_dir, "paper", cache_dir),
                "offsetSec": 0.05,
                "volume": 0.16,
            }
        )
    else:
        entry_kind = "whoosh" if scene_index > 1 else "paper"
        cues.append(
            {
                "filePath": resolve_sfx_file(sfx_dir, entry_kind, cache_dir),
                "offsetSec": 0.05,
                "volume": 0.28,
            }
        )

    # 2. Beat-level reaction / badge / key-phrase callout cues
    for b in beats:
        start = max(0.08, float(b.get("localStartSec", 0.0)))
        if start >= scene_duration_sec - 0.25:
            continue
        if b.get("badgeText"):
            cues.append(
                {
                    "filePath": resolve_sfx_file(sfx_dir, "twist", cache_dir),
                    "offsetSec": max(0.05, start - 0.06),
                    "volume": 0.42,
                }
            )
        elif b.get("highlightPhrase") or b.get("reactionIcon") in ("lightbulb", "sparkle"):
            cues.append(
                {
                    "filePath": resolve_sfx_file(sfx_dir, "pop", cache_dir),
                    "offsetSec": start,
                    "volume": 0.30,
                }
            )

    return cues[:6]
