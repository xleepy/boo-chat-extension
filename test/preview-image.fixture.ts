import { rasterMetadataChecks } from '../src/features/link-previews/api/raster-metadata';
import { previewUrl } from '../src/widgets/chat-messages/model/message-content';

// 4×4 BMP and two-frame APNG, GIF and WebP samples.
const samples = {
  'image/apng':
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAABAAAAAAAAAAAAAEAAgAAWWFSWQAAACJJREFUeJxjYGBg+A/G/0EUiAVk/IcIInGARD2I8b+B4T8AyHYT7S92iioAAAAaZmNUTAAAAAEAAAAEAAAAAQAAAAAAAAADAAEAAgAAwH0cmwAAABlmZEFUAAAAAnicY/jfwMDwn4Gh/v9/hv8AI+wF+wUP+F8AAAAASUVORK5CYII=',
  'image/bmp':
    'Qk1mAAAAAAAAADYAAAAoAAAABAAAAAQAAAABABgAAAAAADAAAAAAAAAAAAAAAAAAAAAAAAAAAAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8AAD8',
  'image/gif':
    'R0lGODlhBAAEAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAABAAEAAAICQABCBxIsCCAgAAh+QQBMgABACwAAAAABAAEAIEAAP8AAAAAAAAAAAAICQABCBxIsCCAgAA7',
  'image/webp':
    'UklGRg4BAABXRUJQVlA4WAoAAAACAAAAAwAAAwAAQU5JTQYAAAD/////AABBTk1GcAAAAAAAAAAAAAMAAAMAAPQBAAJWUDggWAAAAPABAJ0BKgQABAACADQlsALsLQzBsACyCAD+3h1vzRY/3/dbZLegE5jtnkSoq//lyf9j/+bpeTv5opgQzJ///nFX5X/GBb/k3//5Gn/RgX5//1N/86gkgABBTk1GagAAAAAAAAEAAAMAAAEAAPQBAABWUDggUgAAAHQCAJ0BKgQAAgAAADQlqAJ0RwBkgH6AAt2suogA/k3f6/w9ddR3Cr8I7Zl80/9Rp/2MtVB///3Gf//I0/7GWqg//58S718ymfNTm+MMpioAAAA=',
};

function readBytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
}

function canvasImage(type: string): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  canvas.getContext('2d')?.fillRect(0, 0, 4, 4);
  const [metadata, data] = canvas.toDataURL(type).split(',', 2);
  expect(metadata === 'data:' + type + ';base64', 'Canvas could not create ' + type);
  return readBytes(data);
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function accepts(type: string, bytes: Uint8Array): boolean {
  const check = rasterMetadataChecks.get(type);
  if (!check) {
    return false;
  }
  try {
    return check(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    return false;
  }
}

function exercisePreviewMetadata(): void {
  const png = canvasImage('image/png');
  const images = new Map([
    ['image/png', png],
    ['image/jpeg', canvasImage('image/jpeg')],
    ['image/webp', canvasImage('image/webp')],
  ]);
  for (const [type, bytes] of [
    ...images,
    ...Object.entries(samples).map(([type, data]) => [type, readBytes(data)] as const),
  ]) {
    expect(accepts(type, bytes), 'Accept an ordinary preview for ' + type);
    expect(!accepts(type, bytes.subarray(0, 12)), 'Reject a truncated preview for ' + type);
  }

  expect(!accepts('image/jpeg', png), 'Require the declared format to match the bytes');
  const dimensionsOnly = png.slice();
  new DataView(dimensionsOnly.buffer).setUint32(16, 5_000_000);
  expect(!accepts('image/png', dimensionsOnly), 'Reject dimensions beyond the pixel budget');
  const animation = readBytes(samples['image/apng']);
  const animationControl = atob(samples['image/apng']).indexOf('acTL');
  expect(animationControl >= 0, 'The APNG sample should include animation metadata');
  new DataView(animation.buffer).setUint32(animationControl + 4, 513);
  expect(!accepts('image/apng', animation), 'Reject animation metadata beyond the frame budget');
  expect(!previewUrl(new URL('https://example.invalid/asset.avif')), 'Use the link for AVIF files');
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
try {
  exercisePreviewMetadata();
  result.dataset.status = 'passed';
} catch (error) {
  result.dataset.status = 'failed';
  result.textContent = String(error);
}
