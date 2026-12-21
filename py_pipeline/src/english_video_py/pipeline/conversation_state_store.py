from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from english_video_py.models import CEFRLevel, ClipArtifact, ConversationJobState

CONVERSATIONS_SUBDIR = "conversations"
PUBLISHED_SUBDIR = "published"


def get_conversations_root_dir(output_dir: Path) -> Path:
    return output_dir / CONVERSATIONS_SUBDIR


def get_conversation_job_dir(output_dir: Path, conversation_id: str) -> Path:
    return get_conversations_root_dir(output_dir) / conversation_id


def get_published_conversation_job_dir(output_dir: Path, conversation_id: str) -> Path:
    return get_conversations_root_dir(output_dir) / PUBLISHED_SUBDIR / conversation_id


def create_initial_conversation_state(
    *,
    conversation_id: str,
    title: str,
    level: CEFRLevel,
    vocab_words: list[str],
    num_scenes: int = 4,
) -> ConversationJobState:
    return ConversationJobState(
        conversationId=conversation_id,
        vocabId=conversation_id,
        title=title,
        word=", ".join(vocab_words),
        level=level,
        vocabWords=vocab_words,
        status="planned",
        clips=[ClipArtifact(sceneIndex=i, status="pending") for i in range(1, num_scenes + 1)],
        tts=[],
        updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


def load_conversation_job_state(job_dir: Path) -> ConversationJobState | None:
    state_path = job_dir / "state.json"
    if not state_path.exists():
        return None
    try:
        raw = json.loads(state_path.read_text(encoding="utf-8"))
        return ConversationJobState.model_validate(raw)
    except Exception:
        return None


def resolve_existing_conversation_job(
    output_dir: Path,
    conversation_id: str,
) -> tuple[Path, ConversationJobState, bool] | None:
    active_dir = get_conversation_job_dir(output_dir, conversation_id)
    active_state = load_conversation_job_state(active_dir)
    if active_state is not None:
        return active_dir, active_state, False

    published_dir = get_published_conversation_job_dir(output_dir, conversation_id)
    published_state = load_conversation_job_state(published_dir)
    if published_state is not None:
        return published_dir, published_state, True

    return None


def save_conversation_job_state(job_dir: Path, state: ConversationJobState) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    state.updated_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    state_path = job_dir / "state.json"
    tmp_path = state_path.with_suffix(".json.tmp")
    tmp_path.write_text(
        json.dumps(state.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    tmp_path.replace(state_path)
