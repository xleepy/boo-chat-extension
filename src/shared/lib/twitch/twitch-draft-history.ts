export interface SlateOperation {
  type: string;
  text?: string;
}

interface HistoryBatch {
  operations: SlateOperation[];
  selectionBefore: unknown;
}

interface SlateHistory {
  undos: HistoryBatch[];
  redos: HistoryBatch[];
}

interface TextSelection {
  selection: unknown;
  codes: ReadonlySet<string>;
}

export interface SlateHistoryEditor {
  history: SlateHistory;
  readonly selection: unknown;
  select(selection: unknown): void;
  apply(operation: SlateOperation): void;
  undo(): void;
  redo(): void;
  withoutNormalizing(action: () => void): void;
  writeHistory(stack: keyof SlateHistory, batch: HistoryBatch): void;
}

const HISTORY_LIMIT = 100;

export interface DraftDisplay {
  restorePreviews(available: (code: string) => boolean): void;
  updateImages(action: () => void): void;
  showText(codes: string[], action: () => void): void;
}

export function recordDraftPaste(editor: SlateHistoryEditor, insert: () => void): void {
  const previous = editor.history.undos.at(-1)?.operations.at(-1);
  insert();
  const batch = editor.history.undos.at(-1);
  if (!batch || batch.operations.at(-1) === previous) {
    return;
  }
  if (!batch.selectionBefore || !editor.selection) {
    return;
  }

  // Slate skips selection changes in history. Replay the paste with no caret so
  // undo doesn't search for a new position at every inline removal. Twitch's
  // Slate cannot restore selectionBefore from null, so record both endpoints.
  const before = { type: 'set_selection', properties: batch.selectionBefore, newProperties: null };
  const after = { type: 'set_selection', properties: null, newProperties: editor.selection };
  batch.operations.unshift(before);
  batch.operations.push(after);
}

export function connectDraftHistory(
  editor: SlateHistoryEditor,
  signal: AbortSignal,
  syncPreviews: (display: DraftDisplay) => void,
) {
  const { apply, undo, redo } = editor;
  const textSelections = new WeakMap<HistoryBatch, TextSelection>();
  let displayChange: (TextSelection & { history: SlateHistory }) | undefined;
  let updatingDisplay = false;

  function withHistory(history: SlateHistory, action: () => void): void {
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
    const history = displayChange?.history;
    if (!history) {
      return;
    }
    displayChange = undefined;
    withHistory(history, () => {
      for (let remaining = history.undos.length; remaining > 0; remaining--) {
        undo.call(editor);
      }
    });
  }

  function applyEdit(operation: SlateOperation): void {
    if (!displayChange || updatingDisplay || operation.type === 'set_selection') {
      apply.call(editor, operation);
      return;
    }
    const { history, codes, selection } = displayChange;
    const textSelection = editor.selection;
    displayChange = undefined;
    const selectionBefore = history.undos[0].selectionBefore;
    // Undoing this edit must also restore the node paths expected by earlier edits.
    try {
      withHistory(history, () => apply.call(editor, operation));
    } finally {
      const batch = {
        selectionBefore,
        operations: history.undos.flatMap((batch) => batch.operations),
      };
      // The user may have moved the caret after previews became text. Its path
      // belongs to that text layout, while selectionBefore still refers to images.
      if (textSelection && textSelection !== selection) {
        textSelections.set(batch, { selection: textSelection, codes });
      }
      editor.writeHistory('undos', batch);
      if (editor.history.undos.length > HISTORY_LIMIT) {
        editor.history.undos.shift();
      }
      editor.history.redos = [];
    }
  }

  function applyDisplayChange(history: SlateHistory, action: () => void): void {
    // Include Slate's final normalization in the same temporary history as the changed nodes.
    withHistory(history, () => editor.withoutNormalizing(action));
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
      let selection: unknown;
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

  function replay(stack: keyof SlateHistory, action: () => void): void {
    const batch = editor.history[stack].at(-1);
    if (!batch) {
      return;
    }
    undoDisplayChange();
    action.call(editor);
    syncPreviews(display);
    if (stack !== 'undos' || !displayChange) {
      return;
    }

    // The catalog can change again before undo. Reuse text paths only when
    // exactly the same codes are displayed as text, regardless of refresh order.
    const saved = textSelections.get(batch);
    const { codes } = displayChange;
    if (saved && saved.codes.size === codes.size && saved.codes.isSubsetOf(codes)) {
      editor.select(saved.selection);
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

  return () => syncPreviews(display);
}
