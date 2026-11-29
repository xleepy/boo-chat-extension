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
  writeHistory(stack: keyof SlateHistory, batch: HistoryBatch): void;
}

const HISTORY_LIMIT = 100;

export function connectDraftHistory(
  editor: SlateHistoryEditor,
  signal: AbortSignal,
  restoreText: () => void,
) {
  const { apply, undo, redo } = editor;
  let enabled = true;
  let displayChange: { history: SlateHistory; selection: unknown } | undefined;

  function withHistory(history: SlateHistory, action: () => void): void {
    const previous = editor.history;
    editor.history = history;
    try {
      action();
    } finally {
      editor.history = previous;
    }
  }

  // Keep the settings change out of the user's undo stack until the next edit depends on it.
  function showText(): void {
    if (displayChange) {
      return;
    }
    const history: SlateHistory = { undos: [], redos: [] };
    withHistory(history, restoreText);
    if (history.undos.length) {
      displayChange = { history, selection: editor.selection };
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
    if (!history || operation.type === 'set_selection') {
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

  function replay(stack: keyof SlateHistory, action: () => void): void {
    if (!editor.history[stack].length) {
      return;
    }
    undoDisplayChange();
    action.call(editor);
    if (!enabled) {
      showText();
    }
  }

  const undoEdit = () => replay('undos', undo);
  const redoEdit = () => replay('redos', redo);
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

  return {
    get enabled() {
      return enabled;
    },
    setEnabled(value: boolean) {
      if (enabled === value) {
        return;
      }
      enabled = value;
      if (!enabled) {
        showText();
        return;
      }
      // Reuse the existing previews if the user is still at the same place in the draft.
      if (displayChange && displayChange.selection === editor.selection) {
        undoDisplayChange();
      }
    },
  };
}
