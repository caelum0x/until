// IndexedDB key-value store. Everything local (signers, letters, stand-in chain state) lives here.
const DB_NAME = 'until-app';
const DB_VERSION = 1;
const STORE = 'kv';

let openPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (openPromise) return openPromise;
  openPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('this browser has no local storage (IndexedDB)'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('cannot open local storage'));
  });
  return openPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('local storage failed'));
    t.onabort = () => reject(t.error ?? new Error('local storage aborted'));
  }));
}

export async function kvGet<T>(key: string): Promise<T | null> {
  try {
    const v = await tx<T | undefined>('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
    return v === undefined ? null : v;
  } catch {
    return null;
  }
}

export async function kvPut(key: string, value: unknown): Promise<void> {
  await tx('readwrite', (s) => s.put(value, key) as IDBRequest<IDBValidKey>);
}

/** Reads and writes in one go: no other tab comes between. What `next` returns stands there afterwards, and is the answer. */
export function kvChange<T>(key: string, next: (now: T | undefined) => T): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite'), store = t.objectStore(STORE), get = store.get(key);
    let out: T;
    get.onsuccess = () => {
      try { out = next(get.result as T | undefined); store.put(out, key); } catch (e) { t.abort(); reject(e); }
    };
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error ?? new Error('local storage failed'));
  }));
}

export async function kvDel(key: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(key) as IDBRequest<undefined>);
}

export async function kvKeys(prefix: string): Promise<string[]> {
  const keys = await tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>);
  return keys.filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));
}

export async function kvGetAll<T>(prefix: string): Promise<T[]> {
  const keys = await kvKeys(prefix);
  const out: T[] = [];
  for (const k of keys) {
    const v = await kvGet<T>(k);
    if (v !== null) out.push(v);
  }
  return out;
}
