const maxRunning = 3;

const waiting: (() => void)[] = [];
let running = 0;

function startWaiting(): void {
  while (running < maxRunning && waiting.length) {
    waiting.shift()?.();
  }
}

export interface QueuedPreviewTask<T> {
  readonly result: Promise<T>;
  /** Move this task to the front if it is still waiting for a slot. */
  prioritize(): void;
}

/**
 * Header checks and image loads share three slots. Cancelling a waiting task drops it
 * immediately. A running task handles cancellation itself and holds its slot until it settles.
 */
export function queuePreviewTask<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
): QueuedPreviewTask<T> {
  const slot = Promise.withResolvers<void>();

  function start(): void {
    signal.removeEventListener('abort', drop);
    running++;
    slot.resolve();
  }

  function drop(): void {
    const index = waiting.indexOf(start);
    if (index >= 0) {
      waiting.splice(index, 1);
    }
    slot.reject(signal.reason);
  }

  function prioritize(): void {
    const index = waiting.indexOf(start);
    if (index > 0) {
      waiting.splice(index, 1);
      waiting.unshift(start);
    }
  }

  async function run(): Promise<T> {
    signal.throwIfAborted();
    signal.addEventListener('abort', drop, { once: true });
    waiting.push(start);
    startWaiting();
    await slot.promise;
    try {
      return await task();
    } finally {
      running--;
      startWaiting();
    }
  }

  return { result: run(), prioritize };
}

// Standalone requests know their priority up front.
export function runPreviewTask<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
  urgent = false,
): Promise<T> {
  const queued = queuePreviewTask(signal, task);
  if (urgent) {
    queued.prioritize();
  }
  return queued.result;
}
