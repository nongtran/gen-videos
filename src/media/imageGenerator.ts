import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import type { AppConfig, LocalImageModel } from '../config.js';

const execFileAsync = promisify(execFile);

export interface GeneratedImageResult {
  imagePath: string;
  width: number;
  height: number;
  seed?: number;
  model: string;
}

export interface GenerateImageParams {
  prompt: string;
  outputPath: string;
  seed: number;
  referenceImagePath?: string;
}

export interface SceneImageGenerator {
  readonly providerName: 'local-image' | 'gemini-image';
  generateImage(params: GenerateImageParams): Promise<GeneratedImageResult>;
}

export interface LocalImageEnvironmentStatus {
  ok: boolean;
  model: LocalImageModel;
  mfluxBinaryPath?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  error?: string;
}

function getMfluxBinaryName(model: LocalImageModel): string {
  return model === 'schnell' ? 'mflux-generate' : 'mflux-generate-z-image-turbo';
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findBinaryOnPath(binaryName: string): Promise<string | undefined> {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', binaryName),
    path.join('/opt/homebrew/bin', binaryName),
    path.join('/usr/local/bin', binaryName),
  ];

  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) {
      return candidate;
    }
  }

  try {
    const { stdout } = await execFileAsync('which', [binaryName]);
    const resolved = stdout.trim();
    if (resolved && (await isExecutableFile(resolved))) {
      return resolved;
    }
  } catch {
    // Not found in PATH
  }

  return undefined;
}

export async function resolveMfluxBinary(model: LocalImageModel): Promise<string> {
  const explicit = (process.env.LOCAL_IMAGE_BIN ?? '').trim();
  if (explicit && (await isExecutableFile(explicit))) {
    return explicit;
  }

  const binName = getMfluxBinaryName(model);
  const found = await findBinaryOnPath(binName);
  if (found) {
    return found;
  }

  throw new Error(
    `Could not find "${binName}" in PATH or ~/.local/bin. Install local Apple Silicon image generation once with:\n` +
      `  brew install uv\n` +
      `  uv tool install --python 3.12 mflux`,
  );
}

export async function checkLocalImageEnvironment(
  config: AppConfig,
): Promise<LocalImageEnvironmentStatus> {
  const [ffmpegPath, ffprobePath] = await Promise.all([
    findBinaryOnPath('ffmpeg'),
    findBinaryOnPath('ffprobe'),
  ]);

  try {
    const mfluxBinaryPath = await resolveMfluxBinary(config.localImageModel);
    if (!ffmpegPath || !ffprobePath) {
      return {
        ok: false,
        model: config.localImageModel,
        mfluxBinaryPath,
        ffmpegPath,
        ffprobePath,
        error: 'ffmpeg or ffprobe is missing from PATH.',
      };
    }

    return {
      ok: true,
      model: config.localImageModel,
      mfluxBinaryPath,
      ffmpegPath,
      ffprobePath,
    };
  } catch (err) {
    return {
      ok: false,
      model: config.localImageModel,
      ffmpegPath,
      ffprobePath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildMfluxArgs(
  config: Pick<
    AppConfig,
    'localImageModel' | 'localImageWidth' | 'localImageHeight' | 'localImageSteps' | 'localImageQuantize'
  >,
  params: Pick<GenerateImageParams, 'prompt' | 'outputPath' | 'seed'>,
): string[] {
  const args: string[] = [];

  if (config.localImageModel === 'schnell') {
    args.push('--model', 'schnell');
  }

  args.push(
    '--prompt',
    params.prompt,
    '--width',
    String(config.localImageWidth),
    '--height',
    String(config.localImageHeight),
    '--steps',
    String(config.localImageSteps),
    '--quantize',
    String(config.localImageQuantize),
    '--seed',
    String(params.seed),
    '--output',
    params.outputPath,
  );

  return args;
}

/**
 * Zero-cost local Apple Silicon AI image generator powered by mflux (MLX).
 */
export class MfluxLocalImageGenerator implements SceneImageGenerator {
  readonly providerName = 'local-image' as const;
  private readonly config: AppConfig;

  constructor(config: AppConfig) {
    this.config = config;
  }

  async generateImage(params: GenerateImageParams): Promise<GeneratedImageResult> {
    const binPath = await resolveMfluxBinary(this.config.localImageModel);
    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

    const args = buildMfluxArgs(this.config, params);
    await execFileAsync(binPath, args, {
      maxBuffer: 20 * 1024 * 1024,
      env: {
        ...process.env,
        PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH ?? ''}`,
      },
    });

    const stat = await fs.stat(params.outputPath).catch(() => null);
    if (!stat || stat.size < 4096) {
      throw new Error(
        `mflux finished but output image is missing or too small: ${params.outputPath}`,
      );
    }

    return {
      imagePath: params.outputPath,
      width: this.config.localImageWidth,
      height: this.config.localImageHeight,
      seed: params.seed,
      model: `mflux:${this.config.localImageModel}:q${this.config.localImageQuantize}`,
    };
  }
}

/**
 * Optional cloud image generator via Gemini Image API (uses GEMINI_API_KEY).
 * Supports passing Scene 1 as a visual reference image to keep character consistency across scenes.
 */
export class GeminiApiImageGenerator implements SceneImageGenerator {
  readonly providerName = 'gemini-image' as const;
  private readonly config: AppConfig;

  constructor(config: AppConfig) {
    this.config = config;
  }

  async generateImage(params: GenerateImageParams): Promise<GeneratedImageResult> {
    if (!this.config.geminiApiKey) {
      throw new Error(
        'GEMINI_API_KEY is required when using --provider gemini-image. Set it in .env or use --provider local-image.',
      );
    }

    await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

    const ai = new GoogleGenAI({ apiKey: this.config.geminiApiKey });
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    if (params.referenceImagePath) {
      try {
        const refBytes = await fs.readFile(params.referenceImagePath);
        parts.push({
          inlineData: {
            mimeType: 'image/png',
            data: refBytes.toString('base64'),
          },
        });
        parts.push({
          text:
            'Keep the exact same person, clothing, lighting palette, and cinematic photographic style as the reference image above. ' +
            params.prompt,
        });
      } catch {
        parts.push({ text: params.prompt });
      }
    } else {
      parts.push({ text: params.prompt });
    }

    const response = await ai.models.generateContent({
      model: this.config.geminiImageModel,
      contents: [{ role: 'user', parts }],
      config: {
        responseModalities: ['IMAGE'],
      },
    });

    const imagePart = response.candidates?.[0]?.content?.parts?.find(
      (p) => p.inlineData?.data && p.inlineData?.mimeType?.startsWith('image/'),
    );
    if (!imagePart?.inlineData?.data) {
      throw new Error(
        `Gemini image model "${this.config.geminiImageModel}" returned no image data.`,
      );
    }

    const bytes = Buffer.from(imagePart.inlineData.data, 'base64');
    await fs.writeFile(params.outputPath, bytes);

    return {
      imagePath: params.outputPath,
      width: 1080,
      height: 1920,
      seed: params.seed,
      model: this.config.geminiImageModel,
    };
  }
}
