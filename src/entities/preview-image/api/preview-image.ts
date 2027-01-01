import { PreviewImageError } from './preview-error';
import type { PreviewImageFailure } from './preview-error';
import { maxPreviewBytes } from './raster-budget';

const previewImageTypes = new Set([
  'image/apng',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

// Apply the same checks to HTTP metadata and the worker's structured-cloned Blob.
export function previewPayloadFailure(type: string, size: number): PreviewImageFailure | undefined {
  const hasGenericType = type === '' || type === 'application/octet-stream';
  if (!hasGenericType && !previewImageTypes.has(type)) {
    return 'unsupported';
  }
  if (size === 0) {
    return 'unavailable';
  }
  if (size > maxPreviewBytes) {
    return 'tooLarge';
  }
}

// A request failure alone cannot tell us whether CORS prevented access.
export class PreviewTransferError extends Error {
  constructor(
    readonly phase: 'request' | 'image-body',
    cause: TypeError,
  ) {
    super('Preview transfer failed', { cause });
  }
}

async function requestPreview(
  url: URL,
  method: 'GET' | 'HEAD',
  signal: AbortSignal,
): Promise<Response> {
  try {
    const response = await fetch(url.href, {
      method,
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });
    return response;
  } catch (error) {
    if (error instanceof TypeError && !signal.aborted) {
      throw new PreviewTransferError('request', error);
    }
    throw error;
  }
}

function readPreviewHeaders(response: Response) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
  const declaredSize = Number(response.headers.get('content-length') ?? Number.NaN);
  const hasContent = response.ok && response.status !== 204 && response.status !== 205;
  const failure: PreviewImageFailure | undefined = hasContent
    ? previewPayloadFailure(type, declaredSize)
    : 'unavailable';
  return { type, failure };
}

export async function hasPreviewHeaders(url: URL, signal: AbortSignal): Promise<boolean> {
  const response = await requestPreview(url, 'HEAD', signal);
  const { type, failure } = readPreviewHeaders(response);
  return !failure && previewImageTypes.has(type);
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
  const { type, failure } = readPreviewHeaders(response);
  if (!body || failure) {
    if (body) {
      void cancelDownload(body);
    }
    throw new PreviewImageError(failure ?? 'unavailable');
  }

  try {
    return await readImageBody(body, type);
  } catch (error) {
    if (error instanceof TypeError && !signal.aborted && previewImageTypes.has(type)) {
      throw new PreviewTransferError('image-body', error);
    }
    throw error;
  }
}

async function readImageBody(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  type: string,
): Promise<Blob> {
  const chunks: BlobPart[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxPreviewBytes) {
      throw new PreviewImageError('tooLarge');
    }
    chunks.push(chunk);
  }
  if (size === 0) {
    throw new PreviewImageError('unavailable');
  }
  return new Blob(chunks, { type });
}
