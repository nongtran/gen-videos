# Stickman Styles, Cast & Action Reference

Reference guide for authoring high-craft Stickman short videos in `english-video` (modeled on `doorlessai/stickman-video-director`).

## 1. Signature `@learn.with.bi` Cast

- **Bi (`N` narrator / `B` male dialogue speaker):** Slender ~4.2-head stickman with signature **2 curved top hair tufts**, vertical black oval eyes (B1) or dot eyes (B2), animated eyebrows, and 3-state audio-RMS lip-sync mouth.
- **Co-Host (`A` female dialogue speaker):** Matching stickman with a **cute side bun/ponytail** and subtle colored collar/scarf matching Speaker A's accent color.
- **B10 Philosophy Silhouette:** Clean, softly luminous white round-head + tapered torso with subtle cyan/gold rim halo and zero cluttered accessories.
- **Optional `castAccessories`:** `"none"`, `"tie"` (auto-applied in `worklife`/office), `"glasses"`, `"beanie"` (auto-applied in `funny`), `"cap"`.

## 2. Whole-Body `stickmanAction` Poses (14)

- `talk_gesturing` — natural animated speaking hand gestures synced to RMS
- `point_up_idea` — arm raised pointing upward + excited expression + lightbulb cue
- `shrug_confused` — wide outward palms + tilted head + `?` mark
- `shocked_lean_back` — dramatic backward lean + wide eyes + `!` mark
- `plot_twist_freeze` — deadpan comedic freeze for `PLOT TWIST` / `REALITY CHECK` beats
- `facepalm_tired` — hand on forehead + exhausted expression + sweat drop
- `celebrate_arms_up` — both arms cheering overhead + sparkle mark
- `thinking_chin` — hand to chin + raised eyebrow
- `sip_coffee` — relaxed cafe sipping motion
- `typing_laptop` — leaning forward with fast animated typing hands
- `walk_in` — 2-bone IK stride cycle
- `push_back_hand` — polite firm boundary-setting hand gesture
- `nod_agree` — listening character nodding warmly while partner speaks
- `calm_gaze` — serene contemplative posture (default for `b10-slice-of-life`)

## 3. Hand-Drawn `stickmanProp` Library

`none`, `coffee_mug`, `laptop`, `clock`, `alarm_clock`, `smartphone`, `checklist`, `lightbulb`, `books`.

## 4. Curated CC0 Foley SFX (`assets/sfx/`)

Automatically timed to scene entries, B9 pen strokes, key-phrase callouts, and `funny` punchline badges. Customize by dropping `.ogg`/`.wav`/`.mp3` files into `assets/sfx/` or disable via `--no-sfx` / `STICKMAN_SFX=false`.
