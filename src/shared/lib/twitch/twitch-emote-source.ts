import { chatRoute } from './twitch-dom';
import { requestTwitchEmoteSets, TWITCH_PICKER } from './twitch-emote-data';
import type { TwitchEmoteSets } from './twitch-emote-data';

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
  if (!opener.isConnected || visibleTwitchPicker(root)) {
    throw new Error('Twitch picker unavailable');
  }

  // Twitch can keep the catalog mounted after dismissing its dialog.
  const mounted = root.querySelector(TWITCH_PICKER);
  if (mounted) {
    const cached = requestTwitchEmoteSets(mounted);
    if (cached) {
      return cached;
    }
  }

  // Mount Twitch's own catalog briefly. The hidden dialog never owns the keyboard focus.
  const route = chatRoute(location.pathname);
  root.classList.add(READING_CLASS);
  let picker: Element | undefined;
  try {
    opener.click();
    const deadline = performance.now() + LOAD_TIMEOUT_MS;
    let mountDeadline: number | undefined;
    while (root.isConnected && performance.now() < deadline) {
      // The next channel can open its own picker in the same container.
      if (chatRoute(location.pathname).key !== route.key) {
        break;
      }
      picker ??= [...root.querySelectorAll(TWITCH_PICKER)].find(
        (element) => element.getClientRects().length,
      );
      if (signal.aborted || !root.contains(opener)) {
        // Twitch can replace the opener before mounting the dialog we need to close.
        mountDeadline ??= performance.now() + PICKER_TRANSITION_MS;
        if (picker || performance.now() >= mountDeadline) {
          break;
        }
      } else if (picker) {
        if (!root.contains(picker)) {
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
    await finishPickerRead(root, opener, picker);
  }
}

async function finishPickerRead(
  root: HTMLElement,
  opener: HTMLButtonElement,
  picker?: Element,
): Promise<void> {
  try {
    if (!picker || !root.contains(picker)) {
      return;
    }

    const close = picker.querySelector<HTMLButtonElement>(CLOSE_PICKER) ?? opener;
    close.click();
    // Let React commit the dismissal before making the native dialog visible again.
    const deadline = performance.now() + PICKER_TRANSITION_MS;
    while (picker.getClientRects().length && performance.now() < deadline) {
      await delay(16);
    }
  } finally {
    root.classList.remove(READING_CLASS);
  }
}
