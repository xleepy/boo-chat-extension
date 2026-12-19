import { createContext, useContext, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';
import type { Locale, LocaleStore } from '@/shared/i18n';

const I18nContext = createContext<Locale | null>(null);

export function I18nProvider({
  store,
  languageRoot,
  children,
}: {
  store: LocaleStore;
  languageRoot?: HTMLElement;
  children: ReactNode;
}) {
  const locale = useStore(store, (state) => state.locale);
  const { language } = locale;
  useLayoutEffect(() => {
    languageRoot?.setAttribute('lang', language);
  }, [languageRoot, language]);

  return <I18nContext value={locale}>{children}</I18nContext>;
}

export function useI18n(): Locale {
  const locale = useContext(I18nContext);
  if (!locale) {
    throw new Error('useI18n requires an I18nProvider');
  }
  return locale;
}
