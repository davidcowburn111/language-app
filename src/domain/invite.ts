/** Invite codes: 8 characters without look-alikes (no 0/O, 1/I/L), shown as ABCD-EFGH. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateCode(random: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return s;
}

/** Whatever someone typed or scanned ("abcd efgh", "ABCD-EFGH", a full invite link…) → "ABCDEFGH", or null. */
export function normalizeCode(input: string): string | null {
  const fromLink = input.match(/join\/([A-Za-z0-9-]+)/);
  const code = (fromLink ? fromLink[1]! : input).toUpperCase().replace(/[\s-]/g, '');
  return code.length === 8 && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export function inviteLink(siteUrl: string, code: string): string {
  return `${siteUrl.replace(/\/?$/, '/')}#/join/${code}`;
}
