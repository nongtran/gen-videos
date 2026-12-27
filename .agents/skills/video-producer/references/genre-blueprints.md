# Video Producer Genre Blueprints & Brief Schema

Creative direction playbook and JSON schema specification for the Context-Driven Video Producer (`npm run cli -- produce ...`).

---

## 1. Built-in Genre Playbooks

### `daily-life` — Daily Life English (`learning-card`, default `dialogue`, `B1`)
- **Hook formula:** Drop straight into a relatable everyday moment (ordering coffee, small talk with a neighbor, weekend plans, unexpected favor). Never open with *"Hi, how are you? I'm fine."*
- **Structure:** 6–8 alternating A/B turns (or 5–6 monologue storytime beats), `30–42s`.
- **Learning value:** Weave **2–3 natural spoken expressions** (e.g., *treat myself*, *catch up*, *grab a bite*, *count me in*) into `keyPhrases` and set `highlightPhrase` on the beat where each phrase appears.
- **Vietnamese tone:** Friendly, everyday Vietnamese (*cậu/mình*, *bạn/tôi* depending on closeness).
- **Art direction (`mflux` / 2D Cartoon):** Warm cozy 2D slice-of-life anime / modern webtoon illustration, clean linework, pastel cel-shading — sunlit neighborhood coffee shop, cozy kitchen, park bench.
- **Recommended Kokoro voices:** `af_heart` + `am_michael` (or `af_bella` + `am_fenrir`) @ `0.94x`.

### `worklife` — Worklife English (`learning-card`, default `dialogue`, `B2`)
- **Hook formula:** Start with a real workplace tension or relatable office question (last-minute request, scope creep, awkward meeting silence, salary/feedback talk, WFH boundary).
- **Structure:** 6–8 alternating A/B turns (or 5–6 crisp career-tip monologue beats), `30–42s`.
- **Learning value:** Highlight **2–3 polished corporate/workplace phrases** (e.g., *a lot on my plate*, *push back politely*, *loop someone in*, *circle back*, *hard stop*) that professionals can use immediately.
- **Vietnamese tone:** Modern, natural Vietnamese office language (smart, respectful, not stiff textbook translation).
- **Art direction (`mflux` / 2D Cartoon):** Crisp modern 2D webtoon / contemporary anime office illustration, sleek clean lines, warm sunlit conference room & coworking desk, cute expressive young professionals.
- **Recommended Kokoro voices:** `af_nova` + `am_adam` (or `af_heart` + `am_michael`) @ `0.94x`.

### `funny` — Funny English (`punchy-comedy`, auto `dialogue`/`monologue`, `B1`)
- **Hook formula:** Immediate relatable premise or absurd claim in Beat 1 (e.g., *"Relax, it's just a five-minute sync."* or *"My brain at 2 AM vs 6 AM"*).
- **Structure:** 5–8 snappy beats (`6–14` words each), `25–38s`:
  - Beats 1–2: Setup
  - Beats 3–4: Escalation / deadpan reality check (`badgeText: "REALITY CHECK"`)
  - Beat 5–6: Punchline / twist — set **`pauseBeforeSec: 0.45`** and **`badgeText: "PLOT TWIST"`** (or `"WAIT FOR IT"`, `"CAUGHT IN 4K"`)!
  - Final beat: Quick comedic button.
- **Outro:** Leave `keyPhrases: []` (unless a pun/idiom IS the joke), leave `outroTtsText: ""` for a punchy visual beat, and write a playful `outroBodyEn` + `ctaText` (*"Tag đứa bạn y hệt cảnh này! 😂"*).
- **Vietnamese tone:** Witty, meme-savvy everyday Vietnamese comedic timing.
- **Art direction (`mflux` / 2D Cartoon):** Vibrant expressive 2D cartoon comedy illustration, lively cel-shading, bold pop colors, hilarious animated facial expressions (raised eyebrows, shocked eyes, comedic defeat — zero speech bubbles or SFX text).
- **Recommended Kokoro voices:** `af_bella` + `am_fenrir` @ `1.00x`.

### `philosophy` — Life Philosophy (`cinematic-philosophy`, default `monologue`, `B2`)
- **Hook formula:** A quiet, arresting counter-intuitive opening line that makes scrollers pause (e.g., *"Nobody talks about how lonely outgrowing your old self feels."*).
- **Structure:** 5–7 contemplative beats (`speakerId: "N"`), `32–45s`:
  - Beat 1: Perspective-shifting observation
  - Beats 2–3: Grounded metaphor from real life (seasons, roots, ocean, quiet mornings)
  - Beat 4: Turning point — set **`pauseBeforeSec: 0.45`** so the shift lands with weight
  - Beats 5–6: Resolution & emotional takeaway
- **Outro (Hero Quote):** Always populate `outroTitle` (e.g., `"LIFE REMINDER"`), `outroBodyEn` (1 unforgettable sentence, `6–14` words), `outroBodyVi`, and `outroTtsText` (same as `outroBodyEn` so the narrator reads the closing quote calmly). Leave `keyPhrases: []`.
- **Vietnamese tone:** Poetic, calm, emotionally resonant Vietnamese without being melodramatic.
- **Art direction (`mflux` / 2D Anime Film):** Painterly 2D anime-film illustration (Makoto Shinkai / Studio Ghibli atmosphere) — luminous golden-hour twilight sky, misty lakeside pier, rain on train window, warm hand-painted textures.
- **Recommended Kokoro voices:** `am_michael` (warm deep male) or `af_heart` (warm gentle female) @ `0.84x`.

---

## 2. 2D Cartoon Character Design & Cross-Scene Identity-Lock Standards (Mandatory)

Apply these visual standards to **every** Producer video (`daily-life`, `worklife`, `funny`, `philosophy`, and custom genres):

1. **Cute 2D Cartoon / Slice-of-Life Illustration Style:** Use cohesive modern 2D cartoon / webtoon / anime-film illustration (clean linework, warm cel-shading, charming expressive 2D faces). Never include comic speech bubbles, SFX letters, or text on images.
2. **Cute, Warm, Clean Faces:** Always describe characters as cute, charming, and expressive with a **clean face — explicitly specify `no nose ring, no septum ring, no facial piercings`** in both `characterAnchor` and `scene-1` prompt.
3. **Identical 2D Characters Across All Scenes (Identity Lock):**
   - Lock **Scene 1 (`images/scene-1.png`)** first and visually inspect it before generating Scenes 2..N.
   - Generate Scenes 2..N with **Scene 1 as reference image**: try **Nano Banana (`image-generator`)** first; if Nano Banana returns `HTTP 503` / capacity error, automatically fall back to local **`mflux` `Flux1Kontext`** (`LOCAL_REF_IMAGE_MODE=auto`) which conditions Scenes 2..N directly on `images/scene-1.png`.
   - On every two-shot scene prompt, state the exact cast count explicitly (e.g. `"strictly two 2D characters—one young man and one young woman, no extra people"`) and repeat both characters' exact hairstyle + outfit colors.

---

## 3. `ProducerBrief` JSON Schema

Single brief file (`brief.json`) OR batch array (`[brief1, brief2, ...]`) OR batch wrapper (`{ "briefs": [...] }`):

```json
{
  "genre": "daily-life | worklife | funny | philosophy | <custom-slug>",
  "mode": "auto | monologue | dialogue",
  "level": "A2 | B1 | B2 | C1",
  "slug": "optional-short-ascii-slug",
  "context": "Original user topic or situation summary",
  "titleEn": "Catchy short English title (<= 52 chars)",
  "titleVi": "Vietnamese title (<= 60 chars)",
  "hookTag": "Optional short top pill tag (great for funny, e.g. 'OFFICE HUMOR')",
  "setting": "Concise visual location description in English",
  "characterAnchor": "Exact consistent description of character(s), age, outfits, lighting",
  "keyPhrases": [
    {
      "phrase": "on my plate",
      "ipa": "/ɒn maɪ pleɪt/",
      "meaningVi": "nhiều việc đang phải xử lý"
    }
  ],
  "beats": [
    {
      "beatIndex": 1,
      "speakerId": "A | B | N",
      "textEn": "Spoken English line (5-18 words)",
      "textVi": "Natural Vietnamese translation",
      "highlightPhrase": "optional phrase from keyPhrases",
      "badgeText": "optional short comedy badge e.g. PLOT TWIST",
      "sceneIndex": 1,
      "emotion": "natural | curious | comedic | reflective",
      "pauseBeforeSec": 0.0
    }
  ],
  "scenes": [
    {
      "sceneIndex": 1,
      "role": "establishing",
      "flowPrompt": "Purely visual 9:16 photography description repeating characterAnchor; zero text/captions/audio"
    }
  ],
  "outroTitle": "Optional outro card kicker",
  "outroBodyEn": "Optional Hero Quote or closing punchline (EN)",
  "outroBodyVi": "Optional Hero Quote or closing punchline (VI)",
  "outroTtsText": "Optional spoken outro line (set empty string '' for silent hold)",
  "ctaText": "Closing call-to-action in Vietnamese or English",
  "hashtags": ["#optional", "#extra"]
}
```

---

## 4. Adding Custom Genres (`config/producer-genres.json`)

Add any new genre without modifying Python code. Choose `overlayStyle` from `learning-card`, `punchy-comedy`, or `cinematic-philosophy`, and `theme` from `emerald`, `indigo`, `sky`, `amber`, `rose`, `violet`:

```json
{
  "genres": {
    "travel": {
      "labelEn": "Travel English",
      "labelVi": "Tiếng Anh du lịch",
      "emoji": "✈️",
      "description": "Real airport, hotel, street food, and solo travel English moments.",
      "defaultMode": "dialogue",
      "defaultLevel": "B1",
      "overlayStyle": "learning-card",
      "theme": "sky",
      "defaultTtsSpeed": 0.94,
      "beatGapSec": 0.36,
      "ambientVolume": 0.14,
      "playlistName": "Travel English",
      "defaultHashtags": ["#shorts", "#travelenglish", "#hoctienganh"],
      "keywords": ["travel", "du lịch", "airport", "sân bay", "hotel", "khách sạn"],
      "writerRules": "Write a practical, lively travel interaction with 2-3 essential travel phrases."
    }
  }
}
```
