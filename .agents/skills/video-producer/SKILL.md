---
name: video-producer
description: >-
  Creative director and video producer workflow for generating 25-45 second
  9:16 English short videos from free-form user context across Daily Life
  English (daily-life), Worklife English (worklife), Funny English (funny),
  Life Philosophy (philosophy), and custom genres in config/producer-genres.json.
  Use whenever the user asks to create, brainstorm, script, batch-produce,
  re-compose, or customize context-driven English videos (not tied to the
  vocab catalog).
---

# Context-Driven English Video Producer Workflow

Act as a **Creative Director & Short-Form Video Producer** for 9:16 vertical English–Vietnamese videos (`1080x1920`, `25–45s`, YouTube Shorts / Facebook Reels / TikTok) powered by `npm run cli -- produce ...` (default zero-cost **Stickman Animation Engine**: Node `@napi-rs/canvas` 2-bone IK puppets + Kokoro ONNX RMS lip-sync + CC0 Foley SFX + Playwright overlays + `h264_videotoolbox`; optional AI fallback via `--provider local-image|gemini-image`).

All produced artifacts live under `output/produced/<prod-id>/`.

## 1. Intake Context, Check Existing Catalog & Pick Genre

1. Check available built-in + custom genres (`config/producer-genres.json`) and existing produced jobs so you never pitch duplicate ideas:
   ```bash
   npm run cli -- produce genres
   npm run cli -- produce list
   ```
   Also inspect `output/SUMMARY.md` if planning a multi-video series.
2. Classify the user's request:
   - **Genre:** `daily-life` | `worklife` | `funny` | `philosophy` | any custom slug in `config/producer-genres.json`.
   - **Mode:** `monologue` (single narrator `speakerId: "N"`) or `dialogue` (two speakers `"A"` & `"B"`). Pick automatically based on genre/context unless the user specifies.
   - **Level:** Default natural native `B1`–`B2` (`--level A2|B1|B2|C1` if requested).
   - **Scope:** Single video OR a batch series (e.g., 3–7 videos for a week — batch mode loads `mflux` & `kokoro-onnx` **once**!).
3. Read [references/genre-blueprints.md](./references/genre-blueprints.md) before authoring briefs so hook mechanics, pacing, `pauseBeforeSec`, `badgeText`, `keyPhrases`, Hero Quote outro, and visual photography art direction match the target genre.

## 2. Draft Creative Brief(s) & Production Sheet (Review Gate)

**Preferred path (highest creative quality, zero extra Gemini API cost):** Author the `ProducerBrief` JSON(s) directly (using the exact schema in [references/genre-blueprints.md](./references/genre-blueprints.md) and the 4 reference files in `examples/`).

Before presenting to the user, run this internal **QC Checklist**:
- **3-Second Hook:** Beat 1 grabs attention immediately (<= 18 words; zero "Hi, how are you?" filler).
- **Subtitle Crispness:** Every beat is `<= 20` English words (`textEn`) with natural, idiomatic Vietnamese (`textVi`) matching the genre tone.
- **Genre Mechanics:**
  - `daily-life` / `worklife`: 2–3 practical spoken phrases in `keyPhrases` + `highlightPhrase` on matching beats.
  - `funny`: Setup → escalation → twist; add `badgeText` (e.g. `"PLOT TWIST"`) + `pauseBeforeSec: 0.45` on the punchline beat; playful CTA instead of a dry vocab recap.
  - `philosophy`: Measured emotional arc, `pauseBeforeSec: 0.45` before the turning-point beat, memorable **Hero Quote** in `outroBodyEn` + `outroBodyVi` + `outroTtsText`.
- **Stickman Visual Direction (Default) & Optional AI Mode:**
  - By default (`VIDEO_PROVIDER=stickman`), Producer videos render as animated 2D stickman videos with the recurring `@learn.with.bi` cast (**Bi** + **Co-Host**): `daily-life`/`worklife` → `b2-colorful` (warm watercolor rooms + ivory ink cards), `funny` → `b1-minimal` (faint-grid paper + boxless handwritten captions), `philosophy` → `b10-slice-of-life` (twilight luminous silhouette).
  - You can override style with `--style <b1-minimal|b2-colorful|b9-whiteboard|b10-slice-of-life|a1-classic|a4-cozy|photo>`, use `--bg-mode ai-plate` for person-free `mflux` watercolor room plates behind code puppets, or specify optional `stickmanAction`, `stickmanProp`, and `castAccessories` in the brief JSON (see the `stickman-video` skill).
  - Purely visual scene descriptions — **never** mention text, subtitles, speech bubbles, comic SFX letters, audio, or lip-sync.

Present a scannable **Production Sheet** to the user (Genre/Mode/Level, Title EN/VI, Beat-by-beat EN + VI script, Key Phrases or Hero Quote, 4 visual scene summaries) and ask for quick approval or edits.

> **Fast-track exception:** If the user explicitly says *"tạo luôn"*, *"chạy luôn không cần duyệt"*, or *"1-shot"*, skip the review pause and proceed directly to Step 3.

## 3. Save Brief(s), Generate Identity-Consistent Visuals & Render

Save approved brief JSON(s) under `output/produced/_briefs/`:
- Single video: `output/produced/_briefs/<slug>.json`
- Weekly/series batch: `output/produced/_briefs/<series-name>.json` (JSON array) or a subfolder `output/produced/_briefs/<series-name>/*.json`

### Character Consistency & Automatic Local Fallback (Nano Banana → Local `mflux`)

For multi-scene character videos (`daily-life`, `worklife`, `funny`, or any recurring-character story), keep faces, hairstyles, and outfits identical across all scenes using this fallback chain:
1. **Plan & Anchor Scene 1 (Visual Gate):** Generate 2D cartoon `images/scene-1.png` (via `image-generator` Nano Banana or local `mflux` `z-image-turbo`) and **visually inspect `scene-1.png` via `read_file`** before generating Scenes 2..N. Confirm: (a) cute, charming 2D illustration style & expressive face(s), (b) **zero nose rings / facial piercings**, (c) exact intended character count (no extra people) and zero speech bubbles/text. If Scene 1 fails any check, regenerate Scene 1 FIRST before moving on.
2. **Try Nano Banana (`image-generator`) Reference-Lock for Scenes 2..N:** Invoke `image-generator` in parallel for Scenes 2..N passing `images/scene-1.png` as the identity & 2D art-style lock reference image (explicitly locking identical 2D faces, linework, cel-shading, hairstyles, outfits, zero facial piercings, and exact character count), convert outputs to `images/scene-{2..N}.png`, visually verify all scenes match Scene 1's 2D characters, and run `npm run cli -- produce generate --id <prod-id>` (which reuses cached PNGs and composes `final.mp4` in ~8–10s).
3. **Automatic Local Fallback on 503 / Capacity / Quota Error:** If Nano Banana (`image-generator`) or `--provider gemini-image` returns `HTTP 503` (`No capacity available`) or `429` (`RESOURCE_EXHAUSTED`), **do NOT stall or loop-retry Nano Banana** — immediately fall back to the local Apple Silicon pipeline:
   ```bash
   npm run cli -- produce generate --id <prod-id> --provider local-image
   ```
   The Python `PersistentMfluxGenerator` automatically keeps any existing `images/scene-1.png`, uses local **`Flux1Kontext`** (`LOCAL_REF_IMAGE_MODE=auto`) to edit Scenes 2..N from `scene-1.png` for facial consistency when Kontext weights are available, and gracefully falls back to `z-image-turbo` (with reinforced character anchor prompts) if Kontext weights/HF auth are unavailable — guaranteeing zero crashes and 100% local completion.
4. **Scenic/atmospheric videos (`philosophy` without close-up recurring faces):** Run local `mflux` directly (0-cost, fast, atmospheric).

Run generation (default local zero-cost `mflux` + `kokoro-onnx` + `videotoolbox`):
```bash
# Single brief
npm run cli -- produce generate --brief output/produced/_briefs/<slug>.json

# Batch series (loads mflux + Kokoro ONCE for all videos)
npm run cli -- produce generate --batch output/produced/_briefs/<series-name>

# Direct CLI context mode (uses Gemini Flash if GEMINI_API_KEY is set, else template fallback)
npm run cli -- produce generate --genre funny --context "Monday morning standup that never ends"
```

Useful flags:
- `--genre <slug>` / `--mode <auto|monologue|dialogue>` / `--level <A2|B1|B2|C1>`
- `--provider <stickman|local-image|gemini-image|flow|mock>` (`--mock-flow` = `--provider mock`)
- `--style <auto|b1-minimal|b2-colorful|b9-whiteboard|b10-slice-of-life|a1-classic|a4-cozy|photo>`
- `--bg-mode <procedural|ai-plate>` / `--no-sfx`
- `--mock-tts` — offline smoke test without neural TTS
- `--voice-a <voice>` / `--voice-b <voice>` — override Narrator / Speaker A or Speaker B Kokoro/Edge voice
- `--encoder <videotoolbox|libx264>`
- `--force` — regenerate clips, TTS, and overlays even if already completed
- `--max-consecutive-failures <n>` — batch safety abort threshold (default `3`)

> **Ambient audio:** Drop royalty-free `daily-life.mp3`, `worklife.mp3`, `funny.mp3`, or `philosophy.mp3` into `assets/ambient/` (or set `PROD_AMBIENT_<GENRE>` in `.env`) to automatically underscore each genre with tailored ducking.

## 4. Fast Iteration (Re-Compose Only)

When the user tweaks subtitles, Vietnamese translations, `outroBodyEn`, timing, or voice in `output/produced/<prod-id>/storyboard.json` without wanting to re-generate AI images/clips, **always use `compose` instead of `generate --force`**:
```bash
npm run cli -- produce compose --id <prod-id>
# Re-synthesize TTS as well:
npm run cli -- produce compose --id <prod-id> --force-tts
```

## 5. Verify Output & Optional Publish Handoff

1. Confirm exit code `0`, check that `output/produced/<prod-id>/final.mp4` exists, and inspect `output/produced/<prod-id>/preview-sheet.png` via `read_file` to verify stickman framing, poses, and bilingual caption legibility.
2. Confirm `output/SUMMARY.md` updated with the new Producer genre counts (`npm run cli -- summary`).
3. If the user wants to publish/schedule next, hand off to the `publish-channels` skill (always preview first with `npm run cli -- produce publish --all-ready --dry-run`; produced videos default to the `16:00` slot on the shared schedule ledger so they never collide with `12:00` conversation or `19:00` vocab slots).

## Troubleshooting

- **Python / mflux / Kokoro errors:** Run `npm run py:check`.
- **QC validation error (`Producer QC validation failed`):** Fix the reported beat/speaker/scene issue in the brief JSON before re-running.
- **Adding a brand-new genre:** Add an entry under `"genres"` in `config/producer-genres.json` (see [references/genre-blueprints.md](./references/genre-blueprints.md)) — no Python code edits required.
