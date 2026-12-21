import type { Descendant, Editor, Operation, Range } from 'slate';
import type { History } from 'slate-history';
import { isDraftWord, moveDraftSelection } from './twitch-draft-layout';

type HistoryBatch = History['undos'][number];

interface DisplayChange {
  history: History;
  previewChildren: Descendant[];
  selection: Range | null | undefined;
  codes: ReadonlySet<string>;
}

interface DraftSelection {
  readonly selection: Range;
  readonly children: readonly Descendant[];
}

interface DetachedSelection {
  readonly preview: DraftSelection;
  readonly text: DraftSelection;
}

export interface SlateHistoryEditor {
  history: History;
  marks: Editor['marks'];
  readonly children: Descendant[];
  readonly selection: Range | null;
  select(selection: Range): void;
  apply(operation: Operation): void;
  undo(): void;
  redo(): void;
  withoutNormalizing(action: () => void): void;
  writeHistory(stack: keyof History, batch: HistoryBatch): void;
}

const HISTORY_LIMIT = 100;

// An inline image cannot represent a position inside its code. Keep the exact
// text range for undo and for Twitch reconnecting the editor to another input.
const textSelections = new WeakMap<HistoryBatch, DraftSelection>();
const detachedSelections = new WeakMap<SlateHistoryEditor, DetachedSelection>();

function takeDetachedSelection(editor: SlateHistoryEditor): DraftSelection | undefined {
  const saved = detachedSelections.get(editor);
  if (!saved) {
    return;
  }
  detachedSelections.delete(editor);
  // Twitch may have edited the draft or moved the caret while detached.
  if (editor.children === saved.preview.children && editor.selection === saved.preview.selection) {
    return saved.text;
  }
}

export interface DraftHistory {
  refresh(): void;
  recordPaste(fragment: readonly unknown[], insert: () => void): void;
}

export interface DraftDisplay {
  restorePreviews(available: (code: string) => boolean): void;
  updateImages(action: () => void): void;
  showText(codes: string[], action: () => void): void;
}

// Slate skips selection changes in history. Replay with no caret so undo
// doesn't search for a new position at every inline removal. Twitch's Slate
// cannot restore selectionBefore from null, so record both endpoints.
function preserveSelection(batch: HistoryBatch, selection: Range | null): void {
  if (!batch.selectionBefore || !selection) {
    return;
  }
  batch.operations.unshift({
    type: 'set_selection',
    properties: batch.selectionBefore,
    newProperties: null,
  });
  batch.operations.push({ type: 'set_selection', properties: null, newProperties: selection });
}

export function connectDraftHistory(
  editor: SlateHistoryEditor,
  signal: AbortSignal,
  syncPreviews: (display: DraftDisplay) => void,
): DraftHistory {
  const { apply, undo, redo } = editor;
  let displayChange: DisplayChange | undefined;
  let updatingDisplay = false;

  function recordPaste(fragment: readonly unknown[], insert: () => void): void {
    // Hidden previews still need a history transition on the first edit.
    const hasPreviews =
      displayChange ||
      fragment.some(isDraftWord) ||
      editor.children.some((node) => 'children' in node && node.children.some(isDraftWord));
    const previous = editor.history.undos.at(-1)?.operations.at(-1);
    insert();
    const batch = editor.history.undos.at(-1);
    if (hasPreviews && batch && batch.operations.at(-1) !== previous) {
      preserveSelection(batch, editor.selection);
    }
  }

  function withHistory(history: History, action: () => void): void {
    // Slate records edits on the live editor. Swap histories only for this
    // synchronous action to keep preview changes out of the user's undo stack.
    const previous = editor.history;
    editor.history = history;
    updatingDisplay = true;
    try {
      action();
    } finally {
      updatingDisplay = false;
      editor.history = previous;
    }
  }

  function selectionsFor(change: DisplayChange) {
    const { selection, children } = editor;
    if (!selection || selection === change.selection) {
      return { preview: change.history.undos[0].selectionBefore };
    }
    // The editor may have had no focus when the images disappeared. Map
    // the user's current selection back to the original preview layout.
    return {
      preview: moveDraftSelection(selection, children, change.previewChildren),
      text: { selection, children },
    };
  }

  function undoDisplayChange(): DraftSelection | undefined {
    if (!displayChange) {
      return;
    }
    const { history } = displayChange;
    const { preview, text } = selectionsFor(displayChange);
    displayChange = undefined;
    applyDisplayChange(history, () => {
      for (let remaining = history.undos.length; remaining > 0; remaining--) {
        undo.call(editor);
      }
      if (preview) {
        editor.select(preview);
      }
    });
    return text;
  }

  function applyEdit(operation: Operation): void {
    if (!displayChange || updatingDisplay || operation.type === 'set_selection') {
      apply.call(editor, operation);
      return;
    }
    const { history } = displayChange;
    const { preview, text } = selectionsFor(displayChange);
    displayChange = undefined;
    // Redo must enter the text layout at the caret chosen by the user before
    // applying the edit. Undo must leave it with the original image paths.
    const batch = {
      selectionBefore: preview,
      operations: history.undos.flatMap((entry) => entry.operations),
    };
    preserveSelection(batch, editor.selection);
    if (text) {
      textSelections.set(batch, text);
    }
    const edit: History = { undos: [], redos: [] };
    try {
      withHistory(edit, () => apply.call(editor, operation));
    } finally {
      for (const entry of edit.undos) {
        batch.operations.push(...entry.operations);
      }
      editor.writeHistory('undos', batch);
      if (editor.history.undos.length > HISTORY_LIMIT) {
        editor.history.undos.shift();
      }
      editor.history.redos = [];
    }
  }

  function applyDisplayChange(history: History, action: () => void): void {
    // Include Slate's final normalization in the same temporary history as the changed nodes.
    const { marks } = editor;
    try {
      withHistory(history, () => editor.withoutNormalizing(action));
    } finally {
      // Selecting the equivalent text position clears pending formatting in Slate.
      if (marks) {
        editor.marks = marks;
      }
    }
  }

  const display: DraftDisplay = {
    restorePreviews(available) {
      // Replaying the original nodes would also move the caret back to the old selection.
      if (!displayChange || displayChange.selection !== editor.selection) {
        return;
      }
      if (displayChange.codes.values().some(available)) {
        undoDisplayChange();
      }
    },
    updateImages(action) {
      // Changing image metadata leaves all paths in the user's history valid.
      applyDisplayChange({ undos: [], redos: [] }, action);
    },
    showText(codes, action) {
      // Keep structural changes together until the next edit depends on the new text paths.
      const history = displayChange?.history ?? { undos: [], redos: [] };
      const previewChildren = displayChange?.previewChildren ?? editor.children;
      const canRestore = !displayChange || displayChange.selection === editor.selection;
      applyDisplayChange(history, action);
      if (!history.undos.length) {
        return;
      }
      let selection: Range | null | undefined;
      if (canRestore) {
        selection = editor.selection;
      }
      displayChange = {
        history,
        previewChildren,
        selection,
        codes: new Set([...(displayChange?.codes ?? []), ...codes]),
      };
    },
  };

  function refresh(saved?: DraftSelection): void {
    syncPreviews(display);
    if (saved) {
      editor.select(moveDraftSelection(saved.selection, saved.children, editor.children));
    }
  }

  function replay(stack: keyof History, action: () => void): void {
    const batch = editor.history[stack].at(-1);
    if (!batch) {
      return;
    }
    undoDisplayChange();
    action.call(editor);
    refresh(stack === 'undos' ? textSelections.get(batch) : undefined);
  }

  function detach(): void {
    // Leave the original layout for Slate's unwrapped undo/redo methods.
    const text = undoDisplayChange();
    if (text && editor.selection) {
      detachedSelections.set(editor, {
        preview: { selection: editor.selection, children: editor.children },
        text,
      });
    }
  }

  const undoEdit = () => replay('undos', undo);
  const redoEdit = () => replay('redos', redo);
  // Twitch calls these methods on its editor. Restore each original on detach
  // only if our wrapper is still installed.
  editor.apply = applyEdit;
  editor.undo = undoEdit;
  editor.redo = redoEdit;
  signal.addEventListener(
    'abort',
    () => {
      try {
        detach();
      } finally {
        if (editor.apply === applyEdit) {
          editor.apply = apply;
        }
        if (editor.undo === undoEdit) {
          editor.undo = undo;
        }
        if (editor.redo === redoEdit) {
          editor.redo = redo;
        }
      }
    },
    { once: true },
  );

  return { refresh: () => refresh(takeDetachedSelection(editor)), recordPaste };
}
