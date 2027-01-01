import chatStyles from '../extension/chat.css';
import { createEmoteCatalog, mapEmoteProviders } from '@/entities/emote';
import type { Emote, EmoteCatalogSnapshot, EmoteProvider } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { EmoteComposer } from '@/widgets/chat-composer';
import { expect, runFixture } from './browser-fixture';

const CDN = 'https://static-cdn.jtvnw.net/emoticons/v2/';
const LIST_ID = 'tcl-emote-suggestions';

function externalEmote(provider: EmoteProvider, code: string): Emote {
  return {
    provider,
    id: '1',
    code,
    page: '',
    image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
}

function catalogWith(...emotes: Emote[]) {
  const sets = mapEmoteProviders((provider) => ({
    channel: { emotes: emotes.filter((emote) => emote.provider === provider) },
    global: { emotes: [] },
  }));
  return createEmoteCatalog('fixture', sets, defaults);
}

function twitchOption(code: string, source?: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.dataset.aTarget = code;
  const image = new Image();
  if (source) {
    image.alt = code;
    image.src = source;
  }
  button.append(image, code);
  return button;
}

function nextSuggestionsFrame(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function exerciseSuggestions(): Promise<void> {
  // Headless Chrome advances virtual timers even without a display frame.
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);

  let historyWrites = 0;
  Object.assign(globalThis, {
    chrome: {
      storage: { local: { get: async () => ({}), onChanged: { addListener() {} } } },
      runtime: {
        async sendMessage(message: { type: string }) {
          if (message.type === 'record-recent-emote') {
            historyWrites++;
          }
          return { ok: true };
        },
      },
    },
  });
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(chatStyles);
  document.adoptedStyleSheets = [stylesheet];

  const root = document.body.appendChild(document.createElement('div'));
  root.className = 'chat-input';
  const wrapper = root.appendChild(document.createElement('div'));
  const editor = wrapper.appendChild(document.createElement('textarea'));
  editor.dataset.aTarget = 'chat-input';
  editor.setAttribute('aria-controls', 'native-suggestions');

  const sevenTV = externalEmote('sevenTV', 'FixtureWave');
  const betterTTV = externalEmote('betterTTV', 'FixtureClap');
  const ffz = externalEmote('ffz', 'CatBag');
  const secret = { ...externalEmote('ffz', 'ZrehplaR'), hidden: true };
  let current: EmoteCatalogSnapshot = {
    catalog: catalogWith(sevenTV, betterTTV, ffz, secret),
    status: mapEmoteProviders(() => ({ channel: 'ready', global: 'ready' })),
  };
  let settings = defaults;
  let catalogReads = 0;
  const composer = new EmoteComposer({
    settings: () => settings,
    locale: createLocaleStore('en'),
    emotes: {
      get current() {
        catalogReads++;
        return current;
      },
      retryFailed() {},
    },
  });

  const tray = document.createElement('div');
  tray.className = 'chat-input-tray__open--web-nonpersistent';
  tray.style.cssText = 'position:absolute;width:350px;height:230px;border:1px solid';
  const native = tray.appendChild(document.createElement('div'));
  native.className = 'autocomplete-match-list';
  native.id = 'native-suggestions';
  const twitch = twitchOption('FixtureTwitch');
  wrapper.prepend(tray);

  let reachedTwitch = false;
  const sentMessages: string[] = [];
  editor.addEventListener('keydown', (event) => {
    reachedTwitch = true;
    if (event.key === 'Enter' && !event.shiftKey && !event.defaultPrevented) {
      sentMessages.push(editor.value);
      event.preventDefault();
    }
  });
  function type(text: string): void {
    editor.value = text;
    editor.setSelectionRange(text.length, text.length);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function press(
    key: string,
    options?: KeyboardEventInit,
    target: HTMLElement = editor,
  ): KeyboardEvent {
    reachedTwitch = false;
    const event = new KeyboardEvent('keydown', {
      ...options,
      key,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  }
  function list(): HTMLImageElement[] {
    return [
      ...root.querySelectorAll<HTMLImageElement>(`.tcl-composer:not([hidden]) #${LIST_ID} img`),
    ];
  }
  function codes(): string {
    return list()
      .map((image) => image.alt)
      .join(' ');
  }

  function detachList(): void {
    const panel = root.querySelector('.tcl-composer');
    expect(panel, 'Find the current suggestions panel');
    panel.remove();
    composer.syncEditor([]);
  }

  async function checkInputScopeChanges(): Promise<void> {
    const outerList = root.appendChild(document.createElement('div'));
    outerList.className = 'autocomplete-match-list';
    outerList.append(twitchOption('FixtureOuter', CDN + '1/default/dark/1.0'));
    native.replaceChildren(twitch);
    type(':fixture');
    expect(codes().includes('FixtureOuter'), 'Start with both lists in the same input');

    wrapper.classList.add('chat-input');
    await nextSuggestionsFrame();
    expect(
      codes() === 'FixtureTwitch FixtureWave FixtureClap',
      'Follow the new input scope without moving the editor',
    );
    expect(getComputedStyle(native).visibility === 'hidden', 'Hide the active native list');
    expect(getComputedStyle(outerList).visibility === 'visible', 'Release the outer list');
    press('Enter');
    expect(String(editor.value) === 'FixtureTwitch ', 'Insert the active Twitch match');

    type(':fixture');
    wrapper.classList.remove('chat-input');
    await nextSuggestionsFrame();
    expect(codes().includes('FixtureOuter'), 'Rejoin the outer input after losing the class');
    expect(getComputedStyle(outerList).visibility === 'hidden', 'Suppress the outer list again');
    outerList.remove();
  }

  function checkNestedLists(): void {
    const nested = root.appendChild(document.createElement('div'));
    nested.className = 'chat-input';
    const inner = nested.appendChild(document.createElement('textarea'));
    inner.dataset.aTarget = 'chat-input';
    const innerTray = nested.appendChild(document.createElement('div'));
    innerTray.className = tray.className;
    const innerList = innerTray.appendChild(document.createElement('div'));
    innerList.className = 'autocomplete-match-list';
    innerList.append(twitchOption('FixtureInner', CDN + '1/default/dark/1.0'));
    native.replaceChildren();
    type(':fixtureinner');
    expect(!codes(), 'Ignore native options in a nested input');
    expect(getComputedStyle(innerList).visibility === 'visible', 'Keep the nested list visible');
    expect(getComputedStyle(innerTray).visibility === 'visible', 'Keep the nested tray visible');
    type('fi');
    expect(press('Tab').defaultPrevented, 'A nested list cannot claim Tab in the outer input');
    expect(String(editor.value) === 'FixtureWave ', 'Complete the word in the outer input');
    native.append(twitch);
    inner.focus();
    inner.value = ':fixture';
    inner.dispatchEvent(new Event('input', { bubbles: true }));
    expect(
      codes() === 'FixtureInner FixtureWave FixtureClap',
      'Ignore the outer list in the nested input',
    );
    expect(getComputedStyle(native).visibility === 'visible', 'Keep the outer native list visible');
    expect(getComputedStyle(innerList).visibility === 'hidden', 'Hide only the active list');
    editor.focus();
    nested.remove();
  }

  async function checkNativeListChanges(): Promise<void> {
    const reused = twitchOption('FixtureOld', CDN + '1/default/dark/1.0');
    delete reused.dataset.aTarget;
    reused.querySelector('img')!.hidden = true;
    const fresh = new Image();
    fresh.src = CDN + '2/default/dark/1.0';
    fresh.alt = 'FixtureFresh';
    reused.append(fresh);
    native.replaceChildren(reused);
    type(':fixture');
    expect(
      codes() === 'FixtureFresh FixtureWave FixtureClap',
      'Skip the hidden image on a reused option',
    );
    press('Enter');
    expect(String(editor.value) === 'FixtureFresh ', 'Insert the visible replacement image');

    native.replaceChildren(twitch);
    for (const [attribute, value] of [
      ['class', 'autocomplete-match-list'],
      ['data-a-target', 'chat-input-autocomplete'],
    ]) {
      native.setAttribute(attribute, value);
      type(':fixturetw');
      expect(codes() === 'FixtureTwitch', 'Show a native option identified by ' + attribute);
      native.removeAttribute(attribute);
      await nextSuggestionsFrame();
      expect(!codes(), 'Drop the former native list after removing ' + attribute);
      press('Enter');
      expect(String(editor.value) === ':fixturetw', 'Never accept the former native option');
    }
    native.className = 'autocomplete-match-list';
    native.append(reused);
    type(':fixture');
    press('ArrowDown');
    native.prepend(reused);
    await nextSuggestionsFrame();
    press('Enter');
    expect(
      String(editor.value) === 'FixtureFresh ',
      'Preserve keyboard selection after reordering',
    );
  }

  async function checkAriaOnEscape(expectedControls: string | null): Promise<void> {
    await nextSuggestionsFrame();
    expect(
      editor.getAttribute('aria-controls') === LIST_ID,
      'Keep the Boo list active when Twitch updates its ARIA references',
    );
    expect(
      editor.getAttribute('aria-activedescendant') === LIST_ID + '-0',
      'Keep the Boo selection active when Twitch updates its own selection',
    );
    press('Escape');
    expect(!codes() && reachedTwitch, 'Close Boo and let Twitch clear its selection');
    expect(
      getComputedStyle(native).visibility === 'hidden',
      'Keep the Twitch menu hidden after Escape',
    );
    expect(
      editor.getAttribute('aria-controls') === expectedControls,
      `Restore the latest Twitch aria-controls value (${expectedControls})`,
    );
    expect(
      editor.getAttribute('aria-activedescendant') === twitch.id,
      'Restore the Twitch selection independently of the list reference',
    );
  }

  composer.mount(root);
  try {
    const dock = root.querySelector<HTMLElement>('.tcl-composer');
    expect(dock && !dock.hasAttribute('lang'), 'Keep the React suggestion list idle on startup');
    editor.focus();
    type('before :');
    expect(codes() === 'FixtureWave FixtureClap CatBag', 'Offer visible codes from all providers');
    expect(dock.lang === 'en', 'Mount the localized list on the first query');
    expect(getComputedStyle(tray).visibility === 'hidden', 'Hide the empty Twitch tray');

    type(':unmatched');
    const readsAfterInput = catalogReads;
    document.dispatchEvent(new Event('selectionchange'));
    await nextSuggestionsFrame();
    expect(catalogReads === readsAfterInput, 'Do not search twice when input also moves the caret');
    editor.setSelectionRange(1, 1);
    document.dispatchEvent(new Event('selectionchange'));
    await nextSuggestionsFrame();
    expect(
      codes() === 'FixtureWave FixtureClap CatBag',
      'Search again when the caret changes the token',
    );

    type('before :cat');
    expect(codes() === 'CatBag', 'Suggest a matching FFZ emote');
    press('Tab');
    expect(String(editor.value) === 'before CatBag ', 'Complete the FFZ code with Tab');

    type('before :fi');
    const twitchImage = twitch.querySelector('img')!;
    twitchImage.srcset = [
      '//static-cdn.jtvnw.net/emoticons/v2/2/default/dark/1.0 1.0x',
      `${CDN}2/default/dark/2.0 2.0x`,
      `${CDN}2/default/dark/3.0 3.0x`,
    ].join(', ');
    const duplicate = twitchOption(sevenTV.code, `${CDN}3/default/dark/1.0`);
    duplicate.querySelector('img')!.srcset = `${CDN}6/default/dark/2.0 2x`;
    const locked = twitchOption('FixtureLocked', `${CDN}4/default/dark/1.0`);
    locked.disabled = true;
    const otherImage = twitchOption(
      'FixtureUser',
      'https://static-cdn.jtvnw.net/jtv_user_pictures/avatar.png',
    );
    const substring = twitchOption('OtherFixture', `${CDN}5/default/dark/1.0`);
    const invisible = twitchOption('FixtureInvisible', `${CDN}7/default/dark/1.0`);
    invisible.style.visibility = 'hidden';
    const hidden = twitchOption('FixtureHidden', `${CDN}8/default/dark/1.0`);
    hidden.hidden = true;
    hidden.style.display = 'block';
    native.append(twitch, duplicate, locked, otherImage, substring, invisible, hidden);
    await nextSuggestionsFrame();

    expect(
      codes() === 'FixtureTwitch FixtureWave FixtureClap OtherFixture',
      'Combine all providers, deduplicate by code and rank prefix matches before substring matches',
    );
    expect(
      list()[0].src === `${CDN}2/default/dark/2.0`,
      'Read the 2.0x density from Twitch srcset',
    );
    expect(
      list()[1].src === `${CDN}6/default/dark/2.0`,
      'Keep the default Twitch priority and use the current srcset over a stale src',
    );
    expect(
      editor.getAttribute('aria-controls') === LIST_ID,
      'Point assistive tech at the Boo list',
    );
    expect(
      editor.getAttribute('aria-activedescendant') === LIST_ID + '-0',
      'Select the first match after the native options arrive',
    );
    expect(getComputedStyle(native).visibility === 'hidden', 'Hide the native suggestions');

    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel reply';
    tray.append(cancel);
    expect(
      getComputedStyle(cancel).visibility === 'visible',
      'Keep controls outside the list usable',
    );
    cancel.remove();

    settings = { ...settings, preferEmotes: true, animatedEmotes: false };
    composer.refresh();
    expect(
      codes() === 'FixtureWave FixtureClap FixtureTwitch OtherFixture',
      'Apply provider priority inside Boo',
    );
    expect(list()[0].src === sevenTV.image, 'Use the preferred provider for duplicate codes');
    expect(
      list()[2].src === `${CDN}2/static/dark/2.0`,
      'Honor the static emote setting for Twitch',
    );

    const arrow = press('ArrowUp');
    expect(arrow.defaultPrevented && !reachedTwitch, 'Boo owns navigation when the list is open');
    expect(
      editor.getAttribute('aria-activedescendant') === LIST_ID + '-3',
      'Wrap keyboard selection',
    );
    press('ArrowUp');
    const shiftTab = press('Tab', { shiftKey: true });
    expect(
      !shiftTab.defaultPrevented && !reachedTwitch,
      'Keep backward focus navigation without accepting a native suggestion',
    );
    expect(String(editor.value) === 'before :fi', 'Keep the query unchanged on Shift+Tab');
    const shiftEnter = press('Enter', { shiftKey: true });
    expect(!shiftEnter.defaultPrevented && !reachedTwitch, 'Keep the browser newline action');
    const enter = press('Enter');
    expect(
      enter.defaultPrevented && !reachedTwitch,
      'Accept in Boo without sending the chat message',
    );
    expect(
      editor.value === 'before FixtureTwitch ',
      'Replace the query with the selected Twitch emote',
    );
    expect(
      press('Enter', { repeat: true }).defaultPrevented,
      'Suppress repeat after inserting on Enter',
    );
    detachList();
    press('Enter', { repeat: true });
    expect(!reachedTwitch, 'Do not send on held Enter when Twitch removes the suggestion panel');

    editor.dispatchEvent(new CompositionEvent('compositionstart'));
    type(':fi');
    detachList();
    expect(!codes(), 'Keep suggestions closed throughout composition');
    expect(!press('Tab').defaultPrevented && reachedTwitch, 'Leave composition keys to the editor');
    editor.dispatchEvent(new CompositionEvent('compositionend'));
    await nextSuggestionsFrame();
    expect(codes(), 'Resume suggestions after composition ends');
    press('Escape');
    detachList();
    expect(!codes(), 'Keep a dismissed query closed on the same editor');

    let srcsetReads = 0;
    const srcset = twitchImage.srcset;
    Object.defineProperty(twitchImage, 'srcset', {
      get() {
        srcsetReads++;
        return srcset;
      },
    });
    type(':missing');
    expect(srcsetReads === 0, 'Skip image parsing for stale Twitch options');
    expect(
      !codes() && getComputedStyle(native).visibility === 'hidden',
      'Hide stale Twitch results with no match',
    );
    const unmatchedTab = press('Tab');
    expect(
      !unmatchedTab.defaultPrevented && !reachedTwitch,
      'Keep focus navigation when there is no match',
    );
    press('Enter');
    expect(
      sentMessages.length === 1 && sentMessages[0] === ':missing',
      'Send the current message on Enter while the native tray still contains stale matches',
    );

    type(':fi');
    expect(srcsetReads > 0, 'Read the Twitch image when its code matches again');
    twitch.id = 'native-fixture-twitch';
    editor.setAttribute('aria-activedescendant', twitch.id);
    await checkAriaOnEscape(native.id);

    type(':fix');
    native.id = 'updated-native-suggestions';
    editor.setAttribute('aria-controls', native.id);
    await checkAriaOnEscape(native.id);

    type(':fi');
    editor.removeAttribute('aria-controls');
    await checkAriaOnEscape(null);

    // Twitch can leave the old list mounted for several frames after a query ends.
    async function expectClosed(action: string): Promise<void> {
      expect(!codes(), `Close Boo after ${action}`);
      expect(
        getComputedStyle(native).visibility === 'hidden',
        `Do not flash Twitch after ${action}`,
      );
      await nextSuggestionsFrame();
      expect(
        getComputedStyle(tray).visibility === 'hidden' &&
          getComputedStyle(twitch).visibility === 'hidden',
        `Keep the stale Twitch tray and options hidden after ${action}`,
      );
    }

    native.replaceChildren(twitch);
    type(':fi');
    type(':fi ');
    await expectClosed('a space');

    type(':fixturetw');
    press('Tab');
    expect(String(editor.value) === 'FixtureTwitch ', 'Insert the Twitch emote on Tab');
    await expectClosed('Tab');

    type(':fi');
    editor.select();
    document.dispatchEvent(new Event('selectionchange'));
    await nextSuggestionsFrame();
    await expectClosed('selecting the query');

    // Locked rows still draw the native tray even though Boo cannot insert them.
    native.replaceChildren(locked);
    await nextSuggestionsFrame();
    expect(getComputedStyle(locked).visibility === 'hidden', 'Keep locked Twitch emotes hidden');

    // Twitch can mount a second list before removing the old one.
    type('@fixture');
    const mentions = root.appendChild(document.createElement('div'));
    mentions.className = 'autocomplete-match-list';
    mentions.append(otherImage);
    await nextSuggestionsFrame();
    expect(
      otherImage.checkVisibility({ visibilityProperty: true }),
      'Show mentions while a separate Twitch list still contains a locked emote',
    );
    expect(getComputedStyle(tray).visibility === 'hidden', 'Keep the old emote tray hidden');
    expect(!press('Tab').defaultPrevented && reachedTwitch, 'Let Twitch complete the mention');
    mentions.remove();

    // A replacement can also arrive one row at a time in the same list.
    type('/help');
    const command = native.appendChild(document.createElement('button'));
    command.textContent = '/help';
    await nextSuggestionsFrame();
    expect(
      command.checkVisibility({ visibilityProperty: true }),
      'Show commands beside old emotes',
    );
    expect(getComputedStyle(locked).visibility === 'hidden', 'Keep only the stale emote hidden');
    expect(!press('Tab').defaultPrevented && reachedTwitch, 'Let Twitch complete the command');

    // Twitch can reuse a button and hide its old image in place.
    const oldIcon = locked.querySelector('img')!;
    oldIcon.hidden = true;
    await nextSuggestionsFrame();
    expect(
      locked.checkVisibility({ visibilityProperty: true }),
      'Release a reused row with a hidden emote',
    );
    oldIcon.hidden = false;

    type(':fi');
    expect(
      getComputedStyle(command).visibility === 'hidden',
      'Hide the entire list on another query',
    );
    type('/help');
    expect(
      command.checkVisibility({ visibilityProperty: true }),
      'Restore the command on query exit',
    );
    editor.blur();
    await nextSuggestionsFrame();
    expect(locked.checkVisibility({ visibilityProperty: true }), 'Release old rows on blur');

    editor.focus();
    type(':fi');
    type('/help');
    command.remove();
    await nextSuggestionsFrame();
    expect(getComputedStyle(tray).visibility === 'hidden', 'Hide the remaining emote tray again');

    native.replaceChildren(hidden, invisible, otherImage);
    await nextSuggestionsFrame();
    expect(
      getComputedStyle(otherImage).visibility === 'visible',
      'Release the same Twitch list when it switches to mentions without another keystroke',
    );

    const mention = document.createElement('button');
    mention.textContent = 'Native text suggestion';
    native.replaceChildren(mention);
    for (const token of ['@fixture', '/help', ':@fixture', ':/help', ':' + 'f'.repeat(65)]) {
      type(token);
      expect(
        !codes() && getComputedStyle(tray).visibility === 'visible',
        'Keep the native tray for mentions, commands and invalid emote queries',
      );
      expect(
        !press('Tab').defaultPrevented && reachedTwitch,
        'Leave non-emote autocomplete keys to Twitch',
      );
    }

    native.replaceChildren(twitch);
    type(':fi');
    settings = { ...settings, autocomplete: false };
    composer.refresh();
    expect(
      !codes() && getComputedStyle(tray).visibility === 'visible',
      'Restore native behavior when Boo autocomplete is disabled',
    );
    expect(
      !press('Tab').defaultPrevented && reachedTwitch,
      'Leave disabled autocomplete keys to Twitch',
    );
    settings = { ...settings, autocomplete: true };
    composer.refresh();
    expect(
      press('Tab').defaultPrevented && !reachedTwitch,
      'Accept with Tab when Boo is enabled again',
    );
    expect(String(editor.value) === 'FixtureWave ', 'Accept the preferred external emote');

    settings = { ...settings, preferEmotes: false };
    for (const key of ['Enter', 'Tab']) {
      native.replaceChildren();
      type('before :fi');
      const highlighted = root.querySelector(`#${LIST_ID} [aria-selected="true"] img`);
      expect(highlighted?.getAttribute('alt') === sevenTV.code, 'Highlight the external match');
      native.append(twitch);
      const accept = press(key);
      expect(
        accept.defaultPrevented && !reachedTwitch && String(editor.value) === 'before FixtureWave ',
        `${key} accepts the highlighted emote when a higher-priority match arrives before refresh`,
      );

      native.replaceChildren();
      type(':fixturetw');
      expect(!codes(), 'Keep the list closed while there are no matches');
      native.append(twitch);
      const messageCount: number = sentMessages.length;
      const unseen = press(key);
      expect(String(editor.value) === ':fixturetw', `${key} leaves the query intact before paint`);
      if (key === 'Enter') {
        expect(
          sentMessages.length === messageCount + 1 && sentMessages.at(-1) === ':fixturetw',
          'Send on Enter before the first match is shown',
        );
      } else {
        expect(
          !unseen.defaultPrevented && !reachedTwitch,
          'Keep Tab navigation before the list opens',
        );
      }
    }
    await checkInputScopeChanges();
    checkNestedLists();
    await checkNativeListChanges();
    const hiddenMatch = { ...externalEmote('sevenTV', 'LimitHidden'), hidden: true };
    const visible = Array.from({ length: 9 }, (_, i) => externalEmote('sevenTV', 'Limit' + i));
    current = {
      ...current,
      catalog: catalogWith(hiddenMatch, ...visible, externalEmote('ffz', 'İstanbul')),
    };
    const nativeMatch = twitchOption('LimitTwitch', CDN + '3/default/dark/1.0');
    let visibilityChecks = 0;
    const checkVisibility = nativeMatch.checkVisibility.bind(nativeMatch);
    nativeMatch.checkVisibility = (options) => {
      visibilityChecks++;
      return checkVisibility(options);
    };
    native.replaceChildren(
      twitchOption('OtherLimit', CDN + '1/default/dark/1.0'),
      twitchOption('Limit0', CDN + '2/default/dark/1.0'),
      nativeMatch,
    );
    type(':LiM');
    expect(
      codes() === 'Limit0 LimitTwitch Limit1 Limit2 Limit3 Limit4 Limit5 Limit6',
      'Limit the merged list to eight visible unique codes in priority order',
    );
    expect(visibilityChecks > 0, 'Check the native options when Twitch has priority');
    visibilityChecks = 0;
    settings = { ...settings, preferEmotes: true };
    composer.refresh();
    expect(
      codes() === 'Limit0 Limit1 Limit2 Limit3 Limit4 Limit5 Limit6 Limit7',
      'Fill the list from the preferred external catalog',
    );
    expect(visibilityChecks === 0, 'Skip native visibility checks when the preferred list is full');
    native.replaceChildren();
    type('before LiM');
    expect(press('Tab').defaultPrevented && !reachedTwitch, 'Complete a plain word with Tab');
    expect(String(editor.value) === 'before Limit0 ', 'Use the first visible external match');

    // The lowercase form of İ takes two UTF-16 code units.
    type('İs');
    press('Tab');
    expect(String(editor.value) === 'İstanbul ', 'Replace only the original word on Tab');
    type('before  :İ');
    press('Enter');
    expect(String(editor.value) === 'before  İstanbul ', 'Replace the exact query on Enter');

    const editable = document.createElement('div');
    editable.dataset.aTarget = 'chat-input';
    editable.contentEditable = 'true';
    editable.style.whiteSpace = 'pre-wrap';
    editor.replaceWith(editable);
    composer.mount(root);
    editable.focus();
    editable.addEventListener('keydown', () => {
      reachedTwitch = true;
    });
    function splitToken(prefix: string, suffix: string, boundary?: HTMLElement) {
      const first = document.createElement('span');
      const left = first.appendChild(document.createTextNode('before ' + prefix));
      const last = document.createElement('span');
      const leaf = last.appendChild(document.createElement('span'));
      const right = leaf.appendChild(document.createTextNode(suffix + 'after'));
      editable.replaceChildren(first, ...(boundary ? [boundary] : []), last);
      getSelection()?.collapse(right, suffix.length);
      editable.dispatchEvent(new Event('input', { bubbles: true }));
      return { left, right };
    }

    current = { ...current, catalog: catalogWith(sevenTV, externalEmote('ffz', 'İstanbul')) };
    for (const preferEmotes of [false, true]) {
      settings = { ...settings, preferEmotes };
      for (const visible of [false, true]) {
        native.replaceChildren(...(visible ? [mention] : []));
        for (const prefix of ['@', '/']) {
          splitToken(prefix, 'fi');
          const tab = press('Tab', undefined, editable);
          expect(!tab.defaultPrevented && reachedTwitch, `Let Twitch complete split ${prefix}fi`);
          expect(
            editable.textContent === `before ${prefix}fiafter`,
            'Keep split commands and mentions',
          );
        }
        splitToken('İ', 's');
        const tab = press('Tab', undefined, editable);
        const complete = preferEmotes || !visible;
        expect(tab.defaultPrevented === complete, 'Respect native priority for a split word');
        if (complete) {
          expect(
            editable.textContent === 'before İstanbul after',
            'Replace the original split word',
          );
          document.execCommand('undo');
        }
        expect(String(editable.textContent) === 'before İsafter', 'Keep the right suffix and Undo');
      }
    }

    native.replaceChildren();
    const emote = document.createElement('span');
    emote.dataset.aTarget = 'wysiwyg-chat-input-emote';
    emote.textContent = '@';
    const lockedLeaf = document.createElement('span');
    lockedLeaf.contentEditable = 'false';
    lockedLeaf.textContent = '@';
    for (const boundary of [
      document.createElement('br'),
      document.createElement('div'),
      lockedLeaf,
      emote,
    ]) {
      splitToken('@', 'fi', boundary);
      expect(
        press('Tab', undefined, editable).defaultPrevented,
        'Start a new word after a break or non-editable node',
      );
      expect(
        editable.textContent?.endsWith('FixtureWave after'),
        'Keep the suffix after the boundary',
      );
    }

    editable.dataset.slateEditor = 'true';
    let insertion: { text: string | null; range: StaticRange } | undefined;
    editable.addEventListener('beforeinput', (event) => {
      insertion = { text: event.data, range: event.getTargetRanges()[0] };
      event.preventDefault();
    });
    for (const key of ['Enter', 'Tab']) {
      const { left, right } = splitToken(':', 'fi');
      expect(codes() === 'FixtureWave', 'Open the list for a split colon query');
      const ime = press(key, { isComposing: true }, editable);
      expect(!ime.defaultPrevented && reachedTwitch, 'Leave the split query to the IME');
      expect(press(key, undefined, editable).defaultPrevented, 'Accept the split query');
      const range = insertion?.range;
      expect(insertion?.text === 'FixtureWave ', 'Separate the completion from the suffix');
      expect(
        range?.startContainer === left && range.startOffset === 7,
        'Include the colon in the first leaf',
      );
      expect(
        range.endContainer === right && range.endOffset === 2,
        'Stop at the caret in the last leaf',
      );
    }
    const stale = splitToken(':', 'fi');
    stale.left.data = 'before @';
    const nativeTab = press('Tab', undefined, editable);
    expect(
      !nativeTab.defaultPrevented && reachedTwitch,
      'Recheck the prefix before accepting a stale suggestion',
    );
    expect(historyWrites === 0, 'Script-driven completion must leave recent emotes unchanged');
  } finally {
    composer.mount(undefined);
    expect(
      getComputedStyle(tray).visibility === 'visible',
      'Clear suppression when the composer unmounts',
    );
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, exerciseSuggestions);
