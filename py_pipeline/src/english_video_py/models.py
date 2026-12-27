from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

CEFRLevel = Literal["A1", "A2", "B1", "B2", "C1"]
JourneyTheme = Literal["emerald", "indigo", "sky", "amber", "rose", "violet"]
SceneRole = Literal["hook", "example", "tip"]
SpeakerId = Literal["A", "B"]
ProducerSpeakerId = Literal["A", "B", "N"]
ConversationSceneRole = Literal["establishing", "speaker-a", "speaker-b", "wrap-up"]
NarrativeMode = Literal["monologue", "dialogue"]
OverlayStyleType = Literal["learning-card", "punchy-comedy", "cinematic-philosophy"]
ProducerPromptSource = Literal["gemini", "template", "agent-brief"]
ArtifactStatus = Literal["pending", "completed", "failed"]
ClipProviderType = Literal["stickman", "local-image", "gemini-image", "google-flow", "mock"]
VisualStyleType = Literal[
    "auto",
    "2d-animation",
    "b1-minimal",
    "b2-colorful",
    "b9-whiteboard",
    "b10-slice-of-life",
    "a1-classic",
    "a4-cozy",
    "photo",
]
StickmanBgMode = Literal["procedural", "ai-plate"]
KenBurnsMotionPreset = Literal["dolly-in", "pan-right", "pan-left", "pull-back"]
VideoEncoderType = Literal["libx264", "videotoolbox"]
ComposeModeType = Literal["standard", "single-pass"]


class CamelModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    def to_camel_dict(self, exclude_none: bool = True) -> dict:
        return self.model_dump(by_alias=True, exclude_none=exclude_none)


class VocabItem(CamelModel):
    id: str = Field(min_length=1)
    word: str = Field(min_length=1)
    ipa: str = Field(min_length=1)
    part_of_speech: str = Field(alias="partOfSpeech", min_length=1)
    meaning_vi: str = Field(alias="meaningVi", min_length=1)
    definition_en: str = Field(alias="definitionEn", min_length=1)
    example: str = Field(min_length=1)
    example_vi: str = Field(alias="exampleVi", min_length=1)
    usage_tip: str = Field(alias="usageTip", min_length=1)
    level: CEFRLevel
    topic: str = Field(min_length=1)
    source: str = Field(min_length=1)


class JourneySummary(CamelModel):
    id: str = Field(min_length=1)
    slug: str = Field(min_length=1)
    title: str = Field(min_length=1)
    subtitle: str = ""
    level_range: str = Field(default="", alias="levelRange")
    primary_level: CEFRLevel | None = Field(default=None, alias="primaryLevel")
    theme: JourneyTheme = "indigo"
    emoji: str = "✨"
    description: str = ""
    story_setting: str = Field(default="", alias="storySetting")


class LessonBundleMeta(CamelModel):
    source_file: str | None = Field(default=None, alias="sourceFile")
    generated_at: str | None = Field(default=None, alias="generatedAt")


class LessonBundle(CamelModel):
    meta: LessonBundleMeta | None = None
    vocab: list[VocabItem] = Field(default_factory=list)
    journey: JourneySummary | None = None


class EnrichedVocabItem(VocabItem):
    journey_id: str = Field(alias="journeyId")
    journey_title: str = Field(alias="journeyTitle")
    story_setting: str = Field(default="", alias="storySetting")
    theme: JourneyTheme = "indigo"
    emoji: str = "✨"
    source_json_file: str = Field(alias="sourceJsonFile")


class ThemePalette(CamelModel):
    name: JourneyTheme
    accent: str
    accent_soft: str = Field(alias="accentSoft")
    badge_bg: str = Field(alias="badgeBg")
    badge_text: str = Field(alias="badgeText")
    gradient_from: str = Field(alias="gradientFrom")
    gradient_to: str = Field(alias="gradientTo")


class ScenePlan(CamelModel):
    scene_index: Literal[1, 2, 3] = Field(alias="sceneIndex")
    role: SceneRole
    timeline_start_sec: float = Field(alias="timelineStartSec")
    timeline_end_sec: float = Field(alias="timelineEndSec")
    clip_trim_duration_sec: float = Field(alias="clipTrimDurationSec")
    tts_start_sec: float = Field(alias="ttsStartSec")
    tts_max_duration_sec: float = Field(alias="ttsMaxDurationSec")
    tts_text: str = Field(alias="ttsText")
    flow_prompt: str = Field(alias="flowPrompt")
    stickman_action: str | None = Field(default=None, alias="stickmanAction")
    stickman_prop: str | None = Field(default=None, alias="stickmanProp")


class YouTubeMetadata(CamelModel):
    title: str
    description: str
    tags: list[str]
    playlist_name: str = Field(alias="playlistName")
    made_for_kids: Literal[False] = Field(default=False, alias="madeForKids")
    altered_content: Literal[True] = Field(default=True, alias="alteredContent")
    language: Literal["vi-EN"] = "vi-EN"


class Storyboard(CamelModel):
    vocab_id: str = Field(alias="vocabId")
    word: str
    ipa: str
    part_of_speech: str = Field(alias="partOfSpeech")
    meaning_vi: str = Field(alias="meaningVi")
    definition_en: str = Field(alias="definitionEn")
    example: str
    example_vi: str = Field(alias="exampleVi")
    usage_tip: str = Field(alias="usageTip")
    level: CEFRLevel
    topic: str
    emoji: str
    theme: JourneyTheme
    palette: ThemePalette
    total_duration_sec: Literal[20] = Field(default=20, alias="totalDurationSec")
    crossfade_sec: float = Field(default=0.3, alias="crossfadeSec")
    aspect_ratio: Literal["9:16"] = Field(default="9:16", alias="aspectRatio")
    visual_style: VisualStyleType = Field(default="auto", alias="visualStyle")
    prompt_source: Literal["gemini", "template"] = Field(alias="promptSource")
    character_anchor: str = Field(alias="characterAnchor")
    scenes: list[ScenePlan] = Field(min_length=3, max_length=3)
    youtube: YouTubeMetadata
    created_at: str = Field(alias="createdAt")


class ClipArtifact(CamelModel):
    scene_index: int = Field(ge=1, le=6, alias="sceneIndex")
    status: ArtifactStatus = "pending"
    file_path: str | None = Field(default=None, alias="filePath")
    image_path: str | None = Field(default=None, alias="imagePath")
    motion_preset: KenBurnsMotionPreset | None = Field(default=None, alias="motionPreset")
    duration_sec: float | None = Field(default=None, alias="durationSec")
    provider: ClipProviderType | None = None
    updated_at: str | None = Field(default=None, alias="updatedAt")
    error: str | None = None


class TtsArtifact(CamelModel):
    scene_index: Literal[1, 2, 3] = Field(alias="sceneIndex")
    status: ArtifactStatus = "pending"
    file_path: str | None = Field(default=None, alias="filePath")
    duration_sec: float | None = Field(default=None, alias="durationSec")
    voice: str | None = None
    rate_used: str | None = Field(default=None, alias="rateUsed")
    updated_at: str | None = Field(default=None, alias="updatedAt")


class RenderedOverlays(CamelModel):
    header: str
    scene1: str
    scene2: str
    scene3: str


class PlatformPublishState(CamelModel):
    status: Literal["not_published", "published", "failed"] = "not_published"
    visibility: Literal["schedule", "private", "unlisted", "public"] | None = None
    scheduled_at: str | None = Field(default=None, alias="scheduledAt")
    video_url: str | None = Field(default=None, alias="videoUrl")
    published_at: str | None = Field(default=None, alias="publishedAt")
    error: str | None = None


class YouTubePublishState(PlatformPublishState):
    playlist_name: str | None = Field(default=None, alias="playlistName")


class JobState(CamelModel):
    vocab_id: str = Field(alias="vocabId")
    word: str
    status: Literal["planned", "in_progress", "composed", "published", "failed"] = "planned"
    storyboard_path: str | None = Field(default=None, alias="storyboardPath")
    metadata_path: str | None = Field(default=None, alias="metadataPath")
    clips: list[ClipArtifact] = Field(min_length=3, max_length=3)
    tts: list[TtsArtifact] = Field(min_length=3, max_length=3)
    overlay_paths: RenderedOverlays | None = Field(default=None, alias="overlayPaths")
    final_video_path: str | None = Field(default=None, alias="finalVideoPath")
    final_duration_sec: float | None = Field(default=None, alias="finalDurationSec")
    preview_sheet_path: str | None = Field(default=None, alias="previewSheetPath")
    youtube: YouTubePublishState = Field(default_factory=YouTubePublishState)
    facebook: PlatformPublishState | None = None
    tiktok: PlatformPublishState | None = None
    updated_at: str = Field(alias="updatedAt")
    last_error: str | None = Field(default=None, alias="lastError")


class SpeakerProfile(CamelModel):
    id: ProducerSpeakerId
    name: str
    gender: Literal["female", "male"]
    role: str = ""
    accent_color: str = Field(alias="accentColor")
    voice_kokoro: str = Field(alias="voiceKokoro")
    voice_edge: str = Field(alias="voiceEdge")
    voice_gemini: str = Field(alias="voiceGemini")
    voice_mac: str = Field(alias="voiceMac")


class ConversationVocabRef(CamelModel):
    vocab_id: str = Field(alias="vocabId")
    word: str
    ipa: str
    part_of_speech: str = Field(alias="partOfSpeech")
    meaning_vi: str = Field(alias="meaningVi")
    definition_en: str = Field(alias="definitionEn")
    level: CEFRLevel


class ConversationTurn(CamelModel):
    turn_index: int = Field(ge=1, alias="turnIndex")
    speaker_id: SpeakerId = Field(alias="speakerId")
    text_en: str = Field(alias="textEn")
    text_vi: str = Field(alias="textVi")
    vocab_id_used: str | None = Field(default=None, alias="vocabIdUsed")
    scene_index: int = Field(ge=1, le=4, alias="sceneIndex")
    emotion: str = "natural"
    stickman_action: str | None = Field(default=None, alias="stickmanAction")
    stickman_prop: str | None = Field(default=None, alias="stickmanProp")
    start_sec: float = Field(default=0.0, alias="startSec")
    end_sec: float = Field(default=0.0, alias="endSec")
    tts_duration_sec: float = Field(default=0.0, alias="ttsDurationSec")


class ConversationScenePlan(CamelModel):
    scene_index: int = Field(ge=1, le=4, alias="sceneIndex")
    role: ConversationSceneRole
    timeline_start_sec: float = Field(default=0.0, alias="timelineStartSec")
    timeline_end_sec: float = Field(default=0.0, alias="timelineEndSec")
    clip_trim_duration_sec: float = Field(default=0.0, alias="clipTrimDurationSec")
    flow_prompt: str = Field(alias="flowPrompt")


class ConversationStoryboard(CamelModel):
    conversation_id: str = Field(alias="conversationId")
    format: Literal["daily-conversation"] = "daily-conversation"
    title_en: str = Field(alias="titleEn")
    title_vi: str = Field(alias="titleVi")
    setting: str
    level: CEFRLevel
    topic: str
    journey_id: str = Field(alias="journeyId")
    emoji: str
    theme: JourneyTheme
    palette: ThemePalette
    speakers: list[SpeakerProfile] = Field(min_length=2, max_length=2)
    vocab_items: list[ConversationVocabRef] = Field(alias="vocabItems", min_length=1, max_length=6)
    turns: list[ConversationTurn] = Field(min_length=4, max_length=10)
    scenes: list[ConversationScenePlan] = Field(min_length=3, max_length=4)
    recap_tts_text: str = Field(alias="recapTtsText")
    recap_start_sec: float = Field(default=0.0, alias="recapStartSec")
    recap_duration_sec: float = Field(default=4.5, alias="recapDurationSec")
    total_duration_sec: float = Field(default=36.0, alias="totalDurationSec")
    crossfade_sec: float = Field(default=0.3, alias="crossfadeSec")
    aspect_ratio: Literal["9:16"] = Field(default="9:16", alias="aspectRatio")
    visual_style: VisualStyleType = Field(default="auto", alias="visualStyle")
    prompt_source: Literal["gemini", "template"] = Field(alias="promptSource")
    character_anchor: str = Field(alias="characterAnchor")
    youtube: YouTubeMetadata
    created_at: str = Field(alias="createdAt")


class ConversationTtsArtifact(CamelModel):
    key: str
    turn_index: int | None = Field(default=None, alias="turnIndex")
    speaker_id: SpeakerId = Field(alias="speakerId")
    status: ArtifactStatus = "pending"
    file_path: str | None = Field(default=None, alias="filePath")
    duration_sec: float | None = Field(default=None, alias="durationSec")
    voice: str | None = None
    rate_used: str | None = Field(default=None, alias="rateUsed")
    updated_at: str | None = Field(default=None, alias="updatedAt")


class ConversationRenderedOverlays(CamelModel):
    header: str
    turns: list[str] = Field(default_factory=list)
    recap: str


class ConversationJobState(CamelModel):
    conversation_id: str = Field(alias="conversationId")
    vocab_id: str = Field(alias="vocabId")
    format: Literal["daily-conversation"] = "daily-conversation"
    title: str
    word: str
    level: CEFRLevel
    vocab_words: list[str] = Field(default_factory=list, alias="vocabWords")
    status: Literal["planned", "in_progress", "composed", "published", "failed"] = "planned"
    storyboard_path: str | None = Field(default=None, alias="storyboardPath")
    metadata_path: str | None = Field(default=None, alias="metadataPath")
    clips: list[ClipArtifact] = Field(default_factory=list)
    tts: list[ConversationTtsArtifact] = Field(default_factory=list)
    overlay_paths: ConversationRenderedOverlays | None = Field(default=None, alias="overlayPaths")
    final_video_path: str | None = Field(default=None, alias="finalVideoPath")
    final_duration_sec: float | None = Field(default=None, alias="finalDurationSec")
    preview_sheet_path: str | None = Field(default=None, alias="previewSheetPath")
    youtube: YouTubePublishState = Field(default_factory=YouTubePublishState)
    facebook: PlatformPublishState | None = None
    tiktok: PlatformPublishState | None = None
    updated_at: str = Field(alias="updatedAt")
    last_error: str | None = Field(default=None, alias="lastError")


class KeyPhrase(CamelModel):
    phrase: str = Field(min_length=1)
    ipa: str = ""
    meaning_vi: str = Field(alias="meaningVi", min_length=1)
    note: str = ""


class ProducedBeat(CamelModel):
    beat_index: int = Field(ge=1, alias="beatIndex")
    speaker_id: ProducerSpeakerId = Field(default="N", alias="speakerId")
    text_en: str = Field(min_length=2, alias="textEn")
    text_vi: str = Field(min_length=2, alias="textVi")
    highlight_phrase: str | None = Field(default=None, alias="highlightPhrase")
    badge_text: str | None = Field(default=None, alias="badgeText")
    scene_index: int = Field(default=1, ge=1, le=6, alias="sceneIndex")
    emotion: str = "natural"
    stickman_action: str | None = Field(default=None, alias="stickmanAction")
    stickman_prop: str | None = Field(default=None, alias="stickmanProp")
    pause_before_sec: float = Field(default=0.0, ge=0.0, le=2.0, alias="pauseBeforeSec")
    start_sec: float = Field(default=0.0, alias="startSec")
    end_sec: float = Field(default=0.0, alias="endSec")
    tts_duration_sec: float = Field(default=0.0, alias="ttsDurationSec")


class ProducedScenePlan(CamelModel):
    scene_index: int = Field(ge=1, le=6, alias="sceneIndex")
    role: str = "scene"
    timeline_start_sec: float = Field(default=0.0, alias="timelineStartSec")
    timeline_end_sec: float = Field(default=0.0, alias="timelineEndSec")
    clip_trim_duration_sec: float = Field(default=0.0, alias="clipTrimDurationSec")
    flow_prompt: str = Field(min_length=10, alias="flowPrompt")


class ProducerBrief(CamelModel):
    genre: str = Field(min_length=1)
    mode: NarrativeMode | Literal["auto"] = "auto"
    level: CEFRLevel = "B1"
    context: str = Field(min_length=3)
    slug: str | None = None
    title_en: str | None = Field(default=None, alias="titleEn")
    title_vi: str | None = Field(default=None, alias="titleVi")
    hook_tag: str | None = Field(default=None, alias="hookTag")
    setting: str | None = None
    character_anchor: str | None = Field(default=None, alias="characterAnchor")
    visual_style: VisualStyleType = Field(default="auto", alias="visualStyle")
    cast_accessories: dict[str, str] = Field(default_factory=dict, alias="castAccessories")
    speakers: list[SpeakerProfile] | None = None
    key_phrases: list[KeyPhrase] = Field(default_factory=list, alias="keyPhrases")
    beats: list[ProducedBeat] = Field(default_factory=list)
    scenes: list[ProducedScenePlan] = Field(default_factory=list)
    outro_title: str | None = Field(default=None, alias="outroTitle")
    outro_body_en: str | None = Field(default=None, alias="outroBodyEn")
    outro_body_vi: str | None = Field(default=None, alias="outroBodyVi")
    outro_tts_text: str | None = Field(default=None, alias="outroTtsText")
    cta_text: str | None = Field(default=None, alias="ctaText")
    hashtags: list[str] = Field(default_factory=list)


class ProducedStoryboard(CamelModel):
    produced_id: str = Field(alias="producedId")
    format: Literal["produced"] = "produced"
    genre: str = Field(min_length=1)
    genre_label_en: str = Field(alias="genreLabelEn")
    genre_label_vi: str = Field(alias="genreLabelVi")
    narrative_mode: NarrativeMode = Field(alias="narrativeMode")
    overlay_style: OverlayStyleType = Field(alias="overlayStyle")
    level: CEFRLevel = "B1"
    context: str
    title_en: str = Field(alias="titleEn")
    title_vi: str = Field(alias="titleVi")
    hook_tag: str = Field(default="", alias="hookTag")
    setting: str
    emoji: str
    theme: JourneyTheme
    palette: ThemePalette
    speakers: list[SpeakerProfile] = Field(min_length=1, max_length=2)
    key_phrases: list[KeyPhrase] = Field(default_factory=list, alias="keyPhrases")
    beats: list[ProducedBeat] = Field(min_length=3, max_length=10)
    scenes: list[ProducedScenePlan] = Field(min_length=3, max_length=6)
    outro_title: str | None = Field(default=None, alias="outroTitle")
    outro_body_en: str | None = Field(default=None, alias="outroBodyEn")
    outro_body_vi: str | None = Field(default=None, alias="outroBodyVi")
    outro_tts_text: str | None = Field(default=None, alias="outroTtsText")
    cta_text: str | None = Field(default=None, alias="ctaText")
    outro_start_sec: float = Field(default=0.0, alias="outroStartSec")
    outro_duration_sec: float = Field(default=0.0, alias="outroDurationSec")
    ambient_volume: float = Field(default=0.14, alias="ambientVolume")
    tts_speed: float = Field(default=0.94, alias="ttsSpeed")
    beat_gap_sec: float = Field(default=0.36, alias="beatGapSec")
    total_duration_sec: float = Field(default=34.0, alias="totalDurationSec")
    crossfade_sec: float = Field(default=0.3, alias="crossfadeSec")
    aspect_ratio: Literal["9:16"] = Field(default="9:16", alias="aspectRatio")
    visual_style: VisualStyleType = Field(default="auto", alias="visualStyle")
    prompt_source: ProducerPromptSource = Field(alias="promptSource")
    character_anchor: str = Field(alias="characterAnchor")
    cast_accessories: dict[str, str] = Field(default_factory=dict, alias="castAccessories")
    youtube: YouTubeMetadata
    created_at: str = Field(alias="createdAt")


class ProducedTtsArtifact(CamelModel):
    key: str
    beat_index: int | None = Field(default=None, alias="beatIndex")
    speaker_id: ProducerSpeakerId = Field(alias="speakerId")
    status: ArtifactStatus = "pending"
    file_path: str | None = Field(default=None, alias="filePath")
    duration_sec: float | None = Field(default=None, alias="durationSec")
    voice: str | None = None
    rate_used: str | None = Field(default=None, alias="rateUsed")
    updated_at: str | None = Field(default=None, alias="updatedAt")


class ProducedRenderedOverlays(CamelModel):
    header: str
    beats: list[str] = Field(default_factory=list)
    outro: str | None = None


class ProducedJobState(CamelModel):
    produced_id: str = Field(alias="producedId")
    vocab_id: str = Field(alias="vocabId")
    format: Literal["produced"] = "produced"
    genre: str
    narrative_mode: NarrativeMode = Field(alias="narrativeMode")
    title: str
    word: str
    level: CEFRLevel = "B1"
    context: str = ""
    status: Literal["planned", "in_progress", "composed", "published", "failed"] = "planned"
    brief_path: str | None = Field(default=None, alias="briefPath")
    storyboard_path: str | None = Field(default=None, alias="storyboardPath")
    metadata_path: str | None = Field(default=None, alias="metadataPath")
    clips: list[ClipArtifact] = Field(default_factory=list)
    tts: list[ProducedTtsArtifact] = Field(default_factory=list)
    overlay_paths: ProducedRenderedOverlays | None = Field(default=None, alias="overlayPaths")
    final_video_path: str | None = Field(default=None, alias="finalVideoPath")
    final_duration_sec: float | None = Field(default=None, alias="finalDurationSec")
    preview_sheet_path: str | None = Field(default=None, alias="previewSheetPath")
    youtube: YouTubePublishState = Field(default_factory=YouTubePublishState)
    facebook: PlatformPublishState | None = None
    tiktok: PlatformPublishState | None = None
    updated_at: str = Field(alias="updatedAt")
    last_error: str | None = Field(default=None, alias="lastError")


@dataclass
class StageTelemetry:
    vocab_id: str
    word: str
    provider: str
    encoder: str
    compose_mode: str
    parallel_stages: bool
    plan_sec: float = 0.0
    mflux_model_load_sec: float = 0.0
    image_gen_sec: list[float] = field(default_factory=list)
    ken_burns_sec: list[float] = field(default_factory=list)
    tts_model_load_sec: float = 0.0
    tts_sec: float = 0.0
    overlays_sec: float = 0.0
    compose_sec: float = 0.0
    total_wall_sec: float = 0.0

    def to_dict(self) -> dict:
        return {
            "vocabId": self.vocab_id,
            "word": self.word,
            "provider": self.provider,
            "encoder": self.encoder,
            "composeMode": self.compose_mode,
            "parallelStages": self.parallel_stages,
            "planSec": round(self.plan_sec, 4),
            "mfluxModelLoadSec": round(self.mflux_model_load_sec, 4),
            "imageGenSec": [round(x, 4) for x in self.image_gen_sec],
            "imageGenTotalSec": round(sum(self.image_gen_sec), 4),
            "kenBurnsSec": [round(x, 4) for x in self.ken_burns_sec],
            "kenBurnsTotalSec": round(sum(self.ken_burns_sec), 4),
            "ttsModelLoadSec": round(self.tts_model_load_sec, 4),
            "ttsSec": round(self.tts_sec, 4),
            "overlaysSec": round(self.overlays_sec, 4),
            "composeSec": round(self.compose_sec, 4),
            "totalWallSec": round(self.total_wall_sec, 4),
        }
