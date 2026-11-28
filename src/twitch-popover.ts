interface PopoverTrigger {
  trigger: string;
  popup: string;
  onOpen: (popup: HTMLElement) => void;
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

  function findPopup(): boolean {
    const element = document.querySelector<HTMLElement>(popup);
    if (!element) return false;
    onOpen(element);
    return true;
  }

  target.addEventListener('click', event => {
    const clicked = event.target;
    if (!(clicked instanceof Element) || !clicked.closest(trigger)) return;

    cancel();
    frame = requestAnimationFrame(() => {
      if (findPopup()) return;

      const observer = new MutationObserver(records => {
        const mightContainPopup = records.some(record => Array.from(record.addedNodes).some(node =>
          node instanceof Element && (node.closest(popup) || node.querySelector(popup))));
        if (mightContainPopup && findPopup()) cleanup();
      });
      const timeout = window.setTimeout(() => cleanup(), 1500);
      const cleanup = () => {
        observer.disconnect();
        window.clearTimeout(timeout);
      };
      stopWatching = cleanup;
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }, { capture: true, signal });

  signal?.addEventListener('abort', cancel, { once: true });
}
