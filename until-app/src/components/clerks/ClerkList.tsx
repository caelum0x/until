import { useState } from 'react';
import { formatDate } from '../../i18n.tsx';
import type { Lang } from '../../text.ts';
import type { ClerkEntry } from '../../lib/office-store.ts';
import type { ClerkState } from '../../lib/until/adapter.ts';
import { downloadText } from '../../lib/share/download.ts';
import { termsOf } from '../../lib/until/appointment.ts';
import { CLERKS, numberIn } from './words.ts';

export interface ClerkRow extends ClerkEntry { state: ClerkState | null; epoch: number | null }

export const appointmentFile = (c: ClerkEntry) => downloadText(JSON.stringify(c.appointment, null, 2) + '\n', `clerk-${c.name.replace(/[^\p{L}\p{N}]+/gu, '-') || 'until'}.json`);

/** Every clerk: how many documents it may seal and has sealed, and whether it still may. */
export function ClerkList({ rows, lang, onTakeBack }: { rows: ClerkRow[]; lang: Lang; onTakeBack: (c: ClerkRow) => void }) {
  const w = CLERKS[lang];
  const [sure, setSure] = useState('');
  return (
    <ul className="clerk-list">
      {rows.map((c) => {
        const terms = termsOf(c.appointment, c.pk), s = c.state;
        const over = !s ? '' : !s.active ? w.takenBack : c.epoch !== null && s.epoch !== c.epoch ? w.oldKey : s.until * 1000 < Date.now() ? w.ranOut : '';
        return (
          <li key={c.pk} className={`sheet${over ? ' over' : ''}`}>
            <p className="clerk-name">{c.name}</p>
            <p className="clerk-facts">
              {w.sealedOf(s ? numberIn(lang, s.usedDocuments) : '?', numberIn(lang, s?.maxDocuments ?? terms?.maxDocuments ?? 0))}
              <br />{over || w.until(formatDate(s?.until ?? terms?.until ?? 0, lang))}
            </p>
            {!over && (
              <div className="read-tools">
                <button type="button" className={sure === c.pk ? 'sure' : ''} onClick={() => { if (sure === c.pk) { setSure(''); onTakeBack(c); } else setSure(c.pk); }}>{sure === c.pk ? w.takeBackSure : w.takeBack}</button>
                <button type="button" onClick={() => appointmentFile(c)}>{w.file}</button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
