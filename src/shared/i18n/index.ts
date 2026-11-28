import type { InterfaceLanguage, LanguagePreference } from './languages';
import belarusian from './locales/be.json';
import english from './locales/en.json';
import russian from './locales/ru.json';
import ukrainian from './locales/uk.json';

export { languageNames } from './languages';
export type { LanguagePreference } from './languages';

export type MessageKey = Exclude<keyof typeof english, 'interfaceLanguage'>;
export type Translate = (key: MessageKey, substitutions?: string | string[]) => string;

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
  if (/^be(?:-|$)/i.test(navigator.language)) return 'be';

  const chromeLanguage = chrome.i18n.getMessage('interfaceLanguage');
  return Object.hasOwn(catalogs, chromeLanguage) ? (chromeLanguage as InterfaceLanguage) : 'en';
}

function format(
  { message: text, placeholders }: CatalogMessage,
  substitutions?: string | string[],
): string {
  if (!placeholders) return text;

  const values = typeof substitutions === 'string' ? [substitutions] : substitutions;
  return text.replace(/\$([a-z\d_]+)\$/gi, (match, name: string) => {
    const parameter = placeholders[name.toLowerCase()];
    return parameter ? (values?.[Number(parameter.content.slice(1)) - 1] ?? '') : match;
  });
}

export function getLocale(preference: LanguagePreference): {
  language: InterfaceLanguage;
  message: Translate;
} {
  const language = preference === 'auto' ? getBrowserLanguage() : preference;
  const catalog = catalogs[language];
  return { language, message: (key, substitutions) => format(catalog[key], substitutions) };
}

let currentLocale: ReturnType<typeof getLocale> | undefined;

export function getCurrentLocale(): ReturnType<typeof getLocale> {
  return (currentLocale ??= getLocale('auto'));
}

export function setInterfaceLanguage(preference: LanguagePreference): boolean {
  const next = getLocale(preference);
  if (next.language === getCurrentLocale().language) return false;
  currentLocale = next;
  return true;
}
