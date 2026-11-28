import { isRecord } from '../shared/validation';

export const languageNames = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
  be: 'Беларуская',
} as const;

export type InterfaceLanguage = keyof typeof languageNames;
export type LanguagePreference = 'auto' | InterfaceLanguage;

export const defaults = {
  language: 'auto' as LanguagePreference,
  sevenTV: true,
  betterTTV: false,
  animatedEmotes: true,
  zeroWidth: true,
  unlistedEmotes: true,
  emoteScale: 1,
  emoteMargin: -0.5,
  tooltipScale: 1,
  emoteMenu: true,
  autocomplete: true,
  preferEmotes: false,
  insertOnRightClick: false,
  mediaMode: 'both' as 'links' | 'both' | 'preview' | 'hide',
  blurPreviews: true,
  zoomPreviews: false,
  imageWidth: 200,
  imageHeight: 200,
  hideNativeGifs: false,
  fontFamily: '',
  fontSize: 0,
  chatWidth: 0,
  chatSide: 'right' as 'left' | 'right',
  reverseChat: false,
  stripeChat: false,
  stripeColor: '',
  showNameColors: true,
  showLocalizedNames: true,
  showBadges: true,
  showReplies: true,
  showPinned: true,
  showCommunity: true,
  showVodTimestamps: true,
  copyMessages: false,
  autoClaimBonus: true,
  deletedMode: 'twitch' as 'twitch' | 'show' | 'highlight' | 'hide',
  dimDeleted: true,
  hideRules: '',
  highlightRules: '',
  highlightColor: '#d2a8ff',
  highlightOpacity: 25,
};

export type Settings = typeof defaults;
export type SettingKey = keyof Settings;
export const settingKeys = Object.keys(defaults) as SettingKey[];

export const ranges = {
  emoteScale: [0.25, 3],
  emoteMargin: [-1, 1],
  tooltipScale: [0.25, 3],
  imageWidth: [50, 800],
  imageHeight: [50, 800],
  fontSize: [0, 32],
  chatWidth: [0, 800],
  highlightOpacity: [5, 100],
} satisfies Partial<Record<SettingKey, [number, number]>>;

const choices = {
  language: ['auto', ...Object.keys(languageNames)],
  mediaMode: ['links', 'both', 'preview', 'hide'],
  chatSide: ['left', 'right'],
  deletedMode: ['twitch', 'show', 'highlight', 'hide'],
};

export function normalizeSettings(value: unknown): Partial<Settings> {
  if (!isRecord(value)) return {};

  const accepted: [string, unknown][] = [];
  for (const key of settingKeys) {
    const input = value[key];
    if (typeof input !== typeof defaults[key]) continue;

    if (typeof input === 'number' && key in ranges) {
      const [min, max] = ranges[key as keyof typeof ranges];
      if (Number.isFinite(input) && input >= min && input <= max) accepted.push([key, input]);
    } else if (typeof input === 'string') {
      if (key in choices) {
        if (choices[key as keyof typeof choices].includes(input)) accepted.push([key, input]);
      } else if (key === 'highlightColor' || key === 'stripeColor') {
        if (/^#[\da-f]{6}$/i.test(input) || (key === 'stripeColor' && input === '')) accepted.push([key, input]);
      } else if (key === 'fontFamily') {
        if (input.length <= 80 && /^[\p{L}\p{N} ._-]*$/u.test(input)) accepted.push([key, input.trim()]);
      } else if (input.length <= 12000) {
        accepted.push([key, input]);
      }
    } else if (typeof input === 'boolean') {
      accepted.push([key, input]);
    }
  }
  return Object.fromEntries(accepted);
}

export function watchSettings(onChange: (settings: Partial<Settings>) => void): {
  initial: Promise<Settings>;
  stop: () => void;
} {
  // Apply any changes received during the read before rendering the initial settings.
  let initialChanges: Partial<Settings> | undefined = {};
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    const patch = Object.fromEntries(settingKeys.filter(key => key in changes)
      .map(key => [key, changes[key].newValue ?? defaults[key]]));
    if (!Object.keys(patch).length) return;

    const settings = normalizeSettings(patch);
    if (initialChanges) Object.assign(initialChanges, settings);
    else onChange(settings);
  };
  chrome.storage.local.onChanged.addListener(listener);
  const stop = () => chrome.storage.local.onChanged.removeListener(listener);
  const initial = chrome.storage.local.get(settingKeys).then(stored => {
    const settings = { ...defaults, ...normalizeSettings(stored), ...initialChanges };
    initialChanges = undefined;
    return settings;
  }, error => {
    stop();
    throw error;
  });
  return { initial, stop };
}

export async function saveSettings(settings: Partial<Settings>): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'save-settings', settings });
  if (!isRecord(reply) || reply.ok !== true) throw new Error('Save failed');
}
