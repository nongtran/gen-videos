import { describe, expect, it } from 'vitest';
import { buildTemplateStoryboard } from '../src/planner/templatePlanner.js';
import {
  extractScene3SpokenDefinition,
  highlightWordInSentence,
  renderScene3TipHtml,
} from '../src/renderer/overlayTemplates.js';
import type { EnrichedVocabItem } from '../src/types/vocab.js';

const SAMPLE_VOCAB: EnrichedVocabItem = {
  id: 'v-work-life-bala-3-boundary',
  word: 'boundary',
  ipa: '/ˈbaʊndri/',
  partOfSpeech: 'noun',
  meaningVi: 'Giới hạn, ranh giới',
  definitionEn: 'A clear limit that indicates where professional work ends and personal life begins.',
  example: 'Setting clear boundaries is essential for personal peace.',
  exampleVi: 'Thiết lập ranh giới rõ ràng là điều cần thiết cho sự bình yên cá nhân.',
  usageTip: "Thường dùng trong cụm 'set boundaries'.",
  level: 'B2',
  topic: 'Work-Life Balance',
  source: 'Work-Life Balance',
  journeyId: 'journey-work-life-balance',
  journeyTitle: 'Mastering Work-Life Balance Harmony',
  storySetting: 'Bạn đang thảo luận với quản lý về cách tối ưu hóa hiệu suất làm việc.',
  theme: 'amber',
  emoji: '⚖️',
  sourceJsonFile: 'work-life-balance.json',
};

describe('storyboardPlanner & overlayTemplates', () => {
  it('produces exact 20-second 3-scene timing math and clean no-text Flow prompts', () => {
    const sb = buildTemplateStoryboard(SAMPLE_VOCAB, 'English Shorts');

    expect(sb.totalDurationSec).toBe(20);
    expect(sb.aspectRatio).toBe('9:16');
    expect(sb.promptSource).toBe('template');
    expect(sb.scenes).toHaveLength(3);

    // 6.8 + 7.8 + 6.0 - 2 * 0.3 = 20.0s exact
    const sum =
      sb.scenes[0].clipTrimDurationSec +
      sb.scenes[1].clipTrimDurationSec +
      sb.scenes[2].clipTrimDurationSec -
      sb.crossfadeSec * 2;
    expect(sum).toBeCloseTo(20.0, 5);

    for (const scene of sb.scenes) {
      expect(scene.flowPrompt.toLowerCase()).toContain('no on-screen text');
      expect(scene.flowPrompt.toLowerCase()).toContain('zero spoken dialogue');
      expect(scene.flowPrompt).toContain('9:16');
    }

    expect(sb.youtube.title.length).toBeLessThanOrEqual(100);
    expect(sb.youtube.title).toContain('#shorts');
    expect(sb.youtube.playlistName).toBe('English Shorts B2');
    expect(sb.youtube.madeForKids).toBe(false);
    expect(sb.youtube.alteredContent).toBe(true);
  });

  it('highlights inflected forms of the target vocab word inside example sentences', () => {
    const html = highlightWordInSentence(
      'Setting clear boundaries is essential for personal peace.',
      'boundary',
    );
    expect(html).toContain('<span class="hl">boundaries</span>');
  });

  it('renders Scene 3 with bilingual English definition matching audio, Vietnamese meaning, and usage tip', () => {
    const sb = buildTemplateStoryboard(SAMPLE_VOCAB, 'English Shorts');
    const spokenDef = extractScene3SpokenDefinition(sb);
    const html = renderScene3TipHtml(sb);

    expect(spokenDef).toBe(
      'A clear limit that indicates where professional work ends and personal life begins.',
    );
    expect(html).toContain(spokenDef);
    expect(html).toContain(SAMPLE_VOCAB.meaningVi);
    expect(html).toContain(SAMPLE_VOCAB.word);
    expect(html).toContain(SAMPLE_VOCAB.ipa);
    expect(html).toContain('set boundaries');
  });
});
