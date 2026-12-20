import { maxPreviewBytes } from './raster-budget';

const previewImageTypes = new Set([
  'image/apng',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isAllowedPreviewContentType(type: string): boolean {
  const hasGenericType = type === '' || type === 'application/octet-stream';
  return hasGenericType || previewImageTypes.has(type);
}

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
  const declaredSize = Number(response.headers.get('content-length') ?? Number.NaN);
  const hasNoContent = response.status === 204 || response.status === 205;
  const isInvalidSize = declaredSize === 0 || declaredSize > maxPreviewBytes;
  if (!response.ok || hasNoContent || isInvalidSize) {
    return;
  }
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
}

export async function hasPreviewHeaders(url: URL, signal: AbortSignal): Promise<boolean> {
  const response = await requestPreview(url, 'HEAD', signal);
  const type = readPreviewType(response);
  return type !== undefined && previewImageTypes.has(type);
}

async function cancelDownload(body: ReadableStream): Promise<void> {
  try {
    await body.cancel();
  } catch {
    // A failed cancellation must not replace the original preview error.
  }
}

export async function fetchPreviewImage(url: URL, signal: AbortSignal): Promise<Blob> {
  const response = await requestPreview(url, 'GET', signal);
  const { body } = response;
  const type = readPreviewType(response);
  const isAllowedType = type !== undefined && isAllowedPreviewContentType(type);
  if (!body || !isAllowedType) {
    if (body) {
      void cancelDownload(body);
    }
    throw new Error('Preview image unavailable');
  }

  const chunks: BlobPart[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxPreviewBytes) {
      throw new Error('Preview image too large');
    }
    chunks.push(chunk);
  }
  if (size === 0) {
    throw new Error('Preview image unavailable');
  }
  return new Blob(chunks, { type });
}
