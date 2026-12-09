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

function canHavePreviewBody({ ok, status }: Response): boolean {
  return ok && status !== 204 && status !== 205;
}

function hasUnusablePreviewSize(headers: Headers): boolean {
  const length = headers.get('content-length');
  if (length === null) {
    return false;
  }
  const size = Number(length);
  return size === 0 || size > maxPreviewBytes;
}

function readPreviewType(response: Response): string | undefined {
  if (!canHavePreviewBody(response) || hasUnusablePreviewSize(response.headers)) {
    return;
  }
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
}

export async function hasPreviewHeaders(url: URL, signal: AbortSignal): Promise<boolean> {
  const response = await requestPreview(url, 'HEAD', signal);
  const type = readPreviewType(response);
  return type !== undefined && rasterPreviewPreparers.has(type);
}

function imageFormatsForResponse(response: Response) {
  const type = readPreviewType(response);
  if (type === undefined) {
    return;
  }
  if (type === '' || type === 'application/octet-stream') {
    return rasterPreviewPreparers;
  }
  const prepare = rasterPreviewPreparers.get(type);
  if (prepare) {
    return [[type, prepare]] as const;
  }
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
        break;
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
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function fetchPreviewImage(url: URL, signal: AbortSignal): Promise<Blob> {
  const response = await requestPreview(url, 'GET', signal);
  const body = response.body;
  const formats = imageFormatsForResponse(response);
  if (!body || !formats) {
    void body?.cancel().catch(() => {});
    throw new Error('Preview image unavailable');
  }

  const bytes = await readPreviewBytes(body);
  for (const [type, prepare] of formats) {
    const preview = prepare(bytes);
    if (preview) {
      return new Blob([preview], { type });
    }
  }
  throw new Error('Unsupported or oversized preview image');
}
