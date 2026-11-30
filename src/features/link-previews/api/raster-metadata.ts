export const maxPreviewPixels = 16_000_000;
const maxAnimationPixels = 64_000_000;
const maxFrames = 512;

function fitsBudget(width: number, height: number, frames = 1): boolean {
  const pixels = width * height;
  return (
    width > 0 &&
    height > 0 &&
    frames > 0 &&
    frames <= maxFrames &&
    pixels <= maxPreviewPixels &&
    pixels * frames <= maxAnimationPixels
  );
}

function matches(view: DataView, offset: number, expected: string): boolean {
  if (offset + expected.length > view.byteLength) {
    return false;
  }
  for (let index = 0; index < expected.length; index++) {
    if (view.getUint8(offset + index) !== expected.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function pngFits(view: DataView): boolean {
  if (
    view.byteLength < 33 ||
    !matches(view, 0, '\x89PNG\r\n\x1a\n') ||
    view.getUint32(8) !== 13 ||
    !matches(view, 12, 'IHDR')
  ) {
    return false;
  }
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!fitsBudget(width, height)) {
    return false;
  }

  let declaredFrames = 0;
  let frames = 0;
  let hasPixels = false;
  for (let offset = 33; offset + 12 <= view.byteLength;) {
    const length = view.getUint32(offset);
    const data = offset + 8;
    const end = data + length + 4; // CRC follows the chunk data.
    if (end > view.byteLength || matches(view, offset + 4, 'IHDR')) {
      return false;
    }
    if (matches(view, offset + 4, 'acTL')) {
      if (length !== 8 || declaredFrames || hasPixels) {
        return false;
      }
      declaredFrames = view.getUint32(data);
      if (!declaredFrames || !fitsBudget(width, height, declaredFrames + 1)) {
        return false;
      }
    }
    if (matches(view, offset + 4, 'fcTL')) {
      frames++;
      if (length !== 26 || frames > declaredFrames) {
        return false;
      }
      const frameWidth = view.getUint32(data + 4);
      const frameHeight = view.getUint32(data + 8);
      const x = view.getUint32(data + 12);
      const y = view.getUint32(data + 16);
      if (!frameWidth || !frameHeight || x + frameWidth > width || y + frameHeight > height) {
        return false;
      }
    }
    if (matches(view, offset + 4, 'IDAT')) {
      hasPixels = true;
    }
    if (matches(view, offset + 4, 'IEND')) {
      return hasPixels && length === 0 && frames === declaredFrames && end === view.byteLength;
    }
    offset = end;
  }
  return false;
}

function gifPaletteBytes(packed: number): number {
  if (packed & 0x80) {
    return 3 * 2 ** ((packed & 7) + 1);
  }
  return 0;
}

// Both image data and extension data use zero-terminated lists of sub-blocks.
function skipGifSubBlocks(view: DataView, offset: number): number {
  while (offset < view.byteLength) {
    const length = view.getUint8(offset++);
    if (length === 0) {
      return offset;
    }
    offset += length;
  }
  return view.byteLength;
}

function gifFits(view: DataView): boolean {
  if (view.byteLength < 13 || (!matches(view, 0, 'GIF87a') && !matches(view, 0, 'GIF89a'))) {
    return false;
  }
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  let offset = 13 + gifPaletteBytes(view.getUint8(10));
  let frames = 0;
  while (offset < view.byteLength) {
    const marker = view.getUint8(offset++);
    if (marker === 0x3b) {
      return frames > 0 && offset === view.byteLength;
    }
    if (marker === 0x21) {
      offset = skipGifSubBlocks(view, offset + 1);
      continue;
    }
    if (marker !== 0x2c || offset + 9 > view.byteLength) {
      return false;
    }
    const x = view.getUint16(offset, true);
    const y = view.getUint16(offset + 2, true);
    const frameWidth = view.getUint16(offset + 4, true);
    const frameHeight = view.getUint16(offset + 6, true);
    frames++;
    if (
      !fitsBudget(width, height, frames) ||
      !frameWidth ||
      !frameHeight ||
      x + frameWidth > width ||
      y + frameHeight > height
    ) {
      return false;
    }
    offset = skipGifSubBlocks(view, offset + 10 + gifPaletteBytes(view.getUint8(offset + 8)));
  }
  return false;
}

const jpegFrameMarkers = new Set([0xc0, 0xc1, 0xc2]);

function jpegFits(view: DataView): boolean {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) {
    return false;
  }
  let hasFrame = false;
  for (let offset = 2; offset + 3 < view.byteLength;) {
    if (view.getUint8(offset++) !== 0xff) {
      return false;
    }
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) {
      offset++;
    }
    if (offset + 3 > view.byteLength) {
      return false;
    }
    const marker = view.getUint8(offset++);
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > view.byteLength) {
      return false;
    }
    if (marker === 0xda) {
      // Entropy-coded image data follows the first Start of Scan.
      return hasFrame;
    }
    if (marker === 0xe2 && length >= 6 && matches(view, offset + 2, 'MPF\0')) {
      return false; // A multi-picture JPEG can include a secondary codestream.
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc;
    if (isFrame) {
      if (
        !jpegFrameMarkers.has(marker) ||
        hasFrame ||
        length < 8 ||
        !fitsBudget(view.getUint16(offset + 5), view.getUint16(offset + 3))
      ) {
        return false;
      }
      hasFrame = true;
    }
    offset += length;
  }
  return false;
}

const bmpInfoHeaderSizes = new Set([40, 52, 56, 64, 108, 124]);

function bmpFits(view: DataView): boolean {
  if (view.byteLength < 26 || !matches(view, 0, 'BM')) {
    return false;
  }
  const headerSize = view.getUint32(14, true);
  if (headerSize === 12) {
    return fitsBudget(view.getUint16(18, true), view.getUint16(20, true));
  }
  if (!bmpInfoHeaderSizes.has(headerSize) || 14 + headerSize > view.byteLength) {
    return false;
  }
  const compression = view.getUint32(30, true);
  return (
    compression !== 4 &&
    compression !== 5 && // Embedded JPEG or PNG has its own dimensions.
    fitsBudget(view.getInt32(18, true), Math.abs(view.getInt32(22, true)))
  );
}

function uint24le(view: DataView, offset: number): number {
  return view.getUint16(offset, true) + view.getUint8(offset + 2) * 65_536;
}

interface RiffChunk {
  offset: number;
  data: number;
  length: number;
}

function* riffChunks(view: DataView, start: number, end: number): Generator<RiffChunk, void> {
  for (let offset = start; offset < end;) {
    const data = offset + 8;
    if (data > end) {
      throw new Error('Incomplete WebP chunk header');
    }
    const length = view.getUint32(offset + 4, true);
    const next = data + length + (length & 1);
    if (next > end) {
      throw new Error('Incomplete WebP chunk data');
    }
    yield { offset, data, length };
    offset = next;
  }
}

function webpPayloadSize(view: DataView, chunk: RiffChunk): [number, number] | undefined {
  const { offset, data, length } = chunk;
  if (matches(view, offset, 'VP8 ') && length >= 10) {
    if (view.getUint8(data) & 1 || !matches(view, data + 3, '\x9d\x01\x2a')) {
      return;
    }
    return [view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff];
  }
  if (matches(view, offset, 'VP8L') && length >= 5 && view.getUint8(data) === 0x2f) {
    const bits = view.getUint32(data + 1, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
}

function isWebpPayload(view: DataView, offset: number): boolean {
  return matches(view, offset, 'VP8 ') || matches(view, offset, 'VP8L');
}

function webpFrameFits(
  view: DataView,
  { data, length }: RiffChunk,
  width: number,
  height: number,
): boolean {
  if (length < 16) {
    return false;
  }
  const x = uint24le(view, data) * 2;
  const y = uint24le(view, data + 3) * 2;
  const frameWidth = uint24le(view, data + 6) + 1;
  const frameHeight = uint24le(view, data + 9) + 1;
  if (x + frameWidth > width || y + frameHeight > height) {
    return false;
  }
  let hasPixels = false;
  for (const chunk of riffChunks(view, data + 16, data + length)) {
    if (isWebpPayload(view, chunk.offset)) {
      const size = webpPayloadSize(view, chunk);
      if (hasPixels || size?.[0] !== frameWidth || size[1] !== frameHeight) {
        return false;
      }
      hasPixels = true;
    }
  }
  return hasPixels;
}

function webpFits(view: DataView): boolean {
  if (
    view.byteLength < 20 ||
    !matches(view, 0, 'RIFF') ||
    !matches(view, 8, 'WEBP') ||
    view.getUint32(4, true) + 8 !== view.byteLength
  ) {
    return false;
  }
  const chunks = riffChunks(view, 12, view.byteLength);
  const { value: header, done } = chunks.next();
  if (done) {
    return false;
  }
  if (isWebpPayload(view, header.offset)) {
    const size = webpPayloadSize(view, header);
    return size !== undefined && fitsBudget(...size) && chunks.next().done === true;
  }
  if (!matches(view, header.offset, 'VP8X') || header.length !== 10) {
    return false;
  }
  const animated = (view.getUint8(header.data) & 2) !== 0;
  const width = uint24le(view, header.data + 4) + 1;
  const height = uint24le(view, header.data + 7) + 1;
  if (!fitsBudget(width, height)) {
    return false;
  }
  let frames = 0;
  for (const chunk of chunks) {
    if (isWebpPayload(view, chunk.offset)) {
      const size = webpPayloadSize(view, chunk);
      if (animated || frames || size?.[0] !== width || size[1] !== height) {
        return false;
      }
      frames++;
    } else if (matches(view, chunk.offset, 'ANMF')) {
      frames++;
      if (
        !animated ||
        !fitsBudget(width, height, frames) ||
        !webpFrameFits(view, chunk, width, height)
      ) {
        return false;
      }
    } else if (matches(view, chunk.offset, 'VP8X')) {
      return false;
    }
  }
  return frames > 0;
}

export const rasterMetadataChecks: ReadonlyMap<string, (view: DataView) => boolean> = new Map([
  ['image/apng', pngFits],
  ['image/bmp', bmpFits],
  ['image/gif', gifFits],
  ['image/jpeg', jpegFits],
  ['image/png', pngFits],
  ['image/webp', webpFits],
]);
