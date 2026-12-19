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

const SLATE_TEXT = '[data-slate-string], [data-slate-zero-width]';

type Caret = Range | { start: number; end: number };

function contentCaret(editor: HTMLElement, selection: Selection): Range | undefined {
  if (!selection.rangeCount) {
    return;
  }
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) {
    return range;
  }
}

function readCaret(editor: HTMLElement): Caret | undefined {
  if (editor instanceof HTMLTextAreaElement) {
    return { start: editor.selectionStart, end: editor.selectionEnd };
  }
  const selection = getSelection();
  if (selection) {
    return contentCaret(editor, selection)?.cloneRange();
  }
}

function restoreCaret(editor: HTMLElement, caret: Caret): void {
  editor.focus({ preventScroll: true });
  if (caret instanceof Range) {
    if (!editor.contains(caret.commonAncestorContainer)) {
      return;
    }
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(caret);
  } else if (editor instanceof HTMLTextAreaElement) {
    editor.setSelectionRange(caret.start, caret.end);
  }
}

function canEdit(editor: HTMLElement): boolean {
  if (editor instanceof HTMLTextAreaElement) {
    return !editor.disabled && !editor.readOnly;
  }
  return editor.isContentEditable;
}

function textBeforeCaret(editor: HTMLElement): string {
  if (editor instanceof HTMLTextAreaElement) {
    if (editor.selectionStart !== editor.selectionEnd) {
      return '';
    }
    return editor.value.slice(0, editor.selectionStart);
  }
  const selection = getSelection();
  if (!selection?.isCollapsed) {
    return '';
  }
  const { focusNode } = selection;
  if (!focusNode || !editor.contains(focusNode)) {
    return '';
  }
  if (focusNode.nodeType !== Node.TEXT_NODE) {
    return '';
  }
  return focusNode.textContent?.slice(0, selection.focusOffset) ?? '';
}

function activeToken(editor: HTMLElement): string {
  const token = textBeforeCaret(editor).match(/\S+$/u)?.[0] ?? '';
  if (/^:[^@/\s\p{Cc}]{0,64}$/u.test(token) || /^[\p{L}\p{N}_-]{1,64}$/u.test(token)) {
    return token;
  }
  return '';
}

function needsCaretAtEnd(editor: HTMLElement, range: Range | undefined, slate: boolean): boolean {
  if (!range) {
    return true;
  }
  if (!slate || !range.collapsed) {
    return false;
  }
  return range.startContainer === editor;
}

function placeCaretAtEnd(editor: HTMLElement, selection: Selection, slate: boolean): boolean {
  if (slate) {
    const leaves = editor.querySelectorAll<HTMLElement>(SLATE_TEXT);
    for (let index = leaves.length - 1; index >= 0; index--) {
      const leaf = leaves[index];
      const text = leaf.firstChild;
      if (leaf.isContentEditable && text instanceof Text) {
        selection.collapse(text, text.length);
        return true;
      }
    }
    return false;
  }

  selection.collapse(editor, editor.childNodes.length);
  return true;
}

function insertSlateText(editor: HTMLElement, text: string, range: Range): boolean {
  // Slate applies this edit to its value and history before rendering the DOM.
  const targetRange = new StaticRange({
    startContainer: range.startContainer,
    startOffset: range.startOffset,
    endContainer: range.endContainer,
    endOffset: range.endOffset,
  });
  const input = new InputEvent('beforeinput', {
    inputType: 'insertText',
    data: text,
    targetRanges: [targetRange],
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  return !editor.dispatchEvent(input);
}

function emoteText(code: string, prefix: string): string {
  if (/\S$/u.test(prefix)) {
    return ' ' + code + ' ';
  }
  return code + ' ';
}

function lineBeforeSelection(editor: HTMLElement, range: Range): string {
  const prefix = range.cloneRange();
  prefix.collapse(true);
  prefix.setStart(editor, 0);
  // Range.toString() joins text across line breaks and paragraph boundaries.
  for (const boundary of editor.querySelectorAll('br, div, p')) {
    if (!prefix.intersectsNode(boundary)) {
      continue;
    }
    if (boundary.contains(prefix.endContainer)) {
      prefix.setStart(boundary, 0);
    } else {
      prefix.setStartAfter(boundary);
    }
  }
  return prefix.toString();
}

function insertEmoteCode(editor: HTMLElement, code: string, replaceLength: number): boolean {
  if (!canEdit(editor)) {
    return false;
  }

  editor.focus({ preventScroll: true });
  if (editor instanceof HTMLTextAreaElement) {
    const start = editor.selectionStart - replaceLength;
    if (start < 0) {
      return false;
    }
    const text = emoteText(code, editor.value.slice(0, start));
    editor.setSelectionRange(start, editor.selectionEnd);
    if (document.execCommand('insertText', false, text)) {
      return true;
    }
    editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, 'end');
    editor.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
    );
    return true;
  }

  const selection = getSelection();
  if (!selection) {
    return false;
  }
  const slate = editor.hasAttribute('data-slate-editor');
  const current = contentCaret(editor, selection);
  if (replaceLength) {
    const node = selection.focusNode;
    const offset = selection.focusOffset;
    if (!current?.collapsed || !(node instanceof Text)) {
      return false;
    }
    if (offset < replaceLength) {
      return false;
    }
    selection.setBaseAndExtent(node, offset - replaceLength, node, offset);
  } else if (needsCaretAtEnd(editor, current, slate)) {
    if (!placeCaretAtEnd(editor, selection, slate)) {
      return false;
    }
  }
  const range = selection.getRangeAt(0);
  const text = emoteText(code, lineBeforeSelection(editor, range));
  if (slate) {
    return insertSlateText(editor, text, range);
  }
  return document.execCommand('insertText', false, text);
}

interface ComposerOptions {
  settings: () => Settings;
  emotes: EmoteCatalogSource;
  locale: LocaleStore;
}

interface InsertionOptions {
  replaceLength?: number;
  caret?: Caret;
  recordHistory: boolean;
}

export class EmoteComposer {
  private editor?: HTMLElement;
  private root?: HTMLElement;
  private rootEvents?: AbortController;
  private events?: AbortController;
  private suggestions?: EmoteSuggestions;
  private menuCaret?: Caret;
  private readonly menu: EmoteMenu;

  constructor(private readonly options: ComposerOptions) {
    this.menu = new EmoteMenu({
      ...options,
      insert: (emote) => {
        const caret = this.menuCaret;
        this.menuCaret = undefined;
        // The picker forwards selections only after a trusted click.
        this.insert(emote, { caret, recordHistory: true });
      },
    });
  }

  mount(root: HTMLElement | undefined): void {
    const editor = root?.querySelector<HTMLElement>(EDITOR);
    const rootChanged = this.root !== root;
    if (rootChanged) {
      this.connectRoot(root);
    } else if (root) {
      this.menu.closeIfOpenerRemoved(root);
    }
    if (!rootChanged && this.editor === editor) {
      if (!editor || this.suggestions?.isConnected) {
        return;
      }
    }

    this.events?.abort();
    this.suggestions = undefined;
    this.editor = undefined;
    this.menuCaret = undefined;
    if (!editor || !root) {
      return;
    }
    if (!editor.parentElement) {
      return;
    }

    this.editor = editor;
    this.events = new AbortController();
    const { signal } = this.events;
    editor.addEventListener(
      'focusout',
      () => {
        this.menuCaret = readCaret(editor) ?? this.menuCaret;
      },
      { signal },
    );
    const { settings, emotes, locale } = this.options;
    connectTwitchDraftEmotes(editor, signal, (code) => {
      const emote = emotes.current.catalog.byCode.get(code);
      if (emote) {
        return emoteSource(emote, settings().animatedEmotes);
      }
    });
    this.suggestions = new EmoteSuggestions({
      settings,
      catalog: () => emotes.current.catalog,
      locale,
      root,
      editor,
      signal,
      readToken: () => activeToken(editor),
      insert: (emote, replaceLength, event) =>
        this.insert(emote, { replaceLength, recordHistory: event.isTrusted }),
    });

    this.refresh();
  }

  private connectRoot(root: HTMLElement | undefined): void {
    this.rootEvents?.abort();
    this.root = root;
    if (!root) {
      return;
    }

    this.rootEvents = new AbortController();
    const { signal } = this.rootEvents;
    this.menu.connect(root, signal);
    root.addEventListener(
      'pointerdown',
      (event) => {
        if (!this.editor || !(event.target instanceof Element)) {
          return;
        }
        if (event.target.closest(EMOTE_PICKER_BUTTON)) {
          this.menuCaret = readCaret(this.editor);
        }
      },
      { signal, capture: true },
    );
    root.addEventListener('contextmenu', (event) => this.handleRightClick(event), { signal });
  }

  get needsRemount(): boolean {
    return this.suggestions !== undefined && !this.suggestions.isConnected;
  }

  refresh(): void {
    this.refreshCatalog();
    this.suggestions?.refresh();
  }

  refreshCatalog(): void {
    if (this.editor) {
      const { catalog, status } = this.options.emotes.current;
      const loadingProviders = catalog.groups
        .filter(({ provider, scope }) => status[provider][scope] === 'loading')
        .map(({ provider }) => provider);
      refreshTwitchDraftEmotes(this.editor, {
        enabled: this.options.settings().emoteDraftPreview,
        loadingProviders,
      });
    }
    this.menu.refresh();
  }

  private insert(
    emote: EmoteSelection,
    { replaceLength = 0, caret, recordHistory }: InsertionOptions,
  ): boolean {
    if (!this.editor?.isConnected) {
      return false;
    }
    if (caret) {
      restoreCaret(this.editor, caret);
    }
    if (!insertEmoteCode(this.editor, emote.code, replaceLength)) {
      return false;
    }
    this.suggestions?.dismiss();
    if (!emote.provider) {
      return true;
    }
    const current = this.options.emotes.current.catalog.byCode.get(emote.code);
    if (current?.provider !== emote.provider || current.id !== emote.id) {
      return true;
    }
    previewTwitchDraftEmote(this.editor, emote.code);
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
