import { EDITOR, NATIVE_EMOTE, ROW } from './twitch-dom';
import { EMOTE_PICKER_BUTTON, EmoteMenu } from './emote-menu';
import type { EmoteCatalog } from './emote-catalog';
import { hasEmoteProvider } from './emotes';
import type { Emote } from './emotes';
import { emoteImage } from './message-content';
import type { Settings } from './settings';

const NATIVE_SUGGESTIONS = '[data-a-target="chat-input-autocomplete"], .chat-autocomplete, .chat-autocomplete-list';
const SLATE_TEXT = '[data-slate-string], [data-slate-zero-width]';

function createSuggestion(emote: Emote, settings: Settings, insert: () => void, selected: boolean): HTMLButtonElement {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'tcl-palette-emote';
  cell.title = emote.code;
  cell.setAttribute('aria-label', emote.code);
  if (selected) cell.classList.add('tcl-is-selected');
  cell.append(emoteImage(emote, settings));
  cell.addEventListener('pointerdown', event => event.preventDefault());
  cell.addEventListener('click', insert);
  return cell;
}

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

export class EmoteComposer {
  private editor?: HTMLElement;
  private root?: HTMLElement;
  private rootEvents?: AbortController;
  private events?: AbortController;
  private dock?: HTMLDivElement;
  private list?: HTMLDivElement;
  private menuCaret?: Caret;
  private selected = 0;
  private readonly menu: EmoteMenu;

  constructor(
    private readonly settings: () => Settings,
    private readonly catalog: () => EmoteCatalog,
  ) {
    this.menu = new EmoteMenu(settings, catalog, code => {
      const caret = this.menuCaret;
      this.menuCaret = undefined;
      this.insert(code, 0, caret);
    });
  }

  mount(root: HTMLElement | undefined): void {
    const editor = root?.querySelector<HTMLElement>(EDITOR);
    const rootChanged = this.root !== root;
    if (rootChanged) this.connectRoot(root);
    if (!rootChanged && this.editor === editor && (!editor || this.dock?.isConnected)) return;

    this.events?.abort();
    this.dock?.remove();
    this.dock = undefined;
    this.list = undefined;
    this.editor = undefined;
    this.menuCaret = undefined;
    if (!editor || !root || !editor.parentElement) return;

    this.editor = editor;
    this.events = new AbortController();
    const { signal } = this.events;
    const dock = this.dock = document.createElement('div');
    dock.className = 'tcl-composer tcl-owned';
    const list = this.list = document.createElement('div');
    list.className = 'tcl-palette tcl-palette-list tcl-owned';
    dock.append(list);
    const inputWrapper = editor.closest('.chat-wysiwyg-input-box') ?? editor;
    inputWrapper.after(dock);

    editor.addEventListener('input', () => {
      this.selected = 0;
      this.renderSuggestions();
    }, { signal });
    editor.addEventListener('focusout', () => {
      this.menuCaret = readCaret(editor) ?? this.menuCaret;
    }, { signal });
    editor.addEventListener('keydown', event => this.handleKey(event), { signal, capture: true });
    document.addEventListener('pointerdown', event => {
      const target = event.target;
      if (target instanceof Node && !dock.contains(target) && !editor.contains(target)) this.hideSuggestions();
    }, { signal, capture: true });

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
    this.renderSuggestions();
  }

  private hideSuggestions(): void {
    if (this.dock) this.dock.hidden = true;
    this.list?.replaceChildren();
  }

  private suggestions(prefix: string, limit: number): Emote[] {
    const results: Emote[] = [];
    const query = prefix.toLowerCase();
    for (const emote of this.catalog().byCode.values()) {
      if (!emote.code.toLowerCase().startsWith(query)) continue;
      results.push(emote);
      if (results.length === limit) break;
    }
    return results;
  }

  private renderSuggestions(): void {
    const { editor, dock, list } = this;
    if (!editor || !dock || !list) return;

    const settings = this.settings();
    const token = activeToken(editor);
    if (!settings.autocomplete || !token.startsWith(':')) return this.hideSuggestions();
    const items = this.suggestions(token.slice(1), 6);
    if (!items.length) return this.hideSuggestions();

    this.selected = Math.min(this.selected, items.length - 1);
    dock.hidden = false;
    list.replaceChildren(...items.map((emote, index) =>
      createSuggestion(emote, settings, () => this.insert(emote.code, token.length), index === this.selected)));
  }

  private insert(code: string, replaceLength = 0, caret?: Caret): boolean {
    if (!this.editor?.isConnected) return false;
    if (caret) restoreCaret(this.editor, caret);
    if (!insertEmoteCode(this.editor, code, replaceLength)) return false;
    this.hideSuggestions();
    return true;
  }

  private handleKey(event: KeyboardEvent): void {
    if (!hasEmoteProvider(this.settings()) || !this.settings().autocomplete || !this.editor || event.isComposing) return;
    if (event.key === 'Escape') return this.hideSuggestions();

    const token = activeToken(this.editor);
    const colon = token.startsWith(':');
    if (!token || (!colon && token.length < 2) || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'Tab' && (!colon || !['ArrowUp', 'ArrowDown'].includes(event.key))) return;

    if (!colon && !this.settings().preferEmotes
      && [...(this.root?.querySelectorAll(NATIVE_SUGGESTIONS) ?? [])].some(node => node.getClientRects().length)) return;
    const candidates = this.suggestions(token.replace(/^:/, ''), 6);
    if (!candidates.length) return;

    if (event.key === 'Tab' && !this.insert(candidates[colon ? this.selected : 0]?.code ?? candidates[0].code, token.length)) return;
    if (event.key !== 'Tab') {
      const move = event.key === 'ArrowDown' ? 1 : -1;
      this.selected = (this.selected + move + candidates.length) % candidates.length;
      this.renderSuggestions();
    }
    event.preventDefault();
    event.stopPropagation();
  }

  private handleRightClick(event: MouseEvent): void {
    if (!this.settings().insertOnRightClick || !(event.target instanceof Element) || !event.target.closest(ROW)) return;
    const code = event.target.closest<HTMLElement>('[data-tcl-code]')?.dataset.tclCode
      ?? event.target.closest<HTMLImageElement>(NATIVE_EMOTE)?.alt;
    if (code && this.insert(code)) event.preventDefault();
  }
}
