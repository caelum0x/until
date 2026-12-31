// What a stranger needs to know of a signed PDF, taken from everything the reader finds.
import type { PdfScanReport, PdfSignatureInfo } from '../../lib/pdf/signatures.ts';
import type { PolicyAdvice } from '../../lib/pdf/nist.ts';
import { plainText } from '../../lib/until/names.ts';

export type Verdict = 'none' | 'broken' | 'changed' | 'weak' | 'short' | 'lasts' | 'unknown';
export interface Reading { verdict: Verdict; signature: PdfSignatureInfo | null; policy: PolicyAdvice | null; others: number; who: string; when: number | null; method: string }

const holds = (s: PdfSignatureInfo) => s.status === 'valid' || (s.status === 'changed' && s.coveredByLaterSignature !== null);

export function readingOf(report: PdfScanReport): Reading {
  const all = report.signatures;
  // the one that says most about the file: a broken one first, then a changed one, then the latest that holds
  const main = all.find((s) => s.status === 'invalid' || s.status === 'unreadable' || s.status === 'suspect') ?? all.find((s) => !holds(s)) ?? all.at(-1) ?? null;
  const policy = main?.policy ?? null;
  const verdict: Verdict = !main ? 'none' : main.status === 'changed' && !holds(main) ? 'changed' : !holds(main) ? 'broken'
    : policy?.status === 'weak' ? 'weak' : policy?.status === 'post-quantum' ? 'lasts' : policy?.status === 'quantum-vulnerable' ? 'short' : 'unknown';
  return { verdict, signature: main, policy, others: Math.max(0, all.length - 1), who: plainText(main?.signer?.cert?.subject.CN ?? main?.signer?.cert?.subjectDisplay ?? main?.name), when: main?.signedAt ?? null, method: policy?.label ?? main?.signer?.sigAlg ?? '' };
}

export const isPdf = (b: Uint8Array) => b.length > 8 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export async function readPdf(bytes: Uint8Array, name: string): Promise<{ report: PdfScanReport; reading: Reading }> {
  const { scanPdfBytes } = await import('../../lib/pdf/signatures.ts');
  const report = await scanPdfBytes(bytes, { name });
  return { report, reading: readingOf(report) };
}
