import type { EmoteThumbnail } from '../emotes/emotes';

const MATCH_LIST = '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const MATCH_OPTION = 'button[data-click-index], [role="option"]';
const TRAY = '.chat-input-tray__open--web-nonpersistent';
const TWITCH_IMAGE = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v[12]\//;
const EMOTE_CODE = /^[^@/\s\u0000-\u001f\u007f]{1,64}$/u;

export function findTwitchSuggestions(scope: HTMLElement): HTMLElement | undefined {
  return [...scope.querySelectorAll<HTMLElement>(MATCH_LIST)].find(list => list.getClientRects().length);
}

export function hasTwitchCompletion(scope: HTMLElement): boolean {
  const list = findTwitchSuggestions(scope);
  return Boolean(list?.querySelector(':is(button, [role="option"]):not(:disabled, [aria-disabled="true"])'));
}

export function twitchSuggestionsChanged(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(MATCH_LIST)) return true;
  return [...record.addedNodes, ...record.removedNodes].some(node =>
    node instanceof Element && (node.matches(MATCH_LIST) || node.querySelector(MATCH_LIST)));
}

export function twitchEmoteSuggestions(list: HTMLElement, prefix: string): EmoteThumbnail[] | undefined {
  const rows = list.querySelectorAll<HTMLElement>(MATCH_OPTION);
  if (!rows.length) return list.querySelector('button, a[href]') ? undefined : [];

  const emotes: EmoteThumbnail[] = [];
  for (const row of rows) {
    const image = row.querySelector('img');
    const source = image?.currentSrc || image?.src;
    const label = row.textContent?.trim();
    const replacement = row.getAttribute('data-a-target')?.trim();
    const code = [label === replacement ? label : undefined, image?.alt.trim()].find(value => value && EMOTE_CODE.test(value));
    // The same tray also carries user and command matches.
    if (!source || !TWITCH_IMAGE.test(source) || !code) return;
    if (row.matches(':disabled, [aria-disabled="true"]') || !code.toLowerCase().includes(prefix)) continue;
    emotes.push({
      code,
      image: source,
      stillImage: source.replace(/\/(?:animated|default)\//, '/static/'),
      width: image?.naturalWidth || 28,
      height: image?.naturalHeight || 28,
    });
  }
  return emotes;
}

export function twitchSuggestionSurface(list: HTMLElement): HTMLElement {
  const tray = list.closest<HTMLElement>(TRAY);
  if (!tray || [...tray.querySelectorAll('button, a[href], [role="button"]')].some(control => !list.contains(control))) return list;
  return tray;
}
