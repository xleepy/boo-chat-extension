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

export interface SlateHistoryEditor {
  history: SlateHistory;
  readonly selection: unknown;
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

export function connectDraftHistory(
  editor: SlateHistoryEditor,
  signal: AbortSignal,
  syncPreviews: (display: DraftDisplay) => void,
) {
  const { apply, undo, redo } = editor;
  let displayChange: { history: SlateHistory; selection: unknown; codes: string[] } | undefined;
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
    const history = displayChange?.history;
    if (!history || updatingDisplay || operation.type === 'set_selection') {
      apply.call(editor, operation);
      return;
    }
    displayChange = undefined;
    const selectionBefore = history.undos[0].selectionBefore;
    // Undoing this edit must also restore the node paths expected by earlier edits.
    try {
      withHistory(history, () => apply.call(editor, operation));
    } finally {
      editor.writeHistory('undos', {
        selectionBefore,
        operations: history.undos.flatMap((batch) => batch.operations),
      });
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
      if (displayChange.codes.some(available)) {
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
      displayChange = { history, selection, codes: [...(displayChange?.codes ?? []), ...codes] };
    },
  };

  function replay(stack: keyof SlateHistory, action: () => void): void {
    if (!editor.history[stack].length) {
      return;
    }
    undoDisplayChange();
    action.call(editor);
    syncPreviews(display);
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
