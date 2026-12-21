from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

CEFRLevel = Literal["A1", "A2", "B1", "B2", "C1"]
JourneyTheme = Literal["emerald", "indigo", "sky", "amber", "rose", "violet"]
SceneRole = Literal["hook", "example", "tip"]
SpeakerId = Literal["A", "B"]
ConversationSceneRole = Literal["establishing", "speaker-a", "speaker-b", "wrap-up"]
ArtifactStatus = Literal["pending", "completed", "failed"]
ClipProviderType = Literal["local-image", "gemini-image", "google-flow", "mock"]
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
    prompt_source: Literal["gemini", "template"] = Field(alias="promptSource")
    character_anchor: str = Field(alias="characterAnchor")
    scenes: list[ScenePlan] = Field(min_length=3, max_length=3)
    youtube: YouTubeMetadata
    created_at: str = Field(alias="createdAt")


class ClipArtifact(CamelModel):
    scene_index: int = Field(ge=1, le=4, alias="sceneIndex")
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
    youtube: YouTubePublishState = Field(default_factory=YouTubePublishState)
    facebook: PlatformPublishState | None = None
    tiktok: PlatformPublishState | None = None
    updated_at: str = Field(alias="updatedAt")
    last_error: str | None = Field(default=None, alias="lastError")


class SpeakerProfile(CamelModel):
    id: SpeakerId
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
