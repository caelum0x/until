// The words of the wall and of one seal's check.
import type { Lang } from '../../text.ts';

export const PUBLIC_LINKS: Record<Lang, [string, string][]> = {
  en: [['/work', 'Your work'], ['/wall', 'Wall'], ['/price', 'Price'], ['/judges', 'For judges']],
  tr: [['/work', 'Çalışman'], ['/wall', 'Duvar'], ['/price', 'Fiyat'], ['/judges', 'Jüri için']],
};

export const WALL = {
  en: {
    title: 'The wall', real: 'On X Layer.', practice: 'Practice book, not X Layer yet.',
    lead: 'No text is shown, only that it was sealed.', nobody: 'Nobody else has sealed anything yet. You could be the first.',
    oursTitle: (n: number) => `${n} more ${n === 1 ? 'is' : 'are'} our own, made while building and testing. We do not count ${n === 1 ? 'it' : 'them'}.`, ours: 'Our own test', test: 'An attack tried on the page for judges', onExplorer: 'The same on X Layer’s explorer', theTx: 'This transaction', theToken: 'All seals of the contract', writeYours: 'Write yours',
    empty: 'Nothing has been sealed on this chain yet.', write: 'Write the first letter', older: 'Older', loading: 'Reading the chain…', failed: 'The chain does not answer.', again: 'Try again',
    letter: 'Letter', document: 'Document', folder: (n: number) => `Folder of ${n}`, revoked: 'taken back', noName: 'No name',
    seal: (id: string) => `Seal ${id}`, back: 'Back to the wall', missing: 'There is no seal with this number.',
    good: 'This seal stands.', taken: 'This seal was taken back.', over: 'This seal has run out.',
    when: 'Sealed', name: 'Name given by the sealer', key: 'Key code', hash: 'Fingerprint', what: 'What', until: 'Valid until', forLife: 'For life, both keys',
    here: 'Checked in your browser', asked: { asking: 'Asking X Layer itself…', yes: 'X Layer’s own post-quantum check says: good. This browser asked it, not our server.', no: 'X Layer’s own post-quantum check says: not good.', silent: 'X Layer did not answer this browser just now.' }, sigGood: 'The signature on the record is real.', sigBad: 'The signature on the record does not fit. Do not trust this seal.', sigUnseen: 'The signature did not pass through this server. The chain accepted it.',
    keyFirst: 'Signed with the key this signer is named after.', keyPresent: 'Signed with the key the chain holds for this signer now.', keyOther: 'Signed with another key the chain allowed then: a clerk, or an earlier key. The proof file says which.', keyOld: 'The signer has replaced this key since.',
    nameNote: 'The name is a label and is not signed. The key code tells signers apart.',
    file: 'Have the paper? See if it is this one', fileYes: 'This is the file that was sealed.', fileNo: 'This is not the file that was sealed.', folderNote: 'One of several files under one signature. Check it with its proof file under “For offices”.',
  },
  tr: {
    title: 'Duvar', real: 'X Layer üzerinde.', practice: 'Deneme defteri, henüz X Layer değil.',
    lead: 'Metin gösterilmez, yalnız mühürlendiği.', nobody: 'Bizden başka kimse henüz mühürlemedi. İlk sen olabilirsin.',
    oursTitle: (n: number) => `${n} mühür daha var: yaparken ve denerken kendimiz bastık. Saymıyoruz.`, ours: 'Kendi denememiz', test: 'Jüri sayfasında denenen bir saldırı', onExplorer: 'Aynısı X Layer’ın gezgininde', theTx: 'Bu işlem', theToken: 'Sözleşmenin bütün mühürleri', writeYours: 'Sen de yaz',
    empty: 'Bu zincirde henüz hiçbir şey mühürlenmedi.', write: 'İlk mektubu yaz', older: 'Daha eskiler', loading: 'Zincir okunuyor…', failed: 'Zincir yanıt vermiyor.', again: 'Yeniden dene',
    letter: 'Mektup', document: 'Belge', folder: (n: number) => `${n} dosyalık klasör`, revoked: 'geri alındı', noName: 'Adsız',
    seal: (id: string) => `Mühür ${id}`, back: 'Duvara dön', missing: 'Bu numarada bir mühür yok.',
    good: 'Bu mühür geçerli.', taken: 'Bu mühür geri alındı.', over: 'Bu mührün süresi doldu.',
    when: 'Mühürlendi', name: 'Mühürleyenin verdiği ad', key: 'Anahtar kodu', hash: 'Parmak izi', what: 'Ne', until: 'Geçerlilik sonu', forLife: 'Ömür boyu, iki anahtar',
    here: 'Tarayıcında denetlendi', asked: { asking: 'X Layer’ın kendisine soruluyor…', yes: 'X Layer’ın kendi kuantum sonrası denetimi: geçerli. Soran bu tarayıcı, sunucumuz değil.', no: 'X Layer’ın kendi kuantum sonrası denetimi: geçersiz.', silent: 'X Layer bu tarayıcıya şu an yanıt vermedi.' }, sigGood: 'Kayıttaki imza gerçek.', sigBad: 'Kayıttaki imza uymuyor. Bu mühre güvenme.', sigUnseen: 'İmza bu sunucudan geçmedi. Zincir onu kabul etmiş.',
    keyFirst: 'İmzalayanın adını aldığı anahtarla imzalandı.', keyPresent: 'Zincirin bu imzalayan için şu an tuttuğu anahtarla imzalandı.', keyOther: 'Zincirin o gün izin verdiği başka bir anahtarla imzalandı: bir kâtip ya da eski bir anahtar. Hangisi olduğunu kanıt dosyası söyler.', keyOld: 'İmzalayan bu anahtarı sonradan değiştirdi.',
    nameNote: 'Ad yalnız bir etikettir, imzalanmaz. İmzalayanları anahtar kodu ayırır.',
    file: 'Kâğıt elinde mi? Bu o mu, bak', fileYes: 'Mühürlenen dosya bu.', fileNo: 'Mühürlenen dosya bu değil.', folderNote: 'Tek imza altındaki birkaç dosyadan biri. Kanıt dosyasıyla “Ofisler için” sayfasında denetle.',
  },
} as const;
