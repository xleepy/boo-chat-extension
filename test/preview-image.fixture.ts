import {
  fetchBackgroundPreview,
  fetchPreviewImage,
  runPreviewTask,
} from '@/entities/preview-image';
import { watchPreviewSites } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { defaults } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import { MessagePreviews } from '@/features/link-previews';
import { createLocaleStore } from '@/shared/i18n';
import { ChatRows } from '@/widgets/chat-messages';
import chatStyles from '../extension/chat.css';
import { maxPreviewBytes } from '../src/entities/preview-image/api/raster-budget';
import { rasterPreviewPreparers } from '../src/entities/preview-image/api/raster-metadata';
import {
  MessageChanges,
  MessageRenderer,
} from '../src/widgets/chat-messages/model/message-content';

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

const animationSamples = [
  { type: 'image/apng', terminatorLength: 12 },
  { type: 'image/gif', terminatorLength: 1 },
] as const;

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

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function preparePreview(
  type: string,
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> | undefined {
  try {
    return rasterPreviewPreparers.get(type)?.(bytes);
  } catch {
    return;
  }
}

function joinBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function pngChunk(type: string, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(12 + payload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 1) {
        crc = (crc >>> 1) ^ 0xedb88320;
      } else {
        crc >>>= 1;
      }
    }
  }
  view.setUint32(chunk.length - 4, crc ^ 0xffffffff);
  return chunk;
}

function frameControl(sequence: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(26);
  const view = new DataView(data.buffer);
  view.setUint32(0, sequence);
  view.setUint32(4, 1);
  view.setUint32(8, 1);
  view.setUint16(20, 1);
  view.setUint16(22, 30);
  return pngChunk('fcTL', data);
}

function animatedPng(
  frameCount: number,
  defaultImage: 'first-frame' | 'poster',
): Uint8Array<ArrayBuffer> {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const control = new Uint8Array(8);
  new DataView(control.buffer).setUint32(0, frameCount);
  // Deflated RGB scanline for a single red pixel, with filter 0.
  const pixels = readBytes('eJxj+M/AAAADAQEA');
  const chunks = [signature, pngChunk('IHDR', header), pngChunk('acTL', control)];
  let sequence = 0;
  let firstExtraFrame = 0;
  if (defaultImage === 'first-frame') {
    chunks.push(frameControl(sequence++));
    firstExtraFrame = 1;
  }
  chunks.push(pngChunk('IDAT', pixels));
  for (let frame = firstExtraFrame; frame < frameCount; frame++) {
    chunks.push(frameControl(sequence++));
    const data = new Uint8Array(4 + pixels.length);
    new DataView(data.buffer).setUint32(0, sequence++);
    data.set(pixels, 4);
    chunks.push(pngChunk('fdAT', data));
  }
  chunks.push(pngChunk('IEND', new Uint8Array()));
  return joinBytes(chunks);
}

function checkApngFrameBudget(): void {
  const cases = [
    { frames: 512, defaultImage: 'first-frame', accepted: true },
    { frames: 513, defaultImage: 'first-frame', accepted: false },
    { frames: 511, defaultImage: 'poster', accepted: true },
    { frames: 512, defaultImage: 'poster', accepted: false },
  ] as const;
  for (const { frames, defaultImage, accepted } of cases) {
    const bytes = animatedPng(frames, defaultImage);
    for (const input of [bytes, bytes.subarray(0, -12)]) {
      expect(
        Boolean(preparePreview('image/apng', input)) === accepted,
        'APNG frame budget for ' + frames + ' and ' + defaultImage,
      );
    }
  }

  for (const frames of [4, 5]) {
    const bytes = animatedPng(frames, 'first-frame').subarray(0, -12);
    const header = new DataView(bytes.buffer);
    header.setUint32(16, 4000);
    header.setUint32(20, 4000);
    expect(
      Boolean(preparePreview('image/apng', bytes)) === (frames === 4),
      'Limit the total canvas pixels of APNG frames to 64 million',
    );
  }
}

function checkGifFrameBudget(): void {
  const gif = readBytes(samples['image/gif']);
  const offsets = Array.from(gif.keys()).filter(
    (offset) => gif[offset] === 0x21 && gif[offset + 1] === 0xf9 && gif[offset + 2] === 4,
  );
  expect(offsets.length === 2, 'The fixture has one graphic control extension per frame');
  const secondFrameStart = offsets[1];
  const prefix = gif.subarray(0, secondFrameStart);
  const frame = gif.subarray(secondFrameStart, -1);
  for (const frames of [512, 513]) {
    const input = joinBytes([prefix, ...Array.from({ length: frames - 1 }, () => frame)]);
    expect(
      Boolean(preparePreview('image/gif', input)) === (frames === 512),
      'Limit GIFs without a trailer to 512 frames',
    );
  }
}

function checkPreviewTerminators(png: Uint8Array<ArrayBuffer>): void {
  for (const [type, bytes] of [
    ['image/png', png],
    ...animationSamples.map(({ type }) => [type, readBytes(samples[type])] as const),
  ] as const) {
    const withTrailingData = joinBytes([bytes, new Uint8Array(4)]);
    expect(
      preparePreview(type, withTrailingData) === withTrailingData,
      'Accept bytes after the image terminator for ' + type,
    );
  }

  const pngWithoutIend = png.subarray(0, -12);
  const textChunk = pngChunk('tEXt', new TextEncoder().encode('Title\0Example'));
  const pngWithPartialText = joinBytes([pngWithoutIend, textChunk.subarray(0, -1)]);
  expect(
    preparePreview('image/png', pngWithPartialText) === pngWithPartialText,
    'Delegate chunks after the first static IDAT to Chrome',
  );

  for (const { type, terminatorLength } of animationSamples) {
    const bytes = readBytes(samples[type]);
    for (const missing of new Set([1, terminatorLength])) {
      const restored = preparePreview(type, bytes.subarray(0, -missing));
      expect(
        restored?.length === bytes.length && restored.every((byte, index) => byte === bytes[index]),
        'Restore the missing terminator bytes for ' + type,
      );
    }
    expect(
      !preparePreview(type, bytes.subarray(0, -terminatorLength - 1)),
      'Reject a truncation inside the final data block for ' + type,
    );
  }

  const maxBytes = 5 * 1024 * 1024;
  const apng = readBytes(samples['image/apng']).subarray(0, -12);
  const fdAT = new TextEncoder().encode('fdAT');
  const lastFrameData = apng.findIndex((_, offset) =>
    fdAT.every((byte, index) => byte === apng[offset + index]),
  );
  expect(lastFrameData > 4, 'The fixture has a separate data chunk for the final frame');
  expect(
    !preparePreview('image/apng', apng.subarray(0, lastFrameData - 4)),
    'Require frame data before restoring IEND after a frame control chunk',
  );

  // The padding chunk and the restored IEND each add 12 bytes of framing.
  const padding = pngChunk('npAd', new Uint8Array(maxBytes - apng.length - 24));
  expect(
    preparePreview('image/apng', joinBytes([apng, padding]))?.byteLength === maxBytes,
    'Allow a restored preview of exactly 5 MiB',
  );
  // A complete, empty ancillary chunk pushes the result over the byte limit.
  expect(
    !preparePreview('image/apng', joinBytes([apng, padding, pngChunk('npAd', new Uint8Array())])),
    'Count the restored terminator toward the 5 MiB limit',
  );
}

function jpegAppSegment(marker: number, contents: string): Uint8Array<ArrayBuffer> {
  const data = new TextEncoder().encode(contents);
  const segment = new Uint8Array(4 + data.length);
  segment.set([0xff, marker]);
  new DataView(segment.buffer).setUint16(2, data.length + 2);
  segment.set(data, 4);
  return segment;
}

function checkMultiPictureJpeg(jpeg: Uint8Array<ArrayBuffer>): void {
  const xmp = jpegAppSegment(0xe1, 'http://ns.adobe.com/xap/1.0/\0');
  const mpf = jpegAppSegment(0xe2, 'MPF\0');
  const retained = jpegAppSegment(0xe1, 'Exif\0\0');
  const signature = jpeg.subarray(0, 2);
  const body = jpeg.subarray(2);
  const preview = preparePreview(
    'image/jpeg',
    joinBytes([signature, xmp, mpf, retained, body, jpeg]),
  );
  expect(preview, 'Expected a preview for a multi-picture JPEG');
  const expected = joinBytes([signature, retained, body]);
  expect(
    preview.length === expected.length && preview.every((byte, index) => byte === expected[index]),
    'Keep the primary JPEG and its Exif data, then stop before the appended image',
  );
  expect(
    !preparePreview('image/jpeg', joinBytes([signature, mpf, body.subarray(0, -2)])),
    'Require the end of the primary JPEG in a multi-picture file',
  );
  const oversized = jpeg.slice();
  const frameMarker = oversized.findIndex(
    (byte, index) => byte === 0xff && oversized[index + 1] === 0xc0,
  );
  expect(frameMarker > 0, 'Expected a baseline JPEG frame from the canvas');
  const frame = new DataView(oversized.buffer);
  frame.setUint16(frameMarker + 5, 8192);
  frame.setUint16(frameMarker + 7, 8192);
  expect(
    !preparePreview('image/jpeg', joinBytes([signature, mpf, oversized.subarray(2), jpeg])),
    'Apply the pixel budget to the primary JPEG',
  );
}

function checkAvifLinks(): void {
  for (const mode of ['hide', 'both', 'preview', 'links'] as const) {
    const wrapper = document.createElement('span');
    const anchor = document.createElement('a');
    anchor.href = 'https://example.invalid/image.AVIF?size=4';
    wrapper.append(anchor);
    document.body.append(wrapper);
    const changes = new MessageChanges();
    const previews = new MessagePreviews(() => false, createLocaleStore('en'));
    const renderer = new MessageRenderer(
      { ...defaults, mediaMode: mode },
      new Map(),
      changes,
      previews,
    );
    try {
      renderer.existingLink(anchor);
      previews.finish();
      expect(
        anchor.classList.contains('tcl-source-hidden') === (mode === 'hide'),
        'AVIF link in mode ' + mode,
      );
      expect(wrapper.childElementCount === 1, 'AVIF must stay free of preview UI in mode ' + mode);
    } finally {
      previews.clear();
      changes.clear();
      wrapper.remove();
    }
  }
}

async function waitFor(check: () => unknown, message: string): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!check() && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  expect(check(), message);
}

function makeAnchor(url: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.textContent = url;
  return anchor;
}

/**
 * Runs `check` against a chat on the page: an empty `<main>` root under the extension's chat
 * styles, with ChatRows mounted on it and `fetch` in place of `window.fetch`. ChatRows renders
 * rows with `settings` once `check` calls `rows.invalidate()` or `rows.enqueue()`. Afterwards,
 * even when `check` throws, unmounts the rows, restores `window.fetch`, and removes the root
 * and the styles.
 */
async function withChat(
  { settings = defaults, fetch }: { settings?: Settings; fetch: typeof window.fetch },
  check: (chat: { root: HTMLElement; rows: ChatRows }) => Promise<void>,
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

  const requests: (string | undefined)[] = [];
  const serveJpegHeaders: typeof window.fetch = async (_input, options) => {
    requests.push(options?.method);
    return new Response(null, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  await withChat({ fetch: serveJpegHeaders }, async ({ root, rows }) => {
    root.append(pinnedRow, pinnedCard, chatRow);
    rows.updatePreviewSites('headers', new Set(['https://example.test']));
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
      requests.join(' ') === 'HEAD HEAD',
      'Only the ordinary chat row should request preview headers',
    );
  });
}

function fixtureEvent<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => listeners.delete(listener),
    emit(...args: Args) {
      for (const listener of listeners) {
        listener(...args);
      }
    },
  };
}

const backgroundPortRequests: unknown[] = [];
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
  function disconnect() {
    if (closed) {
      return;
    }
    closed = true;
    workerDisconnect.emit();
    contentDisconnect.emit();
  }
  const worker = {
    name,
    sender,
    disconnect,
    onDisconnect: workerDisconnect,
    onMessage: workerMessages,
    postMessage(message: unknown) {
      backgroundPortReplies.push(message);
      contentMessages.emit(structuredClone(overrideBackgroundPortReply ?? message));
    },
  };
  const content = {
    name,
    disconnect,
    onDisconnect: contentDisconnect,
    onMessage: contentMessages,
    postMessage(message: unknown) {
      backgroundPortRequests.push(message);
      workerMessages.emit(message);
    },
  };
  return { worker, content };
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
  const storedSettings: Record<string, unknown> = { previewSites: [origin] };
  const storageListeners = new Set<StorageListener>();
  const onRemoved = fixtureEvent<[chrome.permissions.Permissions]>();
  let receiveMessage: MessageListener | undefined;
  type FixtureWorkerPort = ReturnType<typeof previewPorts>['worker'];
  let receiveConnection: ((port: FixtureWorkerPort) => void) | undefined;
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        id: extensionId,
        getManifest: () => ({ name: 'Boo Chat Extension' }),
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
          get: async () => structuredClone(storedSettings),
          async set(patch: Record<string, unknown>) {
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
  return storedSettings;
}

async function checkExtensionlessLinks(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const origin = 'https://images.example.test';
  const savedLinkOrigin = 'https://saved.example.test';
  const storedSettings = await installPreviewStorage(origin);
  storedSettings.linkCheckSites = [savedLinkOrigin];
  const knownImageUrl = origin + '/image.jpg';
  const manualImageUrl = origin + '/manual';
  const imageUrl = origin + '/images?q=thumbnail&s=10';
  const savedLinkUrl = savedLinkOrigin + '/image';
  const jpegUrls = [knownImageUrl, manualImageUrl, imageUrl, savedLinkUrl];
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

  const sites: Record<PreviewSitePurpose, ReadonlySet<string>> = {
    image: new Set(),
    link: new Set(),
    headers: new Set(),
    background: new Set(),
  };
  const locale = createLocaleStore('en');
  const previews = new MessagePreviews((purpose, site) => sites[purpose].has(site), locale);
  function watchSites(purpose: PreviewSitePurpose): () => void {
    return watchPreviewSites(purpose, (allowedSites) => {
      sites[purpose] = allowedSites;
      previews.sync();
    });
  }
  const unwatchImageSites = watchSites('image');
  const unwatchLinkSites = watchSites('link');
  const unwatchHeaderSites = watchSites('headers');
  const changes = new MessageChanges();
  const renderer = new MessageRenderer(
    { ...defaults, mediaMode: 'preview' },
    new Map(),
    changes,
    previews,
  );
  const renderLinks = () => {
    for (const link of inlineLinks) {
      renderer.existingLink(link);
    }
    renderer.fragment(articleText, articleUrl);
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
  window.fetch = async (input, options) => {
    const url = String(input);
    requests.push({ url, options });
    if (options?.method === 'HEAD') {
      let type = 'text/html';
      if (jpegUrls.includes(url) || url === malformedUrl) {
        type = 'image/jpeg';
      } else if (url === unsupportedUrl) {
        type = 'image/svg+xml';
      }
      return new Response(null, { headers: { 'Content-Type': type } });
    }
    if (url === knownImageUrl) {
      return new Response(jpeg);
    }
    if (url === manualImageUrl) {
      return new Response(jpeg, { headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (jpegUrls.includes(url)) {
      return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (url === malformedUrl) {
      return new Response('Not a JPEG', { headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (url === articleUrl) {
      const body = new ReadableStream({
        cancel() {
          articleBodyCancelled = true;
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('<p>An ordinary web page</p>', {
      headers: { 'Content-Type': 'text/html' },
    });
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
    const headerInput = settingsPanel.querySelector<HTMLInputElement>('[name="previewHeaderSite"]');
    expect(headerInput, 'Offer a field for adding a site in the Links tab');
    headerInput.value = 'http://images.example.test';
    headerInput.focus({ preventScroll: true });
    result.dataset.previewConsent = 'invalid-site';
    await waitFor(
      () =>
        settingsPanel.querySelector('#status')?.textContent ===
        locale.getState().locale.message('settingsInvalidValue'),
      'Reject a non-HTTPS preview site',
    );
    expect(storedSettings.previewHeaderSites === undefined, 'Skip an invalid permission write');
    headerInput.value = new URL(origin).hostname;
    result.dataset.previewConsent = 'allow-headers';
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
    result.dataset.previewConsent = 'once';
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
    result.dataset.previewConsent = 'remember';
    await waitFor(() => sites.link.has(origin), 'Save the automatic link check permission');
    changes.clear();
    renderLinks();
    await waitFor(() => imagePreview(imageLink)?.naturalWidth === 4, 'Render the validated JPEG');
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

    const [imagePermissionList, linkPermissionList, headerPermissionList] =
      settingsPanel.querySelectorAll('.tcl-preview-sites');
    const findForgetLinkButton = () =>
      Array.from(linkPermissionList?.querySelectorAll('li') ?? [])
        .find((site) => site.querySelector('span')?.textContent === origin)
        ?.querySelector('button');
    await waitFor(
      findForgetLinkButton,
      'The Links tab should list the separately allowed link check site',
    );
    const hideModeOption = () =>
      settingsPanel.querySelector('select[name="mediaMode"] option[value="hide"]');
    await waitFor(
      () => hideModeOption()?.textContent === 'Hide image links recognized by URL',
      'Describe the hide mode in the Links tab',
    );
    expect(imagePermissionList?.textContent?.includes(origin), 'Show the saved image permission');
    expect(
      headerPermissionList?.textContent?.includes(origin),
      'List the separate header permission',
    );
    const forgetButton = findForgetLinkButton();
    expect(forgetButton, 'Offer a button to revoke the link check permission');
    forgetButton.focus();
    result.dataset.previewConsent = 'forget';
    await waitFor(() => !sites.link.has(origin), 'Revoke the automatic link check permission');
    expect(
      keepsPreview(knownImageLink),
      'Revoking link checks preserves the preview of the recognized image URL',
    );
    imageLink.scrollIntoView({ block: 'center' });
    await waitFor(
      () => previewButton(imageLink, 'once')?.getAttribute('aria-disabled') === 'false',
      'Revoking automatic downloads falls back to the saved header permission',
    );
    expect(!findForgetLinkButton(), 'Remove the revoked permission from the Links tab');
    expect(settingsPanel.contains(document.activeElement), 'Keep keyboard focus in the Links tab');
    expect(sites.link.has(savedLinkOrigin), 'Keep a different existing permission');
    expect(sites.image.has(origin), 'Keep the original image permission in storage');
    expect(!imageLink.classList.contains('tcl-source-hidden'), 'Restore the original link');

    const forgetHeaders = headerPermissionList?.querySelector('button');
    expect(forgetHeaders, 'Offer a button to revoke header checks');
    forgetHeaders.focus({ preventScroll: true });
    result.dataset.previewConsent = 'forget-headers';
    await waitFor(() => !sites.headers.has(origin), 'Revoke header checks separately');
    expect(showsOnlyLink(imageLink), 'Remove the consent controls after revoking header checks');
    expect(document.activeElement === headerInput, 'Return focus to the site input');
    expect(keepsPreview(manualImageLink), 'Keep a one-time preview');
  } finally {
    settingsLifetime.abort();
    settingsPanel.remove();
    unwatchImageSites();
    unwatchLinkSites();
    unwatchHeaderSites();
    window.fetch = originalFetch;
    previews.clear();
    changes.clear();
    chat.remove();
    style.remove();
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

async function checkBackgroundAccess(jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
  const firstSite = 'https://tubbo.lol';
  const otherSite = 'https://pictures.example.net';
  const url = firstSite + '/add30.jpg';
  const otherUrl = otherSite + '/sample.jpg';
  const pendingUrl = otherSite + '/pending.jpg';
  let pendingSignal: AbortSignal | undefined;
  const { row } = chatLink(url);
  const { row: other } = chatLink(otherUrl);
  const requestStart = chromePreviewRequests.length;
  const requests: string[] = [];
  const fetchImage: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    requests.push(url.href);
    expect(
      options?.credentials === 'omit' && options.redirect === 'error',
      'Load previews without credentials or redirects',
    );
    if (!chromePreviewGrants.has(url.origin + '/*')) {
      throw new TypeError('Cross-origin image fetch blocked');
    }
    if (url.href === pendingUrl) {
      const signal = options?.signal;
      expect(signal, 'Pass the port abort signal to the background fetch');
      pendingSignal = signal;
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return new Response(jpeg);
  };

  await withChat({ fetch: fetchImage }, async ({ root, rows }) => {
    const panel = document.createElement('div');
    root.after(panel);
    const lifetime = new AbortController();
    const { mountSettingsPanel } = await import('@/widgets/settings-panel');
    const unwatchBackground = watchPreviewSites('background', (sites) =>
      rows.updatePreviewSites('background', sites),
    );
    let rememberedSites: ReadonlySet<string> = new Set();
    const unwatchImage = watchPreviewSites('image', (sites) => {
      rememberedSites = sites;
      rows.updatePreviewSites('image', sites);
    });
    try {
      mountSettingsPanel(panel, { locale: createLocaleStore('en'), signal: lifetime.signal });
      panel.querySelector<HTMLButtonElement>('#tab-media')?.click();
      const revokeButton = (site: string) =>
        panel.querySelector<HTMLButtonElement>(`[aria-label="Forget ${site}"]`);
      root.append(row, other);
      rows.enqueue(row);
      rows.enqueue(other);
      row.scrollIntoView();
      const previewButton = (target: HTMLElement) =>
        target.querySelector<HTMLButtonElement>('[data-tcl-action="once"]');
      const accessButton = (target: HTMLElement) =>
        target.querySelector<HTMLButtonElement>('[data-tcl-action="access"]');
      const previewImage = (target: HTMLElement) =>
        target.querySelector<HTMLImageElement>('.tcl-preview-picture img');
      await waitFor(() => previewButton(row) && previewButton(other), 'Offer both visible images');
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

      const offer = previewButton(row);
      expect(offer, 'Keep the one-time preview available');
      offer.focus();
      const portRequestStart = backgroundPortRequests.length;
      result.dataset.previewConsent = 'try-background-once';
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
      firstAccess?.click();
      expect(chromePreviewRequests.length === requestStart, 'Ignore a synthetic grant click');
      result.dataset.previewConsent = 'load-background';
      await waitFor(
        () => previewImage(row)?.naturalWidth === 4,
        'Render a JPEG returned by the worker without a Content-Type',
      );
      expect(
        requests.join() === [url, url].join() &&
          backgroundPortRequests.at(-1) === url &&
          chromePreviewRequests.at(-1) === firstSite + '/*',
        'Fetch the selected image through the worker',
      );
      const reply = backgroundPortReplies.at(-1);
      expect(
        reply instanceof Blob && reply.type === 'image/jpeg' && reply.size === jpeg.byteLength,
        'Send the JPEG Blob directly through the port',
      );

      other.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
      const remember = other.querySelector<HTMLButtonElement>('[data-tcl-action="remember"]');
      expect(remember, 'Offer to remember a separate image host');
      remember.focus();
      result.dataset.previewConsent = 'try-background-remember';
      await waitFor(() => accessButton(other), 'Offer Chrome access after a blocked saved load');
      expect(
        rememberedSites.has(otherSite) &&
          requests.join() === [url, url, otherUrl].join() &&
          chromePreviewRequests.length === requestStart + 1,
        'Remember saves the site and tries the preview without asking Chrome',
      );

      declinedPreviewGrant = otherSite + '/*';
      accessButton(other)?.focus();
      result.dataset.previewConsent = 'deny-other-background';
      await waitFor(
        () =>
          other.querySelector('.tcl-preview-status')?.textContent ===
          'Chrome access was not granted',
        'Keep the preview offer after Chrome declines access',
      );
      expect(
        requests.join() === [url, url, otherUrl].join(),
        'A refused grant does not load an image',
      );

      declinedPreviewGrant = undefined;
      const delayedChanges: (() => void)[] = [];
      delayedBackgroundSiteChanges = delayedChanges;
      result.dataset.previewConsent = 'load-other-background';
      await waitFor(
        () => previewImage(other)?.naturalWidth === 4,
        'Load from the second domain before the storage notification arrives',
      );
      expect(
        requests.join() === [url, url, otherUrl, otherUrl].join() &&
          chromePreviewRequests.slice(requestStart).join() ===
            [firstSite, otherSite, otherSite].map((site) => site + '/*').join(),
        'Each access request targets only the image domain and loads through the worker after approval',
      );
      const [publishBackgroundSiteChange] = delayedChanges;
      expect(delayedChanges.length === 1, 'Hold the background grant notification until now');
      delayedBackgroundSiteChanges = undefined;
      publishBackgroundSiteChange();

      const imageSites = panel.querySelector('.tcl-preview-sites');
      const forgetRememberedSite = imageSites?.querySelector<HTMLButtonElement>(
        `[aria-label="Forget ${otherSite}"]`,
      );
      expect(forgetRememberedSite, 'Offer to forget automatic previews for the second host');
      forgetRememberedSite.focus();
      result.dataset.previewConsent = 'forget-background-autoshow';
      await waitFor(() => !rememberedSites.has(otherSite), 'Forget the saved image site');
      await waitFor(
        () => !previewImage(other) && previewButton(other),
        'Restore the one-time offer when automatic previews are disabled',
      );
      expect(revokeButton(otherSite), 'Keep the separate Chrome grant listed');

      const revoke = revokeButton(firstSite);
      expect(revoke, 'Keep the Chrome grant revocable');
      revoke.focus();
      result.dataset.previewConsent = 'revoke-background';
      await waitFor(() => !revokeButton(firstSite), 'Remove the first site permission');
      await waitFor(() => !previewImage(row), 'Remove the preview after revocation');
      expect(
        requests.join() === [url, url, otherUrl, otherUrl].join(),
        'Revocation does not retry the download',
      );
      expect(revokeButton(otherSite), 'Revoking a host keeps the other grant');
      row.scrollIntoView();
      await waitFor(() => accessButton(row), 'Offer access when the revoked preview returns');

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
      for (const { reply, error } of invalidReplies) {
        overrideBackgroundPortReply = reply;
        const failure: unknown = await fetchBackgroundPreview(
          new URL(otherUrl),
          lifetime.signal,
        ).catch((failure: unknown) => failure);
        expect(
          failure instanceof Error && failure.message === error,
          'Reject invalid preview replies',
        );
      }
      overrideBackgroundPortReply = undefined;

      const controller = new AbortController();
      const replyCount = backgroundPortReplies.length;
      const download = fetchBackgroundPreview(new URL(pendingUrl), controller.signal).catch(
        (failure: unknown) => failure,
      );
      try {
        await waitFor(() => pendingSignal, 'Start the background fetch before aborting');
      } finally {
        controller.abort();
      }
      expect((await download) === controller.signal.reason, 'Reject the aborted port request');
      await waitFor(() => pendingSignal?.aborted, 'Disconnecting aborts the worker fetch');
      expect(backgroundPortReplies.length === replyCount, 'Do not reply after aborting the fetch');
    } finally {
      overrideBackgroundPortReply = undefined;
      delayedBackgroundSiteChanges = undefined;
      unwatchImage();
      unwatchBackground();
      lifetime.abort();
      panel.remove();
    }
  });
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
    let savedSites: ReadonlySet<string> = new Set();
    const unwatch = watchPreviewSites('image', (sites) => {
      savedSites = sites;
      rows.updatePreviewSites('image', sites);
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
      result.dataset.previewConsent = 'banner-once';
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
      result.dataset.previewConsent = 'banner-later';
      await waitFor(
        () => image(later.row)?.naturalWidth === 4,
        'Load the new Discord image on demand',
      );

      saved.row.querySelector<HTMLButtonElement>('.tcl-preview-more')?.click();
      const remember = saved.row.querySelector<HTMLButtonElement>('[data-tcl-action="remember"]');
      expect(
        remember?.textContent === 'Always show from i.giphy.com',
        'Disclose the real image host',
      );
      remember.focus({ preventScroll: true });
      result.dataset.previewConsent = 'banner-remember';
      await waitFor(
        () => image(saved.row)?.naturalWidth === 4,
        'Load the selected preview after saving',
      );
      expect(
        savedSites.has('https://i.giphy.com') && !savedSites.has('https://giphy.com'),
        'Save the resolved image origin',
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
      result.dataset.previewConsent = 'banner-giphy-gif';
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
  expect(
    await droppedTask.then(
      () => false,
      () => true,
    ),
    'Drop an aborted task before it starts',
  );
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
  expect(
    (await Promise.all([...ordinary, urgentTask])).join() === 'first,second,third,fourth,urgent',
    'Return each task result',
  );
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
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => {
    revoked.add(url);
    originalRevoke.call(URL, url);
  };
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

  await withChat({ settings, fetch: serveImages }, async ({ root, rows }) => {
    root.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 300px';
    root.append(scroll);
    rows.updatePreviewSites('image', new Set([origin]));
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
      rows.updatePreviewSites('image', new Set([origin]));
      await nextFrames(3);
      expect(
        placeholder(row) && requestCount(url) === requested,
        'Keep a released preview idle while the chat renders again' + label,
      );

      scrollTo(row, 0);
      await waitFor(() => image(row), 'Restore a preview that returns' + label);
      expect(requestCount(url) === requested + 1, 'Download a returning preview once' + label);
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
  }).finally(() => {
    URL.revokeObjectURL = originalRevoke;
  });
}

async function showAnimationPreviews(): Promise<void> {
  const blobs: { label: string; blob: Blob }[] = [];
  const originalFetch = window.fetch;
  try {
    const { signal } = new AbortController();
    for (const { type, terminatorLength } of animationSamples) {
      const bytes = readBytes(samples[type]);
      window.fetch = async () =>
        new Response(bytes.subarray(0, -terminatorLength), { headers: { 'Content-Type': type } });
      const repaired = await fetchPreviewImage(
        new URL('https://images.example.test/frame'),
        signal,
      );
      blobs.push(
        { label: type + ' original', blob: new Blob([bytes], { type }) },
        { label: type + ' repaired', blob: repaired },
      );
    }
  } finally {
    window.fetch = originalFetch;
  }

  const strip = document.createElement('div');
  strip.style.display = 'flex';
  document.body.append(strip);
  await Promise.all(
    blobs.map(({ label, blob }) => {
      const image = new Image(4, 4);
      image.dataset.animationSample = label;
      image.src = URL.createObjectURL(blob);
      strip.append(image);
      return image.decode();
    }),
  );
}

async function exercisePreviews(): Promise<void> {
  // Runs first, while no preview holds a slot.
  await checkPreviewQueue();
  const png = canvasImage('image/png');
  const jpeg = canvasImage('image/jpeg');
  const webp = canvasImage('image/webp');
  const images = new Map([
    ['image/png', png],
    ['image/jpeg', jpeg],
    ['image/webp', webp],
  ]);
  for (const [type, bytes] of [
    ...images,
    ...Object.entries(samples).map(([type, data]) => [type, readBytes(data)] as const),
  ]) {
    expect(preparePreview(type, bytes) === bytes, 'Keep an ordinary preview for ' + type);
    expect(!preparePreview(type, bytes.subarray(0, 12)), 'Reject a truncated preview for ' + type);
  }

  checkPreviewTerminators(png);
  expect(!preparePreview('image/jpeg', png), 'Require the declared format to match the bytes');
  const dimensionsOnly = png.slice();
  new DataView(dimensionsOnly.buffer).setUint32(16, 5_000_000);
  expect(!preparePreview('image/png', dimensionsOnly), 'Reject dimensions beyond the pixel budget');
  checkApngFrameBudget();
  checkGifFrameBudget();
  checkMultiPictureJpeg(jpeg);
  checkAvifLinks();
  await checkPinnedLinks();
  await checkExtensionlessLinks(jpeg);
  await checkBackgroundAccess(jpeg);
  await checkInlineActions(webp);
  await checkOffscreenPreviews('both');
  await checkOffscreenPreviews('preview');
  await showAnimationPreviews();
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exercisePreviews()
  .then(() => {
    result.dataset.status = 'passed';
  })
  .catch((error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  });
