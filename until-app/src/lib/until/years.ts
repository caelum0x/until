// How many years is a signature short? The one number of the office: the year the document must still be true, minus the year its method is given up.
import type { PolicyAdvice } from '../pdf/nist.ts';

type Method = Pick<PolicyAdvice, 'status' | 'deprecatedAfter'> | null;

/** The last year one may lean on this signature. null: no end is known. Broken hashes ended before today. */
export function lastYear(method: Method, thisYear: number): number | null {
  if (!method || method.status === 'unknown' || method.status === 'post-quantum') return null;
  if (method.status === 'weak') return thisYear - 1;
  return method.deprecatedAfter;
}

export function yearsShort(mustHold: number, method: Method, thisYear: number): number {
  const last = lastYear(method, thisYear);
  return last === null ? 0 : Math.max(0, mustHold - last);
}

/** A folder: every document counts with its own years. */
export function documentYears(methods: Method[], mustHold: number, thisYear: number): number {
  return methods.reduce((sum, m) => sum + yearsShort(mustHold, m, thisYear), 0);
}
