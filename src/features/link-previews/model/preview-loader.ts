import {
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  maxPreviewPixels,
  prioritizePreviewTask,
  runPreviewTask,
} from '@/entities/preview-image';
import type { ImagePreviewRequest, PreviewRequest } from './preview-policy';

const timeoutMs = 8_000;

export interface PreviewSize {
  width: number;
  height: number;
}

export type PreviewResult =
  | { kind: 'consent' }
  | { kind: 'ready'; request: ImagePreviewRequest; objectUrl: string; size: PreviewSize };

interface SharedImage {
  readonly controller: AbortController;
  readonly result: Promise<PreviewResult | undefined>;
  readers: number;
}

// One queue slot and one Blob URL per transport and URL while any reader needs the image.
const images = new Map<string, SharedImage>();

function imageSize(image: HTMLImageElement): PreviewSize | undefined {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const pixels = width * height;
  if (pixels > 0 && pixels <= maxPreviewPixels) {
    return { width, height };
  }
}

async function decodeSize(
  objectUrl: string,
  signal: AbortSignal,
): Promise<PreviewSize | undefined> {
  const decoder = new Image();
  const loaded = Promise.withResolvers<void>();
  decoder.onload = () => loaded.resolve();
  decoder.onerror = () => loaded.reject(new Error('Invalid preview image'));
  const cancel = () => {
    decoder.removeAttribute('src');
    loaded.reject(signal.reason);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    // A detached image exposes intrinsic dimensions before we ask Chrome to decode the pixels.
    decoder.src = objectUrl;
    await loaded.promise;
    signal.throwIfAborted();
    if (!imageSize(decoder)) {
      return;
    }
    await decoder.decode();
    return imageSize(decoder);
  } finally {
    signal.removeEventListener('abort', cancel);
    decoder.onload = null;
    decoder.onerror = null;
    decoder.removeAttribute('src');
  }
}

async function loadPreview(
  request: PreviewRequest,
  url: URL,
  lifetime: AbortSignal,
): Promise<PreviewResult | undefined> {
  // Start the deadline only after a queue slot opens. It must not expire a displayed URL.
  lifetime.throwIfAborted();
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeoutMs)]);
  if (request === 'headers') {
    const offersPreview = await hasPreviewHeaders(url, signal);
    if (offersPreview) {
      return { kind: 'consent' };
    }
    return;
  }
  let blob: Blob;
  if (request === 'background-image') {
    blob = await fetchBackgroundPreview(url, signal);
  } else {
    blob = await fetchPreviewImage(url, signal);
  }
  signal.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  lifetime.addEventListener('abort', () => URL.revokeObjectURL(objectUrl), { once: true });
  const size = await decodeSize(objectUrl, signal);
  signal.throwIfAborted();
  if (size) {
    return { kind: 'ready', request, objectUrl, size };
  }
}

// Each link checks its own permissions before calling. Aborting a link releases only its share.
export async function readPreview(
  request: PreviewRequest,
  url: URL,
  signal: AbortSignal,
  urgent = false,
): Promise<PreviewResult | undefined> {
  signal.throwIfAborted();
  if (request === 'headers') {
    return runPreviewTask(signal, () => loadPreview(request, url, signal), urgent);
  }

  const key = request + ':' + url.href;
  const image = images.getOrInsertComputed(key, () => {
    const controller = new AbortController();
    const load = () => loadPreview(request, url, controller.signal);
    const result = runPreviewTask(controller.signal, load);
    return { controller, result, readers: 0 };
  });
  if (urgent) {
    prioritizePreviewTask(image.controller.signal);
  }
  image.readers++;
  const reader = Promise.withResolvers<PreviewResult | undefined>();
  const release = () => {
    image.readers--;
    if (!image.readers) {
      images.delete(key);
      image.controller.abort();
    }
  };
  const cancel = () => {
    release();
    reader.reject(signal.reason);
  };
  signal.addEventListener('abort', cancel, { once: true });
  void image.result.then(reader.resolve, reader.reject);
  let result: PreviewResult | undefined;
  try {
    result = await reader.promise;
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!signal.aborted) {
      if (result) {
        signal.addEventListener('abort', release, { once: true });
      } else {
        release();
      }
    }
  }
}
