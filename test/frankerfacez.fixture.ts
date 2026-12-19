import { largeEmoteImage, loadEmotes } from '@/entities/emote';

const api = 'https://api.frankerfacez.com/v1';
const cdn = 'https://cdn.frankerfacez.com/emote/';
const cat = {
  id: 25927,
  name: 'CatBag',
  width: 32,
  height: 29,
  public: false,
  urls: { 1: cdn + '25927/1', 2: cdn + '25927/2', 4: cdn + '25927/4' },
};

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function respond(path: string, body: unknown, status = 200): void {
  globalThis.fetch = async (input, init) => {
    expect(input === api + path, 'Use the expected FrankerFaceZ endpoint');
    expect(init?.credentials === 'omit', 'Do not send credentials to FrankerFaceZ');
    return Response.json(body, { status });
  };
}

async function checkGlobalSets(): Promise<void> {
  respond('/set/global', {
    default_sets: [3, 5],
    sets: {
      3: {
        id: 3,
        emoticons: [
          cat,
          { ...cat, name: 'Effect', modifier: true },
          { ...cat, name: 'Two words' },
          { ...cat, name: 'Bad\u0000Code' },
          { ...cat, name: '\ud800' },
          { ...cat, id: '25927' },
          { ...cat, id: 1.5 },
          { ...cat, urls: { 1: 'https://example.com/emote/25927/1' } },
          { ...cat, urls: { 2: cdn + '1/2' } },
        ],
      },
      4: { id: 4, emoticons: [{ ...cat, name: 'Restricted' }] },
      5: {
        id: 5,
        emoticons: [{ id: 9, name: 'ZrehplaR', hidden: true, urls: { 1: cdn + '9/1' } }],
      },
    },
  });
  const { emotes, expiresAt } = await loadEmotes('ffz', {});
  const now = Date.now;
  try {
    Date.now = () => expiresAt - 1000;
    const cached = await loadEmotes('ffz', {});
    expect(cached.expiresAt === expiresAt, 'A cache hit in another tab must not extend the expiry');
  } finally {
    Date.now = now;
  }
  expect(emotes.length === 2, 'Only load ordinary, valid emotes from the default sets');
  const [visible, hidden] = emotes;
  expect(visible.provider === 'ffz' && visible.id === '25927', 'Normalize the numeric FFZ ID');
  expect(visible.code === 'CatBag' && visible.listed, 'Private emotes in a set are usable');
  expect(visible.width === 32 && visible.height === 29, 'Keep the original aspect ratio');
  expect(visible.page === 'https://www.frankerfacez.com/emoticon/25927-CatBag', 'Link to FFZ');
  expect(visible.image === cat.urls[2] && visible.largeImage === cat.urls[4], 'Use 2x and 4x');
  expect(hidden.code === 'ZrehplaR' && hidden.hidden, 'Keep hidden codes for chat only');
  expect(hidden.image === cdn + '9/1' && !hidden.largeImage, 'Use only advertised image sizes');
}

async function checkChannelSet(): Promise<void> {
  const emote = {
    id: 739826,
    name: 'Animated',
    urls: { 1: cdn + '739826/1', 4: cdn + '739826/4' },
    animated: { 2: cdn + '739826/animated/2', 4: cdn + '739826/animated/4' },
  };
  respond('/room/id/23161357', {
    room: { twitch_id: 23161357, set: 8 },
    sets: {
      3: { id: 3, emoticons: [cat] },
      8: {
        id: 8,
        emoticons: [emote, { ...cat, animated: { 2: cdn + '25927/animated/2?other' } }],
      },
    },
  });
  const { emotes } = await loadEmotes('ffz', { channelId: '23161357' });
  expect(emotes.length === 2, 'Use only the room set');
  const [animation, fallback] = emotes;
  expect(animation.image === emote.animated[2], 'Prefer the animated image');
  expect(animation.stillImage === emote.urls[1], 'Keep the available still at 1x');
  expect(animation.largeImage === emote.animated[4], 'Use the animated large image');
  expect(animation.largeStillImage === emote.urls[4], 'Keep the static large image');
  const preview = largeEmoteImage(animation, true, () => {});
  expect(preview.src === emote.animated[4], 'Render the high-resolution animation');
  const still = largeEmoteImage(animation, false, () => {});
  expect(still.src === emote.urls[4], 'Keep the large preview still when animations are off');
  still.dispatchEvent(new Event('error'));
  expect(
    still.src === emote.urls[1],
    'Fall back to the available still if the large preview fails',
  );
  expect(fallback.image === cat.urls[2] && !fallback.stillImage, 'Ignore invalid animation URLs');
}

async function checkErrors(): Promise<void> {
  const path = '/room/id/123';
  const request = () => loadEmotes('ffz', { channelId: '123' });
  for (const body of [
    null,
    { room: { twitch_id: 124, set: 3 }, sets: { 3: { id: 3, emoticons: [cat] } } },
    { room: { twitch_id: 123, set: 3 }, sets: { 3: { id: 4, emoticons: [cat] } } },
    { room: { twitch_id: 123, set: 3 }, sets: {} },
  ]) {
    respond(path, body);
    const error = await request().catch((cause: unknown) => cause);
    expect(error instanceof Error, 'Reject invalid room data even on HTTP 200');
  }
  respond(path, {}, 429);
  const limit = await request().catch((cause: unknown) => cause);
  expect(limit instanceof Error && limit.message === 'HTTP 429', 'Preserve rate limit errors');
  respond(path, {}, 404);
  const missing = await request();
  expect(missing.emotes.length === 0, 'Treat an unknown channel as empty');
}

async function exercise(): Promise<void> {
  const fetch = globalThis.fetch;
  try {
    await checkGlobalSets();
    await checkChannelSet();
    await checkErrors();
  } finally {
    globalThis.fetch = fetch;
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void exercise().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
