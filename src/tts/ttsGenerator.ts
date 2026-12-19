import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import { Communicate } from 'edge-tts-universal';
import { probeMedia } from '../composer/ffprobe.js';
import type { ScenePlan, Storyboard, TtsArtifact } from '../types/pipeline.js';

const execFileAsync = promisify(execFile);

let geminiTtsQuotaExhausted = false;

export interface TtsGeneratorOptions {
  provider?: 'auto' | 'edge' | 'gemini' | 'macos';
  voice: string;
  macVoice?: string;
  baseRate: string;
  geminiApiKey?: string;
  useMock?: boolean;
  edgeTimeoutMs?: number;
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

async function synthesizeEdgeTtsToFile(
  text: string,
  outputPath: string,
  voice: string,
  rate: string,
  timeoutMs: number,
): Promise<void> {
  const run = async (): Promise<void> => {
    const communicate = new Communicate(text, {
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
    model: 'gemini-2.5-flash-preview-tts',
    contents: [{ parts: [{ text: `Read clearly in standard American English: ${text}` }] }],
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

  const pcmBuffer = Buffer.from(part.inlineData.data, 'base64');
  const tmpPcm = `${outputPath}.pcm`;
  await fs.writeFile(tmpPcm, pcmBuffer);

  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      's16le',
      '-ar',
      '24000',
      '-ac',
      '1',
      '-i',
      tmpPcm,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      outputPath,
    ]);
  } finally {
    await fs.rm(tmpPcm, { force: true }).catch(() => {});
  }
}

async function synthesizeMacOsTtsToFile(
  text: string,
  outputPath: string,
  macVoice: string,
  wordsPerMinute: number,
): Promise<void> {
  const tmpAiff = `${outputPath}.aiff`;
  const cleanText = text.replace(/\.\.\./g, ', ');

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
      '128k',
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
  const ratio = Math.min(1.35, Math.max(1.02, actualDurationSec / targetDurationSec));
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
    '128k',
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
  const edgeTimeoutMs = options.edgeTimeoutMs ?? 8000;
  const macVoice = options.macVoice ?? 'Samantha';
  const rate = options.baseRate || '+0%';

  // When GEMINI_API_KEY is configured in auto mode, prefer Gemini Neural TTS directly
  // (avoids wasting 8s per video waiting on Edge TTS 403), falling back to macOS US voice if rate-limited.
  if ((provider === 'gemini' || provider === 'auto') && options.geminiApiKey && !geminiTtsQuotaExhausted) {
    try {
      await synthesizeGeminiTtsToFile(text, outputPath, options.geminiApiKey);
      return { voiceUsed: 'gemini-2.5-flash-tts:Kore', rateUsed: '+0%' };
    } catch (err) {
      if (provider === 'gemini') throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        geminiTtsQuotaExhausted = true;
        console.warn('[tts] Gemini TTS daily free-tier quota reached (429); using macOS US voice for remaining videos in this run.');
      } else {
        console.warn(`[tts] Gemini TTS unavailable (${msg}); falling back to next voice.`);
      }
    }
  }

  if (provider === 'edge' || (provider === 'auto' && !options.geminiApiKey)) {
    try {
      await synthesizeEdgeTtsToFile(text, outputPath, options.voice, rate, edgeTimeoutMs);
      return { voiceUsed: options.voice, rateUsed: rate };
    } catch (err) {
      if (provider === 'edge') throw err;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[tts] Edge TTS unavailable (${msg}); switching to fallback voice.`);
    }
  }

  await synthesizeMacOsTtsToFile(text, outputPath, macVoice, 175);
  return { voiceUsed: `macos:${macVoice}`, rateUsed: '175wpm' };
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

  // Remember a working fallback provider across scenes 2 & 3 so we don't wait 8s per scene if Edge is 403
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
    if (effectiveOptions.provider === 'auto' && artifact.voice?.startsWith('macos:')) {
      effectiveOptions = { ...effectiveOptions, provider: 'macos' };
    } else if (effectiveOptions.provider === 'auto' && artifact.voice?.startsWith('gemini-')) {
      effectiveOptions = { ...effectiveOptions, provider: 'gemini' };
    }
    results.push(artifact);
  }

  return results as [TtsArtifact, TtsArtifact, TtsArtifact];
}
