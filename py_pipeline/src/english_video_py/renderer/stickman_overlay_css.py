from __future__ import annotations

from english_video_py.models import VisualStyleType
from english_video_py.stickman.styles import get_overlay_surface


def build_stickman_overlay_css(
    visual_style: VisualStyleType | None,
    *,
    accent_color: str = "#DC2626",
) -> str:
    """Returns style-native CSS overrides for paper-boxless (B1/B9), paper-card (B2),
    and dark-cinema (B10) stickman canvases while keeping legacy 'photo' untouched."""
    surface = get_overlay_surface(visual_style)
    if surface == "photo":
        return ""

    if surface == "dark-cinema":
        return """
        .scrim-top {
          background: linear-gradient(180deg, rgba(7, 13, 25, 0.52) 0%, rgba(7, 13, 25, 0) 100%);
        }
        .scrim-bottom {
          background: linear-gradient(0deg, rgba(7, 13, 25, 0.78) 0%, rgba(7, 13, 25, 0.24) 55%, rgba(7, 13, 25, 0) 100%);
        }
        """

    hand_en = '"Chalkboard SE", "Chalkboard", "SF Pro Rounded", "Arial Rounded MT Bold", -apple-system, sans-serif'
    clean_vi = '"SF Pro Rounded", "Arial Rounded MT Bold", -apple-system, BlinkMacSystemFont, sans-serif'

    shared_light = f"""
    html, body {{
      color: #161616;
      font-family: {clean_vi};
    }}
    .scrim-top, .scrim-bottom {{
      display: none !important;
    }}
    .level-pill {{
      background: #161616;
      color: #FDFDFC;
      border: 2.5px solid #161616;
      box-shadow: 4px 4px 0 rgba(22, 22, 22, 0.14);
      font-family: {hand_en};
    }}
    .topic-pill, .genre-pill, .scene-tag, .turn-tag, .step-tag {{
      background: rgba(255, 253, 247, 0.94);
      color: #1E1E1E;
      border: 2.5px solid #2B2622;
      box-shadow: 4px 4px 0 rgba(43, 38, 34, 0.12);
      font-family: {clean_vi};
    }}
    .hook-title {{
      background: rgba(255, 253, 247, 0.94);
      color: #161616;
      border: 2.5px solid #2B2622;
      border-left: 7px solid {accent_color};
      box-shadow: 5px 5px 0 rgba(43, 38, 34, 0.12);
      text-shadow: none;
      font-family: {hand_en};
    }}
    .comedy-pill {{
      background: #FACC15;
      color: #161616;
      border: 2.5px solid #161616;
      box-shadow: 4px 4px 0 rgba(22, 22, 22, 0.18);
      font-family: {hand_en};
    }}
    .vocab-chip, .phrase-chip {{
      background: rgba(255, 253, 247, 0.90);
      border: 2px solid #2B2622;
      color: #4B5563;
      font-family: {hand_en};
    }}
    .vocab-chip.heard {{
      background: #F3F4F6;
      color: #1E1E1E;
      border-color: #2B2622;
    }}
    .vocab-chip.active, .phrase-chip.active {{
      background: #FDE047;
      border-color: #161616;
      color: #161616;
      box-shadow: 3px 3px 0 rgba(22, 22, 22, 0.16);
    }}
    .kicker, .recap-kicker, .outro-kicker {{
      color: {accent_color};
      font-family: {hand_en};
    }}
    .word-title, .example-en, .def-en, .line-en, .outro-en, .recap-w, .outro-phrase {{
      color: #161616;
      text-shadow: none;
      font-family: {hand_en};
    }}
    .example-en .hl, .line-en .hl {{
      color: #161616;
      background: rgba(253, 224, 71, 0.58);
      border: 1.5px solid rgba(202, 138, 4, 0.55);
      border-radius: 10px;
      padding: 1px 10px;
    }}
    .pos-tag {{
      background: rgba(253, 224, 71, 0.35);
      border: 2px solid #2B2622;
      color: #161616;
    }}
    .ipa-text, .recap-ipa, .vc-ipa, .pc-ipa {{
      color: #595F5A;
    }}
    .meaning-vi, .def-vi, .recap-vi, .outro-vi {{
      color: #B82924;
      font-family: {clean_vi};
    }}
    .example-vi, .line-vi, .tip-note {{
      color: #374151;
      font-family: {clean_vi};
    }}
    .divider {{
      background: rgba(43, 38, 34, 0.18);
    }}
    .vocab-callout, .phrase-callout, .recap-row, .outro-row {{
      background: rgba(253, 224, 71, 0.18);
      border: 2px solid rgba(43, 38, 34, 0.25);
    }}
    .vc-word, .pc-phrase {{
      color: #B82924;
      font-family: {hand_en};
    }}
    .vc-meaning, .pc-vi {{
      color: #1E1E1E;
      font-family: {clean_vi};
    }}
    .speaker-name, .recap-word {{
      color: #161616 !important;
      font-family: {hand_en};
    }}
    .avatar-dot {{
      border: 2px solid #161616;
      color: #161616;
    }}
    .speaker-tag {{
      border: 2px solid #161616;
      color: #161616;
      font-family: {hand_en};
    }}
    .cta-line {{
      color: #1E3A8A;
      font-family: {clean_vi};
    }}
    """

    if surface == "paper-boxless":
        # Ultra-clean boxless handwritten captions directly over the warm paper / whiteboard band
        return (
            shared_light
            + """
        .glass-card, .dialogue-card, .comedy-card {
          background: rgba(254, 254, 252, 0.88);
          border: none;
          border-top: 2.5px dashed rgba(43, 38, 34, 0.24);
          border-radius: 18px;
          box-shadow: none;
          padding: 24px 20px;
        }
        .glass-card::before, .dialogue-card::before {
          display: none;
        }
        .twist-badge {
          background: #FDE047;
          color: #161616;
          border: 2.5px solid #161616;
          box-shadow: 4px 4px 0 rgba(22, 22, 22, 0.18);
        }
        """
        )

    # paper-card (B2 Colorful Hand-Drawn): compact ivory ink card with comic offset shadow
    return (
        shared_light
        + """
    .glass-card, .dialogue-card, .comedy-card {
      background: rgba(255, 253, 247, 0.96);
      border: 2.8px solid #2B2622;
      border-radius: 28px;
      box-shadow: 7px 7px 0 rgba(43, 38, 34, 0.16);
    }
    """
    )
