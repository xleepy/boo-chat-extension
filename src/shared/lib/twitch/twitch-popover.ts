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
  let stopWatching = () => {};

  function cancel(): void {
    window.cancelAnimationFrame(frame);
    stopWatching();
  }

  function findPopup(opener: HTMLElement): boolean {
    const element = [...document.querySelectorAll<HTMLElement>(popup)].find(
      (candidate) => candidate.getClientRects().length,
    );
    if (!element) return false;
    onOpen(element, opener);
    return true;
  }

  target.addEventListener(
    'click',
    (event) => {
      const clicked = event.target;
      const opener = clicked instanceof Element ? clicked.closest<HTMLElement>(trigger) : null;
      if (!opener) return;

      cancel();
      frame = requestAnimationFrame(() => {
        if (findPopup(opener)) return;

        const observer = new MutationObserver((records) => {
          const mightContainPopup = records.some((record) =>
            Array.from(record.addedNodes).some(
              (node) =>
                node instanceof Element && (node.closest(popup) || node.querySelector(popup)),
            ),
          );
          if (mightContainPopup && findPopup(opener)) cleanup();
        });
        const timeout = window.setTimeout(() => cleanup(), 1500);
        const cleanup = () => {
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
