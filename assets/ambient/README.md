# Per-Genre Ambient Audio Tracks (Optional)

Drop royalty-free lo-fi / ambient MP3, WAV, or M4A tracks here named after any producer genre slug to automatically underscore produced videos:

- `daily-life.mp3` — warm acoustic / lo-fi coffee shop background
- `worklife.mp3` — clean subtle focus lo-fi
- `funny.mp3` — light upbeat playful rhythm
- `philosophy.mp3` — soft atmospheric piano / cinematic ambient

Resolution order for each video:
1. `.env` override: `PROD_AMBIENT_<GENRE_UPPER>` (e.g. `PROD_AMBIENT_PHILOSOPHY=...`)
2. Local file in this folder: `assets/ambient/<genre>.{mp3,wav,m4a}`
3. Global fallback: `AMBIENT_AUDIO_PATH` in `.env`
4. Clean silence if none is configured
