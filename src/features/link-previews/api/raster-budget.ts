export const maxPreviewBytes = 5 * 1024 * 1024;
export const maxPreviewPixels = 16_000_000;
const maxAnimationPixels = 64_000_000;
const maxFrames = 512;

export function fitsBudget(width: number, height: number, frames = 1): boolean {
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
