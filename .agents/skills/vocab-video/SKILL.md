---
name: vocab-video
description: >-
  Plan, generate, batch-produce, re-compose, or troubleshoot 20-second 9:16
  English Vocabulary Spotlight short videos in this repository. Use when the
  user asks to list vocab, preview storyboards, generate vocab videos,
  re-compose overlays/TTS without regenerating clips, audition TTS voices, or
  check vocab video production progress.
---

# Vocab Spotlight Video Workflow

Runbook for producing 20-second vertical (`1080x1920`) English–Vietnamese vocabulary spotlight videos via `npm run cli -- ...` (default engine: zero-cost **2D Animation / Slice-of-Life Anime** via local Apple Silicon `mflux` + `Flux1Kontext` cross-scene identity lock + `kokoro-onnx` + dark-glass Playwright overlays + `h264_videotoolbox`; optional animated stickman via `--provider stickman` or legacy photorealistic via `--style photo`).

## 1. Check Status & Environment

1. Refresh and inspect current progress to avoid duplicating completed words:
   ```bash
   npm run cli -- summary
   ```
   Read `output/SUMMARY.md` if you need the full breakdown by CEFR level or already-published IDs.
2. Before the first local generation in a session (or after environment errors), verify Python MLX, Kokoro, and FFmpeg:
   ```bash
   npm run py:check
   ```
   (Use `npm run cli -- check-local-image` only when debugging the legacy Node engine.)

## 2. Select Target Vocabulary

Browse available entries from `RESOURCES_DIR` (`.env`):
```bash
npm run cli -- list --level B2 --limit 20
# Supported filters: --level <A2|B1|B2|C1>, --topic <kw>, --file <json>, --word <substr>, --limit <n>, --offset <n>
```

## 3. Plan (Optional Preview Before Rendering)

When the user wants to review scripts, visual prompts, or metadata without spending render time:
```bash
npm run cli -- plan --word <word>
# Or batch: npm run cli -- plan --level B2 --limit 3 [--no-ai-prompts]
```
Artifacts written to `output/<vocab-id>/`: `storyboard.json`, `prompts.txt`, `metadata.json`.

## 4. Generate Video(s)

Default zero-cost Apple Silicon pipeline (loads `mflux` once per batch):
```bash
# Single word
npm run cli -- generate --word <word>

# Batch by level/topic/file
npm run cli -- generate --level B2 --limit 5
```

Common flags:
- `--id <vocabId>` / `--word <word>` / `--level <L>` / `--topic <t>` / `--file <f>` / `--limit <n>` / `--offset <n>`
- `--provider <local-image|gemini-image|stickman|flow|mock>` (`--mock-flow` is shorthand for `--provider mock`; defaults to `local-image`)
- `--style <auto|2d-animation|b9-whiteboard|b1-minimal|b2-colorful|b10-slice-of-life|a1-classic|a4-cozy|photo>` (defaults to `2d-animation` for `local-image`/`gemini-image`, or `b9-whiteboard` when `--provider stickman`)
- `--bg-mode <procedural|ai-plate>` / `--no-sfx`
- `--mock-tts` — offline smoke test without neural TTS
- `--no-ai-prompts` — skip Gemini Flash prompt enhancement and use deterministic templates
- `--force` — regenerate artifacts even if checkpointed as completed in `state.json`
- `--engine <python|node>` — default `python`; use `node` only for legacy fallback
- `--encoder <videotoolbox|libx264>` / `--compose-mode <standard|single-pass>`
- `--max-consecutive-failures <n>` — batch safety circuit breaker (default `3`)

> **Publishing boundary:** Prefer generating first and then invoking the `publish-channels` skill (which enforces `--dry-run` and platform scheduling caps). Only pass `--publish` directly to `generate` if the user explicitly requests one-shot generate+publish and platform limits are already verified.

## 5. Re-Compose Only (Fast Iteration)

When AI scene clips (`output/<vocab-id>/clips/scene-{1,2,3}.mp4`) already exist and only overlays, subtitles, timing, or TTS need updating, **always use `compose` instead of `generate --force`**:
```bash
npm run cli -- compose --word <word>
# Add --force-tts to re-synthesize narration tracks
npm run cli -- compose --id <vocab-id> --force-tts
```

## 6. Audition TTS Voice & Speed

Before changing `TTS_KOKORO_VOICE` or `TTS_SPEED` in `.env`, preview into `output/_tts-preview/`:
```bash
npm run cli -- test-tts --voice af_heart --speed 0.88 --text "empathy. ... Leaders need empathy."
```

## 7. Verify Output

After generation or composition completes:
1. Confirm exit code `0`, check that `output/<vocab-id>/final.mp4` exists, and visually inspect `output/<vocab-id>/preview-sheet.png` via `read_file`.
2. Check `output/<vocab-id>/state.json` if any item failed mid-pipeline — re-running `generate` without `--force` resumes from completed checkpoints.
3. Verify `output/SUMMARY.md` updated (auto-refreshed by `generate`/`compose`; run `npm run cli -- summary` if needed).

## Troubleshooting

- **Python / mflux / Kokoro errors:** Run `npm run py:check`. If venv is missing/broken, run `uv sync --directory py_pipeline --python 3.12 --extra dev`.
- **Google Flow (`--provider flow`) failures:** Inspect screenshots/DOM in `output/_debug/flow-error-*.png`, run `npm run cli -- inspect-flow`, and update `config/flow-selectors.json` rather than modifying code first.
- **No matching vocab found:** Re-check spelling via `npm run cli -- list --word <substr>` or verify `RESOURCES_DIR` in `.env`.
