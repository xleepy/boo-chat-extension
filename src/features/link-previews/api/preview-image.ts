import { maxPreviewBytes } from './raster-budget';
import { rasterPreviewPreparers } from './raster-metadata';

function requestPreview(url: URL, method: 'GET' | 'HEAD', signal: AbortSignal): Promise<Response> {
  return fetch(url.href, {
    method,
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  });
}

function readPreviewHeaders(response: Response) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
  const length = response.headers.get('content-length');
  const size = Number(length);
  const preparePreview = rasterPreviewPreparers.get(type);
  const hasNoContent =
    response.status === 204 || response.status === 205 || (length !== null && size === 0);
  if (!response.ok || hasNoContent || !preparePreview || size > maxPreviewBytes) {
    return;
  }
  return { type, preparePreview };
}

export async function hasPreviewHeaders(url: URL, signal: AbortSignal): Promise<boolean> {
  const response = await requestPreview(url, 'HEAD', signal);
  return readPreviewHeaders(response) !== undefined;
}

export async function fetchPreviewImage(url: URL, signal: AbortSignal): Promise<Blob> {
  const response = await requestPreview(url, 'GET', signal);
  const headers = readPreviewHeaders(response);
  if (!response.body || !headers) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Preview image unavailable');
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        const preview = headers.preparePreview(bytes);
        if (!preview) {
          throw new Error('Unsupported or oversized preview image');
        }
        return new Blob([preview], { type: headers.type });
      }
      total += value.byteLength;
      if (total > maxPreviewBytes) {
        throw new Error('Preview image too large');
      }
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
