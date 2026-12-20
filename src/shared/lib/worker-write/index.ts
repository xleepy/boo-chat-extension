import { isRecord } from '../validation';

export type WriteResult = 'saved' | 'unconfirmed';

export class StorageWriteError extends Error {}

export async function writeLocalChanges(changes: Record<string, unknown>): Promise<void> {
  try {
    await chrome.storage.local.set(changes);
  } catch (cause) {
    throw new StorageWriteError('Storage write failed', { cause });
  }
}

async function requestWrite(message: Record<string, unknown>) {
  try {
    const reply: unknown = await chrome.runtime.sendMessage(message);
    if (isRecord(reply)) {
      return reply;
    }
  } catch {
    // A disconnected extension context can also throw before returning a promise.
  }
}

// A closed message channel can lose the reply after the worker commits a write.
// Storage can also lose its own acknowledgement. In either case, check once without retrying.
export async function sendWorkerWrite(
  message: Record<string, unknown>,
  isSaved: () => Promise<boolean>,
): Promise<WriteResult> {
  const reply = await requestWrite(message);
  if (reply?.ok === true) {
    return 'saved';
  }
  const failed = reply?.ok === false;
  if (failed && reply.error !== 'storage') {
    throw new Error('Worker rejected the write');
  }
  let confirmed: boolean;
  try {
    confirmed = await isSaved();
  } catch {
    return 'unconfirmed';
  }
  if (confirmed) {
    return 'saved';
  }
  if (failed) {
    throw new Error('Storage write failed');
  }
  return 'unconfirmed';
}
