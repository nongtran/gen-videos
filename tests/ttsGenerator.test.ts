import { describe, expect, it } from 'vitest';
import { parseKokoroDtype, parseTtsProvider, parseTtsSpeed } from '../src/config.js';
import {
  speedToEdgeRate,
  speedToMacWpm,
  splitSpeechSegments,
} from '../src/tts/ttsGenerator.js';

describe('ttsGenerator helpers & TTS config parsing', () => {
  it('splits ellipsis pause markers into clean individual speech segments', () => {
    expect(splitSpeechSegments('empathy. ... empathy.')).toEqual(['empathy.', 'empathy.']);
    expect(splitSpeechSegments('boundary. … boundary.')).toEqual(['boundary.', 'boundary.']);
    expect(splitSpeechSegments('Leaders need empathy to connect with their team.')).toEqual([
      'Leaders need empathy to connect with their team.',
    ]);
    expect(splitSpeechSegments('   ')).toEqual([]);
  });

  it('converts speed multiplier cleanly to Edge TTS percentage rate and macOS wpm', () => {
    expect(speedToEdgeRate(0.88)).toBe('-12%');
    expect(speedToEdgeRate(1.0)).toBe('+0%');
    expect(speedToEdgeRate(1.05)).toBe('+5%');
    expect(speedToEdgeRate(0.4)).toBe('-35%');

    expect(speedToMacWpm(0.88)).toBe(145);
    expect(speedToMacWpm(1.0)).toBe(165);
    expect(speedToMacWpm(0.5)).toBe(110);
  });

  it('parses TTS provider, Kokoro dtype, and clamps TTS speed safely', () => {
    expect(parseTtsProvider(undefined)).toBe('auto');
    expect(parseTtsProvider('kokoro')).toBe('kokoro');
    expect(parseTtsProvider('edge')).toBe('edge');
    expect(parseTtsProvider('gemini')).toBe('gemini');
    expect(parseTtsProvider('macos')).toBe('macos');
    expect(parseTtsProvider('unknown')).toBe('auto');

    expect(parseKokoroDtype(undefined)).toBe('q8');
    expect(parseKokoroDtype('fp32')).toBe('fp32');
    expect(parseKokoroDtype('invalid')).toBe('q8');

    expect(parseTtsSpeed(undefined)).toBe(0.88);
    expect(parseTtsSpeed('0.84')).toBe(0.84);
    expect(parseTtsSpeed('0.2')).toBe(0.5);
    expect(parseTtsSpeed('3.0')).toBe(1.5);
  });
});
