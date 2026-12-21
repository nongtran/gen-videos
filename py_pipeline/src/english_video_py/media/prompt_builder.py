from __future__ import annotations

import re

from english_video_py.models import (
    ConversationScenePlan,
    ConversationStoryboard,
    ScenePlan,
    Storyboard,
)

STILL_PHOTO_DIRECTIVE = (
    "Photorealistic 35mm editorial still photography, vertical 9:16 portrait composition, "
    "subject framed cleanly in the upper-middle third with uncluttered negative space at top 15% and bottom 30%, "
    "rich natural lighting, shallow depth of field, zero text, no words, no letters, no captions, no logos, no watermarks."
)

CONVERSATION_STILL_DIRECTIVE = (
    "Photorealistic 35mm candid lifestyle still photography, vertical 9:16 portrait framing, "
    "subjects positioned in the upper-middle third with clean uncluttered negative space at top 15% and bottom 35% for dialogue subtitles, "
    "warm natural cinematic lighting, shallow depth of field, zero text, no words, no signs, no speech bubbles, no logos, no watermarks."
)


def compute_base_seed(vocab_id: str) -> int:
    """Bit-exact FNV-1a 32-bit hash matching TypeScript computeBaseSeed (positive 31-bit int)."""
    h = 0x811C9DC5
    for ch in vocab_id:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return (h >> 1) or 1


def _strip_video_only_directives(prompt: str) -> str:
    s = prompt
    s = re.sub(r"^Scene\s+\d+\s*\([^)]*\)\s*:\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:Soft\s+natural\s+|Subtle\s+)?ambient\s+sounds?[^.]*\.?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"zero\s+spoken\s+dialogue,?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"no\s+lip-?sync(?:ing)?,?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:slow\s+gentle\s+)?dolly-in\s+camera\s+movement,?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(
        r"smooth\s+(?:stabilized\s+camera\s+motion|cinematic\s+tracking\s+shot),?\s*",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"subtle\s+slow\s+camera\s+pullback,?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"Vertical\s+9:16\s+(?:framing|composition)[^.]*captions\.?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:absolutely\s+)?no\s+on-screen\s+text[^.]*watermarks\.?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s*,\s*,+", ",", s)
    s = re.sub(r"\s*\.\s*\.+", ".", s)
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"^[\s.,;:-]+|[\s,;:-]+$", "", s)
    return s.strip()


def _mentions_character_anchor(cleaned_prompt: str, character_anchor: str) -> bool:
    anchor_words = [w for w in re.split(r"[^a-z0-9]+", character_anchor.lower()) if len(w) >= 5]
    if not anchor_words:
        return True

    lower_prompt = cleaned_prompt.lower()
    if re.search(r"\bsame\s+(?:character|woman|man|person)\b", lower_prompt):
        return False

    matches = sum(1 for w in anchor_words if w in lower_prompt)
    return (matches / len(anchor_words)) >= 0.45


def build_still_image_prompt(scene: ScenePlan, storyboard: Storyboard) -> str:
    cleaned = _strip_video_only_directives(scene.flow_prompt)
    anchor = storyboard.character_anchor.strip()

    parts: list[str] = []
    if anchor and not _mentions_character_anchor(cleaned, anchor):
        parts.append(f"Consistent subject and setting: {re.sub(r'\.$', '', anchor)}.")
    if cleaned:
        parts.append(cleaned if cleaned.endswith(".") else f"{cleaned}.")
    parts.append(STILL_PHOTO_DIRECTIVE)

    return re.sub(r"\s{2,}", " ", " ".join(parts)).strip()


def build_conversation_still_prompt(
    scene: ConversationScenePlan,
    storyboard: ConversationStoryboard,
) -> str:
    cleaned = _strip_video_only_directives(scene.flow_prompt)
    anchor = storyboard.character_anchor.strip()

    parts: list[str] = []
    if anchor and not _mentions_character_anchor(cleaned, anchor):
        parts.append(f"Consistent characters and setting: {re.sub(r'\.$', '', anchor)}.")
    if cleaned:
        parts.append(cleaned if cleaned.endswith(".") else f"{cleaned}.")
    parts.append(CONVERSATION_STILL_DIRECTIVE)

    return re.sub(r"\s{2,}", " ", " ".join(parts)).strip()
