import chatStyles from '../extension/chat.css';
import type { Emote } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { EmoteSuggestions } from '@/features/emote-autocomplete';
import { createLocaleStore } from '@/shared/i18n';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function exerciseSuggestions(): void {
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(chatStyles);
  document.adoptedStyleSheets = [stylesheet];

  const root = document.createElement('div');
  root.className = 'chat-input';
  const editor = document.createElement('textarea');
  editor.setAttribute('aria-controls', 'native-suggestions');
  root.append(editor);
  document.body.append(root);

  const emote: Emote = {
    provider: 'sevenTV',
    id: '1',
    code: 'FixtureWave',
    page: '',
    image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
  const catalog = { groups: [], byCode: new Map([[emote.code, emote]]) };
  let settings = { ...defaults, preferEmotes: true };
  const lifetime = new AbortController();
  const inserted: string[] = [];
  const suggestions = new EmoteSuggestions({
    locale: createLocaleStore('en'),
    root,
    editor,
    signal: lifetime.signal,
    settings: () => settings,
    catalog: () => catalog,
    readToken: () => editor.value,
    insert: (selection) => {
      inserted.push(selection.code);
      return true;
    },
  });

  try {
    const dock = root.querySelector<HTMLElement>('.tcl-composer');
    expect(dock && !dock.hasAttribute('lang'), 'Keep the React suggestion list idle on startup');
    editor.focus();
    editor.value = ':fi';
    suggestions.refresh();
    const external = root.querySelector('#tcl-emote-suggestions');
    expect(external, 'Expected the external list');
    expect(external.querySelector('[aria-label="FixtureWave"]'), 'Expected an external result');
    expect(dock.lang === 'en', 'Mount the localized list when matching suggestions first appear');

    const tray = document.createElement('div');
    tray.className = 'chat-input-tray__open--web-nonpersistent';
    tray.style.cssText = 'position:absolute;width:350px;height:230px;border:1px solid';
    const native = document.createElement('div');
    native.className = 'autocomplete-match-list';
    native.id = 'native-suggestions';
    const option = document.createElement('button');
    option.setAttribute('role', 'option');
    option.textContent = 'Native suggestion';
    native.append(option);
    tray.append(native);
    root.prepend(tray);

    expect(getComputedStyle(tray).visibility === 'hidden', 'The Twitch tray still paints a frame');
    expect(
      getComputedStyle(external).visibility === 'visible',
      'The external list must stay visible',
    );
    expect(option.getClientRects().length > 0, 'Native priority requires the option geometry');

    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel reply';
    tray.append(cancel);
    expect(
      getComputedStyle(cancel).visibility === 'visible',
      'Keep controls outside the list usable',
    );
    expect(getComputedStyle(native).visibility === 'hidden', 'Keep the duplicate list hidden');
    cancel.remove();

    settings = { ...settings, preferEmotes: false };
    suggestions.refresh();
    expect(getComputedStyle(tray).visibility === 'visible', 'Restore the tray at native priority');
    expect(editor.getAttribute('aria-controls') === native.id, 'Restore the native ARIA reference');

    option.removeAttribute('role');
    suggestions.refresh();
    expect(getComputedStyle(option).visibility === 'visible', 'Respect a plain Twitch button');
    expect(editor.getAttribute('aria-controls') === native.id, 'Keep the plain Twitch list active');

    editor.value = 'fi';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    editor.dispatchEvent(tab);
    expect(!tab.defaultPrevented && !inserted.length, 'Leave Tab to the plain Twitch button');

    option.setAttribute('role', 'option');
    tray.style.visibility = 'hidden';
    editor.value = ':fi';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    expect(option.getClientRects().length > 0, 'The hidden Twitch option must retain its geometry');
    const fallback = root.querySelector('#tcl-emote-suggestions');
    expect(
      fallback &&
        fallback.getClientRects().length > 0 &&
        getComputedStyle(fallback).visibility === 'visible' &&
        editor.getAttribute('aria-controls') === fallback.id,
      'Show external matches when Twitch hides its list',
    );
    tray.style.removeProperty('visibility');
    const nextTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    editor.dispatchEvent(nextTab);
    expect(!nextTab.defaultPrevented && !inserted.length, 'Respect Twitch before the next refresh');
    expect(
      getComputedStyle(option).visibility === 'visible' &&
        editor.getAttribute('aria-controls') === native.id,
      'Give priority back to Twitch when its option becomes visible',
    );

    settings = { ...settings, preferEmotes: true };
    for (const token of ['@fixture', '/help']) {
      editor.value = ':fi';
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      expect(getComputedStyle(tray).visibility === 'hidden', 'External suggestions own the tray');
      editor.value = token;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      expect(
        getComputedStyle(tray).visibility === 'visible',
        'Keep the tray for mentions and commands',
      );
    }
  } finally {
    lifetime.abort();
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
try {
  exerciseSuggestions();
  result.dataset.status = 'passed';
} catch (error) {
  result.dataset.status = 'failed';
  result.textContent = String(error);
}
