// The small sign for a README. Only a date stands in it that we wrote ourselves: no word from outside ever gets here.
const LETTER = 6.35, LEFT = 27, RIGHT = 11, HEIGHT = 24;

export function badge(sealedAt) {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(sealedAt * 1000));
  const words = `sealed on X Layer, ${day}`, wide = Math.round(words.length * LETTER), width = LEFT + wide + RIGHT;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" role="img" aria-label="${words}"><title>${words}</title>
<rect width="${width}" height="${HEIGHT}" rx="3" fill="#fdfaf3"/><rect x=".5" y=".5" width="${width - 1}" height="${HEIGHT - 1}" rx="2.5" fill="none" stroke="#cfc5b3"/>
<path d="M14 4.6c2.5-.5 4.4.3 5.700 2 1.500 1.800 1.900 3.600 1.500 5.800-.4 2.300-1.600 4.300-3.700 5.300-2.100 1.100-4.300.9-6.300-.1-2.200-1.100-3.600-2.800-3.900-5.200-.3-2.300.4-4.300 2-6 1.300-1.300 2.900-1.500 4.700-1.800z" fill="#a5231d"/><circle cx="14" cy="11.700" r="4.300" fill="none" stroke="#fff8f3" stroke-opacity=".55"/><path d="M12.300 9.800v2.400a1.700 1.700 0 0 0 3.400 0V9.800" fill="none" stroke="#fff8f3" stroke-width="1.300" stroke-linecap="round"/>
<text x="${LEFT}" y="16.200" font-family="Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12" fill="#1d1b18" textLength="${wide}" lengthAdjust="spacingAndGlyphs">${words}</text></svg>`;
}
