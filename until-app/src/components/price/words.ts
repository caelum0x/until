// The price page, English and Turkish. The prices are our proposal: nobody has paid yet, and the page says so.
import type { Lang } from '../../i18n.tsx';

export interface Laws { congress: number; read: number; pages: string; signed: number; oldKeys: number; key: string; on: string; end: string }
interface PriceWords {
  title: string; lead: string; rows: [string, string, string][]; nobody: string;
  who: string; whoLead: string; laws: (l: Laws) => string; lawsNote: (l: Laws) => string; nist: string; try: string; source: string;
  cost: string; first: string; later: string; gas: string; costLead: string; costNote: string; proposal: string;
}

export const PRICE: Record<Lang, PriceWords> = {
  en: {
    title: 'Letters are free. Always.', lead: 'So is checking: whoever holds a paper never pays to see whether it is true.',
    rows: [['Letters', 'Free', 'always'], ['Developers', 'Free', 'seal every release'], ['Offices', '49 USDT a month', 'up to 10,000 papers, the first 1,000 are free'], ['Archives', '1 cent a paper', 'old papers, sealed once for life']],
    nobody: 'Until 31 March 2027 nobody pays.',
    who: 'Who needs it', whoLead: 'Whoever signs papers that must still be true after 2030: diplomas, deeds, contracts, laws.',
    laws: (l) => `${l.oldKeys} of ${l.signed} laws`,
    lawsNote: (l) => `We read all ${l.read} public laws of the ${l.congress}th United States Congress that its publisher has put online, ${l.pages} pages. ${l.signed === l.read ? 'Every one is signed' : `${l.signed} are signed`}, and ${l.oldKeys === l.signed ? 'every signature' : `${l.oldKeys} signatures`} uses ${l.key}. Their certificates end on ${l.end}. Read on ${l.on}.`,
    nist: 'The American standards office gives this mathematics up after 2030 and forbids it after 2035.', try: 'Seal the Constitution', source: 'The laws at govinfo.gov',
    cost: 'What a seal costs us', first: 'The first seal of a new key', later: 'A later one', gas: 'gas', costLead: 'One seal can carry a million papers, so a paper costs next to nothing.',
    costNote: 'Real transactions, seals 18 and 19. X Layer charged our wallet no fee for them. At the network’s usual price of 0.02 gwei the first would have been 0.0000086 OKB.',
    proposal: 'These prices are our proposal. Nobody has paid yet, and paying is not built: the free part is all there is today.',
  },
  tr: {
    title: 'Mektuplar ücretsiz. Her zaman.', lead: 'Denetlemek de öyle: elinde kâğıt olan, doğru mu diye bakmak için hiç ödemez.',
    rows: [['Mektuplar', 'Ücretsiz', 'her zaman'], ['Geliştiriciler', 'Ücretsiz', 'her sürümü mühürle'], ['Kurumlar', 'Ayda 49 USDT', '10.000 kâğıda kadar, ilk 1.000 ücretsiz'], ['Arşivler', 'Kâğıt başına 1 sent', 'eski kâğıtlar, ömür boyu tek mühür']],
    nobody: '31 Mart 2027’ye kadar kimse ödemez.',
    who: 'Kime gerekli', whoLead: '2030’dan sonra da doğru kalması gereken kâğıtları imzalayan herkese: diploma, tapu, sözleşme, yasa.',
    laws: (l) => `${l.signed} yasanın ${l.oldKeys} tanesi`,
    lawsNote: (l) => `Amerika Birleşik Devletleri ${l.congress}. Kongresi’nin, yayıncısının çevrimiçi koyduğu ${l.read} yasasının hepsini okuduk, ${l.pages} sayfa. ${l.signed === l.read ? 'Hepsi imzalı' : `${l.signed} tanesi imzalı`} ve ${l.oldKeys === l.signed ? 'her imza' : `${l.oldKeys} imza`} ${l.key} kullanıyor. Sertifikalarının bittiği gün: ${l.end}. Okunduğu gün: ${l.on}.`,
    nist: 'Amerikan standart kurumu bu matematiği 2030’dan sonra bırakıyor, 2035’ten sonra yasaklıyor.', try: 'Anayasayı mühürle', source: 'govinfo.gov’daki yasalar',
    cost: 'Bir mühür bize ne tutuyor', first: 'Yeni bir anahtarın ilk mührü', later: 'Sonraki bir mühür', gas: 'gas', costLead: 'Bir mühür bir milyon kâğıt taşıyabilir, yani kâğıt başına neredeyse hiç.',
    costNote: 'Gerçek işlemler, 18 ve 19 numaralı mühürler. X Layer cüzdanımızdan bunlar için ücret almadı. Ağın olağan 0,02 gwei fiyatıyla ilki 0,0000086 OKB olurdu.',
    proposal: 'Bu fiyatlar bizim önerimiz. Henüz kimse ödemedi ve ödeme kısmı yapılmadı: bugün yalnızca ücretsiz kısım var.',
  },
};
