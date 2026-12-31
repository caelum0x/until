// A filter before anything is shown on the public wall. Plain rules, no ranking, no tracking.
const BLOCKED = [
  'fuck', 'fucking', 'shit', 'bitch', 'asshole', 'cunt', 'nigger', 'faggot', 'retard',
  'orospu', 'orospu çocuğu', 'siktir', 'sikik', 'amk', 'aq', 'yavşak', 'şerefsiz', 'pezevenk',
  'porn', 'porno', 'xxx', 'viagra', 'casino', 'bahis', 'betting',
];
const URL_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|xyz|ru|tr|tk|ml|ga|cf|info|biz|click|shop)\b)/i;
// what turns writing round or hides in it; the joiner U+200D stays, every family emoji is held together by it
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;
// at the beginning of a word, short ones only as a whole word: "Iraq" and "Scunthorpe" are no insults
const HELD = new RegExp(`(?<![\\p{L}\\p{N}])(?:${BLOCKED.map((w) => (w.length < 4 ? `${w}(?![\\p{L}\\p{N}])` : w)).join('|')})`, 'u');

export function moderationReason(text, firstLine) {
  const t = String(text ?? '').replace(/\r\n/g, '\n');
  if (t.trim().length < 1) return 'empty';
  if (t.length > 5000) return 'too-long';
  if (CONTROL_RE.test(t)) return 'control-characters';
  if (URL_RE.test(t)) return 'url';
  if (/(.)\1{29,}/.test(t)) return 'spam';
  if (HELD.test(t.toLowerCase())) return 'word';
  const line = String(firstLine ?? '');
  if (line.length > 200) return 'first-line-too-long';
  return null;
}

export const MODERATION_MESSAGES = {
  empty: 'the letter is empty',
  'too-long': 'the letter is longer than 5000 characters',
  'control-characters': 'the letter has invisible or control characters',
  url: 'links are not allowed on the public wall',
  spam: 'the letter looks like repeated characters',
  word: 'the letter was held by the word filter',
  'first-line-too-long': 'the first line is longer than 200 characters',
};
