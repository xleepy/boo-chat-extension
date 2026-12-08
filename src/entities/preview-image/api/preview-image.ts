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

function readPreviewType(response: Response): string | undefined {
  const length = response.headers.get('content-length');
  const size = Number(length);
  const hasNoContent =
    response.status === 204 || response.status === 205 || (length !== null && size === 0);
  if (!response.ok || hasNoContent || size > maxPreviewBytes) {
    return;
  }
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
}

export async function hasPreviewHeaders(url: URL, signal: AbortSignal): Promise<boolean> {
  const response = await requestPreview(url, 'HEAD', signal);
  const type = readPreviewType(response);
  return type !== undefined && rasterPreviewPreparers.has(type);
}

async function readPreviewBytes(
  body: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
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
        return bytes;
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

export async function fetchPreviewImage(url: URL, signal: AbortSignal): Promise<Blob> {
  const response = await requestPreview(url, 'GET', signal);
  const type = readPreviewType(response);
  const noSpecificType = type === '' || type === 'application/octet-stream';
  const declaredFormat = rasterPreviewPreparers.get(type ?? '');
  if (!response.body || type === undefined || (!noSpecificType && !declaredFormat)) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Preview image unavailable');
  }

  const bytes = await readPreviewBytes(response.body);
  if (declaredFormat) {
    const preview = declaredFormat(bytes);
    if (preview) {
      return new Blob([preview], { type });
    }
  } else {
    for (const [imageType, prepare] of rasterPreviewPreparers) {
      const preview = prepare(bytes);
      if (preview) {
        return new Blob([preview], { type: imageType });
      }
    }
  }
  throw new Error('Unsupported or oversized preview image');
}
