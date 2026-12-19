# English Video — Automated 9:16 20s Vocab Spotlight & YouTube Shorts Pipeline

An automated TypeScript pipeline that transforms 478 English vocabulary entries from `learn-english/src/data/generated` into **20-second vertical 9:16 (`1080x1920`) short videos**—running **locally at zero cost on Apple Silicon (`mflux` Z-Image-Turbo + FFmpeg Ken Burns camera motion)** without needing Google Flow—complete with **US Neural TTS narration**, **crisp English–Vietnamese bilingual subtitles + IPA**, and **automated YouTube Shorts scheduling via YouTube Studio**.

You can also switch seamlessly between clip providers at any time via `--provider <local-image|gemini-image|flow|mock>`.

## Prerequisites

- Node.js `>= 18.18` (Node 20/22 recommended)
- `ffmpeg` & `ffprobe` available in `PATH`
- **For the default zero-cost local mode without Google Flow (Apple Silicon)**: `uv` + `mflux` (one-time setup):
  ```bash
  brew install uv
  uv tool install --python 3.12 mflux
  ```
- Google Chrome at `/Applications/Google Chrome.app` (only required when using `--publish` for YouTube Studio or `--provider flow`)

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

### 2. One-time sign-in for Google Flow & YouTube Studio

```bash
npm run cli -- auth
```

This opens Chrome with a local profile at `.chrome-profile/` (gitignored). Sign in to your Google AI Pro/Ultra account in the Google Flow tab, verify the target channel in the YouTube Studio tab, and then press **ENTER** in the terminal.

### 3. Calibrate selectors (if Google Flow or YouTube Studio UI changes)

```bash
npm run cli -- inspect-flow
npm run cli -- inspect-youtube
```

DOM snapshots and screenshots are saved to `output/_debug/`. Update the corresponding selectors in `config/flow-selectors.json` or `config/youtube-studio-selectors.json` without changing any code.

### 4. Generate zero-cost local videos (9:16 AI Images + FFmpeg Ken Burns — no Google Flow required)

```bash
# Verify that mflux + FFmpeg are ready
npm run cli -- check-local-image

# Generate 1 complete 20s video (zero cost, no Chrome window)
npm run cli -- generate --word boundary

# Batch-generate 3 B2-level words and auto-schedule them on YouTube Shorts
npm run cli -- generate --level B2 --limit 3 --publish

# Switch providers anytime (local-image | gemini-image | flow | mock)
npm run cli -- generate --word boundary --provider gemini-image
npm run cli -- generate --word boundary --provider flow

# Re-compose subtitles / FFmpeg only using 3 existing clips
npm run cli -- compose --word boundary

# Publish all rendered videos that have not been scheduled yet
npm run cli -- publish --all-ready
```

## Output Structure (`output/<vocab-id>/`)

- `storyboard.json` — Detailed 3-scene script, timing, and metadata
- `prompts.txt` — Human-readable scene prompts and TTS scripts
- `metadata.json` — Bilingual title, description, hashtags, and level-based playlist
- `images/scene-{1,2,3}.png` — 3 vertical 9:16 images generated locally (or via Gemini Image)
- `clips/scene-{1,2,3}.mp4` — 3 vertical `1080x1920` 30fps clips (Ken Burns or Google Flow, checkpointed per scene)
- `tts/tts-{1,2,3}.mp3` — 3 US Neural TTS narration audio tracks
- `overlays/*.png` — 4 `1080x1920` RGBA overlay layers (YouTube Shorts safe-zone aware)
- `final.mp4` — Final rendered video (`1080x1920`, `20.0s`, H.264 + AAC `-14 LUFS`)
- `state.json` — Checkpoint state for resuming (`resume`) without losing credits
