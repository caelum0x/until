// The words of the letter, decided in brand/BRAND.md. Nobody changes them without a person.
import type { Lang } from '../../text.ts';
import type { Recipient } from '../../lib/store/repo.ts';

interface Words {
  title: string;
  to: Record<Recipient, string>;
  toLabel: string;
  empty: string;
  letter: string;
  seal: string;
  under: string;
  sealed: [string, string];
  /** Shown only when the chain takes its time. */
  writing: string;
  signed: string;
  by: string;
  byKey: string;
  anyone: string;
  without: string;
  keep: string;
  kept: string;
  send: string;
  sent: string;
  back: string;
  backWhy: string;
  backDo: string;
  backDone: string;
  what: string;
  chance: string;
  again: string;
  write: string;
  letters: string;
  offices: string;
  how: string;
  failed: string;
  first: string;
  /** In the browser inside TikTok or Instagram a page can keep nothing. */
  outside: string;
}

const ON_PHONE: Record<Lang, Words> = {
  en: {
    title: 'Write to 2050.',
    to: { child: 'My child', myself: 'Myself', everyone: 'Everybody' },
    toLabel: 'Who is it for?',
    empty: 'What should they know about today?',
    letter: 'Your letter',
    seal: 'Seal it',
    under: 'Stays on this phone. No account.',
    sealed: ['Sealed.', 'See you in 2050.'],
    writing: 'Writing it in the book.',
    signed: 'Signed',
    by: 'By',
    byKey: 'a key made on this phone',
    anyone: 'Anyone can check it',
    without: 'without us, offline',
    keep: 'Keep the letter',
    kept: 'Kept',
    send: 'Send the first line to somebody',
    sent: 'Picture is ready, its address is copied',
    back: '24 words are the only way back.',
    backWhy: 'Lose this phone and they prove that it was you. Write them on paper.',
    backDo: 'Show me the words',
    backDone: 'On paper',
    what: 'What exactly was signed?',
    chance: 'Random line',
    again: 'Write another',
    write: 'Write',
    letters: 'Your letters',
    offices: 'For offices',
    how: 'Nothing here is locked until 2050. We prove who signed what, and when. Unaudited.',
    failed: 'The seal did not hold. Your letter is still here.',
    first: 'Write a few words first.',
    outside: 'Open this page in Safari or Chrome. Inside this app you can not keep the letter.',
  },
  tr: {
    title: '2050’ye yaz.',
    to: { child: 'Çocuğuma', myself: 'Kendime', everyone: 'Herkese' },
    toLabel: 'Kime?',
    empty: 'Bugünden ne bilsinler?',
    letter: 'Mektubun',
    seal: 'Mühürle',
    under: 'Bu telefonda kalır. Hesap yok.',
    sealed: ['Mühürlendi.', '2050’de görüşürüz.'],
    writing: 'Deftere yazılıyor.',
    signed: 'İmza tarihi',
    by: 'İmzalayan',
    byKey: 'bu telefonda yapılan bir anahtar',
    anyone: 'Herkes denetleyebilir',
    without: 'bizsiz, internetsiz',
    keep: 'Mektubu sakla',
    kept: 'Saklandı',
    send: 'İlk satırını birine gönder',
    sent: 'Resim hazır, adresi kopyalandı',
    back: 'Geri dönmenin tek yolu 24 kelime.',
    backWhy: 'Telefonu kaybedersen senin yazdığını onlar kanıtlar. Kâğıda yaz.',
    backDo: 'Kelimeleri göster',
    backDone: 'Kâğıtta',
    what: 'Tam olarak ne imzalandı?',
    chance: 'Rastgele satır',
    again: 'Bir tane daha yaz',
    write: 'Yaz',
    letters: 'Mektupların',
    offices: 'Ofisler için',
    how: 'Burada hiçbir şey 2050’ye kadar kilitli değil. Kim, neyi, ne zaman imzaladı, onu kanıtlarız. Bağımsız denetimden geçmedi.',
    failed: 'Mühür tutmadı. Mektubun hâlâ burada.',
    first: 'Önce birkaç kelime yaz.',
    outside: 'Bu sayfayı Safari ya da Chrome’da aç. Bu uygulamanın içinde mektup saklanamaz.',
  },
};

// On a computer nobody wants to read about a phone.
const COMPUTER: Record<Lang, [RegExp, string][]> = {
  en: [[/phone/g, 'computer']],
  tr: [[/telefonda/g, 'bilgisayarda'], [/Telefonu/g, 'Bilgisayarını']],
};
const other = (lang: Lang): Words => JSON.parse(COMPUTER[lang].reduce((s, [a, b]) => s.replace(a, b), JSON.stringify(ON_PHONE[lang])));
const onPhone = typeof matchMedia !== 'function' || matchMedia('(pointer: coarse)').matches;
export const WORDS: Record<Lang, Words> = onPhone ? ON_PHONE : { en: other('en'), tr: other('tr') };
