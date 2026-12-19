import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type { Storyboard } from '../types/pipeline.js';
import { buildTemplateStoryboard } from './templatePlanner.js';
import { enhanceStoryboardWithGemini } from './geminiEnhancer.js';

export interface PlanOptions {
  useGemini?: boolean;
}

export function formatPromptsTxt(storyboard: Storyboard): string {
  const lines = [
    `=== VOCAB SPOTLIGHT STORYBOARD (9:16, 20s) ===`,
    `Word: ${storyboard.word} ${storyboard.ipa} (${storyboard.partOfSpeech}) [${storyboard.level}]`,
    `Meaning (VI): ${storyboard.meaningVi}`,
    `Example: ${storyboard.example}`,
    `Prompt Source: ${storyboard.promptSource}`,
    `Character Anchor: ${storyboard.characterAnchor}`,
    '',
  ];

  for (const scene of storyboard.scenes) {
    lines.push(
      `--- SCENE ${scene.sceneIndex} (${scene.role.toUpperCase()} | ${scene.timelineStartSec}s - ${scene.timelineEndSec}s) ---`,
      `[Google Flow Prompt]`,
      scene.flowPrompt,
      '',
      `[US Neural TTS @ ${scene.ttsStartSec}s]`,
      scene.ttsText,
      '',
    );
  }

  lines.push(
    `--- YOUTUBE SHORTS METADATA ---`,
    `Title: ${storyboard.youtube.title}`,
    `Playlist: ${storyboard.youtube.playlistName}`,
    `Made for Kids: ${storyboard.youtube.madeForKids}`,
    `Altered Content: ${storyboard.youtube.alteredContent}`,
    '',
    storyboard.youtube.description,
    '',
  );

  return lines.join('\n');
}

export async function createStoryboard(
  vocab: EnrichedVocabItem,
  config: AppConfig,
  options: PlanOptions = {},
): Promise<Storyboard> {
  const base = buildTemplateStoryboard(vocab, config.youtubePlaylistPrefix);
  const shouldUseGemini = (options.useGemini ?? true) && Boolean(config.geminiApiKey);

  if (!shouldUseGemini) {
    return base;
  }

  return enhanceStoryboardWithGemini(base, vocab, {
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
  });
}

export async function saveStoryboardArtifacts(
  storyboard: Storyboard,
  jobDir: string,
): Promise<{ storyboardPath: string; promptsPath: string; metadataPath: string }> {
  await fs.mkdir(jobDir, { recursive: true });
  const storyboardPath = path.join(jobDir, 'storyboard.json');
  const promptsPath = path.join(jobDir, 'prompts.txt');
  const metadataPath = path.join(jobDir, 'metadata.json');

  await Promise.all([
    fs.writeFile(storyboardPath, JSON.stringify(storyboard, null, 2), 'utf-8'),
    fs.writeFile(promptsPath, formatPromptsTxt(storyboard), 'utf-8'),
    fs.writeFile(metadataPath, JSON.stringify(storyboard.youtube, null, 2), 'utf-8'),
  ]);

  return { storyboardPath, promptsPath, metadataPath };
}
