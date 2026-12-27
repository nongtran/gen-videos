from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.models import CEFRLevel, ClipArtifact, NarrativeMode, ProducedJobState
from english_video_py.producer.blueprints import normalize_genre_slug

PRODUCED_SUBDIR = "produced"
PUBLISHED_SUBDIR = "published"


def get_produced_root_dir(output_dir: Path) -> Path:
    return output_dir / PRODUCED_SUBDIR


def get_produced_job_dir(output_dir: Path, produced_id: str) -> Path:
    return get_produced_root_dir(output_dir) / produced_id


def get_published_produced_job_dir(output_dir: Path, produced_id: str) -> Path:
    return get_produced_root_dir(output_dir) / PUBLISHED_SUBDIR / produced_id


def create_initial_produced_state(
    *,
    produced_id: str,
    genre: str,
    narrative_mode: NarrativeMode,
    title: str,
    level: CEFRLevel,
    context: str,
    num_scenes: int = 4,
) -> ProducedJobState:
    return ProducedJobState(
        producedId=produced_id,
        vocabId=produced_id,
        genre=genre,
        narrativeMode=narrative_mode,
        title=title,
        word=title,
        level=level,
        context=context,
        status="planned",
        clips=[ClipArtifact(sceneIndex=i, status="pending") for i in range(1, num_scenes + 1)],
        tts=[],
        updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


def load_produced_job_state(job_dir: Path) -> ProducedJobState | None:
    state_path = job_dir / "state.json"
    if not state_path.exists():
        return None
    try:
        raw = json.loads(state_path.read_text(encoding="utf-8"))
        return ProducedJobState.model_validate(raw)
    except Exception:
        return None


def resolve_existing_produced_job(
    output_dir: Path,
    produced_id: str,
) -> tuple[Path, ProducedJobState, bool] | None:
    active_dir = get_produced_job_dir(output_dir, produced_id)
    active_state = load_produced_job_state(active_dir)
    if active_state is not None:
        return active_dir, active_state, False

    published_dir = get_published_produced_job_dir(output_dir, produced_id)
    published_state = load_produced_job_state(published_dir)
    if published_state is not None:
        return published_dir, published_state, True

    return None


def save_produced_job_state(job_dir: Path, state: ProducedJobState) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    state.updated_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    state_path = job_dir / "state.json"
    tmp_path = state_path.with_suffix(".json.tmp")
    tmp_path.write_text(
        json.dumps(state.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    tmp_path.replace(state_path)


def list_all_produced_jobs(
    output_dir: Path,
    *,
    genre: str | None = None,
) -> list[tuple[Path, ProducedJobState, bool]]:
    root = get_produced_root_dir(output_dir)
    if not root.exists():
        return []

    target_genre = normalize_genre_slug(genre) if genre else None
    found: dict[str, tuple[Path, ProducedJobState, bool]] = {}

    for base_dir, is_archived in ((root, False), (root / PUBLISHED_SUBDIR, True)):
        if not base_dir.exists():
            continue
        for entry in sorted(base_dir.iterdir()):
            if not entry.is_dir() or entry.name.startswith("_"):
                continue
            if not is_archived and entry.name == PUBLISHED_SUBDIR:
                continue
            state = load_produced_job_state(entry)
            if state is None:
                continue
            if target_genre and normalize_genre_slug(state.genre) != target_genre:
                continue
            existing = found.get(state.produced_id)
            if existing is None or (is_archived and existing[1].status != "published"):
                found[state.produced_id] = (entry, state, is_archived)

    return sorted(found.values(), key=lambda item: item[1].updated_at, reverse=True)
