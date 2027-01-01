import {
  chatInputScope,
  connectTwitchDraftEmotes,
  EDITOR,
  EMOTE_PICKER_BUTTON,
  NATIVE_EMOTE,
  previewTwitchDraftEmote,
  ROW,
  refreshTwitchDraftEmotes,
} from '@/shared/lib/twitch';
import { EmoteMenu } from '@/features/emote-picker';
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
  editor: ChatEditor;
  replaceToken?: string;
  recordHistory: boolean;
}

interface EditorSession {
  editor: ChatEditor;
  events: AbortController;
  suggestions: EmoteSuggestions;
  draft?: { events: AbortController; reattach: () => void };
}

type RefreshTarget = 'catalog' | 'suggestions' | 'all';

function findEditor(root: HTMLElement): HTMLElement | undefined {
  const active = document.activeElement;
  if (active instanceof HTMLElement && root.contains(active) && active.matches(EDITOR)) {
    return active;
  }
  return root.querySelector<HTMLElement>(EDITOR) ?? undefined;
}

function containsEditor(element: HTMLElement): boolean {
  return element.matches(EDITOR) || element.querySelector(EDITOR) !== null;
}

export class EmoteComposer {
  private root?: HTMLElement;
  private rootEvents?: AbortController;
  private session?: EditorSession;
  private pendingRefresh?: RefreshTarget;
  private readonly menu: EmoteMenu;

  constructor(private readonly options: ComposerOptions) {
    this.menu = new EmoteMenu({
      ...options,
      prepareInsertion: (opener) => {
        // The open menu can outlive the editor session when another input mounts.
        const selection = this.editorForInsertion(opener)?.takeSelection();
        return (emote) => {
          const editor = this.editorForInsertion(opener);
          if (!editor) {
            return;
          }
          editor.restoreSelection(selection);
          // The picker forwards selections only after a trusted click.
          this.insert(emote, { editor, recordHistory: true });
        };
      },
    });
  }

  mount(root: HTMLElement | undefined): void {
    // Twitch can reuse the same editor for another channel. Retire the previous picker too.
    this.rootEvents?.abort();
    this.pendingRefresh = undefined;
    this.root = root;
    if (root) {
      this.rootEvents = new AbortController();
      this.connectRoot(root, this.rootEvents.signal);
    }
    this.connectEditor(root ? findEditor(root) : undefined);
  }

  syncEditor(controls: readonly HTMLElement[]): void {
    const { root, session } = this;
    if (!root) {
      return;
    }
    this.menu.closeIfOpenerRemoved(root);
    const current = session?.editor.element;
    if (current && (!root.contains(current) || !current.matches(EDITOR))) {
      return this.connectEditor(findEditor(root));
    }
    if (current !== document.activeElement && controls.some(containsEditor)) {
      const next = findEditor(root);
      // Moving the current editor can leave a hidden field first in DOM order.
      if (next && next !== current && (!current || ChatEditor.canInsert(next))) {
        return this.connectEditor(next);
      }
    }
    if (!session || !session.suggestions.syncPlacement(controls)) {
      return;
    }

    this.refresh();
  }

  private connectEditor(element: HTMLElement | undefined): void {
    const previous = this.session;
    previous?.events.abort();
    previous?.suggestions.disconnect();
    this.session = undefined;
    const root = this.root;
    if (!root || !element?.parentElement) {
      previous?.draft?.events.abort();
      return;
    }

    const events = new AbortController();
    const editor = new ChatEditor(element, events.signal);
    // Reusing the same input must keep Slate's undo history and composition intact.
    const draft = previous?.editor.element === element ? previous.draft : undefined;
    if (!draft) {
      previous?.draft?.events.abort();
    }
    const suggestions = this.connectSuggestions(root, editor);
    this.session = { editor, events, suggestions, draft };
    this.refresh();
  }

  private connectSuggestions(root: HTMLElement, editor: ChatEditor): EmoteSuggestions {
    const { settings, emotes, locale } = this.options;
    return new EmoteSuggestions({
      settings,
      catalog: () => emotes.current.catalog,
      locale,
      root,
      editor: editor.element,
      tokenBeforeCaret: editor.tokenBeforeCaret,
      insert: (emote, replaceToken, event) =>
        this.insert(emote, { editor, replaceToken, recordHistory: event.isTrusted }),
    });
  }

  private connectDraft(element: HTMLElement): EditorSession['draft'] {
    const events = new AbortController();
    const { emotes, settings } = this.options;
    const reattach = connectTwitchDraftEmotes(element, events.signal, (code) => {
      const emote = emotes.current.catalog.byCode.get(code);
      if (emote) {
        return { provider: emote.provider, url: emoteSource(emote, settings().animatedEmotes) };
      }
    });
    if (reattach) {
      return { events, reattach };
    }
  }

  private connectRoot(root: HTMLElement, signal: AbortSignal): void {
    this.menu.connect(root, signal);
    root.addEventListener(
      'focusin',
      ({ target }) => {
        if (!(target instanceof HTMLElement)) {
          return;
        }
        if (target === this.session?.editor.element) {
          this.refreshDraft();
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
          // A cancelled press must not switch the active editor.
          this.session?.editor.saveSelection();
        }
      },
      { signal, capture: true },
    );
    root.addEventListener('contextmenu', (event) => this.handleRightClick(event), { signal });
  }

  updateSettings(patch: Partial<Settings>): void {
    if (patch.animatedEmotes !== undefined) {
      this.scheduleRefresh('all');
      return;
    }
    if (patch.emoteMenu !== undefined || patch.emoteDraftPreview !== undefined) {
      this.scheduleRefresh('catalog');
    }
    if (patch.autocomplete !== undefined || patch.preferEmotes !== undefined) {
      this.scheduleRefresh('suggestions');
    }
  }

  // A single settings patch can also publish a new catalog synchronously.
  scheduleRefresh(target: RefreshTarget): void {
    if (!this.root || this.pendingRefresh === target) {
      return;
    }
    if (this.pendingRefresh) {
      this.pendingRefresh = 'all';
      return;
    }
    this.pendingRefresh = target;
    queueMicrotask(() => {
      if (this.pendingRefresh) {
        this.refresh(this.pendingRefresh);
      }
    });
  }

  refresh(target: RefreshTarget = 'all'): void {
    this.pendingRefresh = undefined;
    if (target !== 'suggestions') {
      this.refreshDraft();
      this.menu.refresh();
    }
    if (target !== 'catalog') {
      this.session?.suggestions.refresh();
    }
  }

  private refreshDraft(): void {
    const session = this.session;
    if (!session) {
      return;
    }
    // Twitch can replace the Slate instance without moving the editor or its controls.
    const { element } = session.editor;
    if (session.draft) {
      session.draft.reattach();
    } else {
      const draft = this.connectDraft(element);
      if (draft) {
        this.session = { ...session, draft };
      }
    }
    const { catalog, status } = this.options.emotes.current;
    const loadingProviders = catalog.groups
      .filter(({ provider, scope }) => status[provider][scope] === 'loading')
      .map(({ provider }) => provider);
    refreshTwitchDraftEmotes(element, {
      enabled: this.options.settings().emoteDraftPreview,
      loadingProviders,
    });
  }

  private editorForInsertion(opener?: Element): ChatEditor | undefined {
    const root = this.root;
    if (!root || (opener && !root.contains(opener))) {
      return;
    }
    const scope = opener && chatInputScope(opener, root);
    const canInsert = (element: HTMLElement) =>
      (!scope || chatInputScope(element, root) === scope) && ChatEditor.canInsert(element);
    // Twitch can hide the old editor after mounting its replacement, without moving focus.
    const editor = this.session?.editor;
    const current = editor?.element;
    if (current && root.contains(current) && current.matches(EDITOR) && canInsert(current)) {
      return editor;
    }
    const next = (scope ?? root).querySelectorAll<HTMLElement>(EDITOR).values().find(canInsert);
    if (next) {
      this.connectEditor(next);
      return this.session?.editor;
    }
  }

  private insert(
    emote: EmoteSelection,
    { editor, replaceToken, recordHistory }: InsertionOptions,
  ): boolean {
    const session = this.session;
    if (session?.editor !== editor || !editor.insert(emote.code, replaceToken)) {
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
      void recordRecentEmote(current);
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
    const editor = this.editorForInsertion();
    if (!editor) {
      return;
    }
    let selection: EmoteSelection = { code };
    if (external) {
      const emote = this.options.emotes.current.catalog.byCode.get(code);
      if (emote && matchesEmoteImage(emote, external.src)) {
        selection = emote;
      }
    }
    if (this.insert(selection, { editor, recordHistory: event.isTrusted })) {
      event.preventDefault();
    }
  }
}
