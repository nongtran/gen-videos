import { describe, expect, it } from 'vitest';
import { buildPlatformCaption } from '../src/publisher/socialCaption.js';
import type { YouTubeMetadata } from '../src/types/pipeline.js';

const sampleMetadata: YouTubeMetadata = {
  title: 'Boundary nghĩa là gì? Từ vựng B2 trong 20s #shorts',
  description: [
    '✨ Từ vựng hôm nay (B2): Boundary /ˈbaʊndri/ (noun)',
    '🇻🇳 Nghĩa: ranh giới, giới hạn cá nhân',
    '📖 Định nghĩa: a real or imagined line that marks the limits of something',
    '',
    '💬 Ví dụ thực tế:',
    'EN: "Setting healthy boundaries protects your energy."',
    'VI: "Đặt ra ranh giới lành mạnh giúp bảo vệ năng lượng của bạn."',
    '',
    '💡 Mẹo dùng nhanh: Hay đi cùng động từ set/respect/cross.',
    '📚 Chủ đề: Work-Life Balance',
    '',
    'Lưu video lại để ôn tập mỗi ngày nhé!',
    '#shorts #hoctienganh #tuvungtienganh #learnenglish #englishb2 #boundary',
  ].join('\n'),
  tags: ['hoc tieng anh', 'boundary'],
  playlistName: 'English Shorts B2',
  madeForKids: false,
  alteredContent: true,
  language: 'vi-EN',
};

describe('socialCaption', () => {
  it('adapts metadata for Facebook Reels by removing #shorts and adding Reels hashtags', () => {
    const caption = buildPlatformCaption(sampleMetadata, 'facebook');
    expect(caption).not.toContain('#shorts');
    expect(caption).toContain('Boundary nghĩa là gì? Từ vựng B2 trong 20s');
    expect(caption).toContain('#reels');
    expect(caption).toContain('#fbreels');
    expect(caption).toContain('#boundary');
    expect(caption.length).toBeLessThanOrEqual(2200);
  });

  it('adapts metadata for TikTok with #learnwithbi and concise mobile body', () => {
    const caption = buildPlatformCaption(sampleMetadata, 'tiktok');
    expect(caption).not.toContain('#shorts');
    expect(caption).toContain('#learnontiktok');
    expect(caption).toContain('#learnwithbi');
    expect(caption).toContain('#boundary');
    expect(caption).not.toContain('📚 Chủ đề:');
    expect(caption.length).toBeLessThanOrEqual(2200);
  });

  it('clamps overly long descriptions to 2200 characters while preserving hashtags', () => {
    const longMeta: YouTubeMetadata = {
      ...sampleMetadata,
      description: `${'A'.repeat(3000)}\n#shorts #boundary`,
    };
    const caption = buildPlatformCaption(longMeta, 'tiktok');
    expect(caption.length).toBeLessThanOrEqual(2200);
    expect(caption).toContain('#learnwithbi');
    expect(caption).toContain('#boundary');
  });

  it('preserves genre hashtags for produced funny/philosophy videos without forcing #tuvungtienganh', () => {
    const philMeta: YouTubeMetadata = {
      title: 'Why Quiet Growth Beats Loud Validation | Life Philosophy #shorts',
      description: [
        '🌙 Life Philosophy (B2) — Why Quiet Growth Beats Loud Validation',
        '🇻🇳 Vì sao sự trưởng thành thầm lặng luôn bền vững nhất',
        '',
        '#shorts #lifephilosophy #trietlycuocsong #mindset #hoctienganh',
      ].join('\n'),
      tags: ['life philosophy'],
      playlistName: 'Life Philosophy English',
      madeForKids: false,
      alteredContent: true,
      language: 'vi-EN',
    };
    const tt = buildPlatformCaption(philMeta, 'tiktok');
    expect(tt).toContain('#lifephilosophy');
    expect(tt).toContain('#trietlycuocsong');
    expect(tt).not.toContain('#tuvungtienganh');
    expect(tt).not.toContain('#shorts');
  });
});
