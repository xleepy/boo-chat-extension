import { isRecord } from '@/shared/lib/validation';
import { normalizeSettings } from './settings';
import type { Settings } from './settings';

function flag(value: unknown, bit: number): boolean | undefined {
  const bits: unknown = Array.isArray(value) ? value[0] : value;
  return typeof bits === 'number' ? Boolean(bits & (1 << bit)) : undefined;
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

function filterLines(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const lines: string[] = [];
  for (const row of Object.values(value)) {
    if (!isRecord(row) || typeof row.keyword !== 'string') continue;
    const keyword = row.keyword.replace(/[\r\n]+/g, ' ').trim();
    if (!keyword) continue;
    const type = legacyNumber(row.type ?? 0);
    if (![0, 2, 3, 4].includes(type)) continue;
    if (type !== 2 && (keyword.includes('*') || /^~\/.*\/[a-z]*$/i.test(keyword))) continue;
    const channels = legacyChannels(row.channels);
    if (!channels) {
      continue;
    }
    const color =
      typeof row.color === 'string' && /^#[\da-f]{6}$/i.test(row.color) ? `{${row.color}} ` : '';
    const exact = type === 2 || (type === 0 && keyword.startsWith('<') && keyword.endsWith('>'));
    const prefix = type === 3 ? '@' : type === 4 ? '#' : exact ? '!' : '=';
    const value =
      exact && keyword.startsWith('<') && keyword.endsWith('>') ? keyword.slice(1, -1) : keyword;
    lines.push(`${channels.length ? `[${channels.join(', ')}] ` : ''}${color}${prefix}${value}`);
  }
  if (lines.length) {
    return lines.join('\n');
  }
}

function readJson(storage: Storage, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;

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

  return normalizeSettings({
    sevenTV: flag(data.emotes, 4),
    animatedEmotes: flag(data.emotes, 1),
    zeroWidth: data.seventvZeroWidth ?? flag(data.emotes, 5),
    unlistedEmotes: flag(data.emotes, 6),
    emoteScale: data.emoteScale,
    emoteMargin: data.emoteMargin,
    emoteMenu: typeof data.emoteMenu === 'number' ? data.emoteMenu > 0 : data.clickTwitchEmotes,
    autocomplete: data.emoteAutocomplete,
    preferEmotes: data.tabCompletionEmotePriority,
    insertOnRightClick: flag(data.chat, 13),
    mediaMode:
      data.linkPreviewHideAll === true
        ? 'hide'
        : data.linkPreview === false
          ? 'links'
          : data.linkPreviewHideLink2 === true
            ? 'preview'
            : data.linkPreview === true
              ? 'both'
              : undefined,
    blurPreviews: data.linkPreviewBlur,
    zoomPreviews: data.linkPreviewZoom2,
    imageWidth: data.linkPreviewMaxWidth,
    imageHeight: data.linkPreviewMaxHeight,
    hideNativeGifs: data.hideNativeGifs,
    fontFamily: readJson(storage, 'rte_chatFontFamily'),
    fontSize: legacyNumber(readJson(storage, 'rte_chatFontSize')),
    chatWidth: data.chatWidthResize === true && data.chatWidth !== 340 ? data.chatWidth : undefined,
    chatSide: data.chatLayout === 1 ? 'left' : data.chatLayout === 2 ? 'right' : undefined,
    reverseChat: data.reverseChatDirection,
    stripeChat: data.splitChat,
    stripeColor: data.splitChatColor,
    showNameColors: flag(data.usernames, 1),
    showLocalizedNames: flag(data.usernames, 2),
    showBadges: flag(data.usernames, 3),
    showReplies: flag(data.chat, 0),
    showCommunity: flag(data.chat, 5),
    showPinned: data.pinnedMessages === 1 ? false : undefined,
    showVodTimestamps:
      typeof data.vodChatHideTimestamps === 'boolean' ? !data.vodChatHideTimestamps : undefined,
    copyMessages: flag(data.chat, 8),
    deletedMode: ['twitch', 'show', 'hide', 'highlight'][legacyNumber(data.deletedMessages)],
    dimDeleted:
      typeof data.deletedMessagesNoDim === 'boolean' ? !data.deletedMessagesNoDim : undefined,
    hideRules: filterLines(data.blacklistKeywords),
    highlightRules: filterLines(data.highlightKeywords),
    highlightColor: data.highlightDefaultColor,
    highlightOpacity: data.highlightOpacity,
  });
}
