// Is this appointment really the office's word for this key? Asked before a clerk's phone takes it in, and before our server passes it on.
import type { ChainRef } from './abi.ts';
import { judge } from './authority.ts';
import type { Appointment } from './chain-ops.ts';
import { officeCode } from './codes.ts';
import { plainName } from './names.ts';

/** The appointment a text holds, when the office's key signed it for exactly this clerk key; otherwise null. */
export function readAppointment(said: unknown, clerkPk: string, chain: ChainRef, office?: string): Appointment | null { // office: left out only by our server, which checks the signature alone
  try {
    const a = (typeof said === 'string' ? JSON.parse(said) : said) as Appointment;
    if (a?.v !== 1 || !Array.isArray(a.because)) return null;
    if (office && officeCode(a.id) !== office) return null;
    const judged = judge({ id: a.id, dailyPk: clerkPk, paperPk: a.paperPk, first: a.first, because: a.because }, chain);
    if (judged.missing || !judged.clerk) return null;
    // of all that is said about clerks only the sentence that was proven goes on
    return { v: 1, id: a.id, paperPk: a.paperPk, first: a.first, name: plainName(a.name), because: a.because.filter((b) => b.is === 'changed' || b === judged.clerk) };
  } catch {
    return null;
  }
}

/** The sentence in the appointment that is about this key: until when, and how many documents. */
export function termsOf(a: Appointment, clerkPk: string) {
  const said = a.because.find((b) => b.is === 'appointed' && b.clerkPk.toLowerCase() === clerkPk.toLowerCase());
  return said?.is === 'appointed' ? { until: said.until, maxDocuments: said.maxDocuments } : null;
}
