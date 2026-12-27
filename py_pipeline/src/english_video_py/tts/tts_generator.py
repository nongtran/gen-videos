from __future__ import annotations

import asyncio
import math
import re
import subprocess
import time
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from english_video_py.composer.ffprobe import probe_media
from english_video_py.config import KokoroDtype, TtsProviderType
from english_video_py.models import (
    ConversationStoryboard,
    ConversationTtsArtifact,
    ProducedStoryboard,
    ProducedTtsArtifact,
    ScenePlan,
    Storyboard,
    TtsArtifact,
)

SEGMENT_PAUSE_SEC = 0.55
KOKORO_CACHE_DIR = Path.home() / ".cache" / "kokoro-onnx"
KOKORO_RELEASE_BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"


@dataclass
class TtsGeneratorOptions:
    provider: TtsProviderType = "auto"
    kokoro_voice: str = "af_heart"
    kokoro_dtype: KokoroDtype = "q8"
    speed: float = 0.88
    voice: str = "en-US-AndrewMultilingualNeural"
    mac_voice: str = "Samantha"
    mac_wpm: int = 145
    base_rate: str = "-12%"
    gemini_api_key: str = ""
    gemini_voice: str = "Kore"
    use_mock: bool = False
    edge_timeout_sec: float = 8.0


def split_speech_segments(text: str) -> list[str]:
    """Splits TTS text on explicit ellipsis markers ('...' or '…') for clean 0.55s breath pauses."""
    normalized = re.sub(r"\s+", " ", text).strip()
    if not normalized:
        return []
    parts = [
        re.sub(r"^[\s,;:-]+|[\s,;:-]+$", "", seg).strip()
        for seg in re.split(r"(?:\.{3,}|…+)", normalized)
    ]
    cleaned = [p for p in parts if p]
    return cleaned if cleaned else [normalized]


def speed_to_edge_rate(speed: float) -> str:
    safe = speed if math.isfinite(speed) else 0.88
    pct = max(-35, min(35, round((safe - 1.0) * 100)))
    return f"+{pct}%" if pct >= 0 else f"{pct}%"


def speed_to_mac_wpm(speed: float) -> int:
    safe = speed if math.isfinite(speed) else 0.88
    return max(110, min(210, round(165 * safe)))


def _download_if_missing(url: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1024:
        return dest
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    print(f"  [tts] Downloading {dest.name}...")
    urllib.request.urlretrieve(url, tmp)
    tmp.replace(dest)
    return dest


def _trim_silence_np(samples: np.ndarray, threshold_db: float = -45.0, pad_samples: int = 480) -> np.ndarray:
    """In-memory leading/trailing silence trim matching FFmpeg silenceremove -45dB."""
    if samples.size == 0:
        return samples
    threshold = 10.0 ** (threshold_db / 20.0)
    above = np.flatnonzero(np.abs(samples) > threshold)
    if above.size == 0:
        return samples
    start = max(0, int(above[0]) - pad_samples)
    end = min(samples.size, int(above[-1]) + pad_samples)
    return samples[start:end]


def _apply_fade_in_np(samples: np.ndarray, sample_rate: int, fade_sec: float = 0.015) -> np.ndarray:
    n = min(samples.size, int(sample_rate * fade_sec))
    if n <= 0:
        return samples
    out = samples.copy()
    out[:n] *= np.linspace(0.0, 1.0, n, dtype=np.float32)
    return out


def _encode_pcm_f32_to_mp3(samples: np.ndarray, sample_rate: int, output_path: Path) -> None:
    """Encodes float32 mono NumPy PCM directly to 48kHz stereo 192k MP3 via FFmpeg stdin pipe."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pcm_bytes = np.asarray(samples, dtype=np.float32).tobytes()
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "f32le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            str(output_path),
        ],
        input=pcm_bytes,
        check=True,
        capture_output=True,
    )


class PersistentTtsEngine:
    """Caches Kokoro-82M ONNX session in memory across all scenes and batch videos."""

    def __init__(self) -> None:
        self._kokoro_cache: dict[str, object] = {}
        self._kokoro_unavailable = False
        self._gemini_quota_exhausted = False
        self.last_model_load_sec: float = 0.0

    def _get_kokoro(self, dtype: KokoroDtype) -> object:
        model_file = "kokoro-v1.0.onnx" if dtype in ("fp32", "fp16") else "kokoro-v1.0.int8.onnx"
        cached = self._kokoro_cache.get(model_file)
        if cached is not None:
            self.last_model_load_sec = 0.0
            return cached

        t0 = time.perf_counter()
        from kokoro_onnx import Kokoro

        model_path = _download_if_missing(
            f"{KOKORO_RELEASE_BASE}/{model_file}",
            KOKORO_CACHE_DIR / model_file,
        )
        voices_path = _download_if_missing(
            f"{KOKORO_RELEASE_BASE}/voices-v1.0.bin",
            KOKORO_CACHE_DIR / "voices-v1.0.bin",
        )
        kokoro = Kokoro(str(model_path), str(voices_path))
        self._kokoro_cache[model_file] = kokoro
        self.last_model_load_sec = time.perf_counter() - t0
        return kokoro

    def _synthesize_kokoro(
        self,
        text: str,
        output_path: Path,
        voice: str,
        dtype: KokoroDtype,
        speed: float,
    ) -> None:
        kokoro = self._get_kokoro(dtype)
        segments = split_speech_segments(text)
        chunks: list[np.ndarray] = []
        sample_rate = 24000

        for idx, seg_text in enumerate(segments):
            samples, sr = kokoro.create(  # type: ignore[attr-defined]
                seg_text,
                voice=voice,
                speed=speed,
                lang="en-us",
                trim=True,
            )
            sample_rate = int(sr)
            trimmed = _trim_silence_np(np.asarray(samples, dtype=np.float32))
            faded = _apply_fade_in_np(trimmed, sample_rate, 0.015)
            chunks.append(faded)
            if idx < len(segments) - 1:
                chunks.append(np.zeros(int(sample_rate * SEGMENT_PAUSE_SEC), dtype=np.float32))

        merged = np.concatenate(chunks) if chunks else np.zeros(sample_rate, dtype=np.float32)
        _encode_pcm_f32_to_mp3(merged, sample_rate, output_path)

    def _synthesize_edge(
        self,
        text: str,
        output_path: Path,
        voice: str,
        rate: str,
        timeout_sec: float,
    ) -> None:
        import edge_tts

        clean_text = re.sub(r"(?:\.{3,}|…+)", " ... ", text)

        async def _run() -> None:
            comm = edge_tts.Communicate(clean_text, voice=voice, rate=rate)
            await asyncio.wait_for(comm.save(str(output_path)), timeout=timeout_sec)

        asyncio.run(_run())
        if not output_path.exists() or output_path.stat().st_size == 0:
            raise RuntimeError(f'Edge TTS returned empty audio for text: "{text}"')

    def _synthesize_gemini(
        self, text: str, output_path: Path, api_key: str, gemini_voice: str = "Kore"
    ) -> None:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model="gemini-3.8-flash-lite-tts",
            contents=f"Read clearly, warmly, and at a natural American English pace: {text}",
            config=types.GenerateContentConfig(
                response_modalities=["AUDIO"],
                speech_config=types.SpeechConfig(
                    voice_config=types.VoiceConfig(
                        prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=gemini_voice)
                    )
                ),
            ),
        )
        audio_data: bytes | None = None
        mime = ""
        for cand in response.candidates or []:
            for part in (cand.content.parts if cand.content else []) or []:
                inline = getattr(part, "inline_data", None)
                if inline and inline.data and (inline.mime_type or "").startswith("audio/"):
                    audio_data = inline.data
                    mime = (inline.mime_type or "").lower()
                    break
            if audio_data:
                break

        if not audio_data:
            raise RuntimeError("Gemini TTS response did not include audio data.")

        is_wav = "wav" in mime
        tmp_file = output_path.with_suffix(".wav" if is_wav else ".pcm")
        tmp_file.write_bytes(audio_data)
        try:
            args = (
                ["ffmpeg", "-y", "-i", str(tmp_file), "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000", "-ac", "2", str(output_path)]
                if is_wav
                else ["ffmpeg", "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(tmp_file), "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000", "-ac", "2", str(output_path)]
            )
            subprocess.run(args, check=True, capture_output=True)
        finally:
            tmp_file.unlink(missing_ok=True)

    def _synthesize_macos(self, text: str, output_path: Path, mac_voice: str, wpm: int) -> None:
        tmp_aiff = output_path.with_suffix(".aiff")
        clean_text = re.sub(r"(?:\.{3,}|…+)", " [[slnc 550]] ", text)
        subprocess.run(
            ["say", "-v", mac_voice, "-r", str(wpm), "-o", str(tmp_aiff), clean_text],
            check=True,
            capture_output=True,
        )
        try:
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(tmp_aiff),
                    "-af",
                    "silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB",
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    "192k",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    str(output_path),
                ],
                check=True,
                capture_output=True,
            )
        finally:
            tmp_aiff.unlink(missing_ok=True)

    def _synthesize_cascade(self, text: str, output_path: Path, options: TtsGeneratorOptions) -> tuple[str, str]:
        edge_rate = (
            options.base_rate
            if options.base_rate and options.base_rate != "+0%"
            else speed_to_edge_rate(options.speed)
        )
        mac_wpm = options.mac_wpm or speed_to_mac_wpm(options.speed)

        # 1. Primary: Kokoro-82M local ONNX
        if options.provider in ("kokoro", "auto") and not self._kokoro_unavailable:
            try:
                self._synthesize_kokoro(
                    text,
                    output_path,
                    options.kokoro_voice,
                    options.kokoro_dtype,
                    options.speed,
                )
                return f"kokoro:{options.kokoro_voice}", f"{options.speed:.2f}x"
            except Exception as err:
                if options.provider == "kokoro":
                    raise
                self._kokoro_unavailable = True
                print(f"[tts] Kokoro-82M local TTS unavailable ({err}); falling back to next provider.")

        # 2. Online fallback: Edge TTS
        if options.provider in ("edge", "auto"):
            try:
                self._synthesize_edge(text, output_path, options.voice, edge_rate, options.edge_timeout_sec)
                return options.voice, edge_rate
            except Exception as err:
                if options.provider == "edge":
                    raise
                print(f"[tts] Edge TTS unavailable ({err}); switching to fallback voice.")

        # 3. Optional cloud fallback: Gemini TTS
        if options.provider in ("gemini", "auto") and options.gemini_api_key and not self._gemini_quota_exhausted:
            try:
                self._synthesize_gemini(text, output_path, options.gemini_api_key, options.gemini_voice)
                return f"gemini-3.8-flash-lite-tts:{options.gemini_voice}", "natural-pace"
            except Exception as err:
                if options.provider == "gemini":
                    raise
                msg = str(err)
                if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
                    self._gemini_quota_exhausted = True
                print(f"[tts] Gemini TTS unavailable ({msg}); falling back to macOS US voice.")

        # 4. Offline last-resort: macOS say
        self._synthesize_macos(text, output_path, options.mac_voice, mac_wpm)
        return f"macos:{options.mac_voice}", f"{mac_wpm}wpm"

    def _generate_mock_tone(self, output_path: Path, duration_sec: float, freq_hz: int) -> None:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        fade_out_st = max(0.1, duration_sec - 0.15)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                f"sine=frequency={freq_hz}:duration={duration_sec:.2f}",
                "-af",
                f"volume=0.18,afade=t=in:st=0:d=0.1,afade=t=out:st={fade_out_st:.2f}:d=0.15",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "128k",
                str(output_path),
            ],
            check=True,
            capture_output=True,
        )

    def _speed_up_to_fit(self, input_path: Path, target_sec: float, actual_sec: float) -> float:
        ratio = min(1.25, max(1.02, actual_sec / target_sec))
        temp_path = input_path.with_suffix(".fast.mp3")
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(input_path),
                "-filter:a",
                f"atempo={ratio:.3f}",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(temp_path),
            ],
            check=True,
            capture_output=True,
        )
        temp_path.replace(input_path)
        return probe_media(input_path).duration_sec

    def generate_scene_tts(
        self,
        scene: ScenePlan,
        tts_dir: Path,
        options: TtsGeneratorOptions,
    ) -> TtsArtifact:
        tts_dir.mkdir(parents=True, exist_ok=True)
        file_path = tts_dir / f"tts-{scene.scene_index}.mp3"

        if options.use_mock:
            mock_dur = min(scene.tts_max_duration_sec - 0.8, 2.8)
            freq = 330 + scene.scene_index * 55
            self._generate_mock_tone(file_path, mock_dur, freq)
            info = probe_media(file_path)
            return TtsArtifact(
                sceneIndex=scene.scene_index,
                status="completed",
                filePath=str(file_path),
                durationSec=info.duration_sec,
                voice="mock-sine",
                rateUsed="+0%",
                updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            )

        voice_used, rate_used = self._synthesize_cascade(scene.tts_text, file_path, options)
        info = probe_media(file_path)
        duration_sec = info.duration_sec

        if duration_sec > scene.tts_max_duration_sec:
            duration_sec = self._speed_up_to_fit(file_path, scene.tts_max_duration_sec, duration_sec)
            rate_used = f"{rate_used} (fitted)"

        return TtsArtifact(
            sceneIndex=scene.scene_index,
            status="completed",
            filePath=str(file_path),
            durationSec=duration_sec,
            voice=voice_used,
            rateUsed=rate_used,
            updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        )

    def generate_storyboard_tts(
        self,
        storyboard: Storyboard,
        job_dir: Path,
        options: TtsGeneratorOptions,
        existing: list[TtsArtifact] | None = None,
    ) -> tuple[list[TtsArtifact], float]:
        tts_dir = job_dir / "tts"
        results: list[TtsArtifact] = []
        effective_opts = TtsGeneratorOptions(**options.__dict__)
        total_model_load_sec = 0.0

        for idx, scene in enumerate(storyboard.scenes):
            prev = existing[idx] if existing and idx < len(existing) else None
            if prev and prev.status == "completed" and prev.file_path and Path(prev.file_path).exists():
                results.append(prev)
                continue

            artifact = self.generate_scene_tts(scene, tts_dir, effective_opts)
            total_model_load_sec += self.last_model_load_sec
            self.last_model_load_sec = 0.0

            if effective_opts.provider == "auto" and artifact.voice:
                if artifact.voice.startswith("kokoro:"):
                    effective_opts.provider = "kokoro"
                elif artifact.voice.startswith("macos:"):
                    effective_opts.provider = "macos"
                elif artifact.voice.startswith("gemini-"):
                    effective_opts.provider = "gemini"

            results.append(artifact)

        return results, total_model_load_sec

    def _synthesize_conversation_item(
        self,
        *,
        key: str,
        turn_index: int | None,
        speaker_id: str,
        text: str,
        output_path: Path,
        options: TtsGeneratorOptions,
        max_duration_sec: float,
        mock_freq_hz: int,
    ) -> ConversationTtsArtifact:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        if options.use_mock:
            word_count = max(3, len(text.split()))
            mock_dur = round(min(max_duration_sec - 0.3, max(1.8, word_count / 3.2)), 2)
            self._generate_mock_tone(output_path, mock_dur, mock_freq_hz)
            info = probe_media(output_path)
            return ConversationTtsArtifact(
                key=key,
                turnIndex=turn_index,
                speakerId=speaker_id,  # type: ignore[arg-type]
                status="completed",
                filePath=str(output_path),
                durationSec=info.duration_sec,
                voice=f"mock-sine-{speaker_id.lower()}",
                rateUsed="+0%",
                updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            )

        voice_used, rate_used = self._synthesize_cascade(text, output_path, options)
        info = probe_media(output_path)
        duration_sec = info.duration_sec
        if duration_sec > max_duration_sec:
            duration_sec = self._speed_up_to_fit(output_path, max_duration_sec, duration_sec)
            rate_used = f"{rate_used} (fitted)"

        return ConversationTtsArtifact(
            key=key,
            turnIndex=turn_index,
            speakerId=speaker_id,  # type: ignore[arg-type]
            status="completed",
            filePath=str(output_path),
            durationSec=duration_sec,
            voice=voice_used,
            rateUsed=rate_used,
            updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        )

    def generate_conversation_tts(
        self,
        storyboard: ConversationStoryboard,
        job_dir: Path,
        options_a: TtsGeneratorOptions,
        options_b: TtsGeneratorOptions,
        existing: list[ConversationTtsArtifact] | None = None,
    ) -> tuple[list[ConversationTtsArtifact], float]:
        """Synthesizes dual-voice MP3s for every dialogue turn plus Speaker A's Quick Recap outro."""
        tts_dir = job_dir / "tts"
        existing_by_key = {a.key: a for a in (existing or [])}
        results: list[ConversationTtsArtifact] = []
        opts_by_speaker = {
            "A": TtsGeneratorOptions(**options_a.__dict__),
            "B": TtsGeneratorOptions(**options_b.__dict__),
        }
        total_model_load_sec = 0.0

        def _lock_provider(voice: str | None) -> None:
            if not voice:
                return
            for sp_opts in opts_by_speaker.values():
                if sp_opts.provider != "auto":
                    continue
                if voice.startswith("kokoro:"):
                    sp_opts.provider = "kokoro"
                elif voice.startswith("macos:"):
                    sp_opts.provider = "macos"
                elif voice.startswith("gemini-"):
                    sp_opts.provider = "gemini"

        for turn in storyboard.turns:
            key = f"turn-{turn.turn_index}"
            prev = existing_by_key.get(key)
            if prev and prev.status == "completed" and prev.file_path and Path(prev.file_path).exists():
                results.append(prev)
                continue

            sp_opts = opts_by_speaker[turn.speaker_id]
            mock_freq = 330 if turn.speaker_id == "A" else 240
            art = self._synthesize_conversation_item(
                key=key,
                turn_index=turn.turn_index,
                speaker_id=turn.speaker_id,
                text=turn.text_en,
                output_path=tts_dir / f"{key}.mp3",
                options=sp_opts,
                max_duration_sec=6.2,
                mock_freq_hz=mock_freq,
            )
            total_model_load_sec += self.last_model_load_sec
            self.last_model_load_sec = 0.0
            _lock_provider(art.voice)
            results.append(art)

        # Recap outro read by Speaker A
        recap_key = "recap"
        prev_recap = existing_by_key.get(recap_key)
        if prev_recap and prev_recap.status == "completed" and prev_recap.file_path and Path(prev_recap.file_path).exists():
            results.append(prev_recap)
        else:
            recap_opts = TtsGeneratorOptions(**opts_by_speaker["A"].__dict__)
            recap_opts.speed = max(recap_opts.speed, 0.95)
            recap_art = self._synthesize_conversation_item(
                key=recap_key,
                turn_index=None,
                speaker_id="A",
                text=storyboard.recap_tts_text,
                output_path=tts_dir / "recap.mp3",
                options=recap_opts,
                max_duration_sec=5.0,
                mock_freq_hz=440,
            )
            total_model_load_sec += self.last_model_load_sec
            self.last_model_load_sec = 0.0
            results.append(recap_art)

        return results, total_model_load_sec

    def _synthesize_produced_item(
        self,
        *,
        key: str,
        beat_index: int | None,
        speaker_id: str,
        text: str,
        output_path: Path,
        options: TtsGeneratorOptions,
        max_duration_sec: float,
        mock_freq_hz: int,
    ) -> ProducedTtsArtifact:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        if options.use_mock:
            word_count = max(3, len(text.split()))
            mock_dur = round(min(max_duration_sec - 0.3, max(1.6, word_count / 3.1)), 2)
            self._generate_mock_tone(output_path, mock_dur, mock_freq_hz)
            info = probe_media(output_path)
            return ProducedTtsArtifact(
                key=key,
                beatIndex=beat_index,
                speakerId=speaker_id,  # type: ignore[arg-type]
                status="completed",
                filePath=str(output_path),
                durationSec=info.duration_sec,
                voice=f"mock-sine-{speaker_id.lower()}",
                rateUsed="+0%",
                updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            )

        voice_used, rate_used = self._synthesize_cascade(text, output_path, options)
        info = probe_media(output_path)
        duration_sec = info.duration_sec
        if duration_sec > max_duration_sec:
            duration_sec = self._speed_up_to_fit(output_path, max_duration_sec, duration_sec)
            rate_used = f"{rate_used} (fitted)"

        return ProducedTtsArtifact(
            key=key,
            beatIndex=beat_index,
            speakerId=speaker_id,  # type: ignore[arg-type]
            status="completed",
            filePath=str(output_path),
            durationSec=duration_sec,
            voice=voice_used,
            rateUsed=rate_used,
            updatedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        )

    def generate_produced_tts(
        self,
        storyboard: ProducedStoryboard,
        job_dir: Path,
        speaker_options_map: dict[str, TtsGeneratorOptions],
        existing: list[ProducedTtsArtifact] | None = None,
    ) -> tuple[list[ProducedTtsArtifact], float]:
        """Synthesizes single-voice (monologue) or dual-voice (dialogue) beat MP3s + optional outro TTS."""
        tts_dir = job_dir / "tts"
        existing_by_key = {a.key: a for a in (existing or [])}
        results: list[ProducedTtsArtifact] = []
        opts_by_speaker = {
            sid: TtsGeneratorOptions(**opt.__dict__) for sid, opt in speaker_options_map.items()
        }
        primary_sid = storyboard.speakers[0].id
        total_model_load_sec = 0.0

        def _lock_provider(voice: str | None) -> None:
            if not voice:
                return
            for sp_opts in opts_by_speaker.values():
                if sp_opts.provider != "auto":
                    continue
                if voice.startswith("kokoro:"):
                    sp_opts.provider = "kokoro"
                elif voice.startswith("macos:"):
                    sp_opts.provider = "macos"
                elif voice.startswith("gemini-"):
                    sp_opts.provider = "gemini"

        for beat in storyboard.beats:
            key = f"beat-{beat.beat_index}"
            prev = existing_by_key.get(key)
            if prev and prev.status == "completed" and prev.file_path and Path(prev.file_path).exists():
                results.append(prev)
                continue

            sid = beat.speaker_id if beat.speaker_id in opts_by_speaker else primary_sid
            sp_opts = opts_by_speaker[sid]
            mock_freq = 280 if sid == "N" else (330 if sid == "A" else 240)
            art = self._synthesize_produced_item(
                key=key,
                beat_index=beat.beat_index,
                speaker_id=sid,
                text=beat.text_en,
                output_path=tts_dir / f"{key}.mp3",
                options=sp_opts,
                max_duration_sec=7.5,
                mock_freq_hz=mock_freq,
            )
            total_model_load_sec += self.last_model_load_sec
            self.last_model_load_sec = 0.0
            _lock_provider(art.voice)
            results.append(art)

        if storyboard.outro_tts_text and storyboard.outro_tts_text.strip():
            outro_key = "outro"
            prev_outro = existing_by_key.get(outro_key)
            if prev_outro and prev_outro.status == "completed" and prev_outro.file_path and Path(prev_outro.file_path).exists():
                results.append(prev_outro)
            else:
                outro_opts = TtsGeneratorOptions(**opts_by_speaker[primary_sid].__dict__)
                outro_art = self._synthesize_produced_item(
                    key=outro_key,
                    beat_index=None,
                    speaker_id=primary_sid,
                    text=storyboard.outro_tts_text.strip(),
                    output_path=tts_dir / "outro.mp3",
                    options=outro_opts,
                    max_duration_sec=6.0,
                    mock_freq_hz=440,
                )
                total_model_load_sec += self.last_model_load_sec
                self.last_model_load_sec = 0.0
                results.append(outro_art)

        return results, total_model_load_sec
