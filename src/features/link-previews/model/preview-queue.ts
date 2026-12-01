const maxRunning = 3;

const waiting: { start(): void }[] = [];
let running = 0;

function startWaiting(): void {
  while (running < maxRunning && waiting.length) {
    waiting.shift()?.start();
  }
}

/**
 * Runs `task` once fewer than three preview tasks are running, so a burst of visible previews
 * downloads and decodes a few images at a time. Waiting tasks start in order. An `urgent` task,
 * such as the user's choice, starts before them. Aborting `signal` before the start drops the
 * task and rejects with the abort reason. A started task must stop on `signal` itself. Its slot
 * becomes free when its promise settles.
 */
export function runPreviewTask<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
  urgent = false,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const entry = {
      start() {
        signal.removeEventListener('abort', drop);
        running++;
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            running--;
            startWaiting();
          });
      },
    };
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
