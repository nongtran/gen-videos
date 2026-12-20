import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import { Communicate } from 'edge-tts-universal';
import type { KokoroDtype, TtsProviderType } from '../config.js';
import { probeMedia } from '../composer/ffprobe.js';
import type { ScenePlan, Storyboard, TtsArtifact } from '../types/pipeline.js';

const execFileAsync = promisify(execFile);

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const SEGMENT_PAUSE_SEC = 0.55;

interface KokoroRawAudioLike {
  save(filePath: string): Promise<void> | void;
}

interface KokoroTtsLike {
  generate(text: string, options?: { voice?: string; speed?: number }): Promise<KokoroRawAudioLike>;
}

const kokoroInstances = new Map<string, Promise<KokoroTtsLike>>();
let kokoroUnavailable = false;
let geminiTtsQuotaExhausted = false;

export interface TtsGeneratorOptions {
  provider?: TtsProviderType;
  kokoroVoice?: string;
  kokoroDtype?: KokoroDtype;
  speed?: number;
  voice: string;
  macVoice?: string;
  macWpm?: number;
  baseRate: string;
  geminiApiKey?: string;
  useMock?: boolean;
  edgeTimeoutMs?: number;
}

/**
 * Splits TTS text on explicit ellipsis pause markers ("..." or "…") so phrases like
 * "empathy. ... empathy." are synthesized as clean individual utterances separated by
 * a natural 0.55s breath pause instead of rushed or slurred punctuation.
 */
export function splitSpeechSegments(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const parts = normalized
    .split(/(?:\.{3,}|…+)/)
    .map((segment) => segment.replace(/^[\s,;:-]+|[\s,;:-]+$/g, '').trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [normalized];
}

/**
 * Converts a Kokoro-style speed multiplier (e.g. 0.88) into an Edge TTS percentage rate ("-12%").
 */
export function speedToEdgeRate(speed: number): string {
  const safe = Number.isFinite(speed) ? speed : 0.88;
  const pct = Math.max(-35, Math.min(35, Math.round((safe - 1) * 100)));
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

/**
 * Converts a speed multiplier (e.g. 0.88) into a macOS `say -r` words-per-minute value (~145 wpm).
 */
export function speedToMacWpm(speed: number): number {
  const safe = Number.isFinite(speed) ? speed : 0.88;
  return Math.max(110, Math.min(210, Math.round(165 * safe)));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getKokoroTts(dtype: KokoroDtype): Promise<KokoroTtsLike> {
  const cached = kokoroInstances.get(dtype);
  if (cached) return cached;

  const loader = (async () => {
    // Use CJS require so kokoro-js resolves voices via __dirname on Node 18 as well as Node 20/22
    const require = createRequire(import.meta.url);
    const mod = require('kokoro-js') as {
      KokoroTTS: {
        from_pretrained(
          modelId: string,
          opts: { dtype: KokoroDtype; device: 'cpu' },
        ): Promise<KokoroTtsLike>;
      };
    };
    return mod.KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
      dtype,
      device: 'cpu',
    });
  })();

  kokoroInstances.set(dtype, loader);
  try {
    return await loader;
  } catch (err) {
    kokoroInstances.delete(dtype);
    throw err;
  }
}

async function encodeWavSegmentsToMp3(
  wavPaths: string[],
  outputPath: string,
  pauseSec = SEGMENT_PAUSE_SEC,
): Promise<void> {
  if (wavPaths.length === 1) {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      wavPaths[0]!,
      '-af',
      'silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,afade=t=in:st=0:d=0.015',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      outputPath,
    ]);
    return;
  }

  const args: string[] = ['-y'];
  for (const wav of wavPaths) {
    args.push('-i', wav);
  }

  const filterLines: string[] = [];
  const concatInputs: string[] = [];

  for (let i = 0; i < wavPaths.length; i++) {
    filterLines.push(
      `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,areverse,afade=t=in:st=0:d=0.015[s${i}]`,
    );
    concatInputs.push(`[s${i}]`);
    if (i < wavPaths.length - 1) {
      filterLines.push(
        `anullsrc=r=48000:cl=stereo,atrim=0:${pauseSec.toFixed(2)},asetpts=PTS-STARTPTS[p${i}]`,
      );
      concatInputs.push(`[p${i}]`);
    }
  }

  filterLines.push(
    `${concatInputs.join('')}concat=n=${concatInputs.length}:v=0:a=1[aout]`,
  );

  args.push(
    '-filter_complex',
    filterLines.join(';'),
    '-map',
    '[aout]',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    outputPath,
  );

  await execFileAsync('ffmpeg', args);
}

async function synthesizeKokoroTtsToFile(
  text: string,
  outputPath: string,
  voice: string,
  dtype: KokoroDtype,
  speed: number,
): Promise<void> {
  const tts = await getKokoroTts(dtype);
  const segments = splitSpeechSegments(text);
  const tmpWavs: string[] = [];

  try {
    for (let i = 0; i < segments.length; i++) {
      const segText = segments[i]!;
      const wavPath = `${outputPath}.seg${i}.wav`;
      const audio = await tts.generate(segText, { voice, speed });
      await audio.save(wavPath);
      tmpWavs.push(wavPath);
    }

    await encodeWavSegmentsToMp3(tmpWavs, outputPath);
  } finally {
    await Promise.all(tmpWavs.map((p) => fs.rm(p, { force: true }).catch(() => {})));
  }
}

async function synthesizeEdgeTtsToFile(
  text: string,
  outputPath: string,
  voice: string,
  rate: string,
  timeoutMs: number,
): Promise<void> {
  const run = async (): Promise<void> => {
    const cleanText = text.replace(/(?:\.{3,}|…+)/g, ' ... ');
    const communicate = new Communicate(cleanText, {
      voice,
      rate,
      connectionTimeout: Math.min(timeoutMs, 7000),
    });

    const chunks: Buffer[] = [];
    for await (const chunk of communicate.stream()) {
      if (chunk.type === 'audio' && chunk.data) {
        chunks.push(Buffer.from(chunk.data));
      }
    }

    if (chunks.length === 0) {
      throw new Error(`Edge TTS returned empty audio for text: "${text}"`);
    }

    await fs.writeFile(outputPath, Buffer.concat(chunks));
  };

  await withTimeout(run(), timeoutMs, 'Edge TTS');
}

async function synthesizeGeminiTtsToFile(
  text: string,
  outputPath: string,
  apiKey: string,
): Promise<void> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        parts: [
          {
            text: `Read clearly, warmly, and at a slightly slow, unhurried teaching pace in natural American English: ${text}`,
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: 'Kore',
          },
        },
      },
    },
  });

  const part = response.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data && p.inlineData?.mimeType?.startsWith('audio/'),
  );
  if (!part?.inlineData?.data) {
    throw new Error('Gemini TTS response did not include audio data.');
  }

  const audioBuffer = Buffer.from(part.inlineData.data, 'base64');
  const mime = (part.inlineData.mimeType ?? '').toLowerCase();
  const isWav = mime.includes('wav');
  const tmpFile = `${outputPath}.${isWav ? 'wav' : 'pcm'}`;
  await fs.writeFile(tmpFile, audioBuffer);

  try {
    const ffmpegArgs = isWav
      ? ['-y', '-i', tmpFile, '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '48000', '-ac', '2', outputPath]
      : [
          '-y',
          '-f',
          's16le',
          '-ar',
          '24000',
          '-ac',
          '1',
          '-i',
          tmpFile,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          '-ar',
          '48000',
          '-ac',
          '2',
          outputPath,
        ];
    await execFileAsync('ffmpeg', ffmpegArgs);
  } finally {
    await fs.rm(tmpFile, { force: true }).catch(() => {});
  }
}

async function synthesizeMacOsTtsToFile(
  text: string,
  outputPath: string,
  macVoice: string,
  wordsPerMinute: number,
): Promise<void> {
  const tmpAiff = `${outputPath}.aiff`;
  const cleanText = text.replace(/(?:\.{3,}|…+)/g, ' [[slnc 550]] ');

  await execFileAsync('say', [
    '-v',
    macVoice,
    '-r',
    String(wordsPerMinute),
    '-o',
    tmpAiff,
    cleanText,
  ]);

  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      tmpAiff,
      '-af',
      'silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      outputPath,
    ]);
  } finally {
    await fs.rm(tmpAiff, { force: true }).catch(() => {});
  }
}

async function generateMockToneAudio(outputPath: string, durationSec: number, freqHz: number): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${freqHz}:duration=${durationSec.toFixed(2)}`,
    '-af',
    `volume=0.18,afade=t=in:st=0:d=0.1,afade=t=out:st=${Math.max(0.1, durationSec - 0.15).toFixed(2)}:d=0.15`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    outputPath,
  ]);
}

async function speedUpAudioToFit(
  inputPath: string,
  targetDurationSec: number,
  actualDurationSec: number,
): Promise<number> {
  const ratio = Math.min(1.25, Math.max(1.02, actualDurationSec / targetDurationSec));
  const tempPath = `${inputPath}.fast.mp3`;

  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-filter:a',
    `atempo=${ratio.toFixed(3)}`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    tempPath,
  ]);

  await fs.rename(tempPath, inputPath);
  const info = await probeMedia(inputPath);
  return info.durationSec;
}

async function synthesizeWithProviderCascade(
  text: string,
  outputPath: string,
  options: TtsGeneratorOptions,
): Promise<{ voiceUsed: string; rateUsed: string }> {
  const provider = options.provider ?? 'auto';
  const speed = options.speed ?? 0.88;
  const kokoroVoice = options.kokoroVoice ?? 'af_heart';
  const kokoroDtype = options.kokoroDtype ?? 'q8';
  const edgeTimeoutMs = options.edgeTimeoutMs ?? 8000;
  const edgeRate = options.baseRate && options.baseRate !== '+0%'
    ? options.baseRate
    : speedToEdgeRate(speed);
  const macVoice = options.macVoice ?? 'Samantha';
  const macWpm = options.macWpm ?? speedToMacWpm(speed);

  // 1. Primary (0-cost local studio-quality neural US English): Kokoro-82M via kokoro-js
  if ((provider === 'kokoro' || provider === 'auto') && !kokoroUnavailable) {
    try {
      await synthesizeKokoroTtsToFile(text, outputPath, kokoroVoice, kokoroDtype, speed);
      return { voiceUsed: `kokoro:${kokoroVoice}`, rateUsed: `${speed.toFixed(2)}x` };
    } catch (err) {
      if (provider === 'kokoro') throw err;
      kokoroUnavailable = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[tts] Kokoro-82M local TTS unavailable (${msg}); falling back to next provider.`);
    }
  }

  // 2. Online neural fallback: Microsoft Edge TTS
  if (provider === 'edge' || provider === 'auto') {
    try {
      await synthesizeEdgeTtsToFile(text, outputPath, options.voice, edgeRate, edgeTimeoutMs);
      return { voiceUsed: options.voice, rateUsed: edgeRate };
    } catch (err) {
      if (provider === 'edge') throw err;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[tts] Edge TTS unavailable (${msg}); switching to fallback voice.`);
    }
  }

  // 3. Optional cloud neural fallback: Gemini 3.8 Flash-Lite TTS
  if ((provider === 'gemini' || provider === 'auto') && options.geminiApiKey && !geminiTtsQuotaExhausted) {
    try {
      await synthesizeGeminiTtsToFile(text, outputPath, options.geminiApiKey);
      return { voiceUsed: 'gemini-3.8-flash-lite-tts:Kore', rateUsed: 'teaching-pace' };
    } catch (err) {
      if (provider === 'gemini') throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        geminiTtsQuotaExhausted = true;
        console.warn('[tts] Gemini TTS quota reached (429); falling back to macOS US voice.');
      } else {
        console.warn(`[tts] Gemini TTS unavailable (${msg}); falling back to macOS US voice.`);
      }
    }
  }

  // 4. Last-resort offline fallback: macOS say at slower teaching wpm
  await synthesizeMacOsTtsToFile(text, outputPath, macVoice, macWpm);
  return { voiceUsed: `macos:${macVoice}`, rateUsed: `${macWpm}wpm` };
}

export async function synthesizePreviewTts(
  text: string,
  outputPath: string,
  options: TtsGeneratorOptions,
): Promise<{ filePath: string; durationSec: number; voice: string; rateUsed: string }> {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const synth = await synthesizeWithProviderCascade(text, outputPath, options);
  const info = await probeMedia(outputPath);
  return {
    filePath: outputPath,
    durationSec: info.durationSec,
    voice: synth.voiceUsed,
    rateUsed: synth.rateUsed,
  };
}

export async function generateSceneTts(
  scene: ScenePlan,
  ttsDir: string,
  options: TtsGeneratorOptions,
): Promise<TtsArtifact> {
  await fs.mkdir(ttsDir, { recursive: true });
  const filePath = path.join(ttsDir, `tts-${scene.sceneIndex}.mp3`);

  if (options.useMock) {
    const mockDur = Math.min(scene.ttsMaxDurationSec - 0.8, 2.8);
    const freq = 330 + scene.sceneIndex * 55;
    await generateMockToneAudio(filePath, mockDur, freq);
    const info = await probeMedia(filePath);
    return {
      sceneIndex: scene.sceneIndex,
      status: 'completed',
      filePath,
      durationSec: info.durationSec,
      voice: 'mock-sine',
      rateUsed: '+0%',
      updatedAt: new Date().toISOString(),
    };
  }

  const synth = await synthesizeWithProviderCascade(scene.ttsText, filePath, options);
  let info = await probeMedia(filePath);
  let rateUsed = synth.rateUsed;

  if (info.durationSec > scene.ttsMaxDurationSec) {
    const adjusted = await speedUpAudioToFit(filePath, scene.ttsMaxDurationSec, info.durationSec);
    info = { ...info, durationSec: adjusted };
    rateUsed = `${rateUsed} (fitted)`;
  }

  return {
    sceneIndex: scene.sceneIndex,
    status: 'completed',
    filePath,
    durationSec: info.durationSec,
    voice: synth.voiceUsed,
    rateUsed,
    updatedAt: new Date().toISOString(),
  };
}

export async function generateStoryboardTts(
  storyboard: Storyboard,
  jobDir: string,
  options: TtsGeneratorOptions,
  existing?: [TtsArtifact, TtsArtifact, TtsArtifact],
): Promise<[TtsArtifact, TtsArtifact, TtsArtifact]> {
  const ttsDir = path.join(jobDir, 'tts');
  const results: TtsArtifact[] = [];

  // Remember a working provider across scenes 2 & 3 so fallback doesn't repeat timeouts
  let effectiveOptions: TtsGeneratorOptions = { ...options };

  for (let i = 0; i < 3; i++) {
    const scene = storyboard.scenes[i]!;
    const prev = existing?.[i];
    if (prev?.status === 'completed' && prev.filePath) {
      try {
        await fs.access(prev.filePath);
        results.push(prev);
        continue;
      } catch {
        // Re-generate if file is missing
      }
    }

    const artifact = await generateSceneTts(scene, ttsDir, effectiveOptions);
    if (effectiveOptions.provider === 'auto') {
      if (artifact.voice?.startsWith('kokoro:')) {
        effectiveOptions = { ...effectiveOptions, provider: 'kokoro' };
      } else if (artifact.voice?.startsWith('macos:')) {
        effectiveOptions = { ...effectiveOptions, provider: 'macos' };
      } else if (artifact.voice?.startsWith('gemini-')) {
        effectiveOptions = { ...effectiveOptions, provider: 'gemini' };
      }
    }
    results.push(artifact);
  }

  return results as [TtsArtifact, TtsArtifact, TtsArtifact];
}
