// Our server carries what is too long for a code. It is not trusted: a key is checked against the code that was read
// in person, an appointment against the office's signature. Without a server, the same things travel as files.
import type { Appointment } from './until/chain-ops.ts';
import { clerkCode, readKey } from './until/codes.ts';

async function ask<T>(path: string, body?: unknown): Promise<T | null> {
  try {
    const res = await fetch(`/v1/office/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return res.ok && (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export const leaveKey = async (pk: string) => !!(await ask('key', { pk }));

export async function fetchKey(code: string): Promise<string | null> {
  const pk = readKey((await ask<{ pk: string }>(`key/${code}`))?.pk ?? '');
  return pk && clerkCode(pk) === code ? pk : null;
}

export const leaveAppointment = async (appointment: Appointment) => !!(await ask('appointment', { appointment }));
export const fetchAppointment = async (office: string, clerk: string) => (await ask<{ appointment: unknown }>(`appointment/${office}/${clerk}`))?.appointment ?? null;
