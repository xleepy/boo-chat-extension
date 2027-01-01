export type PreviewZone = 'visible' | 'away';
type ZoneListener = (zone: PreviewZone) => void;

// `scrollMargin` extends the band into Twitch's nested chat scroller, `rootMargin` into the page.
const bufferMargin = '200px 0px';

const listeners = new Map<
  Element,
  { readonly onChange: ZoneListener; readonly generation: number }
>();
let generation = 0;
let observers: readonly IntersectionObserver[] | undefined;

function report(zone: PreviewZone, isIntersecting: boolean): IntersectionObserverCallback {
  return (entries) => {
    // A listener can rebind a later anchor while Chrome is delivering the same batch.
    const batch = generation;
    for (const entry of entries) {
      if (entry.isIntersecting !== isIntersecting) {
        continue;
      }
      const listener = listeners.get(entry.target);
      if (listener && listener.generation <= batch) {
        listener.onChange(zone);
      }
    }
  };
}

function createObservers(): readonly IntersectionObserver[] {
  const visible = new IntersectionObserver(report('visible', true));
  const nearby = new IntersectionObserver(report('away', false), {
    rootMargin: bufferMargin,
    scrollMargin: bufferMargin,
  });
  return [visible, nearby];
}

/**
 * Reports where `target` is relative to the visible part of the chat.
 *
 * `visible`: part of the target is inside the viewport and inside every scroller around it.
 * `away`: the target is more than 200 px above or below that area, or it is not rendered.
 * Between the two nothing is reported, so small scrolls at the edge keep the current state.
 *
 * The first report comes after the next layout and gives the current zone; later reports give
 * changes. Watching an element again replaces its listener and reports its zone again.
 * Two observers serve all targets. Returns a function that stops watching.
 */
export function watchPreviewZone(target: Element, onChange: ZoneListener): () => void {
  observers ??= createObservers();
  generation++;
  const listener = { onChange, generation };
  listeners.set(target, listener);
  for (const observer of observers) {
    // A new registration reports the current state; `observe` alone skips a watched target.
    observer.unobserve(target);
    observer.observe(target);
  }
  return () => {
    if (listeners.get(target) !== listener) {
      return;
    }
    listeners.delete(target);
    for (const observer of observers ?? []) {
      observer.unobserve(target);
    }
  };
}
