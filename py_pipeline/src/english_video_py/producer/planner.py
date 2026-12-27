from __future__ import annotations

import hashlib
import json
import re
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError

from english_video_py.config import AppConfig
from english_video_py.models import (
    KeyPhrase,
    NarrativeMode,
    ProducedBeat,
    ProducedScenePlan,
    ProducedStoryboard,
    ProducerBrief,
    SpeakerProfile,
    VisualStyleType,
    YouTubeMetadata,
)
from english_video_py.stickman.styles import resolve_visual_style
from english_video_py.planner import (
    NO_TEXT_NO_SPEECH_DIRECTIVE,
    SAFETY_SUFFIX,
    _sanitize_hashtag,
)
from english_video_py.producer.blueprints import (
    GenreBlueprint,
    get_genre_blueprint,
    get_palette_for_blueprint,
    infer_genre_from_context,
    load_genre_registry,
    normalize_genre_slug,
    resolve_narrative_mode,
    select_speakers_for_producer,
)

INTRO_LEAD_SEC = 0.40
OUTRO_TAIL_SEC = 0.65
DEFAULT_CROSSFADE_SEC = 0.30
MIN_OUTRO_HOLD_SEC = 3.40


def _slugify_ascii(text: str, max_len: int = 28) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    ascii_only = decomposed.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only.lower()).strip("-")
    if not slug:
        slug = "story"
    return slug[:max_len].strip("-") or "story"


def build_produced_id(genre: str, title_or_context: str, slug: str | None = None) -> str:
    norm_genre = normalize_genre_slug(genre) or "daily-life"
    base_slug = _slugify_ascii(slug or title_or_context)
    digest = hashlib.sha1(f"{norm_genre}:{slug or title_or_context}".encode("utf-8")).hexdigest()[:6]
    return f"prod-{norm_genre}-{base_slug}-{digest}"


def load_briefs_from_path(path: Path) -> list[ProducerBrief]:
    """Loads one or many ProducerBriefs from a single JSON file, a batch JSON array/object, or a directory."""
    if not path.exists():
        raise FileNotFoundError(f"Brief path not found: {path}")

    if path.is_dir():
        files = sorted(
            p for p in path.iterdir() if p.is_file() and p.suffix.lower() == ".json" and not p.name.startswith("_")
        )
        if not files:
            raise ValueError(f"No .json brief files found in directory: {path}")
        briefs: list[ProducerBrief] = []
        for f in files:
            briefs.extend(load_briefs_from_path(f))
        return briefs

    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, list):
        return [ProducerBrief.model_validate(item) for item in raw]
    if isinstance(raw, dict) and isinstance(raw.get("briefs"), list):
        return [ProducerBrief.model_validate(item) for item in raw["briefs"]]
    return [ProducerBrief.model_validate(raw)]


def _estimate_speech_duration(text: str, tts_speed: float = 0.94) -> float:
    words = len(text.split())
    words_per_sec = max(1.9, 2.75 * tts_speed)
    return round(max(1.7, min(6.2, words / words_per_sec + 0.42)), 2)


def _has_outro_card(storyboard: ProducedStoryboard) -> bool:
    return bool(
        (storyboard.outro_title and storyboard.outro_title.strip())
        or (storyboard.outro_body_en and storyboard.outro_body_en.strip())
        or storyboard.key_phrases
        or (storyboard.cta_text and storyboard.cta_text.strip())
    )


def resolve_produced_timeline(
    storyboard: ProducedStoryboard,
    beat_durations: list[float] | None = None,
    outro_duration: float | None = None,
) -> ProducedStoryboard:
    """Computes monotonic beat timings (respecting pauseBeforeSec), outro window, and N-scene spans."""
    cursor = INTRO_LEAD_SEC
    updated_beats: list[ProducedBeat] = []

    for idx, beat in enumerate(storyboard.beats):
        if idx > 0:
            cursor += storyboard.beat_gap_sec
        if beat.pause_before_sec > 0:
            cursor += beat.pause_before_sec

        dur = (
            float(beat_durations[idx])
            if beat_durations and idx < len(beat_durations) and beat_durations[idx] > 0.2
            else _estimate_speech_duration(beat.text_en, storyboard.tts_speed)
        )
        start_sec = round(cursor, 3)
        end_sec = round(start_sec + dur, 3)
        updated_beats.append(
            beat.model_copy(
                update={
                    "start_sec": start_sec,
                    "end_sec": end_sec,
                    "tts_duration_sec": round(dur, 3),
                }
            )
        )
        cursor = end_sec

    if _has_outro_card(storyboard):
        outro_gap = 0.50 if storyboard.overlay_style == "cinematic-philosophy" else 0.42
        outro_start_sec = round(updated_beats[-1].end_sec + outro_gap, 3)
        if storyboard.outro_tts_text and storyboard.outro_tts_text.strip():
            raw_outro_dur = (
                float(outro_duration)
                if outro_duration and outro_duration > 0.2
                else _estimate_speech_duration(storyboard.outro_tts_text, storyboard.tts_speed * 0.92)
            )
            outro_hold = max(MIN_OUTRO_HOLD_SEC, round(raw_outro_dur + OUTRO_TAIL_SEC, 3))
        else:
            outro_hold = 3.80 if storyboard.overlay_style == "cinematic-philosophy" else 3.20
        total_duration_sec = round(outro_start_sec + outro_hold, 2)
    else:
        outro_start_sec = round(updated_beats[-1].end_sec, 3)
        outro_hold = 0.0
        total_duration_sec = round(updated_beats[-1].end_sec + 0.75, 2)

    crossfade = storyboard.crossfade_sec
    num_scenes = len(storyboard.scenes)

    scene_starts: list[float] = [0.0]
    for s_idx in range(2, num_scenes + 1):
        matching = [b for b in updated_beats if b.scene_index >= s_idx]
        if matching:
            boundary = max(scene_starts[-1] + 2.2, round(matching[0].start_sec - 0.15, 3))
        else:
            boundary = max(scene_starts[-1] + 2.2, round(outro_start_sec - 0.15, 3))
        max_allowed = total_duration_sec - (num_scenes - s_idx + 1) * 2.2
        boundary = min(boundary, max_allowed)
        scene_starts.append(round(boundary, 3))

    updated_scenes: list[ProducedScenePlan] = []
    for i, scene in enumerate(storyboard.scenes):
        st = scene_starts[i]
        en = scene_starts[i + 1] if i + 1 < num_scenes else total_duration_sec
        trim_dur = round((en - st) + (crossfade if i < num_scenes - 1 else 0.0), 3)
        updated_scenes.append(
            scene.model_copy(
                update={
                    "timeline_start_sec": st,
                    "timeline_end_sec": en,
                    "clip_trim_duration_sec": trim_dur,
                }
            )
        )

    return storyboard.model_copy(
        update={
            "beats": updated_beats,
            "scenes": updated_scenes,
            "outro_start_sec": outro_start_sec,
            "outro_duration_sec": round(outro_hold, 3),
            "total_duration_sec": total_duration_sec,
        }
    )


def _assign_scene_index(pos: int, total: int, num_scenes: int = 4) -> int:
    ratio = pos / max(1, total)
    idx = int(ratio * num_scenes) + 1
    return max(1, min(num_scenes, idx))


def _ensure_clean_visual_prompt(prompt: str) -> str:
    lower = prompt.lower()
    if "no on-screen text" in lower and "9:16" in lower:
        return prompt.strip()
    return f"{prompt.strip()} {SAFETY_SUFFIX}"


def build_produced_youtube_metadata(
    *,
    storyboard_title_en: str,
    storyboard_title_vi: str,
    blueprint: GenreBlueprint,
    level: str,
    beats: list[ProducedBeat],
    speakers: list[SpeakerProfile],
    key_phrases: list[KeyPhrase],
    outro_body_en: str | None,
    outro_body_vi: str | None,
    cta_text: str | None,
    extra_hashtags: list[str] | None = None,
    playlist_prefix_override: str = "",
) -> YouTubeMetadata:
    speaker_names = {s.id: s.name for s in speakers}
    title = f"{storyboard_title_en} | {blueprint.label_en} #shorts"
    if len(title) > 100:
        title = f"{storyboard_title_en[:70].rstrip()} #shorts"[:100]

    raw_hashtags = [
        *blueprint.default_hashtags,
        f"#english{level.lower()}",
        *(_sanitize_hashtag(tag) for tag in (extra_hashtags or [])),
    ]
    hashtags: list[str] = []
    for tag in raw_hashtags:
        if tag and tag not in hashtags:
            hashtags.append(tag)

    lines: list[str] = [
        f"{blueprint.emoji} {blueprint.label_en} ({level}) — {storyboard_title_en}",
        f"🇻🇳 {storyboard_title_vi}",
    ]

    if key_phrases:
        lines.extend(["", "✨ Cụm từ hay trong video:"])
        for kp in key_phrases:
            ipa_part = f" {kp.ipa}" if kp.ipa else ""
            lines.append(f"• {kp.phrase}{ipa_part}: {kp.meaning_vi}")

    lines.extend(["", "🎬 Nội dung song ngữ:"])
    is_dialogue = len(speakers) > 1
    for beat in beats:
        if is_dialogue:
            name = speaker_names.get(beat.speaker_id, beat.speaker_id)
            lines.append(f"{name}: {beat.text_en}")
        else:
            lines.append(beat.text_en)
        lines.append(f"→ {beat.text_vi}")

    if outro_body_en:
        lines.extend(["", f"💡 {outro_body_en}"])
        if outro_body_vi:
            lines.append(f"→ {outro_body_vi}")

    lines.extend(
        [
            "",
            cta_text or blueprint.default_cta_text,
            " ".join(hashtags[:10]),
        ]
    )

    playlist_name = (
        f"{playlist_prefix_override} - {blueprint.label_en}".strip(" -")
        if playlist_prefix_override
        else blueprint.playlist_name
    )

    tags = [
        "hoc tieng anh",
        blueprint.label_en.lower(),
        blueprint.label_vi.lower(),
        "english shorts",
        "youtube shorts",
        f"english {level}",
        *[kp.phrase.lower() for kp in key_phrases[:5]],
    ]

    return YouTubeMetadata(
        title=title,
        description="\n".join(lines),
        tags=tags,
        playlistName=playlist_name,
        madeForKids=False,
        alteredContent=True,
        language="vi-EN",
    )


def _build_template_content(
    brief: ProducerBrief,
    blueprint: GenreBlueprint,
    mode: NarrativeMode,
    speakers: list[SpeakerProfile],
) -> tuple[
    str,
    str,
    str,
    str,
    list[KeyPhrase],
    list[ProducedBeat],
    list[ProducedScenePlan],
    str | None,
    str | None,
    str | None,
    str | None,
]:
    ctx = brief.context.strip()
    short_ctx = ctx[:46].rstrip(".,!? ")

    if blueprint.slug == "philosophy" or blueprint.overlay_style == "cinematic-philosophy":
        title_en = brief.title_en or f"A Quiet Truth About {short_ctx[:26]}"
        title_vi = brief.title_vi or f"Một góc nhìn sâu lắng về {short_ctx}"
        setting = brief.setting or "A misty lakeside pier at golden sunrise with calm reflective water"
        anchor = (
            brief.character_anchor
            or "A thoughtful 28-year-old traveler in a warm camel wool coat standing quietly near a calm sunrise horizon, soft golden cinematic light"
        )
        beats_raw = [
            (
                "N",
                "Most people chase loud validation, hoping it will finally make them feel enough.",
                "Phần lớn chúng ta mải chạy theo những lời tán dương ồn ào, mong rằng rồi mình sẽ thấy đủ.",
                0.0,
            ),
            (
                "N",
                "Yet the strongest growth almost always happens when nobody is watching.",
                "Nhưng sự trưởng thành bền bỉ nhất lại luôn diễn ra khi chẳng có ai nhìn thấy.",
                0.0,
            ),
            (
                "N",
                "Every quiet habit you keep today is a silent promise to your future self.",
                "Mỗi thói quen nhỏ bạn giữ gìn hôm nay là một lời hứa thầm lặng gửi tới tương lai.",
                0.0,
            ),
            (
                "N",
                "Slow down. Protect your peace before you protect your pace.",
                "Hãy chậm lại một nhịp. Giữ sự bình yên trước khi chạy theo tốc độ.",
                0.45,
            ),
            (
                "N",
                "Because a life built on depth will outlast a life built on hurry.",
                "Bởi một cuộc đời xây bằng chiều sâu luôn bền vững hơn cuộc đời xây bằng sự vội vã.",
                0.0,
            ),
        ]
        if mode == "dialogue":
            beats_raw = [
                ("A" if i % 2 == 0 else "B", en, vi, pause)
                for i, (_, en, vi, pause) in enumerate(beats_raw)
            ]
        beats = [
            ProducedBeat(
                beatIndex=i + 1,
                speakerId=sp,  # type: ignore[arg-type]
                textEn=en,
                textVi=vi,
                sceneIndex=_assign_scene_index(i, len(beats_raw), 4),
                emotion="reflective",
                pauseBeforeSec=pause,
            )
            for i, (sp, en, vi, pause) in enumerate(beats_raw)
        ]
        scenes = [
            ProducedScenePlan(
                sceneIndex=1,
                role="opening",
                flowPrompt=f"Wide atmospheric shot of {anchor} in {setting}, soft mist drifting across golden water. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=2,
                role="reflection",
                flowPrompt=f"Close-up side profile of {anchor} gazing peacefully toward the warm morning light in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=3,
                role="shift",
                flowPrompt=f"Medium contemplative shot of {anchor} walking slowly along a quiet sunlit path in {setting}, gentle lens flare. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=4,
                role="horizon",
                flowPrompt=f"Serene wide twilight-gold silhouette of {anchor} looking out over an expansive calm horizon in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
        ]
        outro_title = brief.outro_title or "LIFE REMINDER"
        outro_en = brief.outro_body_en or "Quiet growth always beats loud validation."
        outro_vi = brief.outro_body_vi or "Trưởng thành thầm lặng luôn bền vững hơn những tràng vỗ tay ồn ào."
        outro_tts = brief.outro_tts_text if brief.outro_tts_text is not None else outro_en
        return title_en, title_vi, setting, anchor, [], beats, scenes, outro_title, outro_en, outro_vi, outro_tts

    if blueprint.slug == "funny" or blueprint.overlay_style == "punchy-comedy":
        sp_a = speakers[0]
        sp_b = speakers[1] if len(speakers) > 1 else speakers[0]
        title_en = brief.title_en or f"POV: {short_ctx[:36]}"
        title_vi = brief.title_vi or f"Tình huống hài: {short_ctx}"
        setting = brief.setting or "A bright lively modern office lounge with coffee mugs and dramatic morning energy"
        anchor = (
            brief.character_anchor
            or (
                f"Two expressive young coworkers: {sp_a.name}, a 26-year-old woman in a coral blazer looking dramatically shocked, "
                f"and {sp_b.name}, a 28-year-old man in a casual denim overshirt holding an oversized iced coffee in {setting}"
                if mode == "dialogue"
                else f"An expressive 27-year-old young adult in a bright mustard sweater reacting with comical disbelief in {setting}"
            )
        )
        if mode == "dialogue":
            beats_raw = [
                ("A", "Relax, this meeting is just a quick five-minute sync.", "Yên tâm đi, cuộc họp này chỉ trao đổi nhanh 5 phút thôi.", None, 0.0),
                ("B", "Wait—why did you bring a giant coffee and a pillow?", "Khoan đã — sao cậu mang cả ly cà phê khổng lồ với cái gối vậy?", None, 0.0),
                ("A", "Because the agenda only has two tiny bullet points.", "Tại nội dung họp chỉ có đúng hai gạch đầu dòng nhỏ xíu mà.", None, 0.0),
                ("B", "And every bullet point has twelve sub-meetings inside it.", "Và mỗi gạch đầu dòng lại đẻ ra mười hai cuộc họp con bên trong.", "REALITY CHECK", 0.0),
                ("A", "Okay fine... it's been forty-five minutes and we're still on slide one.", "Thôi được rồi... 45 phút trôi qua và ta vẫn kẹt ở slide số 1.", "PLOT TWIST", 0.48),
                ("B", "Next time, just send an email and save my soul.", "Lần sau gửi email giùm cho tôi nhờ nha!", None, 0.0),
            ]
        else:
            beats_raw = [
                ("N", "My brain at 2 AM: tomorrow we become a brand new person.", "Não tôi lúc 2 giờ sáng: ngày mai mình sẽ trở thành con người mới.", None, 0.0),
                ("N", "Wake up at six, drink water, hit the gym, conquer the world.", "Dậy lúc 6 giờ, uống nước, đi tập gym, chinh phục cả thế giới.", None, 0.0),
                ("N", "My brain at 6 AM when the alarm rings: who even is that guy?", "Não tôi lúc 6 giờ sáng khi chuông báo thức reo: thằng nào đặt báo thức vậy?", "PLOT TWIST", 0.48),
                ("N", "I hit snooze four times and negotiated with reality.", "Tôi bấm ngủ nướng 4 lần và thương lượng luôn với thực tại.", None, 0.0),
                ("N", "Turns out my biggest rival is just me before coffee.", "Hóa ra đối thủ lớn nhất của đời tôi chính là tôi lúc chưa uống cà phê.", None, 0.0),
            ]
        beats = [
            ProducedBeat(
                beatIndex=i + 1,
                speakerId=sp,  # type: ignore[arg-type]
                textEn=en,
                textVi=vi,
                badgeText=badge,
                sceneIndex=_assign_scene_index(i, len(beats_raw), 4),
                emotion="comedic",
                pauseBeforeSec=pause,
            )
            for i, (sp, en, vi, badge, pause) in enumerate(beats_raw)
        ]
        scenes = [
            ProducedScenePlan(
                sceneIndex=1,
                role="setup",
                flowPrompt=f"Energetic medium shot of {anchor} starting a hilarious everyday setup in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=2,
                role="reaction",
                flowPrompt=f"Expressive close-up reaction of {anchor} raising an eyebrow in comical disbelief in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=3,
                role="twist",
                flowPrompt=f"Dramatic comedic close-up of {anchor} staring blankly at a clock with hilarious deadpan exhaustion in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
            ProducedScenePlan(
                sceneIndex=4,
                role="punchline",
                flowPrompt=f"Playful candid medium shot of {anchor} shrugging and laughing off the chaos in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
            ),
        ]
        outro_title = brief.outro_title or "TOO REAL?"
        outro_en = brief.outro_body_en or "Be honest — how many times did this happen this week?"
        outro_vi = brief.outro_body_vi or "Thú thật đi — tuần này bạn dính cảnh này mấy lần rồi?"
        outro_tts = brief.outro_tts_text if brief.outro_tts_text is not None else ""
        return title_en, title_vi, setting, anchor, [], beats, scenes, outro_title, outro_en, outro_vi, outro_tts

    # Daily-life & Worklife (and custom learning-card genres)
    is_work = blueprint.slug == "worklife"
    sp_a = speakers[0]
    sp_b = speakers[1] if len(speakers) > 1 else speakers[0]
    title_en = brief.title_en or (
        f"Worklife Tip: {short_ctx[:30]}" if is_work else f"Everyday English: {short_ctx[:26]}"
    )
    title_vi = brief.title_vi or f"{blueprint.label_vi}: {short_ctx}"
    setting = brief.setting or (
        "A bright sunlit modern office workspace with glass windows and laptops"
        if is_work
        else "A warm neighborhood coffee shop with morning sunlight streaming through the window"
    )
    anchor = (
        brief.character_anchor
        or (
            f"Two relatable professionals: {sp_a.name}, a 28-year-old woman in a tailored cream blazer, "
            f"and {sp_b.name}, a 30-year-old man in a crisp navy shirt chatting naturally in {setting}"
            if mode == "dialogue"
            else f"A friendly 28-year-old young adult in smart-casual attire sharing a practical story in {setting}"
        )
    )

    if is_work:
        key_phrases = [
            KeyPhrase(phrase="on my plate", meaningVi="nhiều việc đang phải xử lý"),
            KeyPhrase(phrase="circle back", meaningVi="quay lại trao đổi sau"),
        ]
        raw_lines = [
            ("A", "Hey, could you take on this extra client report by five today?", "Này, cậu nhận thêm báo cáo khách hàng này trước 5 giờ hôm nay được không?", None),
            ("B", "I'd love to help, but I already have a lot on my plate right now.", "Mình rất muốn hỗ trợ, nhưng hiện tại mình đang khá quá tải việc rồi.", "on my plate"),
            ("A", "Got it. What's your top priority before the end of the day?", "Hiểu rồi. Ưu tiên hàng đầu của cậu trước cuối ngày là gì?", None),
            ("B", "I'm wrapping up the launch deck first so the team isn't blocked.", "Mình đang chốt xong bộ slide ra mắt trước để cả nhóm không bị kẹt.", None),
            ("A", "Fair enough. Let's circle back tomorrow morning and reprioritize.", "Hợp lý đấy. Sáng mai mình quay lại sắp xếp thứ tự ưu tiên nhé.", "circle back"),
            ("B", "Sounds like a plan—thanks for understanding!", "Nghe hợp lý luôn — cảm ơn cậu đã thông cảm nhé!", None),
        ]
    else:
        key_phrases = [
            KeyPhrase(phrase="catch up", meaningVi="gặp gỡ hỏi thăm, hàn huyên"),
            KeyPhrase(phrase="treat myself", meaningVi="tự thưởng cho bản thân"),
        ]
        raw_lines = [
            ("A", "I haven't seen you all week! How have you been holding up?", "Cả tuần không gặp cậu rồi! Dạo này cậu ổn chứ?", None),
            ("B", "Honestly, it's been nonstop, so I decided to treat myself to an iced latte.", "Thật ra tuần rồi bận tối mắt, nên mình quyết định tự thưởng một ly latte đá.", "treat myself"),
            ("A", "You totally deserve a breather. Are you free this Saturday?", "Cậu hoàn toàn xứng đáng được nghỉ xả hơi. Thứ Bảy này cậu rảnh không?", None),
            ("B", "Yes! Let's grab brunch and properly catch up.", "Có chứ! Đi ăn brunch rồi hàn huyên cho đã đi.", "catch up"),
            ("A", "Count me in. Same spot around ten?", "Chốt luôn. Quán cũ tầm 10 giờ nhé?", None),
            ("B", "Perfect—see you there!", "Tuyệt vời — hẹn gặp cậu ở đó nhé!", None),
        ]

    if mode == "monologue":
        raw_lines = [("N", en, vi, hl) for _, en, vi, hl in raw_lines[:5]]

    beats = [
        ProducedBeat(
            beatIndex=i + 1,
            speakerId=sp,  # type: ignore[arg-type]
            textEn=en,
            textVi=vi,
            highlightPhrase=hl,
            sceneIndex=_assign_scene_index(i, len(raw_lines), 4),
            emotion="natural",
        )
        for i, (sp, en, vi, hl) in enumerate(raw_lines)
    ]
    scenes = [
        ProducedScenePlan(
            sceneIndex=1,
            role="establishing",
            flowPrompt=f"Medium establishing shot of {anchor} starting an authentic conversation in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
        ),
        ProducedScenePlan(
            sceneIndex=2,
            role="focus-a",
            flowPrompt=f"Warm medium close-up focused on {sp_a.name} from {anchor}, natural expressive gesture in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
        ),
        ProducedScenePlan(
            sceneIndex=3,
            role="focus-b",
            flowPrompt=f"Reverse medium close-up focused on {sp_b.name} from {anchor}, thoughtful approachable smile in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
        ),
        ProducedScenePlan(
            sceneIndex=4,
            role="wrap-up",
            flowPrompt=f"Warm wrap-up medium shot of {anchor} smiling comfortably together in soft natural light in {setting}. {NO_TEXT_NO_SPEECH_DIRECTIVE}",
        ),
    ]
    outro_title = brief.outro_title or f"Key Expressions ({len(key_phrases)} cụm hay)"
    outro_tts = (
        brief.outro_tts_text
        if brief.outro_tts_text is not None
        else f"Quick takeaway: {'. ... '.join(kp.phrase for kp in key_phrases)}."
    )
    return (
        title_en,
        title_vi,
        setting,
        anchor,
        key_phrases,
        beats,
        scenes,
        outro_title,
        brief.outro_body_en,
        brief.outro_body_vi,
        outro_tts,
    )


class _GeminiKeyPhrasePayload(BaseModel):
    phrase: str = Field(min_length=1)
    ipa: str = ""
    meaningVi: str = Field(min_length=1)
    note: str = ""


class _GeminiBeatPayload(BaseModel):
    speakerId: str = "N"
    textEn: str = Field(min_length=3)
    textVi: str = Field(min_length=3)
    highlightPhrase: str | None = None
    badgeText: str | None = None
    emotion: str = "natural"
    pauseBeforeSec: float = 0.0


class _GeminiProducedResponse(BaseModel):
    titleEn: str = Field(min_length=4)
    titleVi: str = Field(min_length=4)
    hookTag: str = ""
    setting: str = Field(min_length=10)
    characterAnchor: str = Field(min_length=18)
    keyPhrases: list[_GeminiKeyPhrasePayload] = Field(default_factory=list)
    beats: list[_GeminiBeatPayload] = Field(min_length=4, max_length=9)
    scene1Prompt: str = Field(min_length=25)
    scene2Prompt: str = Field(min_length=25)
    scene3Prompt: str = Field(min_length=25)
    scene4Prompt: str = Field(min_length=25)
    outroTitle: str | None = None
    outroBodyEn: str | None = None
    outroBodyVi: str | None = None
    outroTtsText: str | None = None
    ctaText: str | None = None
    hashtags: list[str] = Field(default_factory=list)


def _enhance_produced_with_gemini(
    *,
    base: ProducedStoryboard,
    brief: ProducerBrief,
    blueprint: GenreBlueprint,
    api_key: str,
    model: str,
    playlist_prefix_override: str = "",
) -> ProducedStoryboard:
    if not api_key:
        return base

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        is_dialogue = base.narrative_mode == "dialogue"
        speaker_desc = (
            f"Two speakers strictly alternating A ({base.speakers[0].name}, female) and B ({base.speakers[1].name}, male)."
            if is_dialogue
            else f"One single narrator with speakerId='N' ({base.speakers[0].name})."
        )

        system_instruction = "\n".join(
            [
                "You are an elite short-form English video producer & scriptwriter for YouTube Shorts, TikTok, and Instagram Reels (9:16 vertical, 25-45 seconds).",
                f"Target Genre: {blueprint.label_en} ({blueprint.slug}) — {blueprint.description}",
                f"Overlay Style: {blueprint.overlay_style}",
                f"Narrative Mode: {base.narrative_mode}. {speaker_desc}",
                f"Target English Level: {base.level} (natural native spoken English, accessible to Vietnamese viewers).",
                f"Genre Direction: {blueprint.writer_rules}",
                "Strict Rules:",
                "1. Write 5 to 8 beats (4 to 7 for monologue, 6 to 8 for dialogue). Every beat textEn must be crisp (5 to 18 words).",
                "2. Beat 1 MUST be an instant scroll-stopping hook in the first 3 seconds.",
                "3. Provide natural, expressive Vietnamese translations (textVi) matching the genre tone.",
                "4. For 'learning-card' genres (daily-life/worklife), include 2-3 useful spoken expressions in keyPhrases and set highlightPhrase on the beats where they appear.",
                "5. For 'punchy-comedy' (funny), use witty timing, set pauseBeforeSec=0.45 and badgeText='PLOT TWIST' (or similar short 2-3 word tag) on the punchline beat, and leave keyPhrases empty unless a joke hinges on a phrase.",
                "6. For 'cinematic-philosophy', leave keyPhrases empty, use pauseBeforeSec=0.45 before the emotional turning point, and write a memorable closing Hero Quote in outroBodyEn + outroBodyVi + outroTtsText.",
                "7. 2D CARTOON ILLUSTRATION & IDENTITY LOCK: All visuals use a cute, modern 2D cartoon / slice-of-life anime illustration style (clean linework, warm cel-shading, expressive 2D faces). Design adorable, charming 2D character(s) with clean faces (NEVER nose rings, septum rings, or facial piercings). Write an explicit characterAnchor specifying exact age, iconic 2D hairstyle, hair color, and distinct outfit colors for each character, and repeat those exact traits in all 4 scene prompts so the 2D character designs stay 100% consistent across every scene. Specify exact person count ('strictly one young man and one young woman, no extra people') on two-shots. Pure visual 2D art—NEVER mention subtitles, text, speech bubbles, comic SFX text, audio, or lip-sync.",
                "8. Return ONLY valid JSON matching the schema:",
                '{ "titleEn": string, "titleVi": string, "hookTag": string, "setting": string, "characterAnchor": string, "keyPhrases": [{"phrase": string, "ipa": string, "meaningVi": string, "note": string}], "beats": [{"speakerId": "A"|"B"|"N", "textEn": string, "textVi": string, "highlightPhrase": string|null, "badgeText": string|null, "emotion": string, "pauseBeforeSec": number}], "scene1Prompt": string, "scene2Prompt": string, "scene3Prompt": string, "scene4Prompt": string, "outroTitle": string|null, "outroBodyEn": string|null, "outroBodyVi": string|null, "outroTtsText": string|null, "ctaText": string|null, "hashtags": string[] }',
            ]
        )

        payload = {
            "genre": blueprint.slug,
            "mode": base.narrative_mode,
            "level": base.level,
            "userContext": brief.context,
            "optionalTitleHint": brief.title_en or brief.title_vi or "",
            "optionalSettingHint": brief.setting or "",
        }

        candidate_models: list[str] = [model]
        for fallback_model in ("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"):
            if fallback_model not in candidate_models:
                candidate_models.append(fallback_model)

        def _call_gemini(prompt_text: str) -> str:
            last_err: Exception | None = None
            for m in candidate_models:
                for retry in range(2):
                    try:
                        resp = client.models.generate_content(
                            model=m,
                            contents=prompt_text,
                            config=types.GenerateContentConfig(
                                system_instruction=system_instruction,
                                response_mime_type="application/json",
                                temperature=0.8,
                            ),
                        )
                        return (resp.text or "").strip()
                    except Exception as err:
                        last_err = err
                        msg = str(err)
                        if "404" in msg or "NOT_FOUND" in msg:
                            break
                        if "503" in msg or "UNAVAILABLE" in msg or "429" in msg:
                            if retry == 0:
                                time.sleep(2.0)
                                continue
                            break
                        raise
            if last_err is not None:
                raise last_err
            return ""

        raw_text = _call_gemini(json.dumps(payload, ensure_ascii=False))
        if not raw_text:
            return base

        parsed = _GeminiProducedResponse.model_validate_json(raw_text)
        total_beats = len(parsed.beats)
        mapped_beats: list[ProducedBeat] = []
        for idx, b in enumerate(parsed.beats):
            sp_id = ("A" if idx % 2 == 0 else "B") if is_dialogue else "N"
            mapped_beats.append(
                ProducedBeat(
                    beatIndex=idx + 1,
                    speakerId=sp_id,  # type: ignore[arg-type]
                    textEn=b.textEn.strip(),
                    textVi=b.textVi.strip(),
                    highlightPhrase=(b.highlightPhrase.strip() if b.highlightPhrase else None),
                    badgeText=(b.badgeText.strip()[:22] if b.badgeText else None),
                    sceneIndex=_assign_scene_index(idx, total_beats, 4),
                    emotion=(b.emotion or "natural").strip(),
                    pauseBeforeSec=max(0.0, min(1.5, float(b.pauseBeforeSec or 0.0))),
                )
            )

        key_phrases = [
            KeyPhrase(
                phrase=kp.phrase.strip(),
                ipa=kp.ipa.strip(),
                meaningVi=kp.meaningVi.strip(),
                note=kp.note.strip(),
            )
            for kp in parsed.keyPhrases[:4]
        ]
        scenes = [
            ProducedScenePlan(sceneIndex=1, role="scene-1", flowPrompt=_ensure_clean_visual_prompt(parsed.scene1Prompt)),
            ProducedScenePlan(sceneIndex=2, role="scene-2", flowPrompt=_ensure_clean_visual_prompt(parsed.scene2Prompt)),
            ProducedScenePlan(sceneIndex=3, role="scene-3", flowPrompt=_ensure_clean_visual_prompt(parsed.scene3Prompt)),
            ProducedScenePlan(sceneIndex=4, role="scene-4", flowPrompt=_ensure_clean_visual_prompt(parsed.scene4Prompt)),
        ]

        title_en = parsed.titleEn.strip()[:58]
        title_vi = parsed.titleVi.strip()[:64]
        outro_tts = parsed.outroTtsText
        if outro_tts is None and key_phrases and blueprint.overlay_style == "learning-card":
            outro_tts = f"Quick takeaway: {'. ... '.join(kp.phrase for kp in key_phrases)}."

        updated = base.model_copy(
            update={
                "prompt_source": "gemini",
                "title_en": title_en,
                "title_vi": title_vi,
                "hook_tag": (parsed.hookTag or base.hook_tag).strip()[:32],
                "setting": parsed.setting.strip(),
                "character_anchor": parsed.characterAnchor.strip(),
                "key_phrases": key_phrases,
                "beats": mapped_beats,
                "scenes": scenes,
                "outro_title": parsed.outroTitle or base.outro_title,
                "outro_body_en": parsed.outroBodyEn or base.outro_body_en,
                "outro_body_vi": parsed.outroBodyVi or base.outro_body_vi,
                "outro_tts_text": outro_tts,
                "cta_text": parsed.ctaText or base.cta_text,
                "youtube": build_produced_youtube_metadata(
                    storyboard_title_en=title_en,
                    storyboard_title_vi=title_vi,
                    blueprint=blueprint,
                    level=base.level,
                    beats=mapped_beats,
                    speakers=base.speakers,
                    key_phrases=key_phrases,
                    outro_body_en=parsed.outroBodyEn or base.outro_body_en,
                    outro_body_vi=parsed.outroBodyVi or base.outro_body_vi,
                    cta_text=parsed.ctaText or base.cta_text,
                    extra_hashtags=[*brief.hashtags, *parsed.hashtags],
                    playlist_prefix_override=playlist_prefix_override,
                ),
            }
        )
        return resolve_produced_timeline(updated)
    except (Exception, ValidationError) as err:
        print(f"[producer-planner] Gemini planning failed ({err}); falling back to template planner.")
        return base


def create_produced_storyboard(
    brief: ProducerBrief,
    config: AppConfig,
    *,
    registry: dict[str, GenreBlueprint] | None = None,
    use_gemini: bool = True,
    voice_a_override: str | None = None,
    voice_b_override: str | None = None,
    produced_id_override: str | None = None,
    visual_style: VisualStyleType | None = None,
) -> tuple[ProducedStoryboard, GenreBlueprint]:
    reg = registry if registry is not None else load_genre_registry(config.producer_genres_config_path)
    raw_genre = brief.genre.strip().lower()
    resolved_genre = (
        infer_genre_from_context(brief.context, reg)
        if raw_genre in ("", "auto")
        else normalize_genre_slug(raw_genre)
    )
    blueprint = get_genre_blueprint(resolved_genre, reg)
    requested_style = (
        visual_style
        if (visual_style and visual_style != "auto")
        else (brief.visual_style if brief.visual_style != "auto" else config.stickman_style)
    )
    resolved_visual_style = resolve_visual_style(
        requested_style,
        pipeline_format="produced",
        genre=blueprint.slug,
        blueprint_style=blueprint.default_stickman_style,
        provider=config.video_provider,
    )

    # Infer mode from brief beats if already authored, else resolve from mode/context/blueprint
    if brief.mode in ("monologue", "dialogue"):
        mode: NarrativeMode = brief.mode  # type: ignore[assignment]
    elif brief.beats:
        beat_speakers = {b.speaker_id for b in brief.beats}
        mode = "dialogue" if ("A" in beat_speakers and "B" in beat_speakers) else "monologue"
    else:
        mode = resolve_narrative_mode(blueprint, brief.mode, brief.context)

    level = brief.level or blueprint.default_level
    produced_id = produced_id_override or build_produced_id(
        blueprint.slug,
        brief.title_en or brief.context,
        slug=brief.slug,
    )
    palette = get_palette_for_blueprint(blueprint)
    speakers = (
        brief.speakers
        if (brief.speakers and ((mode == "dialogue" and len(brief.speakers) == 2) or (mode == "monologue" and len(brief.speakers) == 1)))
        else select_speakers_for_producer(
            blueprint=blueprint,
            mode=mode,
            seed_key=produced_id,
            voice_a_override=voice_a_override,
            voice_b_override=voice_b_override,
        )
    )
    # Apply CLI voice overrides even when brief supplied custom speaker names
    if brief.speakers and (voice_a_override or voice_b_override):
        updated_speakers = list(speakers)
        if voice_a_override:
            updated_speakers[0] = updated_speakers[0].model_copy(
                update={
                    "voice_kokoro": voice_a_override.strip(),
                    **(
                        {"voice_edge": voice_a_override.strip()}
                        if "-" in voice_a_override
                        else {}
                    ),
                }
            )
        if voice_b_override and len(updated_speakers) > 1:
            updated_speakers[1] = updated_speakers[1].model_copy(
                update={
                    "voice_kokoro": voice_b_override.strip(),
                    **(
                        {"voice_edge": voice_b_override.strip()}
                        if "-" in voice_b_override
                        else {}
                    ),
                }
            )
        speakers = updated_speakers

    has_authored_script = len(brief.beats) >= 3 and len(brief.scenes) >= 3
    if has_authored_script:
        num_scenes = len(brief.scenes)
        norm_beats: list[ProducedBeat] = []
        for idx, b in enumerate(brief.beats):
            sp_id = b.speaker_id
            if mode == "monologue":
                sp_id = speakers[0].id
            elif sp_id not in ("A", "B"):
                sp_id = "A" if idx % 2 == 0 else "B"
            sc_idx = b.scene_index if 1 <= b.scene_index <= num_scenes else _assign_scene_index(idx, len(brief.beats), num_scenes)
            norm_beats.append(
                b.model_copy(
                    update={
                        "beat_index": idx + 1,
                        "speaker_id": sp_id,
                        "scene_index": sc_idx,
                    }
                )
            )

        norm_scenes = [
            s.model_copy(
                update={
                    "scene_index": idx + 1,
                    "flow_prompt": _ensure_clean_visual_prompt(s.flow_prompt),
                }
            )
            for idx, s in enumerate(brief.scenes)
        ]

        title_en = (brief.title_en or brief.context[:52]).strip()[:58]
        title_vi = (brief.title_vi or title_en).strip()[:64]
        setting = (brief.setting or f"Natural authentic setting for {blueprint.label_en}").strip()
        character_anchor = (
            brief.character_anchor
            or f"Relatable natural character(s) styled authentically for {blueprint.label_en} in {setting}"
        ).strip()
        outro_title = brief.outro_title
        if outro_title is None and brief.key_phrases:
            outro_title = f"Key Expressions ({len(brief.key_phrases)} cụm hay)"
        outro_tts = brief.outro_tts_text
        if outro_tts is None and brief.key_phrases and blueprint.overlay_style == "learning-card":
            outro_tts = f"Quick takeaway: {'. ... '.join(kp.phrase for kp in brief.key_phrases)}."
        cta = brief.cta_text or blueprint.default_cta_text

        storyboard = ProducedStoryboard(
            producedId=produced_id,
            genre=blueprint.slug,
            genreLabelEn=blueprint.label_en,
            genreLabelVi=blueprint.label_vi,
            narrativeMode=mode,
            overlayStyle=blueprint.overlay_style,
            level=level,
            context=brief.context.strip(),
            titleEn=title_en,
            titleVi=title_vi,
            hookTag=(brief.hook_tag or "").strip(),
            setting=setting,
            emoji=blueprint.emoji,
            theme=blueprint.theme,
            palette=palette,
            speakers=speakers,
            keyPhrases=brief.key_phrases,
            beats=norm_beats,
            scenes=norm_scenes,
            outroTitle=outro_title,
            outroBodyEn=brief.outro_body_en,
            outroBodyVi=brief.outro_body_vi,
            outroTtsText=outro_tts,
            ctaText=cta,
            ambientVolume=blueprint.ambient_volume,
            ttsSpeed=blueprint.default_tts_speed,
            beatGapSec=blueprint.beat_gap_sec,
            crossfadeSec=DEFAULT_CROSSFADE_SEC,
            visualStyle=resolved_visual_style,
            promptSource="agent-brief",
            characterAnchor=character_anchor,
            castAccessories=brief.cast_accessories,
            youtube=build_produced_youtube_metadata(
                storyboard_title_en=title_en,
                storyboard_title_vi=title_vi,
                blueprint=blueprint,
                level=level,
                beats=norm_beats,
                speakers=speakers,
                key_phrases=brief.key_phrases,
                outro_body_en=brief.outro_body_en,
                outro_body_vi=brief.outro_body_vi,
                cta_text=cta,
                extra_hashtags=brief.hashtags,
                playlist_prefix_override=config.prod_playlist_prefix,
            ),
            createdAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        )
        return resolve_produced_timeline(storyboard), blueprint

    # Otherwise build deterministic template first, then optionally enhance with Gemini Flash
    (
        title_en,
        title_vi,
        setting,
        anchor,
        key_phrases,
        beats,
        scenes,
        outro_title,
        outro_body_en,
        outro_body_vi,
        outro_tts,
    ) = _build_template_content(brief, blueprint, mode, speakers)
    cta = brief.cta_text or blueprint.default_cta_text

    base = ProducedStoryboard(
        producedId=produced_id,
        genre=blueprint.slug,
        genreLabelEn=blueprint.label_en,
        genreLabelVi=blueprint.label_vi,
        narrativeMode=mode,
        overlayStyle=blueprint.overlay_style,
        level=level,
        context=brief.context.strip(),
        titleEn=title_en,
        titleVi=title_vi,
        hookTag=(brief.hook_tag or "").strip(),
        setting=setting,
        emoji=blueprint.emoji,
        theme=blueprint.theme,
        palette=palette,
        speakers=speakers,
        keyPhrases=key_phrases,
        beats=beats,
        scenes=scenes,
        outroTitle=outro_title,
        outroBodyEn=outro_body_en,
        outroBodyVi=outro_body_vi,
        outroTtsText=outro_tts,
        ctaText=cta,
        ambientVolume=blueprint.ambient_volume,
        ttsSpeed=blueprint.default_tts_speed,
        beatGapSec=blueprint.beat_gap_sec,
        crossfadeSec=DEFAULT_CROSSFADE_SEC,
        visualStyle=resolved_visual_style,
        promptSource="template",
        characterAnchor=anchor,
        castAccessories=brief.cast_accessories,
        youtube=build_produced_youtube_metadata(
            storyboard_title_en=title_en,
            storyboard_title_vi=title_vi,
            blueprint=blueprint,
            level=level,
            beats=beats,
            speakers=speakers,
            key_phrases=key_phrases,
            outro_body_en=outro_body_en,
            outro_body_vi=outro_body_vi,
            cta_text=cta,
            extra_hashtags=brief.hashtags,
            playlist_prefix_override=config.prod_playlist_prefix,
        ),
        createdAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )
    resolved_base = resolve_produced_timeline(base)

    if use_gemini and config.gemini_api_key:
        return (
            _enhance_produced_with_gemini(
                base=resolved_base,
                brief=brief,
                blueprint=blueprint,
                api_key=config.gemini_api_key,
                model=config.gemini_model,
                playlist_prefix_override=config.prod_playlist_prefix,
            ),
            blueprint,
        )

    return resolved_base, blueprint


def format_produced_script_txt(storyboard: ProducedStoryboard) -> str:
    speaker_map = {s.id: s for s in storyboard.speakers}
    sp_summary = " | ".join(f"{s.id}={s.name} ({s.voice_kokoro})" for s in storyboard.speakers)
    lines = [
        f"=== PRODUCED SHORT VIDEO STORYBOARD (9:16, ~{storyboard.total_duration_sec:.1f}s) ===",
        f"ID: {storyboard.produced_id}",
        f"Genre: {storyboard.emoji} {storyboard.genre_label_en} ({storyboard.genre}) | Mode: {storyboard.narrative_mode} | Style: {storyboard.overlay_style} | Level: {storyboard.level}",
        f"Title (EN): {storyboard.title_en}",
        f"Title (VI): {storyboard.title_vi}",
        f"Context: {storyboard.context}",
        f"Setting: {storyboard.setting}",
        f"Prompt Source: {storyboard.prompt_source}",
        f"Speakers: {sp_summary} @ {storyboard.tts_speed:.2f}x",
        f"Character Anchor: {storyboard.character_anchor}",
    ]

    if storyboard.key_phrases:
        lines.extend(["", "--- KEY PHRASES ---"])
        for kp in storyboard.key_phrases:
            ipa = f" {kp.ipa}" if kp.ipa else ""
            lines.append(f"  * {kp.phrase}{ipa} — {kp.meaning_vi}")

    lines.extend(["", "--- BEATS ---"])
    for b in storyboard.beats:
        sp = speaker_map.get(b.speaker_id)
        sp_name = sp.name if sp else b.speaker_id
        badge = f" [{b.badge_text}]" if b.badge_text else ""
        pause = f" (+{b.pause_before_sec:.2f}s pause)" if b.pause_before_sec > 0 else ""
        hl = f" ★({b.highlight_phrase})" if b.highlight_phrase else ""
        lines.append(
            f"[Beat {b.beat_index} | Scene {b.scene_index} | {b.start_sec:.2f}s-{b.end_sec:.2f}s{pause}] {sp_name}{badge}{hl}:"
        )
        lines.append(f"  EN: {b.text_en}")
        lines.append(f"  VI: {b.text_vi}")

    if storyboard.outro_duration_sec > 0:
        lines.extend(
            [
                "",
                f"--- OUTRO ({storyboard.outro_start_sec:.2f}s, {storyboard.outro_duration_sec:.2f}s hold) ---",
                f"  Title: {storyboard.outro_title or '-'}",
                f"  EN:    {storyboard.outro_body_en or '-'}",
                f"  VI:    {storyboard.outro_body_vi or '-'}",
                f"  TTS:   {storyboard.outro_tts_text or '(silent visual hold)'}",
                f"  CTA:   {storyboard.cta_text or '-'}",
            ]
        )

    lines.extend(["", "--- VISUAL SCENES ---"])
    for sc in storyboard.scenes:
        lines.append(
            f"[Scene {sc.scene_index} ({sc.role}) | {sc.timeline_start_sec:.2f}s-{sc.timeline_end_sec:.2f}s | trim={sc.clip_trim_duration_sec:.2f}s]"
        )
        lines.append(f"  {sc.flow_prompt}")

    return "\n".join(lines) + "\n"


def save_produced_artifacts(
    storyboard: ProducedStoryboard,
    brief: ProducerBrief | None,
    job_dir: Path,
) -> tuple[Path, Path, Path, Path | None]:
    job_dir.mkdir(parents=True, exist_ok=True)
    sb_path = job_dir / "storyboard.json"
    script_path = job_dir / "script.txt"
    meta_path = job_dir / "metadata.json"
    brief_path: Path | None = None

    if brief is not None:
        brief_path = job_dir / "brief.json"
        brief_path.write_text(
            json.dumps(brief.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    sb_path.write_text(
        json.dumps(storyboard.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    script_path.write_text(format_produced_script_txt(storyboard), encoding="utf-8")
    meta_path.write_text(
        json.dumps(storyboard.youtube.to_camel_dict(exclude_none=True), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return sb_path, script_path, meta_path, brief_path
