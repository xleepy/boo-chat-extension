import { fitsBudget } from './raster-budget';

const startOfImage = 0xd8;
const endOfImage = 0xd9;
const startOfScan = 0xda;
const app1 = 0xe1;
const app2 = 0xe2;
const supportedFrames = new Set([0xc0, 0xc1, 0xc2]);

interface JpegSegment {
  marker: number;
  start: number;
  data: number;
  end: number;
}

function* jpegSegments(bytes: Uint8Array, view: DataView): Generator<JpegSegment> {
  let offset = 2;
  let inScan = false;
  while (offset < bytes.length) {
    if (inScan) {
      offset = bytes.indexOf(0xff, offset);
      if (offset === -1) {
        return;
      }
    }
    const start = offset;
    if (bytes[offset] !== 0xff) {
      return;
    }
    while (bytes[offset] === 0xff) {
      offset++;
    }
    const marker = bytes[offset++];
    // Byte stuffing and restart markers stay inside the scan.
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) {
      continue;
    }
    if (marker === endOfImage) {
      yield { marker, start, data: offset, end: offset };
      return;
    }
    const data = offset + 2;
    if (marker === startOfImage || marker === 0 || data > bytes.length) {
      return;
    }
    const length = view.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > bytes.length) {
      return;
    }
    yield { marker, start, data, end };
    offset = end;
    inScan = marker === startOfScan;
  }
}

function hasIdentifier(view: DataView, segment: JpegSegment, identifier: string): boolean {
  if (segment.data + identifier.length > segment.end) {
    return false;
  }
  for (let index = 0; index < identifier.length; index++) {
    if (view.getUint8(segment.data + index) !== identifier.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function primaryJpeg(bytes: Uint8Array, view: DataView): Uint8Array<ArrayBuffer> | undefined {
  const primary = new Uint8Array(bytes.length);
  let inputStart = 0;
  let outputEnd = 0;
  for (const segment of jpegSegments(bytes, view)) {
    // Keep orientation and color metadata. Omit the directories that can reference other images.
    const unneededApp1 = segment.marker === app1 && !hasIdentifier(view, segment, 'Exif\0\0');
    const unneededApp2 = segment.marker === app2 && !hasIdentifier(view, segment, 'ICC_PROFILE\0');
    if (unneededApp1 || unneededApp2) {
      primary.set(bytes.subarray(inputStart, segment.start), outputEnd);
      outputEnd += segment.start - inputStart;
      inputStart = segment.end;
    }
    if (segment.marker === endOfImage) {
      // An appended gain map starts after the primary image.
      primary.set(bytes.subarray(inputStart, segment.end), outputEnd);
      outputEnd += segment.end - inputStart;
      return primary.subarray(0, outputEnd);
    }
  }
}

export function prepareJpegPreview(
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) {
    return;
  }
  let hasFrame = false;
  let hasMultiPictureMetadata = false;
  for (const segment of jpegSegments(bytes, view)) {
    const { marker, data, end } = segment;
    if (marker === startOfScan) {
      if (!hasFrame) {
        return;
      }
      if (hasMultiPictureMetadata) {
        return primaryJpeg(bytes, view);
      }
      return bytes;
    }
    if (marker === app2 && hasIdentifier(view, segment, 'MPF\0')) {
      hasMultiPictureMetadata = true;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc;
    if (isFrame) {
      if (
        !supportedFrames.has(marker) ||
        hasFrame ||
        end - data < 6 ||
        !fitsBudget(view.getUint16(data + 3), view.getUint16(data + 1))
      ) {
        return;
      }
      hasFrame = true;
    }
  }
}
