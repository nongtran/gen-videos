import type { YouTubeMetadata } from '../types/pipeline.js';

export type SocialCaptionPlatform = 'facebook' | 'tiktok';

const MAX_CAPTION_LENGTH = 2200;

const YOUTUBE_ONLY_HASHTAGS = new Set(['#shorts', '#short', '#youtube', '#youtubeshorts']);

const PLATFORM_EXTRA_HASHTAGS: Record<SocialCaptionPlatform, string[]> = {
  facebook: ['#reels', '#fbreels', '#hoctienganh', '#learnenglish'],
  tiktok: ['#learnontiktok', '#hoctienganh', '#learnenglish', '#learnwithbi'],
};

const NON_VOCAB_GENRE_TAGS = new Set([
  '#funnyenglish',
  '#englishcomedy',
  '#lifephilosophy',
  '#trietlycuocsong',
  '#englishquotes',
  '#worklifeenglish',
  '#dailylifeenglish',
]);

function extractHashtags(text: string): string[] {
  const matches = text.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  return matches.map((tag) => tag.toLowerCase());
}

function stripTrailingHashtagBlock(description: string): string {
  const lines = description.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0) {
    const last = lines[lines.length - 1]?.trim() ?? '';
    if (last === '' || /^(#[\p{L}\p{N}_]+\s*)+$/u.test(last)) {
      lines.pop();
    } else {
      break;
    }
  }
  return lines.join('\n').trim();
}

function cleanTitle(title: string): string {
  return title
    .replace(/#shorts\b/gi, '')
    .replace(/#youtubeshorts\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildHashtagLine(metadata: YouTubeMetadata, platform: SocialCaptionPlatform): string {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushTag = (raw: string): void => {
    const normalized = raw.trim().toLowerCase();
    if (!normalized.startsWith('#')) return;
    if (YOUTUBE_ONLY_HASHTAGS.has(normalized)) return;
    if (seen.has(normalized)) return;
    seen.add(normalized);
    ordered.push(normalized);
  };

  const descTags = extractHashtags(metadata.description);
  const isNonVocabGenre = descTags.some((t) => NON_VOCAB_GENRE_TAGS.has(t));

  for (const tag of PLATFORM_EXTRA_HASHTAGS[platform]) {
    pushTag(tag);
  }
  if (!isNonVocabGenre) {
    pushTag('#tuvungtienganh');
  }
  for (const tag of descTags) {
    pushTag(tag);
  }

  return ordered.slice(0, 12).join(' ');
}

function clampCaption(body: string, hashtagLine: string, maxLen = MAX_CAPTION_LENGTH): string {
  const suffix = hashtagLine ? `\n\n${hashtagLine}` : '';
  const combined = `${body}${suffix}`.trim();
  if (combined.length <= maxLen) {
    return combined;
  }

  const availableBody = Math.max(0, maxLen - suffix.length - 1);
  const trimmedBody = body.slice(0, availableBody).trimEnd();
  return `${trimmedBody}…${suffix}`.trim();
}

/**
 * Adapts existing YouTubeMetadata (metadata.json) into a platform-native caption
 * for Facebook Reels or TikTok without needing to regenerate metadata.json.
 */
export function buildPlatformCaption(
  metadata: YouTubeMetadata,
  platform: SocialCaptionPlatform,
): string {
  const title = cleanTitle(metadata.title);
  const bodyCore = stripTrailingHashtagBlock(metadata.description);
  const hashtagLine = buildHashtagLine(metadata, platform);

  if (platform === 'facebook') {
    const body = bodyCore ? `${title}\n\n${bodyCore}` : title;
    return clampCaption(body, hashtagLine);
  }

  // TikTok: concise hook + key vocab lines for mobile readability
  const conciseLines = bodyCore
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !l.startsWith('📚 Chủ đề:') && !l.startsWith('Lưu video lại'));

  const body = conciseLines.length > 0 ? `${title}\n\n${conciseLines.join('\n')}` : title;
  return clampCaption(body, hashtagLine);
}
