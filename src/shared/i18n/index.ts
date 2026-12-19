import { createStore } from 'zustand/vanilla';
import type { InterfaceLanguage, LanguagePreference } from './languages';
import belarusian from './locales/be.json';
import english from './locales/en.json';
import russian from './locales/ru.json';
import ukrainian from './locales/uk.json';

export { languageNames } from './languages';
export type { LanguagePreference } from './languages';

export type MessageKey = Exclude<keyof typeof english, 'interfaceLanguage'>;
export type Translate = (key: MessageKey, substitutions?: string | string[]) => string;

export interface Locale {
  readonly language: InterfaceLanguage;
  readonly message: Translate;
}

interface LocaleState {
  locale: Locale;
  setLanguage: (preference: LanguagePreference) => void;
}

interface CatalogMessage {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

const catalogs: Record<InterfaceLanguage, Record<MessageKey, CatalogMessage>> = {
  en: english,
  ru: russian,
  uk: ukrainian,
  be: belarusian,
};

function getBrowserLanguage(): InterfaceLanguage {
  // Chrome offers Belarusian as a preferred language for sites.
  if (/^be(?:-|$)/i.test(navigator.language)) {
    return 'be';
  }

  const chromeLanguage = chrome.i18n.getMessage('interfaceLanguage');
  if (!Object.hasOwn(catalogs, chromeLanguage)) {
    return 'en';
  }
  return chromeLanguage as InterfaceLanguage;
}

function format(
  { message: text, placeholders }: CatalogMessage,
  substitutions?: string | string[],
): string {
  if (!placeholders) {
    return text;
  }

  let values = substitutions;
  if (typeof values === 'string') {
    values = [values];
  }
  return text.replace(/\$([a-z\d_]+)\$/gi, (match, name: string) => {
    const parameter = placeholders[name.toLowerCase()];
    if (!parameter) {
      return match;
    }
    return values?.[Number(parameter.content.slice(1)) - 1] ?? '';
  });
}

export function getLocale(preference: LanguagePreference): Locale {
  let language = preference;
  if (language === 'auto') {
    language = getBrowserLanguage();
  }
  const catalog = catalogs[language];
  return { language, message: (key, substitutions) => format(catalog[key], substitutions) };
}

export function createLocaleStore(preference: LanguagePreference = 'auto') {
  return createStore<LocaleState>()((set) => ({
    locale: getLocale(preference),
    setLanguage(preference) {
      const locale = getLocale(preference);
      set((state) => {
        if (locale.language === state.locale.language) {
          return state;
        }
        return { locale };
      });
    },
  }));
}

export type LocaleStore = ReturnType<typeof createLocaleStore>;
