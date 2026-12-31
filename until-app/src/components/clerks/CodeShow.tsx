import { useMemo } from 'react';
import encodeQR from 'qr';

/** A code on paper: the square for a camera, the letters for a person. */
export function CodeShow({ code }: { code: string }) {
  const rows = useMemo(() => encodeQR(code, 'raw', { ecc: 'medium', border: 1 }), [code]);
  const path = rows.map((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
  return (
    <div className="sheet code-sheet">
      <svg viewBox={`0 0 ${rows.length} ${rows.length}`} role="img" aria-label={code} shapeRendering="crispEdges"><path d={path} fill="currentColor" /></svg>
      <p className="code-text">{code}</p>
    </div>
  );
}
