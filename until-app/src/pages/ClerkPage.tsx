// The clerk's side: read the office's code, show your own, and seal.
import { useEffect, useState } from 'react';
import { formatDate, useI18n } from '../i18n.tsx';
import { getChain } from '../lib/client.ts';
import { myKeys } from '../lib/keys.ts';
import { fetchAppointment, leaveKey } from '../lib/mailbox.ts';
import { keepPost, leavePost, loadPost, type Post } from '../lib/office-store.ts';
import { readAppointment, termsOf } from '../lib/until/appointment.ts';
import { keyHash } from '../lib/until/authority.ts';
import { toHex } from '../lib/until/bytes.ts';
import { clerkCode, keyFile, readCode } from '../lib/until/codes.ts';
import type { ClerkState } from '../lib/until/adapter.ts';
import { downloadText } from '../lib/share/download.ts';
import { CodeRead } from '../components/clerks/CodeRead.tsx';
import { CodeShow } from '../components/clerks/CodeShow.tsx';
import { CLERKS, numberIn } from '../components/clerks/words.ts';

const ASK_EVERY = 2000;

export function ClerkPage() {
  const { lang } = useI18n();
  const w = CLERKS[lang];
  const [post, setPost] = useState<Post | null | undefined>(undefined);
  const [office, setOffice] = useState('');
  const [pk, setPk] = useState('');
  const [state, setState] = useState<ClerkState | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    Promise.all([loadPost(), myKeys()]).then(([p, k]) => { setPk(toHex(k.signer.daily.publicKey)); setPost(p); })
      .catch((e) => { console.error('clerk', e); setNote(w.failed); });
  }, []);

  /** Takes an appointment in only when the office whose code was read here signed it for this very phone. */
  async function accept(said: unknown, from: string): Promise<boolean> {
    const appointment = readAppointment(said, pk, await (await getChain()).config(), from);
    if (!appointment) return false;
    const next = { appointment, officeCode: from };
    await keepPost(next);
    setPost(next);
    setNote('');
    return true;
  }

  // waiting: ask our server now and then whether the office has answered
  useEffect(() => {
    if (!office || post || !pk) return;
    let alive = true, timer = 0;
    void leaveKey(pk);
    const ask = async () => {
      const said = await fetchAppointment(office, clerkCode(pk));
      if (!alive || (said && (await accept(said, office)))) return;
      timer = window.setTimeout(ask, ASK_EVERY);
    };
    void ask();
    return () => { alive = false; clearTimeout(timer); };
  }, [office, post, pk]);

  useEffect(() => {
    if (!post) return;
    let alive = true;
    getChain().then((c) => c.clerk(post.appointment.id, keyHash(pk))).then((s) => { if (alive) setState(s); }, (e) => console.error('chain', e));
    return () => { alive = false; };
  }, [post, pk]);

  if (post === undefined) return <div className="desk">{note && <p className="seal-under told" role="alert">{note}</p>}</div>;

  if (post) {
    const terms = termsOf(post.appointment, pk), over = state && !state.active;
    return (
      <div className="desk">
        <h1 className="letter-title" role="status">{over ? w.refused : w.youSeal(post.appointment.name || w.unnamed)}</h1>
        {!over && terms && <p className="words-lead">{w.left(numberIn(lang, state?.usedDocuments ?? 0), numberIn(lang, terms.maxDocuments), formatDate(terms.until, lang))}</p>}
        {!over && <a className="main-button as-link" href="#/office">{w.sealPaper}</a>}
        <button type="button" className="quiet" onClick={() => { void leavePost().then(() => { setPost(null); setOffice(''); setState(null); }); }}>{w.leave}</button>
      </div>
    );
  }

  if (!office) return (
    <div className="desk">
      <h1 className="letter-title">{w.readOffice}</h1>
      <CodeRead w={w} onText={(t) => {
        const code = readCode('office', t);
        if (code) { setOffice(code); setNote(''); window.scrollTo({ top: 0 }); }
        else setNote(w.notCode);
      }} />
      {note && <p className="seal-under told" role="alert">{note}</p>}
      <a className="quiet link" href="#/office/clerks">{w.back}</a>
    </div>
  );

  return (
    <div className="desk">
      <h1 className="letter-title">{w.showYours}</h1>
      <CodeShow code={clerkCode(pk)} />
      <p className="seal-under" role="status">{w.waiting}</p>
      <label className="quiet file-way">
        {w.openTheirs}
        <input type="file" className="sr-only" accept=".json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((t) => accept(t, office)).then((ok) => { if (!ok) setNote(w.notMine); }); e.target.value = ''; }} />
      </label>
      <button type="button" className="quiet" onClick={() => downloadText(keyFile(pk), 'until-clerk-key.json')}>{w.myKey}</button>
      {note && <p className="seal-under told" role="alert">{note}</p>}
      <button type="button" className="quiet" onClick={() => setOffice('')}>{w.back}</button>
    </div>
  );
}
