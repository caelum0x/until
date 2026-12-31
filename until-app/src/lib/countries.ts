// ISO 3166-1 alpha-2 codes used by the public wall and the letter's optional country.
const CODES = (
  'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ES ET FI FJ GB GE GH GM GN GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KM KR KW KZ LA LB LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PG PH PK PL PT PY QA RO RS RU RW SA SD SE SG SI SK SL SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TR TT TW TZ UA UG US UY UZ VA VC VE VN YE ZA ZM ZW'
).split(' ');

export interface CountryOption {
  code: string;
  name: string;
}

let cache: Record<string, Intl.DisplayNames | null> = {};

export function countryName(code: string, lang: 'en' | 'tr'): string {
  const upper = code.toUpperCase();
  try {
    if (!(lang in cache)) cache[lang] = new Intl.DisplayNames([lang], { type: 'region' });
    const dn = cache[lang];
    const n = dn?.of(upper);
    if (n && n !== upper) return n;
  } catch { /* older browser */ }
  return upper;
}

export function countryOptions(lang: 'en' | 'tr'): CountryOption[] {
  return CODES.map((code) => ({ code, name: countryName(code, lang) }))
    .sort((a, b) => a.name.localeCompare(b.name, lang === 'tr' ? 'tr' : 'en'));
}

export function isCountryCode(code: string): boolean {
  return CODES.includes(code.toUpperCase());
}
