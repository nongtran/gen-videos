---
name: publish-channels
description: >-
  Schedule, backfill, and publish composed vocab and daily conversation videos
  to YouTube Shorts, Facebook Reels, and TikTok Studio, or troubleshoot browser
  automation, authentication, and UI selector failures. Use when the user asks
  to publish, schedule, backfill, dry-run uploads, sign in to channels, or fix
  YouTube/Facebook/TikTok upload errors.
---

# Multi-Channel Publish & Schedule Workflow

Runbook for uploading and auto-scheduling composed `final.mp4` videos to **YouTube Studio**, **Facebook Page Reels (Meta Business Suite)**, and **TikTok Studio** via Chrome automation (`.chrome-profile/`).

## Platform Constraints & Rules (Read Before Running)

- **Platform flags (`--platform`):** `all` (default) or comma-separated `youtube,facebook,tiktok` (aliases: `yt`, `fb`, `tt`).
- **TikTok 10-day schedule cap:** TikTok Studio only allows scheduling up to **10 days ahead** (5-minute increments). Always cap TikTok batches with `--limit 10` (for 1 slot/day) or up to `--limit 20` if `TIKTOK_SCHEDULE_TIMES` in `.env` has 2 slots/day (e.g. `12:00,19:00`).
- **Facebook 29-day schedule cap:** Meta Business Suite allows scheduling up to **29 days ahead**; keep batches within that window.
- **Backfill behavior:** `publish --all-ready --platform facebook,tiktok` automatically scans archived `output/published/` folders to backfill videos already published on YouTube.
- **Shared schedule ledgers & slot separation:**
  - Ledgers: `output/publish-schedule.json` (YouTube), `output/publish-schedule-facebook.json` (Facebook), `output/publish-schedule-tiktok.json` (TikTok).
  - Vocab videos default to `19:00` (`*_SCHEDULE_TIMES`); Daily Conversations default to `12:00` (`CONV_*_SCHEDULE_TIMES`); Context-Driven Producer videos (`daily-life`, `worklife`, `funny`, `philosophy`) default to `16:00` (`PROD_*_SCHEDULE_TIMES`) on the same ledgers to avoid collisions.
- **Browser requirement:** Publishing launches Chrome with `.chrome-profile/`. Do not run multiple browser-automation publish commands concurrently.

## 1. Check Ready Queue & Ledgers

Refresh and inspect what is ready to publish across platforms:
```bash
npm run cli -- summary
```

## 2. Always Dry-Run First

**Never launch browser uploads without previewing slots, target IDs, and captions via `--dry-run` first.**

```bash
# Vocab videos — preview all ready across all platforms
npm run cli -- publish --all-ready --dry-run

# Vocab videos — preview TikTok/Facebook backfill with safe limit
npm run cli -- publish --all-ready --platform facebook,tiktok --limit 10 --dry-run

# Single vocab video
npm run cli -- publish --word <word> --platform youtube --dry-run

# Daily Conversation videos — preview all ready
npm run cli -- conversation publish --all-ready --dry-run

# Produced (context-driven) videos — preview all ready (16:00 slot)
npm run cli -- produce publish --all-ready --dry-run
```

Confirm with the output that:
1. Target video IDs and count match the user's request.
2. Scheduled timestamps respect TikTok's 10-day window and Facebook's 29-day window.
3. Visibility (`schedule` default, or `private` / `unlisted` / `public`) and optional `--schedule-at "YYYY-MM-DD HH:mm"` are correct.

## 3. Execute Publish

Remove `--dry-run` using the exact same verified scope and limits:

```bash
# Vocab videos
npm run cli -- publish --all-ready --platform <platforms> [--limit <n>] [--visibility schedule] [--schedule-at "YYYY-MM-DD HH:mm"]

# Single vocab video
npm run cli -- publish --id <vocab-id> --platform <platforms>

# Daily Conversation videos
npm run cli -- conversation publish --all-ready --platform <platforms> [--limit <n>]
npm run cli -- conversation publish --id <conv-id> --platform <platforms>

# Produced (context-driven) videos
npm run cli -- produce publish --all-ready --platform <platforms> [--limit <n>]
npm run cli -- produce publish --id <prod-id> --platform <platforms>
```

Use `--force` **only** when the user explicitly wants to re-upload a video already marked published.

## 4. Verify Results

1. Run `npm run cli -- summary` and report updated published counts for YouTube, Facebook, and TikTok.
2. If any item failed, report the exact ID, platform, and error message without claiming full success.

## Troubleshooting Playbook

### A. Session Expired / Redirected to Login
Ask the user to re-authenticate in the persistent Chrome profile (interactive step — user signs in and presses ENTER):
```bash
npm run cli -- auth --platform <youtube|facebook|tiktok|all>
```

### B. Platform UI Changed / Selector Timeout
1. Inspect the captured failure screenshot and DOM dump in `output/_debug/`:
   - `*-error-*.png` and `*-error-*-dom.json`
2. Capture a fresh live DOM snapshot for the broken platform:
   ```bash
   npm run cli -- inspect-youtube
   npm run cli -- inspect-facebook
   npm run cli -- inspect-tiktok
   ```
   (Outputs `output/_debug/<platform>-inspect.png` and `output/_debug/<platform>-dom.json`.)
3. Update the matching selector config **first** before touching TypeScript publisher code:
   - `config/youtube-studio-selectors.json`
   - `config/facebook-reels-selectors.json`
   - `config/tiktok-studio-selectors.json`
4. Re-test with a single video (`--id <id> --platform <platform>`) before resuming a batch.
