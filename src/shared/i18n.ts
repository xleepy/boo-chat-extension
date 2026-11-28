import type english from '../../extension/_locales/en/messages.json';
import belarusian from './locales/be.json';

export type MessageKey = keyof typeof english;

interface CatalogMessage {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

const belarusianCatalog: Record<MessageKey, CatalogMessage> = belarusian;
// Chrome offers Belarusian as a preferred language for sites.
const prefersBelarusian = /^be(?:-|$)/i.test(navigator.language);

export const interfaceLanguage = prefersBelarusian
  ? belarusian.interfaceLanguage.message
  : chrome.i18n.getMessage('interfaceLanguage');

export function message(key: MessageKey, substitutions?: string | string[]): string {
  if (!prefersBelarusian) return chrome.i18n.getMessage(key, substitutions);

  const { message: text, placeholders } = belarusianCatalog[key];
  if (!placeholders) return text;

  const values = typeof substitutions === 'string' ? [substitutions] : substitutions;
  return text.replace(/\$([a-z\d_]+)\$/gi, (match, name: string) => {
    const parameter = placeholders[name.toLowerCase()];
    return parameter ? values?.[Number(parameter.content.slice(1)) - 1] ?? '' : match;
  });
}
