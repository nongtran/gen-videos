import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PROJECT_ROOT, type AppConfig } from '../config.js';
import type { ClipProviderType } from '../types/pipeline.js';

export type VideoEngineType = 'python' | 'node';

export function parseVideoEngine(raw?: string): VideoEngineType {
  const v = (raw ?? process.env.VIDEO_ENGINE ?? 'python').trim().toLowerCase();
  if (v === 'node' || v === 'nodejs' || v === 'ts') return 'node';
  if (v === 'python' || v === 'py') return 'python';
  throw new Error(`Invalid video engine "${raw}". Allowed: python, node.`);
}

export function getPythonCliPath(): string {
  return path.join(PROJECT_ROOT, 'py_pipeline', '.venv', 'bin', 'english-video-py');
}

export async function isPythonPipelineAvailable(): Promise<boolean> {
  try {
    await fs.access(getPythonCliPath(), fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function shouldUsePythonEngine(
  engine: VideoEngineType,
  provider: ClipProviderType,
): boolean {
  // Google Flow uses browser UI automation implemented in Node.js
  if (provider === 'google-flow') return false;
  return engine === 'python';
}

function runPythonSubprocess(args: string[]): Promise<number> {
  const binPath = getPythonCliPath();
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

export interface PythonGenerateArgs {
  vocabIds: string[];
  config: AppConfig;
  provider: ClipProviderType;
  visualStyle?: string;
  bgMode?: string;
  noSfx?: boolean;
  mockFlow?: boolean;
  mockTts?: boolean;
  useGeminiPrompts?: boolean;
  force?: boolean;
  encoder?: string;
  composeMode?: string;
  maxConsecutiveFailures?: number;
}

export async function runPythonGenerateBatch(opts: PythonGenerateArgs): Promise<number> {
  if (!(await isPythonPipelineAvailable())) {
    throw new Error(
      `Python pipeline binary not found at ${getPythonCliPath()}.\n` +
        `Install once with: uv sync --directory py_pipeline --python 3.12 --extra dev\n` +
        `Or run with --engine node to use the legacy Node.js pipeline.`,
    );
  }

  const args: string[] = [
    'generate',
    '--id',
    opts.vocabIds.join(','),
    '--provider',
    opts.provider,
    '--output-dir',
    opts.config.outputDir,
  ];

  if (opts.visualStyle) args.push('--style', opts.visualStyle);
  if (opts.bgMode) args.push('--bg-mode', opts.bgMode);
  if (opts.noSfx) args.push('--no-sfx');
  if (opts.mockFlow) args.push('--mock-flow');
  if (opts.mockTts) args.push('--mock-tts');
  if (opts.useGeminiPrompts === false) args.push('--no-ai-prompts');
  if (opts.force) args.push('--force');
  if (opts.encoder) args.push('--encoder', opts.encoder);
  if (opts.composeMode) args.push('--compose-mode', opts.composeMode);
  if (opts.maxConsecutiveFailures) {
    args.push('--max-consecutive-failures', String(opts.maxConsecutiveFailures));
  }

  return runPythonSubprocess(args);
}

export interface PythonComposeArgs {
  vocabId: string;
  config: AppConfig;
  mockTts?: boolean;
  forceTts?: boolean;
  encoder?: string;
}

export async function runPythonCompose(opts: PythonComposeArgs): Promise<number> {
  if (!(await isPythonPipelineAvailable())) {
    throw new Error(
      `Python pipeline binary not found at ${getPythonCliPath()}.\n` +
        `Install once with: uv sync --directory py_pipeline --python 3.12 --extra dev\n` +
        `Or run with --engine node to use the legacy Node.js pipeline.`,
    );
  }

  const args: string[] = [
    'compose',
    '--id',
    opts.vocabId,
    '--output-dir',
    opts.config.outputDir,
  ];

  if (opts.mockTts) args.push('--mock-tts');
  if (opts.forceTts) args.push('--force-tts');
  if (opts.encoder) args.push('--encoder', opts.encoder);

  return runPythonSubprocess(args);
}

export async function runPythonConversationCommand(
  subcommand: 'list' | 'plan' | 'generate' | 'compose',
  extraArgs: string[],
  config: AppConfig,
): Promise<number> {
  if (!(await isPythonPipelineAvailable())) {
    throw new Error(
      `Python pipeline binary not found at ${getPythonCliPath()}.\n` +
        `Install once with: uv sync --directory py_pipeline --python 3.12 --extra dev`,
    );
  }

  const args: string[] = [
    'conversation',
    subcommand,
    ...extraArgs,
    '--output-dir',
    config.outputDir,
  ];
  return runPythonSubprocess(args);
}

export async function runPythonProduceCommand(
  subcommand: 'genres' | 'list' | 'plan' | 'generate' | 'compose',
  extraArgs: string[],
  config: AppConfig,
): Promise<number> {
  if (!(await isPythonPipelineAvailable())) {
    throw new Error(
      `Python pipeline binary not found at ${getPythonCliPath()}.\n` +
        `Install once with: uv sync --directory py_pipeline --python 3.12 --extra dev`,
    );
  }

  const args: string[] = [
    'produce',
    subcommand,
    ...extraArgs,
    '--output-dir',
    config.outputDir,
  ];
  return runPythonSubprocess(args);
}
