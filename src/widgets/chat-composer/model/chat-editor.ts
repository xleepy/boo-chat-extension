import { needsTwitchDraftSeparator } from '@/shared/lib/twitch';

const SLATE_TEXT = '[data-slate-string], [data-slate-zero-width]';
const SLATE_EMOTE = '[data-a-target="wysiwyg-chat-input-emote"]';
const DRAFT_BLOCK = 'div, p';

interface DraftSelection {
  readonly draft: string;
  readonly start: number;
  readonly end: number;
}

type Caret =
  DraftSelection | { range: Range; slate: DraftSelection } | { range: Range; draft: string };

interface SavedSelection {
  readonly element: HTMLElement;
  readonly caret: Caret;
}

export class ChatEditor {
  private savedSelection?: Caret;

  constructor(
    readonly element: HTMLElement,
    signal: AbortSignal,
  ) {
    // Keyboard navigation can move focus to the picker without a pointer event.
    element.addEventListener(
      'focusout',
      () => {
        this.savedSelection = readCaret(element) ?? this.savedSelection;
      },
      { signal },
    );
  }

  saveSelection(): void {
    this.savedSelection = readCaret(this.element);
  }

  takeSelection(): SavedSelection | undefined {
    const { element } = this;
    const caret = this.savedSelection ?? readCaret(element);
    this.savedSelection = undefined;
    if (caret) {
      return { element, caret };
    }
  }

  restoreSelection(selection?: SavedSelection): void {
    if (selection?.element === this.element && this.element.isConnected) {
      restoreCaret(this.element, selection.caret);
    }
  }

  readonly tokenBeforeCaret = (): string => tokenBeforeCaret(this.element);

  static canInsert(editor: HTMLElement): boolean {
    return (
      editor.isConnected &&
      canEdit(editor) &&
      !editor.closest('[hidden], [inert], [aria-hidden="true"]') &&
      editor.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    );
  }

  insert(code: string, replaceToken = ''): boolean {
    const editor = this.element;
    if (!ChatEditor.canInsert(editor)) {
      return false;
    }
    editor.focus({ preventScroll: true });
    if (document.activeElement !== editor) {
      return false;
    }
    if (editor instanceof HTMLTextAreaElement) {
      return insertIntoTextarea(editor, code, replaceToken);
    }
    return insertIntoContentEditable(editor, code, replaceToken);
  }
}

function contentCaret(editor: HTMLElement, selection: Selection): Range | undefined {
  if (!selection.rangeCount) {
    return;
  }
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) {
    return range;
  }
}

function isDraftBlock(node: Node): boolean {
  return node instanceof HTMLElement && node.matches(DRAFT_BLOCK) && !node.matches(SLATE_EMOTE);
}

// Treat paragraph boundaries and real breaks like LF without reading layout.
// An emote contributes its code once. Slate's caret marker and its br are empty.
function draftLayout(editor: HTMLElement) {
  let draft = '';
  const leaves: { node: Text; start: number; end: number }[] = [];
  function readLeaf(leaf: HTMLElement): void {
    const node = leaf.firstChild;
    if (!leaf.isContentEditable || !(node instanceof Text)) {
      return;
    }
    const start = draft.length;
    if (leaf.hasAttribute('data-slate-string')) {
      draft += node.data;
    }
    leaves.push({ node, start, end: draft.length });
  }

  function readNode(node: Text | HTMLElement): void {
    if (node instanceof Text) {
      draft += node.data;
      return;
    }
    if (node.matches(SLATE_EMOTE)) {
      draft += node.querySelector('img')?.alt ?? node.textContent;
      return;
    }
    if (node.matches(SLATE_TEXT)) {
      return readLeaf(node);
    }
    if (node instanceof HTMLBRElement) {
      draft += '\n';
      return;
    }
    readChildren(node);
  }

  function readChildren(parent: HTMLElement): void {
    let previous: Node | undefined;
    for (const child of parent.childNodes) {
      if (!(child instanceof Text || child instanceof HTMLElement)) {
        continue;
      }
      if (previous && (isDraftBlock(previous) || isDraftBlock(child))) {
        draft += '\n';
      }
      previous = child;
      readNode(child);
    }
  }

  readChildren(editor);
  return { draft, leaves };
}

function readSlateSelection(
  { draft, leaves }: ReturnType<typeof draftLayout>,
  range: Range,
): DraftSelection | undefined {
  const first = leaves.find(({ node }) => node === range.startContainer);
  const last = leaves.find(({ node }) => node === range.endContainer);
  if (first && last) {
    return {
      draft,
      start: Math.min(first.start + range.startOffset, first.end),
      end: Math.min(last.start + range.endOffset, last.end),
    };
  }
}

function resolveSlateRange(
  editor: HTMLElement,
  saved: DraftSelection,
  previous: Range,
): Range | undefined {
  const { draft, leaves } = draftLayout(editor);
  if (draft !== saved.draft) {
    return;
  }
  function point(offset: number, previousNode: Node) {
    // At a shared boundary keep the original leaf, even if a Text.data write
    // reset the live Range's offset to zero.
    const candidates = leaves.filter(({ start, end }) => start <= offset && offset <= end);
    const leaf = candidates.find(({ node }) => node === previousNode) ?? candidates[0];
    if (leaf) {
      const position = leaf.start === leaf.end ? leaf.node.length : offset - leaf.start;
      return { node: leaf.node, offset: position };
    }
  }
  const start = point(saved.start, previous.startContainer);
  const end = point(saved.end, previous.endContainer);
  if (start && end) {
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  }
}

function readCaret(editor: HTMLElement): Caret | undefined {
  if (editor instanceof HTMLTextAreaElement) {
    return { draft: editor.value, start: editor.selectionStart, end: editor.selectionEnd };
  }
  const selection = getSelection();
  const range = selection && contentCaret(editor, selection);
  if (range) {
    const layout = draftLayout(editor);
    const slate = editor.hasAttribute('data-slate-editor')
      ? readSlateSelection(layout, range)
      : undefined;
    const saved = range.cloneRange();
    return slate ? { range: saved, slate } : { range: saved, draft: layout.draft };
  }
}

function restoreTextareaSelection(editor: HTMLElement, caret: DraftSelection): void {
  if (!(editor instanceof HTMLTextAreaElement)) {
    return;
  }
  if (editor.value === caret.draft) {
    editor.setSelectionRange(caret.start, caret.end);
  } else {
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }
}

function restoreCaret(editor: HTMLElement, caret: Caret): void {
  editor.focus({ preventScroll: true });
  if (!('range' in caret)) {
    return restoreTextareaSelection(editor, caret);
  }
  const selection = getSelection();
  if (!selection) {
    return;
  }
  const slate = editor.hasAttribute('data-slate-editor');
  let restored: Range | undefined;
  if ('slate' in caret) {
    restored = resolveSlateRange(editor, caret.slate, caret.range);
  } else if (
    draftLayout(editor).draft === caret.draft &&
    editor.contains(caret.range.commonAncestorContainer)
  ) {
    restored = caret.range;
  }
  selection.removeAllRanges();
  if (restored) {
    selection.addRange(restored);
  } else if (!placeCaretAtEnd(editor, selection, slate)) {
    return;
  }
  if (slate) {
    // The picker inserts synchronously, before Chrome delivers selectionchange.
    // Let Slate pick up the restored range before it handles beforeinput.
    document.dispatchEvent(new Event('selectionchange'));
  }
}

function canEdit(editor: HTMLElement): boolean {
  if (editor instanceof HTMLTextAreaElement) {
    return !editor.disabled && !editor.readOnly;
  }
  return editor.isContentEditable;
}

function tokenStart(text: string, end: number): number {
  let start = end;
  while (start && !/\s/u.test(text[start - 1])) {
    start--;
  }
  return start;
}

function isInlineText(node: Node): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.isContentEditable &&
    node.matches('span, a, b, strong, i, em, u, s, code, mark, small') &&
    !node.matches(SLATE_EMOTE)
  );
}

// Walk only adjacent inline leaves. Never join across blocks, breaks or emotes.
function previousText(editor: HTMLElement, current: Text): Text | undefined {
  let node: Node = current;
  while (node !== editor) {
    if (!node.previousSibling) {
      const parent = node.parentNode;
      if (!parent || !isInlineText(parent)) {
        return;
      }
      node = parent;
      continue;
    }
    node = node.previousSibling;
    while (isInlineText(node) && node.lastChild) {
      node = node.lastChild;
    }
    if (node instanceof Text) {
      if (node.length) {
        return node;
      }
      continue;
    }
    if (!isInlineText(node) && !(node instanceof Comment)) {
      return;
    }
  }
}

function editableToken(editor: HTMLElement, range: Range) {
  const end = range.startContainer;
  if (!range.collapsed) {
    return;
  }
  if (!(end instanceof Text) || !end.parentElement?.isContentEditable) {
    return;
  }
  let node = end;
  let start = tokenStart(node.data, range.startOffset);
  let token = node.data.slice(start, range.startOffset);
  while (start === 0) {
    const previous = previousText(editor, node);
    if (!previous || /\s$/u.test(previous.data)) {
      break;
    }
    node = previous;
    start = tokenStart(node.data, node.length);
    token = node.data.slice(start) + token;
  }
  return { token, node, start };
}

function tokenBeforeCaret(editor: HTMLElement): string {
  if (editor instanceof HTMLTextAreaElement) {
    if (editor.selectionStart !== editor.selectionEnd) {
      return '';
    }
    const end = editor.selectionStart;
    return editor.value.slice(tokenStart(editor.value, end), end);
  }
  const selection = getSelection();
  const range = selection && contentCaret(editor, selection);
  if (!range) {
    return '';
  }
  return editableToken(editor, range)?.token ?? '';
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

function emoteText(code: string, needsSeparator: boolean): string {
  return (needsSeparator ? ' ' : '') + code + ' ';
}

function needsEmoteSeparator(editor: HTMLElement, range: Range, slate: boolean): boolean {
  const needsSpace = slate ? needsTwitchDraftSeparator : (text: string) => /\S$/u.test(text);
  const prefix = range.cloneRange();
  prefix.collapse(true);
  const leaf = prefix.startContainer.parentElement;
  const text = leaf?.closest('[data-slate-node="text"]');
  if (text?.previousElementSibling?.matches(SLATE_EMOTE)) {
    // Twitch renders block elements inside the emote. Only the text between it
    // and the caret counts, and Slate's zero-width caret marker is not a space.
    prefix.setStart(text, 0);
    const between = prefix.toString();
    return !between || between === '\uFEFF' || needsSpace(between);
  }

  if (slate && leaf?.hasAttribute('data-slate-zero-width')) {
    prefix.setEnd(leaf, 0);
  }
  prefix.setStart(editor, 0);
  // Range.toString() joins text across line breaks and paragraph boundaries.
  for (const boundary of editor.querySelectorAll(`br, ${DRAFT_BLOCK}`)) {
    if (!prefix.intersectsNode(boundary)) {
      continue;
    }
    if (boundary.contains(prefix.endContainer)) {
      prefix.setStart(boundary, 0);
    } else {
      prefix.setStartAfter(boundary);
    }
  }
  return needsSpace(prefix.toString());
}

function insertIntoTextarea(
  editor: HTMLTextAreaElement,
  code: string,
  replaceToken: string,
): boolean {
  if (replaceToken && tokenBeforeCaret(editor) !== replaceToken) {
    return false;
  }
  const start = editor.selectionStart - replaceToken.length;
  const text = emoteText(code, /\S$/u.test(editor.value.slice(0, start)));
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

function insertIntoContentEditable(
  editor: HTMLElement,
  code: string,
  replaceToken: string,
): boolean {
  const selection = getSelection();
  if (!selection) {
    return false;
  }
  const slate = editor.hasAttribute('data-slate-editor');
  const current = contentCaret(editor, selection);
  if (replaceToken) {
    const match = current && editableToken(editor, current);
    if (!current || match?.token !== replaceToken) {
      return false;
    }
    selection.setBaseAndExtent(match.node, match.start, current.endContainer, current.endOffset);
  } else if (needsCaretAtEnd(editor, current, slate)) {
    if (!placeCaretAtEnd(editor, selection, slate)) {
      return false;
    }
  }
  const range = selection.getRangeAt(0);
  const text = emoteText(code, needsEmoteSeparator(editor, range, slate));
  if (slate) {
    return insertSlateText(editor, text, range);
  }
  return document.execCommand('insertText', false, text);
}
