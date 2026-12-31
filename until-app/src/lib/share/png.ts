// The share picture: a 1080-wide paper card drawn in the browser, never sent anywhere.
import type { LetterRecord } from '../store/repo.ts';
import { formatDate, type Lang, type TextKey } from '../../i18n.tsx';
import { firstLineOf } from '../until/letter.ts';

const PAPER = '#f6f2e9';
const INK = '#1b1916';
const MUTED = '#756e62';
const LINE = '#d8d0bf';
const WAX = '#9b2335';
const WAX_INK = '#fff8f3';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Georgia, serif';
const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

const W = 1080;
const M = 84;

type T = (key: TextKey, vars?: Record<string, string | number>) => string;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r\n/g, '\n').split('\n')) {
    if (!para.trim()) { out.push(''); continue; }
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (ctx.measureText(candidate).width <= maxWidth || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawSpaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, align: 'left' | 'right' = 'left'): void {
  const chars = Array.from(text);
  let width = 0;
  for (const c of chars) width += ctx.measureText(c).width + spacing;
  width -= spacing;
  let cx = align === 'right' ? x - width : x;
  for (const c of chars) {
    ctx.fillText(c, cx, y);
    cx += ctx.measureText(c).width + spacing;
  }
}

export interface CardOpts {
  lang: Lang;
  firstLineOnly: boolean;
  t: T;
}

export async function renderLetterCard(rec: LetterRecord, opts: CardOpts): Promise<Blob> {
  const { lang, firstLineOnly, t } = opts;
  const measure = document.createElement('canvas').getContext('2d')!;
  const text = firstLineOnly ? firstLineOf(rec.text) : rec.text.replace(/\r\n/g, '\n').trim();
  const fontSize = firstLineOnly ? 58 : 46;
  const lineHeight = firstLineOnly ? 78 : 66;
  measure.font = `${firstLineOnly ? 'italic ' : ''}${fontSize}px ${SERIF}`;
  let lines = wrap(measure, text, W - 2 * M);
  const MAX_LINES = firstLineOnly ? 3 : 18;
  if (lines.length > MAX_LINES) {
    lines = lines.slice(0, MAX_LINES);
    lines[MAX_LINES - 1] = lines[MAX_LINES - 1].replace(/\s+\S*$/, '') + '…';
  }
  const textTop = 320;
  const textHeight = Math.max(1, lines.length) * lineHeight;
  const footerTop = textTop + textHeight + 70;
  const H = Math.max(1350, footerTop + 280);

  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);

  // header
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 46px ${SERIF}`;
  ctx.fillText('UNTIL', M, 112);
  ctx.font = `600 22px ${SANS}`;
  ctx.fillStyle = MUTED;
  drawSpaced(ctx, 'TO 2050', W - M, 108, 4, 'right');
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, 146);
  ctx.lineTo(W - M, 146);
  ctx.stroke();

  // recipient
  ctx.fillStyle = MUTED;
  ctx.font = `600 22px ${SANS}`;
  const forLabel = (lang === 'tr' ? 'KİME: ' : 'FOR: ') + t(`letter.for.${rec.to}.short` as TextKey).toUpperCase();
  drawSpaced(ctx, forLabel, M, 206, 2.5);

  // letter text
  ctx.fillStyle = INK;
  ctx.font = `${firstLineOnly ? 'italic ' : ''}${fontSize}px ${SERIF}`;
  let y = textTop;
  for (const l of lines) {
    ctx.fillText(l, M, y);
    y += lineHeight;
  }

  // footer
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, footerTop);
  ctx.lineTo(W - M - 190, footerTop);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.font = `italic 34px ${SERIF}`;
  ctx.fillText(t('letter.signedOn', { date: formatDate(rec.createdAt, lang) }), M, footerTop + 60);
  ctx.fillStyle = MUTED;
  ctx.font = `26px ${SANS}`;
  ctx.fillText(t('letter.checkable') + '  ·  ' + t('common.sealId') + ' ' + rec.proof.seal.id, M, footerTop + 108);

  ctx.font = `18px ${MONO}`;
  ctx.fillStyle = MUTED;
  const sid = rec.proof.signer.id;
  ctx.fillText(`${sid.slice(0, 18)}…${sid.slice(-10)}`, M, H - 64);
  ctx.font = `18px ${SANS}`;
  ctx.fillText('until', W - M - 40, H - 64);

  // wax seal
  const sx = W - M - 82;
  const sy = footerTop + 48;
  const r = 76;
  ctx.save();
  ctx.shadowColor = 'rgba(40, 20, 15, 0.25)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  const lobes = 26;
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const rr = r + Math.sin(i * 2.7) * 3.2;
    const px = sx + Math.cos(a) * rr;
    const py = sy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = WAX;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255, 248, 243, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(sx, sy, r - 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = WAX_INK;
  ctx.font = `700 40px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.fillText('2050', sx, sy + 14);
  ctx.textAlign = 'left';

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas failed'))), 'image/png');
  });
}
