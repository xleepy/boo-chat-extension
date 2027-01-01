import {
  backgroundPreviewTarget,
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  PreviewImageError,
  requestBackgroundPreviewAccess,
  runPreviewTask,
} from '@/entities/preview-image';
import {
  changePreviewSite,
  readPreviewSites,
  refreshPreviewSites,
  watchPreviewSites,
} from '@/entities/preview-site';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import { MessagePreviews } from '@/features/link-previews';
import { cachePreview, takeCachedPreview } from '@/features/link-previews/model/preview-cache';
import { readPreview } from '@/features/link-previews/model/preview-loader';
import { resolvePreviewSource } from '@/features/link-previews/model/preview-source';
import { PreviewRoot } from '@/features/link-previews/ui/preview-root';
import { createLocaleStore } from '@/shared/i18n';
import { isRecord } from '@/shared/lib/validation';
import { ChatRows } from '@/widgets/chat-messages';
import chatStyles from '../extension/chat.css';
import { maxPreviewBytes } from '../src/entities/preview-image/api/raster-budget';
import {
  MessageChanges,
  MessageRenderer,
} from '../src/widgets/chat-messages/model/message-content';
import { createWaitFor, expect, fixtureActions, rejectionOf, runFixture } from './browser-fixture';

// Two-frame, 4×4 APNG and GIF samples.
const samples = {
  'image/apng':
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAABAAAAAAAAAAAAAEAAgAAWWFSWQAAACJJREFUeJxjYGBg+A/G/0EUiAVk/IcIInGARD2I8b+B4T8AyHYT7S92iioAAAAaZmNUTAAAAAEAAAAEAAAAAQAAAAAAAAADAAEAAgAAwH0cmwAAABlmZEFUAAAAAnicY/jfwMDwn4Gh/v9/hv8AI+wF+wUP+F8AAAAASUVORK5CYII=',
  'image/gif':
    'R0lGODlhBAAEAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAABAAEAAAICQABCBxIsCCAgAAh+QQBMgABACwAAAAABAAEAIEAAP8AAAAAAAAAAAAICQABCBxIsCCAgAA7',
};

function readBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
}

function canvasImage(type: string, width = 4, height = 4): Uint8Array<ArrayBuffer> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.fillRect(0, 0, width, height);
  const [metadata, data] = canvas.toDataURL(type).split(',', 2);
  expect(metadata === 'data:' + type + ';base64', 'Canvas could not create ' + type);
  return readBytes(data);
}

async function checkPreviewDownloads(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const url = new URL('https://images.example.test/preview');
  const { signal } = new AbortController();
  const originalFetch = window.fetch;
  try {
    const cases = [
      { header: 'Image/JPEG; test=sample', type: 'image/jpeg', offersPreview: true },
      {
        header: 'application/octet-stream',
        type: 'application/octet-stream',
        offersPreview: false,
      },
      { header: undefined, type: '', offersPreview: false },
    ];
    for (const { header, type, offersPreview } of cases) {
      const headers = new Headers();
      if (header !== undefined) {
        headers.set('Content-Type', header);
      }
      window.fetch = async (_url, options) => {
        if (options?.method === 'HEAD') {
          return new Response(null, { headers });
        }
        return new Response(jpeg, { headers });
      };
      const offered = await hasPreviewHeaders(url, signal);
      expect(offered === offersPreview, 'Only a named image type should offer a preview from HEAD');
      const blob = await fetchPreviewImage(url, signal);
      const buffer = await blob.arrayBuffer();
      const downloaded = new Uint8Array(buffer);
      expect(blob.type === type, 'Preserve the response MIME type in the preview Blob');
      expect(
        downloaded.length === jpeg.length &&
          downloaded.every((byte, index) => byte === jpeg[index]),
        'Pass through the original response bytes',
      );
    }

    let cancelled = false;
    let closeBody: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Keep the stream open after crossing the limit. The downloader must not wait for EOF.
        controller.enqueue(new Uint8Array(maxPreviewBytes));
        controller.enqueue(Uint8Array.of(1));
        closeBody = () => controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    window.fetch = async () => new Response(body, { headers: { 'Content-Type': 'image/jpeg' } });
    const download = rejectionOf(fetchPreviewImage(url, signal));
    try {
      await waitFor(() => cancelled, 'Cancel an oversized response before the stream ends');
      const failure = await download;
      expect(
        failure?.reason instanceof Error && failure.reason.message === 'Preview image too large',
        'Reject a response over the 5 MiB limit without Content-Length',
      );
    } finally {
      if (!cancelled) {
        closeBody?.();
      }
    }
  } finally {
    window.fetch = originalFetch;
  }
}

function checkProviderLinks(): void {
  const id = '01H215QB2G0000RZ6N0QXF6Z2H';
  const kappa = 'https://i.kappa.lol/a_B-2?size=4';
  const kappaCom = 'https://kappalol.com/fxolu5';
  const images = [
    ['https://www.7tv.app/emotes/' + id + '/', 'https://cdn.7tv.app/emote/' + id + '/2x.webp'],
    ['https://imgur.com/Ab123/?source=chat', 'https://i.imgur.com/Ab123.jpg'],
    ['https://giphy.com/embed/Boo123', 'https://i.giphy.com/Boo123.webp'],
    ['https://giphy.com/gifs/boo-Boo123/', 'https://i.giphy.com/Boo123.webp'],
    ['https://media.giphy.com/media/v1.fixture/Boo123/', 'https://i.giphy.com/Boo123.webp'],
    [kappa, kappa],
    [kappaCom, kappaCom],
  ];
  for (const [link, image] of images) {
    const source = resolvePreviewSource(new URL(link), 'preview');
    expect(source && source !== 'hide' && source.purpose === 'image', 'Recognize ' + link);
    expect(source.target.href === link, 'Preserve the original link for clicks');
    expect(source.requestUrl.href === image, 'Use the image URL for consent and download');
  }
  const ordinaryLinks = [
    'https://notkappalol.com/fxolu5',
    'https://kappalol.com/gallery/multiple',
    'https://kappalol.com/',
    'https://notgiphy.com/embed/Boo123',
    'https://other.imgur.com/Ab123',
    'https://giphy.com/gifs/',
    'https://giphy.com/gifs///?search=boo',
  ];
  for (const link of ordinaryLinks) {
    const target = new URL(link);
    const source = resolvePreviewSource(target, 'preview');
    expect(source && source !== 'hide' && source.purpose === 'link', 'Keep ordinary link ' + link);
    expect(source.requestUrl.href === link, 'Keep the original request URL for ' + link);
    expect(resolvePreviewSource(target, 'hide') === undefined, 'Do not hide ' + link);
  }
}

function checkUnsupportedImageLink(extension: string): void {
  const url = 'https://example.invalid/image.' + extension + '?size=4';
  expect(!backgroundPreviewTarget(url), 'Do not offer background access for ' + extension);
  for (const mode of ['hide', 'both', 'preview', 'links'] as const) {
    const wrapper = document.createElement('span');
    const anchor = document.createElement('a');
    anchor.href = url;
    wrapper.append(anchor);
    document.body.append(wrapper);
    const changes = new MessageChanges();
    const previews = new MessagePreviews(() => {
      throw new Error('Unsupported ' + extension + ' must not check preview permissions');
    }, createLocaleStore('en'));
    const renderer = new MessageRenderer(
      { ...defaults, mediaMode: mode },
      new Map(),
      changes,
      previews,
    );
    try {
      renderer.renderPart(anchor);
      previews.finish();
      expect(
        anchor.classList.contains('tcl-source-hidden') === (mode === 'hide'),
        extension + ' link in mode ' + mode,
      );
      expect(
        wrapper.childElementCount === 1,
        extension + ' must stay free of preview UI in mode ' + mode,
      );
    } finally {
      previews.clear();
      changes.clear();
      wrapper.remove();
    }
  }
}

const waitFor = createWaitFor(1_000);

function makeAnchor(url: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.textContent = url;
  return anchor;
}

type TestChat = { root: HTMLElement; rows: ChatRows };

/**
 * Runs `check` against a chat on the page: an empty `<main>` root under the extension's chat
 * styles, with ChatRows mounted on it and `fetch` in place of `window.fetch`. ChatRows renders
 * rows with `settings` once `check` calls `rows.invalidate()` or `rows.enqueue()`. Afterwards,
 * even when `check` throws, unmounts the rows, restores `window.fetch`, and removes the root
 * and the styles.
 */
async function withChat(
  { settings = defaults, fetch }: { settings?: Settings; fetch: typeof window.fetch },
  check: (chat: TestChat) => Promise<void>,
): Promise<void> {
  const root = document.createElement('main');
  const style = document.createElement('style');
  style.textContent = chatStyles;
  document.body.append(root);
  document.head.append(style);
  const rows = new ChatRows(createLocaleStore('en'), () => ({ settings, emotes: new Map() }));
  const originalFetch = window.fetch;
  window.fetch = fetch;
  try {
    rows.mount(root);
    await check({ root, rows });
  } finally {
    rows.mount(undefined);
    window.fetch = originalFetch;
    root.remove();
    style.remove();
  }
}

async function checkMenuPosition(edge: 'bottom' | 'top' | 'middle'): Promise<void> {
  const narrow = edge === 'middle';
  const host = narrow
    ? 'a-very-long-image-site-with-a-long-label.example.test'
    : 'images.example.test';
  const { row } = chatLink('https://' + host + '/photo.png');
  const fetch = async () => {
    throw new Error('Opening a preview menu must not load the image');
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    root.style.cssText = 'height: 150px; width: 340px; overflow: auto; overflow-anchor: none';
    if (narrow) {
      root.style.width = '185px';
      root.style.zoom = '1.25';
    }
    row.style.cssText = 'padding-block: 200px; overflow-wrap: anywhere';
    root.append(row);
    root.scrollTop = 200;
    rows.enqueue(row);
    await waitFor(() => row.querySelector('.tcl-preview-more'), 'Offer a preview in the scroller');
    const toggle = row.querySelector<HTMLButtonElement>('.tcl-preview-more');
    const banner = row.querySelector('.tcl-preview-banner');
    expect(toggle && banner, 'Show a preview menu toggle');
    const frame = root.getBoundingClientRect();
    const zoom = root.currentCSSZoom;
    const initial = banner.getBoundingClientRect();
    const available = frame.height - initial.height;
    const top = (initial.top - frame.top) / zoom;
    let offset = 2;
    if (edge === 'bottom') {
      offset = available - 2;
    } else if (narrow) {
      offset = available / 2;
    }
    root.scrollTop += top - offset / zoom;
    const position = root.scrollTop;
    toggle.focus({ preventScroll: true });
    requestInput(`menu-${edge}`);
    const action = () => row.querySelector('[data-tcl-action="remember"]');
    await waitFor(() => action() === document.activeElement, 'Enter focuses the permission action');
    const remember = action();
    const menu = row.querySelector('.tcl-preview-menu');
    expect(menu && remember, 'Open the automatic preview menu');
    const box = menu.getBoundingClientRect();
    expect(
      box.top >= frame.top && box.bottom <= frame.bottom,
      'Fit the menu inside the chat at ' + edge,
    );
    const button = remember.getBoundingClientRect();
    const visibleTop = Math.max(button.top, box.top);
    const visibleBottom = Math.min(button.bottom, box.bottom);
    expect(visibleBottom - visibleTop >= 24, 'Keep a usable part of the button visible');
    const stack = document.elementsFromPoint(
      button.x + button.width / 2,
      (visibleTop + visibleBottom) / 2,
    );
    expect(stack[0] === remember, 'Reach the focused action with the pointer');
    if (narrow) {
      expect(menu.scrollHeight > menu.clientHeight, 'Scroll long site names within a small menu');
    } else {
      expect(
        button.top >= frame.top && button.bottom <= frame.bottom,
        'Show the full action at ' + edge,
      );
    }
    if (edge === 'bottom') {
      root.scrollTop += available - 4;
      await waitFor(
        () => menu.getBoundingClientRect().top >= banner.getBoundingClientRect().bottom,
        'Reposition the open menu after scrolling to the top edge',
      );
      root.scrollTop = position;
      await waitFor(
        () => menu.getBoundingClientRect().bottom <= banner.getBoundingClientRect().top,
        'Return the menu above the same row at the bottom edge',
      );
      expect(document.activeElement === remember, 'Keep focus on the same permission action');
    }
    if (edge === 'top') {
      // A preview in an earlier message expands after the menu is already open.
      const earlier = document.createElement('div');
      root.prepend(earlier);
      await nextFrames(3);
      earlier.style.height = available - 4 + 'px';
      await waitFor(
        () => remember.getBoundingClientRect().bottom <= frame.bottom,
        'Keep the focused action visible when an earlier message grows without scrolling',
      );
      await nextFrames(3);
      expect(
        remember.getBoundingClientRect().bottom <= frame.bottom && root.scrollTop === position,
        'Keep the menu in place without moving the chat',
      );
      earlier.remove();
      await waitFor(
        () => remember.getBoundingClientRect().top >= frame.top,
        'Keep the focused action visible when the earlier message disappears',
      );
      expect(document.activeElement === remember, 'Keep focus through layout shifts');
    }
    requestInput(`close-${edge}`);
    await waitFor(
      () => !menu.isConnected && document.activeElement === toggle,
      'Escape restores focus',
    );
    expect(root.scrollTop === position, 'Keep the chat in place when opening and closing the menu');
  });
}

async function checkPinnedLinks(): Promise<void> {
  const urls = ['https://example.test/channel', 'https://example.test/image.jpg'];
  function messageRow(className: string): HTMLElement {
    const row = document.createElement('div');
    row.className = className;
    const body = document.createElement('span');
    body.dataset.aTarget = 'chat-line-message-body';
    body.append(...urls.map(makeAnchor));
    row.append(body);
    return row;
  }

  const pinnedRow = messageRow('pinned-chat__message');
  const pinnedCard = document.createElement('div');
  pinnedCard.className = 'pinned-chat__highlight-card';
  pinnedCard.append(messageRow('chat-line__message'));
  const chatRow = messageRow('chat-line__message');

  const requests: string[] = [];
  const serveJpegHeaders: typeof window.fetch = async (input, options) => {
    requests.push(options?.method + ' ' + input);
    return new Response(null, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  await withChat({ fetch: serveJpegHeaders }, async ({ root, rows }) => {
    root.append(pinnedRow, pinnedCard, chatRow);
    rows.updatePreviewSites({ headers: new Set(['https://example.test']) });
    rows.invalidate();
    await waitFor(
      () => chatRow.querySelectorAll('[data-tcl-action="once"]').length === urls.length,
      'Offer previews for both links in an ordinary chat message',
    );
    for (const pin of [pinnedRow, pinnedCard]) {
      expect(!pin.querySelector('.tcl-preview'), 'Keep preview UI out of pinned messages');
      const links = Array.from(pin.querySelectorAll('a'));
      expect(
        links.length === urls.length &&
          links.every(
            (link, index) => link.href === urls[index] && !link.matches('.tcl-source-hidden'),
          ),
        'Keep the original links visible and clickable in pinned messages',
      );
    }
    expect(
      requests.join() === 'HEAD ' + urls[0],
      'Only check the extensionless link in the ordinary chat row',
    );
  });
}

async function checkDirectJpeg(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const site = 'https://photos.example.test';
  const photo = chatLink(site + '/photo.jpeg');
  const second = chatLink(site + '/photo.JPEG?size=4');
  const requests: string[] = [];
  const servePhoto: typeof window.fetch = async (input, options) => {
    requests.push(options?.method + ' ' + input);
    if (options?.method === 'HEAD') {
      return new Response(null, { status: 405 });
    }
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  await withChat({ fetch: servePhoto }, async ({ root, rows }) => {
    root.append(photo.row, second.row);
    rows.updatePreviewSites({ headers: new Set([site]) });
    rows.invalidate();
    const offers = () => root.querySelectorAll<HTMLButtonElement>('[data-tcl-action="once"]');
    await waitFor(() => offers().length === 2, 'Offer both JPEGs without a header check');
    rows.updatePreviewSites({ link: new Set([site]) });
    await nextFrames(2);
    expect(offers().length === 2 && !requests.length, 'Legacy link grants cannot fetch a JPEG');
    offers()[0].focus();
    requestInput('direct-jpeg');
    await waitFor(() => photo.row.querySelector('img')?.naturalWidth === 4, 'Decode the JPEG');
    expect(requests.join() === 'GET ' + photo.link.href, 'Only download the selected JPEG');
  });
}

async function checkFailedImageRetry(): Promise<void> {
  const site = 'https://kappalol.com';
  const { row, link } = chatLink(site + '/fxolu5');
  let downloads = 0;
  const fetchImage: typeof fetch = async (input, options) => {
    expect(
      String(input) === link.href && options?.method === 'GET',
      'Fetch the Kappa image directly',
    );
    downloads++;
    if (downloads === 1) {
      return new Response('large', {
        headers: { 'Content-Length': String(maxPreviewBytes + 1), 'Content-Type': 'image/webp' },
      });
    }
    return new Response(readBytes(samples['image/gif']), {
      headers: { 'Content-Type': 'image/gif' },
    });
  };
  await withChat(
    { settings: { ...defaults, mediaMode: 'preview' }, fetch: fetchImage },
    async ({ root, rows }) => {
      root.append(row);
      rows.updatePreviewSites({ image: new Set([site]) });
      rows.invalidate();
      const retry = () => row.querySelector<HTMLButtonElement>('[data-tcl-action="retry"]');
      await waitFor(retry, 'Offer a retry for an oversized recognized image');
      const button = retry();
      const status = row.querySelector('.tcl-preview-status');
      expect(
        button &&
          status?.textContent === 'File exceeds 5 MiB.' &&
          button.getAttribute('aria-describedby') === status.id,
        'Show the byte limit next to Retry',
      );
      expect(
        !link.matches('.tcl-source-hidden'),
        'Keep the original link available after a failure',
      );
      button.click();
      await nextFrames(2);
      expect(downloads === 1, 'Ignore a scripted retry');
      button.focus();
      requestInput('retry-image');
      await waitFor(
        () => row.querySelector('img')?.naturalWidth === 4,
        'Retry the image with a trusted action',
      );
      expect(
        !retry() && link.matches('.tcl-source-hidden'),
        'Replace the failure with the decoded image',
      );
    },
  );
}

async function checkRetryWithCachedCopy(): Promise<void> {
  const site = 'https://retry.example.test';
  const url = site + '/latest.png';
  const older = chatLink(url);
  const newer = chatLink(url);
  const width = (row: HTMLElement) => row.querySelector('img')?.naturalWidth;
  let downloads = 0;
  const fetch = async () => {
    downloads++;
    if (downloads === 2) {
      return new Response(null, { status: 404 });
    }
    return new Response(canvasImage('image/png', downloads === 1 ? 4 : 8), {
      headers: { 'Content-Type': 'image/png' },
    });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    rows.updatePreviewSites({ image: new Set([site]) });
    root.append(older.row);
    rows.enqueue(older.row);
    await waitFor(() => width(older.row), 'Display the original image');
    older.row.hidden = true;
    await waitFor(() => older.row.querySelector('canvas'), 'Cache the original image');
    root.append(newer.row);
    rows.enqueue(newer.row);
    const retry = () => newer.row.querySelector<HTMLButtonElement>('[data-tcl-action="retry"]');
    await waitFor(retry, 'Offer a retry after the second message gets a 404');
    older.row.hidden = false;
    await waitFor(() => width(older.row) === 4, 'Restore the older cached copy');
    retry()?.focus();
    requestInput('retry-with-copy');
    await waitFor(() => width(newer.row), 'Show the retried image');
    expect(downloads === 3 && width(newer.row) === 8, 'Retry must fetch a fresh copy');
    expect(width(older.row) === 4, 'Keep the earlier image alive for its own row');
    const latest = chatLink(url);
    root.append(latest.row);
    rows.enqueue(latest.row);
    await waitFor(() => width(latest.row), 'Show a new duplicate after retry');
    expect(width(latest.row) === 8 && downloads === 3, 'Share the latest successful download');
  });
}

async function checkFailureMessages(): Promise<void> {
  const site = 'https://errors.example.test';
  const cases = [
    {
      file: 'missing.gif',
      message: 'Image unavailable.',
      response: () => new Response(null, { status: 404 }),
    },
    {
      file: 'page.gif',
      message: 'Unsupported image format.',
      response: () => new Response('private response'),
    },
    {
      file: 'invalid.gif',
      message: 'Could not decode the image.',
      response: () => new Response('invalid data', { headers: { 'Content-Type': 'image/gif' } }),
    },
    {
      file: 'timeout.gif',
      message: 'Preview timed out.',
      response: () => {
        throw new DOMException('private error', 'TimeoutError');
      },
    },
  ];
  const links = cases.map((test) => ({ ...test, ...chatLink(site + '/' + test.file) }));
  const respond: typeof fetch = async (input) => {
    const example = links.find(({ link }) => link.href === String(input));
    expect(example, 'Only load a known error fixture');
    return example.response();
  };
  await withChat({ fetch: respond }, async ({ root, rows }) => {
    root.style.cssText = 'position: fixed; inset: 0';
    root.append(...links.map(({ row }) => row));
    rows.updatePreviewSites({ image: new Set([site]) });
    rows.invalidate();
    for (const { row, message } of links) {
      await waitFor(
        () => row.querySelector('.tcl-preview-status')?.textContent === message,
        message,
      );
      expect(
        row.querySelector('[data-tcl-action="retry"]'),
        'Offer retry without exposing raw errors',
      );
    }
  });
}

function fixtureEvent<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => listeners.delete(listener),
    emit(...args: Args) {
      for (const listener of [...listeners]) {
        listener(...args);
      }
    },
  };
}

const backgroundPortRequests: string[] = [];
const backgroundPortReplies: unknown[] = [];
let overrideBackgroundPortReply: unknown;
const chromePreviewGrants = new Set<string>();
const chromePreviewRequests: string[] = [];
let declinedPreviewGrant: string | undefined;
let delayedBackgroundSiteChanges: (() => void)[] | undefined;

function previewPorts(name: string, sender: chrome.runtime.MessageSender) {
  const workerMessages = fixtureEvent<[unknown]>();
  const contentMessages = fixtureEvent<[unknown]>();
  const workerDisconnect = fixtureEvent<[]>();
  const contentDisconnect = fixtureEvent<[]>();
  let closed = false;
  // A single channel has two endpoints. Only the peer observes a local close.
  function disconnect(peer: typeof workerDisconnect) {
    if (closed) {
      return;
    }
    closed = true;
    peer.emit();
  }
  function ensureConnected() {
    if (closed) {
      throw new Error('Attempting to use a disconnected port object');
    }
  }
  const worker = {
    name,
    sender,
    disconnect: () => disconnect(contentDisconnect),
    onDisconnect: workerDisconnect,
    onMessage: workerMessages,
    postMessage(message: unknown) {
      ensureConnected();
      backgroundPortReplies.push(message);
      contentMessages.emit(structuredClone(overrideBackgroundPortReply ?? message));
    },
  };
  const content = {
    name,
    disconnect: () => disconnect(workerDisconnect),
    onDisconnect: contentDisconnect,
    onMessage: contentMessages,
    postMessage(message: unknown) {
      ensureConnected();
      if (message !== 'prioritize') {
        expect(
          isRecord(message) && typeof message.url === 'string',
          'Send a URL in the initial port message',
        );
        backgroundPortRequests.push(message.url);
      }
      workerMessages.emit(message);
    },
  };
  return { worker, content };
}

async function checkPortDisconnects(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const { connect } = chrome.runtime;
  const url = new URL('https://ports.example.test/image.jpg');
  const reply = new Blob([jpeg], { type: 'image/jpeg' });
  for (const initiator of ['worker', 'content'] as const) {
    const pair = previewPorts('preview', {});
    const independent = previewPorts('preview', {});
    const peers = [pair.content, independent.content];
    const notified: string[] = [];
    pair.worker.onDisconnect.addListener(() => notified.push('worker'));
    pair.content.onDisconnect.addListener(() => notified.push('content'));
    const controller = new AbortController();
    const { signal } = controller;
    const removed: string[] = [];
    Object.assign(signal, {
      removeEventListener(type: string, listener: EventListener) {
        removed.push(type);
        EventTarget.prototype.removeEventListener.call(signal, type, listener);
      },
    });
    Object.assign(chrome.runtime, { connect: () => peers.shift() });
    try {
      const first = rejectionOf(fetchBackgroundPreview(url, signal));
      const second = fetchBackgroundPreview(url, new AbortController().signal);
      if (initiator === 'content') {
        controller.abort();
      } else {
        pair.worker.disconnect();
      }
      independent.worker.postMessage(reply);
      const [failure, image] = await Promise.all([first, second]);
      if (initiator === 'content') {
        expect(failure?.reason === signal.reason, 'Keep the initiating cancellation reason');
      } else {
        expect(
          failure?.reason instanceof PreviewImageError && failure.reason.reason === 'unavailable',
          'Report a remote disconnect before a reply',
        );
      }
      expect(image.size === jpeg.byteLength, 'Keep an independent port open until its reply');
      expect(
        removed.includes('abort') && removed.includes('prioritychange'),
        'Remove local signal listeners',
      );
      pair.worker.disconnect();
      pair.content.disconnect();
      const receiver = initiator === 'worker' ? 'content' : 'worker';
      expect(notified.join() === receiver, 'Notify only the remote port once');
      for (const send of [
        () => pair.worker.postMessage(reply),
        () => pair.worker.postMessage('unavailable'),
        () => pair.content.postMessage('prioritize'),
      ]) {
        let rejected = false;
        try {
          send();
        } catch {
          rejected = true;
        }
        expect(rejected, 'Reject sends after disconnect on either side');
      }
    } finally {
      chrome.runtime.connect = connect;
      controller.abort();
      independent.worker.disconnect();
    }
  }
}

async function checkSiteUpdates(): Promise<void> {
  const origin = 'https://updates.example.test';
  const onChanged = fixtureEvent<[Record<string, chrome.storage.StorageChange>]>();
  const initial = Promise.withResolvers<Record<string, unknown>>();
  const reads: string[][] = [];
  const local = {
    onChanged,
    get(keys: string[]) {
      reads.push(keys);
      return initial.promise;
    },
  };
  Object.assign(globalThis, { chrome: { storage: { local } } });
  const updates: Partial<PreviewSites>[] = [];
  const stop = watchPreviewSites((patch) => updates.push(patch));
  expect(reads.length === 1 && reads[0].length === 4, 'Read all four preview lists once');
  const cancel = watchPreviewSites((patch) => updates.push(patch));
  cancel();
  onChanged.emit({ previewSites: { oldValue: [origin] } });
  onChanged.emit({ previewHeaderSites: { newValue: [origin] } });
  initial.resolve({ previewSites: [origin], linkCheckSites: [origin] });
  await initial.promise;
  const [snapshot] = updates;
  expect(
    snapshot.image?.size === 0 &&
      snapshot.headers?.has(origin) &&
      snapshot.link?.has(origin) &&
      snapshot.background?.size === 0,
    'Merge additions and deletions racing the initial read without losing untouched lists',
  );
  onChanged.emit({ language: { newValue: 'en' } });
  const readsBeforeRefresh = reads.length;
  const refresh = refreshPreviewSites();
  const concurrent = refreshPreviewSites();
  expect(reads.length === readsBeforeRefresh + 1, 'Concurrent saves share a single refresh');
  onChanged.emit({ linkCheckSites: {}, backgroundPreviewSites: { newValue: [origin] } });
  expect(
    updates.length === 2 && updates[1].link?.size === 0 && updates[1].background?.has(origin),
    'Apply revocations immediately during a refresh',
  );
  await Promise.all([refresh, concurrent]);
  const latest = updates.at(-1);
  expect(
    latest?.link?.size === 0 && latest.background?.has(origin),
    'A stale snapshot cannot restore a revoked permission',
  );
  const count = updates.length;
  const cancelled = refreshPreviewSites();
  stop();
  onChanged.emit({ previewSites: { newValue: [origin] } });
  await cancelled;
  expect(updates.length === count, 'Stop both refreshes and storage events on unsubscribe');
  await checkOverlappingSiteReads();
}

async function checkOverlappingSiteReads(): Promise<void> {
  const site = 'https://updates.example.test';
  const saved = { previewSites: [site], linkCheckSites: [site] };
  for (const { initialFirst, succeeds } of [
    { initialFirst: true, succeeds: false },
    { initialFirst: false, succeeds: false },
    { initialFirst: true, succeeds: true },
    { initialFirst: false, succeeds: true },
  ]) {
    const onChanged = fixtureEvent<[Record<string, chrome.storage.StorageChange>]>();
    const initial = Promise.withResolvers<Record<string, unknown>>();
    const shared = Promise.withResolvers<Record<string, unknown>>();
    const chatRead = Promise.resolve(saved);
    const reads = [chatRead, initial.promise, shared.promise];
    const local = { onChanged, get: () => reads.shift() };
    Object.assign(globalThis, { chrome: { storage: { local } } });
    const chat: Partial<PreviewSites> = {};
    const dialog: Partial<PreviewSites> = {};
    const stopChat = watchPreviewSites((patch) => Object.assign(chat, patch));
    await chatRead;
    const stopDialog = watchPreviewSites((patch) => Object.assign(dialog, patch));
    try {
      onChanged.emit({ previewHeaderSites: { newValue: [site] } });
      const refresh = refreshPreviewSites();
      if (initialFirst) {
        initial.resolve(saved);
        await initial.promise;
      }
      onChanged.emit({ linkCheckSites: { oldValue: [site] } });
      if (succeeds) {
        shared.resolve({ previewHeaderSites: [site], linkCheckSites: [site] });
      } else {
        shared.reject(new Error('Shared site read failed'));
      }
      const refreshed = await refresh;
      expect(refreshed === succeeds, 'Report the result of the shared read');
      if (!initialFirst) {
        initial.resolve(saved);
        await initial.promise;
      }
      const order = initialFirst ? 'initial-first' : 'refresh-first';
      for (const sites of [chat, dialog]) {
        expect(sites.headers?.has(site), 'Keep the earlier storage event: ' + order);
        expect(sites.image?.has(site) === !succeeds, 'Use the newest successful read: ' + order);
        expect(sites.link?.size === 0, 'Never restore revoked access: ' + order);
      }
    } finally {
      stopDialog();
      stopChat();
    }
  }
}

async function checkSiteRenderScope(): Promise<void> {
  const site = 'https://photos.example.test';
  const page = 'https://imgur.com';
  const cdn = 'https://i.imgur.com';
  const requests: { url: string; signal: AbortSignal }[] = [];
  const holdImage: typeof fetch = async (input, options) => {
    const signal = options?.signal;
    expect(signal, 'Pass the lifetime of the requested image');
    requests.push({ url: String(input), signal });
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };
  await withChat({ fetch: holdImage }, async ({ root, rows }) => {
    // Stack the links so all of them receive their initial visibility report.
    root.style.cssText = 'position:fixed;top:0;left:0;width:400px';
    const count = 200;
    for (let i = 0; i < count; i++) {
      const { row } = chatLink(site + '/' + i + '.png');
      row.style.position = 'absolute';
      root.append(row);
    }
    const offers = () => root.querySelectorAll('[data-tcl-action="once"]').length;
    rows.invalidate();
    await waitFor(() => offers() === count, 'Show all the image offers');
    root.style.top = '-1000px';
    await nextFrames(2);

    const render = PreviewRoot.prototype.render;
    let renders = 0;
    PreviewRoot.prototype.render = function (...args) {
      renders++;
      render.apply(this, args);
    };
    try {
      for (const allow of [true, false, true, false, true]) {
        rows.updatePreviewSites({ image: new Set(allow ? [page] : []) });
      }
      expect(renders === 0, 'Unrelated site edits rendered ' + renders + ' offers');
    } finally {
      PreviewRoot.prototype.render = render;
    }

    rows.updatePreviewSites({ image: new Set([site]) });
    expect(!root.querySelector('.tcl-preview'), 'Grant access even on offscreen rows');
    rows.updatePreviewSites({ image: new Set([page]) });
    root.style.top = '0';
    await waitFor(() => offers() === count, 'Honor an offscreen revocation on return');
    const { row } = chatLink(page + '/abc123');
    root.append(row);
    rows.enqueue(row);
    await waitFor(() => offers() === count + 1, 'Check consent for the actual image host');
    expect(!requests.length, 'An original page grant cannot authorize its CDN');

    rows.updatePreviewSites({ image: new Set([cdn]) });
    await waitFor(() => requests.length, 'Grant access to the CDN');
    const [image] = requests;
    expect(image.url === cdn + '/abc123.jpg', 'Download the resolved CDN URL');
    rows.updatePreviewSites({ image: new Set([page]) });
    expect(image.signal.aborted, 'Cancel the CDN request synchronously on revocation');
    await waitFor(() => offers() === count + 1, 'Offer the CDN image again after revocation');
  });
}

async function checkUnsubscribeDuringSiteUpdate(): Promise<void> {
  const onChanged = fixtureEvent<[Record<string, chrome.storage.StorageChange>]>();
  const initial = Promise.resolve({});
  const local = { onChanged, get: () => initial };
  Object.assign(globalThis, { chrome: { storage: { local } } });

  let deliveredRemovedListener = false;
  function removedListener() {
    deliveredRemovedListener = true;
  }
  onChanged.addListener(() => {
    stop();
    onChanged.removeListener(removedListener);
  });
  const updates: Partial<PreviewSites>[] = [];
  const stop = watchPreviewSites((patch) => updates.push(patch));
  onChanged.addListener(removedListener);

  await initial;
  onChanged.emit({ previewSites: { newValue: ['https://updates.example.test'] } });
  expect(
    deliveredRemovedListener,
    'Dispatch still reaches a listener removed by an earlier listener',
  );
  expect(
    updates.length === 1 && updates[0].image?.size === 0,
    'Unsubscribing during dispatch prevents a preview-site update from the in-flight event',
  );
}

async function checkPartialRevocation(retained: string): Promise<void> {
  const revoked = 'https://revoked.example.test';
  const unknown = 'https://unknown.example.test';
  const { contains } = chrome.permissions;
  chrome.permissions.contains = async (permission) => {
    if (permission.origins?.includes(unknown + '/*')) {
      throw new Error('Permission lookup failed');
    }
    return contains(permission);
  };
  try {
    for (const sites of [
      [revoked, unknown, retained],
      [unknown, revoked, retained],
    ]) {
      await chrome.storage.local.set({ backgroundPreviewSites: sites });
      await chrome.permissions.remove({ origins: [revoked + '/*'] });
      // Grant checks are queued after the cleanup triggered by onRemoved.
      const reply = await chrome.runtime.sendMessage({ type: 'has-preview-grant', site: retained });
      expect(reply?.ok && reply.value, 'Continue processing the queue after a failed lookup');
      const saved = await readPreviewSites('background');
      expect(!saved.has(revoked), 'Prune a revoked grant even if another lookup fails');
      expect(saved.has(unknown) && saved.has(retained), 'Keep unknown and granted sites');
    }
  } finally {
    chrome.permissions.contains = contains;
  }
}

async function installPreviewStorage(origin: string): Promise<Record<string, unknown>> {
  type MessageListener = (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    respond: (reply: unknown) => void,
  ) => boolean;
  type StorageListener = Parameters<typeof chrome.storage.local.onChanged.addListener>[0];
  const extensionId = 'fixture-extension';
  const twitchSender = { id: extensionId, origin: 'https://www.twitch.tv' };
  const retained = 'https://retained.example.test';
  chromePreviewGrants.add(retained + '/*');
  const storedSettings: Record<string, unknown> = {
    previewSites: [origin],
    backgroundPreviewSites: ['https://first.example.test', retained, 'https://second.example.test'],
  };
  let backgroundReads = 0;
  let backgroundWrites = 0;
  const storageListeners = new Set<StorageListener>();
  const onRemoved = fixtureEvent<[chrome.permissions.Permissions]>();
  let receiveMessage: MessageListener | undefined;
  type FixtureWorkerPort = ReturnType<typeof previewPorts>['worker'];
  let receiveConnection: ((port: FixtureWorkerPort) => void) | undefined;
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        id: extensionId,
        getManifest: () => ({
          name: 'Boo Chat Extension',
          host_permissions: ['https://api.7tv.app/*'],
          content_scripts: [{ matches: ['https://www.twitch.tv/*'] }],
        }),
        getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
        onConnect: {
          addListener(listener: (port: FixtureWorkerPort) => void) {
            receiveConnection = listener;
          },
        },
        connect({ name }: { name: string }) {
          expect(receiveConnection, 'The worker should listen for preview connections');
          const { worker, content } = previewPorts(name, twitchSender);
          receiveConnection(worker);
          return content;
        },
        onMessage: {
          addListener(listener: MessageListener) {
            receiveMessage = listener;
          },
        },
        async sendMessage(message: unknown): Promise<unknown> {
          expect(receiveMessage, 'The worker should listen for permission changes');
          const { promise, resolve } = Promise.withResolvers<unknown>();
          if (!receiveMessage(message, twitchSender, resolve)) {
            resolve(undefined);
          }
          return promise;
        },
      },
      permissions: {
        onRemoved,
        async getAll() {
          return { origins: [...chromePreviewGrants] };
        },
        async request(permissions: chrome.permissions.Permissions) {
          const [pattern] = permissions.origins ?? [];
          expect(
            permissions.origins?.length === 1 && /^https:\/\/[^*/]+\/\*$/.test(pattern),
            'Request exactly one HTTPS host',
          );
          chromePreviewRequests.push(pattern);
          if (pattern === declinedPreviewGrant) {
            return false;
          }
          chromePreviewGrants.add(pattern);
          return true;
        },
        async remove(permissions: chrome.permissions.Permissions) {
          for (const pattern of permissions.origins ?? []) {
            chromePreviewGrants.delete(pattern);
          }
          onRemoved.emit(permissions);
          return true;
        },
        async contains(permissions: chrome.permissions.Permissions) {
          return permissions.origins?.every((pattern) => chromePreviewGrants.has(pattern)) === true;
        },
      },
      storage: {
        local: {
          async get(keys: string | string[]) {
            if (keys === 'backgroundPreviewSites') {
              backgroundReads++;
            }
            return structuredClone(storedSettings);
          },
          async set(patch: Record<string, unknown>) {
            if (Object.hasOwn(patch, 'backgroundPreviewSites')) {
              backgroundWrites++;
            }
            Object.assign(storedSettings, structuredClone(patch));
            const changes = Object.fromEntries(
              Object.keys(patch).map((key) => [key, { newValue: storedSettings[key] }]),
            );
            const notify = () => {
              for (const listener of storageListeners) {
                listener(changes);
              }
            };
            if (delayedBackgroundSiteChanges && Object.hasOwn(patch, 'backgroundPreviewSites')) {
              delayedBackgroundSiteChanges.push(notify);
              return;
            }
            notify();
          },
          onChanged: {
            addListener: (listener: StorageListener) => storageListeners.add(listener),
            removeListener: (listener: StorageListener) => storageListeners.delete(listener),
          },
        },
      },
    },
  });
  await import('../src/app/entrypoints/worker');
  await waitFor(
    () =>
      Array.isArray(storedSettings.backgroundPreviewSites) &&
      storedSettings.backgroundPreviewSites.join() === retained,
    'Prune revoked sites at worker startup and keep sites still allowed by Chrome',
  );
  expect(
    backgroundReads === 1 && backgroundWrites === 1,
    'Prune all stale grants in one read and write',
  );
  await checkPartialRevocation(retained);
  chromePreviewGrants.delete(retained + '/*');
  delete storedSettings.backgroundPreviewSites;

  expect(receiveMessage, 'The worker should listen for preview requests');
  const options = { id: extensionId, url: chrome.runtime.getURL('options.html') };
  const request = { type: 'request-preview-access', url: origin + '/image.png' };
  const accepted = receiveMessage(request, options, () => {});
  expect(accepted === false, 'Only Twitch may request preview access');
  expect(chromePreviewRequests.length === 0, 'Do not prompt for access from the options page');
  return storedSettings;
}

function siteRow(panel: HTMLElement, site: string) {
  const host = new URL(site).host;
  return panel.querySelector<HTMLButtonElement>(`[aria-label="Forget ${host}"]`)?.closest('li');
}

async function checkExtensionlessLinks(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const origin = 'https://images.example.test';
  const savedLinkOrigin = 'https://saved.example.test';
  await checkSiteUpdates();
  await checkUnsubscribeDuringSiteUpdate();
  const storedSettings = await installPreviewStorage(origin);
  storedSettings.linkCheckSites = [savedLinkOrigin];
  const initialSites = JSON.stringify(storedSettings);
  const invalidChanges = [
    { action: 'set-link-mode', mode: 'unknown' },
    { action: 'set-link-mode', mode: 'constructor' },
    { action: 'set-link-mode', mode: ['auto'] },
    { action: 'allow', purpose: 'background' },
    { action: 'forget', purpose: 'constructor' },
    { action: 'unknown', purpose: 'image' },
  ];
  for (const change of invalidChanges) {
    const reply: unknown = await chrome.runtime.sendMessage({
      type: 'change-preview-site',
      site: savedLinkOrigin,
      ...change,
    });
    expect(reply === undefined, 'Reject invalid preview site change ' + JSON.stringify(change));
  }
  // Grant checks run on the same queue as permission changes.
  await chrome.runtime.sendMessage({ type: 'has-preview-grant', site: savedLinkOrigin });
  expect(JSON.stringify(storedSettings) === initialSites, 'Rejected changes must not alter sites');

  const knownImageUrl = origin + '/image.jpeg';
  const manualImageUrl = origin + '/manual';
  const imageUrl = origin + '/images?q=thumbnail&s=10';
  const savedLinkUrl = savedLinkOrigin + '/image';
  const articleUrl = origin + '/blog/recent';
  const pageUrl = origin + '/news';
  const unsupportedUrl = origin + '/vector';
  const malformedUrl = origin + '/malformed';
  const knownImageLink = makeAnchor(knownImageUrl);
  const manualImageLink = makeAnchor(manualImageUrl);
  const imageLink = makeAnchor(imageUrl);
  const savedLink = makeAnchor(savedLinkUrl);
  const pageLink = makeAnchor(pageUrl);
  const unsupportedLink = makeAnchor(unsupportedUrl);
  const malformedLink = makeAnchor(malformedUrl);
  const unapprovedLink = makeAnchor('https://unapproved.example.test/image');
  const inlineLinks = [
    knownImageLink,
    savedLink,
    manualImageLink,
    imageLink,
    pageLink,
    unsupportedLink,
    malformedLink,
    unapprovedLink,
  ];
  const articleText = document.createElement('span');
  articleText.textContent = articleUrl;
  const articleRow = document.createElement('div');
  articleRow.style.marginTop = '200vh';
  articleRow.append(articleText);
  const chat = document.createElement('div');
  for (const link of inlineLinks) {
    const row = document.createElement('div');
    row.append(link);
    chat.append(row);
  }
  chat.append(articleRow);
  document.body.append(chat);
  const style = document.createElement('style');
  style.textContent = chatStyles;
  document.head.append(style);
  const settingsPanel = document.createElement('div');
  const settingsLifetime = new AbortController();

  let sites: PreviewSites = {
    image: new Set(),
    link: new Set(),
    headers: new Set(),
    background: new Set(),
  };
  const locale = createLocaleStore('en');
  const previews = new MessagePreviews((purpose, site) => sites[purpose].has(site), locale);
  const unwatchSites = watchPreviewSites((patch) => {
    sites = { ...sites, ...patch };
    previews.sync();
  });
  const changes = new MessageChanges();
  const renderer = new MessageRenderer(
    { ...defaults, mediaMode: 'preview' },
    new Map(),
    changes,
    previews,
  );
  const renderLinks = () => {
    for (const link of inlineLinks) {
      renderer.renderPart(link);
    }
    renderer.renderPart(articleText);
    previews.finish();
  };
  const previewButton = (link: HTMLAnchorElement, action: 'once' | 'remember') =>
    link.nextElementSibling?.querySelector<HTMLButtonElement>(`[data-tcl-action="${action}"]`);
  const imagePreview = (link: HTMLAnchorElement) =>
    link.nextElementSibling?.querySelector<HTMLImageElement>('.tcl-preview-picture img[src]');
  // A released preview keeps its picture box with a placeholder instead of the image.
  const keepsPreview = (link: HTMLAnchorElement) =>
    link.nextElementSibling?.querySelector('.tcl-preview-picture > :is(img[src], canvas)');
  const showsOnlyLink = (link: HTMLElement) =>
    !link.nextElementSibling?.matches('.tcl-preview') && !link.matches('.tcl-source-hidden');

  const originalFetch = window.fetch;
  const requests: { url: string; options?: RequestInit }[] = [];
  function expectRequests(expected: readonly string[], message: string): void {
    const actual = requests.map(({ url, options }) => options?.method + ' ' + url).sort();
    expect(
      actual.join('\n') === [...expected].sort().join('\n'),
      message + '\nActual requests: ' + actual.join(', '),
    );
  }
  let articleBodyCancelled = false;
  function typedResponse(type: string, body: BodyInit | null) {
    return new Response(body, { headers: { 'Content-Type': type } });
  }
  function articleResponse() {
    const body = new ReadableStream({
      cancel() {
        articleBodyCancelled = true;
      },
    });
    return typedResponse('text/html', body);
  }
  const image = { headType: 'image/jpeg', get: () => typedResponse('image/jpeg', jpeg) };
  const page = {
    headType: 'text/html',
    get: () => typedResponse('text/html', '<p>An ordinary web page</p>'),
  };
  const responses = new Map([
    [knownImageUrl, { ...image, get: () => new Response(jpeg) }],
    [manualImageUrl, { ...image, get: () => typedResponse('application/octet-stream', jpeg) }],
    [imageUrl, image],
    [savedLinkUrl, image],
    [malformedUrl, { ...image, get: () => typedResponse('image/jpeg', 'Not a JPEG') }],
    [articleUrl, { ...page, get: articleResponse }],
    [unsupportedUrl, { ...page, headType: 'image/svg+xml' }],
  ]);
  window.fetch = async (input, options) => {
    const url = String(input);
    requests.push({ url, options });
    const response = responses.get(url) ?? page;
    if (options?.method === 'HEAD') {
      return typedResponse(response.headType, null);
    }
    return response.get();
  };

  try {
    renderLinks();
    const savedRequests = ['GET ' + knownImageUrl, 'GET ' + savedLinkUrl];
    await waitFor(
      () => [knownImageLink, savedLink].every((link) => imagePreview(link)?.naturalWidth === 4),
      'Use both kinds of saved automatic permissions',
    );
    expectRequests(savedRequests, 'Start with one GET per link on previously allowed sites');
    expect(
      [manualImageLink, imageLink, pageLink, unsupportedLink, unapprovedLink].every(showsOnlyLink),
      'Leave unapproved links free of preview UI',
    );

    const { mountSettingsPanel } = await import('@/widgets/settings-panel');
    document.body.append(settingsPanel);
    mountSettingsPanel(settingsPanel, { locale, signal: settingsLifetime.signal });
    settingsPanel.querySelector<HTMLButtonElement>('#tab-media')?.click();
    const addSite = settingsPanel.querySelector('details');
    expect(addSite && !addSite.open, 'Keep the manual site form collapsed initially');
    addSite.querySelector('summary')?.click();
    const headerInput = settingsPanel.querySelector<HTMLInputElement>('[name="previewHeaderSite"]');
    expect(headerInput, 'Offer a field for adding a site in the Links tab');
    headerInput.value = 'http://images.example.test';
    headerInput.focus({ preventScroll: true });
    requestInput('invalid-site');
    await waitFor(
      () =>
        settingsPanel.querySelector('#status')?.textContent ===
        locale.getState().locale.message('settingsInvalidValue'),
      'Reject a non-HTTPS preview site',
    );
    expect(storedSettings.previewHeaderSites === undefined, 'Skip an invalid permission write');
    headerInput.value = new URL(origin).hostname;
    requestInput('allow-headers');
    await waitFor(
      () =>
        previewButton(manualImageLink, 'once') &&
        previewButton(imageLink, 'once') &&
        previewButton(malformedLink, 'once') &&
        headerInput.value === '',
      'Offer consent after supported image headers and clear the saved form field',
    );
    expect(sites.headers.has(origin), 'Save the HTTPS site for header checks');
    expect(!sites.link.has(origin), 'A header permission must not grant automatic downloads');
    const headerRequests = [manualImageUrl, imageUrl, pageUrl, unsupportedUrl, malformedUrl].map(
      (url) => 'HEAD ' + url,
    );
    expectRequests(
      [...savedRequests, ...headerRequests],
      'Only check headers for visible candidates',
    );
    expect(
      [pageLink, unsupportedLink, unapprovedLink].every(showsOnlyLink),
      'HTML, unsupported formats, and unapproved origins should have no buttons or status',
    );

    const checkOnceButton = previewButton(manualImageLink, 'once');
    expect(
      checkOnceButton?.textContent === 'Show once',
      'Offer a one-time download for a link that advertises a supported image',
    );

    checkOnceButton.focus();
    requestInput('once');
    await waitFor(
      () => imagePreview(manualImageLink)?.naturalWidth === 4,
      'Check the selected link',
    );
    const manualRequests = [...savedRequests, ...headerRequests, 'GET ' + manualImageUrl];
    expectRequests(manualRequests, 'A one-time download should only request its own URL');
    expect(
      !sites.link.has(origin) && sites.link.has(savedLinkOrigin),
      'A one-time download does not alter saved automatic permissions',
    );

    imageLink.nextElementSibling?.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
    const rememberSiteButton = previewButton(imageLink, 'remember');
    expect(
      rememberSiteButton?.textContent === 'Always check links from images.example.test',
      'Offer separate consent for automatic checks and disclose their origin',
    );
    rememberSiteButton.focus();
    requestInput('remember');
    await waitFor(() => sites.link.has(origin), 'Save the automatic link check permission');
    changes.clear();
    renderLinks();
    await waitFor(() => imagePreview(imageLink)?.naturalWidth === 4, 'Render the decoded JPEG');
    const automaticRequests = [
      ...manualRequests,
      ...[imageUrl, pageUrl, unsupportedUrl, malformedUrl].map((url) => 'GET ' + url),
    ];
    expectRequests(automaticRequests, 'Keep off-screen links idle after granting permission');
    expect(
      [pageLink, unsupportedLink, malformedLink].every(showsOnlyLink),
      'Keep unsupported and invalid responses free of preview UI after a GET',
    );

    articleRow.scrollIntoView();
    await waitFor(
      () => articleBodyCancelled,
      'Cancel the HTML response body after the off-screen link becomes visible',
    );
    expect(
      imageLink.classList.contains('tcl-source-hidden'),
      'Replace the successfully previewed link',
    );
    const articleLink = articleRow.querySelector('a');
    expect(
      articleLink && showsOnlyLink(articleLink),
      'Keep the HTML link clickable in preview-only mode',
    );
    expectRequests(
      [...automaticRequests, 'GET ' + articleUrl],
      'Check a newly visible link with one GET and no HEAD under automatic permission',
    );
    const usesPrivateFetchOptions = requests.every(
      ({ options }) =>
        options?.credentials === 'omit' &&
        options.redirect === 'error' &&
        options.referrerPolicy === 'no-referrer',
    );
    expect(usesPrivateFetchOptions, 'Check links without credentials, redirects, or a referrer');

    const list = settingsPanel.querySelector('.tcl-preview-sites');
    const row = siteRow(settingsPanel, origin);
    expect(list?.childElementCount === 2 && row, 'Group overlapping permissions by origin');
    const toggle = row.querySelector('button[aria-expanded]');
    expect(toggle?.textContent === new URL(origin).host, 'Display the host without its scheme');
    expect(toggle instanceof HTMLButtonElement, 'Offer keyboard access to site settings');
    toggle.click();
    await waitFor(() => toggle.getAttribute('aria-expanded') === 'true', 'Expand site rules');
    const hideModeOption = () =>
      settingsPanel.querySelector('select[name="mediaMode"] option[value="hide"]');
    await waitFor(
      () => hideModeOption()?.textContent === 'Hide image links',
      'Describe the hide mode in the Links tab',
    );
    const mode = row.querySelector('select');
    expect(mode?.value === 'auto' && !sites.headers.has(origin), 'Save one mode from chat');
    const images = row.querySelector('input');
    expect(images?.checked, 'Show the image choice separately');
    images.click();
    mode.value = 'off';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    await nextFrames(2);
    expect(images.checked && mode.value === 'auto', 'Ignore untrusted site changes');
    const chooseMode = (choice: 'ask' | 'off' | 'auto') => {
      // Start a new typeahead search for the first letter of each option.
      mode.blur();
      mode.focus({ preventScroll: true });
      requestInput(choice);
    };
    chooseMode('ask');
    await waitFor(() => !sites.link.has(origin) && sites.headers.has(origin), 'Ask before loading');
    expect(
      keepsPreview(knownImageLink),
      'Revoking link checks preserves the preview of the recognized image URL',
    );
    imageLink.scrollIntoView({ block: 'center' });
    await waitFor(
      () => previewButton(imageLink, 'once')?.getAttribute('aria-disabled') === 'false',
      'Choosing Ask replaces automatic downloads with header checks',
    );
    expect(document.activeElement === mode, 'Keep keyboard focus on the selected rule');
    expect(sites.link.has(savedLinkOrigin), 'Keep a different existing permission');
    expect(sites.image.has(origin), 'Keep the original image permission in storage');
    expect(!imageLink.classList.contains('tcl-source-hidden'), 'Restore the original link');

    chooseMode('off');
    await waitFor(() => !sites.headers.has(origin), 'Revoke header checks separately');
    expect(showsOnlyLink(imageLink), 'Remove the consent controls after revoking header checks');
    expect(document.activeElement === mode, 'Keep the selector focused while the site remains');
    expect(keepsPreview(manualImageLink), 'Keep a one-time preview');
    chooseMode('auto');
    await waitFor(() => sites.link.has(origin), 'Enable automatic checks in settings');
    await waitFor(
      () => imagePreview(imageLink)?.naturalWidth === 4,
      'Automatically download the image',
    );
    const status = () => settingsPanel.querySelector('#status')?.textContent;
    const { sendMessage } = chrome.runtime;
    try {
      Object.assign(chrome.runtime, { sendMessage: async () => ({ ok: false }) });
      mode.blur();
      mode.focus({ preventScroll: true });
      requestInput('failed-ask');
      await waitFor(() => status()?.includes('Could not save'), 'Reject the first switch to Ask');
    } finally {
      chrome.runtime.sendMessage = sendMessage;
    }
    const beforeRepeat = requests.length;
    headerInput.value = new URL(origin).hostname;
    headerInput.focus({ preventScroll: true });
    requestInput('repeat-headers');
    await waitFor(
      () => headerInput.value === '' && status() === 'Saved',
      'Confirm adding the site',
    );
    expect(
      row.querySelector('select')?.value === 'ask' &&
        sites.headers.has(origin) &&
        !sites.link.has(origin),
      'Adding an automatic site must replace its link mode with Ask',
    );
    imageLink.scrollIntoView({ block: 'center' });
    await waitFor(() => previewButton(imageLink, 'once'), 'Ask for consent again');
    const checks = requests.slice(beforeRepeat).filter(({ url }) => url === imageUrl);
    expect(
      checks.length && checks.every(({ options }) => options?.method === 'HEAD'),
      'Only check headers after adding the site again',
    );
    await checkForgetSite(settingsPanel, () => sites);
  } finally {
    settingsLifetime.abort();
    settingsPanel.remove();
    unwatchSites();
    window.fetch = originalFetch;
    previews.clear();
    changes.clear();
    chat.remove();
    style.remove();
  }
}

async function checkForgetSite(panel: HTMLElement, getSites: () => PreviewSites): Promise<void> {
  const origin = 'https://grouped.example.test';
  const otherPort = origin + ':8443';
  const target = backgroundPreviewTarget(origin + ':443/image.png');
  expect(target?.url.origin === origin, 'Normalize the default HTTPS port for saved approval');
  expect(target.permission.origins[0] === origin + '/*', 'Request Chrome access for this host');
  expect(
    !backgroundPreviewTarget(otherPort + '/image.png'),
    'Exclude other ports from background previews',
  );
  const sites = getSites();
  chromePreviewGrants.add(origin + '/*');
  await chrome.storage.local.set({
    previewSites: [...sites.image, origin, otherPort],
    linkCheckSites: [...sites.link, origin],
    previewHeaderSites: [...sites.headers, origin],
    backgroundPreviewSites: [...sites.background, origin],
  });
  await waitFor(() => siteRow(panel, origin) && siteRow(panel, otherPort), 'Keep distinct ports');
  const row = siteRow(panel, origin);
  expect(
    row?.querySelector('select')?.value === 'auto',
    'Automatic checks take precedence over legacy header checks',
  );
  const forget = row?.querySelector<HTMLButtonElement>('.tcl-forget-site');
  expect(forget, 'Offer one action to forget the whole site');
  const updates: string[][] = [];
  const record = (changes: Record<string, chrome.storage.StorageChange>) => {
    updates.push(Object.keys(changes));
  };
  chrome.storage.local.onChanged.addListener(record);
  try {
    forget.click();
    await nextFrames(2);
    expect(row?.isConnected && !updates.length, 'Ignore a synthetic forget click');
    forget.focus();
    requestInput('forget-all');
    await waitFor(() => !siteRow(panel, origin), 'Forget the entire site');
    expect(updates.length === 1 && updates[0].length === 4, 'Revoke all choices in one update');
    const remaining = getSites();
    expect(
      Object.values(remaining).every((set) => !set.has(origin)),
      'Clear every saved choice',
    );
    expect(!chromePreviewGrants.has(origin + '/*'), 'Remove the optional browser grant');
    expect(remaining.image.has(otherPort), 'Keep the other port');
    expect(siteRow(panel, otherPort)?.contains(document.activeElement), 'Focus the adjacent host');
  } finally {
    chrome.storage.local.onChanged.removeListener(record);
  }
}

function chatLink(url: string) {
  const row = document.createElement('div');
  row.className = 'chat-line__message';
  const body = document.createElement('span');
  body.dataset.aTarget = 'chat-line-message-body';
  const link = makeAnchor(url);
  body.append(link);
  row.append(body);
  return { row, body, link };
}

async function checkBlockedLink(): Promise<void> {
  const site = 'https://news.example.test';
  const { row, link } = chatLink(site + '/news');
  const methods: string[] = [];
  const fetch: typeof window.fetch = async (_url, options) => {
    methods.push(options?.method ?? 'GET');
    if (options?.method === 'HEAD') {
      return new Response(null, { headers: { 'Content-Type': 'image/jpeg' } });
    }
    throw new TypeError('Cross-origin request blocked');
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    root.append(row);
    rows.updatePreviewSites({ link: new Set([site]) });
    rows.invalidate();
    await waitFor(
      () => row.querySelector('[data-tcl-action="access"]'),
      'Offer to retry a blocked link',
    );
    const text = row.querySelector('.tcl-preview-status')?.textContent;
    expect(
      text?.includes('preview') && !text.includes('image'),
      'Avoid assuming the link is an image',
    );
    rows.updatePreviewSites({ link: new Set() });
    await nextFrames(2);
    expect(
      !row.querySelector('.tcl-preview') && link.isConnected,
      'Leave only the link in Off mode',
    );
    expect(methods.join() === 'GET', 'Disabling checks must not retry the download');

    rows.updatePreviewSites({ link: new Set([site]) });
    await waitFor(() => row.querySelector('[data-tcl-action="access"]'), 'Offer access again');
    rows.updatePreviewSites({ link: new Set(), headers: new Set([site]) });
    await waitFor(
      () => row.querySelector('[data-tcl-action="once"]'),
      'Return to header checks in Ask mode after a blocked download',
    );
    expect(
      methods.join() === 'GET,GET,HEAD',
      'Retry only when enabled and check headers in Ask mode',
    );
  });
}

async function checkInterruptedResponse(
  purpose: 'image' | 'link',
  type: string | undefined,
  backgroundSite?: string,
): Promise<void> {
  const site = backgroundSite ?? 'https://interrupted.example.test';
  const { row } = chatLink(site + (purpose === 'image' ? '/photo.jpg' : '/photo'));
  const fetch = async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (type !== 'image/jpeg') {
          controller.enqueue(Uint8Array.of(0xff, 0xd8, 0xff));
        }
      },
      pull() {
        throw new TypeError('Stream interrupted');
      },
    });
    const headers = type ? { 'Content-Type': type } : undefined;
    return new Response(body, { headers });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    root.append(row);
    rows.updatePreviewSites({
      [purpose]: new Set([site]),
      background: new Set(backgroundSite ? [backgroundSite] : []),
    });
    rows.enqueue(row);
    await waitFor(
      () => row.querySelector('[data-tcl-action="retry"]'),
      'Retry a broken body with ' + (type ?? 'no Content-Type') + ' from ' + site,
    );
    expect(
      !row.querySelector('[data-tcl-action="access"]'),
      'An interrupted body needs no host access',
    );
    if (backgroundSite) {
      expect(backgroundPortReplies.at(-1) === 'interrupted', 'Only send the interruption code');
    }
  });
}

async function checkDisabledImageRetry(): Promise<void> {
  const site = 'https://blocked.example.test';
  const { row } = chatLink(site + '/photo.jpg');
  let downloads = 0;
  const fetchImage: typeof fetch = async () => {
    downloads++;
    throw new TypeError('Cross-origin request blocked');
  };
  await withChat({ fetch: fetchImage }, async ({ root, rows }) => {
    root.append(row);
    rows.updatePreviewSites({ image: new Set([site]) });
    rows.enqueue(row);
    const retry = () => row.querySelector('[data-tcl-action="retry"]');
    await waitFor(retry, 'Offer a retry for an automatically requested image');
    rows.updatePreviewSites({ image: new Set() });
    await waitFor(
      () => row.querySelector('[data-tcl-action="once"]'),
      'Show one-time consent immediately when automatic previews are disabled',
    );
    expect(!retry() && downloads === 1, 'Drop the blocked retry without another GET');
    rows.updatePreviewSites({ image: new Set([site]) });
    await waitFor(
      () => downloads === 2 && retry(),
      'Retry normally after enabling automatic previews',
    );
  });
}

async function checkRevocationReadback(): Promise<void> {
  const { sendMessage } = chrome.runtime;
  const { get } = chrome.storage.local;
  const site = 'https://readback.example.test';
  const revoke = () => changePreviewSite({ action: 'forget', purpose: 'background', site });
  let writes = 0;
  let checks = 0;
  let grant: unknown;
  const lost = new Error('Permission lookup failed');
  Object.assign(chrome.runtime, {
    async sendMessage(message: { type: string }) {
      if (message.type === 'change-preview-site') {
        writes++;
        return { ok: false, error: 'storage' };
      }
      expect(message.type === 'has-preview-grant', 'Check only the optional grant');
      checks++;
      if (grant === lost) {
        throw lost;
      }
      return grant;
    },
  });
  try {
    const unknownGrants = [{ ok: false }, null, { ok: true, value: 'false' }, lost];
    for (grant of unknownGrants) {
      const result = await revoke();
      expect(result === 'unconfirmed', 'A failed grant check leaves the outcome unknown');
    }
    grant = { ok: true, value: true };
    const rejected = await rejectionOf(revoke());
    expect(rejected?.reason instanceof Error, 'An existing grant confirms a failed removal');
    grant = { ok: true, value: false };
    const removed = await revoke();
    expect(removed === 'saved', 'Both an absent grant and an empty list confirm revocation');
    chrome.storage.local.get = async () => {
      throw new Error('Cannot read preview sites');
    };
    const unavailable = await revoke();
    expect(unavailable === 'unconfirmed', 'An absent grant alone cannot confirm list changes');
    expect(
      writes === unknownGrants.length + 3 && checks === writes,
      'Never repeat a write or check',
    );
  } finally {
    chrome.storage.local.get = get;
    chrome.runtime.sendMessage = sendMessage;
  }
}

async function checkLostSiteReply(): Promise<void> {
  const site = 'https://lost-reply.example.test';
  const pattern = site + '/*';
  const { sendMessage } = chrome.runtime;
  const { remove } = chrome.permissions;
  const forget = () => changePreviewSite({ action: 'forget', purpose: 'all', site });
  let writes = 0;
  let deliver = true;
  Object.assign(chrome.runtime, {
    async sendMessage(message: { type: string }) {
      if (message.type !== 'change-preview-site') {
        return sendMessage(message);
      }
      writes++;
      if (deliver) {
        await sendMessage(message);
      }
      return { invalid: true };
    },
  });
  try {
    const saved = await changePreviewSite({ action: 'allow', purpose: 'link', site: site + '/' });
    expect(saved === 'saved' && writes === 1, 'Confirm the canonical origin without retrying');
    await changePreviewSite({ action: 'allow', purpose: 'headers', site });
    deliver = false;
    const partial = await changePreviewSite({ action: 'set-link-mode', mode: 'auto', site });
    expect(partial === 'unconfirmed', 'Auto also requires the header permission to be cleared');
    deliver = true;
    await forget();
    chromePreviewGrants.add(pattern);
    deliver = false;
    const missed = await forget();
    expect(missed === 'unconfirmed', 'Empty lists cannot confirm removal of a Chrome grant');
    deliver = true;
    await changePreviewSite({ action: 'allow', purpose: 'image', site });
    chrome.permissions.remove = async (permission) => {
      await remove(permission);
      throw new Error('Lost permission removal reply');
    };
    const removed = await forget();
    expect(removed === 'saved', 'Finish clearing the lists once Chrome confirms revocation');
    const images = await readPreviewSites('image');
    expect(!images.has(site) && !chromePreviewGrants.has(pattern), 'Clear both forms of access');
  } finally {
    chrome.runtime.sendMessage = sendMessage;
    chrome.permissions.remove = remove;
    await forget();
  }
}

async function checkAccessRecovery(): Promise<void> {
  const site = 'https://recovery.example.test';
  const pattern = site + '/*';
  const request = () => requestBackgroundPreviewAccess(new URL(site + '/file.jpeg'));
  const forget = () => changePreviewSite({ action: 'forget', purpose: 'all', site });
  const local = chrome.storage.local;
  const { get, set } = local;
  await changePreviewSite({ action: 'allow', purpose: 'image', site });
  try {
    local.set = async () => {
      throw new Error('Write rejected');
    };
    const initialFailure = await rejectionOf(request());
    expect(initialFailure, 'Report an unsaved grant');
    expect(!chromePreviewGrants.has(pattern), 'Roll back a newly acquired grant');

    chromePreviewGrants.add(pattern);
    const retryFailure = await rejectionOf(request());
    expect(retryFailure, 'Report a failed retry');
    expect(chromePreviewGrants.has(pattern), 'Keep a pre-existing permission on failure');
    local.set = set;
    await forget();
    expect(!chromePreviewGrants.has(pattern), 'Forget an exact grant missing from storage');
    const imageSites = await readPreviewSites('image');
    expect(!imageSites.has(site), 'Also clear the saved image choice');

    local.set = async (patch: Record<string, unknown>) => {
      await set(patch);
      throw new Error('Lost acknowledgement');
    };
    const confirmed = await request();
    expect(confirmed === true, 'Confirm a successful write after a lost reply');
    expect(chromePreviewGrants.has(pattern), 'Keep the confirmed grant');
    const saved = await changePreviewSite({ action: 'allow', purpose: 'link', site });
    expect(saved === 'saved', 'Confirm committed site changes after a storage error');
    local.set = set;
    await forget();

    local.set = async () => {
      local.get = async () => {
        throw new Error('Read failed');
      };
      throw new Error('Unknown outcome');
    };
    const unconfirmed = await rejectionOf(request());
    expect(unconfirmed, 'Report an unknown outcome');
    expect(chromePreviewGrants.has(pattern), 'Do not roll back an unverified write');
  } finally {
    Object.assign(local, { get, set });
    await forget();
  }
  for (const required of ['https://api.7tv.app', 'https://www.twitch.tv']) {
    chromePreviewGrants.add(required + '/*');
    await changePreviewSite({ action: 'forget', purpose: 'all', site: required });
    expect(chromePreviewGrants.has(required + '/*'), 'Keep mandatory host permissions');
  }
}

async function checkBackgroundAccess(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const firstSite = 'https://tubbo.lol';
  const otherSite = 'https://pictures.example.net';
  const url = firstSite + '/add30.jpg';
  const directUrl = firstSite + '/direct.jpg';
  const otherUrl = otherSite + '/sample.jpg';
  const pendingUrl = otherSite + '/pending.jpg';
  const largeUrl = otherSite + '/large.gif';
  const timeoutUrl = otherSite + '/timeout.jpg';
  let pendingSignal: AbortSignal | undefined;
  const { row } = chatLink(url);
  const { row: direct } = chatLink(directUrl);
  const { row: other } = chatLink(otherUrl);
  const requestStart = chromePreviewRequests.length;
  const requests: string[] = [];
  let directRequests = 0;
  const secondRetry = Promise.withResolvers<void>();
  function waitForAbort(signal: RequestInit['signal']): Promise<Response> {
    expect(signal, 'Pass the port abort signal to the background fetch');
    pendingSignal = signal;
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }
  const fetchImage: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    expect(
      options?.credentials === 'omit' && options.redirect === 'error',
      'Load previews without credentials or redirects',
    );
    if (url.href === directUrl) {
      expect(options?.method === 'GET', 'Download the recognized image directly');
      directRequests++;
      return new Response(jpeg);
    }
    requests.push(url.href);
    if (requests.length === 3) {
      await secondRetry.promise;
    }
    if (!chromePreviewGrants.has(url.origin + '/*')) {
      throw new TypeError('Cross-origin image fetch blocked');
    }
    switch (url.href) {
      case largeUrl:
        return new Response(null, { headers: { 'Content-Length': String(maxPreviewBytes + 1) } });
      case timeoutUrl:
        throw new DOMException('Private timeout details', 'TimeoutError');
      case pendingUrl:
        return waitForAbort(options?.signal);
      default:
        return new Response(jpeg);
    }
  };

  await withChat({ fetch: fetchImage }, async ({ root, rows }) => {
    const panel = document.createElement('div');
    root.after(panel);
    const lifetime = new AbortController();
    const { mountSettingsPanel } = await import('@/widgets/settings-panel');
    let rememberedSites: ReadonlySet<string> = new Set();
    const unwatchSites = watchPreviewSites((patch) => {
      rememberedSites = patch.image ?? rememberedSites;
      rows.updatePreviewSites(patch);
    });
    try {
      mountSettingsPanel(panel, { locale: createLocaleStore('en'), signal: lifetime.signal });
      panel.querySelector<HTMLButtonElement>('#tab-media')?.click();
      root.append(row, other, direct);
      rows.enqueue(row);
      rows.enqueue(other);
      rows.enqueue(direct);
      row.scrollIntoView();
      const previewButton = (target: HTMLElement) =>
        target.querySelector<HTMLButtonElement>('[data-tcl-action="once"]');
      const accessButton = (target: HTMLElement) =>
        target.querySelector<HTMLButtonElement>('[data-tcl-action="access"]');
      const previewImage = (target: HTMLElement) =>
        target.querySelector<HTMLImageElement>('.tcl-preview-picture img');
      await waitFor(
        () => previewButton(row) && previewButton(other) && previewButton(direct),
        'Offer previews for the visible images',
      );
      previewButton(row)?.click();
      expect(
        requests.length === 0 && chromePreviewRequests.length === requestStart,
        'Network and browser permission require a trusted selection',
      );

      // Even if Chrome already has access, Boo's worker needs the image-site choice.
      chromePreviewGrants.add(otherSite + '/*');
      for (const blockedUrl of ['blob:' + url, otherUrl]) {
        let blocked = false;
        try {
          await fetchBackgroundPreview(new URL(blockedUrl), new AbortController().signal);
        } catch {
          blocked = true;
        }
        expect(blocked && requests.length === 0, 'Reject an ineligible or unapproved image');
      }
      chromePreviewGrants.delete(otherSite + '/*');

      const directOffer = previewButton(direct);
      expect(directOffer, 'Offer a one-time preview for the directly available image');
      directOffer.focus();
      requestInput('load-direct-before-background');
      await waitFor(
        () => previewImage(direct)?.naturalWidth === 4,
        'Render the direct image before granting Chrome access',
      );
      const directPreview = direct.querySelector<HTMLAnchorElement>('.tcl-preview-link');
      expect(directPreview, 'Offer a focusable link on the direct preview');
      const directPreviewSrc = previewImage(direct)?.src;
      expect(directPreviewSrc?.startsWith('blob:'), 'Load the direct preview as a Blob');

      const offer = previewButton(row);
      expect(offer, 'Keep the one-time preview available');
      offer.focus();
      const portRequestStart = backgroundPortRequests.length;
      requestInput('try-background-once');
      await waitFor(() => accessButton(row), 'Offer Chrome access after a blocked one-time load');
      expect(
        requests.join() === url &&
          backgroundPortRequests.length === portRequestStart &&
          chromePreviewRequests.length === requestStart &&
          !rememberedSites.has(firstSite),
        'Show once tries a direct request without saving the site or asking Chrome',
      );
      const firstAccess = accessButton(row);
      expect(firstAccess === document.activeElement, 'Keep focus on the follow-up action');
      expect(
        !row.querySelector('.tcl-preview-more'),
        'Keep site consent separate from Chrome access',
      );
      const hint = row.querySelector('.tcl-preview-status');
      expect(
        firstAccess?.textContent === 'Load from tubbo.lol via extension' &&
          hint?.textContent?.includes('permission') &&
          firstAccess.getAttribute('aria-describedby') === hint.id,
        'Name the target and explain the browser prompt before requesting access',
      );
      firstAccess?.click();
      expect(chromePreviewRequests.length === requestStart, 'Ignore a synthetic grant click');
      const directRetry = row.querySelector<HTMLButtonElement>('[data-tcl-action="retry"]');
      expect(directRetry, 'Offer a direct retry alongside optional site access');
      directRetry.focus();
      requestInput('retry-direct');
      await waitFor(
        () => requests.length === 2 && accessButton(row),
        'Retry without a Chrome permission request',
      );
      expect(
        requests[1] === url && chromePreviewRequests.length === requestStart,
        'A direct retry only contacts the original site',
      );
      expect(
        document.activeElement === row.querySelector('[data-tcl-action="retry"]'),
        'Keep focus on Retry after another blocked direct request',
      );
      requestInput('retry-direct-again');
      try {
        await waitFor(() => requests.length === 3, 'Retry twice with Enter');
        expect(
          requests[2] === url && chromePreviewRequests.length === requestStart,
          'Repeated Enter must not request Chrome access',
        );
        directPreview.focus();
      } finally {
        secondRetry.resolve();
      }
      await waitFor(() => accessButton(row), 'Offer access again when the second retry fails');
      expect(document.activeElement === directPreview, 'Respect focus changes during a retry');
      const firstDownloads = [url, url, url, url];
      accessButton(row)?.focus();
      requestInput('load-background');
      await waitFor(
        () => previewImage(row)?.naturalWidth === 4,
        'Render a JPEG returned by the worker without a Content-Type',
      );
      expect(
        requests.join() === firstDownloads.join() &&
          backgroundPortRequests.at(-1) === url &&
          chromePreviewRequests.at(-1) === firstSite + '/*',
        'Fetch the selected image through the worker',
      );
      const reply = backgroundPortReplies.at(-1);
      expect(
        reply instanceof Blob && reply.type === '' && reply.size === jpeg.byteLength,
        'Send the JPEG Blob through the port without inventing a Content-Type',
      );
      expect(
        previewImage(direct)?.src === directPreviewSrc,
        'Keep the direct preview when granting Chrome access to its host',
      );

      other.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
      const remember = other.querySelector<HTMLButtonElement>('[data-tcl-action="remember"]');
      expect(remember, 'Offer to remember a separate image host');
      remember.focus();
      requestInput('try-background-remember');
      await waitFor(() => accessButton(other), 'Offer Chrome access after a blocked saved load');
      expect(
        rememberedSites.has(otherSite) &&
          requests.join() === [...firstDownloads, otherUrl].join() &&
          chromePreviewRequests.length === requestStart + 1,
        'Remember saves the site and tries the preview without asking Chrome',
      );

      declinedPreviewGrant = otherSite + '/*';
      accessButton(other)?.focus();
      requestInput('deny-other-background');
      await waitFor(
        () =>
          other.querySelector('.tcl-preview-status')?.textContent === 'Permission was not granted',
        'Keep the preview offer after Chrome declines access',
      );
      expect(
        accessButton(other)?.getAttribute('aria-describedby') ===
          other.querySelector('.tcl-preview-status')?.id,
        'Associate the retry button with the denial',
      );
      expect(
        requests.join() === [...firstDownloads, otherUrl].join(),
        'A refused grant does not load an image',
      );

      const retryAfterDenial = other.querySelector<HTMLButtonElement>('[data-tcl-action="retry"]');
      expect(retryAfterDenial, 'Keep direct retry available after Chrome denies access');
      retryAfterDenial.focus();
      requestInput('retry-after-denial');
      const afterDenial = [...firstDownloads, otherUrl, otherUrl];
      await waitFor(
        () => requests.length === afterDenial.length && accessButton(other),
        'Retry a direct download after Chrome declines access',
      );
      expect(
        requests.join() === afterDenial.join() && chromePreviewRequests.length === requestStart + 2,
        'Retry without asking Chrome again after a denial',
      );
      declinedPreviewGrant = undefined;
      accessButton(other)?.focus();
      const delayedChanges: (() => void)[] = [];
      delayedBackgroundSiteChanges = delayedChanges;
      requestInput('load-other-background');
      await waitFor(
        () => previewImage(other)?.naturalWidth === 4,
        'Load from the second domain before the storage notification arrives',
      );
      expect(
        requests.join() === [...afterDenial, otherUrl].join() &&
          chromePreviewRequests.slice(requestStart).join() ===
            [firstSite, otherSite, otherSite].map((site) => site + '/*').join(),
        'Each access request targets only the image domain and loads through the worker after approval',
      );
      const [publishBackgroundSiteChange] = delayedChanges;
      expect(delayedChanges.length === 1, 'Hold the background grant notification until now');
      delayedBackgroundSiteChanges = undefined;
      publishBackgroundSiteChange();

      const otherRow = siteRow(panel, otherSite);
      otherRow?.querySelector('button')?.click();
      await waitFor(
        () => otherRow?.querySelectorAll('input:checked').length === 2,
        'Show both grants',
      );
      const forgetRememberedSite = otherRow?.querySelector('input');
      expect(forgetRememberedSite, 'Offer to disable automatic previews for the second host');
      forgetRememberedSite.focus();
      requestInput('forget-background-autoshow');
      await waitFor(() => !rememberedSites.has(otherSite), 'Forget the saved image site');
      await waitFor(
        () => !previewImage(other) && previewButton(other),
        'Restore the one-time offer when automatic previews are disabled',
      );
      expect(siteRow(panel, otherSite), 'Keep the separate Chrome grant listed');

      const firstRow = siteRow(panel, firstSite);
      firstRow?.querySelector('button')?.click();
      await waitFor(() => firstRow?.querySelector('input:checked'), 'Show the browser grant');
      const revoke = firstRow?.querySelector<HTMLInputElement>('input:checked');
      expect(revoke, 'Keep the Chrome grant revocable');
      revoke.focus();
      requestInput('revoke-background');
      await waitFor(() => !siteRow(panel, firstSite), 'Remove the first site permission');
      await waitFor(() => !previewImage(row), 'Remove the preview after revocation');
      expect(
        previewImage(direct)?.src === directPreviewSrc,
        'Keep the direct preview after revoking Chrome access to its host',
      );
      expect(!accessButton(direct), 'Do not offer Chrome access for the retained direct preview');
      expect(
        directRequests === 1 && !backgroundPortRequests.includes(directUrl),
        'Retain the direct preview without a second GET or a worker request',
      );
      expect(
        requests.join() === [...afterDenial, otherUrl].join(),
        'Revocation does not retry the download',
      );
      expect(siteRow(panel, otherSite), 'Revoking a host keeps the other grant');
      row.scrollIntoView();
      await waitFor(() => accessButton(row), 'Offer access when the revoked preview returns');
      expect(
        !row.querySelector('[data-tcl-action="retry"]'),
        'Revoking a working grant does not imply a blocked direct request',
      );

      await checkBackgroundPort(lifetime.signal);
      await checkWorkerPriority('restore');
      await checkWorkerPriority('join');
    } finally {
      delayedBackgroundSiteChanges = undefined;
      unwatchSites();
      lifetime.abort();
      panel.remove();
    }
  });
  await checkInterruptedResponse('link', 'application/octet-stream', otherSite);

  async function checkWorkerPriority(trigger: 'restore' | 'join'): Promise<void> {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const gate = Promise.withResolvers<void>();
    // The fixture runs both queues in one realm. Hold two slots and let readPreview
    // occupy the third while both port requests wait for the worker.
    const blockers = Array.from({ length: 2 }, () => runPreviewTask(signal, () => gate.promise));
    const portStart = backgroundPortRequests.length;
    const start = requests.length;
    const target = new URL(otherSite + '/restored.jpg');
    const restored = readPreview('background-image', target, signal, {
      urgent: trigger === 'restore',
    });
    const ordinary = fetchBackgroundPreview(new URL(otherUrl), signal);
    try {
      await waitFor(
        () => backgroundPortRequests.length >= portStart + 2,
        'Queue both downloads in the worker',
      );
      const joined =
        trigger === 'join'
          ? readPreview('background-image', target, signal, { urgent: true })
          : undefined;
      gate.resolve();
      await Promise.all([ordinary, restored, joined]);
      expect(
        requests.slice(start).join() === [target.href, otherUrl].join(),
        'Prioritize a shared background download on ' + trigger,
      );
    } finally {
      gate.resolve();
      lifetime.abort();
      await Promise.allSettled([...blockers, ordinary, restored]);
    }
  }

  async function checkBackgroundPort(signal: AbortSignal): Promise<void> {
    const rejected = await rejectionOf(fetchBackgroundPreview(new URL(largeUrl), signal));
    expect(
      rejected?.reason instanceof PreviewImageError &&
        rejected.reason.reason === 'tooLarge' &&
        backgroundPortReplies.at(-1) === 'tooLarge',
      'Preserve the size error through the worker without exposing the response',
    );
    const timeout = await rejectionOf(fetchBackgroundPreview(new URL(timeoutUrl), signal));
    expect(
      timeout?.reason instanceof PreviewImageError && timeout.reason.reason === 'timeout',
      'Preserve the same timeout reason for direct and background downloads',
    );
    const oversized = new Blob([new Uint8Array(maxPreviewBytes + 1)], { type: 'image/jpeg' });
    const invalidReplies = [
      {
        reply: { type: 'image/jpeg', size: jpeg.byteLength },
        error: 'Background preview image unavailable',
      },
      {
        reply: new Blob([jpeg], { type: 'text/plain' }),
        error: 'Background preview image unavailable',
      },
      {
        reply: new Blob([], { type: 'image/jpeg' }),
        error: 'Invalid background preview image size',
      },
      { reply: oversized, error: 'Invalid background preview image size' },
    ];
    try {
      for (const { reply, error } of invalidReplies) {
        overrideBackgroundPortReply = reply;
        const failure = await rejectionOf(fetchBackgroundPreview(new URL(otherUrl), signal));
        expect(
          failure?.reason instanceof Error && failure.reason.message === error,
          'Reject invalid preview replies',
        );
      }
    } finally {
      overrideBackgroundPortReply = undefined;
    }

    const controller = new AbortController();
    const replyCount = backgroundPortReplies.length;
    const download = rejectionOf(fetchBackgroundPreview(new URL(pendingUrl), controller.signal));
    try {
      await waitFor(() => pendingSignal, 'Start the background fetch before aborting');
    } finally {
      controller.abort();
    }
    const downloadFailure = await download;
    expect(downloadFailure?.reason === controller.signal.reason, 'Reject the aborted port request');
    await waitFor(() => pendingSignal?.aborted, 'Disconnecting aborts the worker fetch');
    expect(backgroundPortReplies.length === replyCount, 'Do not reply after aborting the fetch');
  }
}

async function checkPreviewMenu(): Promise<void> {
  await import('@/app/entrypoints/twitch-channel');
  const { row, body } = chatLink('https://images.example.test/photo.png');
  row.dataset.aUser = 'viewer';
  Object.assign(row, {
    __reactFiber$fixture: { memoizedProps: { message: { id: 'preview-message' } } },
  });
  const nextRow = document.createElement('div');
  nextRow.className = 'chat-line__message test-hover';
  nextRow.textContent = 'Next message';
  // Twitch raises both the focused row and a hovered neighbor above the rest of the chat.
  const style = document.createElement('style');
  style.textContent = `
    .chat-line__message { position: relative; z-index: 1; --color-background-float: transparent; }
    .chat-line__message:focus-within, .chat-line__message.test-hover { z-index: 10; }
    .test-hover { min-height: 80px; }
  `;
  const settings: Settings = { ...defaults, deletedMode: 'highlight' };
  const fetch = async () => {
    throw new Error('Opening the menu must not fetch the image');
  };
  await withChat({ settings, fetch }, async ({ root, rows }) => {
    root.classList.add('chat-room', 'tcl-dim-deleted');
    root.append(style, row, nextRow);
    rows.enqueue(row);
    await waitFor(() => row.querySelector('.tcl-preview-more'), 'Offer a preview in chat');
    row.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
    const remember = row.querySelector('[data-tcl-action="remember"]');
    expect(remember, 'Open the automatic preview menu');
    const controls = row.querySelectorAll(
      '.tcl-preview-banner, .tcl-preview-menu, .tcl-preview-action',
    );
    const darkText = getComputedStyle(remember).color;
    for (const light of [false, true]) {
      row.classList.toggle('tw-root--theme-light', light);
      for (const control of controls) {
        expect(
          getComputedStyle(control).backgroundColor.startsWith('rgb('),
          'Keep the preview control opaque in both themes: ' + control.className,
        );
      }
      const { x, y, width, height } = remember.getBoundingClientRect();
      const stack = document.elementsFromPoint(x + width / 2, y + height / 2);
      expect(stack.includes(nextRow), 'The menu must overlap the hovered message in this test');
      expect(stack[0] === remember, 'Keep the automatic preview action above the hovered message');
    }
    expect(getComputedStyle(remember).color !== darkText, 'Adapt the menu text to the light theme');

    const notice = document.createElement('span');
    notice.dataset.aTarget = 'chat-message-deleted';
    body.replaceChildren(notice);
    rows.enqueue(row);
    await waitFor(
      () => row.querySelector('.tcl-deleted-copy .tcl-preview-banner'),
      'Restore the preview in a deleted message',
    );
    const link = row.querySelector('.tcl-deleted-copy .tcl-chat-link');
    expect(link && Number(getComputedStyle(link).opacity) < 1, 'Keep the deleted link dimmed');
    const banner = row.querySelector('.tcl-preview-banner');
    for (let element = banner; element; element = element.parentElement) {
      expect(
        getComputedStyle(element).opacity === '1',
        'Keep preview controls fully opaque in a dimmed message',
      );
    }
  });
}

function watchWithMissedSnapshot(onChange: (patch: Partial<PreviewSites>) => void) {
  const { local } = chrome.storage;
  const { get } = local;
  local.get = async () => {
    throw new Error('Lost initial preview site snapshot');
  };
  try {
    return watchPreviewSites(onChange);
  } finally {
    local.get = get;
  }
}

async function checkRetargetedPreview(png: Uint8Array<ArrayBuffer>): Promise<void> {
  const origin = 'https://old.example.test';
  const next = 'https://new.example.test/next.png';
  const requests: string[] = [];
  const fetch: typeof window.fetch = async (url) => {
    requests.push(String(url));
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    const { row, link } = chatLink(origin + '/once.png');
    root.append(row);
    rows.enqueue(row);
    const offer = () => row.querySelector<HTMLButtonElement>('[data-tcl-action="once"]');
    await waitFor(offer, 'Show the original one-time action');
    const button = offer();
    expect(button, 'Focus the original action before Twitch edits its link');
    button.focus();
    link.href = next;
    link.textContent = next;
    // Leave the row pending until Chrome has delivered the trusted click.
    let clicked = false;
    button.addEventListener('click', (event) => {
      clicked = event.isTrusted;
    });
    requestInput('retargeted-once');
    await waitFor(() => clicked, 'Activate the stale offer before processing the row');
    expect(!requests.length, 'Do not download the previous address after an in-place link edit');
    rows.enqueue(row);
    await waitFor(() => !button.isConnected && offer(), 'Offer the edited URL independently');
    expect(!requests.length, 'Do not transfer consent to the new address');
  });

  for (const outcome of ['success', 'failure']) {
    const { row, link } = chatLink(origin + '/' + outcome + '.png');
    const sibling = chatLink(link.href);
    const gate = Promise.withResolvers<Response>();
    let started = false;
    const pending: typeof window.fetch = () => {
      started = true;
      return gate.promise;
    };
    await withChat(
      { fetch: pending, settings: { ...defaults, mediaMode: 'preview' } },
      async ({ root, rows }) => {
        root.append(row, sibling.row);
        rows.updatePreviewSites({ image: new Set([origin]) });
        rows.invalidate();
        await waitFor(() => started, 'Start a shared preview');
        link.href = next;
        link.textContent = next;
        if (outcome === 'success') {
          gate.resolve(new Response(png, { headers: { 'Content-Type': 'image/png' } }));
        } else {
          gate.resolve(new Response(null, { status: 404 }));
        }
        const selector = outcome === 'success' ? '.tcl-preview-picture' : '.tcl-preview-status';
        await waitFor(() => sibling.row.querySelector(selector), 'Apply the shared ' + outcome);
        expect(!link.matches('.tcl-source-hidden'), 'Keep the edited link visible');
        expect(!row.querySelector('.tcl-preview'), 'Discard the stale ' + outcome);
      },
    );
  }
}

async function checkInlineActions(webp: Uint8Array<ArrayBuffer>): Promise<void> {
  const discordOrigin = 'https://media.discordapp.net';
  const onceUrl =
    discordOrigin + '/attachments/123/456/latest.png?ex=123&is=456&hm=abc&format=webp';
  const laterUrl =
    discordOrigin + '/attachments/123/789/another.png?ex=123&is=456&hm=def&format=webp';
  const once = chatLink(onceUrl);
  const later = chatLink(laterUrl);
  const saved = chatLink('https://giphy.com/gifs/boo-BooSave');
  const ordinary = chatLink('https://ordinary.example.test/news');
  const nextSaved = chatLink('https://giphy.com/gifs/boo-BooAuto');
  const savedUrl = 'https://i.giphy.com/BooSave.webp';
  const autoUrl = 'https://i.giphy.com/BooAuto.webp';
  const giphyGifUrl = 'https://media3.giphy.com/media/v1.fixture/DirectGif/giphy.gif?cid=boo';
  const giphyGif = chatLink(giphyGifUrl);

  const scroll = document.createElement('div');
  scroll.style.cssText = 'height: 100px; overflow: auto; overflow-anchor: none';
  once.row.style.minHeight = '250px';
  scroll.append(once.row);

  const requestStart = chromePreviewRequests.length;
  const requests: string[] = [];
  const servePreview: typeof window.fetch = async (input, options) => {
    const url = String(input);
    requests.push(options?.method + ' ' + url);
    if (url === giphyGifUrl) {
      return new Response(readBytes(samples['image/gif']), {
        headers: { 'Content-Type': 'image/gif' },
      });
    }
    return new Response(webp, { headers: { 'Content-Type': 'image/webp' } });
  };
  const banner = (row: HTMLElement) => row.querySelector('.tcl-preview-banner');
  const primary = (row: HTMLElement) =>
    row.querySelector<HTMLButtonElement>('[data-tcl-action="once"]');
  const image = (row: HTMLElement) =>
    row.querySelector<HTMLImageElement>('.tcl-preview-picture img');
  await withChat({ fetch: servePreview }, async ({ root, rows }) => {
    root.append(scroll, saved.row, ordinary.row);
    window.scrollTo(0, 0);
    const savedSite = new URL(savedUrl).origin;
    await changePreviewSite({ action: 'allow', purpose: 'image', site: savedSite });
    const { sendMessage } = chrome.runtime;
    let savedSites: ReadonlySet<string> = new Set();
    const unwatch = watchWithMissedSnapshot((patch) => {
      savedSites = patch.image ?? savedSites;
      rows.updatePreviewSites(patch);
    });
    try {
      rows.invalidate();
      await waitFor(
        () => banner(once.row) && banner(saved.row),
        'Offer visible recognized image links',
      );
      const replacementLink = makeAnchor(once.link.href);
      once.body.replaceChildren(replacementLink);
      rows.enqueue(once.row);
      await waitFor(
        () => primary(once.row),
        'Keep the first preview offer when Twitch replaces its link',
      );
      expect(requests.length === 0, 'A local offer makes no preview request before consent');

      const onceButton = primary(once.row);
      expect(onceButton, 'Offer a one-time preview');
      onceButton.focus({ preventScroll: true });
      scroll.scrollTop =
        replacementLink.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top + 1;
      expect(
        replacementLink.getBoundingClientRect().bottom < scroll.getBoundingClientRect().top &&
          onceButton.getBoundingClientRect().top >= scroll.getBoundingClientRect().top,
        'Leave the offer visible with the original link clipped',
      );
      requestInput('banner-once');
      await waitFor(() => image(once.row)?.naturalWidth === 4, 'Load once without scrolling back');
      expect(!savedSites.has(discordOrigin), 'A one-time action grants no site permission');
      expect(
        !banner(once.row) && once.row.contains(document.activeElement),
        'Move focus to the ready preview',
      );

      once.row.remove();
      rows.releaseRemoved(once.row);
      root.append(later.row);
      rows.enqueue(later.row);
      await waitFor(
        () => primary(later.row),
        'Offer a one-time preview on a new image from the same unapproved site',
      );
      expect(requests.join('\n') === 'GET ' + onceUrl, 'Request only the selected image');
      const laterButton = primary(later.row);
      expect(laterButton, 'Keep the one-time action available for the new image');
      laterButton.focus({ preventScroll: true });
      requestInput('banner-later');
      await waitFor(
        () => image(later.row)?.naturalWidth === 4,
        'Load the new Discord image on demand',
      );

      saved.row.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
      const remember = saved.row.querySelector<HTMLButtonElement>('[data-tcl-action="remember"]');
      expect(
        remember?.textContent === 'Always show images from i.giphy.com',
        'Disclose the real image host',
      );
      // The site is already saved. The worker has no change to publish through onChanged.
      let updates = 0;
      const save = Promise.withResolvers<void>();
      Object.assign(chrome.runtime, {
        async sendMessage(message: { type: string }) {
          if (message.type !== 'change-preview-site') {
            return sendMessage(message);
          }
          updates++;
          await save.promise;
          await sendMessage(message);
          throw new Error('Lost reply after remembering an existing site');
        },
      });
      const saveButton = primary(saved.row);
      expect(saveButton, 'Keep the primary action available before saving');
      try {
        remember.focus({ preventScroll: true });
        remember.click();
        const scriptedWrites = updates;
        expect(
          scriptedWrites === 0 && document.activeElement === remember,
          'Ignore a scripted save action',
        );
        requestInput('banner-remember');
        await waitFor(
          () => saveButton.getAttribute('aria-disabled') === 'true',
          'Suspend preview actions while saving site consent',
        );
        expect(document.activeElement === saveButton, 'Keep keyboard focus on the pending action');
        expect(
          !saved.row.querySelector('[data-tcl-action], .tcl-preview-more'),
          'Wait for consent before offering another action',
        );
      } finally {
        save.resolve();
      }
      await waitFor(
        () => image(saved.row)?.naturalWidth === 4,
        'Load the selected preview after confirming a saved site without a storage event',
      );
      chrome.runtime.sendMessage = sendMessage;
      expect(updates === 1, 'Recover the saved site without repeating the write');
      expect(
        savedSites.has(savedSite) && !savedSites.has('https://giphy.com'),
        'Restore the resolved image origin for later messages',
      );
      root.append(nextSaved.row);
      rows.enqueue(nextSaved.row);
      await waitFor(
        () => image(nextSaved.row)?.naturalWidth === 4,
        'Load a later visible image automatically',
      );

      const requestCount = requests.length;
      root.append(giphyGif.row);
      giphyGif.row.scrollIntoView();
      rows.enqueue(giphyGif.row);
      await waitFor(() => primary(giphyGif.row), 'Offer the direct GIF from its own GIPHY origin');
      expect(requests.length === requestCount, 'Wait for consent on the direct GIF origin');
      primary(giphyGif.row)?.focus();
      requestInput('banner-giphy-gif');
      await waitFor(() => image(giphyGif.row)?.naturalWidth === 4, 'Show the direct GIPHY GIF');
      expect(
        requests.join('\n') ===
          [onceUrl, laterUrl, savedUrl, autoUrl, giphyGifUrl].map((url) => 'GET ' + url).join('\n'),
        'Use each expected URL, including the complete direct GIF URL, exactly once',
      );
      expect(
        chromePreviewRequests.length === requestStart,
        'Never ask Chrome for a direct preview',
      );
      expect(!banner(ordinary.row), 'Leave ordinary links without a preview offer');
      expect(
        !banner(saved.row) && !banner(nextSaved.row),
        'Leave only previews after authorization',
      );
    } finally {
      chrome.runtime.sendMessage = sendMessage;
      unwatch();
    }
  });
}

async function checkRevokedUnobservedGrant(png: Uint8Array<ArrayBuffer>): Promise<void> {
  const site = 'https://missed.example.test';
  const { row, link } = chatLink(site + '/photo.png');
  await requestBackgroundPreviewAccess(new URL(link.href));
  let downloads = 0;
  const fetch = async () => {
    downloads++;
    if (downloads === 1) {
      throw new TypeError('Blocked direct request');
    }
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    const unwatch = watchWithMissedSnapshot((patch) => rows.updatePreviewSites(patch));
    const action = (name: 'once' | 'access') =>
      row.querySelector<HTMLButtonElement>('[data-tcl-action="' + name + '"]');
    try {
      root.append(row);
      rows.enqueue(row);
      await waitFor(() => action('once'), 'Offer a one-time download after missing the site list');
      action('once')?.focus();
      requestInput('missed-grant-once');
      await waitFor(() => action('access'), 'Offer the existing Chrome grant');
      action('access')?.focus();
      requestInput('missed-grant-access');
      await waitFor(
        () => row.querySelector('img')?.naturalWidth,
        'Load before the grant is revoked',
      );
      row.hidden = true;
      await waitFor(() => row.querySelector('canvas'), 'Release the hidden preview');
      await changePreviewSite({ action: 'forget', purpose: 'background', site });
      row.hidden = false;
      await waitFor(
        () => action('access') || row.querySelector('img'),
        'Resolve the returning row',
      );
      expect(
        action('access') && !row.querySelector('img') && downloads === 2,
        'Revocation must discard the cached image even after a missed initial snapshot',
      );
    } finally {
      unwatch();
    }
  });
}

async function checkMissedHeaderSite(outcome: 'restored' | 'revoked' | 'failed' | 'closed') {
  const { mountSettingsPanel } = await import('@/widgets/settings-panel');
  const host = 'existing.example.test';
  const site = 'https://' + host;
  await changePreviewSite({ action: 'allow', purpose: 'headers', site });
  const panel = document.createElement('div');
  const lifetime = new AbortController();
  const release = Promise.withResolvers<void>();
  const { local } = chrome.storage;
  const { get, set } = local;
  let snapshots = 0;
  let stopChat: (() => void) | undefined;
  let captured = false;
  let writes = 0;
  Object.assign(local, {
    async get(keys: string | string[]) {
      if (outcome === 'restored' && Array.isArray(keys) && keys.includes('language')) {
        throw new Error('Settings unavailable during the independent site update');
      }
      if (
        !Array.isArray(keys) ||
        !keys.includes('previewHeaderSites') ||
        !keys.includes('previewSites')
      ) {
        return get(keys);
      }
      snapshots++;
      if (snapshots === 1) {
        throw new Error('Lost initial preview site snapshot');
      }
      if (outcome === 'revoked' && snapshots > 2) {
        throw new Error('The chat cannot read a separate snapshot');
      }
      const snapshot = await get(keys);
      captured = true;
      await release.promise;
      if (outcome === 'failed') {
        throw new Error('Lost refreshed preview site snapshot');
      }
      return snapshot;
    },
    async set(patch: Record<string, unknown>) {
      writes++;
      await set(patch);
    },
  });
  document.body.append(panel);
  try {
    mountSettingsPanel(panel, { locale: createLocaleStore('en'), signal: lifetime.signal });
    if (outcome === 'revoked') {
      stopChat = watchWithMissedSnapshot(() => {});
    }
    panel.querySelector<HTMLButtonElement>('#tab-media')?.click();
    panel.querySelector<HTMLElement>('#media summary')?.click();
    const input = panel.querySelector<HTMLInputElement>('[name="previewHeaderSite"]');
    const add = panel.querySelector<HTMLButtonElement>('.tcl-allow-preview-site button');
    expect(input && add && !siteRow(panel, site), 'Start without the previously saved site');
    const status = () => panel.querySelector('#status')?.textContent;
    if (outcome === 'restored') {
      await waitFor(() => status() === 'Settings unavailable', 'Explain disabled fields');
      input.value = 'bad site';
      input.focus();
      requestInput('invalid-when-unavailable');
      await waitFor(() => status()?.includes('Check the value'), 'Reject an invalid address');
      expect(status()?.includes('Settings unavailable'), 'Keep the settings load error visible');
    }
    input.value = host;
    input.focus();
    requestInput(`site-${outcome}`);
    await waitFor(() => captured, 'Refresh an existing site after missing its initial snapshot');
    expect(writes === 0, 'An already saved site needs no storage write');
    expect(!status()?.includes('Saved'), 'Do not announce success before checking the site');

    if (outcome === 'closed') {
      lifetime.abort();
      release.resolve();
      await nextFrames(1);
      expect(!panel.childElementCount && input.value === host, 'Leave the closed panel alone');
      return;
    }
    if (outcome === 'revoked') {
      await changePreviewSite({ action: 'forget', purpose: 'headers', site });
    }
    if (outcome === 'restored') {
      input.value = 'new.example.test';
    }
    release.resolve();
    await waitFor(() => add.ariaDisabled === 'false', 'Finish adding the site');
    if (outcome === 'restored') {
      expect(siteRow(panel, site), 'Show the saved permission so it can be revoked');
      expect(status()?.includes('Saved'), 'Report the confirmed mode after refresh');
      expect(input.value === 'new.example.test', 'Preserve a newer address');
      input.value = host;
      requestInput('site-known');
      await waitFor(() => input.value === '', 'A matching list confirms the entry immediately');
      await waitFor(
        () => status() === 'Settings unavailable',
        'The temporary success message must not erase the load error',
        2500,
      );
    } else {
      expect(!siteRow(panel, site), 'Never infer a grant after a revocation or a failed read');
      expect(input.value === host, 'Keep the address when the permission is still missing');
      const expected =
        outcome === 'failed'
          ? 'Could not confirm the changes were saved'
          : 'Link checking mode changed';
      expect(status()?.includes(expected) && !status()?.includes('Saved'), 'Explain ' + outcome);
    }
    expect(snapshots === 2, 'Read again only for a missing site');
    expect(writes === (outcome === 'revoked' ? 1 : 0), 'Only the concurrent revocation writes');
  } finally {
    stopChat?.();
    lifetime.abort();
    release.resolve();
    panel.remove();
    Object.assign(local, { get, set });
    await changePreviewSite({ action: 'forget', purpose: 'headers', site });
  }
}

async function checkRemovedSitePrompt(png: Uint8Array<ArrayBuffer>): Promise<void> {
  const site = 'https://saved.example.test';
  const first = chatLink(site + '/first.png');
  const later = chatLink(site + '/later.png');
  const fetch = async () => new Response(png, { headers: { 'Content-Type': 'image/png' } });
  // Saving an existing rule won't produce another storage event.
  await changePreviewSite({ action: 'allow', purpose: 'image', site });
  await withChat({ fetch }, async ({ root, rows }) => {
    const { sendMessage } = chrome.runtime;
    const unwatch = watchWithMissedSnapshot((patch) => rows.updatePreviewSites(patch));
    try {
      root.append(first.row);
      rows.enqueue(first.row);
      await waitFor(() => first.row.querySelector('.tcl-preview-more'), 'Offer the missed site');
      Object.assign(chrome.runtime, {
        async sendMessage(message: unknown) {
          const reply = await sendMessage(message);
          first.row.remove();
          rows.releaseRemoved(first.row);
          return reply;
        },
      });
      first.row.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
      requestInput('remember-removed');
      await waitFor(() => !first.row.isConnected, 'Remove the message before confirming the save');
      root.append(later.row);
      rows.enqueue(later.row);
      await waitFor(
        () => later.row.querySelector('img')?.naturalWidth === 4,
        'Remember the saved site even after the original message was removed',
      );
    } finally {
      chrome.runtime.sendMessage = sendMessage;
      unwatch();
    }
  });
}

async function nextFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

async function checkPreviewQueue(): Promise<void> {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const run = (name: string, signal = new AbortController().signal, isUrgent = false) =>
    runPreviewTask(
      signal,
      () => {
        const { promise, resolve } = Promise.withResolvers<string>();
        started.push(name);
        finish.set(name, () => resolve(name));
        return promise;
      },
      isUrgent,
    );
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  const ordinary = ['first', 'second', 'third', 'fourth'].map((name) => run(name));
  const dropped = new AbortController();
  const droppedTask = run('dropped', dropped.signal);
  const urgentTask = run('urgent', undefined, true);
  await settle();
  expect(started.join() === 'first,second,third', 'Run three preview tasks at a time');
  dropped.abort();
  const taskRejected = await rejectionOf(droppedTask);
  expect(taskRejected?.reason === dropped.signal.reason, 'Drop an aborted task before it starts');
  finish.get('first')?.();
  await settle();
  expect(started.at(-1) === 'urgent', 'Start the user-selected preview before waiting ones');
  finish.get('second')?.();
  await settle();
  expect(
    started.join() === 'first,second,third,urgent,fourth',
    'Start waiting previews in order and skip a dropped one',
  );
  for (const name of ['third', 'urgent', 'fourth']) {
    finish.get(name)?.();
  }
  const results = await Promise.all([...ordinary, urgentTask]);
  expect(results.join() === 'first,second,third,fourth,urgent', 'Return each task result');

  const error = new Error('Preview failed');
  const { signal } = new AbortController();
  const failed = runPreviewTask(signal, () => {
    throw error;
  });
  const next = ['one', 'two', 'three'].map((name) => run(name));
  const failure = await rejectionOf(failed);
  expect(failure?.reason === error, 'Return a synchronous task error to its caller');
  await settle();
  expect(started.slice(-3).join() === 'one,two,three', 'Release the preview slot after an error');
  for (const name of ['one', 'two', 'three']) {
    finish.get(name)?.();
  }
  await Promise.all(next);
}

async function checkHeaderQueue(): Promise<void> {
  const origin = 'https://queue.example.test';
  const requests: string[] = [];
  const gate = Promise.withResolvers<void>();
  const fetch: typeof window.fetch = async (_url, options) => {
    requests.push(options?.method ?? 'GET');
    await gate.promise;
    return new Response(null, { status: 404 });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    root.style.cssText = 'position: fixed; inset: 0';
    root.append(chatLink(origin + '/file.jpg').row);
    rows.updatePreviewSites({ image: new Set([origin]), headers: new Set([origin]) });
    rows.invalidate();
    try {
      await waitFor(() => requests.length === 1, 'Start one image download');
      for (let index = 0; index < 4; index++) {
        const { row } = chatLink(origin + '/file' + index);
        root.append(row);
        rows.enqueue(row);
      }
      await waitFor(() => requests.length >= 3, 'Fill the remaining slots with header checks');
      await nextFrames(2);
      expect(requests.join() === 'GET,HEAD,HEAD', 'Header checks share the three download slots');
    } finally {
      gate.resolve();
    }
    await waitFor(() => requests.length === 5, 'Resume waiting checks as slots open');
  });
}

async function checkReusedPreviewRow(author: string, intermediateId: string): Promise<void> {
  await import('@/app/entrypoints/twitch-channel');
  const origin = 'https://reused.example.test';
  const { row, body, link } = chatLink(origin + '/latest.png');
  row.dataset.aUser = author;
  const props = { message: { id: 'first' } };
  Object.assign(row, { __reactFiber$fixture: { memoizedProps: props } });
  let downloads = 0;
  const fetch = async () => {
    downloads++;
    return new Response(canvasImage('image/png', downloads * 4, 4), {
      headers: { 'Content-Type': 'image/png' },
    });
  };
  await withChat({ fetch }, async ({ root, rows }) => {
    root.classList.add('chat-room');
    root.append(row);
    rows.updatePreviewSites({ image: new Set([origin]) });
    rows.enqueue(row);
    const width = () => row.querySelector('img')?.naturalWidth;
    await waitFor(() => width() === 4, 'Show the first version of the image');
    for (const id of [intermediateId, 'second']) {
      row.hidden = true;
      await waitFor(() => row.querySelector('canvas'), 'Cache the hidden message');
      props.message = { id };
      body.replaceChildren(makeAnchor(link.href));
      rows.enqueue(row);
      await nextFrames(2);
      row.hidden = false;
      await waitFor(width, 'Show the replacement link');
      if (id !== 'second') {
        expect(width() === 4, 'Keep the cache when only the anchor changes');
      } else {
        expect(width() === 8, 'Fetch the current image when a new message reuses the same row');
      }
    }
    props.message = { id: '' };
    body.replaceChildren('Changed ', makeAnchor(link.href));
    rows.enqueue(row);
    await waitFor(() => width() === 12, 'Reload after an edit while the message ID is missing');
    props.message = { id: 'third' };
    body.replaceChildren('Changed ', makeAnchor(link.href));
    rows.enqueue(row);
    await waitFor(width, 'Restore the edited link when its ID becomes available');
    expect(
      width() === 12 && downloads === 3,
      'Keep the current preview when a new message already replaced the previous text',
    );
  });
}

function evictOlderPreviews(count: number, blob: Blob): void {
  const keys = Array.from({ length: count }, () =>
    cachePreview({ blob, size: { width: 1, height: 1 } }),
  );
  for (const key of keys) {
    expect(takeCachedPreview(key)?.blob === blob, 'Keep the newest ' + count + ' cached previews');
  }
}

async function checkFailedRestoreFocus(mediaMode: 'both' | 'preview'): Promise<void> {
  const origin = 'https://restore.example.test';
  const settings = { ...defaults, mediaMode };
  const png = canvasImage('image/png');
  for (const moveFocus of [false, true]) {
    const { row, link } = chatLink(origin + '/missing.png');
    const next = document.createElement('button');
    const restore = Promise.withResolvers<Response>();
    let requests = 0;
    const fetch = async () => {
      requests++;
      if (requests === 1) {
        return new Response(png, { headers: { 'Content-Type': 'image/png' } });
      }
      return restore.promise;
    };
    await withChat({ settings, fetch }, async ({ root, rows }) => {
      root.append(row, next);
      rows.updatePreviewSites({ image: new Set([origin]) });
      rows.enqueue(row);
      await waitFor(() => row.querySelector('img'), 'Load the preview before eviction');
      row.hidden = true;
      await waitFor(() => row.querySelector('canvas'), 'Cache the hidden preview');
      // Evict by entry count with images well below the byte limit.
      evictOlderPreviews(64, new Blob([png]));
      row.hidden = false;
      await waitFor(() => requests === 2, 'Reload the evicted preview');
      const placeholder = row.querySelector<HTMLAnchorElement>('.tcl-preview-link');
      expect(placeholder, 'Keep the placeholder link during the download');
      placeholder.focus();
      expect(document.activeElement === placeholder, 'Focus the placeholder');
      if (moveFocus) {
        next.focus();
      }
      restore.resolve(new Response(null, { status: 404 }));
      await waitFor(() => row.querySelector('[data-tcl-action="retry"]'), 'Offer a retry');
      expect(
        document.activeElement === (moveFocus ? next : link),
        'Return focus to the original link only if still on the placeholder in ' + mediaMode,
      );
    });
  }
}

async function checkOffscreenPreviews(mediaMode: 'both' | 'preview'): Promise<void> {
  const origin = 'https://offscreen.example.test';
  // Non-square images larger than the 200 px preview box check both size limits.
  const tall = chatLink(origin + '/tall.png');
  const wide = chatLink(origin + '/wide.png');
  const images = new Map([
    [tall.link.href, canvasImage('image/png', 300, 600)],
    [wide.link.href, canvasImage('image/png', 600, 150)],
  ]);
  const spacer = () => {
    const element = document.createElement('div');
    element.style.height = '1000px';
    return element;
  };
  const scroll = document.createElement('div');
  scroll.style.cssText = 'height: 200px; overflow: auto; overflow-anchor: none';
  scroll.append(tall.row, spacer(), wide.row, spacer());

  const requests: string[] = [];
  const cancelled: string[] = [];
  let holdsRequests = false;
  const serveImages: typeof window.fetch = async (input, options) => {
    const url = String(input);
    requests.push(url);
    if (holdsRequests) {
      return new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => {
          cancelled.push(url);
          reject(options.signal?.reason);
        });
      });
    }
    return new Response(images.get(url), { headers: { 'Content-Type': 'image/png' } });
  };
  const revoked = new Set<string>();
  const image = (row: HTMLElement) =>
    row.querySelector<HTMLImageElement>('.tcl-preview-picture img[src]');
  const placeholder = (row: HTMLElement) => row.querySelector('.tcl-preview-placeholder');
  const requestCount = (url: string) => requests.filter((request) => request === url).length;
  // Puts the top of `element` at `offset` px below the top of the chat area.
  const scrollTo = (element: Element, offset: number) => {
    scroll.scrollTop +=
      element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - offset;
  };
  const label = ' in ' + mediaMode + ' mode';
  const settings = { ...defaults, mediaMode };

  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => {
    revoked.add(url);
    originalRevoke.call(URL, url);
  };
  try {
    await withChat({ settings, fetch: serveImages }, checkScrolling);
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }

  async function checkScrolling({ root, rows }: TestChat): Promise<void> {
    root.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 300px';
    root.append(scroll);
    rows.updatePreviewSites({ image: new Set([origin]) });
    rows.invalidate();
    for (const { row, link, naturalWidth } of [
      { ...tall, naturalWidth: 300 },
      { ...wide, naturalWidth: 600 },
    ]) {
      const url = link.href;
      scrollTo(row, 0);
      await waitFor(
        () => image(row)?.naturalWidth === naturalWidth,
        'Load a visible preview' + label,
      );
      const shown = image(row);
      const preview = row.querySelector('.tcl-preview');
      expect(shown && preview, 'Show the preview of ' + url);
      const { width, height } = shown.getBoundingClientRect();
      expect(
        width * shown.naturalHeight === height * shown.naturalWidth &&
          Math.max(width, height) === 200,
        'Fit the preview to the 200 px limit without stretching it' + label,
      );
      const scrollHeight = scroll.scrollHeight;
      const requested = requestCount(url);

      scrollTo(preview, -preview.getBoundingClientRect().height - 150);
      await nextFrames(3);
      expect(image(row) === shown, 'Keep a preview within 200 px of the chat area' + label);

      scrollTo(preview, -preview.getBoundingClientRect().height - 260);
      const scrollTop = scroll.scrollTop;
      await waitFor(
        () => !image(row) && placeholder(row),
        'Release a preview 200 px beyond the chat area' + label,
      );
      expect(revoked.has(shown.src), 'Revoke the Blob URL of a released preview');
      const space = placeholder(row)?.getBoundingClientRect();
      expect(
        space?.width === width && space.height === height,
        `Reserve the ${width}x${height} image box, not ${space?.width}x${space?.height}` + label,
      );
      expect(
        scroll.scrollHeight === scrollHeight && scroll.scrollTop === scrollTop,
        'Keep the chat position after releasing a preview' + label,
      );
      expect(
        link.classList.contains('tcl-source-hidden') === (mediaMode === 'preview'),
        'Keep the link state of a released preview' + label,
      );

      rows.enqueue(row);
      rows.updatePreviewSites({ image: new Set([origin]) });
      await nextFrames(3);
      expect(
        placeholder(row) && requestCount(url) === requested,
        'Keep a released preview idle while the chat renders again' + label,
      );

      const gate = Promise.withResolvers<void>();
      const signal = new AbortController().signal;
      const blockers = Array.from({ length: 3 }, () => runPreviewTask(signal, () => gate.promise));
      // Measure at insertion, before the new Blob URL has loaded its intrinsic dimensions.
      let restoredBox: DOMRect | undefined;
      const observer = new MutationObserver(() => {
        restoredBox ??= image(row)?.getBoundingClientRect();
      });
      observer.observe(preview, { childList: true, subtree: true });
      try {
        scrollTo(row, 0);
        await waitFor(
          () => image(row)?.naturalWidth === naturalWidth,
          'Restore cached image with a full queue' + label,
        );
        expect(
          restoredBox?.width === width && restoredBox.height === height,
          'Keep the placeholder dimensions from the first render of the cached image' + label,
        );
      } finally {
        observer.disconnect();
        gate.resolve();
        await Promise.all(blockers);
      }
      expect(requestCount(url) === requested, 'Reuse a downloaded image after scrolling' + label);
      expect(image(row)?.src !== shown.src, 'Create a fresh object URL after release');

      scrollTo(preview, -preview.getBoundingClientRect().height - 260);
      await waitFor(() => placeholder(row), 'Release a restored preview' + label);
      // Fill the cache with 16 MiB of other rows so this row must fetch again.
      evictOlderPreviews(4, new Blob([new Uint8Array(4 * 1024 * 1024)]));
      holdsRequests = true;
      scrollTo(row, 0);
      await waitFor(() => requestCount(url) === requested + 1, 'Start restoring the image' + label);
      scrollTo(preview, -preview.getBoundingClientRect().height - 260);
      await waitFor(() => cancelled.includes(url), 'Cancel an interrupted restore' + label);
      await nextFrames(2);
      const reserved = placeholder(row)?.getBoundingClientRect();
      expect(
        reserved?.width === width && reserved.height === height,
        'Keep the image box after cancelling a restore' + label,
      );

      holdsRequests = false;
      const beforeRestore = requestCount(url);
      const release = Promise.withResolvers<void>();
      const busy = Array.from({ length: 3 }, () => runPreviewTask(signal, () => release.promise));
      const ordinary = runPreviewTask(signal, async () => requests.push('ordinary'));
      try {
        scrollTo(row, 0);
        await nextFrames(3);
      } finally {
        release.resolve();
        await Promise.all([...busy, ordinary]);
      }
      await waitFor(() => image(row), 'Restore a preview that returns' + label);
      expect(
        requests.slice(-2).join() === [url, 'ordinary'].join(),
        'Restore an evicted image before new requests',
      );
      expect(requestCount(url) === beforeRestore + 1, 'Download a returning preview once' + label);
    }

    // A request that has not finished is cancelled when its link leaves the band.
    scrollTo(tall.row, 0);
    await waitFor(() => image(tall.row), 'Restore the first preview' + label);
    tall.row.remove();
    rows.releaseRemoved(tall.row);
    holdsRequests = true;
    const late = chatLink(origin + '/late.png');
    images.set(late.link.href, canvasImage('image/png', 4, 4));
    scroll.prepend(late.row);
    rows.enqueue(late.row);
    await waitFor(
      () => requestCount(late.link.href) === 1,
      'Request a preview that becomes visible' + label,
    );
    scrollTo(wide.row, 0);
    await waitFor(
      () => cancelled.includes(late.link.href),
      'Cancel a pending request 200 px beyond the chat area' + label,
    );
    expect(!late.row.querySelector('.tcl-preview'), 'Leave a cancelled preview as a link' + label);
    holdsRequests = false;
    scroll.scrollTop = 0;
    await waitFor(
      () => image(late.row)?.naturalWidth === 4,
      'Request a cancelled preview again when it returns' + label,
    );
    const downloads = requestCount(late.link.href);
    scrollTo(wide.row, 0);
    await waitFor(() => placeholder(late.row), 'Cache the offscreen preview before revocation');
    rows.updatePreviewSites({ image: new Set() });
    scroll.scrollTop = 0;
    await waitFor(
      () => late.row.querySelector('[data-tcl-action="once"]'),
      'Ask again after revocation',
    );
    expect(
      !image(late.row) && requestCount(late.link.href) === downloads,
      'Revocation prevents restoration',
    );
    rows.updatePreviewSites({ image: new Set([origin]) });
    await waitFor(() => image(late.row), 'Load again after reauthorization');
    expect(
      requestCount(late.link.href) === downloads + 1,
      'Drop the cached bytes when the site is revoked',
    );
  }
}

async function checkOversizedDecodedPreview(png: Uint8Array<ArrayBuffer>): Promise<void> {
  const origin = 'https://oversized.example.test';
  const { row, link } = chatLink(origin + '/preview.png');
  const originalDecode = HTMLImageElement.prototype.decode;
  const originalRevoke = URL.revokeObjectURL;
  let decodedUrl: string | undefined;
  let revokedUrl: string | undefined;
  HTMLImageElement.prototype.decode = async function (this: HTMLImageElement) {
    decodedUrl = this.src;
    Object.defineProperties(this, {
      naturalWidth: { value: 4001 },
      naturalHeight: { value: 4000 },
    });
  };
  URL.revokeObjectURL = (url) => {
    revokedUrl = url;
    originalRevoke(url);
  };
  const fetchImage: typeof fetch = async () =>
    new Response(png, { headers: { 'Content-Type': 'image/png' } });
  try {
    await withChat(
      { settings: { ...defaults, mediaMode: 'preview' }, fetch: fetchImage },
      async ({ root, rows }) => {
        root.append(row);
        rows.updatePreviewSites({ image: new Set([origin]) });
        rows.enqueue(row);
        row.scrollIntoView();
        await waitFor(
          () => decodedUrl && decodedUrl === revokedUrl,
          'Revoke the object URL when the decoded image exceeds the pixel limit',
        );
        expect(
          !row.querySelector('.tcl-preview-picture') && !link.matches('.tcl-source-hidden'),
          'Leave the link visible when the decoded image exceeds the pixel limit',
        );
        await waitFor(
          () =>
            row.querySelector('.tcl-preview-status')?.textContent ===
            'Image exceeds 16 megapixels.',
          'Explain oversized dimensions separately from the transfer limit',
        );
      },
    );
  } finally {
    HTMLImageElement.prototype.decode = originalDecode;
    URL.revokeObjectURL = originalRevoke;
  }
}

async function showAnimationPreviews(): Promise<void> {
  const strip = document.createElement('div');
  strip.style.display = 'flex';
  document.body.append(strip);
  const originalFetch = window.fetch;
  const { signal } = new AbortController();
  try {
    for (const type of ['image/apng', 'image/gif'] as const) {
      const bytes = readBytes(samples[type]);
      window.fetch = async () => new Response(bytes, { headers: { 'Content-Type': type } });
      const blob = await fetchPreviewImage(new URL('https://images.example.test/frame'), signal);
      const image = new Image(4, 4);
      image.dataset.animationSample = type;
      image.src = URL.createObjectURL(blob);
      strip.append(image);
      await image.decode();
    }
  } finally {
    window.fetch = originalFetch;
  }
}

async function exercisePreviews(): Promise<void> {
  // Runs first, while no preview holds a slot.
  await checkPreviewQueue();
  await checkHeaderQueue();
  const png = canvasImage('image/png');
  const jpeg = canvasImage('image/jpeg');
  const webp = canvasImage('image/webp');
  await checkPreviewDownloads(jpeg);
  checkProviderLinks();
  for (const extension of ['AVIF', 'tif', 'TiFf']) {
    checkUnsupportedImageLink(extension);
  }
  await checkSiteRenderScope();
  await checkPinnedLinks();
  await checkMenuPosition('bottom');
  await checkMenuPosition('top');
  await checkMenuPosition('middle');
  await checkDirectJpeg(jpeg);
  await checkFailedImageRetry();
  await checkRetryWithCachedCopy();
  await checkFailureMessages();
  await checkBlockedLink();
  await checkInterruptedResponse('image', 'image/jpeg');
  await checkInterruptedResponse('link', 'image/jpeg');
  await checkInterruptedResponse('link', 'application/octet-stream');
  await checkInterruptedResponse('link', undefined);
  await checkExtensionlessLinks(jpeg);
  await checkDisabledImageRetry();
  await checkAccessRecovery();
  await checkLostSiteReply();
  await checkRevocationReadback();
  await checkBackgroundAccess(jpeg);
  await checkPortDisconnects(jpeg);
  await checkPreviewMenu();
  await checkRetargetedPreview(png);
  await checkInlineActions(webp);
  await checkRevokedUnobservedGrant(png);
  await checkReusedPreviewRow('sam', 'first');
  await checkReusedPreviewRow('', 'first');
  await checkReusedPreviewRow('sam', '');
  await checkFailedRestoreFocus('both');
  await checkFailedRestoreFocus('preview');
  await checkRemovedSitePrompt(png);
  for (const outcome of ['restored', 'revoked', 'failed', 'closed'] as const) {
    await checkMissedHeaderSite(outcome);
  }
  await checkOffscreenPreviews('both');
  await checkOffscreenPreviews('preview');
  await checkOversizedDecodedPreview(png);
  await showAnimationPreviews();
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
const requestInput = fixtureActions(result, 'previewConsent');
void runFixture(result, exercisePreviews);
