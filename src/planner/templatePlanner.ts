import type { JourneyTheme, EnrichedVocabItem } from '../types/vocab.js';
import type { ScenePlan, Storyboard, ThemePalette, YouTubeMetadata } from '../types/pipeline.js';

export const THEME_PALETTES: Record<JourneyTheme, ThemePalette> = {
  emerald: {
    name: 'emerald',
    accent: '#34D399',
    accentSoft: 'rgba(52, 211, 153, 0.22)',
    badgeBg: 'rgba(16, 185, 129, 0.92)',
    badgeText: '#052E16',
    gradientFrom: '#064E3B',
    gradientTo: '#022C22',
  },
  indigo: {
    name: 'indigo',
    accent: '#818CF8',
    accentSoft: 'rgba(129, 140, 248, 0.24)',
    badgeBg: 'rgba(99, 102, 241, 0.92)',
    badgeText: '#FFFFFF',
    gradientFrom: '#1E1B4B',
    gradientTo: '#0F172A',
  },
  sky: {
    name: 'sky',
    accent: '#38BDF8',
    accentSoft: 'rgba(56, 189, 248, 0.22)',
    badgeBg: 'rgba(14, 165, 233, 0.92)',
    badgeText: '#082F49',
    gradientFrom: '#0C4A6E',
    gradientTo: '#082F49',
  },
  amber: {
    name: 'amber',
    accent: '#FBBF24',
    accentSoft: 'rgba(251, 191, 36, 0.24)',
    badgeBg: 'rgba(245, 158, 11, 0.94)',
    badgeText: '#1C1917',
    gradientFrom: '#451A03',
    gradientTo: '#1C1917',
  },
  rose: {
    name: 'rose',
    accent: '#FB7185',
    accentSoft: 'rgba(251, 113, 133, 0.24)',
    badgeBg: 'rgba(244, 63, 94, 0.92)',
    badgeText: '#FFFFFF',
    gradientFrom: '#4C0519',
    gradientTo: '#1F1016',
  },
  violet: {
    name: 'violet',
    accent: '#C084FC',
    accentSoft: 'rgba(192, 132, 252, 0.24)',
    badgeBg: 'rgba(168, 85, 247, 0.92)',
    badgeText: '#FFFFFF',
    gradientFrom: '#2E1065',
    gradientTo: '#110A24',
  },
};

const NO_TEXT_NO_SPEECH_DIRECTIVE =
  'Vertical 9:16 framing, generous clean breathing room at the top 15% and bottom 30% for captions. Silent visual-only video, no audio, zero spoken dialogue, no lip-syncing, absolutely no on-screen text, no subtitles, no logos, no watermarks. Photorealistic 35mm cinematic look, smooth stabilized camera motion.';

interface VisualArchetype {
  keywords: string[];
  characterAnchor: string;
  environment: string;
  ambientAudio: string;
}

const VISUAL_ARCHETYPES: VisualArchetype[] = [
  {
    keywords: ['work', 'business', 'career', 'office', 'corporate', 'meeting', 'job', 'interview', 'negotiating', 'delegat', 'leader'],
    characterAnchor: 'a relatable young professional in smart-casual attire in a sunlit modern glass office with warm wood accents and indoor plants',
    environment: 'contemporary creative office and cozy café workspace during golden hour',
    ambientAudio: 'soft office ambience, distant coffee shop murmur, gentle keyboard taps',
  },
  {
    keywords: ['time', 'procrastin', 'habit', 'balance', 'stress', 'health', 'confidence', 'mind', 'self'],
    characterAnchor: 'a thoughtful young adult in a clean minimalist home studio with warm afternoon window light, notebook, and ceramic mug',
    environment: 'warm sunlit minimalist desk and peaceful balcony overlooking a leafy street',
    ambientAudio: 'gentle clock tick, soft breeze outside window, calm lo-fi room tone',
  },
  {
    keywords: ['nature', 'eco', 'net-zero', 'climate', 'environment', 'universe', 'colour'],
    characterAnchor: 'an expressive young explorer wearing an earth-tone jacket amidst crisp natural morning sunlight',
    environment: 'lush green park, sunlit architectural greenhouse, and wide golden sky',
    ambientAudio: 'soft morning birdsong, light wind rustling leaves',
  },
  {
    keywords: ['ai', 'it', 'tech', 'data', 'digital', 'social', 'media', 'future', 'modern'],
    characterAnchor: 'a curious young tech designer in a sleek contemporary studio lit by warm desk lamp and soft blue twilight glow',
    environment: 'modern design studio with subtle bokeh city lights through tall windows',
    ambientAudio: 'subtle ambient studio hum, gentle rain on glass',
  },
  {
    keywords: ['art', 'culture', 'global', 'travel', 'study', 'debate', 'presentation', 'communication', 'selling', 'advertising', 'stock', 'wealth', 'crime'],
    characterAnchor: 'an articulate young adult in modern urban casual style walking through a vibrant sunlit city gallery and sunlit café terrace',
    environment: 'cinematic sunlit urban street, modern library, and warm café terrace',
    ambientAudio: 'gentle city street ambience, soft café background murmur',
  },
];

function selectArchetype(vocab: EnrichedVocabItem): VisualArchetype {
  const haystack = `${vocab.topic} ${vocab.journeyTitle} ${vocab.source} ${vocab.example}`.toLowerCase();
  for (const archetype of VISUAL_ARCHETYPES) {
    if (archetype.keywords.some((kw) => haystack.includes(kw))) {
      return archetype;
    }
  }
  return VISUAL_ARCHETYPES[0]!;
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const DANGLING_END_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'for', 'with',
  'in', 'on', 'at', 'by', 'from', 'as', 'into', 'that', 'which', 'who', 'where',
]);

function shortenDefinitionForRecap(definitionEn: string): string {
  const cleaned = definitionEn.trim().replace(/\.$/, '');
  const firstClause = cleaned.split(';')[0]?.trim() ?? cleaned;
  const words = firstClause.split(/\s+/);
  if (words.length <= 14) {
    return firstClause;
  }
  const sliced = words.slice(0, 14);
  while (
    sliced.length > 5 &&
    DANGLING_END_WORDS.has(sliced[sliced.length - 1]!.replace(/,+$/, '').toLowerCase())
  ) {
    sliced.pop();
  }
  return sliced.join(' ').replace(/[,;:\-]+$/, '').trim();
}

function sanitizeHashtag(input: string): string {
  const ascii = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase();
  return ascii ? `#${ascii}` : '';
}

export function buildYouTubeMetadata(
  vocab: EnrichedVocabItem,
  playlistPrefix: string,
): YouTubeMetadata {
  const displayWord = capitalizeWord(vocab.word);
  let title = `What does "${displayWord}" mean? ${vocab.level} English Vocabulary in 20s #shorts`;
  if (title.length > 100) {
    title = `${displayWord} (${vocab.level}) — 20s English Vocabulary #shorts`.slice(0, 100);
  }

  const topicTag = sanitizeHashtag(vocab.topic);
  const wordTag = sanitizeHashtag(vocab.word);
  const hashtags = [
    '#shorts',
    '#hoctienganh',
    '#tuvungtienganh',
    '#learnenglish',
    `#english${vocab.level.toLowerCase()}`,
    '#ielts',
    topicTag,
    wordTag,
  ].filter((t, idx, arr) => Boolean(t) && arr.indexOf(t) === idx);

  const description = [
    `✨ Từ vựng hôm nay (${vocab.level}): ${displayWord} ${vocab.ipa} (${vocab.partOfSpeech})`,
    `🇻🇳 Nghĩa: ${vocab.meaningVi}`,
    `📖 Định nghĩa: ${vocab.definitionEn}`,
    '',
    `💬 Ví dụ thực tế:`,
    `EN: "${vocab.example}"`,
    `VI: "${vocab.exampleVi}"`,
    '',
    `💡 Mẹo dùng nhanh: ${vocab.usageTip}`,
    `📚 Chủ đề: ${vocab.topic}`,
    '',
    `Lưu video lại để ôn tập mỗi ngày nhé!`,
    hashtags.join(' '),
  ].join('\n');

  const tags = [
    'hoc tieng anh',
    'tu vung tieng anh',
    'learn english',
    'english vocabulary',
    'youtube shorts',
    `english ${vocab.level}`,
    vocab.word.toLowerCase(),
    vocab.topic.toLowerCase(),
  ];

  return {
    title,
    description,
    tags,
    playlistName: `${playlistPrefix} ${vocab.level}`,
    madeForKids: false,
    alteredContent: true,
    language: 'vi-EN',
  };
}

export function buildTemplateStoryboard(
  vocab: EnrichedVocabItem,
  playlistPrefix = 'English Shorts',
): Storyboard {
  const palette = THEME_PALETTES[vocab.theme] ?? THEME_PALETTES.indigo;
  const archetype = selectArchetype(vocab);
  const shortDef = shortenDefinitionForRecap(vocab.definitionEn);
  const cleanExample = vocab.example.trim();

  const scenes: [ScenePlan, ScenePlan, ScenePlan] = [
    {
      sceneIndex: 1,
      role: 'hook',
      timelineStartSec: 0,
      timelineEndSec: 6.5,
      clipTrimDurationSec: 6.8,
      ttsStartSec: 0.4,
      ttsMaxDurationSec: 5.5,
      ttsText: `${vocab.word}. ... ${vocab.word}.`,
      flowPrompt: [
        `Scene 1 (Opening Hook): Medium close-up shot of ${archetype.characterAnchor}.`,
        `Visual mood evokes the concept of "${vocab.word}" (${vocab.definitionEn}) in the context of ${vocab.topic}.`,
        `Slow gentle dolly-in camera movement, expressive natural body language, warm golden-hour rim lighting, shallow depth of field.`,
        NO_TEXT_NO_SPEECH_DIRECTIVE,
      ].join(' '),
    },
    {
      sceneIndex: 2,
      role: 'example',
      timelineStartSec: 6.5,
      timelineEndSec: 14.0,
      clipTrimDurationSec: 7.8,
      ttsStartSec: 6.9,
      ttsMaxDurationSec: 6.6,
      ttsText: cleanExample,
      flowPrompt: [
        `Scene 2 (Real-Life Context): Same character (${archetype.characterAnchor}) in ${archetype.environment}.`,
        `Visual storytelling vividly depicting the moment: "${cleanExample}".`,
        `Smooth cinematic tracking shot, authentic everyday gestures, rich natural textures, cohesive color grading matching Scene 1.`,
        NO_TEXT_NO_SPEECH_DIRECTIVE,
      ].join(' '),
    },
    {
      sceneIndex: 3,
      role: 'tip',
      timelineStartSec: 14.0,
      timelineEndSec: 20.0,
      clipTrimDurationSec: 6.0,
      ttsStartSec: 14.4,
      ttsMaxDurationSec: 5.1,
      ttsText: `${vocab.word}. ${shortDef}.`,
      flowPrompt: [
        `Scene 3 (Resolution & Takeaway): Same character (${archetype.characterAnchor}) in a calm, confident resolution moment related to ${vocab.topic} and "${vocab.word}".`,
        `Warm uplifting sunlight, subtle slow camera pullback, peaceful satisfied expression, cinematic bokeh background.`,
        NO_TEXT_NO_SPEECH_DIRECTIVE,
      ].join(' '),
    },
  ];

  return {
    vocabId: vocab.id,
    word: vocab.word,
    ipa: vocab.ipa,
    partOfSpeech: vocab.partOfSpeech,
    meaningVi: vocab.meaningVi,
    definitionEn: vocab.definitionEn,
    example: cleanExample,
    exampleVi: vocab.exampleVi,
    usageTip: vocab.usageTip,
    level: vocab.level,
    topic: vocab.topic,
    emoji: vocab.emoji,
    theme: vocab.theme,
    palette,
    totalDurationSec: 20,
    crossfadeSec: 0.3,
    aspectRatio: '9:16',
    promptSource: 'template',
    characterAnchor: archetype.characterAnchor,
    scenes,
    youtube: buildYouTubeMetadata(vocab, playlistPrefix),
    createdAt: new Date().toISOString(),
  };
}
