import { isRecord } from '@/shared/lib/validation';
import { backgroundPreviewTarget } from '../model/background-site';
import type { BackgroundPreviewTarget } from '../model/background-site';
import { runPreviewTask } from '../model/preview-queue';
import { fetchPreviewImage } from './preview-image';
import { maxPreviewBytes } from './raster-budget';
import { rasterPreviewPreparers } from './raster-metadata';

const portName = 'boo-image-preview';
const maxEncodedLength = Math.ceil(maxPreviewBytes / 3) * 4;

interface PreviewImageMessage {
  readonly type: string;
  readonly base64: string;
}

async function encodePreview(blob: Blob): Promise<PreviewImageMessage> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return { type: blob.type, base64: btoa(parts.join('')) };
}

function decodePreview(reply: unknown): Blob {
  if (
    !isRecord(reply) ||
    typeof reply.type !== 'string' ||
    !rasterPreviewPreparers.has(reply.type) ||
    typeof reply.base64 !== 'string' ||
    reply.base64.length > maxEncodedLength
  ) {
    throw new Error('Background preview image unavailable');
  }
  const binary = atob(reply.base64);
  if (!binary.length || binary.length > maxPreviewBytes) {
    throw new Error('Invalid background preview image size');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: reply.type });
}

export async function fetchBackgroundPreview(url: URL, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const port = chrome.runtime.connect({ name: portName });
  let onAbort: (() => void) | undefined;
  try {
    // A port reports completion through events. Closing it also cancels the worker's fetch.
    const reply = await new Promise<unknown>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      port.onMessage.addListener(resolve);
      port.onDisconnect.addListener(() => {
        const message = chrome.runtime.lastError?.message ?? 'Image preview connection closed';
        reject(new Error(message));
      });
      port.postMessage(url.href);
    });
    signal.throwIfAborted();
    return decodePreview(reply);
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
    port.disconnect();
  }
}

export async function requestBackgroundPreviewAccess(url: URL): Promise<boolean> {
  const reply: unknown = await chrome.runtime.sendMessage({
    type: 'request-preview-access',
    url: url.href,
  });
  return isRecord(reply) && reply.ok === true && reply.value === true;
}

async function loadGrantedPreview(
  { url, permission }: BackgroundPreviewTarget,
  isApproved: (site: string) => Promise<boolean>,
  signal: AbortSignal,
): Promise<PreviewImageMessage> {
  const [approved, permitted] = await Promise.all([
    isApproved(url.origin),
    chrome.permissions.contains(permission),
  ]);
  signal.throwIfAborted();
  if (!approved || !permitted) {
    throw new Error('Image site access unavailable');
  }
  return encodePreview(await fetchPreviewImage(url, signal));
}

export function installBackgroundPreviewLoader(
  isApproved: (site: string) => Promise<boolean>,
): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (
      port.name !== portName ||
      port.sender?.id !== chrome.runtime.id ||
      port.sender.origin !== 'https://www.twitch.tv'
    ) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    port.onDisconnect.addListener(() => controller.abort());
    port.onMessage.addListener(request);

    function request(value: unknown): void {
      port.onMessage.removeListener(request);
      const target = backgroundPreviewTarget(value);
      if (!target) {
        port.disconnect();
        return;
      }
      // The content script closes the port when the row leaves view or its request times out.
      void runPreviewTask(signal, () => loadGrantedPreview(target, isApproved, signal))
        .then((image) => {
          signal.throwIfAborted();
          port.postMessage(image);
        })
        .catch(() => port.disconnect());
    }
  });
}
