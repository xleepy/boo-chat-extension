import {
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  maxPreviewPixels,
} from '@/entities/preview-image';
import type { ImagePreviewRequest, PreviewRequest } from './preview-policy';

export interface PreviewSize {
  width: number;
  height: number;
}

export type PreviewResult =
  | { kind: 'consent' }
  | { kind: 'ready'; request: ImagePreviewRequest; objectUrl: string; size: PreviewSize };

async function decodeSize(
  objectUrl: string,
  signal: AbortSignal,
): Promise<PreviewSize | undefined> {
  const decoder = new Image();
  const stop = () => decoder.removeAttribute('src');
  signal.addEventListener('abort', stop, { once: true });
  try {
    decoder.src = objectUrl;
    await decoder.decode();
    const width = decoder.naturalWidth;
    const height = decoder.naturalHeight;
    const pixels = width * height;
    if (pixels > 0 && pixels <= maxPreviewPixels) {
      return { width, height };
    }
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}

// The signal owns the image through decoding and display. Abort it when discarding the preview.
export async function readPreview(
  request: PreviewRequest,
  url: URL,
  signal: AbortSignal,
): Promise<PreviewResult | undefined> {
  signal.throwIfAborted();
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
  signal.addEventListener('abort', () => URL.revokeObjectURL(objectUrl), { once: true });
  const size = await decodeSize(objectUrl, signal);
  signal.throwIfAborted();
  if (size) {
    return { kind: 'ready', request, objectUrl, size };
  }
}
