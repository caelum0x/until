import type { CSSProperties } from 'react';
import type { OfficeWords } from './words.ts';

interface Props { from: number; last: number | null; must: number; onMust: (year: number) => void; w: OfficeWords }

/** The line of years. Black: how long the method carries. Red: what is missing. The red dot is what one moves. */
export function YearLine({ from, last, must, onMust, w }: Props) {
  const end = from + 100, at = (y: number) => `${((Math.min(Math.max(y, from), end) - from) / (end - from)) * 100}%`;
  const carries = last === null ? must : Math.min(last, must), short = last !== null && must > last;
  return (
    <div className="years" style={{ '--carries': at(carries), '--must': at(must) } as CSSProperties}>
      <div className="years-top">
        {last !== null && last > from && <span className="years-last" style={{ left: at(last) }}><small>{w.method}</small>{last}</span>}
        <output className={`years-must${short ? ' short' : ''}`} style={{ left: at(must) }}><small>{w.paper}</small>{must}</output>
      </div>
      <div className="years-track" aria-hidden="true"><i className="carries" />{short && <i className="missing" />}{last !== null && last > from && <b style={{ left: at(last) }} />}</div>
      <input type="range" min={from + 1} max={end} value={must} onChange={(e) => onMust(Number(e.target.value))} aria-label={`${w.mustHold} ${must}`} />
      <div className="years-foot"><span>{from}</span><span>{end}</span></div>
    </div>
  );
}
