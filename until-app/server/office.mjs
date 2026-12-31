// Between an office and a clerk: a mailbox for the clerk's key and then the appointment (nothing secret, nothing kept past a day),
// and what the chain says of a clerk.
import { clerkCode, officeCode, readCode, readKey } from '../src/lib/until/codes.ts';
import { readAppointment } from '../src/lib/until/appointment.ts';

const DAY = 86_400_000;
const MOST = 2000; // of each kind; the oldest goes first
const PER_HOUR = 60;

function shelf() {
  const held = new Map();
  return {
    put(key, value, now = Date.now()) {
      held.delete(key);
      held.set(key, { value, at: now });
      if (held.size > MOST) held.delete(held.keys().next().value);
    },
    get(key, now = Date.now()) {
      const found = held.get(key);
      return found && now - found.at < DAY ? found.value : null;
    },
  };
}

export function mailbox(chain) {
  const keys = shelf(), appointments = shelf(), posted = new Map();
  const tooMany = (ip) => {
    const hour = Math.floor(Date.now() / 3_600_000), rec = posted.get(ip);
    const count = rec?.hour === hour ? rec.count + 1 : 1;
    posted.set(ip, { hour, count });
    return count > PER_HOUR;
  };

  /** @returns {[number, object]} status and answer */
  return async function handle(method, path, ip, readBody) {
    const [kind, first, second] = path.split('/');
    if (method === 'GET' && kind === 'clerk') { // what the chain says of a clerk; null: never appointed
      if (![first, second].every((h) => /^0x[0-9a-fA-F]{64}$/.test(h ?? ''))) return [400, { error: 'bad-args', message: 'a signer and a key are 0x and 64 characters' }];
      const c = await chain.clerk(first.toLowerCase(), second.toLowerCase());
      return [200, c && { until: c.until, maxDocuments: c.maxDocuments, usedDocuments: c.usedDocuments, active: c.dismissedAt === null, epoch: c.epoch }];
    }
    if (method === 'GET' && kind === 'key') {
      const pk = keys.get(readCode('clerk', first ?? ''));
      return pk ? [200, { pk }] : [404, { error: 'not-found', message: 'no key under this code' }];
    }
    if (method === 'GET' && kind === 'appointment') {
      const found = appointments.get(`${readCode('office', first ?? '')}:${readCode('clerk', second ?? '')}`);
      return [200, { appointment: found }]; // null while the office has not answered
    }
    if (method !== 'POST') return [404, { error: 'not-found', message: 'no such endpoint' }];
    if (tooMany(ip)) return [429, { error: 'limit', message: 'too many from this address in an hour' }];
    const body = await readBody();
    if (kind === 'key') {
      const pk = readKey(String(body.pk ?? ''));
      if (!pk) return [400, { error: 'bad-args', message: 'that is not a key' }];
      keys.put(clerkCode(pk), pk);
      return [200, { code: clerkCode(pk) }];
    }
    if (kind === 'appointment') {
      const said = body.appointment, pk = said?.because?.at?.(-1)?.clerkPk;
      const real = pk && readAppointment(said, pk, chain.config);
      if (!real) return [400, { error: 'bad-args', message: 'the office did not sign this appointment' }];
      appointments.put(`${officeCode(real.id)}:${clerkCode(pk)}`, real);
      return [200, { ok: true }];
    }
    return [404, { error: 'not-found', message: 'no such endpoint' }];
  };
}
