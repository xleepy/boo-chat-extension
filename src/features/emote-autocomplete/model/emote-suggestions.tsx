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
  setNativeCompletionSuppressed,
} from '../lib/native-completion';
import { SuggestionListView } from '../ui/suggestion-list';
import type { Suggestion, SuggestionList, SuggestionState } from './suggestion';

const LIMIT = 8;
const LIST_ID = 'tcl-emote-suggestions';
const OPTION_ID_PREFIX = LIST_ID + '-';

interface SuggestionOptions {
  locale: LocaleStore;
  root: HTMLElement;
  editor: HTMLElement;
  signal: AbortSignal;
  settings: () => Settings;
  catalog: () => EmoteCatalog;
  readToken: () => string;
  insert: (emote: EmoteSelection, replaceLength: number) => boolean;
}

function sameThumbnail(first: Suggestion, second: Suggestion): boolean {
  return (
    first.code === second.code &&
    first.image === second.image &&
    first.stillImage === second.stillImage &&
    first.width === second.width &&
    first.height === second.height &&
    first.provider === second.provider &&
    first.id === second.id
  );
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
    editor.addEventListener('focusout', () => this.close(), { signal });
    editor.addEventListener(
      'compositionstart',
      () => {
        this.composing = true;
        this.close();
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
        if (editor === document.activeElement) this.scheduleRefresh();
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target;
        if (
          this.store.getState().shown &&
          target instanceof Node &&
          !this.dock.contains(target) &&
          !editor.contains(target)
        )
          this.dismiss();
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
      if (!this.options.settings().preferEmotes && records.some(nativeCompletionChanged)) {
        this.scheduleRefresh();
      }
    });
    observer.observe(this.scope, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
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
        this.close();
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
    if (
      !this.dock.isConnected ||
      !settings.autocomplete ||
      this.composing ||
      editor !== document.activeElement
    )
      return this.close();

    const token = this.options.readToken();
    const dismissed = token === this.dismissedToken;
    if (!dismissed) this.dismissedToken = undefined;
    if (dismissed || !token.startsWith(':')) return this.close();

    if (!settings.preferEmotes && hasNativeCompletion(this.scope)) return this.close();
    const items = this.externalMatches(token.slice(1).toLowerCase());
    if (!items.length) return this.close();

    this.show(token, items, settings.animatedEmotes);
  }

  dismiss(): void {
    this.dismissedToken = this.store.getState().shown?.token ?? this.options.readToken();
    this.close();
  }

  private scheduleRefresh(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.refresh();
    });
  }

  private externalMatches(prefix: string): Emote[] {
    const items: Emote[] = [];
    for (const emote of this.options.catalog().byCode.values()) {
      if (emote.code.toLowerCase().startsWith(prefix)) items.push(emote);
      if (items.length === LIMIT) break;
    }
    return items;
  }

  private show(token: string, items: readonly Suggestion[], animated: boolean): void {
    const previous = this.store.getState().shown;
    if (
      previous?.token === token &&
      previous.animated === animated &&
      previous.items.length === items.length &&
      previous.items.every((item, index) => sameThumbnail(item, items[index]))
    )
      return;

    let previousCode: string | undefined;
    if (previous?.token === token) previousCode = previous.items[previous.selected].code;
    const selected = Math.max(
      0,
      items.findIndex((item) => item.code === previousCode),
    );
    this.dock.hidden = false;
    setNativeCompletionSuppressed(this.scope, true);
    this.commitSelection({ token, items, selected, animated });
  }

  private commitSelection(shown: SuggestionList): void {
    // Twitch's editor must reference an option that already exists.
    flushSync(() => {
      this.store.setState({ shown });
      if (this.listRoot) return;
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
    if (!active?.startsWith(OPTION_ID_PREFIX)) this.previousAria.active = active;
    const expected = OPTION_ID_PREFIX + selected;
    if (active !== expected) editor.setAttribute('aria-activedescendant', expected);
  }

  private close(): void {
    this.dock.hidden = true;
    setNativeCompletionSuppressed(this.scope, false);
    if (this.store.getState().shown) this.store.setState({ shown: undefined });
    const { editor } = this.options;
    if (this.previousAria) {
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
        if (!owned) continue;
        if (value === null) editor.removeAttribute(name);
        else editor.setAttribute(name, value);
      }
    }
    this.previousAria = undefined;
  }

  private readonly accept = (item: Suggestion): void => {
    const token = this.store.getState().shown?.token;
    if (!token || token !== this.options.readToken()) return this.dismiss();
    if (!this.options.insert(item, token.length)) this.dismiss();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const { editor } = this.options;
    if (!(event.target instanceof Node) || !editor.contains(event.target)) return;
    if (this.composing || event.isComposing || event.keyCode === 229) return;
    const settings = this.options.settings();
    let { shown } = this.store.getState();
    // Twitch can add its list between an input event and the next observer refresh.
    if (shown && !settings.preferEmotes && hasNativeCompletion(this.scope)) {
      this.close();
      shown = undefined;
    }
    if (event.key === 'Enter' && event.shiftKey && shown && hasNativeCompletion(this.scope)) {
      // Let the browser insert a newline while the extension's suggestions own the tray.
      event.stopImmediatePropagation();
      return;
    }
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'Enter') {
      if (event.repeat && this.acceptedEnter) return consume(event);
      this.acceptedEnter = shown !== undefined;
      if (!shown) return;
      consume(event);
      this.accept(shown.items[shown.selected]);
      return;
    }

    if (shown) {
      if (event.key === 'Escape') {
        if (!hasNativeCompletion(this.scope)) consume(event);
        this.dismiss();
      } else if (event.key === 'Tab') {
        consume(event);
        this.accept(shown.items[shown.selected]);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        consume(event);
        let step = -1;
        if (event.key === 'ArrowDown') step = 1;
        const selected = (shown.selected + step + shown.items.length) % shown.items.length;
        this.commitSelection({ ...shown, selected });
      }
      return;
    }

    if (event.key !== 'Tab') return;
    const token = this.options.readToken();
    if (!settings.autocomplete || token.length < 2 || token.startsWith(':')) return;
    if (!settings.preferEmotes && hasNativeCompletion(this.scope)) return;
    const [first] = this.externalMatches(token.toLowerCase());
    if (first && this.options.insert(first, token.length)) consume(event);
  };
}
