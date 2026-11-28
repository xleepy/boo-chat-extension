import { EDITOR, NATIVE_EMOTE, ROW } from '../../twitch/twitch-dom';
import { EMOTE_PICKER_BUTTON, EmoteMenu } from '../picker/emote-menu';
import type { EmoteCatalog } from '../emote-catalog';
import { EmoteSuggestions } from './emote-suggestions';
import type { CreateSuggestionRenderer } from './emote-suggestions';
import type { EmotePalette } from '../picker/emote-palette';
import type { EmoteSelection } from '../emotes';
import { recordRecentEmote } from '../recent-emotes';
import type { Settings } from '../../settings/settings';

const SLATE_TEXT = '[data-slate-string], [data-slate-zero-width]';

type Caret = Range | { start: number; end: number };

function contentCaret(editor: HTMLElement, selection: Selection): Range | undefined {
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) return range;
}

function readCaret(editor: HTMLElement): Caret | undefined {
  if (editor instanceof HTMLTextAreaElement) return { start: editor.selectionStart, end: editor.selectionEnd };
  const selection = getSelection();
  if (selection) return contentCaret(editor, selection)?.cloneRange();
}

function restoreCaret(editor: HTMLElement, caret: Caret): void {
  editor.focus({ preventScroll: true });
  if (caret instanceof Range) {
    if (!editor.contains(caret.commonAncestorContainer)) return;
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(caret);
  } else if (editor instanceof HTMLTextAreaElement) {
    editor.setSelectionRange(caret.start, caret.end);
  }
}

function canEdit(editor: HTMLElement): boolean {
  if (editor instanceof HTMLTextAreaElement) return !editor.disabled && !editor.readOnly;
  return editor.isContentEditable;
}

function textBeforeCaret(editor: HTMLElement): string {
  if (editor instanceof HTMLTextAreaElement) {
    if (editor.selectionStart !== editor.selectionEnd) return '';
    return editor.value.slice(0, editor.selectionStart);
  }
  const selection = getSelection();
  if (!selection?.isCollapsed || !selection.focusNode || !editor.contains(selection.focusNode)) return '';
  return selection.focusNode.nodeType === Node.TEXT_NODE
    ? selection.focusNode.textContent?.slice(0, selection.focusOffset) ?? ''
    : '';
}

function activeToken(editor: HTMLElement): string {
  const token = textBeforeCaret(editor).match(/\S+$/u)?.[0] ?? '';
  return /^:?[\p{L}\p{N}_-]{1,64}$/u.test(token) ? token : '';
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
    inputType: 'insertText', data: text, targetRanges: [targetRange],
    bubbles: true, cancelable: true, composed: true,
  });
  return !editor.dispatchEvent(input);
}

function emoteText(editor: HTMLElement, code: string, replaceLength: number): string {
  const separator = !replaceLength && /\S$/u.test(textBeforeCaret(editor)) ? ' ' : '';
  return separator + code + ' ';
}

function insertEmoteCode(editor: HTMLElement, code: string, replaceLength: number): boolean {
  if (!canEdit(editor)) return false;

  editor.focus({ preventScroll: true });
  if (editor instanceof HTMLTextAreaElement) {
    const start = editor.selectionStart - replaceLength;
    if (start < 0) return false;
    const text = emoteText(editor, code, replaceLength);
    editor.setSelectionRange(start, editor.selectionEnd);
    if (document.execCommand('insertText', false, text)) return true;
    editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, 'end');
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return true;
  }

  const selection = getSelection();
  if (!selection) return false;
  const slate = editor.hasAttribute('data-slate-editor');
  const current = contentCaret(editor, selection);
  if (replaceLength) {
    const node = selection.focusNode;
    const offset = selection.focusOffset;
    if (!current?.collapsed || !(node instanceof Text) || offset < replaceLength) return false;
    selection.setBaseAndExtent(node, offset - replaceLength, node, offset);
  } else if (!current || (slate && current.collapsed && current.startContainer === editor)) {
    if (!placeCaretAtEnd(editor, selection, slate)) return false;
  }
  const text = emoteText(editor, code, replaceLength);
  if (slate) return insertSlateText(editor, text, selection.getRangeAt(0));
  return document.execCommand('insertText', false, text);
}

interface ComposerViews {
  EmotePalette: typeof EmotePalette;
  createSuggestionRenderer: CreateSuggestionRenderer;
}

export class EmoteComposer {
  private editor?: HTMLElement;
  private root?: HTMLElement;
  private rootEvents?: AbortController;
  private events?: AbortController;
  private suggestions?: EmoteSuggestions;
  private menuCaret?: Caret;
  private readonly menu: EmoteMenu;

  constructor(
    private readonly settings: () => Settings,
    private readonly catalog: () => EmoteCatalog,
    private readonly views?: ComposerViews,
  ) {
    this.menu = new EmoteMenu(settings, catalog, emote => {
      const caret = this.menuCaret;
      this.menuCaret = undefined;
      this.insert(emote, 0, caret);
    }, views?.EmotePalette);
  }

  mount(root: HTMLElement | undefined): void {
    const editor = root?.querySelector<HTMLElement>(EDITOR);
    const rootChanged = this.root !== root;
    if (rootChanged) {
      this.connectRoot(root);
    } else if (root) {
      this.menu.closeIfOpenerRemoved(root);
    }
    if (!rootChanged && this.editor === editor && (!editor || this.suggestions?.isConnected)) {
      return;
    }

    this.events?.abort();
    this.suggestions = undefined;
    this.editor = undefined;
    this.menuCaret = undefined;
    if (!editor || !root || !editor.parentElement) {
      return;
    }

    this.editor = editor;
    this.events = new AbortController();
    const { signal } = this.events;
    editor.addEventListener('focusout', () => {
      this.menuCaret = readCaret(editor) ?? this.menuCaret;
    }, { signal });
    this.suggestions = new EmoteSuggestions({
      root, editor, signal,
      settings: this.settings,
      catalog: this.catalog,
      readToken: () => activeToken(editor),
      insert: (emote, replaceLength) => this.insert(emote, replaceLength),
    }, this.views?.createSuggestionRenderer);

    this.refresh();
  }

  private connectRoot(root: HTMLElement | undefined): void {
    this.rootEvents?.abort();
    this.root = root;
    if (!root) return;

    this.rootEvents = new AbortController();
    const { signal } = this.rootEvents;
    this.menu.connect(root, signal);
    root.addEventListener('pointerdown', event => {
      if (this.editor && event.target instanceof Element && event.target.closest(EMOTE_PICKER_BUTTON)) {
        this.menuCaret = readCaret(this.editor);
      }
    }, { signal, capture: true });
    root.addEventListener('contextmenu', event => this.handleRightClick(event), { signal });
  }

  refresh(): void {
    this.menu.refresh();
    this.suggestions?.refresh();
  }

  private insert(emote: EmoteSelection, replaceLength = 0, caret?: Caret): boolean {
    if (!this.editor?.isConnected) return false;
    if (caret) restoreCaret(this.editor, caret);
    if (!insertEmoteCode(this.editor, emote.code, replaceLength)) return false;
    this.suggestions?.dismiss();
    if (emote.provider) void recordRecentEmote(emote).catch(() => {});
    return true;
  }

  private handleRightClick(event: MouseEvent): void {
    if (!this.settings().insertOnRightClick || !(event.target instanceof Element) || !event.target.closest(ROW)) return;
    const external = event.target.closest<HTMLImageElement>('img.tcl-emote-image[data-tcl-code]');
    const code = external?.dataset.tclCode ?? event.target.closest<HTMLImageElement>(NATIVE_EMOTE)?.alt;
    if (!code) return;
    const emote = external && this.catalog().byCode.get(code);
    const selection = emote && (external.src === emote.image || external.src === emote.stillImage) ? emote : { code };
    if (this.insert(selection)) event.preventDefault();
  }
}
