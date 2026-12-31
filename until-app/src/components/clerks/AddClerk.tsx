import { useState } from 'react';
import { getChain } from '../../lib/client.ts';
import { myKeys } from '../../lib/keys.ts';
import { fetchKey, leaveAppointment } from '../../lib/mailbox.ts';
import { keepClerk, type ClerkEntry } from '../../lib/office-store.ts';
import { appointClerk, enrollSigner } from '../../lib/until/chain-ops.ts';
import { clerkCode, officeCode, readCode, readKey } from '../../lib/until/codes.ts';
import { plainText } from '../../lib/until/names.ts';
import { CodeRead } from './CodeRead.tsx';
import { CodeShow } from './CodeShow.tsx';
import { appointmentFile } from './ClerkList.tsx';
import type { ClerkWords } from './words.ts';

const MANY = [10, 100, 1000];
const MONTHS = [1, 6, 12];
type Step = { at: 'show' } | { at: 'read' } | { at: 'who'; pk: string } | { at: 'done'; entry: ClerkEntry; sent: boolean };

/** Show our code, read theirs, say how much, done. */
export function AddClerk({ w, signerId, onDone }: { w: ClerkWords; signerId: string; onDone: () => void }) {
  const [step, setStep] = useState<Step>({ at: 'show' });
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [many, setMany] = useState(MANY[1]);
  const [months, setMonths] = useState(MONTHS[2]);
  const [busy, setBusy] = useState(false);
  const go = (next: Step) => { setNote(''); setStep(next); window.scrollTo({ top: 0 }); };

  async function theirs(text: string) {
    const whole = readKey(text);
    if (whole) return go({ at: 'who', pk: whole });
    const code = readCode('clerk', text);
    if (!code) return setNote(w.notCode);
    const pk = await fetchKey(code);
    if (pk) go({ at: 'who', pk });
    else setNote(w.noKey);
  }

  async function appoint(pk: string) {
    setBusy(true);
    setNote('');
    try {
      const { signer, stored } = await myKeys(), chain = await getChain();
      await enrollSigner(chain, signer, stored.name);
      const until = new Date();
      until.setMonth(until.getMonth() + months);
      const appointment = await appointClerk(chain, signer, pk, Math.floor(until.getTime() / 1000), many, stored.name);
      const entry = { name: plainText(name, 60) || clerkCode(pk), pk, appointment };
      await keepClerk(entry);
      go({ at: 'done', entry, sent: await leaveAppointment(appointment) });
    } catch (e) {
      console.error('appoint', e);
      setNote(w.failed);
    } finally { setBusy(false); }
  }

  const told = note && <p className="seal-under told" role="alert">{note}</p>;
  if (step.at === 'show') return (
    <>
      <h1 className="letter-title">{w.show}</h1>
      <CodeShow code={officeCode(signerId)} />
      <button type="button" className="main-button" onClick={() => go({ at: 'read' })}>{w.readTheirs}</button>
      <button type="button" className="quiet" onClick={onDone}>{w.back}</button>
    </>
  );
  if (step.at === 'read') return (
    <>
      <h1 className="letter-title">{w.theirs}</h1>
      <CodeRead w={w} onText={(t) => void theirs(t)} />
      {told}
      <button type="button" className="quiet" onClick={() => go({ at: 'show' })}>{w.back}</button>
    </>
  );
  if (step.at === 'who') return (
    <form onSubmit={(e) => { e.preventDefault(); void appoint(step.pk); }}>
      <h1 className="letter-title">{w.who}</h1>
      <div className="sheet form-sheet">
        <label>{w.name}<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" /></label>
        <fieldset><legend>{w.howMany}</legend>{MANY.map((n) => <button key={n} type="button" aria-pressed={many === n} onClick={() => setMany(n)}>{n}</button>)}</fieldset>
        <fieldset><legend>{w.howLong}</legend>{MONTHS.map((n) => <button key={n} type="button" aria-pressed={months === n} onClick={() => setMonths(n)}>{w.months(n)}</button>)}</fieldset>
        <p className="code-text small">{clerkCode(step.pk)}</p>
      </div>
      <button type="submit" className="main-button" disabled={busy || !name.trim()}>{w.appoint}</button>
      {told}
      <button type="button" className="quiet" onClick={onDone}>{w.back}</button>
    </form>
  );
  return (
    <>
      <h1 className="letter-title" role="status">{w.done}</h1>
      <p className="words-lead">{step.sent ? w.donePhone : w.doneFile}</p>
      <button type="button" className="main-button" onClick={onDone}>{w.finish}</button>
      <button type="button" className="quiet" onClick={() => appointmentFile(step.entry)}>{w.giveFile}</button>
    </>
  );
}
