from __future__ import annotations

import re

from english_video_py.models import (
    ConversationScenePlan,
    ConversationStoryboard,
    ProducedScenePlan,
    ProducedStoryboard,
    ScenePlan,
    Storyboard,
    VisualStyleType,
)

VOCAB_2D_ANIMATION_DIRECTIVE = (
    "Cute modern 2D animation / slice-of-life anime illustration (Studio Ghibli and contemporary webtoon aesthetic), "
    "clean expressive linework, warm pastel cel-shading, vertical 9:16 portrait composition, "
    "charming expressive 2D character with clean natural face (no nose ring, no septum ring, no facial piercings), "
    "subject framed cleanly in the upper-middle third with uncluttered negative space at top 15% and bottom 30%, "
    "rich warm hand-painted lighting, zero text, no words, no letters, no speech bubbles, no captions, no logos, no watermarks."
)

CONVERSATION_2D_ANIMATION_DIRECTIVE = (
    "Cute modern 2D animation / slice-of-life anime illustration (Studio Ghibli and contemporary webtoon aesthetic), "
    "clean expressive linework, warm pastel cel-shading, vertical 9:16 portrait framing, "
    "charming expressive 2D young adult character(s) with clean natural faces (no nose ring, no septum ring, no facial piercings), "
    "subjects positioned in the upper-middle third with clean uncluttered negative space at top 15% and bottom 35% for dialogue subtitles, "
    "warm atmospheric hand-painted lighting, zero text, no words, no signs, no speech bubbles, no logos, no watermarks."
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

STICKMAN_A4_COZY_DIRECTIVE = (
    "Minimalist 2D cartoon stickman storytelling illustration (Cozy A4 style): expressive minimalist character(s) with white filled circular head, "
    "two small dark oval eyes, simple eyebrow strokes, short curved mouth, slim closed tapered white-filled torso with dark outline, "
    "and dark single-line stick arms and legs (strictly two arms and two legs, small rounded hands/feet), "
    "set inside a full-color muted pastel Morandi storybook 2D environment (warm oatmeal cream, dusty sage, muted terracotta, soft watercolor wash), "
    "vertical 9:16 portrait framing, subject positioned in upper-middle third with clean negative space at top 15% and bottom 35%, "
    "zero text, no words, no speech bubbles, no logos, no watermarks."
)

STICKMAN_A1_CLASSIC_DIRECTIVE = (
    "Minimalist 2D black-and-white stickman illustration on a flat digitally pure-white canvas (Classic A1 style): "
    "slender stick figure with uniform medium black ink line weight, clean hollow round head with simple expressive face, "
    "two arms and two legs in clear active pose, at most two saturated marker accent colors (warm yellow or vivid red) on props, "
    "vertical 9:16 portrait composition with generous clean breathing space at top 15% and bottom 35%, "
    "zero text, no words, no speech bubbles, no logos, no watermarks."
)

STICKMAN_B2_BG_PLATE_DIRECTIVE = (
    "Person-free hand-drawn 2D watercolor room/tabletop background plate on warm matte paper (#F4EFE4) with fine #2B2622 ink contours, "
    "muted sage green, warm wood, terracotta, and soft ochre washes, NO people, NO characters, NO stickmen, NO hands, "
    "vertical 9:16 portrait framing with clean open center stage and uncluttered bottom 35% for subtitles, "
    "zero text, no signs, no logos, no watermarks."
)


def _directive_for_style(
    visual_style: VisualStyleType | None,
    fallback: str,
    *,
    anime_directive: str | None = None,
) -> str:
    if visual_style == "photo":
        return fallback
    if visual_style in ("2d-animation", "auto", None):
        return anime_directive or fallback
    if visual_style in ("a1-classic", "b1-minimal", "b9-whiteboard"):
        return STICKMAN_A1_CLASSIC_DIRECTIVE
    if visual_style in ("a4-cozy", "b2-colorful", "b10-slice-of-life"):
        return STICKMAN_A4_COZY_DIRECTIVE
    return anime_directive or fallback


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
    parts.append(
        _directive_for_style(
            storyboard.visual_style,
            STILL_PHOTO_DIRECTIVE,
            anime_directive=VOCAB_2D_ANIMATION_DIRECTIVE,
        )
    )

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
    parts.append(
        _directive_for_style(
            storyboard.visual_style,
            CONVERSATION_STILL_DIRECTIVE,
            anime_directive=CONVERSATION_2D_ANIMATION_DIRECTIVE,
        )
    )

    return re.sub(r"\s{2,}", " ", " ".join(parts)).strip()


def build_produced_still_prompt(
    scene: ProducedScenePlan,
    storyboard: ProducedStoryboard,
    still_photo_directive: str,
) -> str:
    cleaned = _strip_video_only_directives(scene.flow_prompt)
    anchor = storyboard.character_anchor.strip()

    parts: list[str] = []
    if anchor and not _mentions_character_anchor(cleaned, anchor):
        parts.append(f"Consistent character(s) and setting: {re.sub(r'\.$', '', anchor)}.")
    if cleaned:
        parts.append(cleaned if cleaned.endswith(".") else f"{cleaned}.")
    fallback = still_photo_directive.strip() or CONVERSATION_2D_ANIMATION_DIRECTIVE
    parts.append(_directive_for_style(storyboard.visual_style, fallback, anime_directive=fallback))

    return re.sub(r"\s{2,}", " ", " ".join(parts)).strip()


def build_b2_person_free_plate_prompt(setting: str, scene_role: str = "") -> str:
    base = setting.strip() or "a cozy sunlit everyday room"
    role_hint = f" ({scene_role} angle)" if scene_role else ""
    return f"Empty {base}{role_hint}. {STICKMAN_B2_BG_PLATE_DIRECTIVE}"
