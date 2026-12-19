import { describe, expect, it } from 'vitest';
import { filterVocab, loadAllVocab } from '../src/loader/vocabLoader.js';

const REAL_RESOURCES_DIR = '/Users/nongtran/Documents/Working/learn-english/src/data/generated';

describe('vocabLoader', () => {
  it('loads and validates all 100 generated lesson bundles (478 vocab items)', async () => {
    const result = await loadAllVocab(REAL_RESOURCES_DIR);
    expect(result.filesScanned).toBe(100);
    expect(result.items.length).toBe(478);
    expect(result.warnings).toEqual([]);

    const boundary = result.items.find((item) => item.word === 'boundary');
    expect(boundary).toBeDefined();
    expect(boundary?.ipa).toBe('/ˈbaʊndri/');
    expect(boundary?.level).toBe('B2');
    expect(boundary?.theme).toBe('amber');
    expect(boundary?.sourceJsonFile).toBe('work-life-balance.json');
  });

  it('filters by level, topic, word, and limit cleanly', async () => {
    const result = await loadAllVocab(REAL_RESOURCES_DIR);

    const b2Items = filterVocab(result.items, { level: 'B2', limit: 5 });
    expect(b2Items.length).toBe(5);
    expect(b2Items.every((i) => i.level === 'B2')).toBe(true);

    const exact = filterVocab(result.items, { word: 'procrastinate' });
    expect(exact.length).toBe(1);
    expect(exact[0]?.level).toBe('C1');
  });
});
