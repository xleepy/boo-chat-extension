import { rasterMetadataChecks } from './raster-metadata';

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
  const checkMetadata = rasterMetadataChecks.get(type);
  if (!response.ok || !response.body || !checkMetadata || size > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Preview image unavailable');
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const image = new Blob(chunks, { type });
        if (!checkMetadata(new DataView(await image.arrayBuffer()))) {
          throw new Error('Unsupported or oversized preview image');
        }
        return image;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error('Preview image too large');
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
