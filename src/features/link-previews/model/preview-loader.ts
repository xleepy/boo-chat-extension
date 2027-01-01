import {
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  maxPreviewPixels,
  PreviewImageError,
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
  blob: Blob;
  objectUrl: string;
  size: PreviewSize;
}

export type CachedPreview = Pick<ReadyPreview, 'blob' | 'size'>;

type PreviewResult = { kind: 'consent' } | ReadyPreview;

interface SharedImage {
  source: ReadyPreview | QueuedPreviewTask<ReadyPreview>;
  readers: number;
  dispose(): void;
}

// A returning row can have validated bytes while a newer download of the same URL is pending.
const images = new Map<string, Set<SharedImage>>();

function imageSize(image: HTMLImageElement): PreviewSize {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const pixels = width * height;
  if (pixels > maxPreviewPixels) {
    throw new PreviewImageError('tooManyPixels');
  }
  if (!pixels) {
    throw new PreviewImageError('invalid');
  }
  return { width, height };
}

async function decodeSize(objectUrl: string, signal: AbortSignal): Promise<PreviewSize> {
  const decoder = new Image();
  const loaded = Promise.withResolvers<void>();
  decoder.onload = () => loaded.resolve();
  decoder.onerror = () => loaded.reject(new PreviewImageError('invalid'));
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
    imageSize(decoder);
    await decoder.decode();
    signal.throwIfAborted();
    return imageSize(decoder);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === 'EncodingError') {
      throw new PreviewImageError('invalid');
    }
    throw error;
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

function createImageUrl(blob: Blob, lifetime: AbortSignal): string {
  const objectUrl = URL.createObjectURL(blob);
  lifetime.addEventListener('abort', () => URL.revokeObjectURL(objectUrl), { once: true });
  return objectUrl;
}

async function loadImage(
  request: ImagePreviewRequest,
  url: URL,
  imageSignal: AbortSignal,
): Promise<ReadyPreview> {
  const signal = downloadSignal(imageSignal);
  let blob: Blob;
  if (request === 'background-image') {
    blob = await fetchBackgroundPreview(url, signal);
  } else {
    blob = await fetchPreviewImage(url, signal);
  }
  signal.throwIfAborted();
  const objectUrl = createImageUrl(blob, imageSignal);
  const size = await decodeSize(objectUrl, signal);
  signal.throwIfAborted();
  return { kind: 'ready', request, blob, objectUrl, size };
}

function getSharedImage(
  request: ImagePreviewRequest,
  url: URL,
  cached?: CachedPreview,
): SharedImage {
  const key = request + ':' + url.href;
  const active = images.getOrInsertComputed(key, () => new Set<SharedImage>());
  let pending: SharedImage | undefined;
  for (const image of active) {
    if ('result' in image.source) {
      pending = image;
    } else if (!cached || image.source.blob === cached.blob) {
      return image;
    }
  }
  if (pending && !cached) {
    return pending;
  }

  const controller = new AbortController();
  const { signal } = controller;
  const image: SharedImage = {
    source: cached
      ? {
          kind: 'ready',
          request,
          blob: cached.blob,
          size: cached.size,
          objectUrl: createImageUrl(cached.blob, signal),
        }
      : queuePreviewTask(signal, () => loadImage(request, url, signal)),
    readers: 0,
    dispose() {
      active.delete(image);
      if (active.size === 0) {
        images.delete(key);
      }
      controller.abort();
    },
  };
  active.add(image);
  return image;
}

async function subscribeToImage(
  image: SharedImage,
  readerSignal: AbortSignal,
): Promise<ReadyPreview> {
  image.readers++;

  function release(): void {
    image.readers--;
    if (image.readers === 0) {
      image.dispose();
    }
  }

  // Release synchronously on abort, even if the decoder has not settled yet.
  readerSignal.addEventListener('abort', release, { once: true });
  if ('kind' in image.source) {
    return image.source;
  }
  const reader = Promise.withResolvers<ReadyPreview>();
  const cancel = () => reader.reject(readerSignal.reason);
  readerSignal.addEventListener('abort', cancel, { once: true });
  void image.source.result.then(reader.resolve, reader.reject);
  let result: ReadyPreview | undefined;
  try {
    result = await reader.promise;
    readerSignal.throwIfAborted();
    // Later readers can now match this exact Blob, including after scrolling.
    image.source = result;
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
  { urgent = false, cached }: { urgent?: boolean; cached?: CachedPreview } = {},
): Promise<PreviewResult | undefined> {
  readerSignal.throwIfAborted();
  if (request === 'headers') {
    const check = () => hasPreviewHeaders(url, downloadSignal(readerSignal));
    const offersPreview = await runPreviewTask(readerSignal, check, urgent);
    return offersPreview ? { kind: 'consent' } : undefined;
  }

  const image = getSharedImage(request, url, cached);
  if (urgent && 'result' in image.source) {
    image.source.prioritize();
  }
  return subscribeToImage(image, readerSignal);
}
