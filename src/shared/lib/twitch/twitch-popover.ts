interface PopoverTrigger {
  trigger: string;
  popup: string;
  onOpen: (popup: HTMLElement, opener: HTMLElement) => void;
}

export function onTwitchPopover(
  target: Document | HTMLElement,
  { trigger, popup, onOpen }: PopoverTrigger,
  signal?: AbortSignal,
): void {
  let frame = 0;
  let stopWatching: (() => void) | undefined;

  function cancel(): void {
    window.cancelAnimationFrame(frame);
    stopWatching?.();
  }

  function findPopup(opener: HTMLElement): boolean {
    const element = [...document.querySelectorAll<HTMLElement>(popup)].find(
      (candidate) => candidate.getClientRects().length,
    );
    if (!element) {
      return false;
    }
    onOpen(element, opener);
    return true;
  }

  function touchesPopup(node: Node): boolean {
    if (!(node instanceof Element)) {
      return false;
    }
    if (node.closest(popup)) {
      return true;
    }
    return node.querySelector(popup) !== null;
  }

  target.addEventListener(
    'click',
    (event) => {
      const clicked = event.target;
      if (!(clicked instanceof Element)) {
        return;
      }
      const opener = clicked.closest<HTMLElement>(trigger);
      if (!opener) {
        return;
      }

      cancel();
      frame = requestAnimationFrame(() => {
        if (findPopup(opener)) {
          return;
        }

        const observer = new MutationObserver((records) => {
          const mightContainPopup = records.some((record) =>
            Array.from(record.addedNodes).some(touchesPopup),
          );
          if (!mightContainPopup) {
            return;
          }
          if (findPopup(opener)) {
            cleanup();
          }
        });
        const timeout = window.setTimeout(() => cleanup(), 1500);
        const cleanup = () => {
          // The document listener must not retain the observer and its old chat opener.
          stopWatching = undefined;
          observer.disconnect();
          window.clearTimeout(timeout);
        };
        stopWatching = cleanup;
        observer.observe(document.body, { childList: true, subtree: true });
      });
    },
    { capture: true, signal },
  );

  signal?.addEventListener('abort', cancel, { once: true });
}
