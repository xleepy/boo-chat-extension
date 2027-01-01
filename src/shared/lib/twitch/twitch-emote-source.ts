import { chatInputScope, chatRoute } from './twitch-dom';
import { requestTwitchEmoteSets, TWITCH_PICKER } from './twitch-emote-data';
import type { TwitchEmoteSets } from './twitch-emote-data';

export const EMOTE_PICKER_BUTTON = 'button[data-a-target="emote-picker-button"]';

const CLOSE_PICKER =
  'button:is([data-a-target="emote-picker-close"], [data-test-selector="emote-picker-close"])';
const READING_CLASS = 'tcl-reading-twitch-emotes';
const LOAD_TIMEOUT_MS = 2000;
const CHECK_INTERVAL_MS = 50;
const PICKER_TRANSITION_MS = 250;
const pendingReads = new WeakMap<HTMLElement, Promise<TwitchEmoteSets>>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function visibleTwitchPicker(root: HTMLElement): Element | undefined {
  return root
    .querySelectorAll(TWITCH_PICKER)
    .values()
    .find((picker) => picker.checkVisibility({ visibilityProperty: true }));
}

// Boo hides the opening picker with visibility: hidden. Twitch may also dismiss
// it without unmounting, in which case a second toggle would reopen it.
function isOpenPicker(picker: Element): boolean {
  return picker.getClientRects().length > 0 && !picker.closest('[hidden], [aria-hidden="true"]');
}

function pickerToggle(
  root: HTMLElement,
  opener: HTMLButtonElement,
  owner?: HTMLElement,
): HTMLButtonElement | undefined {
  if (root.contains(opener) && chatInputScope(opener, root) === owner) {
    return opener;
  }
  // Only a unique replacement in the same toolbar can close the picker we opened.
  let replacement: HTMLButtonElement | undefined;
  for (const button of (owner ?? root).querySelectorAll<HTMLButtonElement>(EMOTE_PICKER_BUTTON)) {
    if (chatInputScope(button, root) !== owner || button.disabled) {
      continue;
    }
    if (!button.checkVisibility({ visibilityProperty: true })) {
      continue;
    }
    if (replacement) {
      return;
    }
    replacement = button;
  }
  return replacement;
}

export async function loadTwitchEmoteSets(
  root: HTMLElement,
  opener: HTMLButtonElement,
  signal: AbortSignal,
): Promise<TwitchEmoteSets> {
  // A previous menu can still be closing Twitch's picker on this root.
  for (;;) {
    signal.throwIfAborted();
    const pending = pendingReads.get(root);
    if (!pending) {
      break;
    }
    try {
      await pending;
    } catch {
      // The previous menu owns its error. This menu only waits for the picker to close.
    }
  }

  const request = readFromChat(root, opener, signal);
  pendingReads.set(root, request);
  try {
    return await request;
  } finally {
    pendingReads.delete(root);
  }
}

async function readFromChat(
  root: HTMLElement,
  opener: HTMLButtonElement,
  signal: AbortSignal,
): Promise<TwitchEmoteSets> {
  if (!opener.isConnected || !root.contains(opener) || visibleTwitchPicker(root)) {
    throw new Error('Twitch picker unavailable');
  }
  const owner = chatInputScope(opener, root);
  const belongsToInput = (candidate: Element) => {
    if (!root.contains(candidate)) {
      return false;
    }
    // Some Twitch dialogs are mounted directly in the chat, outside the input.
    const scope = chatInputScope(candidate, root);
    return !scope || scope === owner;
  };

  // Twitch can keep the catalog mounted after dismissing its dialog.
  const mounted = root.querySelectorAll(TWITCH_PICKER).values().find(belongsToInput);
  if (mounted) {
    const cached = requestTwitchEmoteSets(mounted);
    if (cached) {
      return cached;
    }
  }

  // Mount Twitch's own catalog briefly. The hidden dialog never owns the keyboard focus.
  const routeKey = chatRoute(location.pathname).key;
  const sameChat = () => root.isConnected && chatRoute(location.pathname).key === routeKey;
  root.classList.add(READING_CLASS);
  let picker: Element | undefined;
  try {
    opener.click();
    const deadline = performance.now() + LOAD_TIMEOUT_MS;
    let mountDeadline: number | undefined;
    while (sameChat() && performance.now() < deadline) {
      picker ??= root
        .querySelectorAll(TWITCH_PICKER)
        .values()
        .find((candidate) => belongsToInput(candidate) && isOpenPicker(candidate));
      if (signal.aborted || !root.contains(opener)) {
        // Twitch can replace the opener before mounting the dialog we need to close.
        mountDeadline ??= performance.now() + PICKER_TRANSITION_MS;
        if (picker || performance.now() >= mountDeadline) {
          break;
        }
      } else if (picker) {
        if (!belongsToInput(picker)) {
          break;
        }
        const sets = requestTwitchEmoteSets(picker);
        if (sets) {
          return sets;
        }
      }
      await delay(CHECK_INTERVAL_MS);
    }
    signal.throwIfAborted();
    throw new Error('Twitch emote catalog unavailable');
  } finally {
    // Twitch can reuse the open picker in another input or channel between polls.
    const canClose = picker && sameChat() && belongsToInput(picker);
    await finishPickerRead(root, opener, owner, canClose ? picker : undefined);
  }
}

async function finishPickerRead(
  root: HTMLElement,
  opener: HTMLButtonElement,
  owner: HTMLElement | undefined,
  picker?: Element,
): Promise<void> {
  try {
    if (!picker || !isOpenPicker(picker)) {
      return;
    }

    const close =
      picker.querySelector<HTMLButtonElement>(CLOSE_PICKER) ?? pickerToggle(root, opener, owner);
    if (!close) {
      return;
    }
    close.click();
    // Let React commit the dismissal before making the native dialog visible again.
    const deadline = performance.now() + PICKER_TRANSITION_MS;
    while (isOpenPicker(picker) && performance.now() < deadline) {
      await delay(16);
    }
  } finally {
    root.classList.remove(READING_CLASS);
  }
}
