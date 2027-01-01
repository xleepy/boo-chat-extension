import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { confirmFixtureActions } from './fixture-input.mjs';

async function checkAnimationPlayback({ send, evaluate }) {
  const images =
    await evaluate(`Array.from(document.querySelectorAll('img[data-animation-sample]'), (image) => {
    const { x, y, width, height } = image.getBoundingClientRect();
    return { label: image.dataset.animationSample, clip: { x, y, width, height, scale: 1 } };
  })`);
  assert.equal(images.length, 2, 'Chrome should display both downloaded animations.');
  const frames = new Map(images.map(({ label }) => [label, new Set()]));
  const deadline = Date.now() + 2_500;
  while (Date.now() < deadline && [...frames.values()].some((seen) => seen.size < 2)) {
    for (const { label, clip } of images) {
      const seen = frames.get(label);
      if (seen.size < 2) {
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip });
        seen.add(data);
      }
    }
    await delay(25);
  }

  for (const type of ['image/apng', 'image/gif']) {
    assert.equal(frames.get(type)?.size, 2, 'Chrome should paint both frames for ' + type);
  }
}

export async function checkPreviewDownloads(input) {
  await confirmFixtureActions(input, 'previewConsent');
  await checkAnimationPlayback(input);
}
