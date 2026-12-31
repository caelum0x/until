// What this device remembers of an office: the clerks it named, or the office it seals for.
import { kvDel, kvGet, kvPut } from './store/idb.ts';
import type { Appointment } from './until/chain-ops.ts';

export interface ClerkEntry { name: string; pk: string; appointment: Appointment }
export interface Post { appointment: Appointment; officeCode: string }

const CLERKS = 'office:clerks', POST = 'office:post';

export const loadClerks = async (): Promise<ClerkEntry[]> => (await kvGet<ClerkEntry[]>(CLERKS)) ?? [];

/** The newest appointment of a key stands for it. */
export async function keepClerk(entry: ClerkEntry): Promise<void> {
  await kvPut(CLERKS, [...(await loadClerks()).filter((c) => c.pk !== entry.pk), entry]);
}

export const loadPost = async (): Promise<Post | null> => (await kvGet<Post>(POST)) ?? null;
export const keepPost = (post: Post) => kvPut(POST, post);
export const leavePost = () => kvDel(POST);
