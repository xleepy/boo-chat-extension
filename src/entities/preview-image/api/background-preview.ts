import { isRecord } from '@/shared/lib/validation';
import { backgroundPreviewTarget } from '../model/background-site';
import type { BackgroundPreviewTarget } from '../model/background-site';
import { queuePreviewTask } from '../model/preview-queue';
import { failureReason, isPreviewImageFailure, PreviewImageError } from './preview-error';
import type { PreviewImageFailure } from './preview-error';
import { fetchPreviewImage, previewPayloadFailure } from './preview-image';

const portName = 'boo-image-preview';

export async function fetchBackgroundPreview(url: URL, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const port = chrome.runtime.connect({ name: portName });
  // A port reports completion through events. Closing it also cancels the worker's fetch.
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const onAbort = () => reject(signal.reason);
  const onPriorityChange = () => {
    try {
      port.postMessage('prioritize');
    } catch (error) {
      reject(error);
    }
  };
  try {
    signal.addEventListener('abort', onAbort, { once: true });
    port.onMessage.addListener(resolve);
    port.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message ?? 'Image preview connection closed';
      reject(new PreviewImageError('unavailable', { message }));
    });
    const urgent = signal instanceof TaskSignal && signal.priority === 'user-blocking';
    if (!urgent) {
      signal.addEventListener('prioritychange', onPriorityChange, { once: true });
    }
    port.postMessage({ url: url.href, urgent });
  } catch (error) {
    reject(error);
  }
  let reply: unknown;
  try {
    reply = await promise;
  } finally {
    signal.removeEventListener('abort', onAbort);
    signal.removeEventListener('prioritychange', onPriorityChange);
    port.disconnect();
  }
  signal.throwIfAborted();
  if (isPreviewImageFailure(reply)) {
    throw new PreviewImageError(reply);
  }
  if (!(reply instanceof Blob)) {
    throw new PreviewImageError('unavailable', { message: 'Background preview image unavailable' });
  }
  const failure = previewPayloadFailure(reply.type, reply.size);
  if (failure) {
    const message =
      failure === 'unsupported'
        ? 'Background preview image unavailable'
        : 'Invalid background preview image size';
    throw new PreviewImageError(failure, { message });
  }
  return reply;
}

export async function requestBackgroundPreviewAccess(url: URL): Promise<boolean> {
  const reply: unknown = await chrome.runtime.sendMessage({
    type: 'request-preview-access',
    url: url.href,
  });
  if (!isRecord(reply) || reply.ok !== true || typeof reply.value !== 'boolean') {
    throw new Error('Preview access could not be confirmed');
  }
  return reply.value;
}

async function loadGrantedPreview(
  { url, permission }: BackgroundPreviewTarget,
  isApproved: (site: string) => Promise<boolean>,
  signal: AbortSignal,
): Promise<Blob> {
  const [approved, permitted] = await Promise.all([
    isApproved(url.origin),
    chrome.permissions.contains(permission),
  ]);
  signal.throwIfAborted();
  if (!approved || !permitted) {
    throw new Error('Image site access unavailable');
  }
  return fetchPreviewImage(url, signal);
}

function isTwitchPreviewSender(sender: chrome.runtime.MessageSender | undefined): boolean {
  return sender?.id === chrome.runtime.id && sender.origin === 'https://www.twitch.tv';
}

export function installBackgroundPreviewLoader(
  isApproved: (site: string) => Promise<boolean>,
): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== portName || !isTwitchPreviewSender(port.sender)) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    port.onDisconnect.addListener(() => controller.abort());
    port.onMessage.addListener(request);

    async function request(value: unknown): Promise<void> {
      port.onMessage.removeListener(request);
      const target = isRecord(value) && backgroundPreviewTarget(value.url);
      if (!target || typeof value.urgent !== 'boolean') {
        port.disconnect();
        return;
      }
      const task = queuePreviewTask(signal, () => loadGrantedPreview(target, isApproved, signal));
      const promote = (message: unknown) => {
        if (message === 'prioritize') {
          task.prioritize();
        }
      };
      if (value.urgent) {
        task.prioritize();
      } else {
        port.onMessage.addListener(promote);
      }
      // Only a validated failure code may cross the port alongside successful Blob replies.
      let reply: Blob | PreviewImageFailure;
      try {
        reply = await task.result;
      } catch (error) {
        reply = failureReason(error);
      } finally {
        port.onMessage.removeListener(promote);
      }
      // The content script closes the port when the row leaves view or its request times out.
      if (signal.aborted) {
        return;
      }
      try {
        port.postMessage(reply);
      } catch {
        port.disconnect();
      }
    }
  });
}
