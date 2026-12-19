import { readPreview } from '@/features/link-previews/model/preview-loader';
import { allowedPreviewTask } from '@/features/link-previews/model/preview-policy';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function checkPolicy(): void {
  const link = {
    purpose: 'link',
    access: 'observed',
    canShowImage: false,
    canCheckHeaders: false,
  } as const;
  const image = { ...link, purpose: 'image' } as const;
  expect(allowedPreviewTask(link) === undefined, 'Host access alone cannot check a link');
  expect(allowedPreviewTask(image) === 'offer', 'Host access alone cannot download an image');
  expect(
    allowedPreviewTask({ ...link, canCheckHeaders: true }) === 'headers',
    'Check the unknown target',
  );
  expect(
    allowedPreviewTask({ ...image, canCheckHeaders: true }) === 'offer',
    'Skip redundant headers',
  );
  expect(
    allowedPreviewTask({ ...image, access: 'idle', canCheckHeaders: true }) === 'offer',
    'Offer a recognized image without contacting the site, even when link checks are enabled',
  );
  const chosen = { ...image, canShowImage: true };
  expect(
    allowedPreviewTask({ ...chosen, access: 'idle' }) === 'image',
    'Try a direct download first',
  );
  for (const access of ['needed', 'requesting', 'unavailable'] as const) {
    expect(allowedPreviewTask({ ...chosen, access }) === 'offer-access', 'Wait for host access');
    expect(allowedPreviewTask({ ...link, access }) === undefined, 'Off cancels the link retry');
    expect(
      allowedPreviewTask({ ...link, access, canCheckHeaders: true }) === 'headers',
      'Ask only checks headers after switching modes',
    );
  }
  for (const access of ['confirmed', 'observed'] as const) {
    expect(allowedPreviewTask({ ...chosen, access }) === 'background-image', 'Use granted access');
  }
}

async function checkCancellation(): Promise<void> {
  const originalFetch = window.fetch;
  const originalDecode = HTMLImageElement.prototype.decode;
  const originalRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  const decoding = Promise.withResolvers<HTMLImageElement>();
  const finish = Promise.withResolvers<void>();
  const controller = new AbortController();
  try {
    window.fetch = async () =>
      new Response(Uint8Array.of(1), { headers: { 'Content-Type': 'image/png' } });
    HTMLImageElement.prototype.decode = function () {
      decoding.resolve(this);
      return finish.promise;
    };
    URL.revokeObjectURL = (url) => {
      revoked.push(url);
      originalRevoke(url);
    };

    const url = new URL('https://images.example.test/picture.png');
    const pending = readPreview('image', url, controller.signal);
    const decoder = await decoding.promise;
    const source = decoder.src;
    controller.abort();
    expect(!decoder.hasAttribute('src'), 'Cancel the decoder immediately');
    expect(revoked.length === 1 && revoked[0] === source, 'Release the in-flight image URL');
    finish.resolve();
    const outcome = await pending.catch((error: unknown) => error);
    expect(outcome === controller.signal.reason, 'Discard a late decode after cancellation');
    expect(revoked.length === 1, 'Release the image URL once');
  } finally {
    controller.abort();
    finish.resolve();
    HTMLImageElement.prototype.decode = originalDecode;
    URL.revokeObjectURL = originalRevoke;
    window.fetch = originalFetch;
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
async function exercisePreview(): Promise<void> {
  checkPolicy();
  await checkCancellation();
}

void exercisePreview().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
