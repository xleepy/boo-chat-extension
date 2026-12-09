const maxRunning = 3;

const waiting: (() => void)[] = [];
let running = 0;

function startWaiting(): void {
  while (running < maxRunning && waiting.length) {
    waiting.shift()?.();
  }
}

function runTask<T>(task: () => Promise<T>): Promise<T> {
  running++;
  return Promise.resolve()
    .then(task)
    .finally(() => {
      running--;
      startWaiting();
    });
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
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  if (running < maxRunning) {
    return runTask(task);
  }

  return new Promise<T>((resolve, reject) => {
    const start = () => {
      signal.removeEventListener('abort', drop);
      resolve(runTask(task));
    };
    const drop = () => {
      const index = waiting.indexOf(start);
      if (index >= 0) {
        waiting.splice(index, 1);
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', drop, { once: true });
    if (urgent) {
      waiting.unshift(start);
    } else {
      waiting.push(start);
    }
  });
}
