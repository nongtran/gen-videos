import fs from 'node:fs/promises';
import path from 'node:path';
import {
  LessonBundleSchema,
  type EnrichedVocabItem,
  type VocabFilter,
} from '../types/vocab.js';

export interface LoadVocabResult {
  items: EnrichedVocabItem[];
  filesScanned: number;
  warnings: string[];
}

export async function loadAllVocab(resourcesDir: string): Promise<LoadVocabResult> {
  const entries = await fs.readdir(resourcesDir, { withFileTypes: true });
  const jsonFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const seenIds = new Set<string>();
  const items: EnrichedVocabItem[] = [];
  const warnings: string[] = [];

  for (const fileName of jsonFiles) {
    const fullPath = path.join(resourcesDir, fileName);
    try {
      const raw = await fs.readFile(fullPath, 'utf-8');
      const parsed = LessonBundleSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        warnings.push(`Skipped ${fileName}: ${parsed.error.issues[0]?.message ?? 'invalid schema'}`);
        continue;
      }

      const bundle = parsed.data;
      const journey = bundle.journey;

      for (const vocab of bundle.vocab) {
        if (seenIds.has(vocab.id)) {
          continue;
        }
        seenIds.add(vocab.id);
        items.push({
          ...vocab,
          journeyId: journey?.id ?? path.basename(fileName, '.json'),
          journeyTitle: journey?.title ?? vocab.topic,
          storySetting: journey?.storySetting ?? '',
          theme: journey?.theme ?? 'indigo',
          emoji: journey?.emoji ?? '✨',
          sourceJsonFile: fileName,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      warnings.push(`Failed reading ${fileName}: ${message}`);
    }
  }

  return {
    items,
    filesScanned: jsonFiles.length,
    warnings,
  };
}

export function filterVocab(items: EnrichedVocabItem[], filter: VocabFilter): EnrichedVocabItem[] {
  let result = items;

  if (filter.id) {
    const targetId = filter.id.trim().toLowerCase();
    result = result.filter((item) => item.id.toLowerCase() === targetId);
  }

  if (filter.word) {
    const targetWord = filter.word.trim().toLowerCase();
    const exact = result.filter((item) => item.word.toLowerCase() === targetWord);
    result = exact.length > 0
      ? exact
      : result.filter((item) => item.word.toLowerCase().includes(targetWord));
  }

  if (filter.level) {
    result = result.filter((item) => item.level === filter.level);
  }

  if (filter.topic) {
    const q = filter.topic.trim().toLowerCase();
    result = result.filter(
      (item) =>
        item.topic.toLowerCase().includes(q) ||
        item.journeyTitle.toLowerCase().includes(q),
    );
  }

  if (filter.file) {
    const q = filter.file.trim().toLowerCase();
    result = result.filter((item) => item.sourceJsonFile.toLowerCase().includes(q));
  }

  if (filter.offset && filter.offset > 0) {
    result = result.slice(filter.offset);
  }

  if (filter.limit && filter.limit > 0) {
    result = result.slice(0, filter.limit);
  }

  return result;
}
