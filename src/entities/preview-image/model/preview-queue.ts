const maxRunning = 3;

const waiting: { signal: AbortSignal; start: () => void }[] = [];
let running = 0;

function startWaiting(): void {
  while (running < maxRunning && waiting.length) {
    waiting.shift()?.start();
  }
}

function waitForSlot(signal: AbortSignal, urgent: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const start = () => {
      signal.removeEventListener('abort', drop);
      running++;
      resolve();
    };
    const entry = { signal, start };
    const drop = () => {
      const index = waiting.indexOf(entry);
      if (index >= 0) {
        waiting.splice(index, 1);
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', drop, { once: true });
    if (urgent) {
      waiting.unshift(entry);
    } else {
      waiting.push(entry);
    }
    startWaiting();
  });
}

// A manual selection can join an automatic download after it was queued.
export function prioritizePreviewTask(signal: AbortSignal): void {
  const index = waiting.findIndex((entry) => entry.signal === signal);
  if (index > 0) {
    const [entry] = waiting.splice(index, 1);
    waiting.unshift(entry);
  }
}

/**
 * Runs `task` once fewer than three preview tasks are running, so a burst of visible previews
 * downloads and decodes a few images at a time. Waiting tasks start in order. An `urgent` task,
 * such as the user's choice, starts before them. Aborting `signal` before the start drops the
 * task and rejects with the abort reason. A started task must stop on `signal` itself. Its slot
 * becomes free when its promise settles.
 */
export async function runPreviewTask<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
  urgent = false,
): Promise<T> {
  await waitForSlot(signal, urgent);
  try {
    return await task();
  } finally {
    running--;
    startWaiting();
  }
}
