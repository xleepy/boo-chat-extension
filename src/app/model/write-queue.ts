let pendingWrite: Promise<unknown> = Promise.resolve();

export function queueWrite<Result>(write: () => Promise<Result>): Promise<Result> {
  // Each caller receives its own error. A failed write must not block the next one.
  const operation = pendingWrite.then(write, write);
  pendingWrite = operation;
  return operation;
}
