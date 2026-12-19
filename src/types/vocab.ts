import { z } from 'zod';

export const CEFRLevelSchema = z.enum(['A1', 'A2', 'B1', 'B2', 'C1']);
export type CEFRLevel = z.infer<typeof CEFRLevelSchema>;

export const JourneyThemeSchema = z.enum(['emerald', 'indigo', 'sky', 'amber', 'rose', 'violet']);
export type JourneyTheme = z.infer<typeof JourneyThemeSchema>;

export const VocabItemSchema = z.object({
  id: z.string().min(1),
  word: z.string().min(1),
  ipa: z.string().min(1),
  partOfSpeech: z.string().min(1),
  meaningVi: z.string().min(1),
  definitionEn: z.string().min(1),
  example: z.string().min(1),
  exampleVi: z.string().min(1),
  usageTip: z.string().min(1),
  level: CEFRLevelSchema,
  topic: z.string().min(1),
  source: z.string().min(1),
});

export type VocabItem = z.infer<typeof VocabItemSchema>;

export const JourneySummarySchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional().default(''),
  levelRange: z.string().optional().default(''),
  primaryLevel: CEFRLevelSchema.optional(),
  theme: JourneyThemeSchema.optional().default('indigo'),
  emoji: z.string().optional().default('✨'),
  description: z.string().optional().default(''),
  storySetting: z.string().optional().default(''),
});

export const LessonBundleSchema = z.object({
  meta: z
    .object({
      sourceFile: z.string().optional(),
      generatedAt: z.string().optional(),
    })
    .optional(),
  vocab: z.array(VocabItemSchema).default([]),
  journey: JourneySummarySchema.optional(),
});

export interface EnrichedVocabItem extends VocabItem {
  journeyId: string;
  journeyTitle: string;
  storySetting: string;
  theme: JourneyTheme;
  emoji: string;
  sourceJsonFile: string;
}

export interface VocabFilter {
  id?: string;
  word?: string;
  level?: CEFRLevel;
  topic?: string;
  file?: string;
  limit?: number;
  offset?: number;
}
