---
name: conversation-video
description: >-
  Plan, generate, re-compose, or troubleshoot 30-45 second 9:16 Real Daily
  Conversation short videos (3-5 vocab words, dual-voice US English dialogue) in
  this repository. Use when the user asks to list conversation packs, draft
  conversation scripts, generate daily conversation videos, customize speaker
  voices, or re-compose dialogue cards.
---

# Daily Conversation Video Workflow

Runbook for producing 30–45 second vertical (`1080x1920`) 2-person US English conversation videos weaving 3–5 vocabulary words into 6–8 turns with dual Kokoro voices, cohesive **2D Animation / Slice-of-Life Anime** characters (clean natural faces with zero facial piercings, cross-scene identity-locked via `mflux` + `Flux1Kontext`), sleek translucent Bilingual Dialogue Cards, inline vocab callouts, and a Vocab Recap card (optional stickman mode via `--provider stickman`).

All artifacts are stored under `output/conversations/<conv-id>/`.

## 1. Check Status & Environment

1. Refresh pipeline counts (includes conversation created / published / ready counts):
   ```bash
   npm run cli -- summary
   ```
2. Verify Python MLX + Kokoro + FFmpeg readiness when starting a batch or debugging:
   ```bash
   npm run py:check
   ```

## 2. Discover Conversation Packs

List auto-grouped 3–5 word packs from the vocabulary catalog:
```bash
npm run cli -- conversation list --level B2 --limit 10
# Filters: --level <A2|B1|B2|C1>, --topic <kw>, --file <json>, --journey <id>, --group-size <3-5>, --limit <n>, --offset <n>
```

## 3. Plan & Review Script Before Rendering

Recommended before generating new episodes so the user can verify dialogue naturalness, vocab usage, and 4-angle visual prompts:
```bash
# From an auto-grouped pack
npm run cli -- conversation plan --id <conv-id>
# Or by filter
npm run cli -- conversation plan --level B2 --limit 1
# Or custom words (3-5 words)
npm run cli -- conversation plan --words boundary,empathy,peers,milestone
```
Inspect generated files in `output/conversations/<conv-id>/`:
- `script.txt` — human-readable dual-speaker script
- `storyboard.json` — turns, timing, speaker voices, visual prompts
- `metadata.json` — title, description, hashtags, playlist (`CONV_PLAYLIST_PREFIX` in `.env`)

Optional planning flags: `--ids <vocabIds>`, `--no-ai-prompts`, `--voice-a <voice>`, `--voice-b <voice>`.

## 4. Generate Conversation Video(s)

```bash
# By exact pack ID (after planning)
npm run cli -- conversation generate --id <conv-id>

# By filter / batch
npm run cli -- conversation generate --level B2 --limit 1

# Custom word list
npm run cli -- conversation generate --words boundary,empathy,peers,milestone

# Fast offline smoke test (synthetic clips + real Kokoro dual voices)
npm run cli -- conversation generate --level B2 --limit 1 --provider mock
```

Useful flags:
- `--provider <local-image|gemini-image|stickman|mock>` (`--mock-flow` = `--provider mock`; defaults to `local-image`)
- `--style <auto|2d-animation|b2-colorful|b1-minimal|b9-whiteboard|b10-slice-of-life|a4-cozy|photo>` (defaults to `2d-animation` for `local-image`/`gemini-image`, or `b2-colorful` when `--provider stickman`)
- `--bg-mode <procedural|ai-plate>` / `--no-sfx`
- `--mock-tts` — synthetic tone audio for offline tests
- `--no-ai-prompts` — deterministic template script instead of Gemini Flash
- `--voice-a <voice>` / `--voice-b <voice>` — override Speaker A / Speaker B (default auto-rotates 3 curated US male/female pairs from `.env`)
- `--encoder <videotoolbox|libx264>`
- `--force` — regenerate all artifacts even if already completed
- `--max-consecutive-failures <n>` — batch abort threshold (default `3`)

> **Publishing boundary:** Generate first, then use the `publish-channels` skill for dry-run inspection and multi-platform scheduling (conversations default to `12:00` slots on the shared schedule ledger to avoid colliding with `19:00` vocab slots).

## 5. Re-Compose Only (Overlays / Dialogue Cards / TTS)

When AI scene clips already exist in `output/conversations/<conv-id>/` and only overlays, dialogue cards, or TTS need re-rendering, **use `compose` instead of `generate --force`**:
```bash
npm run cli -- conversation compose --id <conv-id>
# Re-synthesize TTS tracks as well:
npm run cli -- conversation compose --id <conv-id> --force-tts
```

## 6. Verify Output

1. Confirm exit code `0`, verify `output/conversations/<conv-id>/final.mp4` exists, and inspect `output/conversations/<conv-id>/preview-sheet.png` via `read_file`.
2. Confirm `output/SUMMARY.md` reflects the updated conversation count (`Hội thoại đã tạo` / `Hội thoại chờ publish YT`).
3. If the user wants to publish next, transition to the `publish-channels` skill.
