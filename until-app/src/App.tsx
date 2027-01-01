import { lazy, Suspense, useEffect, useState } from 'react';
import { I18nProvider, useI18n } from './i18n.tsx';
import { ChainProvider, useChain } from './chain-context.tsx';
import { LetterPage } from './pages/LetterPage.tsx';
import { KeptPage } from './pages/KeptPage.tsx';
import { OfficePage } from './pages/OfficePage.tsx';
import { ClerksPage } from './pages/ClerksPage.tsx';
import { ClerkPage } from './pages/ClerkPage.tsx';
import { WORDS } from './components/letter/words.ts';
import { PUBLIC_LINKS } from './components/wall/words.ts';

const WallPage = lazy(() => import('./pages/WallPage.tsx').then((m) => ({ default: m.WallPage })));
const SealPage = lazy(() => import('./pages/SealPage.tsx').then((m) => ({ default: m.SealPage })));
const WorkPage = lazy(() => import('./pages/WorkPage.tsx').then((m) => ({ default: m.WorkPage })));
const PricePage = lazy(() => import('./pages/PricePage.tsx').then((m) => ({ default: m.PricePage })));
const JudgesPage = lazy(() => import('./pages/JudgesPage.tsx').then((m) => ({ default: m.JudgesPage })));

function useRoute(): string {
  const [route, setRoute] = useState(() => (typeof location !== 'undefined' ? location.hash.replace(/^#/, '') || '/' : '/'));
  useEffect(() => {
    const onChange = () => {
      setRoute(location.hash.replace(/^#/, '') || '/');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

function LangToggle() {
  const { lang, setLang } = useI18n();
  return (
    <div className="lang" role="group" aria-label="Language, Dil">
      {(['en', 'tr'] as const).map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} aria-label={l === 'en' ? 'English' : 'Türkçe'} onClick={() => setLang(l)}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}

function ChainPill() {
  const { t } = useI18n();
  const { mode, chain } = useChain();
  if (!chain) return null;
  return (
    <span title={mode === 'standin' ? t('app.standin') : undefined}>
      {mode === 'relay' ? t('app.relay.pill') : t('app.standin.pill')}
    </span>
  );
}

const LINKS = [['/', 'write'], ['/kept', 'letters'], ['/office', 'offices']] as const;

function Shell() {
  const { t, lang } = useI18n();
  const route = useRoute();
  const path = route.split('?')[0];
  let page = <LetterPage />;
  if (path === '/kept') page = <KeptPage />;
  else if (path === '/office') page = <OfficePage />;
  else if (path === '/office/constitution') page = <OfficePage key="sample" sample />;
  else if (path === '/office/clerks') page = <ClerksPage />;
  else if (path === '/office/clerk') page = <ClerkPage />;
  else if (path === '/wall') page = <WallPage />;
  else if (/^\/wall\/\d+$/.test(path)) page = <SealPage key={path} id={path.slice('/wall/'.length)} />;
  else if (path === '/work') page = <WorkPage />;
  else if (path === '/price') page = <PricePage />;
  else if (path === '/judges') page = <JudgesPage />;
  else if (path !== '/' && path !== '') page = (
    <div className="narrow page stack">
      <h1>404</h1>
      <p><a href="#/">{t('nav.letter')}</a></p>
    </div>
  );

  const front = path === '/' || path === '';
  const w = WORDS[lang];
  return (
    <>
      <header className="site-head">
        <div className="wrap">
          <a className="brand grow" href="#/">until</a>
          <LangToggle />
        </div>
      </header>
      <main><Suspense fallback={null}>{page}</Suspense></main>
      <footer className="site-foot">
        <nav className="wrap" aria-label="until">
          {LINKS.map(([href, name]) => <a key={href} href={`#${href}`} aria-current={path === href || (href !== '/' && path.startsWith(`${href}/`)) ? 'page' : undefined}>{w[name]}</a>)}
          {PUBLIC_LINKS[lang].map(([href, name]) => <a key={href} href={`#${href}`} aria-current={path === href || path.startsWith(`${href}/`) ? 'page' : undefined}>{name}</a>)}
          {!front && <span>{w.how}</span>}
          {!front && <ChainPill />}
        </nav>
      </footer>
    </>
  );
}

export function App() {
  return (
    <I18nProvider>
      <ChainProvider>
        <Shell />
      </ChainProvider>
    </I18nProvider>
  );
}
