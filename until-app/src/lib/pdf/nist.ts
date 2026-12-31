// NIST IR 8547 (final, October 2026) and FIPS 204/205, quoted exactly,
// turned into plain answers: what signed this PDF, and until when it is expected to hold.
export interface Source {
  title: string;
  url: string;
  date: string;
  locator?: string;
}

export const SOURCES: Record<string, Source> = {
  ir8547: {
    title: 'NIST IR 8547, Transition to Post-Quantum Cryptography Standards',
    url: 'https://doi.org/10.6028/NIST.IR.8547',
    date: 'October 2026',
    locator: 'Table 2, Section 4.1.1',
  },
  ir8547orders: {
    title: 'NIST IR 8547, on Executive Order 14412 and OMB Memorandum M-26-15',
    url: 'https://doi.org/10.6028/NIST.IR.8547',
    date: 'October 2026',
    locator: 'Section 4',
  },
  fips204: {
    title: 'FIPS 204, Module-Lattice-Based Digital Signature Standard (ML-DSA)',
    url: 'https://doi.org/10.6028/NIST.FIPS.204',
    date: '13 August 2024',
  },
  fips205: {
    title: 'FIPS 205, Stateless Hash-Based Digital Signature Standard (SLH-DSA)',
    url: 'https://doi.org/10.6028/NIST.FIPS.205',
    date: '13 August 2024',
  },
  shattered: {
    title: 'SHAttered: first practical collision for SHA-1',
    url: 'https://shattered.io/',
    date: '23 February 2017',
  },
};

export const QUOTES = {
  table: 'Deprecated after 2030. Disallowed after 2035.',
  all: 'NIST will instead deprecate all quantum-vulnerable digital signature algorithms after 2030 and disallow their use under NIST standards and guidelines after 2035.',
  high: 'These systems must adopt post-quantum cryptography for key establishment by December 31, 2030, and for digital signatures by December 31, 2031.',
};

/** The two years of Table 2. They are the same for RSA, ECDSA and EdDSA, whatever the key length. */
export const GIVEN_UP_AFTER = 2030;
export const FORBIDDEN_AFTER = 2035;

export type PolicyStatus = 'quantum-vulnerable' | 'post-quantum' | 'weak' | 'unknown';

export interface Statement {
  text: string;
  source: Source;
  kind: 'quote' | 'fact';
}

export interface PolicyAdvice {
  status: PolicyStatus;
  label: string;
  quantumVulnerable: boolean;
  deprecatedAfter: number | null;
  disallowedAfter: number | null;
  holdUntil: number | null;
  holdsTo2050: boolean;
  securityBits: number | null;
  statements: Statement[];
  notes: string[];
}

export interface SignedAlgInput {
  keyFamily: string | null; // rsa | ecdsa | ed25519 | ed448 | dsa | ...
  keyBits: number | null;
  curve: string | null;
  digestHash: string | null; // SHA-1, SHA-256...
  sigAlgName?: string;
}

function classicalBits(input: SignedAlgInput): number | null {
  const fam = input.keyFamily;
  if (fam === 'rsa') {
    const b = input.keyBits ?? 0;
    if (b >= 15360) return 256;
    if (b >= 7680) return 192;
    if (b >= 3072) return 128;
    if (b >= 2048) return 112;
    if (b > 0) return 80;
    return null;
  }
  if (fam === 'ecdsa') {
    if (input.curve === 'P-256') return 128;
    if (input.curve === 'P-384') return 192;
    if (input.curve === 'P-521') return 256;
    if (input.curve === 'secp256k1') return 128;
    return null;
  }
  if (fam === 'ed25519') return 128;
  if (fam === 'ed448') return 224;
  if (fam === 'dsa') return 112;
  return null;
}

export function advise(input: SignedAlgInput): PolicyAdvice {
  const notes: string[] = [];
  const statements: Statement[] = [];
  const fam = input.keyFamily;
  const hash = input.digestHash;
  const weakHash = hash === 'SHA-1' || hash === 'MD5';
  const bits = classicalBits(input);

  if (weakHash) {
    if (hash === 'MD5') {
      notes.push('MD5 is broken (2004): collisions are trivial to make.');
    } else {
      notes.push('SHA-1 is not collision resistant: SHAttered built a collision in 2017.');
      statements.push({ text: 'Two different PDF files with the same SHA-1 were published in 2017.', source: SOURCES.shattered, kind: 'fact' });
    }
  }

  if (fam === 'rsa' || fam === 'ecdsa' || fam === 'ed25519' || fam === 'ed448' || fam === 'dsa') {
    let label = 'RSA';
    if (fam === 'ecdsa') label = `ECDSA ${input.curve ?? ''}`.trim();
    else if (fam === 'ed25519') label = 'Ed25519';
    else if (fam === 'ed448') label = 'Ed448';
    else if (fam === 'dsa') label = 'DSA';
    else if (fam === 'rsa') label = `RSA ${input.keyBits ?? '?'}`;
    const deprecatedAfter = GIVEN_UP_AFTER, disallowedAfter = FORBIDDEN_AFTER, hold = FORBIDDEN_AFTER;
    statements.push({ text: QUOTES.table, source: SOURCES.ir8547, kind: 'quote' });
    statements.push({ text: QUOTES.all, source: SOURCES.ir8547, kind: 'quote' });
    statements.push({ text: QUOTES.high, source: SOURCES.ir8547orders, kind: 'quote' });
    if (bits !== null && bits < 112) notes.push(`this key is below 112 bits of security strength`);
    notes.push('Classical public-key signatures are broken by Shor’s algorithm on a cryptographically relevant quantum computer; NIST gives them up after 2030 and forbids them after 2035.');
    return {
      status: weakHash ? 'weak' : 'quantum-vulnerable',
      label,
      quantumVulnerable: true,
      deprecatedAfter,
      disallowedAfter,
      holdUntil: hold,
      holdsTo2050: false,
      securityBits: bits,
      statements,
      notes,
    };
  }

  if (fam === 'ml-dsa') {
    statements.push({
      text: 'FIPS 204 specifies ML-DSA (Module-Lattice-Based Digital Signature Algorithm), derived from CRYSTALS-Dilithium.',
      source: SOURCES.fips204,
      kind: 'fact',
    });
    statements.push({
      text: 'NIST IR 8547 Table 3 lists ML-DSA-44/65/87 as the post-quantum digital signature standard; the report gives no end date for it.',
      source: SOURCES.ir8547,
      kind: 'fact',
    });
    notes.push('Rests on the hardness of module-lattice problems (MLWE, MSIS). Not audited here; no promise of security forever.');
    return {
      status: 'post-quantum',
      label: 'ML-DSA-65',
      quantumVulnerable: false,
      deprecatedAfter: null,
      disallowedAfter: null,
      holdUntil: null,
      holdsTo2050: true,
      securityBits: 192,
      statements,
      notes,
    };
  }

  if (fam === 'slh-dsa') {
    statements.push({
      text: 'FIPS 205 specifies SLH-DSA (Stateless Hash-Based Digital Signature Algorithm), derived from SPHINCS+.',
      source: SOURCES.fips205,
      kind: 'fact',
    });
    statements.push({
      text: 'NIST IR 8547 Table 3 lists SLH-DSA-SHA2-128s as a post-quantum digital signature standard; the report gives no end date for it.',
      source: SOURCES.ir8547,
      kind: 'fact',
    });
    notes.push('Rests only on the security of SHA-256 and SHA-512; stateless, so there is no one-time key to run out.');
    return {
      status: 'post-quantum',
      label: 'SLH-DSA-SHA2-128s',
      quantumVulnerable: false,
      deprecatedAfter: null,
      disallowedAfter: null,
      holdUntil: null,
      holdsTo2050: true,
      securityBits: 128,
      statements,
      notes,
    };
  }

  return {
    status: 'unknown',
    label: input.sigAlgName ?? 'unknown signature algorithm',
    quantumVulnerable: false,
    deprecatedAfter: null,
    disallowedAfter: null,
    holdUntil: null,
    holdsTo2050: false,
    securityBits: bits,
    statements,
    notes: ['This signature algorithm is not in the table this page knows.'],
  };
}

export const TARGET_YEAR = 2050;
