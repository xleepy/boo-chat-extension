import {
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  maxPreviewPixels,
  queuePreviewTask,
  runPreviewTask,
} from '@/entities/preview-image';
import type { QueuedPreviewTask } from '@/entities/preview-image';
import type { ImagePreviewRequest, PreviewRequest } from './preview-policy';

const timeoutMs = 8_000;

export interface PreviewSize {
  width: number;
  height: number;
}

export interface ReadyPreview {
  kind: 'ready';
  request: ImagePreviewRequest;
  objectUrl: string;
  size: PreviewSize;
}

type PreviewResult = { kind: 'consent' } | ReadyPreview;

interface SharedImage {
  readonly task: QueuedPreviewTask<ReadyPreview | undefined>;
  readers: number;
  dispose(): void;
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

// The deadline starts when a slot opens and must not expire an already displayed image.
function downloadSignal(lifetime: AbortSignal): AbortSignal {
  lifetime.throwIfAborted();
  return AbortSignal.any([lifetime, AbortSignal.timeout(timeoutMs)]);
}

async function loadImage(
  request: ImagePreviewRequest,
  url: URL,
  imageSignal: AbortSignal,
): Promise<ReadyPreview | undefined> {
  const signal = downloadSignal(imageSignal);
  let blob: Blob;
  if (request === 'background-image') {
    blob = await fetchBackgroundPreview(url, signal);
  } else {
    blob = await fetchPreviewImage(url, signal);
  }
  signal.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  imageSignal.addEventListener('abort', () => URL.revokeObjectURL(objectUrl), { once: true });
  const size = await decodeSize(objectUrl, signal);
  signal.throwIfAborted();
  if (size) {
    return { kind: 'ready', request, objectUrl, size };
  }
}

function getSharedImage(request: ImagePreviewRequest, url: URL): SharedImage {
  const key = request + ':' + url.href;
  return images.getOrInsertComputed(key, () => {
    const controller = new AbortController();
    const { signal } = controller;
    return {
      task: queuePreviewTask(signal, () => loadImage(request, url, signal)),
      readers: 0,
      dispose() {
        images.delete(key);
        controller.abort();
      },
    };
  });
}

async function subscribeToImage(
  image: SharedImage,
  readerSignal: AbortSignal,
): Promise<ReadyPreview | undefined> {
  image.readers++;
  const reader = Promise.withResolvers<ReadyPreview | undefined>();

  function release(): void {
    image.readers--;
    if (image.readers === 0) {
      image.dispose();
    }
  }

  // Release synchronously on abort, even if the decoder has not settled yet.
  const cancel = () => reader.reject(readerSignal.reason);
  readerSignal.addEventListener('abort', release, { once: true });
  readerSignal.addEventListener('abort', cancel, { once: true });
  void image.task.result.then(reader.resolve, reader.reject);
  let result: ReadyPreview | undefined;
  try {
    result = await reader.promise;
    readerSignal.throwIfAborted();
    return result;
  } finally {
    readerSignal.removeEventListener('abort', cancel);
    // A displayed image stays subscribed until the link is removed.
    if (!result && !readerSignal.aborted) {
      readerSignal.removeEventListener('abort', release);
      release();
    }
  }
}

// Each link checks its own permissions before calling. Only downloads share an image.
export async function readPreview(
  request: PreviewRequest,
  url: URL,
  readerSignal: AbortSignal,
  urgent = false,
): Promise<PreviewResult | undefined> {
  readerSignal.throwIfAborted();
  if (request === 'headers') {
    const check = () => hasPreviewHeaders(url, downloadSignal(readerSignal));
    const offersPreview = await runPreviewTask(readerSignal, check, urgent);
    return offersPreview ? { kind: 'consent' } : undefined;
  }

  const image = getSharedImage(request, url);
  if (urgent) {
    image.task.prioritize();
  }
  return subscribeToImage(image, readerSignal);
}
