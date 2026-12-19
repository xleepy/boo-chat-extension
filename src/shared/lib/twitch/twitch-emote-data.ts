import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { chatRoute } from './twitch-dom';
import { reactProps } from './twitch-react';

export const TWITCH_PICKER = '[data-a-target="chat-emote-picker"]';
const REQUEST = 'twitch-7tv-lite:twitch-emotes';
const RESPONSE = 'twitch-7tv-lite:twitch-emote-data';

export const twitchEmoteSections = ['recent', 'channel', 'global'] as const;
export type TwitchEmoteSection = (typeof twitchEmoteSections)[number];

interface TwitchEmote {
  id: string;
  code: string;
  locked: boolean;
}

export type TwitchEmoteSets = Record<TwitchEmoteSection, TwitchEmote[]>;

interface EmoteFields {
  code: 'code' | 'token';
  lock: 'locked' | 'isLocked';
  lockedByDefault?: boolean;
}

const pickerFields = { code: 'token', lock: 'isLocked' } satisfies EmoteFields;
const snapshotFields = {
  code: 'code',
  lock: 'locked',
  lockedByDefault: true,
} satisfies EmoteFields;

function emoteList(values: unknown[], fields: EmoteFields): TwitchEmote[] {
  const emotes = new Map<string, TwitchEmote>();
  for (const value of values) {
    if (!value || typeof value !== 'object') {
      continue;
    }
    const item = value as Record<string, unknown>;
    const { id } = item;
    const code = item[fields.code];
    const lock = item[fields.lock];
    if (typeof id !== 'string' || !/^(?:\d{1,20}|emotesv2_[a-z0-9_]{1,80})$/i.test(id)) {
      continue;
    }
    // eslint-disable-next-line no-control-regex -- Reject control characters in Twitch emote codes.
    if (typeof code !== 'string' || !/^[^\s\u0000-\u001f\u007f]{1,64}$/u.test(code)) {
      continue;
    }
    let locked: boolean;
    if (typeof lock === 'boolean') {
      locked = lock;
    } else {
      locked = fields.lockedByDefault ?? false;
    }
    if (!emotes.has(code)) {
      emotes.set(code, { id, code, locked });
    }
  }
  return [...emotes.values()];
}

function readPickerSets(picker: Element): TwitchEmoteSets | undefined {
  const { login } = chatRoute(location.pathname);
  let sets: Record<TwitchEmoteSection, unknown[]> | undefined;
  for (const props of reactProps(picker)) {
    if (sets) {
      // The parent may still be filling the account's emote sets.
      const data = props.emoteSetsData as { loading?: unknown } | undefined;
      if (data?.loading === true) {
        return;
      }
      if (data) {
        break;
      }
      continue;
    }

    const { channelLogin, frequentlyUsedEmotes, globalEmotes, sortedChannelEmotes } = props;
    if (
      !Array.isArray(frequentlyUsedEmotes) ||
      !Array.isArray(globalEmotes) ||
      !Array.isArray(sortedChannelEmotes)
    ) {
      continue;
    }
    if (login) {
      if (typeof channelLogin !== 'string' || channelLogin.toLowerCase() !== login) {
        return;
      }
    }

    // Guests can get the default frequently used globals without the full global set.
    let globals = globalEmotes;
    if (!globals.length) {
      globals = frequentlyUsedEmotes.filter((emote) => emote?.type === 'GLOBALS');
    }
    sets = { recent: frequentlyUsedEmotes, global: globals, channel: sortedChannelEmotes };
  }
  if (!sets) {
    return;
  }
  return {
    recent: emoteList(sets.recent, pickerFields),
    global: emoteList(sets.global, pickerFields),
    channel: emoteList(sets.channel, { ...pickerFields, lockedByDefault: true }),
  };
}

export function installTwitchEmoteReader(): void {
  document.addEventListener(REQUEST, (event) => {
    const picker = event.target;
    if (!(picker instanceof Element) || !picker.matches(TWITCH_PICKER)) {
      return;
    }
    const sets = readPickerSets(picker);
    if (sets) {
      picker.dispatchEvent(new CustomEvent(RESPONSE, { detail: sets }));
    }
  });
}

export function requestTwitchEmoteSets(picker: Element): TwitchEmoteSets | undefined {
  return requestPageData(picker, { request: REQUEST, response: RESPONSE }, (value) => {
    if (!isRecord(value)) {
      return;
    }
    const { recent, global, channel } = value;
    if (!Array.isArray(recent) || !Array.isArray(global) || !Array.isArray(channel)) {
      return;
    }
    return {
      recent: emoteList(recent, snapshotFields),
      global: emoteList(global, snapshotFields),
      channel: emoteList(channel, snapshotFields),
    };
  });
}
