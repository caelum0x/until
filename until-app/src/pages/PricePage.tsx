// What it costs, who needs it, what it costs us. Every number here was measured or is named as a proposal.
import { useI18n } from '../i18n.tsx';
import { PRICE } from '../components/price/words.ts';
import { txPage } from '../lib/explorer.ts';
import laws from '../data/laws.json';
import '../brand/price.css';

/** Gas of two real seals, read from their receipts on 1 January 2027. */
const SEALS = [{ gas: 431_539, tx: '0xd4a0bbd39c856cb1016962f99e79c6fb4fdefae6a05047fc801e815b8d50ba66' }, { gas: 304_101, tx: '0x10e05baf009337d29baf280f80980110a365f8840613fb564c25d13c61feb8c4' }];

export function PricePage() {
  const { lang } = useI18n(), w = PRICE[lang], number = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB');
  const day = (iso: string) => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
  const keys = Object.entries(laws.keys as Record<string, number>).sort((a, b) => b[1] - a[1]), rsa = keys.filter(([k]) => k.startsWith('RSA 2048')).reduce((n, [, v]) => n + v, 0);
  const l = { congress: laws.congress, read: laws.read, pages: number.format(laws.pages), signed: laws.signed, oldKeys: rsa, key: 'RSA 2048', on: day(laws.readAt), end: new Intl.ListFormat(lang === 'tr' ? 'tr-TR' : 'en-GB').format(laws.certificatesEnd.map(day)) };
  return (
    <div className="desk price">
      <h1 className="letter-title">{w.title}</h1>
      <p className="words-lead">{w.lead}</p>
      <dl className="prices">
        {w.rows.map(([who, what, more]) => <div key={who}><dt>{who}</dt><dd>{what}<small>{more}</small></dd></div>)}
      </dl>
      <p className="nobody">{w.nobody}</p>

      <h2 className="part">{w.who}</h2>
      <p className="words-lead">{w.whoLead}</p>
      <div className="sheet law-sheet">
        <p className="law-number">{w.laws(l)}</p>
        <p>{w.lawsNote(l)}</p>
        <p>{w.nist}</p>
      </div>
      <a className="main-button" href="#/office/constitution">{w.try}</a>
      <p className="small-print"><a href={laws.source} rel="noreferrer">{w.source}</a></p>

      <h2 className="part">{w.cost}</h2>
      <p className="words-lead">{w.costLead}</p>
      <table className="gas"><tbody>
        {SEALS.map((s, i) => <tr key={s.tx}><td><a href={txPage(s.tx)} rel="noreferrer">{i ? w.later : w.first}</a></td><td>{number.format(s.gas)} {w.gas}</td></tr>)}
      </tbody></table>
      <p className="small-print">{w.costNote}</p>
      <p className="small-print">{w.proposal}</p>
    </div>
  );
}
