// The facts of a sealed commit: on the page where one seals it, and on the page of its seal.
import { useI18n } from '../../i18n.tsx';
import { contractPage } from '../../lib/explorer.ts';
import type { WorkRecord } from '../../lib/work/record.ts';
import { WORK } from './words.ts';

const clock = (iso: string | number, lang: string) => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(new Date(iso)) + ' UTC';

export function WorkFacts({ work, message, sealedAt }: { work: WorkRecord; message?: string; sealedAt?: number }) {
  const { lang } = useI18n(), w = WORK[lang];
  return (
    <dl className="facts work-facts">
      <div><dt>{w.fRepo}</dt><dd><a href={`https://${work.repo}`} rel="noreferrer">{work.repo.slice('github.com/'.length)}</a></dd></div>
      <div><dt>{w.fCommit}</dt><dd><a className="mono" href={`https://${work.repo}/commit/${work.commit}`} rel="noreferrer">{work.commit.slice(0, 10)}</a>{message && <small><bdi>{message}</bdi></small>}</dd></div>
      <div><dt>{w.fGit}</dt><dd>{clock(work.committed, lang)}<small>{w.typed}</small></dd></div>
      {work.contract && <div><dt>{w.fContract}</dt><dd><a className="mono" href={contractPage(work.contract)} rel="noreferrer">{`${work.contract.slice(0, 8)}…${work.contract.slice(-6)}`}</a><small>{w.codeSeen((work.block ?? 0).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-GB'))}</small></dd></div>}
      {sealedAt ? <div className="saw"><dt>{w.fSaw}</dt><dd>{clock(sealedAt * 1000, lang)}</dd></div> : null}
    </dl>
  );
}
