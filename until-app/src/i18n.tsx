import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { type Lang, translate, type TextKey } from './text.ts';
export * from './text.ts';
export type { Lang, TextKey };
export { translate };

interface I18nValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: TextKey, vars?: Record<string, string | number>) => string;
}

const I18nCtx = createContext<I18nValue | null>(null);

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('until.lang');
    if (saved === 'en' || saved === 'tr') return saved;
    return navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  } catch {
    return 'en';
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  useEffect(() => {
    document.documentElement.lang = lang;
    try { localStorage.setItem('until.lang', lang); } catch { /* private mode */ }
  }, [lang]);
  const value: I18nValue = {
    lang,
    setLang: setLangState,
    t: (key, vars) => translate(lang, key, vars),
  };
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nCtx);
  if (!v) throw new Error('useI18n outside provider');
  return v;
}

