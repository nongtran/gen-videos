from __future__ import annotations

from typing import Literal

from english_video_py.models import VisualStyleType

OverlaySurfaceType = Literal["paper-boxless", "paper-card", "dark-cinema", "photo"]


def resolve_visual_style(
    requested_style: VisualStyleType | None,
    *,
    pipeline_format: Literal["vocab", "daily-conversation", "produced"],
    genre: str | None = None,
    blueprint_style: VisualStyleType | None = None,
    provider: str | None = None,
) -> VisualStyleType:
    """Resolves 'auto' into the concrete visual style preset per pipeline/provider/genre.

    Non-stickman providers (local-image, gemini-image, google-flow, mock) default to
    '2d-animation' so Vocab, Conversation, and Producer render cohesive 2D anime/cartoon
    visuals with translucent dark-glass cards, while 'stickman' preserves stickman presets.
    """
    if requested_style and requested_style != "auto":
        if provider == "stickman" and requested_style in ("2d-animation", "photo"):
            pass
        else:
            return requested_style

    if provider and provider != "stickman":
        return "2d-animation"

    if blueprint_style and blueprint_style != "auto":
        return blueprint_style

    if pipeline_format == "vocab":
        return "b9-whiteboard"
    if pipeline_format == "daily-conversation":
        return "b2-colorful"

    norm = (genre or "").strip().lower()
    if norm == "funny":
        return "b1-minimal"
    if norm == "philosophy":
        return "b10-slice-of-life"
    return "b2-colorful"


def resolve_node_render_style(style: VisualStyleType) -> str:
    """Maps any VisualStyleType (including Mode-A styles) to a Node Canvas style ID."""
    if style in ("b1-minimal", "b2-colorful", "b9-whiteboard", "b10-slice-of-life"):
        return style
    if style == "a1-classic":
        return "b1-minimal"
    return "b2-colorful"


def get_overlay_surface(style: VisualStyleType | None) -> OverlaySurfaceType:
    """Selects the matching bilingual EN-VI overlay surface for a visual style."""
    if style in ("b1-minimal", "b9-whiteboard"):
        return "paper-boxless"
    if style in ("b2-colorful", "a1-classic"):
        return "paper-card"
    if style == "b10-slice-of-life":
        return "dark-cinema"
    return "photo"


def is_stickman_style(style: VisualStyleType | None) -> bool:
    return style not in ("photo", "2d-animation")
