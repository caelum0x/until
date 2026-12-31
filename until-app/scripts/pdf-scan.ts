// Run the PDF signature reader over files given on the command line.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { scanPdfBytes } from '../src/lib/pdf/signatures.ts';

async function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) { console.error('usage: node scripts/pdf-scan.ts <file.pdf>...'); process.exit(1); }
  for (const f of files) {
    const data = new Uint8Array(readFileSync(f));
    const rep = await scanPdfBytes(data, { name: basename(f) });
    console.log(`\n=== ${rep.fileName} (${rep.bytes} bytes, ${rep.pageCount} pages, ${rep.revisionCount} revisions, encrypted=${rep.encrypted}, parsed=${rep.parsed})`);
    for (const e of rep.errors) console.log('  report:', e);
    if (rep.signatures.length === 0) console.log('  no signatures');
    for (const s of rep.signatures) {
      console.log(`  [${s.index}] status=${s.status} subFilter=${s.subFilter} field=${s.fieldName ?? '-'} signedAt=${s.signedAt ? new Date(s.signedAt * 1000).toISOString() : '-'}`);
      console.log(`      byteRangeValid=${s.byteRangeValid} coversWhole=${s.coversWholeFile} appended=${s.appendedBytes} changed=${s.changedAfterSigning} laterCovers=${s.coveredByLaterSignature}`);
      console.log(`      signer=${s.signer?.cert?.subjectDisplay ?? '-'} issuer=${s.signer?.cert?.issuerDisplay ?? '-'}`);
      console.log(`      key=${s.signer?.keyAlg ?? '-'} bits=${s.signer?.keyBits ?? '-'} curve=${s.signer?.curve ?? '-'} digest=${s.signer?.digestAlg ?? '-'} sigAlg=${s.signer?.sigAlg ?? '-'}`);
      console.log(`      sigOk=${s.signer?.signatureOk} digestOk=${s.signer?.cmsDigestOk} chain=${s.signer?.chain.map((c) => `${c.subject.slice(0, 30)}:${c.signatureOk}`).join(' -> ') || '-'}`);
      console.log(`      policy=${s.policy?.label ?? '-'} status=${s.policy?.status ?? '-'} holdUntil=${s.policy?.holdUntil ?? '-'} holdsTo2050=${s.policy?.holdsTo2050 ?? '-'}`);
      for (const e of s.errors) console.log('      error:', e);
      for (const n of s.notes) console.log('      note:', n);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
