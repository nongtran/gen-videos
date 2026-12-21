from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass

from english_video_py.media.prompt_builder import compute_base_seed
from english_video_py.models import CEFRLevel, EnrichedVocabItem, JourneyTheme
from english_video_py.vocab_loader import filter_vocab

LEVEL_RANK: dict[CEFRLevel, int] = {"A1": 1, "A2": 2, "B1": 3, "B2": 4, "C1": 5}


@dataclass(frozen=True)
class VocabGroupPack:
    conversation_id: str
    journey_id: str
    journey_title: str
    topic: str
    story_setting: str
    level: CEFRLevel
    theme: JourneyTheme
    emoji: str
    items: tuple[EnrichedVocabItem, ...]

    @property
    def words(self) -> list[str]:
        return [item.word for item in self.items]


def slugify(text: str, max_len: int = 34) -> str:
    normalized = unicodedata.normalize("NFD", text)
    stripped = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", stripped).strip("-").lower()
    if not slug:
        return "pack"
    return slug[:max_len].rstrip("-") or "pack"


def partition_group_sizes(total: int, target_size: int = 4, min_size: int = 3, max_size: int = 5) -> list[int]:
    """Splits `total` items into balanced chunks within [min_size, max_size] whenever total >= min_size."""
    target = max(min_size, min(max_size, target_size))
    if total <= 0:
        return []
    if total <= max_size:
        return [total]

    # Pick chunk count so chunks stay close to target while staying in [min_size, max_size]
    num_chunks = max(2, round(total / target))
    while total / num_chunks > max_size:
        num_chunks += 1
    while num_chunks > 1 and total / num_chunks < min_size:
        num_chunks -= 1

    base = total // num_chunks
    rem = total % num_chunks
    return [base + (1 if i < rem else 0) for i in range(num_chunks)]


def _dominant_level(items: list[EnrichedVocabItem]) -> CEFRLevel:
    counts: dict[CEFRLevel, int] = defaultdict(int)
    for item in items:
        counts[item.level] += 1
    return max(counts.items(), key=lambda kv: (kv[1], LEVEL_RANK[kv[0]]))[0]


def _make_pack(
    *,
    conversation_id: str,
    items: list[EnrichedVocabItem],
    journey_id: str | None = None,
    journey_title: str | None = None,
    topic: str | None = None,
) -> VocabGroupPack:
    first = items[0]
    return VocabGroupPack(
        conversation_id=conversation_id,
        journey_id=journey_id or first.journey_id,
        journey_title=journey_title or first.journey_title,
        topic=topic or first.topic,
        story_setting=first.story_setting,
        level=_dominant_level(items),
        theme=first.theme,
        emoji=first.emoji,
        items=tuple(items),
    )


def build_conversation_groups(
    all_items: list[EnrichedVocabItem],
    *,
    group_size: int = 4,
    level: CEFRLevel | None = None,
    topic: str | None = None,
    file: str | None = None,
    journey_id: str | None = None,
    conversation_id: str | None = None,
    offset: int = 0,
    limit: int | None = None,
) -> list[VocabGroupPack]:
    """Groups vocabulary items into deterministic 3-5 word Daily Conversation packs."""
    target_size = max(3, min(5, group_size))

    # Group from full catalog first so conversation IDs remain deterministic regardless of filters
    buckets: dict[tuple[str, str], list[EnrichedVocabItem]] = {}
    for item in all_items:
        key = (item.journey_id, item.topic)
        buckets.setdefault(key, []).append(item)

    # Separate normal buckets (>=3) and tiny buckets (<3)
    normal_buckets: list[tuple[tuple[str, str], list[EnrichedVocabItem]]] = []
    tiny_by_level: dict[CEFRLevel, list[EnrichedVocabItem]] = defaultdict(list)

    for key, bucket_items in buckets.items():
        if len(bucket_items) >= 3:
            normal_buckets.append((key, bucket_items))
        else:
            tiny_by_level[_dominant_level(bucket_items)].extend(bucket_items)

    packs: list[VocabGroupPack] = []
    used_ids: set[str] = set()

    def _unique_id(base_id: str) -> str:
        candidate = base_id
        suffix = 2
        while candidate in used_ids:
            candidate = f"{base_id}-{suffix}"
            suffix += 1
        used_ids.add(candidate)
        return candidate

    for (j_id, bucket_topic), bucket_items in normal_buckets:
        sizes = partition_group_sizes(len(bucket_items), target_size=target_size)
        base_slug = slugify(j_id or bucket_topic)
        cursor = 0
        for part_idx, sz in enumerate(sizes, start=1):
            chunk = bucket_items[cursor : cursor + sz]
            cursor += sz
            raw_id = f"conv-{base_slug}" if len(sizes) == 1 else f"conv-{base_slug}-p{part_idx}"
            packs.append(
                _make_pack(
                    conversation_id=_unique_id(raw_id),
                    items=chunk,
                    journey_id=j_id,
                    journey_title=chunk[0].journey_title,
                    topic=bucket_topic,
                )
            )

    for lvl, merged_items in tiny_by_level.items():
        if not merged_items:
            continue
        sizes = partition_group_sizes(len(merged_items), target_size=target_size)
        cursor = 0
        for part_idx, sz in enumerate(sizes, start=1):
            chunk = merged_items[cursor : cursor + sz]
            cursor += sz
            raw_id = f"conv-mix-{lvl.lower()}-p{part_idx}"
            packs.append(
                _make_pack(
                    conversation_id=_unique_id(raw_id),
                    items=chunk,
                    journey_id=chunk[0].journey_id,
                    journey_title=chunk[0].journey_title,
                    topic=chunk[0].topic,
                )
            )

    # Apply filters after deterministic ID assignment
    filtered = packs
    if conversation_id:
        targets = {x.strip().lower() for x in conversation_id.split(",") if x.strip()}
        filtered = [p for p in filtered if p.conversation_id.lower() in targets]
    if level:
        filtered = [p for p in filtered if p.level == level]
    if topic:
        q = topic.strip().lower()
        filtered = [
            p
            for p in filtered
            if q in p.topic.lower() or q in p.journey_title.lower()
        ]
    if file:
        q = file.strip().lower()
        filtered = [
            p
            for p in filtered
            if any(q in item.source_json_file.lower() for item in p.items)
        ]
    if journey_id:
        q = journey_id.strip().lower()
        filtered = [p for p in filtered if q in p.journey_id.lower()]

    if offset and offset > 0:
        filtered = filtered[offset:]
    if limit and limit > 0:
        filtered = filtered[:limit]

    return filtered


def build_manual_group(
    all_items: list[EnrichedVocabItem],
    *,
    words: list[str] | None = None,
    vocab_ids: list[str] | None = None,
) -> VocabGroupPack:
    """Builds a deterministic conversation pack from manually selected words or vocab IDs."""
    selected: list[EnrichedVocabItem] = []
    seen: set[str] = set()
    missing: list[str] = []

    for vid in vocab_ids or []:
        matches = filter_vocab(all_items, vocab_id=vid, limit=1)
        if not matches:
            missing.append(vid)
            continue
        item = matches[0]
        if item.id not in seen:
            seen.add(item.id)
            selected.append(item)

    for w in words or []:
        matches = filter_vocab(all_items, word=w, limit=1)
        if not matches:
            missing.append(w)
            continue
        item = matches[0]
        if item.id not in seen:
            seen.add(item.id)
            selected.append(item)

    if missing:
        raise ValueError(f"Could not find vocabulary item(s): {', '.join(missing)}")
    if len(selected) < 2:
        raise ValueError("Manual conversation pack requires at least 2 vocabulary items (recommended: 3-5).")
    if len(selected) > 6:
        raise ValueError("Manual conversation pack supports at most 6 vocabulary items (recommended: 3-5).")

    signature = "|".join(sorted(item.id for item in selected))
    short_hash = f"{compute_base_seed(signature) & 0xFFFFFF:06x}"
    first_slug = slugify(selected[0].word, max_len=16)
    conv_id = f"conv-custom-{first_slug}-{short_hash}"

    return _make_pack(
        conversation_id=conv_id,
        items=selected,
        journey_id=selected[0].journey_id,
        journey_title=selected[0].journey_title,
        topic=selected[0].topic,
    )
