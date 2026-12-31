// The files that decide who may seal, read into the build from both source folders.
/// <reference types="vite/client" />
import { useState } from 'react';

const FILES = import.meta.glob<string>(
  ['../../../../until-core/contracts/src/{SealBook,SealBookStore,PQ}.sol', '../../../../until-core/relay/validate.mjs', '../../lib/until/{authority,proof}.ts'],
  { query: '?raw', import: 'default' },
);
const shortName = (path: string) => (path.includes('until-core') ? path.slice(path.indexOf('until-core')) : `until-app/src/${path.replace('../../', '')}`);

export function Source() {
  const [open, setOpen] = useState<{ path: string; text: string } | null>(null);
  async function show(path: string) {
    if (open?.path === path) { setOpen(null); return; }
    setOpen({ path, text: await FILES[path]() });
  }
  return (
    <ul className="lines">
      {Object.keys(FILES).map((path) => (
        <li key={path}>
          <button type="button" className="inline mono" aria-expanded={open?.path === path} onClick={() => show(path)}>{shortName(path)}</button>
          {open?.path === path && <pre className="source-text">{open.text}</pre>}
        </li>
      ))}
    </ul>
  );
}
