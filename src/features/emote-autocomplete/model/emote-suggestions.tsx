import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import type { EmoteCatalog } from '@/entities/emote';
import type { Emote, EmoteSelection } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import {
  hasNativeCompletion,
  nativeCompletionChanged,
  readTwitchEmoteMatches,
  setNativeCompletionSuppressed,
} from '../lib/native-completion';
import { SuggestionListView } from '../ui/suggestion-list';
import type { Suggestion, SuggestionList, SuggestionState } from './suggestion';

const LIMIT = 8;
const LIST_ID = 'tcl-emote-suggestions';
const OPTION_ID_PREFIX = LIST_ID + '-';
const COMPLETION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab']);

interface SuggestionOptions {
  locale: LocaleStore;
  root: HTMLElement;
  editor: HTMLElement;
  signal: AbortSignal;
  settings: () => Settings;
  catalog: () => EmoteCatalog;
  readToken: () => string;
  insert: (
    emote: EmoteSelection,
    replaceLength: number,
    event: MouseEvent | KeyboardEvent,
  ) => boolean;
}

function sameThumbnail(first: Suggestion, second: Suggestion): boolean {
  if (first.code !== second.code) {
    return false;
  }
  if (first.image !== second.image || first.stillImage !== second.stillImage) {
    return false;
  }
  if (first.width !== second.width || first.height !== second.height) {
    return false;
  }
  return first.provider === second.provider && first.id === second.id;
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

export class EmoteSuggestions {
  private readonly dock = document.createElement('div');
  private listRoot?: Root;
  private readonly store = createStore<SuggestionState>()(() => ({}));
  private readonly scope: HTMLElement;
  private dismissedToken?: string;
  private keyboardSelectedCode?: string;
  private previousAria?: { controls: string | null; active: string | null };
  private composing = false;
  private acceptedEnter = false;
  private frame = 0;

  constructor(private readonly options: SuggestionOptions) {
    const { root, editor, signal } = options;
    this.scope = editor.closest<HTMLElement>('.chat-input') ?? root;
    this.dock.className = 'tcl-composer tcl-owned';
    this.dock.hidden = true;
    (editor.closest('.chat-wysiwyg-input-box') ?? editor).before(this.dock);

    editor.addEventListener(
      'input',
      () => {
        this.dismissedToken = undefined;
        this.refresh();
      },
      { signal },
    );
    editor.addEventListener(
      'focus',
      () => {
        this.dismissedToken = undefined;
        this.scheduleRefresh();
      },
      { signal },
    );
    editor.addEventListener(
      'focusout',
      () => {
        setNativeCompletionSuppressed(this.scope, false);
        this.hideList();
      },
      { signal },
    );
    editor.addEventListener(
      'compositionstart',
      () => {
        this.composing = true;
        this.hideList();
      },
      { signal },
    );
    editor.addEventListener(
      'compositionend',
      () => {
        this.composing = false;
        this.scheduleRefresh();
      },
      { signal },
    );
    // Twitch's autocomplete listens on window before key events reach the editor.
    window.addEventListener('keydown', this.onKeyDown, { capture: true, signal });
    document.addEventListener(
      'selectionchange',
      () => {
        if (editor === document.activeElement) {
          this.scheduleRefresh();
        }
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target;
        if (!this.store.getState().shown || !(target instanceof Node)) {
          return;
        }
        if (!this.dock.contains(target) && !editor.contains(target)) {
          this.dismiss();
        }
      },
      { capture: true, signal },
    );

    const observer = new MutationObserver((records) => {
      const { shown } = this.store.getState();
      if (
        shown &&
        records.some(
          (record) =>
            record.target === editor &&
            (record.attributeName === 'aria-controls' ||
              record.attributeName === 'aria-activedescendant'),
        )
      ) {
        this.updateEditorAria(shown.selected);
      }
      if (editor !== document.activeElement || !this.options.settings().autocomplete) {
        return;
      }
      if (records.some(nativeCompletionChanged)) {
        this.scheduleRefresh();
      }
    });
    observer.observe(this.scope, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'alt',
        'src',
        'srcset',
        'data-a-target',
        'hidden',
        'class',
        'style',
        'disabled',
        'aria-disabled',
        'aria-controls',
        'aria-activedescendant',
      ],
    });
    signal.addEventListener(
      'abort',
      () => {
        observer.disconnect();
        cancelAnimationFrame(this.frame);
        setNativeCompletionSuppressed(this.scope, false);
        this.hideList();
        this.listRoot?.unmount();
        this.dock.remove();
      },
      { once: true },
    );
  }

  get isConnected(): boolean {
    return this.dock.isConnected;
  }

  refresh(): void {
    const { editor } = this.options;
    const settings = this.options.settings();
    const enabled = this.dock.isConnected && settings.autocomplete;
    if (!enabled || editor !== document.activeElement) {
      setNativeCompletionSuppressed(this.scope, false);
      this.hideList();
      return;
    }

    const token = this.options.readToken();
    const emoteQuery = token.startsWith(':');
    setNativeCompletionSuppressed(this.scope, emoteQuery);
    const dismissed = token === this.dismissedToken;
    if (!dismissed) {
      this.dismissedToken = undefined;
    }
    const suppressed = this.composing || dismissed;
    if (suppressed || !emoteQuery) {
      this.hideList();
      return;
    }

    const items = this.matches(token.slice(1).toLowerCase(), settings.preferEmotes);
    if (!items.length) {
      this.hideList();
      return;
    }

    this.show(token, items, settings.animatedEmotes);
  }

  dismiss(): void {
    this.dismissedToken = this.store.getState().shown?.token ?? this.options.readToken();
    this.hideList();
  }

  private scheduleRefresh(): void {
    if (this.frame) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.refresh();
    });
  }

  private externalMatches(prefix: string): Emote[] {
    const items: Emote[] = [];
    for (const emote of this.options.catalog().byCode.values()) {
      if (emote.hidden) {
        continue;
      }
      if (emote.code.toLowerCase().startsWith(prefix)) {
        items.push(emote);
        if (items.length === LIMIT) {
          break;
        }
      }
    }
    return items;
  }

  private matches(prefix: string, preferEmotes: boolean): Suggestion[] {
    const twitch = readTwitchEmoteMatches(this.scope, prefix);
    const twitchPrefixMatches = twitch.filter((emote) =>
      emote.code.toLowerCase().startsWith(prefix),
    );
    const twitchSubstringMatches = twitch.filter(
      (emote) => !emote.code.toLowerCase().startsWith(prefix),
    );
    const external = this.externalMatches(prefix);
    let sources = [twitchPrefixMatches, external, twitchSubstringMatches];
    if (preferEmotes) {
      sources = [external, twitchPrefixMatches, twitchSubstringMatches];
    }

    const matches = new Map<string, Suggestion>();
    for (const source of sources) {
      for (const emote of source) {
        if (!matches.has(emote.code)) {
          matches.set(emote.code, emote);
        }
        if (matches.size === LIMIT) {
          return [...matches.values()];
        }
      }
    }
    return [...matches.values()];
  }

  private show(token: string, items: readonly Suggestion[], animated: boolean): void {
    const previous = this.store.getState().shown;
    if (previous?.token === token) {
      const canReuse = previous.animated === animated && previous.items.length === items.length;
      if (canReuse && previous.items.every((item, index) => sameThumbnail(item, items[index]))) {
        return;
      }
    } else {
      this.keyboardSelectedCode = undefined;
    }
    const selected = Math.max(
      0,
      items.findIndex((item) => item.code === this.keyboardSelectedCode),
    );
    this.dock.hidden = false;
    this.commitSelection({ token, items, selected, animated });
  }

  private commitSelection(shown: SuggestionList): void {
    // Twitch's editor must reference an option that already exists.
    flushSync(() => {
      this.store.setState({ shown });
      if (this.listRoot) {
        return;
      }
      this.listRoot = createRoot(this.dock);
      this.listRoot.render(
        <I18nProvider store={this.options.locale} languageRoot={this.dock}>
          <SuggestionListView store={this.store} listId={LIST_ID} onAccept={this.accept} />
        </I18nProvider>,
      );
    });
    this.updateEditorAria(shown.selected);
  }

  private updateEditorAria(selected: number): void {
    const { editor } = this.options;
    const controls = editor.getAttribute('aria-controls');
    const active = editor.getAttribute('aria-activedescendant');
    this.previousAria ??= { controls, active };
    if (controls !== LIST_ID) {
      this.previousAria.controls = controls;
      editor.setAttribute('aria-controls', LIST_ID);
    }
    if (!active?.startsWith(OPTION_ID_PREFIX)) {
      this.previousAria.active = active;
    }
    const expected = OPTION_ID_PREFIX + selected;
    if (active !== expected) {
      editor.setAttribute('aria-activedescendant', expected);
    }
  }

  private hideList(): void {
    this.dock.hidden = true;
    this.keyboardSelectedCode = undefined;
    if (this.store.getState().shown) {
      this.store.setState({ shown: undefined });
    }
    if (!this.previousAria) {
      return;
    }

    const { editor } = this.options;
    const saved = [
      [
        'aria-controls',
        this.previousAria.controls,
        editor.getAttribute('aria-controls') === LIST_ID,
      ],
      [
        'aria-activedescendant',
        this.previousAria.active,
        editor.getAttribute('aria-activedescendant')?.startsWith(OPTION_ID_PREFIX),
      ],
    ] as const;
    for (const [name, value, owned] of saved) {
      if (!owned) {
        continue;
      }
      if (value === null) {
        editor.removeAttribute(name);
      } else {
        editor.setAttribute(name, value);
      }
    }
    this.previousAria = undefined;
  }

  private readonly accept = (item: Suggestion, event: MouseEvent | KeyboardEvent): void => {
    const token = this.store.getState().shown?.token;
    if (!token || token !== this.options.readToken()) {
      return this.dismiss();
    }
    if (!this.options.insert(item, token.length, event)) {
      this.dismiss();
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const { editor } = this.options;
    if (!(event.target instanceof Node) || !editor.contains(event.target)) {
      return;
    }
    if (this.composing || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (!COMPLETION_KEYS.has(event.key)) {
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.repeat && this.acceptedEnter) {
        consume(event);
        return;
      }
      this.acceptedEnter = false;
    }
    const settings = this.options.settings();
    if (!settings.autocomplete) {
      return;
    }
    const token = this.options.readToken();
    if (!token.startsWith(':')) {
      const pressedTab = event.key === 'Tab' && !event.shiftKey;
      if (pressedTab && token.length >= 2) {
        this.completeWord(event, token, settings);
      }
      return;
    }

    this.handleEmoteKey(event, token);
  };

  private handleEmoteKey(event: KeyboardEvent, token: string): void {
    const { key, shiftKey } = event;
    if (key === 'Enter' || key === 'Tab') {
      const { shown } = this.store.getState();
      // Accept the highlighted choice for the current token before refreshing the list.
      if (!shiftKey && shown?.token === token) {
        consume(event);
        this.acceptedEnter = key === 'Enter';
        this.accept(shown.items[shown.selected], event);
        return;
      }
      // Leave plain Enter to Twitch's submit handler when there is no highlighted choice.
      if ((shiftKey || key === 'Tab') && hasNativeCompletion(this.scope)) {
        event.stopImmediatePropagation();
      }
      return;
    }
    if (shiftKey) {
      return;
    }

    this.refresh();
    const { shown } = this.store.getState();
    if (key === 'Escape') {
      // Let Twitch clear its internal selection when it has choices open.
      if (shown && !hasNativeCompletion(this.scope)) {
        consume(event);
      }
      this.dismiss();
      return;
    }
    if (!shown) {
      if (hasNativeCompletion(this.scope)) {
        event.stopImmediatePropagation();
      }
      return;
    }
    consume(event);
    let step = -1;
    if (key === 'ArrowDown') {
      step = 1;
    }
    const selected = (shown.selected + step + shown.items.length) % shown.items.length;
    this.keyboardSelectedCode = shown.items[selected].code;
    this.commitSelection({ ...shown, selected });
  }

  private completeWord(event: KeyboardEvent, token: string, settings: Settings): void {
    if (!settings.preferEmotes && hasNativeCompletion(this.scope)) {
      return;
    }
    const [first] = this.externalMatches(token.toLowerCase());
    if (!first) {
      return;
    }
    if (this.options.insert(first, token.length, event)) {
      consume(event);
    }
  }
}
