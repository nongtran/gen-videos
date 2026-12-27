# English Video — Automated 9:16 20s Vocab Spotlight & YouTube Shorts Pipeline

An automated TypeScript + Python pipeline that transforms English vocabulary, daily conversations, and multi-genre topics into **9:16 (`1080x1920`) animated Stickman short videos**—modeled on [`doorlessai/stickman-video-director`](https://github.com/doorlessai/stickman-video-director) and running **locally at zero cost (~5–8s/video via Node `@napi-rs/canvas` 2-bone IK stickman animation + Kokoro US Neural TTS RMS lip-sync + curated CC0 Foley SFX + FFmpeg VideoToolbox)**—complete with **style-native English–Vietnamese bilingual subtitles + IPA**, **automatic 3×3 `preview-sheet.png` visual QA**, and **automated YouTube Shorts / Facebook Reels / TikTok scheduling**.

You can switch providers and styles at any time via `--provider <stickman|local-image|gemini-image|flow|mock>` and `--style <auto|b1-minimal|b2-colorful|b9-whiteboard|b10-slice-of-life|a1-classic|a4-cozy|photo>`.

## Prerequisites

- Node.js `>= 18.18` (Node 20/22 recommended)
- `ffmpeg` & `ffprobe` available in `PATH`
- **For zero-cost local video generation (Apple Silicon, default Python pipeline)**: `uv` + Python 3.12 venv (`mflux` in-process + `kokoro-onnx` + `h264_videotoolbox`):
  ```bash
  brew install uv
  uv sync --directory py_pipeline --python 3.12 --extra dev
  ```
- Google Chrome at `/Applications/Google Chrome.app` (used for HTML→PNG overlays and `--publish` browser automation)

## Quick Start

```bash
npm install
cp .env.example .env
```

Edit `.env` to customize settings (optionally add `GEMINI_API_KEY` if you want Gemini Flash to generate 3 vivid cinematic scenes for abstract B2/C1 words; leave it blank to use the zero-cost template planner).

## Usage

### 1. Test the full pipeline without using Google Flow credits (`--mock-flow`)

```bash
# List available vocabulary entries
npm run cli -- list --level B2 --limit 10

# Generate 1 complete 20s video (Mock Flow clips + real US Neural TTS + RGBA overlays + FFmpeg)
npm run cli -- generate --word boundary --mock-flow

# Preview YouTube Shorts schedule & metadata (without opening a browser)
npm run cli -- publish --word boundary --dry-run
```

The final video is saved to `output/<vocab-id>/final.mp4`.

### 2. One-time sign-in for YouTube Studio, Facebook Page (Meta Business Suite) & TikTok Studio

```bash
npm run cli -- auth
# Or open specific platform(s) only:
npm run cli -- auth --platform facebook,tiktok
```

This opens Chrome with a local profile at `.chrome-profile/` (gitignored). Sign in to:
- **YouTube Studio** (`https://studio.youtube.com`)
- **Meta Business Suite** for your Facebook Page (`https://www.facebook.com/profile.php?id=61593581220023`)
- **TikTok Studio** for `@learn.with.bi` (`https://www.tiktok.com/@learn.with.bi`)

Then press **ENTER** in the terminal to save the session.

### 3. Calibrate selectors (if YouTube, Meta Business Suite, or TikTok UI changes)

```bash
npm run cli -- inspect-flow
npm run cli -- inspect-youtube
npm run cli -- inspect-facebook
npm run cli -- inspect-tiktok
```

DOM snapshots and screenshots are saved to `output/_debug/`. Update the corresponding selectors in `config/flow-selectors.json`, `config/youtube-studio-selectors.json`, `config/facebook-reels-selectors.json`, or `config/tiktok-studio-selectors.json` without changing any code.

### 4. Generate zero-cost local videos (Default: Python MLX + VideoToolbox Pipeline)

`npm run cli -- generate` and `npm run cli -- compose` automatically route to the **Python video generation pipeline** (`py_pipeline/`, in-process `mflux` + GPU/CPU overlap + `h264_videotoolbox`) and seamlessly hand off to the Node.js multi-platform publisher when `--publish` is set. Pass `--engine node` anytime to fall back to the legacy Node.js generator.

```bash
# Verify that Python in-process mflux, kokoro-onnx, and FFmpeg are ready
npm run py:check

# Generate 1 complete 20s video (default Python pipeline, zero cost)
npm run cli -- generate --word boundary

# Batch-generate 3 B2-level words (loads mflux ONCE for the whole batch) and auto-schedule
npm run cli -- generate --level B2 --limit 3 --publish

# Or invoke the Python CLI directly
npm run py:generate -- --word boundary

# Switch providers or stickman styles anytime
npm run cli -- generate --word boundary --style b9-whiteboard
npm run cli -- produce generate --genre funny --context "Monday standup" --style b1-minimal
npm run cli -- produce generate --genre philosophy --context "Quiet growth" --style b10-slice-of-life
npm run cli -- conversation generate --level B2 --limit 1 --style b2-colorful --bg-mode ai-plate
npm run cli -- generate --word boundary --provider local-image --style a4-cozy

# Re-compose subtitles / FFmpeg only using 3 existing clips (2.4x faster via Python + VideoToolbox)
npm run cli -- compose --word boundary

# Publish all ready videos to all 3 platforms (YouTube + Facebook Reels + TikTok)
npm run cli -- publish --all-ready

# Backfill existing videos (including archived output/published/) to Facebook & TikTok
npm run cli -- publish --all-ready --platform facebook,tiktok --limit 10

# Preview Facebook & TikTok schedule slots & captions without opening Chrome
npm run cli -- publish --all-ready --platform facebook,tiktok --limit 3 --dry-run

# Note: TikTok Studio allows scheduling up to 10 days ahead (Meta Business Suite up to 29 days).
# Use --limit 10 for 1/day TikTok batches, or set TIKTOK_SCHEDULE_TIMES=12:00,19:00 in .env for 2/day.

# Regenerate and view pipeline progress summary (auto-updated after every generate/compose/publish)
npm run cli -- summary
```

### 5. Real Daily Conversation Short Videos (3–5 Vocab Words, 30–45s Dual-Voice)

Generate natural 2-person US English daily conversations that weave 3–5 existing vocabulary words into 6–8 turns with rotated US male/female voices, Bilingual Dialogue Cards, inline vocab callouts, and a final Vocab Recap card:

```bash
# List auto-grouped 3–5 word conversation packs from your vocab catalog
npm run cli -- conversation list --level B2 --limit 10

# Preview script & 4-angle visual prompts only (saves to output/conversations/<conv-id>/)
npm run cli -- conversation plan --level B2 --limit 1

# Generate 1 complete 30–45s Daily Conversation video (mflux + Gemini dialogue + Kokoro dual voices + VideoToolbox)
npm run cli -- conversation generate --level B2 --limit 1

# Or pick custom words manually
npm run cli -- conversation generate --words boundary,empathy,peers,milestone

# Fast offline smoke test (synthetic clips + real Kokoro dual voices)
npm run cli -- conversation generate --level B2 --limit 1 --provider mock

# Re-compose overlays / TTS without regenerating AI scene clips
npm run cli -- conversation compose --id <conv-id>

# Preview or auto-schedule composed Daily Conversation videos (defaults to 12:00 slots on shared ledger)
npm run cli -- conversation publish --all-ready --dry-run
npm run cli -- conversation publish --all-ready
```

## Output Structure (`output/`)

- `SUMMARY.md` — Auto-updated overview of total videos needed, created count, published count, CEFR level breakdown, and full list of published YouTube videos
- `publish-schedule.json` — YouTube Studio schedule ledger
- `published/<vocab-id>/` — Archived folders for published videos
- `<vocab-id>/` — Active job artifacts:

- `storyboard.json` — Detailed 3-scene script, timing, and metadata
- `prompts.txt` — Human-readable scene prompts and TTS scripts
- `metadata.json` — Bilingual title, description, hashtags, and level-based playlist
- `images/scene-{1,2,3}.png` — 3 vertical 9:16 images generated locally (or via Gemini Image)
- `clips/scene-{1,2,3}.mp4` — 3 vertical `1080x1920` 30fps clips (Ken Burns or Google Flow, checkpointed per scene)
- `tts/tts-{1,2,3}.mp3` — 3 US Neural TTS narration audio tracks
- `overlays/*.png` — 4 `1080x1920` RGBA overlay layers (YouTube Shorts safe-zone aware)
- `final.mp4` — Final rendered video (`1080x1920`, `20.0s`, H.264 + AAC `-14 LUFS`)
- `state.json` — Checkpoint state for resuming (`resume`) without losing credits
