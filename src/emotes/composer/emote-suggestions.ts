import { currentLocale } from '../../shared/i18n';
import type { EmoteCatalog } from '../emote-catalog';
import type { Emote, EmoteSelection, EmoteThumbnail } from '../emotes';
import { emoteImage } from '../image';
import type { Settings } from '../../settings/settings';
import {
  findTwitchSuggestions, hasTwitchCompletion, twitchEmoteSuggestions, twitchSuggestionsChanged, twitchSuggestionSurface,
} from '../../twitch/twitch-suggestions';

const LIMIT = 8;
const REPLACED = 'tcl-replaced-suggestions';
const LIST_ID = 'tcl-emote-suggestions';
type Suggestion = EmoteThumbnail & EmoteSelection;

interface SuggestionOptions {
  root: HTMLElement;
  editor: HTMLElement;
  signal: AbortSignal;
  settings: () => Settings;
  catalog: () => EmoteCatalog;
  readToken: () => string;
  insert: (emote: EmoteSelection, replaceLength: number) => boolean;
}

interface SuggestionList {
  items: readonly Suggestion[];
  selected: number;
  animated: boolean;
}

interface Suggestions extends SuggestionList {
  token: string;
}

type RenderSuggestions = (state: SuggestionList | undefined) => void;
export type CreateSuggestionRenderer = (
  list: HTMLDivElement,
  accept: (item: Suggestion) => void,
) => RenderSuggestions;

const createDomSuggestionRenderer: CreateSuggestionRenderer = (list, accept) => {
  let previous: SuggestionList | undefined;
  return state => {
    if (!state) {
      list.replaceChildren();
      previous = undefined;
      return;
    }
    if (previous?.items !== state.items || previous.animated !== state.animated) {
      list.replaceChildren(...state.items.map((item, index) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'tcl-palette-emote';
        option.id = list.id + '-' + index;
        option.tabIndex = -1;
        option.title = item.code;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-label', item.code);
        option.append(emoteImage(item, state.animated));
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', () => accept(item));
        return option;
      }));
      previous = state;
    }
    [...list.children].forEach((option, index) => option.setAttribute('aria-selected', String(index === state.selected)));
  };
};

function sameThumbnail(first: Suggestion, second: Suggestion): boolean {
  return first.code === second.code && first.image === second.image && first.stillImage === second.stillImage
    && first.width === second.width && first.height === second.height && first.provider === second.provider && first.id === second.id;
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

export class EmoteSuggestions {
  private readonly dock = document.createElement('div');
  private readonly list = document.createElement('div');
  private readonly scope: HTMLElement;
  private readonly renderList: RenderSuggestions;
  private shown?: Suggestions;
  private replaced?: HTMLElement;
  private dismissedToken?: string;
  private previousAria?: { controls: string | null; active: string | null };
  private composing = false;
  private acceptedEnter = false;
  private frame = 0;

  constructor(
    private readonly options: SuggestionOptions,
    createRenderer: CreateSuggestionRenderer = createDomSuggestionRenderer,
  ) {
    const { root, editor, signal } = options;
    this.scope = editor.closest<HTMLElement>('.chat-input') ?? root;
    this.dock.className = 'tcl-composer tcl-owned';
    this.dock.hidden = true;
    const { list } = this;
    list.className = 'tcl-palette tcl-palette-list tcl-owned';
    list.id = LIST_ID;
    list.setAttribute('role', 'listbox');
    this.dock.append(list);
    this.renderList = createRenderer(list, item => this.accept(item));
    (editor.closest('.chat-wysiwyg-input-box') ?? editor).before(this.dock);

    editor.addEventListener('input', () => {
      this.dismissedToken = undefined;
      this.refresh();
    }, { signal });
    editor.addEventListener('focus', () => {
      this.dismissedToken = undefined;
      this.scheduleRefresh();
    }, { signal });
    editor.addEventListener('focusout', () => this.close(), { signal });
    editor.addEventListener('compositionstart', () => {
      this.composing = true;
      this.close();
    }, { signal });
    editor.addEventListener('compositionend', () => {
      this.composing = false;
      this.scheduleRefresh();
    }, { signal });
    // Twitch's autocomplete listens on window before key events reach the editor.
    window.addEventListener('keydown', this.onKeyDown, { capture: true, signal });
    document.addEventListener('selectionchange', () => {
      if (editor === document.activeElement) this.scheduleRefresh();
    }, { signal });
    document.addEventListener('pointerdown', event => {
      const target = event.target;
      if (this.shown && target instanceof Node && !this.dock.contains(target) && !editor.contains(target)) this.dismiss();
    }, { capture: true, signal });

    const observer = new MutationObserver(records => {
      if (records.some(twitchSuggestionsChanged)) this.scheduleRefresh();
    });
    observer.observe(this.scope, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ['src', 'srcset', 'alt', 'data-a-target', 'hidden', 'style', 'aria-disabled'],
    });
    signal.addEventListener('abort', () => {
      observer.disconnect();
      cancelAnimationFrame(this.frame);
      this.close();
      this.dock.remove();
    }, { once: true });
  }

  get isConnected(): boolean {
    return this.dock.isConnected;
  }

  refresh(): void {
    const { language, message } = currentLocale;
    if (this.dock.lang !== language) {
      this.dock.lang = language;
      this.list.setAttribute('aria-label', message('emoteSuggestions'));
    }
    const { editor } = this.options;
    const settings = this.options.settings();
    if (!settings.autocomplete || this.composing || editor !== document.activeElement) return this.close();

    const token = this.options.readToken();
    const dismissed = token === this.dismissedToken;
    if (!dismissed) this.dismissedToken = undefined;
    if (!token.startsWith(':')) return this.close();

    const prefix = token.slice(1).toLowerCase();
    const nativeList = findTwitchSuggestions(this.scope);
    const native = nativeList && twitchEmoteSuggestions(nativeList, prefix);
    // Let unfamiliar native suggestions keep their own controls and behavior.
    if (nativeList && !native) return this.close();
    const surface = nativeList ? twitchSuggestionSurface(nativeList) : undefined;
    if (dismissed) return this.replaceNative(surface);

    const external = this.externalMatches(prefix);
    const twitch = native ?? [];
    const ordered = settings.preferEmotes ? [...external, ...twitch] : [...twitch, ...external];
    const unique = new Map<string, Suggestion>();
    for (const item of ordered) {
      if (!unique.has(item.code)) unique.set(item.code, item);
      if (unique.size === LIMIT) break;
    }
    const items = [...unique.values()];
    if (!items.length) return this.close();

    this.show(token, items, settings.animatedEmotes);
    this.replaceNative(surface);
  }

  dismiss(): void {
    this.dismissedToken = this.shown?.token ?? this.options.readToken();
    this.hidePanel();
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
    const previous = this.shown;
    this.dock.hidden = false;
    if (previous?.token === token && previous.animated === animated && previous.items.length === items.length
      && previous.items.every((item, index) => sameThumbnail(item, items[index]))) return;

    const previousCode = previous?.token === token ? previous.items[previous.selected].code : undefined;
    const selected = Math.max(0, items.findIndex(item => item.code === previousCode));
    this.shown = { token, items, selected, animated };
    this.setSelected(selected);
  }

  private setSelected(index: number): void {
    if (!this.shown) return;
    this.shown.selected = index;
    this.renderList(this.shown);

    const { editor } = this.options;
    this.previousAria ??= { controls: editor.getAttribute('aria-controls'), active: editor.getAttribute('aria-activedescendant') };
    editor.setAttribute('aria-controls', LIST_ID);
    editor.setAttribute('aria-activedescendant', LIST_ID + '-' + index);
  }

  private close(): void {
    this.hidePanel();
    this.replaceNative(undefined);
  }

  private hidePanel(): void {
    const wasShown = this.shown !== undefined;
    this.shown = undefined;
    this.dock.hidden = true;
    if (wasShown) this.renderList(undefined);
    const { editor } = this.options;
    if (this.previousAria && editor.getAttribute('aria-controls') === LIST_ID) {
      const saved = [['aria-controls', this.previousAria.controls], ['aria-activedescendant', this.previousAria.active]] as const;
      for (const [name, value] of saved) {
        if (value === null) editor.removeAttribute(name);
        else editor.setAttribute(name, value);
      }
    }
    this.previousAria = undefined;
  }

  private replaceNative(surface: HTMLElement | undefined): void {
    if (surface === this.replaced) return;
    this.replaced?.classList.remove(REPLACED);
    surface?.classList.add(REPLACED);
    this.replaced = surface;
  }

  private accept(item: Suggestion): void {
    const token = this.shown?.token;
    if (!token || token !== this.options.readToken()) return this.dismiss();
    if (!this.options.insert(item, token.length)) this.dismiss();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const { editor } = this.options;
    if (!(event.target instanceof Node) || !editor.contains(event.target)) return;
    if (this.composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.shiftKey && this.shown && this.replaced) {
      // Keep the browser's newline action while bypassing Twitch's hidden match.
      event.stopImmediatePropagation();
      return;
    }
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;

    const shown = this.shown;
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
        // Twitch also needs Escape to clear its internal selection when its tray is mounted.
        if (!this.replaced) consume(event);
        this.dismiss();
      } else if (event.key === 'Tab') {
        consume(event);
        this.accept(shown.items[shown.selected]);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        consume(event);
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.setSelected((shown.selected + step + shown.items.length) % shown.items.length);
      }
      return;
    }

    if (event.key !== 'Tab') return;
    const settings = this.options.settings();
    const token = this.options.readToken();
    if (!settings.autocomplete || token.length < 2 || token.startsWith(':')) return;
    if (!settings.preferEmotes && hasTwitchCompletion(this.scope)) return;
    const [first] = this.externalMatches(token.toLowerCase());
    if (first && this.options.insert(first, token.length)) consume(event);
  };
}
