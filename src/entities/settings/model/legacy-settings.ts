import { isRecord } from '@/shared/lib/validation';
import { formatFilterRule } from './filter-rules';
import type { FilterRule } from './filter-rules';
import { normalizeSettings } from './settings';
import type { Settings } from './settings';

function flag(value: unknown, bit: number): boolean | undefined {
  let bits = value;
  if (Array.isArray(value)) {
    bits = value[0];
  }
  if (typeof bits === 'number') {
    return Boolean(bits & (1 << bit));
  }
}

function invertedFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return !value;
  }
}

function legacyNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return NaN;
  }
  return Number(value);
}

function legacyChannels(value: unknown): string[] | undefined {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return;
  }
  const channels: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      continue;
    }
    const login = entry.trim();
    if (/^[a-z0-9_]{1,25}$/i.test(login)) {
      channels.push(login);
    }
  }
  // Only an empty or omitted list means that the rule applies to every channel.
  if (value.length && !channels.length) {
    return;
  }
  return channels;
}

const legacyFilterTypes = new Map<number, FilterRule['type']>([
  [0, 'text'],
  [2, 'exact'],
  [3, 'user'],
  [4, 'badge'],
]);

function legacyFilter(row: unknown): FilterRule | undefined {
  if (!isRecord(row) || typeof row.keyword !== 'string') {
    return;
  }
  const keyword = row.keyword.replace(/[\r\n]+/g, ' ').trim();
  if (!keyword) {
    return;
  }
  const type = legacyFilterTypes.get(legacyNumber(row.type ?? 0));
  if (!type) {
    return;
  }
  const usesPatternSyntax = keyword.includes('*') || /^~\/.*\/[a-z]*$/i.test(keyword);
  if (type !== 'exact' && usesPatternSyntax) {
    return;
  }
  const channels = legacyChannels(row.channels);
  if (!channels) {
    return;
  }
  const rule: FilterRule = { type, pattern: keyword, channels };
  if (typeof row.color === 'string' && /^#[\da-f]{6}$/i.test(row.color)) {
    rule.color = row.color;
  }
  const isText = type === 'text' || type === 'exact';
  const wrapped = keyword.startsWith('<') && keyword.endsWith('>');
  if (isText && wrapped) {
    const pattern = keyword.slice(1, -1);
    if (!pattern.trim()) {
      return;
    }
    rule.type = 'exact';
    rule.pattern = pattern;
  }
  return rule;
}

function filterLines(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return;
  }
  const lines: string[] = [];
  for (const row of Object.values(value)) {
    const rule = legacyFilter(row);
    if (rule) {
      lines.push(formatFilterRule(rule));
    }
  }
  if (lines.length) {
    return lines.join('\n');
  }
}

function legacyMediaMode(data: Record<string, unknown>): Settings['mediaMode'] | undefined {
  if (data.linkPreviewHideAll === true) {
    return 'hide';
  }
  if (data.linkPreview === false) {
    return 'links';
  }
  if (data.linkPreviewHideLink2 === true) {
    return 'preview';
  }
  if (data.linkPreview === true) {
    return 'both';
  }
}

function readJson(storage: Storage, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null) {
    return;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function readLegacySettings(storage: Storage): Partial<Settings> {
  const rawSettings = readJson(storage, 'rte_settings');
  let data: Record<string, unknown> = {};
  if (isRecord(rawSettings)) {
    data = rawSettings;
  }

  const settings: Partial<Record<keyof Settings, unknown>> = {
    sevenTV: flag(data.emotes, 4),
    animatedEmotes: flag(data.emotes, 1),
    zeroWidth: data.seventvZeroWidth ?? flag(data.emotes, 5),
    unlistedEmotes: flag(data.emotes, 6),
    emoteScale: data.emoteScale,
    emoteMargin: data.emoteMargin,
    emoteMenu: data.clickTwitchEmotes,
    autocomplete: data.emoteAutocomplete,
    preferEmotes: data.tabCompletionEmotePriority,
    insertOnRightClick: flag(data.chat, 13),
    mediaMode: legacyMediaMode(data),
    blurPreviews: data.linkPreviewBlur,
    zoomPreviews: data.linkPreviewZoom2,
    imageWidth: data.linkPreviewMaxWidth,
    imageHeight: data.linkPreviewMaxHeight,
    hideNativeGifs: data.hideNativeGifs,
    fontFamily: readJson(storage, 'rte_chatFontFamily'),
    fontSize: legacyNumber(readJson(storage, 'rte_chatFontSize')),
    reverseChat: data.reverseChatDirection,
    stripeChat: data.splitChat,
    stripeColor: data.splitChatColor,
    showNameColors: flag(data.usernames, 1),
    showLocalizedNames: flag(data.usernames, 2),
    showBadges: flag(data.usernames, 3),
    showReplies: flag(data.chat, 0),
    showCommunity: flag(data.chat, 5),
    showVodTimestamps: invertedFlag(data.vodChatHideTimestamps),
    copyMessages: flag(data.chat, 8),
    deletedMode: ['twitch', 'show', 'hide', 'highlight'][legacyNumber(data.deletedMessages)],
    dimDeleted: invertedFlag(data.deletedMessagesNoDim),
    hideRules: filterLines(data.blacklistKeywords),
    highlightRules: filterLines(data.highlightKeywords),
    highlightColor: data.highlightDefaultColor,
    highlightOpacity: data.highlightOpacity,
  };
  if (typeof data.emoteMenu === 'number') {
    settings.emoteMenu = data.emoteMenu > 0;
  }
  if (data.chatWidthResize === true && data.chatWidth !== 340) {
    settings.chatWidth = data.chatWidth;
  }
  if (data.chatLayout === 1) {
    settings.chatSide = 'left';
  } else if (data.chatLayout === 2) {
    settings.chatSide = 'right';
  }
  if (data.pinnedMessages === 1) {
    settings.showPinned = false;
  }
  return normalizeSettings(settings);
}
