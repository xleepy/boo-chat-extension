import { rasterPreviewPreparers } from './raster-metadata';

const maxBytes = 5 * 1024 * 1024;

export async function fetchPreviewImage(url: URL, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(url.href, {
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  });
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
  const size = Number(response.headers.get('content-length'));
  const preparePreview = rasterPreviewPreparers.get(type);
  if (!response.ok || !response.body || !preparePreview || size > maxBytes) {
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
        const preview = preparePreview(bytes);
        if (!preview) {
          throw new Error('Unsupported or oversized preview image');
        }
        return new Blob([preview], { type });
      }
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error('Preview image too large');
      }
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
