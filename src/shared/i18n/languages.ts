export const languageNames = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
  be: 'Беларуская',
} as const;

export type InterfaceLanguage = keyof typeof languageNames;
export type LanguagePreference = 'auto' | InterfaceLanguage;
