import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type { EnrichedVocabItem } from '../types/vocab.js';
import type { Storyboard } from '../types/pipeline.js';

const GeminiPromptsResponseSchema = z.object({
  characterAnchor: z.string().min(10),
  scene1Prompt: z.string().min(30),
  scene2Prompt: z.string().min(30),
  scene3Prompt: z.string().min(30),
});

const SAFETY_SUFFIX =
  'Vertical 9:16 composition with clean breathing space at top 15% and bottom 30% for captions. Silent visual-only video, no audio, zero spoken dialogue, no lip-sync, no on-screen text, no subtitles, no logos, no watermarks.';

export async function enhanceStoryboardWithGemini(
  base: Storyboard,
  vocab: EnrichedVocabItem,
  options: { apiKey: string; model: string },
): Promise<Storyboard> {
  if (!options.apiKey) {
    return base;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: options.apiKey });

    const systemInstruction = [
      'You are an award-winning vertical short-film director crafting 3 cohesive visual prompts for Google Flow (Veo 3.1 Fast, 9:16).',
      'Turn even abstract B2/C1 English vocabulary into concrete, relatable, visually unmistakable human scenes.',
      'Rules:',
      '1. Keep the EXACT same character appearance, outfit, lighting, and cohesive visual world across all 3 scenes.',
      '2. Purely visual silent storytelling. NEVER mention sounds, audio, music, spoken dialogue, talking to camera, or on-screen text/subtitles/signs with words.',
      '3. Keep each prompt concise (45-85 words), cinematic, photorealistic, and framed for 9:16 vertical mobile screens.',
      '4. Return valid JSON matching: { "characterAnchor": string, "scene1Prompt": string, "scene2Prompt": string, "scene3Prompt": string }.',
    ].join('\n');

    const userPrompt = JSON.stringify({
      word: vocab.word,
      partOfSpeech: vocab.partOfSpeech,
      level: vocab.level,
      topic: vocab.topic,
      definitionEn: vocab.definitionEn,
      example: vocab.example,
      storySetting: vocab.storySetting,
      sceneRoles: {
        scene1: 'Hook (0-6.5s): Eye-catching visual metaphor or relatable everyday moment introducing the concept.',
        scene2: `Example (6.5-14s): Concrete action depicting "${vocab.example}".`,
        scene3: 'Takeaway (14-20s): Warm, memorable resolution shot reinforcing the word.',
      },
    });

    let response;
    try {
      response = await ai.models.generateContent({
        model: options.model,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          temperature: 0.7,
        },
      });
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (msg.includes('404') && options.model !== 'gemini-3.5-flash-lite') {
        response = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            temperature: 0.7,
          },
        });
      } else {
        throw firstErr;
      }
    }

    const rawText = response.text?.trim();
    if (!rawText) {
      return base;
    }

    const parsed = GeminiPromptsResponseSchema.safeParse(JSON.parse(rawText));
    if (!parsed.success) {
      return base;
    }

    const ensureClean = (prompt: string): string => {
      const lower = prompt.toLowerCase();
      if (lower.includes('no on-screen text') && lower.includes('9:16')) {
        return prompt.trim();
      }
      return `${prompt.trim()} ${SAFETY_SUFFIX}`;
    };

    const enhancedScenes: Storyboard['scenes'] = [
      { ...base.scenes[0], flowPrompt: ensureClean(parsed.data.scene1Prompt) },
      { ...base.scenes[1], flowPrompt: ensureClean(parsed.data.scene2Prompt) },
      { ...base.scenes[2], flowPrompt: ensureClean(parsed.data.scene3Prompt) },
    ];

    return {
      ...base,
      promptSource: 'gemini',
      characterAnchor: parsed.data.characterAnchor,
      scenes: enhancedScenes,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[planner] Gemini prompt enhancement failed (${message}); falling back to template planner.`);
    return base;
  }
}
