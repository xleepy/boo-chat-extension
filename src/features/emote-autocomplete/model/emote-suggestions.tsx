import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';
import type { LocaleStore } from '@/shared/i18n';
import { chatInputScope } from '@/shared/lib/twitch';
import { I18nProvider } from '@/shared/ui/i18n';
import type { EmoteCatalog, EmoteSelection } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import { completionQuery } from '../lib/completion-query';
import type { CompletionQuery } from '../lib/completion-query';
import {
  NativeCompletionSuppression,
  hasNativeCompletion,
  nativeCompletionChanged,
  readTwitchMatches,
} from '../lib/native-completion';
import { SuggestionListView } from '../ui/suggestion-list';
import { externalMatches, findSuggestions } from './matches';
import type { Suggestion, SuggestionList, SuggestionState } from './suggestion';

const LIST_ID = 'tcl-emote-suggestions';
const OPTION_ID_PREFIX = LIST_ID + '-';
const COMPLETION_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab']);

interface SuggestionOptions {
  locale: LocaleStore;
  root: HTMLElement;
  editor: HTMLElement;
  settings: () => Settings;
  catalog: () => EmoteCatalog;
  tokenBeforeCaret: () => string;
  insert: (
    emote: EmoteSelection,
    replaceToken: string,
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
  private readonly events = new AbortController();
  private readonly dock = document.createElement('div');
  private listRoot?: Root;
  private readonly store = createStore<SuggestionState>()(() => ({}));
  private scope: HTMLElement;
  private suppression: NativeCompletionSuppression;
  private readonly observer: MutationObserver;
  private lastToken?: string;
  private dismissedToken?: string;
  private keyboardSelectedCode?: string;
  private previousAria?: { readonly controls: string | null; readonly active: string | null };
  private composing = false;
  private acceptedEnter = false;
  private frame = 0;

  constructor(private readonly options: SuggestionOptions) {
    const { editor } = options;
    const { signal } = this.events;
    this.scope = this.editorScope;
    this.suppression = new NativeCompletionSuppression(this.scope);
    this.dock.className = 'tcl-composer tcl-owned';
    this.dock.hidden = true;
    this.editorAnchor.before(this.dock);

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
        this.suppression.clear();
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
        if (
          this.frame ||
          editor !== document.activeElement ||
          !this.options.settings().autocomplete
        ) {
          return;
        }
        // Chrome also reports the caret movement after input has refreshed the same token.
        if (this.query?.token !== this.lastToken) {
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

    this.observer = new MutationObserver((records) => {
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
      // Twitch can assign or remove .chat-input without moving the editor or its tray.
      const wrapperChanged = records.some(
        ({ attributeName, target }) => attributeName === 'class' && target.contains(editor),
      );
      if (wrapperChanged && this.syncScope()) {
        this.refresh();
        return;
      }
      if (editor !== document.activeElement || !this.options.settings().autocomplete) {
        return;
      }
      if (records.some(nativeCompletionChanged)) {
        this.scheduleRefresh();
      }
    });
    this.observeScope();
  }

  private observeScope(): void {
    this.observer.observe(this.scope, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: [
        'alt',
        'src',
        'srcset',
        'data-a-target',
        'hidden',
        'class',
        'role',
        'style',
        'disabled',
        'aria-disabled',
        'aria-controls',
        'aria-activedescendant',
      ],
    });
  }

  disconnect(): void {
    this.events.abort();
    this.observer.disconnect();
    cancelAnimationFrame(this.frame);
    this.suppression.clear();
    this.hideList();
    this.listRoot?.unmount();
    this.dock.remove();
  }

  private get editorScope(): HTMLElement {
    const { editor, root } = this.options;
    return chatInputScope(editor, root) ?? root;
  }

  private syncScope(): boolean {
    const scope = this.editorScope;
    if (this.scope === scope) {
      return false;
    }
    this.observer.disconnect();
    this.suppression.clear();
    this.scope = scope;
    this.suppression = new NativeCompletionSuppression(scope);
    this.observeScope();
    return true;
  }

  private get editorAnchor(): Element {
    const { editor } = this.options;
    return editor.closest('.chat-wysiwyg-input-box') ?? editor;
  }

  // IME, held keys and the selected suggestion belong to this editor even when Twitch
  // removes the panel or moves the input. Reattach the same React root.
  syncPlacement(controls: readonly HTMLElement[]): boolean {
    const { editor } = this.options;
    if (this.dock.isConnected && !controls.some((control) => control.contains(editor))) {
      return false;
    }
    const scopeChanged = this.syncScope();
    const anchor = this.editorAnchor;
    const moved = this.dock.nextElementSibling !== anchor;
    if (moved) {
      anchor.before(this.dock);
    }
    return moved || scopeChanged;
  }

  private get query(): CompletionQuery | undefined {
    return completionQuery(this.options.tokenBeforeCaret());
  }

  refresh(): void {
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    const { editor } = this.options;
    const settings = this.options.settings();
    const enabled = this.dock.isConnected && settings.autocomplete;
    if (!enabled || editor !== document.activeElement) {
      this.suppression.clear();
      this.hideList();
      return;
    }

    const query = this.query;
    this.lastToken = query?.token;
    const emoteQuery = query?.kind === 'emote';
    this.suppression.refresh(emoteQuery);
    const dismissed = query?.token === this.dismissedToken;
    if (!dismissed) {
      this.dismissedToken = undefined;
    }
    const suppressed = this.composing || dismissed;
    if (suppressed || !emoteQuery) {
      this.hideList();
      return;
    }

    const items = findSuggestions({
      external: externalMatches(this.options.catalog(), query.prefix),
      twitch: readTwitchMatches(this.scope, query.prefix),
      preferEmotes: settings.preferEmotes,
    });
    if (!items.length) {
      this.hideList();
      return;
    }

    this.show(query.token, items, settings.animatedEmotes);
  }

  dismiss(): void {
    this.dismissedToken = this.store.getState().shown?.token ?? this.query?.token;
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
    // Twitch can update either attribute while our list is open.
    const previous = this.previousAria;
    const savedControls = previous && controls === LIST_ID ? previous.controls : controls;
    const savedActive = previous && active?.startsWith(OPTION_ID_PREFIX) ? previous.active : active;
    if (previous?.controls !== savedControls || previous?.active !== savedActive) {
      this.previousAria = { controls: savedControls, active: savedActive };
    }

    if (controls !== LIST_ID) {
      editor.setAttribute('aria-controls', LIST_ID);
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
    if (!token || token !== this.query?.token) {
      return this.dismiss();
    }
    if (!this.options.insert(item, token, event)) {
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
    const query = this.query;
    if (!query) {
      return;
    }
    if (query.kind === 'emote') {
      this.handleEmoteKey(event, query.token);
      return;
    }
    const pressedTab = event.key === 'Tab' && !event.shiftKey;
    if (pressedTab && query.token.length >= 2) {
      this.completeWord(event, query, settings);
    }
  };

  private handleEmoteKey(event: KeyboardEvent, token: string): void {
    const { key, shiftKey } = event;
    if (key === 'Enter' || key === 'Tab') {
      // Confirm the highlighted choice for the current token before refreshing the list.
      return this.handleConfirmationKey(event, token);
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
    const step = key === 'ArrowDown' ? 1 : -1;
    const selected = (shown.selected + step + shown.items.length) % shown.items.length;
    this.keyboardSelectedCode = shown.items[selected].code;
    this.commitSelection({ ...shown, selected });
  }

  private handleConfirmationKey(event: KeyboardEvent, token: string): void {
    const { key, shiftKey } = event;
    const { shown } = this.store.getState();
    if (!shiftKey && shown?.token === token) {
      consume(event);
      this.acceptedEnter = key === 'Enter';
      this.accept(shown.items[shown.selected], event);
      return;
    }
    // Leave plain Enter to Twitch's submit handler when there is no highlighted choice.
    if (key === 'Enter' && !shiftKey) {
      return;
    }
    if (hasNativeCompletion(this.scope)) {
      event.stopImmediatePropagation();
    }
  }

  private completeWord(event: KeyboardEvent, query: CompletionQuery, settings: Settings): void {
    if (!settings.preferEmotes && hasNativeCompletion(this.scope)) {
      return;
    }
    const [first] = externalMatches(this.options.catalog(), query.prefix);
    if (!first) {
      return;
    }
    if (this.options.insert(first, query.token, event)) {
      consume(event);
    }
  }
}
