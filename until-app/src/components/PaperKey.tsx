import { useMemo, useState } from 'react';
import { useI18n } from '../i18n.tsx';
import { copyText } from '../lib/share/download.ts';
import { wordsToList } from '../lib/until/words.ts';

interface Props {
  words: string;
  onWritten: () => void;
  onSkip: () => void;
  continueLabel?: string;
}

const SAY = {
  en: {
    title: 'Write these on paper.', lead: 'They are the only way back. We do not have them, and nobody can send them to you again.',
    ask: (n: number) => `Which word is number ${n}?`, wrong: 'Not that one. Look at your paper.', next: 'I wrote them down', copy: 'Copy', copied: 'Copied. Paper is safer.',
    look: 'Show the words again', skip: 'Not now', skipTitle: 'Without the words', skipBody: 'The letter stays as it is, but if this device is lost you can never prove again that it was you.', stay: 'Back to the words', leave: 'Leave them', done: 'Good. Keep the paper apart from this device.',
  },
  tr: {
    title: 'Bunları kâğıda yaz.', lead: 'Geri dönmenin tek yolu bu kelimeler. Bizde yok, kimse sana bir daha gönderemez.',
    ask: (n: number) => `${n}. kelime hangisi?`, wrong: 'O değil. Kâğıdına bak.', next: 'Yazdım', copy: 'Kopyala', copied: 'Kopyalandı. Kâğıt daha güvenli.',
    look: 'Kelimeleri tekrar göster', skip: 'Şimdi değil', skipTitle: 'Kelimeler olmadan', skipBody: 'Mektup olduğu gibi kalır, ama bu cihaz kaybolursa onu senin yazdığını bir daha kanıtlayamazsın.', stay: 'Kelimelere dön', leave: 'Bırak', done: 'Güzel. Kâğıdı bu cihazdan ayrı sakla.',
  },
} as const;

/** Three words are asked back: whoever only pressed "written" has nothing on paper. */
function questions(list: string[]) {
  const seed = crypto.getRandomValues(new Uint32Array(24));
  const order = list.map((_, i) => i).sort((a, b) => seed[a] - seed[b]);
  return order.slice(0, 3).sort((a, b) => a - b).map((at, n) => {
    const others = order.filter((i) => list[i] !== list[at]).slice(3 + n * 3, 6 + n * 3).map((i) => list[i]);
    const slot = seed[n] % 4;
    return { at, choices: [...others.slice(0, slot), list[at], ...others.slice(slot)] };
  });
}

export function PaperKey({ words, onWritten, onSkip, continueLabel }: Props) {
  const { lang } = useI18n();
  const say = SAY[lang];
  const list = useMemo(() => wordsToList(words), [words]);
  const [asked, setAsked] = useState<ReturnType<typeof questions> | null>(null);
  const [at, setAt] = useState(0);
  const [wrong, setWrong] = useState(false);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (leaving) {
    return (
      <section className="words-page">
        <h1 className="letter-title">{say.skipTitle}</h1>
        <p className="words-lead">{say.skipBody}</p>
        <button type="button" className="main-button" onClick={() => setLeaving(false)}>{say.stay}</button>
        <button type="button" className="quiet" onClick={onSkip}>{say.leave}</button>
      </section>
    );
  }

  if (asked && at >= asked.length) {
    return (
      <section className="words-page">
        <h1 className="letter-title">{say.done}</h1>
        <button type="button" className="main-button" onClick={onWritten}>{continueLabel ?? 'OK'}</button>
      </section>
    );
  }

  if (asked) {
    const q = asked[at];
    return (
      <section className="words-page">
        <h1 className="letter-title" aria-live="polite">{say.ask(q.at + 1)}</h1>
        <div className="choices">
          {q.choices.map((c) => (
            <button key={c} type="button" onClick={() => { if (c === list[q.at]) { setAt(at + 1); setWrong(false); } else setWrong(true); }}>{c}</button>
          ))}
        </div>
        <p className="seal-under told" role="status">{wrong ? say.wrong : `${at + 1} / ${asked.length}`}</p>
        <button type="button" className="quiet" onClick={() => { setAsked(null); setAt(0); setWrong(false); }}>{say.look}</button>
      </section>
    );
  }

  return (
    <section className="words-page">
      <h1 className="letter-title">{say.title}</h1>
      <p className="words-lead">{say.lead}</p>
      <ol className="word-sheet">{list.map((word, i) => <li key={i}><span>{i + 1}</span>{word}</li>)}</ol>
      <button type="button" className="main-button" onClick={() => { setAsked(questions(list)); setAt(0); window.scrollTo({ top: 0 }); }}>{say.next}</button>
      <div className="two">
        <button type="button" className="quiet" onClick={async () => { if (await copyText(words)) setCopied(true); }}>{copied ? say.copied : say.copy}</button>
        {!copied && <button type="button" className="quiet" onClick={() => setLeaving(true)}>{say.skip}</button>}
      </div>
    </section>
  );
}
