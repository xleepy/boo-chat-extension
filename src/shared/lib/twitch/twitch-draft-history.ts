import type { Descendant, Editor, Operation, Range } from 'slate';
import type { History } from 'slate-history';
import { isDraftWord, moveDraftSelection } from './twitch-draft-layout';

type HistoryBatch = History['undos'][number];

interface DisplayChange {
  history: History;
  selection: Range | null | undefined;
  codes: ReadonlySet<string>;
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

// Twitch may reconnect the same editor to a new input. The original selection
// belongs to its undo batch and expires when the batch leaves Slate's history.
const textSelections = new WeakMap<HistoryBatch, { selection: Range; children: Descendant[] }>();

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

  function undoDisplayChange(): void {
    if (!displayChange) {
      return;
    }
    const { history } = displayChange;
    const { selection, children } = editor;
    const moved = selection && selection !== displayChange.selection;
    displayChange = undefined;
    withHistory(history, () => {
      const original = history.undos[0].selectionBefore;
      for (let remaining = history.undos.length; remaining > 0; remaining--) {
        undo.call(editor);
      }
      const restored = moved ? moveDraftSelection(selection, children, editor.children) : original;
      if (restored) {
        editor.select(restored);
      }
    });
  }

  function applyEdit(operation: Operation): void {
    if (!displayChange || updatingDisplay || operation.type === 'set_selection') {
      apply.call(editor, operation);
      return;
    }
    const { history, selection } = displayChange;
    const { selection: textSelection, children } = editor;
    displayChange = undefined;
    // Redo must enter the text layout at the caret chosen by the user before
    // applying the edit. Undo must leave it with the original image paths.
    const batch = {
      selectionBefore: history.undos[0].selectionBefore,
      operations: history.undos.flatMap((entry) => entry.operations),
    };
    preserveSelection(batch, textSelection);
    if (textSelection && textSelection !== selection) {
      textSelections.set(batch, { selection: textSelection, children });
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
        selection,
        codes: new Set([...(displayChange?.codes ?? []), ...codes]),
      };
    },
  };

  function replay(stack: keyof History, action: () => void): void {
    const batch = editor.history[stack].at(-1);
    if (!batch) {
      return;
    }
    undoDisplayChange();
    action.call(editor);
    syncPreviews(display);
    const saved = stack === 'undos' ? textSelections.get(batch) : undefined;
    if (saved) {
      editor.select(moveDraftSelection(saved.selection, saved.children, editor.children));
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
        undoDisplayChange();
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

  return { refresh: () => syncPreviews(display), recordPaste };
}
