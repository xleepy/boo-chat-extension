import english from '../../extension/_locales/en/messages.json';
import russian from '../../extension/_locales/ru/messages.json';
import ukrainian from '../../extension/_locales/uk/messages.json';
import type { InterfaceLanguage, LanguagePreference } from '../settings/settings';
import belarusian from './locales/be.json';

export type MessageKey = Exclude<keyof typeof english, 'interfaceLanguage'>;
export type Translate = (key: MessageKey, substitutions?: string | string[]) => string;

interface CatalogMessage {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

const catalogs: Record<InterfaceLanguage, Record<MessageKey, CatalogMessage>> = {
  en: english, ru: russian, uk: ukrainian, be: belarusian,
};

function getBrowserLanguage(): InterfaceLanguage {
  // Chrome offers Belarusian as a preferred language for sites.
  if (/^be(?:-|$)/i.test(navigator.language)) return 'be';

  const chromeLanguage = chrome.i18n.getMessage('interfaceLanguage');
  return Object.hasOwn(catalogs, chromeLanguage) ? chromeLanguage as InterfaceLanguage : 'en';
}

function format({ message: text, placeholders }: CatalogMessage, substitutions?: string | string[]): string {
  if (!placeholders) return text;

  const values = typeof substitutions === 'string' ? [substitutions] : substitutions;
  return text.replace(/\$([a-z\d_]+)\$/gi, (match, name: string) => {
    const parameter = placeholders[name.toLowerCase()];
    return parameter ? values?.[Number(parameter.content.slice(1)) - 1] ?? '' : match;
  });
}

export function getLocale(preference: LanguagePreference): { language: InterfaceLanguage; message: Translate } {
  const language = preference === 'auto' ? getBrowserLanguage() : preference;
  const catalog = catalogs[language];
  return { language, message: (key, substitutions) => format(catalog[key], substitutions) };
}

export let currentLocale = getLocale('auto');

export function setInterfaceLanguage(preference: LanguagePreference): boolean {
  const next = getLocale(preference);
  if (next.language === currentLocale.language) return false;
  currentLocale = next;
  return true;
}
