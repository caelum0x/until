// The picture one sends: the closed envelope on the desk, the first line above it, "until" below. 1080 x 1920, nothing else on it.
import { WAX_SVG } from './Wax.tsx';

const W = 1080, H = 1920;

function image(svg: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error('seal picture'));
    i.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function lines(c: CanvasRenderingContext2D, text: string, width: number, most: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (c.measureText(next).width <= width || !line) line = next;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  if (out.length <= most) return out;
  return [...out.slice(0, most - 1), `${out[most - 1].replace(/[.,;:!?]?$/, '')} …`];
}

export async function letterPicture(firstLine: string, address: string): Promise<Blob> {
  await Promise.all([document.fonts.load('italic 400 76px Newsreader', firstLine), document.fonts.load('600 64px Newsreader', '2050')]);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d')!;
  const desk = c.createRadialGradient(W / 2, H * 0.14, 0, W / 2, H * 0.14, H);
  desk.addColorStop(0, '#f1ece2'); desk.addColorStop(0.5, '#e9e3d8'); desk.addColorStop(1, '#dcd4c6');
  c.fillStyle = desk; c.fillRect(0, 0, W, H);

  c.textAlign = 'center'; c.fillStyle = '#1d1b18';
  let size = 84, wrapped: string[] = [];
  for (; size >= 52; size -= 8) {
    c.font = `italic 400 ${size}px Newsreader, Georgia, serif`;
    wrapped = lines(c, firstLine, 840, 5);
    if (wrapped.length <= 4) break;
  }
  const step = size * 1.24, top = 620 - (wrapped.length * step) / 2;
  wrapped.forEach((l, i) => c.fillText(l, W / 2, top + (i + 0.8) * step));

  const x = 130, y = 960, w = W - 260, h = 556;
  c.save(); c.shadowColor = '#5a4a3066'; c.shadowBlur = 70; c.shadowOffsetY = 44; c.fillStyle = '#fdfaf3'; c.fillRect(x, y, w, h); c.restore();
  const path = (...p: number[][]) => { c.beginPath(); p.forEach(([px, py], i) => (i ? c.lineTo(x + px * w, y + py * h) : c.moveTo(x + px * w, y + py * h))); c.closePath(); };
  const front = c.createLinearGradient(0, y + h * 0.34, 0, y + h);
  front.addColorStop(0, '#f3ecdf'); front.addColorStop(1, '#faf6ec');
  path([0, 1], [0, 0.34], [0.5, 0.72], [1, 0.34], [1, 1]); c.fillStyle = front; c.fill();
  c.strokeStyle = '#d5c9b2'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y + 0.34 * h); c.lineTo(x + w / 2, y + 0.72 * h); c.lineTo(x + w, y + 0.34 * h); c.stroke();
  c.save(); c.shadowColor = '#5a4a3055'; c.shadowBlur = 16; c.shadowOffsetY = 8;
  const flap = c.createLinearGradient(0, y, 0, y + h * 0.62);
  flap.addColorStop(0, '#fffdf8'); flap.addColorStop(1, '#f6f0e4');
  path([0, 0], [1, 0], [0.54, 0.6], [0.5, 0.625], [0.46, 0.6]); c.fillStyle = flap; c.fill(); c.restore();
  c.save(); c.shadowColor = '#4a0d0a66'; c.shadowBlur = 26; c.shadowOffsetY = 18;
  const mid = y + h * 0.56;
  c.drawImage(await image(WAX_SVG(276, false)), W / 2 - 138, mid - 138, 276, 276); c.restore();
  // the year is pressed in here: a picture inside a picture has no access to our typeface
  c.font = '600 64px Newsreader, Georgia, serif'; c.letterSpacing = '-1px';
  for (const [dx, dy, ink] of [[-2, -2, '#520906e6'], [2, 2, '#e8796dbf'], [0, 0, '#85140f']] as const) { c.fillStyle = ink; c.fillText('2050', W / 2 + dx, mid + 22 + dy); }
  c.letterSpacing = '0px';

  c.font = '500 54px Newsreader, Georgia, serif'; c.fillStyle = '#1d1b18'; c.fillText('until', W / 2, 1700);
  c.font = '400 34px Newsreader, Georgia, serif'; c.fillStyle = '#6b6459'; c.fillText(address, W / 2, 1760);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png'));
}
