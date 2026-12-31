// One page for judges: what it is, a letter on the chain, the attacks, what it costs, where it lives, what is missing.
import { useEffect, useState } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { useChain } from '../chain-context.tsx';
import type { Health } from '../lib/until/adapter.ts';
import { RealLetter } from '../components/judges/RealLetter.tsx';
import { Attacks } from '../components/judges/Attacks.tsx';
import { Source } from '../components/judges/Source.tsx';
import { JUDGES } from '../components/judges/words.ts';
import measured from '../data/gas.json';

const CHECKS = ['ML-DSA-65 0x786c617965720000000000000000000000000100', 'SLH-DSA-SHA2-128s 0x786c617965720000000000000000000000000101'];

export function JudgesPage() {
  const { lang } = useI18n();
  const w = JUDGES[lang];
  const { chain, error } = useChain();
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => { chain?.health().then(setHealth, (e) => console.warn('health', e)); }, [chain]);

  const onChain = health && health.standin === false;
  const number = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB');
  return (
    <div className="desk">
      <h1 className="letter-title">{w.title}</h1>
      {w.intro.map((s) => <p className="intro" key={s}>{s}</p>)}
      {error && <p className="words-lead" role="alert">{w.failed}</p>}
      {health && chain && <p className="small-print which-chain">{onChain ? w.real : chain.mode === 'relay' ? w.practiceServer : w.practiceDevice}</p>}

      <h2 className="part">{w.attackPart}</h2>
      <p className="words-lead">{w.attackLead}</p>
      {chain && <Attacks chain={chain} />}

      <h2 className="part">{w.letterPart}</h2>
      {chain && <RealLetter chain={chain} />}

      <h2 className="part">{w.gasPart}</h2>
      <table className="gas">
        <tbody>
          {(Object.keys(w.op) as (keyof typeof w.op)[]).map((op) => <tr key={op}><td>{w.op[op]}</td><td>{number.format(measured.gas[op])}</td></tr>)}
        </tbody>
      </table>
      <p className="small-print">{w.gasNote(measured.block, formatDate(measured.at, lang), measured.checks)}</p>
      <p className="small-print">{w.gasSource(measured.source, measured.contract, measured.contractSha256.slice(0, 16))}</p>

      <h2 className="part">{w.addressPart}</h2>
      {health && (onChain ? (
        <dl className="facts">
          <div><dt>{w.chain}</dt><dd>{health.chainId}</dd></div>
          <div className="tall"><dt>{w.contract}</dt><dd className="mono">{health.contract}</dd></div>
          <div className="tall"><dt>{w.relay}</dt><dd className="mono">{health.relay}</dd></div>
        </dl>
      ) : <p className="words-lead">{w.notDeployed}</p>)}
      <p className="small-print">{w.builtIn}: {CHECKS.join(' · ')}</p>

      <h2 className="part">{w.sourcePart}</h2>
      <p className="words-lead">{w.sourceLead}</p>
      <Source />
      {health?.source && <p className="small-print"><a href={health.source} rel="noreferrer">{w.sourceAll}</a></p>}

      <h2 className="part">{w.notPart}</h2>
      <ul className="lines">
        {health && !onChain && <li>{w.notDeployed1}</li>}
        {w.notDone.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );
}
