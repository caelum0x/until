// The words of "Seal your work", English and Turkish.
import type { Lang } from '../../i18n.tsx';
import type { Trouble } from '../../lib/work/github.ts';

interface WorkWords {
  title: string; lead: string; repo: string; repoHint: string; contract: string; contractHint: string; read: string; reading: string;
  fRepo: string; fCommit: string; fGit: string; fSaw: string; fContract: string; typed: string; codeSeen: (block: string) => string;
  seal: string; will: string; sealing: string; failed: string; other: string;
  done: string; says: string; readme: string; readmeHow: string; copy: string; copied: string; files: string; filesHow: string; record: string; proof: string;
  open: string; named: string; nameIt: string; notKept: string; again: string; practice: string;
  part: string; same: string; gone: string; silent: string; trouble: Record<Trouble, (until: string) => string>;
}

export const WORK: Record<Lang, WorkWords> = {
  en: {
    title: 'Prove your work was there.',
    lead: 'Anybody can type a git date. Nobody can type X Layer’s. Seal your newest commit: free, no wallet, no account.',
    repo: 'Your public repository', repoHint: 'github.com/you/project', contract: 'Your contract on X Layer, if there is one', contractHint: '0x…',
    read: 'Read the newest commit', reading: 'Reading…',
    fRepo: 'Repository', fCommit: 'Commit', fGit: 'Git says', fSaw: 'X Layer says', fContract: 'Contract', typed: 'typed by whoever made the commit', codeSeen: (b) => `its code as it stood at block ${b}`,
    seal: 'Seal this commit', will: 'X Layer will write down when it saw this commit. It does not say who wrote it.', sealing: 'Signing on this device. Then X Layer writes it down.', failed: 'It did not get through. Nothing was sealed. Press again.', other: 'Another repository',
    done: 'Sealed.', says: 'X Layer saw this commit at this time. It does not say who wrote it.',
    readme: 'For your README', readmeHow: 'The sign leads to a page where anybody can check it.', copy: 'Copy the line', copied: 'Copied',
    files: 'Keep both files', filesHow: 'Put them into “For offices” at any time, and it says whether they still belong together.', record: 'The record', proof: 'The proof',
    open: 'Open its page', named: 'The repository names this key.', nameIt: 'Should the repository name you? Put this code into a file called .until-key, commit it, and seal that commit.',
    notKept: 'It is sealed, but our page could not keep the record. Save both files, then try once more.', again: 'Try once more', practice: 'This page runs without our server, in a practice book: there is no sign for a README.',
    part: 'The work behind it', same: 'GitHub shows this commit today, with the same content.', gone: 'GitHub does not show this commit any more.', silent: 'GitHub did not answer this browser just now.',
    trouble: {
      address: () => 'This is no GitHub address. It looks like github.com/you/project.',
      missing: () => 'GitHub shows nothing there. Either the address is wrong or the repository is private.',
      empty: () => 'This repository has no commit yet.',
      limit: (t) => `GitHub answers 60 questions an hour from one connection, and they are used up.${t ? ` It goes on at ${t}.` : ''}`,
      offline: () => 'GitHub does not answer. Check the connection and press again.',
      contract: () => 'A contract address is 0x and 40 characters.',
      'no-code': () => 'There is no contract at this address on X Layer.',
      chain: () => 'X Layer does not answer. Press again, or leave the contract out.',
    },
  },
  tr: {
    title: 'Çalışmanın orada olduğunu kanıtla.',
    lead: 'Git tarihini herkes yazabilir. X Layer’ınkini kimse yazamaz. En yeni commit’ini mühürle: ücretsiz, cüzdansız, hesapsız.',
    repo: 'Herkese açık depon', repoHint: 'github.com/sen/proje', contract: 'Varsa X Layer’daki sözleşmen', contractHint: '0x…',
    read: 'En yeni commit’i oku', reading: 'Okunuyor…',
    fRepo: 'Depo', fCommit: 'Commit', fGit: 'Git diyor ki', fSaw: 'X Layer diyor ki', fContract: 'Sözleşme', typed: 'commit’i yapan yazdı', codeSeen: (b) => `${b}. bloktaki koduyla`,
    seal: 'Bu commit’i mühürle', will: 'X Layer bu commit’i ne zaman gördüğünü yazacak. Kimin yazdığını söylemez.', sealing: 'Bu cihazda imzalanıyor. Sonra X Layer yazıyor.', failed: 'Ulaşmadı. Hiçbir şey mühürlenmedi. Yeniden bas.', other: 'Başka bir depo',
    done: 'Mühürlendi.', says: 'X Layer bu commit’i bu anda gördü. Kimin yazdığını söylemez.',
    readme: 'README için', readmeHow: 'İşaret, herkesin denetleyebileceği sayfaya götürür.', copy: 'Satırı kopyala', copied: 'Kopyalandı',
    files: 'İki dosyayı da sakla', filesHow: 'İstediğin zaman “Kurumlar için” sayfasına bırak; hâlâ birbirine ait mi, söyler.', record: 'Kayıt', proof: 'Kanıt',
    open: 'Sayfasını aç', named: 'Depo bu anahtarı adıyla anıyor.', nameIt: 'Depo seni ansın mı? Bu kodu .until-key adlı bir dosyaya koy, commit et ve o commit’i mühürle.',
    notKept: 'Mühürlendi, ama sayfamız kaydı saklayamadı. İki dosyayı da kaydet, sonra bir kez daha dene.', again: 'Bir kez daha dene', practice: 'Bu sayfa sunucumuz olmadan, deneme defterinde çalışıyor: README işareti yok.',
    part: 'Arkasındaki çalışma', same: 'GitHub bu commit’i bugün de aynı içerikle gösteriyor.', gone: 'GitHub bu commit’i artık göstermiyor.', silent: 'GitHub bu tarayıcıya şu an yanıt vermedi.',
    trouble: {
      address: () => 'Bu bir GitHub adresi değil. Şöyle görünür: github.com/sen/proje.',
      missing: () => 'GitHub orada bir şey göstermiyor. Ya adres yanlış ya da depo gizli.',
      empty: () => 'Bu depoda henüz commit yok.',
      limit: (t) => `GitHub bir bağlantıdan saatte 60 soruyu yanıtlar, hepsi kullanıldı.${t ? ` ${t} itibarıyla devam eder.` : ''}`,
      offline: () => 'GitHub yanıt vermiyor. Bağlantıyı denetle ve yeniden bas.',
      contract: () => 'Sözleşme adresi 0x ve 40 karakterdir.',
      'no-code': () => 'X Layer’da bu adreste sözleşme yok.',
      chain: () => 'X Layer yanıt vermiyor. Yeniden bas ya da sözleşmeyi boş bırak.',
    },
  },
};
