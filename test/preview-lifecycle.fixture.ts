import { PreviewImageError, queuePreviewTask, runPreviewTask } from '@/entities/preview-image';
import { readPreview } from '@/features/link-previews/model/preview-loader';
import {
  allowedPreviewTask,
  consentOffer,
  failureOffer,
} from '@/features/link-previews/model/preview-policy';
import { expect, rejectionOf, runFixture } from './browser-fixture';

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
  const blocked = failureOffer('blocked');
  expect(
    blocked.primary === 'access' && blocked.secondary === 'retry',
    'Allow a direct retry alongside optional Chrome access',
  );
  const chosen = { ...image, canShowImage: true };
  expect(
    allowedPreviewTask({ ...chosen, access: 'idle' }) === 'image',
    'Try a direct download first',
  );
  const revoked = { ...link, access: 'revoked' } as const;
  expect(allowedPreviewTask(revoked) === undefined, 'Off cancels the link retry');
  expect(
    allowedPreviewTask({ ...revoked, canCheckHeaders: true }) === 'headers',
    'Ask only checks headers after switching modes',
  );
  const task = allowedPreviewTask({ ...chosen, access: 'revoked' });
  expect(task === 'offer-access' && !consentOffer(task).secondary, 'Wait for renewed host access');
  expect(
    allowedPreviewTask({ ...chosen, access: 'observed' }) === 'background-image',
    'Use a grant tracked by the site list',
  );
}

function gifResponse(): Response {
  const data = atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
  return new Response(
    Uint8Array.from(data, (byte) => byte.charCodeAt(0)),
    {
      headers: { 'Content-Type': 'image/gif' },
    },
  );
}

async function checkCancellation(): Promise<void> {
  const originalFetch = window.fetch;
  const originalDecode = HTMLImageElement.prototype.decode;
  const originalRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  const decoding = Promise.withResolvers<HTMLImageElement>();
  const finish = Promise.withResolvers<void>();
  const controller = new AbortController();
  const retry = new AbortController();
  try {
    window.fetch = async () => gifResponse();
    HTMLImageElement.prototype.decode = function () {
      decoding.resolve(this);
      return finish.promise;
    };
    URL.revokeObjectURL = (url) => {
      revoked.push(url);
      originalRevoke(url);
    };

    const url = new URL('https://images.example.test/picture.png');
    const pending = rejectionOf(readPreview('image', url, controller.signal));
    const decoder = await decoding.promise;
    const source = decoder.src;
    controller.abort();
    expect(!decoder.hasAttribute('src'), 'Cancel the decoder immediately');
    expect(revoked.length === 1 && revoked[0] === source, 'Release the in-flight image URL');
    HTMLImageElement.prototype.decode = originalDecode;
    const fresh = await readPreview('image', url, retry.signal);
    expect(
      fresh?.kind === 'ready' && fresh.objectUrl !== source,
      'Retry before the old decode finishes',
    );
    finish.resolve();
    const failure = await pending;
    expect(
      failure?.reason === controller.signal.reason,
      'Discard a late decode after cancellation',
    );
    expect(revoked.length === 1, 'Release the image URL once');
  } finally {
    controller.abort();
    retry.abort();
    finish.resolve();
    HTMLImageElement.prototype.decode = originalDecode;
    URL.revokeObjectURL = originalRevoke;
    window.fetch = originalFetch;
  }
}

async function checkPixelBudget(): Promise<void> {
  const originalFetch = window.fetch;
  const OriginalImage = window.Image;
  const controller = new AbortController();
  let decoded = false;
  try {
    window.fetch = async () => gifResponse();
    // Simulate oversized intrinsic dimensions without allocating a large raster in the test.
    window.Image = new Proxy(OriginalImage, {
      construct() {
        const image = new OriginalImage();
        Object.defineProperties(image, {
          naturalWidth: { value: 4001 },
          naturalHeight: { value: 4000 },
        });
        image.decode = async () => {
          decoded = true;
        };
        return image;
      },
    });
    const url = new URL('https://images.example.test/large.gif');
    const failure = await rejectionOf(readPreview('image', url, controller.signal));
    expect(
      failure?.reason instanceof PreviewImageError &&
        failure.reason.reason === 'tooManyPixels' &&
        !decoded,
      'Reject an oversized image before requesting a full decode',
    );
  } finally {
    controller.abort();
    window.Image = OriginalImage;
    window.fetch = originalFetch;
  }
}

async function checkSharedImage(): Promise<void> {
  const originalFetch = window.fetch;
  const originalDecode = HTMLImageElement.prototype.decode;
  const originalRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  const first = new AbortController();
  const second = new AbortController();
  const third = new AbortController();
  const restoredRow = new AbortController();
  const newRow = new AbortController();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let downloads = 0;
  let decodes = 0;
  try {
    window.fetch = async () => {
      downloads++;
      started.resolve();
      await finish.promise;
      return gifResponse();
    };
    HTMLImageElement.prototype.decode = function () {
      decodes++;
      return originalDecode.call(this);
    };
    URL.revokeObjectURL = (url) => {
      revoked.push(url);
      originalRevoke(url);
    };
    const url = new URL('https://images.example.test/same.gif');
    const dropped = rejectionOf(readPreview('image', url, first.signal));
    const remaining = Promise.all([
      readPreview('image', url, second.signal),
      readPreview('image', url, third.signal),
    ]);
    await started.promise;
    first.abort();
    finish.resolve();
    const failure = await dropped;
    expect(failure?.reason === first.signal.reason, 'Only cancel the departing reader');
    const [left, right] = await remaining;
    expect(downloads === 1 && decodes === 1, 'Fetch and decode the visible image only once');
    expect(left?.kind === 'ready' && right?.kind === 'ready', 'Show both remaining previews');
    expect(left.objectUrl === right.objectUrl, 'Display the same image resource');
    second.abort();
    expect(!revoked.length, 'Keep the resource alive for the last reader');
    const restored = await readPreview('image', url, restoredRow.signal, { cached: left });
    expect(
      restored?.kind === 'ready' && restored.objectUrl === right.objectUrl,
      'Reuse the active Blob URL when a cached duplicate returns',
    );
    third.abort();
    const copy = await readPreview('image', url, newRow.signal);
    expect(
      copy?.kind === 'ready' && copy.objectUrl === restored.objectUrl && downloads === 1,
      'A restored reader keeps the download shared for new rows',
    );
    restoredRow.abort();
    expect(!revoked.length, 'Keep the shared URL for the new row');
    newRow.abort();
    expect(revoked.join() === left.objectUrl, 'Revoke the shared image exactly once');
    const returning = new AbortController();
    try {
      const next = await readPreview('image', url, returning.signal);
      expect(next?.kind === 'ready' && next.objectUrl !== left.objectUrl, 'Reload after release');
    } finally {
      returning.abort();
    }
  } finally {
    finish.resolve();
    first.abort();
    second.abort();
    third.abort();
    restoredRow.abort();
    newRow.abort();
    HTMLImageElement.prototype.decode = originalDecode;
    URL.revokeObjectURL = originalRevoke;
    window.fetch = originalFetch;
  }
}

async function checkTaskPriority(): Promise<void> {
  const controller = new AbortController();
  const { signal } = controller;
  const gate = Promise.withResolvers<void>();
  const blockers = Array.from({ length: 3 }, () => runPreviewTask(signal, () => gate.promise));
  const started: string[] = [];
  try {
    const first = queuePreviewTask(signal, async () => started.push('first'));
    const second = queuePreviewTask(signal, async () => started.push('second'));
    second.prioritize();
    gate.resolve();
    await Promise.all([first.result, second.result]);
    expect(started.join() === 'second,first', 'Prioritize just one of two tasks sharing a signal');
  } finally {
    gate.resolve();
    controller.abort();
    await Promise.all(blockers);
  }
}

async function checkSharedPriority(): Promise<void> {
  const originalFetch = window.fetch;
  const controller = new AbortController();
  const { signal } = controller;
  const gate = Promise.withResolvers<void>();
  const blockers = Array.from({ length: 2 }, () => runPreviewTask(signal, () => gate.promise));
  // The third slot opens first, leaving room for exactly one of the queued images.
  const firstSlot = runPreviewTask(signal, async () => {});
  const requests: string[] = [];
  try {
    window.fetch = async (url) => {
      requests.push(String(url));
      return gifResponse();
    };
    const first = new URL('https://images.example.test/first.gif');
    const chosen = new URL('https://images.example.test/chosen.gif');
    const downloads = [
      readPreview('image', first, signal),
      readPreview('image', chosen, signal),
      readPreview('image', chosen, signal, { urgent: true }),
    ];
    await Promise.all([firstSlot, ...downloads]);
    expect(requests[0] === chosen.href, 'Prioritize a chosen image already waiting in the queue');
    expect(requests.length === 2 && requests[1] === first.href, 'Share the promoted download');
  } finally {
    gate.resolve();
    controller.abort();
    window.fetch = originalFetch;
    await Promise.all(blockers);
  }
}

async function checkPendingDuplicate(): Promise<void> {
  const originalFetch = window.fetch;
  const controller = new AbortController();
  const next = new AbortController();
  const { signal } = controller;
  const url = new URL('https://images.example.test/latest.gif');
  const blob = await gifResponse().blob();
  const cached = { blob, size: { width: 1, height: 1 } };
  window.fetch = async () => gifResponse();
  try {
    // Subscribe all readers before the first download can finish.
    const [download, restored, fresh, retry] = await Promise.all([
      readPreview('image', url, signal),
      readPreview('image', url, signal, { cached }),
      readPreview('image', url, signal),
      readPreview('image', url, signal, { retry: true }),
    ]);
    expect(restored?.kind === 'ready' && restored.blob === blob, 'Restore the returning row');
    expect(download?.kind === 'ready' && download.blob !== blob, 'Finish the new download');
    expect(
      retry?.kind === 'ready' && retry.objectUrl === download.objectUrl,
      'A retry joins an in-flight download without starting a second one',
    );
    expect(
      fresh?.kind === 'ready' && fresh.objectUrl === download.objectUrl,
      'A new row joins the pending download while another row restores an older cached image',
    );
    controller.abort();
    const reopened = await readPreview('image', url, next.signal);
    expect(
      reopened?.kind === 'ready' &&
        reopened.objectUrl !== download.objectUrl &&
        reopened.objectUrl !== restored.objectUrl,
      'Release all subscriptions sharing one signal, including restored and pending copies',
    );
  } finally {
    next.abort();
    controller.abort();
    window.fetch = originalFetch;
  }
}

async function checkCachedDuplicate(): Promise<void> {
  const originalFetch = window.fetch;
  const pending = new AbortController();
  const returning = new AbortController();
  const hold = Promise.withResolvers<void>();
  const url = new URL('https://images.example.test/copy.gif');
  const blob = await gifResponse().blob();
  const cached = { blob, size: { width: 1, height: 1 } };
  window.fetch = async () => {
    await hold.promise;
    return new Response(null, { status: 404 });
  };
  const otherRow = rejectionOf(readPreview('image', url, pending.signal));
  try {
    const restored = readPreview('image', url, returning.signal, { cached });
    hold.resolve();
    const result = await restored;
    expect(
      result?.kind === 'ready' && result.blob === blob,
      'Restore a cached row even if a duplicate request fails',
    );
    const failure = await otherRow;
    expect(
      failure?.reason instanceof PreviewImageError && failure.reason.reason === 'unavailable',
      'Keep the failure of the independent request',
    );
    const copy = await readPreview('image', url, pending.signal);
    expect(
      copy?.kind === 'ready' && copy.objectUrl === result.objectUrl,
      'A failed concurrent download must not discard the restored image',
    );
  } finally {
    hold.resolve();
    pending.abort();
    returning.abort();
    window.fetch = originalFetch;
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
async function exercisePreview(): Promise<void> {
  checkPolicy();
  await checkCancellation();
  await checkPixelBudget();
  await checkSharedImage();
  await checkTaskPriority();
  await checkSharedPriority();
  await checkPendingDuplicate();
  await checkCachedDuplicate();
}

void runFixture(result, exercisePreview);
