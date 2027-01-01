import { flushSync } from 'react-dom';
import english from '@/shared/i18n/locales/en.json';
import ukrainian from '@/shared/i18n/locales/uk.json';
import { createLocaleStore } from '@/shared/i18n';
import { defaults } from '@/entities/settings';
import {
  availableRecentEmotes,
  createEmoteCatalog,
  parseRecentSelection,
  compareEmoteCatalog,
} from '@/entities/emote';
import type { EmoteCatalog, EmoteCatalogSnapshot, EmoteSetStatus } from '@/entities/emote';
import type { Emote } from '@/entities/emote';
import type { TwitchEmoteSets } from '@/shared/lib/twitch';
import { createWaitFor, expect, runFixture } from './browser-fixture';

const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function equal(actual: unknown, expected: unknown, message: string): void {
  expect(
    actual === expected,
    message + ' (expected ' + String(expected) + ', got ' + String(actual) + ')',
  );
}

function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  expect(element, 'Missing element ' + selector);
  return element;
}

const waitForCommit = createWaitFor(800);

const observers: PageObserver[] = [];
type PageEntry = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>;

class PageObserver {
  private readonly targets = new Set<Element>();
  private readonly pending: PageEntry[] = [];
  observations = 0;

  constructor(private readonly onIntersect: (entries: PageEntry[]) => void) {
    observers.push(this);
  }

  observe(target: Element): void {
    this.observations++;
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  watches(target: Element): boolean {
    return this.targets.has(target);
  }

  disconnect(): void {
    this.targets.clear();
  }

  takeRecords(): PageEntry[] {
    return this.pending.splice(0);
  }

  queueVisible(target: Element): void {
    expect(this.watches(target), 'Queue only observed page ends');
    this.pending.push({ target, isIntersecting: true });
  }

  deliver(): void {
    this.onIntersect(this.takeRecords());
  }

  report(target: Element, isIntersecting = true): void {
    expect(this.watches(target), 'Only report observed elements');
    this.onIntersect([{ target, isIntersecting }]);
  }

  reportVisible(...targets: Element[]): void {
    expect(
      targets.every((target) => this.watches(target)),
      'Observe all visible page ends',
    );
    this.onIntersect(targets.map((target) => ({ target, isIntersecting: true })));
  }
}

function observerFor(target: Element): PageObserver {
  const observer = observers.find((observer) => observer.watches(target));
  expect(observer, 'The mounted target should be observed');
  return observer;
}

function checkRecentEmotes(sample: Emote): void {
  const saved = { ...sample, id: 'a'.repeat(24) };
  const alias = { ...saved, code: 'ChannelAlias' };
  const winner: Emote = { ...saved, provider: 'betterTTV' };
  const history = { sevenTV: [saved], betterTTV: [], ffz: [] };
  const settings = { ...defaults, unlistedEmotes: false };
  const sets = {
    sevenTV: { channel: { emotes: [alias] }, global: { emotes: [saved] } },
    betterTTV: { channel: { emotes: [winner] }, global: { emotes: [] } },
    ffz: { channel: { emotes: [] }, global: { emotes: [] } },
  };
  const catalog = createEmoteCatalog('fixture_channel', sets, settings);
  equal(catalog.byCode.get(saved.code), winner, 'Keep the channel winner for chat and suggestions');
  equal(
    availableRecentEmotes(history, 'sevenTV', catalog)[0],
    alias,
    'Use an insertable alias when the saved code resolves to a different provider',
  );

  sets.sevenTV.global.emotes = [{ ...saved, id: 'b'.repeat(24) }];
  const renamed = createEmoteCatalog('fixture_channel', sets, settings);
  equal(compareEmoteCatalog(catalog, renamed), 'unchanged', 'Ignore changes to shadowed codes');

  sets.betterTTV.channel.emotes = [];
  sets.sevenTV.global.emotes = [saved];
  const unshadowed = createEmoteCatalog('fixture_channel', sets, settings);
  equal(
    compareEmoteCatalog(catalog, unshadowed),
    'messages',
    'Detect a new winner for the saved code',
  );
  equal(
    availableRecentEmotes(history, 'sevenTV', unshadowed)[0],
    saved,
    'Prefer the saved alias when its code is available',
  );

  sets.betterTTV.channel.emotes = [winner];
  sets.sevenTV.channel.emotes = [{ ...alias, listed: false }];
  const filtered = createEmoteCatalog('fixture_channel', sets, settings);
  equal(
    availableRecentEmotes(history, 'sevenTV', filtered).length,
    0,
    'Respect unlisted filtering',
  );
  const disabled = createEmoteCatalog('fixture_channel', sets, {
    ...settings,
    sevenTV: false,
    unlistedEmotes: true,
  });
  equal(
    availableRecentEmotes(history, 'sevenTV', disabled).length,
    0,
    'Respect disabled providers',
  );

  const longId = 'a'.repeat(26);
  expect(parseRecentSelection({ ...saved, id: longId }), 'Allow a 26-character 7TV ID');
  expect(!parseRecentSelection({ ...winner, id: longId }), 'Reject a 7TV-only ID for BetterTTV');
  expect(parseRecentSelection(winner), 'Allow a valid BetterTTV ID');
}

function checkFrankerFaceZPriority(sample: Emote): void {
  const bttv: Emote = { ...sample, provider: 'betterTTV' };
  const ffz: Emote = { ...sample, provider: 'ffz', id: '25927' };
  const history = { sevenTV: [], betterTTV: [], ffz: [ffz] };
  const sets = {
    sevenTV: { channel: { emotes: [sample] }, global: { emotes: [sample] } },
    betterTTV: { channel: { emotes: [bttv] }, global: { emotes: [] } },
    ffz: { channel: { emotes: [ffz] }, global: { emotes: [] } },
  };
  const catalog = () => createEmoteCatalog('fixture_channel', sets, defaults);
  equal(catalog().byCode.get(sample.code), sample, 'Prefer 7TV among channel emotes');
  sets.sevenTV.channel.emotes = [];
  equal(catalog().byCode.get(sample.code), bttv, 'Prefer BetterTTV over FFZ in the same scope');
  equal(availableRecentEmotes(history, 'ffz', catalog()).length, 0, 'Omit shadowed FFZ history');
  sets.betterTTV.channel.emotes = [];
  const visible = catalog();
  equal(visible.byCode.get(sample.code), ffz, 'Prefer FFZ channel emotes over 7TV globals');
  equal(availableRecentEmotes(history, 'ffz', visible)[0], ffz, 'Restore available FFZ history');
  expect(parseRecentSelection(ffz), 'Accept numeric FFZ IDs in stored history');
  expect(
    !parseRecentSelection({ ...ffz, id: 'a'.repeat(24) }),
    'Reject other providers’ IDs for FFZ',
  );
  sets.ffz.channel.emotes = [{ ...ffz, hidden: true }];
  const hidden = catalog();
  expect(hidden.byCode.has(sample.code), 'Render a hidden FFZ code in chat');
  equal(compareEmoteCatalog(visible, hidden), 'selection', 'Visibility only affects selection');
  equal(
    availableRecentEmotes(history, 'ffz', hidden).length,
    0,
    'Keep hidden FFZ codes out of history',
  );
  sets.ffz.channel.emotes = [{ ...ffz, hidden: true, image: 'changed' }];
  equal(compareEmoteCatalog(hidden, catalog()), 'messages', 'Update hidden images in chat');
}

async function exercisePicker(): Promise<void> {
  Object.defineProperty(navigator, 'language', { value: 'en-US' });
  Object.assign(globalThis, {
    chrome: {
      i18n: {
        getMessage(key: string) {
          if (key === 'interfaceLanguage') {
            return 'en';
          }
          return key;
        },
      },
    },
    IntersectionObserver: PageObserver,
  });
  const { EmotePalette } = await import('@/features/emote-picker/model/emote-palette');
  const locale = createLocaleStore('en');

  let settings = defaults;
  const requests: {
    resolve: (sets: TwitchEmoteSets) => void;
    reject: (error: Error) => void;
  }[] = [];
  const emotes = Array.from({ length: 30 }, (_, index): Emote => ({
    id: String(index),
    code: 'Fixture' + index,
    provider: 'sevenTV',
    page: '',
    image,
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  }));
  checkRecentEmotes(emotes[0]);
  checkFrankerFaceZPriority(emotes[0]);
  let ffzCodeReads = 0;
  const channel: Emote = {
    ...emotes[0],
    provider: 'ffz',
    get code() {
      ffzCodeReads++;
      return 'fallDamage';
    },
    id: '739826',
  };
  const global = { ...channel, code: 'CatBag', id: '25927' };
  const hidden = { ...channel, code: 'ZrehplaR', id: '9', hidden: true };
  const channelCatalog = (items: readonly Emote[], globals: readonly Emote[] = []) =>
    createEmoteCatalog(
      'fixture_channel',
      {
        sevenTV: { channel: { emotes: items }, global: { emotes: globals } },
        betterTTV: { channel: { emotes: [] }, global: { emotes: [] } },
        ffz: { channel: { emotes: [channel] }, global: { emotes: [global, hidden] } },
      },
      settings,
    );
  const catalog = channelCatalog(emotes);
  const emptyCatalog: EmoteCatalog = {
    byCode: new Map(),
    groups: catalog.groups.map((group) => ({ ...group, emotes: [] })),
  };
  function snapshot(catalog: EmoteCatalog, channel: EmoteSetStatus): EmoteCatalogSnapshot {
    return {
      catalog,
      channelLogin: 'fixture_channel',
      status: {
        sevenTV: { channel, global: 'ready' },
        betterTTV: { channel: 'ready', global: 'ready' },
        ffz: { channel: 'ready', global: 'ready' },
      },
    };
  }
  let current = snapshot(emptyCatalog, 'loading');
  let setRetries = 0;
  let dismissals = 0;
  const palette = new EmotePalette({
    locale,
    settings: () => settings,
    emotes: {
      get current() {
        return current;
      },
      retryFailed() {
        setRetries++;
        current = snapshot(emptyCatalog, 'loading');
        palette.refresh();
      },
    },
    recentEmotes: () => ({ sevenTV: [], betterTTV: [], ffz: [global] }),
    loadTwitch: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    insert: () => {},
    dismiss: () => {
      dismissals++;
    },
    openNativeTwitch: () => {},
  });
  // Keep the catalog scrollable even in a wide test viewport.
  palette.element.style.width = '260px';
  palette.element.style.height = '240px';
  document.body.append(palette.element);

  let pendingPageEnd: Element;
  try {
    palette.refresh();
    const root = palette.element.shadowRoot;
    expect(root, 'The picker must render into its shadow root');
    const search = find<HTMLInputElement>(root, 'input[type="search"]');
    const scroller = find<HTMLDivElement>(root, '.catalog');
    equal(scroller.getAttribute('aria-label'), english.emoteSets.message, 'Name the catalog group');
    for (const control of root.querySelectorAll('.source, .scope')) {
      equal(
        control.getAttribute('aria-controls'),
        scroller.id,
        'Connect the control to the catalog',
      );
    }
    const buttons = () => [...root.querySelectorAll('.emote')];
    const status = () => root.querySelector('.catalog [role="status"]')?.textContent;
    const waitForStatus = (expected: string, reason: string) =>
      waitForCommit(() => status() === expected, reason);
    const waitForButtons = (count: number, reason: string) =>
      waitForCommit(() => buttons().length === count, reason);
    const type = (query: string) => {
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };

    palette.focusSearch();
    function escape(options: KeyboardEventInit = {}) {
      return search.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      );
    }
    for (const query of ['', 'fi']) {
      type(query);
      if (query) {
        await waitForCommit(
          () => !root.querySelector('.scopes'),
          'Commit the search before composing',
        );
      }
      search.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      expect(escape({ isComposing: true }), 'Leave Escape to the IME');
      search.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      expect(escape({ keyCode: 229 }), 'Keep the final IME key after compositionend');
      equal(search.value, query, 'Preserve the composing search');
      equal(dismissals, 0, 'Leave the menu open during composition');
    }
    expect(!escape(), 'Handle regular Escape after composition');
    await waitForCommit(() => search.value === '', 'Clear a nonempty search on Escape');
    equal(dismissals, 0, 'Keep the menu open when clearing the search');
    equal(root.activeElement, search, 'Keep focus on search after clearing it');
    equal(status(), english.emoteLoading.message, 'A pending 7TV set should show loading');
    type('Fixture29');
    await waitForCommit(() => !root.querySelector('.scopes'), 'Hide scopes during search');
    expect(!root.querySelector('.source[aria-pressed=true]'), 'Search includes all providers');
    equal(status(), english.emoteLoading.message, 'A search should wait for pending sets');
    current = snapshot(emptyCatalog, 'failed');
    palette.refresh();
    await waitForStatus(english.emoteLoadFailed.message, 'A failed 7TV set should show an error');
    find<HTMLButtonElement>(root, '.catalog-actions button').click();
    equal(setRetries, 1, 'Retry should call the external catalog loader');
    await waitForStatus(
      english.emoteLoading.message,
      'Retrying a 7TV set should show loading again',
    );
    equal(root.activeElement, search, 'Retrying a 7TV set should focus the search input');
    equal(search.value, 'Fixture29', 'A retry should preserve the query');
    current = snapshot(emptyCatalog, 'ready');
    palette.refresh();
    await waitForStatus(
      english.emoteNoMatches.message,
      'An empty successful search should show no matches',
    );
    type('');
    await waitForCommit(
      () => root.querySelector('.catalog .empty')?.textContent === english.emoteUnavailable.message,
      'An empty successful set should show its empty state',
    );
    current = snapshot(catalog, 'ready');
    palette.refresh();

    await waitForButtons(24, 'The picker should render the first page');
    const firstButton = buttons()[0];
    const pageEnd = find(root, '.page-end');
    const pagination = observerFor(pageEnd);
    const observations = pagination.observations;
    palette.showChannelAvatar(image);
    await waitForCommit(
      () => root.querySelector<HTMLImageElement>('.source-avatar img')?.src === image,
      'The avatar should render in the existing picker',
    );
    equal(pagination.observations, observations, 'The avatar should not restart pagination');
    pagination.report(pageEnd);
    await waitForButtons(30, 'Reaching the page end should reveal the rest of the group');
    equal(buttons()[0], firstButton, 'The first emote button should survive pagination');
    const focused = find<HTMLButtonElement>(root, 'button[aria-label="Fixture24"]');
    focused.focus();
    equal(root.activeElement, focused, 'Focus the first emote of the second page');
    current = snapshot(channelCatalog(emotes.slice(1)), 'ready');
    palette.refresh();
    await waitForButtons(29, 'Apply a live removal before the focused emote');
    equal(
      root.activeElement,
      focused,
      'Keep focus when a live update shifts an emote across pages',
    );
    current = snapshot(catalog, 'ready');
    palette.refresh();
    await waitForButtons(30, 'Restore the first emote');
    equal(root.activeElement, focused, 'Keep focus when the emote returns to the second page');
    current = snapshot(channelCatalog(emotes.filter(({ code }) => code !== 'Fixture24')), 'ready');
    palette.refresh();
    await waitForButtons(29, 'Remove the focused emote');
    equal(root.activeElement, search, 'Focus the search after removing the active tile');
    current = snapshot(catalog, 'ready');
    palette.refresh();
    await waitForButtons(30, 'Restore the removed emote');

    const released = find<HTMLButtonElement>(root, 'button.emote');
    released.focus();
    released.blur();
    current = snapshot(channelCatalog(emotes.slice(1)), 'ready');
    palette.refresh();
    await waitForButtons(29, 'Remove a previously blurred tile');
    equal(root.activeElement, null, 'Do not reclaim focus after an explicit blur');

    const outside = document.body.appendChild(document.createElement('button'));
    find<HTMLButtonElement>(root, 'button.emote').focus();
    outside.focus();
    current = snapshot(emptyCatalog, 'ready');
    palette.refresh();
    await waitForButtons(0, 'Remove the whole catalog');
    equal(document.activeElement, outside, 'Preserve focus when the user leaves the picker');
    outside.remove();
    current = snapshot(catalog, 'ready');
    palette.refresh();
    await waitForButtons(30, 'Restore the full catalog');
    palette.focusSearch();
    scroller.scrollTop = scroller.scrollHeight;
    expect(scroller.scrollTop > 0, 'Start at the end of the catalog');
    type('f');
    type('fix');
    type('fixture');
    await waitForButtons(24, 'A search should stop at the current page');
    equal(search.value, 'fixture', 'Rapid input should keep the last query');
    equal(root.activeElement, search, 'Searching keeps the input focused');
    equal(scroller.scrollTop, 0, 'The new search starts at the top after rendering');
    const readsBeforePaging = ffzCodeReads;
    pagination.report(find(root, '.page-end'));
    await waitForButtons(30, 'A second page should include the extra search match');
    equal(ffzCodeReads, readsBeforePaging, 'Paging must not repeat the search across providers');
    expect(!root.querySelector('.page-end'), 'Finish paging after the final match');
    const tile = find<HTMLButtonElement>(root, 'button.emote');
    const thumbnails = observerFor(tile);
    const height = scroller.scrollHeight;
    thumbnails.report(tile, false);
    await waitForCommit(() => !tile.querySelector('img'), 'Release a distant thumbnail');
    equal(scroller.scrollHeight, height, 'Keep the grid stable without offscreen images');
    equal(tile.getAttribute('aria-label'), 'Fixture0', 'Keep the offscreen button accessible');
    thumbnails.report(tile);
    await waitForCommit(
      () => tile.querySelector<HTMLImageElement>('img')?.src === image,
      'Restore the thumbnail when scrolling back',
    );
    type('Fixture29');
    await waitForButtons(1, 'Searching should filter the catalog');
    expect(!thumbnails.watches(tile), 'Release a tile when it leaves the search results');
    type('');
    await waitForButtons(24, 'Clearing the search should reset pagination');
    equal(requests.length, 0, '7TV catalog updates should leave the Twitch loader idle');

    const longGroup = (name: string) =>
      Array.from({ length: 50 }, (_, index) => ({ ...emotes[0], code: name + index }));
    current = snapshot(
      channelCatalog(longGroup('BatchChannel'), longGroup('BatchGlobal')),
      'ready',
    );
    palette.refresh();
    type('Batch');
    await waitForButtons(48, 'Start with one page per matching group');
    const channelEnd = find(root, '[data-group="sevenTV-channel"] .page-end');
    pagination.queueVisible(channelEnd);
    type('BatchChannel');
    await waitForButtons(24, 'A narrower query resets the shared group');
    flushSync(() => pagination.deliver());
    equal(buttons().length, 24, 'Ignore a queued page end from the previous search');
    type('Batch');
    await waitForButtons(48, 'Restore both groups on the first page');
    const newChannelEnd = find(root, '[data-group="sevenTV-channel"] .page-end');
    const newGlobalEnd = find(root, '[data-group="sevenTV-global"] .page-end');
    pagination.reportVisible(newChannelEnd, newChannelEnd, newGlobalEnd);
    await waitForButtons(96, 'Advance each visible group once despite duplicate reports');
    expect(!pagination.watches(newChannelEnd), 'Release the previous page boundary');

    type('damage');
    await waitForButtons(1, 'Search FFZ from the 7TV tab');
    equal(buttons()[0].getAttribute('aria-label'), 'fallDamage', 'Match FFZ by substring');
    const ffzButton = find<HTMLButtonElement>(root, 'button[data-provider="ffz"]');
    equal(ffzButton.getAttribute('aria-label'), 'FrankerFaceZ', 'Label the FFZ button');
    ffzButton.click();
    await waitForCommit(
      () => ffzButton.getAttribute('aria-pressed') === 'true',
      'Selecting a provider clears the search and marks its tab',
    );
    equal(search.value, '', 'Switching to FFZ clears the search');
    equal(root.activeElement, search, 'Switching providers does not remount the search field');
    find(root, '[data-group="ffz-recent"] button[aria-label="CatBag"]');
    find(root, '[data-group="ffz-channel"] button[aria-label="fallDamage"]');
    find<HTMLButtonElement>(root, '.scope:last-child').click();
    await waitForCommit(
      () => root.querySelector('[data-group="ffz-global"] button[aria-label="CatBag"]'),
      'Switch to global FFZ emotes',
    );
    expect(
      !root.querySelector('[data-tcl-code="ZrehplaR"]'),
      'Keep hidden codes out of the picker',
    );
    ffzButton.focus();
    equal(root.activeElement, ffzButton, 'Focus the enabled provider before disabling it');
    settings = { ...settings, sevenTV: false, betterTTV: false, ffz: false };
    palette.refresh();
    await waitForStatus(
      english.emoteTwitchLoading.message,
      'Falling back to Twitch should show loading immediately',
    );
    expect(ffzButton.disabled, 'Disable the FFZ button with the provider');
    equal(root.activeElement, search, 'Restore focus after disabling the active provider');
    type('Target');
    palette.focusSearch();
    locale.getState().setLanguage('uk');
    await waitForCommit(
      () => palette.element.lang === 'uk',
      'The open picker should adopt the selected language',
    );
    equal(
      status(),
      ukrainian.emoteTwitchLoading.message,
      'Changing languages should translate the active loading message',
    );
    equal(root.activeElement, search, 'Changing the language should preserve search focus');
    palette.showChannelAvatar(image);
    equal(search.value, 'Target', 'Redrawing during a pending request should preserve the query');
    equal(
      requests.length,
      1,
      'Search, language, and avatar changes should share the pending Twitch request',
    );

    requests[0].reject(new Error('Fixture request failed'));
    await waitForCommit(
      () => root.querySelector('.catalog-actions button'),
      'The failure should reveal retry without the Suspense fallback delay',
      160,
    );
    equal(
      status(),
      ukrainian.emoteTwitchLoadFailed.message,
      'A failed request should expose retry',
    );
    const retry = find<HTMLButtonElement>(root, '.catalog-actions button');
    retry.click();
    retry.click();
    equal(
      requests.length,
      2,
      'Only one retry request should start even if the old button fires again',
    );
    equal(root.activeElement, search, 'Retry should return focus to the search input');
    await waitForStatus(
      ukrainian.emoteTwitchLoading.message,
      'Retry should reenter the loading state',
    );

    requests[1].resolve({
      recent: [],
      global: [],
      channel: [
        { id: '1', code: 'TargetEmote', locked: false },
        { id: '2', code: 'OtherEmote', locked: true },
        ...Array.from({ length: 24 }, (_, index) => ({
          id: String(index + 3),
          code: 'Channel' + index,
          locked: false,
        })),
      ],
    });
    await waitForCommit(
      () => buttons().length === 1,
      'The ready catalog should render without the Suspense fallback delay',
      160,
    );
    equal(buttons().length, 1, 'The loaded list should respect the current query');
    equal(
      buttons()[0].getAttribute('aria-label'),
      'TargetEmote',
      'The matching Twitch emote should be rendered',
    );
    type('channel');
    await waitForButtons(24, 'Show a full page of matching Twitch emotes');
    expect(!root.querySelector('.page-end'), 'An exact page of results has no next page');
    type('');
    await waitForCommit(
      () => root.querySelector('[data-group="twitch-channel"] .page-end'),
      'Clearing the search restores the full Twitch catalog',
    );
    const lockedEmote = find<HTMLButtonElement>(root, 'button:has([data-tcl-code="OtherEmote"])');
    equal(lockedEmote.disabled, true, 'Locked Twitch emotes should be disabled');
    equal(buttons().length, 24, 'The Twitch catalog should start with one page');
    pagination.report(find(root, '[data-group="twitch-channel"] .page-end'));
    await waitForButtons(26, 'Twitch pagination should work after the list loads');
    type('e');
    await waitForButtons(24, 'Restart Twitch paging on a new search');
    pendingPageEnd = find(root, '.page-end');
    expect(pagination.watches(pendingPageEnd), 'Watch the new boundary until the menu closes');
  } finally {
    palette.disconnect();
    palette.element.remove();
  }
  expect(!observers.some((observer) => observer.watches(pendingPageEnd)), 'Stop paging on close');
}

const result = find<HTMLOutputElement>(document, '#result');
void runFixture(result, exercisePicker);
