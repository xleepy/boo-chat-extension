import type english from '../../extension/_locales/en/messages.json';

export type MessageKey = keyof typeof english;

export function message(key: MessageKey, substitutions?: string | string[]): string {
  return chrome.i18n.getMessage(key, substitutions);
}

export const interfaceLanguage = message('interfaceLanguage');
