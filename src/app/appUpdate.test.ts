import { describe, expect, it } from 'vitest';
import { isMissingPlatform } from './appUpdate';

describe('isMissingPlatform', () => {
  it('erkennt fehlendes System in latest.json', () => {
    expect(isMissingPlatform('None of the fallback platforms `["darwin-aarch64-app", "darwin-aarch64"]` were found in the response `platforms` object')).toBe(true);
  });
  it('lässt echte Netzwerkfehler als Fehler', () => {
    expect(isMissingPlatform(new Error('error sending request for url'))).toBe(false);
  });
});
