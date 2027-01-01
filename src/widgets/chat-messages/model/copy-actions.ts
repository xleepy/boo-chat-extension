import type { Locale, LocaleStore } from '@/shared/i18n';
import { ROW } from '@/shared/lib/twitch';

// Boo can insert a replacement link between the original message and its toolbar.
const NATIVE_ACTIONS = '.chat-line__message-container ~ .chat-line__icons';
const feedbackIcons = { chatCopied: '✓', chatCopyFailed: '!' };
type CopyFeedback = keyof typeof feedbackIcons;

interface CopyAction {
  element: HTMLSpanElement;
  button: HTMLButtonElement;
  icon: HTMLSpanElement;
  status: HTMLSpanElement;
  text: string;
  feedback?: CopyFeedback;
  pending?: symbol;
}

function createAction(text: string): CopyAction {
  const element = document.createElement('span');
  const button = document.createElement('button');
  const icon = document.createElement('span');
  const status = document.createElement('span');
  element.className = 'tcl-copy-action tcl-owned';
  button.className = 'tcl-copy';
  button.type = 'button';
  icon.className = 'tcl-copy-icon';
  icon.setAttribute('aria-hidden', 'true');
  status.className = 'tcl-copy-status';
  status.setAttribute('role', 'status');
  button.append(icon);
  element.append(button, status);
  return { element, button, icon, status, text };
}

function renderAction(action: CopyAction, { language, message }: Locale): void {
  const { element, button, icon, status, feedback } = action;
  const label = message('chatCopy');
  let description = '';
  let feedbackIcon = '';
  if (feedback) {
    description = message(feedback);
    feedbackIcon = feedbackIcons[feedback];
  }
  element.lang = language;
  button.setAttribute('aria-label', label);
  button.dataset.tclTooltip = description || label;
  icon.textContent = feedbackIcon;
  status.textContent = description;
}

export class CopyActions {
  // Both indexes and pending clipboard writes share one action per row. Clearing
  // its token on edit or removal keeps late feedback off a reused button.
  private readonly actions = new Map<HTMLElement, CopyAction>();
  private readonly actionsByButton = new WeakMap<Element, CopyAction>();
  private events?: AbortController;

  constructor(
    private readonly root: HTMLElement,
    private readonly locale: LocaleStore,
  ) {}

  update(row: HTMLElement, text: string | undefined): void {
    if (!text) {
      this.remove(row);
      return;
    }

    let action = this.actions.get(row);
    if (!action) {
      action = createAction(text);
      this.actions.set(row, action);
      this.actionsByButton.set(action.button, action);
      renderAction(action, this.locale.getState().locale);
      if (this.actions.size === 1) {
        this.connect();
      }
    } else {
      action.text = text;
    }

    const nativeActions = row
      .querySelectorAll(NATIVE_ACTIONS)
      .values()
      .find((toolbar) => toolbar.closest(ROW) === row);
    if (action.element.parentElement !== (nativeActions ?? row)) {
      if (nativeActions) {
        nativeActions.prepend(action.element);
      } else {
        row.append(action.element);
      }
    }
  }

  reset(row: HTMLElement): void {
    const action = this.actions.get(row);
    if (action) {
      action.pending = undefined;
      this.resetFeedback(action);
    }
  }

  remove(row: HTMLElement): void {
    const action = this.actions.get(row);
    if (!action) {
      return;
    }
    action.pending = undefined;
    this.actionsByButton.delete(action.button);
    action.element.remove();
    this.actions.delete(row);
    if (!this.actions.size) {
      this.events?.abort();
      this.events = undefined;
    }
  }

  private connect(): void {
    this.events = new AbortController();
    const { signal } = this.events;
    this.root.addEventListener('click', this.onClick, { capture: true, signal });
    this.root.addEventListener('focusin', this.onFocus, { signal });
    this.root.addEventListener('pointerover', this.onPointerOver, { signal });
    const unsubscribe = this.locale.subscribe(({ locale }) => {
      for (const action of this.actions.values()) {
        renderAction(action, locale);
      }
    });
    signal.addEventListener('abort', unsubscribe, { once: true });
  }

  private actionFor(target: EventTarget | null): CopyAction | undefined {
    if (!(target instanceof Element)) {
      return;
    }
    const button = target.closest('button.tcl-copy');
    if (button) {
      return this.actionsByButton.get(button);
    }
  }

  private resetFeedback(action: CopyAction): void {
    if (!action.feedback) {
      return;
    }
    action.feedback = undefined;
    renderAction(action, this.locale.getState().locale);
  }

  private readonly onFocus = (event: FocusEvent): void => {
    const action = this.actionFor(event.target);
    if (action) {
      this.resetFeedback(action);
    }
  };

  private readonly onPointerOver = (event: PointerEvent): void => {
    const action = this.actionFor(event.target);
    if (!action) {
      return;
    }
    if (event.relatedTarget instanceof Node && action.button.contains(event.relatedTarget)) {
      return;
    }
    this.resetFeedback(action);
  };

  private readonly onClick = (event: MouseEvent): void => {
    const action = this.actionFor(event.target);
    if (!action) {
      return;
    }
    event.stopPropagation();
    void this.copy(action);
  };

  private async copy(action: CopyAction): Promise<void> {
    const pending = Symbol();
    action.pending = pending;
    let feedback: CopyFeedback;
    try {
      await navigator.clipboard.writeText(action.text);
      feedback = 'chatCopied';
    } catch {
      feedback = 'chatCopyFailed';
    }
    if (action.pending !== pending) {
      return;
    }
    action.pending = undefined;
    action.feedback = feedback;
    renderAction(action, this.locale.getState().locale);
  }
}
