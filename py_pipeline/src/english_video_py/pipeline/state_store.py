from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.models import ClipArtifact, JobState, TtsArtifact

PUBLISHED_SUBDIR = "published"


def create_initial_job_state(vocab_id: str, word: str) -> JobState:
    return JobState(
        vocabId=vocab_id,
        word=word,
        status="planned",
        clips=[
            ClipArtifact(sceneIndex=1, status="pending"),
            ClipArtifact(sceneIndex=2, status="pending"),
            ClipArtifact(sceneIndex=3, status="pending"),
        ],
        tts=[
            TtsArtifact(sceneIndex=1, status="pending"),
            TtsArtifact(sceneIndex=2, status="pending"),
            TtsArtifact(sceneIndex=3, status="pending"),
        ],
        updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


def get_job_dir(output_dir: Path, vocab_id: str) -> Path:
    return output_dir / vocab_id


def get_published_job_dir(output_dir: Path, vocab_id: str) -> Path:
    return output_dir / PUBLISHED_SUBDIR / vocab_id


def get_state_path(job_dir: Path) -> Path:
    return job_dir / "state.json"


def load_job_state(job_dir: Path) -> JobState | None:
    state_path = get_state_path(job_dir)
    if not state_path.exists():
        return None
    try:
        raw = json.loads(state_path.read_text(encoding="utf-8"))
        return JobState.model_validate(raw)
    except Exception:
        return None


def resolve_existing_job(output_dir: Path, vocab_id: str) -> tuple[Path, JobState, bool] | None:
    active_dir = get_job_dir(output_dir, vocab_id)
    active_state = load_job_state(active_dir)
    if active_state is not None:
        return active_dir, active_state, False

    published_dir = get_published_job_dir(output_dir, vocab_id)
    published_state = load_job_state(published_dir)
    if published_state is not None:
        return published_dir, published_state, True

    return None


def save_job_state(job_dir: Path, state: JobState) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    state.updated_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    state_path = get_state_path(job_dir)
    tmp_path = state_path.with_suffix(".json.tmp")
    tmp_path.write_text(
        json.dumps(state.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    tmp_path.replace(state_path)
