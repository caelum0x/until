import { useEffect, useRef, useState } from 'react';
import decodeQR from 'qr/decode.js';
import type { ClerkWords } from './words.ts';

const EVERY = 250; // ms between looks
const WIDEST = 800; // px of a frame that is looked at
const MOST_TEXT = 200_000; // a key is 4,000 letters, an appointment about 40,000

function decodeFrom(source: CanvasImageSource, width: number, height: number, canvas: HTMLCanvasElement): string | null {
  const scale = Math.min(1, WIDEST / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const paint = canvas.getContext('2d', { willReadFrequently: true })!;
  paint.drawImage(source, 0, 0, canvas.width, canvas.height);
  try {
    return decodeQR(paint.getImageData(0, 0, canvas.width, canvas.height));
  } catch {
    return null; // no code in this picture
  }
}

/** A file is a picture of a code, or text. What is neither is nothing, and the page says so. */
async function textOf(file: File): Promise<string> {
  try {
    if (!file.type.startsWith('image/')) return file.size > MOST_TEXT ? '' : await file.text();
    const picture = await createImageBitmap(file);
    return decodeFrom(picture, picture.width, picture.height, document.createElement('canvas')) ?? '';
  } catch (e) { console.warn('picture', e); return ''; }
}

interface Props { w: ClerkWords; onText: (text: string) => void; openLabel?: string }

/** Three ways in, because cameras fail: the camera, pasted text, a file. */
export function CodeRead({ w, onText, openLabel }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [blind, setBlind] = useState(false);
  const [typed, setTyped] = useState('');
  const told = useRef(onText);
  told.current = onText;

  useEffect(() => {
    let alive = true, stream: MediaStream | null = null, timer = 0, last = '';
    const canvas = document.createElement('canvas');
    const look = () => {
      const v = video.current;
      const found = v && v.videoWidth ? decodeFrom(v, v.videoWidth, v.videoHeight, canvas) : null;
      if (found && found !== last) { last = found; told.current(found); }
      timer = window.setTimeout(look, EVERY);
    };
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.current!.srcObject = stream;
      await video.current!.play();
      look();
    })().catch((e) => { console.warn('camera', e); if (alive) setBlind(true); });
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  return (
    <>
      {blind ? <p className="seal-under told" role="status">{w.noCamera}</p> : (
        <figure className="finder"><video ref={video} muted playsInline aria-label={w.point} /><figcaption>{w.point}</figcaption></figure>
      )}
      <form className="paste" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) told.current(typed); }}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={w.paste} aria-label={w.paste} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
        <button type="submit" disabled={!typed.trim()}>{w.read}</button>
      </form>
      <label className="quiet file-way">
        {openLabel ?? w.open}
        <input type="file" className="sr-only" accept=".json,.txt,image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void textOf(f).then((t) => told.current(t)); e.target.value = ''; }} />
      </label>
    </>
  );
}
