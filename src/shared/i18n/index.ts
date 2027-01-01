import { createStore } from 'zustand/vanilla';
import { languageNames } from './languages';
import type { InterfaceLanguage, LanguagePreference } from './languages';
import belarusian, * as be from './locales/be.json';
import english, * as en from './locales/en.json';
import russian, * as ru from './locales/ru.json';
import ukrainian, * as uk from './locales/uk.json';

export { languageNames };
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

function resolveLanguage(preference: LanguagePreference): InterfaceLanguage {
  if (preference !== 'auto') {
    return preference;
  }
  // Chrome offers Belarusian as a preferred language for sites.
  if (/^be(?:-|$)/i.test(navigator.language)) {
    return 'be';
  }

  const chromeLanguage = chrome.i18n.getMessage('interfaceLanguage');
  if (!Object.hasOwn(languageNames, chromeLanguage)) {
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

// Static JSON exports let esbuild omit the other messages from the popup.
const popupMessages = {
  en: [en.extensionDescription, en.settingsVersion],
  ru: [ru.extensionDescription, ru.settingsVersion],
  uk: [uk.extensionDescription, uk.settingsVersion],
  be: [be.extensionDescription, be.settingsVersion],
} satisfies Record<InterfaceLanguage, [CatalogMessage, CatalogMessage]>;

export function getPopupText(preference: LanguagePreference, version: string) {
  const language = resolveLanguage(preference);
  const [description, versionLabel] = popupMessages[language];
  return { language, description: format(description), version: format(versionLabel, version) };
}

export function getLocale(preference: LanguagePreference): Locale {
  const language = resolveLanguage(preference);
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
