---
name: stickman-video
description: >-
  Direct, style, generate, and visually QA 9:16 animated Stickman English-Vietnamese
  short videos across Vocab Spotlight, Daily Conversation, and Multi-Genre Producer
  using the Hybrid Stickman Video Engine (inspired by doorlessai/stickman-video-director).
  Use when the user asks for stickman videos, whiteboard animations (B9), minimal line
  art (B1), colorful hand-drawn scenes (B2), twilight philosophy stickmen (B10),
  or AI-generated stickman styles (A1/A4).
---

# Stickman Video Director Workflow (`@learn.with.bi`)

Generate zero-cost, 30fps `1080x1920` animated Stickman English–Vietnamese Shorts powered by the **Hybrid Stickman Engine** (Node `@napi-rs/canvas` 2-bone IK puppet & single-pen B9 whiteboard renderer + Python Kokoro TTS RMS lip-sync + CC0 Foley SFX + Playwright style-native overlays + FFmpeg VideoToolbox).

## 1. Pick Style & Pipeline (`--style`)

Default `VIDEO_PROVIDER=stickman` automatically selects the best stickman style per pipeline/genre (`--style auto`), or override explicitly:

| Style ID | Visual Language | Bilingual Overlay Surface | Best For / Auto Default |
| --- | --- | --- | --- |
| `b9-whiteboard` | Pure `#FEFEFC` whiteboard, fast-hook (`<= 1.2s`), single-pen `SerialPenQueue`, live editor drag in Scene 2 | Boxless handwritten paper captions | **Default for `vocab`**, explainers, grammar tips |
| `b2-colorful` | Warm `#F4EFE4` paper + watercolor hand-drawn rooms (or `--bg-mode ai-plate` person-free `mflux` plates) + Bi & Co-Host cast | Hand-drawn ivory ink cards + yellow marker highlight | **Default for `daily-life`, `worklife`, `conversation`** |
| `b1-minimal` | Warm `#FDFDFC` paper + ultra-faint 64px grid + expressive 2-tuft Bi stickman + red/yellow marker arrows | Boxless handwritten paper captions + yellow `PLOT TWIST` tag | **Default for `funny`**, punchy skits, viral hooks |
| `b10-slice-of-life` | Deep twilight slate gradient + moon glow + softly luminous white silhouette + drifting fireflies | Dark-cinema minimalist serif/sans | **Default for `philosophy`**, calm reflections |
| `a4-cozy` / `a1-classic` | Mode-A AI stickman prompts via `--provider local-image` or `gemini-image` | Ivory ink cards / glass | Optional AI-generated stickman stills |

Read [references/stickman-styles.md](./references/stickman-styles.md) for the full cast accessory list, 14 whole-body `stickmanAction` poses, and `stickmanProp` library.

## 2. Generate Stickman Videos

```bash
# Verify Node @napi-rs/canvas, FFmpeg, and Kokoro ONNX are ready
npm run py:check

# Vocab Spotlight (default: b9-whiteboard fast-hook)
npm run cli -- generate --word boundary

# Daily Conversation (default: b2-colorful dual-voice Bi + Co-Host)
npm run cli -- conversation generate --level B2 --limit 1

# Context-Driven Producer (daily-life / worklife -> b2, funny -> b1, philosophy -> b10)
npm run cli -- produce generate --brief output/produced/_briefs/<slug>.json
npm run cli -- produce generate --genre funny --context "Monday standup that never ends"

# Hybrid B2 with person-free local mflux watercolor room plates behind code puppets
npm run cli -- produce generate --brief <slug>.json --style b2-colorful --bg-mode ai-plate

# Disable CC0 Foley SFX if desired
npm run cli -- produce generate --brief <slug>.json --no-sfx
```

## 3. Optional Beat-Level Direction in Brief JSON

In any `ProducerBrief` JSON, you can optionally specify:
- `"visualStyle": "b1-minimal" | "b2-colorful" | "b9-whiteboard" | "b10-slice-of-life"`
- `"castAccessories": { "A": "glasses", "B": "tie" }` (`none | tie | glasses | beanie | cap`)
- Per-beat `"stickmanAction"` (e.g. `"shocked_lean_back"`, `"facepalm_tired"`, `"point_up_idea"`, `"plot_twist_freeze"`, `"celebrate_arms_up"`) and `"stickmanProp"` (e.g. `"coffee_mug"`, `"laptop"`, `"alarm_clock"`, `"smartphone"`, `"checklist"`, `"lightbulb"`, `"books"`).

If omitted, the engine infers natural poses, reactions, accessories, and props automatically from each beat's text, emotion, `badgeText`, and setting.

## 4. Mandatory Visual QA Gate (`preview-sheet.png`)

Every stickman render automatically generates:
- `preview-sheet.png` — a 3×3 tiled contact sheet sampled across `final.mp4`
- `images/scene-{1..N}.png` — mid-scene high-res keyframes

**Always inspect `preview-sheet.png` via `read_file` before publishing** to confirm:
1. Clean stickman framing in the upper-middle stage (`y = 320..1140`) with zero overlap against top header pills or bottom bilingual captions.
2. Crisp Vietnamese diacritics and high legibility on paper/whiteboard/twilight surfaces.
3. Distinct speaker identity (`Bi` 2-tuft hair vs `Co-Host` bun/ponytail) in dialogues.

## 5. Fast Iteration (`compose`)

To tweak subtitles, Vietnamese translations, or TTS without re-rendering stickman animation clips:
```bash
npm run cli -- produce compose --id <prod-id>
npm run cli -- conversation compose --id <conv-id>
npm run cli -- compose --word <word>
```
