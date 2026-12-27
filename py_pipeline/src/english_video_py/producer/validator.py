from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from english_video_py.models import ProducedStoryboard
from english_video_py.producer.blueprints import GenreBlueprint

_CLICHE_OPENERS = (
    "hello, how are you",
    "hi, how are you",
    "hey, how are you",
    "good morning, how are you",
)

_VISUAL_TEXT_RED_FLAGS = (
    "speech bubble",
    "text on screen",
    "subtitle",
    "caption text",
    "watermark",
)

_VISUAL_PIERCING_RED_FLAGS = (
    "nose ring",
    "septum",
    "facial piercing",
    "lip ring",
    "eyebrow piercing",
)

_STOPWORDS = {
    "the",
    "a",
    "an",
    "in",
    "on",
    "at",
    "to",
    "for",
    "of",
    "and",
    "or",
    "with",
    "about",
    "is",
    "are",
    "was",
    "were",
    "be",
    "that",
    "this",
    "your",
    "you",
    "we",
    "my",
    "english",
    "video",
    "shorts",
}


@dataclass
class DuplicateMatch:
    produced_id: str
    title: str
    genre: str
    similarity: float
    is_archived: bool


@dataclass
class QualityReport:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    duplicates: list[DuplicateMatch] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return len(self.errors) == 0


def _tokenize_for_dedup(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9\u00C0-\u024F\u1E00-\u1EFF]{3,}", text.lower())
    return {t for t in tokens if t not in _STOPWORDS}


def find_similar_produced_jobs(
    *,
    title_en: str,
    context: str,
    output_dir: Path,
    exclude_id: str | None = None,
    threshold: float = 0.58,
) -> list[DuplicateMatch]:
    """Scans output/produced/ and output/produced/published/ to flag potential duplicate ideas."""
    query_tokens = _tokenize_for_dedup(f"{title_en} {context}")
    if not query_tokens:
        return []

    produced_root = output_dir / "produced"
    if not produced_root.exists():
        return []

    scan_dirs: list[tuple[Path, bool]] = [(produced_root, False)]
    published_dir = produced_root / "published"
    if published_dir.exists():
        scan_dirs.append((published_dir, True))

    matches: list[DuplicateMatch] = []
    seen_ids: set[str] = set()

    for base_dir, is_archived in scan_dirs:
        for entry in sorted(base_dir.iterdir()):
            if not entry.is_dir() or entry.name.startswith("_"):
                continue
            if not is_archived and entry.name == "published":
                continue

            state_file = entry / "state.json"
            if not state_file.exists():
                continue
            try:
                data = json.loads(state_file.read_text(encoding="utf-8"))
            except Exception:
                continue

            pid = str(data.get("producedId") or data.get("vocabId") or entry.name)
            if pid == exclude_id or pid in seen_ids:
                continue
            seen_ids.add(pid)

            existing_title = str(data.get("title") or data.get("word") or "")
            existing_ctx = str(data.get("context") or "")
            cand_tokens = _tokenize_for_dedup(f"{existing_title} {existing_ctx}")
            if not cand_tokens:
                continue

            union = query_tokens | cand_tokens
            inter = query_tokens & cand_tokens
            sim = len(inter) / len(union) if union else 0.0
            if sim >= threshold:
                matches.append(
                    DuplicateMatch(
                        produced_id=pid,
                        title=existing_title,
                        genre=str(data.get("genre") or ""),
                        similarity=round(sim, 2),
                        is_archived=is_archived,
                    )
                )

    matches.sort(key=lambda m: m.similarity, reverse=True)
    return matches


def validate_produced_storyboard(
    storyboard: ProducedStoryboard,
    blueprint: GenreBlueprint,
    *,
    output_dir: Path | None = None,
) -> QualityReport:
    report = QualityReport()

    if not storyboard.beats:
        report.errors.append("Storyboard must contain at least 3 beats.")
        return report

    # 1. Speaker/mode consistency
    speaker_ids = {b.speaker_id for b in storyboard.beats}
    if storyboard.narrative_mode == "dialogue":
        if "A" not in speaker_ids or "B" not in speaker_ids:
            report.errors.append(
                "Dialogue mode requires both Speaker A and Speaker B across beats."
            )
    else:
        if len(speaker_ids) > 1:
            report.warnings.append(
                f"Monologue mode has multiple speaker IDs ({sorted(speaker_ids)}); expected a single narrator ('N')."
            )

    # 2. Hook check on Beat 1
    first_en = storyboard.beats[0].text_en.strip()
    first_lower = first_en.lower()
    if any(first_lower.startswith(c) for c in _CLICHE_OPENERS):
        report.warnings.append(
            "Beat 1 opens with a generic greeting ('How are you?'). Jump straight into the hook/situation."
        )
    first_words = len(first_en.split())
    if first_words > 18:
        report.warnings.append(
            f"Beat 1 hook is {first_words} words (recommended <= 18 words for a punchy 3-second hook)."
        )

    # 3. Per-beat subtitle overflow & scene bounds
    num_scenes = len(storyboard.scenes)
    for beat in storyboard.beats:
        wc = len(beat.text_en.split())
        if wc > 24:
            report.warnings.append(
                f"Beat {beat.beat_index} has {wc} English words (recommended <= 22 words to keep 9:16 cards crisp)."
            )
        if beat.scene_index < 1 or beat.scene_index > num_scenes:
            report.errors.append(
                f"Beat {beat.beat_index} references scene {beat.scene_index}, but storyboard has {num_scenes} scene(s)."
            )

    # 4. Duration envelope check
    if storyboard.total_duration_sec < 15.0:
        report.warnings.append(
            f"Estimated duration {storyboard.total_duration_sec:.1f}s is quite short (target 25-45s)."
        )
    elif storyboard.total_duration_sec > 55.0:
        report.warnings.append(
            f"Estimated duration {storyboard.total_duration_sec:.1f}s is long for Shorts/Reels (target 25-45s)."
        )

    # 5. Visual prompt hygiene & character-consistency check
    if len(storyboard.character_anchor.strip()) < 36:
        report.warnings.append(
            "characterAnchor is very short (< 36 chars); include explicit age, hair, cute natural face, and outfit details to keep faces consistent across all scenes."
        )
    for scene in storyboard.scenes:
        prompt_lower = scene.flow_prompt.lower()
        for bad in _VISUAL_TEXT_RED_FLAGS:
            if bad in prompt_lower and f"no {bad}" not in prompt_lower and f"zero {bad}" not in prompt_lower:
                report.warnings.append(
                    f'Scene {scene.scene_index} visual prompt mentions "{bad}", which may cause unwanted AI text artifacts.'
                )
        for bad_piercing in _VISUAL_PIERCING_RED_FLAGS:
            if (
                bad_piercing in prompt_lower
                and f"no {bad_piercing}" not in prompt_lower
                and f"without {bad_piercing}" not in prompt_lower
            ):
                report.warnings.append(
                    f'Scene {scene.scene_index} visual prompt mentions "{bad_piercing}"; keep faces clean and cute with no facial piercings.'
                )

    # 6. Genre-specific suggestions
    if blueprint.overlay_style == "cinematic-philosophy" and not storyboard.outro_body_en:
        report.warnings.append(
            "Philosophy video has no closing Hero Quote (outroBodyEn). Adding one elevates the ending."
        )

    # 7. Deduplication check against existing output/produced/
    if output_dir is not None:
        report.duplicates = find_similar_produced_jobs(
            title_en=storyboard.title_en,
            context=storyboard.context,
            output_dir=output_dir,
            exclude_id=storyboard.produced_id,
        )
        for dup in report.duplicates[:3]:
            report.warnings.append(
                f'Possible duplicate idea ({int(dup.similarity * 100)}% overlap) with existing job "{dup.produced_id}" ({dup.title}).'
            )

    return report
