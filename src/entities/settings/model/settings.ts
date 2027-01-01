import { languageNames } from '@/shared/i18n';
import type { LanguagePreference } from '@/shared/i18n';
import { isRecord } from '@/shared/lib/validation';
import { sendWorkerWrite } from '@/shared/lib/worker-write';
import type { WriteResult } from '@/shared/lib/worker-write';

const choices = {
  language: ['auto', ...Object.keys(languageNames)],
  mediaMode: ['links', 'both', 'preview', 'hide'],
  chatSide: ['left', 'right'],
  deletedMode: ['twitch', 'show', 'highlight', 'hide'],
} as const;

export type SelectSetting = keyof typeof choices;
type Choice<Key extends SelectSetting> = (typeof choices)[Key][number];

const defaultValues = {
  language: 'auto' as LanguagePreference,
  sevenTV: true,
  betterTTV: true,
  ffz: true,
  animatedEmotes: true,
  zeroWidth: true,
  unlistedEmotes: true,
  emoteScale: 1,
  emoteMargin: -0.5,
  emoteMenu: true,
  autocomplete: true,
  emoteDraftPreview: true,
  preferEmotes: false,
  insertOnRightClick: false,
  mediaMode: 'both' as Choice<'mediaMode'>,
  blurPreviews: true,
  zoomPreviews: false,
  imageWidth: 200,
  imageHeight: 200,
  hideNativeGifs: false,
  fontFamily: '',
  fontSize: 0,
  chatWidth: 0,
  chatSide: 'right' as Choice<'chatSide'>,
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
  deletedMode: 'twitch' as Choice<'deletedMode'>,
  dimDeleted: true,
  hideRules: '',
  highlightRules: '',
  highlightRepliesToMe: false,
  highlightColor: '#d2a8ff',
  highlightOpacity: 25,
};

export type Settings = typeof defaultValues;
export type SettingKey = keyof Settings;
export const defaults: Readonly<Settings> = defaultValues;
const settingKeys = Object.keys(defaults) as SettingKey[];

type SettingRanges = Partial<Record<SettingKey, readonly [number, number]>>;

export const ranges = {
  emoteScale: [0.25, 3],
  emoteMargin: [-1, 1],
  imageWidth: [50, 800],
  imageHeight: [50, 800],
  fontSize: [0, 32],
  chatWidth: [0, 800],
  highlightOpacity: [5, 100],
} as const satisfies SettingRanges;

export const maxLengths = { fontFamily: 80, filterRules: 12_000 } as const;

function normalizeNumberSetting(key: SettingKey, input: number): number | undefined {
  const limits: SettingRanges = ranges;
  const range = limits[key];
  if (!range) {
    return;
  }
  const [min, max] = range;
  const inRange = input >= min && input <= max;
  if (!inRange) {
    return;
  }

  // Zero uses Twitch's own size. Keep older saved values at their rendered size.
  if (input === 0) {
    return 0;
  }
  switch (key) {
    case 'fontSize':
      return Math.max(8, input);
    case 'chatWidth':
      return Math.max(220, input);
    default:
      return input;
  }
}

function normalizeStringSetting(key: SettingKey, input: string): string | undefined {
  const options: Partial<Record<SettingKey, readonly string[]>> = choices;
  const allowed = options[key];
  if (allowed) {
    return allowed.includes(input) ? input : undefined;
  }
  switch (key) {
    case 'stripeColor':
    case 'highlightColor':
      if (key === 'stripeColor' && input === '') {
        return '';
      }
      return /^#[\da-f]{6}$/i.test(input) ? input : undefined;
    case 'fontFamily': {
      const valid = input.length <= maxLengths.fontFamily && /^[\p{L}\p{N} ._-]*$/u.test(input);
      return valid ? input.trim() : undefined;
    }
    case 'hideRules':
    case 'highlightRules':
      return input.length <= maxLengths.filterRules ? input : undefined;
  }
}

function normalizeSetting(key: SettingKey, input: unknown): Settings[SettingKey] | undefined {
  if (typeof input !== typeof defaults[key]) {
    return;
  }
  switch (typeof input) {
    case 'boolean':
      return input;
    case 'number':
      return normalizeNumberSetting(key, input);
    case 'string':
      return normalizeStringSetting(key, input);
  }
}

export function normalizeSettings(value: unknown): Partial<Settings> {
  if (!isRecord(value)) {
    return {};
  }

  const accepted: [SettingKey, Settings[SettingKey]][] = [];
  for (const key of settingKeys) {
    const normalized = normalizeSetting(key, value[key]);
    if (normalized !== undefined) {
      accepted.push([key, normalized]);
    }
  }
  return Object.fromEntries(accepted);
}

export function watchSettings(
  onChange: (settings: Partial<Settings>, storedKeys: ReadonlySet<SettingKey>) => void,
): {
  initial: Promise<Settings>;
  stop: () => void;
} {
  // Apply any changes received during the read before rendering the initial settings.
  let initialChanges: Partial<Settings> | undefined = {};
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    const patch = Object.fromEntries(
      settingKeys
        .filter((key) => key in changes)
        .map((key) => [key, changes[key].newValue ?? defaults[key]]),
    );
    if (!Object.keys(patch).length) {
      return;
    }

    const settings = normalizeSettings(patch);
    if (initialChanges) {
      Object.assign(initialChanges, settings);
    } else {
      // Removal restores the default in the UI, but cannot confirm an explicit save.
      // As in saveSettings, only an exact stored value is evidence of a write.
      const keys = Object.keys(settings) as SettingKey[];
      const storedKeys = new Set(keys.filter((key) => changes[key].newValue === settings[key]));
      onChange(settings, storedKeys);
    }
  };
  chrome.storage.local.onChanged.addListener(listener);
  const stop = () => chrome.storage.local.onChanged.removeListener(listener);

  async function loadInitialSettings(read: Promise<unknown>): Promise<Settings> {
    let stored: unknown;
    try {
      stored = await read;
    } catch (error) {
      stop();
      throw error;
    }
    const settings = { ...defaults, ...normalizeSettings(stored), ...initialChanges };
    initialChanges = undefined;
    return settings;
  }

  const initial = loadInitialSettings(chrome.storage.local.get(settingKeys));
  return { initial, stop };
}

export function saveSettings(settings: Partial<Settings>): Promise<WriteResult> {
  return sendWorkerWrite({ type: 'save-settings', settings }, async () => {
    const changes = normalizeSettings(settings);
    const keys = Object.keys(changes) as SettingKey[];
    if (!keys.length) {
      return false;
    }
    const stored = await chrome.storage.local.get(keys);
    return keys.every((key) => Object.hasOwn(stored, key) && stored[key] === changes[key]);
  });
}
