import type { ScenePlan, Storyboard } from '../types/pipeline.js';

const STILL_PHOTO_DIRECTIVE =
  'Photorealistic 35mm editorial still photography, vertical 9:16 portrait composition, subject framed cleanly in the upper-middle third with uncluttered negative space at top 15% and bottom 30%, rich natural lighting, shallow depth of field, zero text, no words, no letters, no captions, no logos, no watermarks.';

/**
 * Computes a deterministic positive 31-bit integer seed from a string (FNV-1a).
 * Ensures reproducible visual style per vocabulary item while letting scenes vary slightly.
 */
export function computeBaseSeed(vocabId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < vocabId.length; i++) {
    hash ^= vocabId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 1) || 1;
}

function stripVideoOnlyDirectives(prompt: string): string {
  return prompt
    // Remove leading scene numbering headers like "Scene 1 (Opening Hook):"
    .replace(/^Scene\s+\d+\s*\([^)]*\)\s*:\s*/i, '')
    // Remove audio/speech/lip-sync sentences & phrases that dilute still-image diffusion models
    .replace(/(?:Soft\s+natural\s+|Subtle\s+)?ambient\s+sounds?[^.]*\.?/gi, '')
    .replace(/zero\s+spoken\s+dialogue,?\s*/gi, '')
    .replace(/no\s+lip-?sync(?:ing)?,?\s*/gi, '')
    // Remove video camera-movement directions (handled deterministically by Ken Burns FFmpeg)
    .replace(/(?:slow\s+gentle\s+)?dolly-in\s+camera\s+movement,?\s*/gi, '')
    .replace(/smooth\s+(?:stabilized\s+camera\s+motion|cinematic\s+tracking\s+shot),?\s*/gi, '')
    .replace(/subtle\s+slow\s+camera\s+pullback,?\s*/gi, '')
    // Remove boilerplate Flow vertical caption suffix (replaced by crisp still-photo directive)
    .replace(/Vertical\s+9:16\s+(?:framing|composition)[^.]*captions\.?/gi, '')
    .replace(/(?:absolutely\s+)?no\s+on-screen\s+text[^.]*watermarks\.?/gi, '')
    // Collapse punctuation & whitespace artifacts
    .replace(/\s*,\s*,+/g, ',')
    .replace(/\s*\.\s*\.+/g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.,;:-]+|[\s,;:-]+$/g, '')
    .trim();
}

function mentionsCharacterAnchor(cleanedPrompt: string, characterAnchor: string): boolean {
  const anchorWords = characterAnchor
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 5);
  if (anchorWords.length === 0) return true;

  const lowerPrompt = cleanedPrompt.toLowerCase();
  if (/\bsame\s+(?:character|woman|man|person)\b/.test(lowerPrompt)) {
    return false;
  }

  let matches = 0;
  for (const w of anchorWords) {
    if (lowerPrompt.includes(w)) matches++;
  }
  return matches / anchorWords.length >= 0.45;
}

/**
 * Converts a storyboard ScenePlan into a clean, high-signal still-photography prompt
 * suitable for local MLX diffusion models (Z-Image-Turbo / FLUX) and Gemini Image models.
 */
export function buildStillImagePrompt(scene: ScenePlan, storyboard: Storyboard): string {
  const cleaned = stripVideoOnlyDirectives(scene.flowPrompt);
  const anchor = storyboard.characterAnchor.trim();

  const parts: string[] = [];
  if (anchor && !mentionsCharacterAnchor(cleaned, anchor)) {
    parts.push(`Consistent subject and setting: ${anchor.replace(/\.$/, '')}.`);
  }
  if (cleaned) {
    parts.push(cleaned.endsWith('.') ? cleaned : `${cleaned}.`);
  }
  parts.push(STILL_PHOTO_DIRECTIVE);

  return parts.join(' ').replace(/\s{2,}/g, ' ').trim();
}
