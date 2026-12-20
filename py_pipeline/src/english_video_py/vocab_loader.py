from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError

from english_video_py.models import CEFRLevel, EnrichedVocabItem, LessonBundle


@dataclass
class LoadVocabResult:
    items: list[EnrichedVocabItem]
    files_scanned: int
    warnings: list[str]


def load_all_vocab(resources_dir: Path | str) -> LoadVocabResult:
    root = Path(resources_dir)
    json_files = sorted(p.name for p in root.iterdir() if p.is_file() and p.name.endswith(".json"))

    seen_ids: set[str] = set()
    items: list[EnrichedVocabItem] = []
    warnings: list[str] = []

    for file_name in json_files:
        full_path = root / file_name
        try:
            raw = json.loads(full_path.read_text(encoding="utf-8"))
            bundle = LessonBundle.model_validate(raw)
        except (OSError, json.JSONDecodeError, ValidationError) as err:
            warnings.append(f"Skipped {file_name}: {err}")
            continue

        journey = bundle.journey
        stem = full_path.stem

        for vocab in bundle.vocab:
            if vocab.id in seen_ids:
                continue
            seen_ids.add(vocab.id)
            items.append(
                EnrichedVocabItem(
                    **vocab.model_dump(by_alias=True),
                    journeyId=journey.id if journey else stem,
                    journeyTitle=journey.title if journey else vocab.topic,
                    storySetting=journey.story_setting if journey else "",
                    theme=journey.theme if journey else "indigo",
                    emoji=journey.emoji if journey else "✨",
                    sourceJsonFile=file_name,
                )
            )

    return LoadVocabResult(items=items, files_scanned=len(json_files), warnings=warnings)


def filter_vocab(
    items: list[EnrichedVocabItem],
    *,
    vocab_id: str | None = None,
    word: str | None = None,
    level: CEFRLevel | None = None,
    topic: str | None = None,
    file: str | None = None,
    offset: int = 0,
    limit: int | None = None,
) -> list[EnrichedVocabItem]:
    result = items

    if vocab_id:
        target_id = vocab_id.strip().lower()
        result = [item for item in result if item.id.lower() == target_id]

    if word:
        target_word = word.strip().lower()
        exact = [item for item in result if item.word.lower() == target_word]
        result = exact if exact else [item for item in result if target_word in item.word.lower()]

    if level:
        result = [item for item in result if item.level == level]

    if topic:
        q = topic.strip().lower()
        result = [
            item
            for item in result
            if q in item.topic.lower() or q in item.journey_title.lower()
        ]

    if file:
        q = file.strip().lower()
        result = [item for item in result if q in item.source_json_file.lower()]

    if offset and offset > 0:
        result = result[offset:]

    if limit and limit > 0:
        result = result[:limit]

    return result
