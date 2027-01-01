import { forwardRef, useEffect, useMemo, useState } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { saveLetter, type LetterRecord } from '../lib/store/repo.ts';
import { letterFileJson, letterFileName, verifyLetter, firstLineOf } from '../lib/until/letter.ts';
import { copyText, downloadText, shareFile } from '../lib/share/download.ts';
import { countryOptions } from '../lib/countries.ts';
import { Envelope } from './letter/Envelope.tsx';
import { WORDS } from './letter/words.ts';
import { letterPicture } from './letter/picture.ts';
import { PaperKey } from './PaperKey.tsx';

interface Props {
  rec: LetterRecord | null;
  settled: boolean;
  saveFailed: boolean;
  chainMode: 'standin' | 'relay' | null;
  words: string;
  onPaper: (written: boolean) => Promise<void>;
  onAgain: () => void;
}

/** What one sees when the seal has fallen. Until then only the envelope is there and nothing can be pressed. */
export const LetterDone = forwardRef<HTMLDivElement, Props>(function LetterDone({ rec, settled, saveFailed, chainMode, words, onPaper, onAgain }, envelope) {
  const { t, lang } = useI18n();
  const w = WORDS[lang];
  const [kept, setKept] = useState(false);
  const [sent, setSent] = useState(false);
  const [showWords, setShowWords] = useState(false);
  const [checked, setChecked] = useState<boolean | null>(null);
  const [picture, setPicture] = useState<Blob | null>(null);

  useEffect(() => { // ready before it is asked for: iOS only shares what is there at the touch
    if (!rec) return;
    let alive = true;
    letterPicture(firstLineOf(rec.text), location.host).then((b) => { if (alive) setPicture(b); }, (e) => console.error('picture', e));
    return () => { alive = false; };
  }, [rec]);

  const when = rec ? new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date((rec.proof.chain.time || rec.createdAt) * 1000)) : '';

  function keep() {
    if (!rec) return;
    downloadText(letterFileJson(rec), letterFileName(rec));
    setKept(true);
  }

  async function send() {
    if (!rec) return;
    const blob = picture ?? await letterPicture(firstLineOf(rec.text), location.host);
    const address = chainMode === 'relay' ? `${location.origin}/s/${rec.proof.seal.id}` : location.origin; // the seal, never the text
    if (await shareFile(blob, 'until-2050.png', 'until', address) === 'downloaded') await copyText(address);
    setSent(true);
  }

  if (showWords && words) {
    return (
      <div className="desk plain">
        <PaperKey words={words} onWritten={async () => { await onPaper(true); setShowWords(false); }} onSkip={async () => { await onPaper(false); setShowWords(false); }} continueLabel={w.backDone} />
      </div>
    );
  }

  return (
    <div className={`desk sealed${settled ? ' settled' : ''}`} aria-busy={!settled}>
      <h1 className="sealed-title" role="status">{settled && <>{w.sealed[0]}<br />{w.sealed[1]}</>}</h1>
      <Envelope ref={envelope} still={settled} />
      <p className="writes" role="status">{!settled && w.writing}</p>
      <div className="after" inert={!settled}>
        <dl className="facts">
          <div><dt>{w.signed}</dt><dd>{when}</dd></div>
          <div><dt>{w.by}</dt><dd>{w.byKey}</dd></div>
          <div><dt>{w.anyone}</dt><dd>{w.without}</dd></div>
        </dl>
        {saveFailed && <p className="told" role="alert">{t('letter.kept.notSaved')}</p>}
        <button type="button" className="main-button" onClick={keep}>{kept ? w.kept : w.keep}</button>
        <button type="button" className="quiet" onClick={send}>{sent ? w.sent : w.send}</button>

        {words && (
          <section className="note-card">
            <h2>{w.back}</h2>
            <p>{w.backWhy}</p>
            <button type="button" className="btn" onClick={() => { setShowWords(true); window.scrollTo({ top: 0 }); }}>{w.backDo}</button>
          </section>
        )}

        {rec && (
          <details className="more">
            <summary>{w.what}</summary>
            <dl className="kv">
              <dt>{t('kept.signature')}</dt><dd>ML-DSA-65{rec.proof.seal.forLife ? ' + SLH-DSA-SHA2-128s' : ''}</dd>
              <dt>{t('common.sealId')}</dt><dd className="mono">{rec.proof.seal.id}</dd>
              <dt>signer</dt><dd className="mono">{rec.proof.signer.id}</dd>
              {rec.salt && <><dt>{w.chance}</dt><dd className="mono">{rec.salt}</dd></>}
              {rec.proof.chain.tx ? <><dt>{t('common.tx')}</dt><dd className="mono">{rec.proof.chain.tx}</dd></> : null}
              <dt>{t('common.time')}</dt><dd>{formatDate(rec.proof.chain.time || rec.createdAt, lang)}</dd>
            </dl>
            <button type="button" className="btn small" onClick={() => setChecked(verifyLetter(rec).ok)}>{t('kept.check')}</button>
            {checked !== null && <p className={checked ? 'said' : 'told'} role="status">{checked ? t('kept.verified') : t('kept.notVerified')}</p>}
            {chainMode === 'standin' && <p>{t('app.standin')}</p>}
            <p>{w.how}</p>
          </details>
        )}
        {rec && chainMode === 'relay' && <Wall rec={rec} />}
        <button type="button" className="quiet" onClick={onAgain}>{w.again}</button>
      </div>
    </div>
  );
});

function Wall({ rec }: { rec: LetterRecord }) {
  const { t, lang } = useI18n();
  const countries = useMemo(() => countryOptions(lang), [lang]);
  const [country, setCountry] = useState(rec.country ?? '');
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(rec.onWall);
  const [error, setError] = useState('');

  async function put() {
    setBusy(true); setError('');
    try {
      const res = await fetch('/v1/wall', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ proof: rec.proof, text: rec.text, salt: rec.salt, to: rec.to, country: country || null, firstLine: firstLineOf(rec.text) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `HTTP ${res.status}`);
      await saveLetter({ ...rec, onWall: true, country: country || undefined }).catch((e) => console.error('kept only in memory', e));
      setOn(true);
    } catch (e) {
      setError(t('letter.wall.error', { reason: e instanceof Error ? e.message : 'unknown' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="more">
      <summary>{t('letter.wall.put')}</summary>
      <p>{t('letter.wall.note')}</p>
      {on ? <p className="said">{t('letter.wall.on')}</p> : (
        <div className="row">
          <select className="select" aria-label={t('letter.wall.country')} value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">{t('letter.wall.country.none')}</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
          <button type="button" className="btn" disabled={busy} onClick={put}>{busy ? t('common.loading') : t('letter.wall.put')}</button>
        </div>
      )}
      {error && <p className="told" role="alert">{error}</p>}
    </details>
  );
}
