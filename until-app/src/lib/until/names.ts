// Names are written by people and signed by nobody. What is shown of one must look like what it is:
// no marks that turn the writing round, nothing invisible, no letters of one alphabet dressed as another.
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\u034F\u115F\u1160\u3164\uFFA0]/gu; // \p{Cf}: right-to-left marks, zero widths, soft hyphens, tags
const PILED = /(\p{M}{2})\p{M}+/gu;
const ALPHABETS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u, /\p{Script=Cherokee}/u, /\p{Script=Coptic}/u, /\p{Script=Lisu}/u];

/** A text on one line, as a person sees it. */
export function plainText(said: unknown, most = 200): string {
  if (typeof said !== 'string') return '';
  const seen = said.slice(0, 4 * most).replace(/[\t\r\n]+/g, ' ').replace(UNSEEN, '').normalize('NFC').replace(PILED, '$1').replace(/\s+/g, ' ').trim();
  return [...seen].slice(0, most).join('').trim();
}

/** One word out of two alphabets ("Registrar" with a Cyrillic "а") is made to be taken for another one. */
const dressedUp = (name: string) => (name.match(/[\p{L}\p{M}]+/gu) ?? []).some((word) => ALPHABETS.filter((a) => a.test(word)).length > 1);

/** The name of a signer, or nothing when it is made to deceive: then the key code stands alone. */
export function plainName(said: unknown): string {
  const name = plainText(typeof said === 'string' ? said.slice(0, 400).normalize('NFKC') : said, 80);
  return dressedUp(name) ? '' : name;
}
