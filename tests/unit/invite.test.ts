import { describe, expect, it } from 'vitest';
import { CODE_ALPHABET, formatCode, generateCode, inviteLink, normalizeCode } from '../../src/domain/invite';

describe('invite codes', () => {
  it('generates 8 unambiguous characters', () => {
    for (let i = 0; i < 50; i++) {
      const c = generateCode();
      expect(c).toMatch(/^[A-Z2-9]{8}$/);
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
    }
    expect(CODE_ALPHABET).not.toMatch(/[01ILO]/);
  });

  it('accepts typed, formatted or linked codes', () => {
    expect(normalizeCode('abcd efgh')).toBe('ABCDEFGH');
    expect(normalizeCode('ABCD-EFGH')).toBe('ABCDEFGH');
    expect(normalizeCode('https://x.github.io/language-app/#/join/ABCD-EFGH')).toBe('ABCDEFGH');
    expect(normalizeCode('ABC')).toBeNull();
    expect(normalizeCode('ABCDEFG0')).toBeNull();
  });

  it('formats codes and links', () => {
    expect(formatCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(inviteLink('https://x.io/app', 'ABCDEFGH')).toBe('https://x.io/app/#/join/ABCDEFGH');
  });
});
