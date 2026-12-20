import { isRecord } from '@/shared/lib/validation';
import { backgroundPreviewTarget } from '../model/background-site';
import type { BackgroundPreviewTarget } from '../model/background-site';
import { runPreviewTask } from '../model/preview-queue';
import { fetchPreviewImage, isAllowedPreviewContentType } from './preview-image';
import { maxPreviewBytes } from './raster-budget';

const portName = 'boo-image-preview';

export async function fetchBackgroundPreview(url: URL, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const port = chrome.runtime.connect({ name: portName });
  // A port reports completion through events. Closing it also cancels the worker's fetch.
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const onAbort = () => reject(signal.reason);
  try {
    signal.addEventListener('abort', onAbort, { once: true });
    port.onMessage.addListener(resolve);
    port.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message ?? 'Image preview connection closed';
      reject(new Error(message));
    });
    port.postMessage(url.href);
  } catch (error) {
    reject(error);
  }
  let reply: unknown;
  try {
    reply = await promise;
  } finally {
    signal.removeEventListener('abort', onAbort);
    port.disconnect();
  }
  signal.throwIfAborted();
  if (!(reply instanceof Blob) || !isAllowedPreviewContentType(reply.type)) {
    throw new Error('Background preview image unavailable');
  }
  if (reply.size === 0 || reply.size > maxPreviewBytes) {
    throw new Error('Invalid background preview image size');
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
      const target = backgroundPreviewTarget(value);
      if (!target) {
        port.disconnect();
        return;
      }
      // The content script closes the port when the row leaves view or its request times out.
      try {
        const image = await runPreviewTask(signal, () =>
          loadGrantedPreview(target, isApproved, signal),
        );
        signal.throwIfAborted();
        port.postMessage(image);
      } catch {
        port.disconnect();
      }
    }
  });
}
