import {
  connectTwitchDraftEmotes,
  EDITOR,
  NATIVE_EMOTE,
  previewTwitchDraftEmote,
  ROW,
  refreshTwitchDraftEmotes,
} from '@/shared/lib/twitch';
import { EMOTE_PICKER_BUTTON, EmoteMenu } from '@/features/emote-picker';
import type { EmoteCatalogSource, EmoteSelection } from '@/entities/emote';
import { EmoteSuggestions } from '@/features/emote-autocomplete';
import { emoteSource, matchesEmoteImage, recordRecentEmote } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { LocaleStore } from '@/shared/i18n';
import { ChatEditor } from './chat-editor';

interface ComposerOptions {
  settings: () => Settings;
  emotes: EmoteCatalogSource;
  locale: LocaleStore;
}

interface InsertionOptions {
  replaceLength?: number;
  recordHistory: boolean;
}

interface EditorSession {
  editor: ChatEditor;
  events: AbortController;
  suggestions: EmoteSuggestions;
}

function findEditor(root: HTMLElement): HTMLElement | undefined {
  const active = document.activeElement;
  if (active instanceof HTMLElement && root.contains(active) && active.matches(EDITOR)) {
    return active;
  }
  return root.querySelector<HTMLElement>(EDITOR) ?? undefined;
}

function addsEditor(record: MutationRecord): boolean {
  if (record.attributeName === 'data-a-target') {
    return record.target instanceof HTMLElement && record.target.matches(EDITOR);
  }
  return record.addedNodes.values().some((node) => {
    if (!(node instanceof HTMLElement)) {
      return false;
    }
    return node.matches(EDITOR) || node.querySelector(EDITOR) !== null;
  });
}

export class EmoteComposer {
  private root?: HTMLElement;
  private rootEvents?: AbortController;
  private session?: EditorSession;
  private readonly menu: EmoteMenu;

  constructor(private readonly options: ComposerOptions) {
    this.menu = new EmoteMenu({
      ...options,
      insert: (emote) => {
        this.session?.editor.restoreSelection();
        // The picker forwards selections only after a trusted click.
        this.insert(emote, { recordHistory: true });
      },
    });
  }

  mount(root: HTMLElement | undefined): void {
    // Twitch can reuse the same editor for another channel. Retire the previous picker too.
    this.rootEvents?.abort();
    this.root = root;
    if (root) {
      this.rootEvents = new AbortController();
      this.connectRoot(root, this.rootEvents.signal);
    }
    this.connectEditor(root ? findEditor(root) : undefined);
  }

  syncEditor(records: readonly MutationRecord[]): void {
    const { root, session } = this;
    if (!root) {
      return;
    }
    this.menu.closeIfOpenerRemoved(root);
    const current = session?.editor.element;
    const removed = current && (!root.contains(current) || !current.matches(EDITOR));
    const lostSuggestions = session && !session.suggestions.isConnected;
    if (removed || lostSuggestions) {
      this.connectEditor(findEditor(root));
      return;
    }
    // Twitch may insert a replacement before retiring the previous editor.
    if (current === document.activeElement || !records.some(addsEditor)) {
      return;
    }
    const next = findEditor(root);
    if (next !== current) {
      this.connectEditor(next);
    }
  }

  private connectEditor(element: HTMLElement | undefined): void {
    this.session?.events.abort();
    this.session = undefined;
    const root = this.root;
    if (!root || !element?.parentElement) {
      return;
    }

    const events = new AbortController();
    const { signal } = events;
    const editor = new ChatEditor(element, signal);
    const { settings, emotes, locale } = this.options;
    connectTwitchDraftEmotes(element, signal, (code) => {
      const emote = emotes.current.catalog.byCode.get(code);
      if (emote) {
        return emoteSource(emote, settings().animatedEmotes);
      }
    });
    const suggestions = new EmoteSuggestions({
      settings,
      catalog: () => emotes.current.catalog,
      locale,
      root,
      editor: element,
      signal,
      textBeforeCaret: editor.textBeforeCaret,
      insert: (emote, replaceLength, event) =>
        this.insert(emote, { replaceLength, recordHistory: event.isTrusted }),
    });

    this.session = { editor, events, suggestions };
    this.refresh();
  }

  private connectRoot(root: HTMLElement, signal: AbortSignal): void {
    this.menu.connect(root, signal);
    root.addEventListener(
      'focusin',
      ({ target }) => {
        if (!(target instanceof HTMLElement) || target === this.session?.editor.element) {
          return;
        }
        if (target === document.activeElement && target.matches(EDITOR)) {
          this.connectEditor(target);
        }
      },
      { signal, capture: true },
    );
    root.addEventListener(
      'pointerdown',
      (event) => {
        if (!(event.target instanceof Element)) {
          return;
        }
        if (event.target.closest(EMOTE_PICKER_BUTTON)) {
          this.session?.editor.saveSelection();
        }
      },
      { signal, capture: true },
    );
    root.addEventListener('contextmenu', (event) => this.handleRightClick(event), { signal });
  }

  updateSettings(patch: Partial<Settings>): void {
    if (patch.animatedEmotes !== undefined) {
      this.refresh();
      return;
    }
    if (patch.emoteMenu !== undefined || patch.emoteDraftPreview !== undefined) {
      this.refreshCatalog();
    }
    if (patch.autocomplete !== undefined || patch.preferEmotes !== undefined) {
      this.session?.suggestions.refresh();
    }
  }

  refresh(): void {
    this.refreshCatalog();
    this.session?.suggestions.refresh();
  }

  refreshCatalog(): void {
    if (this.session) {
      const { catalog, status } = this.options.emotes.current;
      const loadingProviders = catalog.groups
        .filter(({ provider, scope }) => status[provider][scope] === 'loading')
        .map(({ provider }) => provider);
      refreshTwitchDraftEmotes(this.session.editor.element, {
        enabled: this.options.settings().emoteDraftPreview,
        loadingProviders,
      });
    }
    this.menu.refresh();
  }

  private insert(
    emote: EmoteSelection,
    { replaceLength, recordHistory }: InsertionOptions,
  ): boolean {
    const session = this.session;
    if (!session?.editor.insert(emote.code, replaceLength)) {
      return false;
    }
    session.suggestions.dismiss();
    if (!emote.provider) {
      return true;
    }
    const current = this.options.emotes.current.catalog.byCode.get(emote.code);
    if (current?.provider !== emote.provider || current.id !== emote.id) {
      return true;
    }
    previewTwitchDraftEmote(session.editor.element, emote.code);
    if (recordHistory && !current.hidden) {
      void recordRecentEmote(current).catch(() => {});
    }
    return true;
  }

  private handleRightClick(event: MouseEvent): void {
    if (!this.options.settings().insertOnRightClick) {
      return;
    }
    if (!(event.target instanceof Element) || !event.target.closest(ROW)) {
      return;
    }
    const external = event.target.closest<HTMLImageElement>('img.tcl-emote-image[data-tcl-code]');
    const code =
      external?.dataset.tclCode ?? event.target.closest<HTMLImageElement>(NATIVE_EMOTE)?.alt;
    if (!code) {
      return;
    }
    let selection: EmoteSelection = { code };
    if (external) {
      const emote = this.options.emotes.current.catalog.byCode.get(code);
      if (emote && matchesEmoteImage(emote, external.src)) {
        selection = emote;
      }
    }
    if (this.insert(selection, { recordHistory: event.isTrusted })) {
      event.preventDefault();
    }
  }
}
