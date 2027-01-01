import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { reactBuildOptions } from '../scripts/react-build.mjs';
import { withChromeInput } from './chrome-input.mjs';
import fixtureActions from './fixture-actions.json' with { type: 'json' };

const runBrowser = promisify(execFile);
const defaultBrowser =
  {
    win32: join(
      process.env.ProgramFiles ?? 'C:/Program Files',
      'Google/Chrome/Application/chrome.exe',
    ),
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }[process.platform] ?? 'google-chrome';

async function checkFixtureOutput({ executable, args, url }) {
  const { stdout } = await runBrowser(
    executable,
    [...args, '--virtual-time-budget=2000', '--dump-dom', url],
    { timeout: 15_000, windowsHide: true },
  );
  const result = stdout.match(/<output id="result" data-status="([^"]+)">([^<]*)<\/output>/);
  assert.equal(result?.[1], 'passed', result?.[2] || 'The browser did not report a test result.');
}

async function serveFixture(page, pathname, exercise) {
  const [html, script] = await Promise.all([
    readFile(page),
    readFile(join(dirname(page), 'fixture.js')),
  ]);
  const scriptPath = new URL('fixture.js', `http://127.0.0.1${pathname}`).pathname;
  const server = createServer((request, response) => {
    if (request.url === pathname) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    } else if (request.url === scriptPath) {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script);
    } else {
      response.writeHead(404).end();
    }
  });

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    await exercise(`http://127.0.0.1:${port}${pathname}`);
  } finally {
    if (server.listening) {
      await promisify(server.close.bind(server))();
    }
  }
}

function testInBrowser(name, entry, exercise = checkFixtureOutput, { pathname } = {}) {
  const fixture = fileURLToPath(new URL(entry, import.meta.url));
  test(name, { timeout: 25_000 }, async () => {
    const tempRoot = await realpath(tmpdir());
    const directory = await mkdtemp(join(tempRoot, '7tv-emote-ui-'));
    try {
      const page = join(directory, 'index.html');
      await build({
        ...reactBuildOptions,
        entryPoints: [fixture],
        outfile: join(directory, 'fixture.js'),
      });
      await writeFile(
        page,
        [
          '<!doctype html><meta charset="utf-8">',
          `<meta http-equiv="Content-Security-Policy" content="img-src data: blob:; require-trusted-types-for 'script'; trusted-types 'none'">`,
          '<output id="result"></output><script src="fixture.js"></script>',
        ].join('\n'),
      );

      async function run(url) {
        try {
          await exercise({
            executable: process.env.CHROME_BIN ?? defaultBrowser,
            args: [
              '--headless',
              '--disable-gpu',
              '--disable-extensions',
              '--disable-background-networking',
              '--disable-component-update',
              '--no-first-run',
              '--renderer-process-limit=2',
              '--user-data-dir=' + join(directory, 'profile'),
            ],
            url,
          });
        } catch (error) {
          if (error.code === 'ENOENT') {
            throw new Error('Set CHROME_BIN to the path of Chrome or another Chromium browser.', {
              cause: error,
            });
          }
          throw error;
        }
      }
      if (pathname) {
        await serveFixture(page, pathname, run);
      } else {
        await run(pathToFileURL(page).href);
      }
    } finally {
      const resolved = await realpath(directory);
      assert.equal(dirname(resolved), tempRoot);
      assert.equal(resolved, directory);
      await rm(resolved, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

async function checkRenderedFixtureOutput({ evaluate }) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const { status, message } = await evaluate(`(() => {
      const output = document.getElementById('result');
      return { status: output?.dataset.status, message: output?.textContent };
    })()`);
    if (status) {
      assert.equal(status, 'passed', message);
      return;
    }
    await delay(20);
  }
  assert.fail('The browser did not report a test result.');
}

async function waitForReplies(evaluate, count) {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const replyCount = await evaluate("document.querySelectorAll('[data-tcl-reply-hint]').length");
    if (replyCount >= count) {
      return;
    }
    assert.ok(Date.now() < deadline, 'The replies did not become focusable');
    await delay(20);
  }
}

async function checkOverlappingReplies({ send, evaluate }) {
  await waitForReplies(evaluate, 2);
  const [first, second] = await evaluate(`
    Array.from(document.querySelectorAll('[data-tcl-reply-hint]'), quote => {
      const rect = quote.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })
  `);
  const move = (point) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  async function expectAuthor(expected, message) {
    const author = await evaluate(
      "document.querySelector('.tcl-chat-tooltip-author')?.textContent",
    );
    assert.equal(author, expected, message);
  }
  const covered = ({ x, y }) =>
    evaluate(`Boolean(document.elementFromPoint(${x}, ${y})?.closest('#tcl-chat-tooltip'))`);

  await move(first);
  await expectAuthor('@first');
  const secondCovered = await covered(second);
  assert.ok(secondCovered, 'The long tooltip covers the next reply');
  const readingPoint = { x: second.x, y: second.y + 60 };
  await move(readingPoint);
  await send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    ...readingPoint,
    deltaX: 0,
    deltaY: 90,
  });
  const deadline = Date.now() + 2_000;
  for (;;) {
    const scrollTop = await evaluate("document.querySelector('.tcl-chat-tooltip-body')?.scrollTop");
    if (scrollTop) {
      break;
    }
    assert.ok(Date.now() < deadline, 'The long quote should remain scrollable');
    await delay(20);
  }

  await move(second);
  await expectAuthor('@second', 'Switch immediately even while moving inside the old tooltip');
  const firstCovered = await covered(first);
  assert.ok(firstCovered, 'The short tooltip covers the previous reply');
  await move(first);
  await expectAuthor('@first', 'Switch back through a short tooltip');
  await delay(220);
  await expectAuthor('@first', 'A pending dismissal must not close the new tooltip');
}

async function checkTooltipKeyboard({ send, evaluate }) {
  await waitForReplies(evaluate, 1);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  async function press(key, windowsVirtualKeyCode, modifiers = 0) {
    const event = { key, code: key, windowsVirtualKeyCode, modifiers };
    await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }
  const scroll = () => evaluate("document.querySelector('.tcl-chat-tooltip-body')?.scrollTop");
  async function expectQuoteScroll(expected, message) {
    const scrollTop = await scroll();
    assert.equal(scrollTop, expected, message);
  }
  await press('Tab', 9);
  await expectQuoteScroll(0, 'Tab opens the long quote at its beginning');
  await press('ArrowDown', 40);
  const line = await scroll();
  assert.ok(line > 0, 'ArrowDown moves down the quote');
  await press('ArrowUp', 38);
  await expectQuoteScroll(0);
  await press('PageDown', 34);
  const page = await scroll();
  assert.ok(page > line, 'PageDown advances farther than one line');
  await press('PageUp', 33);
  await expectQuoteScroll(0);
  const chatScroll = await evaluate("document.querySelector('main').scrollTop");
  assert.equal(chatScroll, 0, 'Keep the chat still');
  await press('Escape', 27);
  await expectQuoteScroll(undefined);
  const focusAfterEscape = await evaluate('document.activeElement.tagName');
  assert.equal(focusAfterEscape, 'P');
  await press('Tab', 9);
  const focusAfterTab = await evaluate('document.activeElement.tagName');
  assert.equal(focusAfterTab, 'BUTTON', 'Leave the quote with Tab');

  async function expectFocus(selector, message) {
    const focused = await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`);
    assert.ok(focused, message);
  }
  await press('Tab', 9);
  await expectFocus('a.tcl-emote', 'Tab reaches the emote');
  await press('Enter', 13);
  await press('Tab', 9);
  await expectFocus('a.tcl-chat-tooltip-provider:focus-visible', 'Tab reaches the source link');
  await press('Tab', 9, 8);
  await expectFocus('a.tcl-emote', 'Shift+Tab returns to the emote');
  await press('Tab', 9);
  await press('Escape', 27);
  await expectFocus(
    'a.tcl-emote[aria-expanded="false"]',
    'Escape restores focus and closes the card',
  );
  await press('Enter', 13);
  await press('Tab', 9);
  await press('Tab', 9);
  const nextLabel = await evaluate('document.activeElement.textContent');
  assert.equal(nextLabel, 'After emote', 'Continue through the chat');
  await expectQuoteScroll(undefined);
  await press('Tab', 9, 8);
  await press('Enter', 13);
  await press('Tab', 9);
  const original = await evaluate('location.href');
  await press('Enter', 13);
  const openedBy = Date.now() + 3_000;
  while (Date.now() < openedBy) {
    const { targetInfos } = await send('Target.getTargets');
    if (targetInfos.some((tab) => tab.type === 'page' && tab.url === original + '#emote')) {
      const currentUrl = await evaluate('location.href');
      assert.equal(currentUrl, original, 'Keep the chat open');
      return;
    }
    await delay(20);
  }
  assert.fail('Enter on the source link should open the emote page in another tab');
}

async function waitForFixtureAction(evaluate, dataKey, step, previous) {
  let actual;
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const { status, message, action } = await evaluate(`(() => {
      const output = document.getElementById('result');
      return {
        status: output?.dataset.status,
        message: output?.textContent,
        action: output?.dataset[${JSON.stringify(dataKey)}],
      };
    })()`);
    assert.notEqual(status, 'failed', message);
    if (action === step) {
      return;
    }
    actual = action;
    // Only ordered input sequences finish with the page. A backdrop click can arrive later.
    if (previous !== undefined && (status === 'passed' || (action && action !== previous))) {
      break;
    }
    await delay(20);
  }
  assert.fail(`Expected ${dataKey} step "${step}", got "${actual ?? '(none)'}"`);
}

test('a late touch click is observable after the settings fixture completes', async () => {
  const clicks = ['0', '1'];
  await waitForFixtureAction(
    async () => ({ status: 'passed', action: clicks.shift() }),
    'backgroundClicks',
    '1',
  );
});

async function checkSettingsDialog({ send, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1250,
    height: 850,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  const backdrop = { x: 14, y: 14 };
  async function editForDismissal(dismiss) {
    await waitForFixtureAction(evaluate, 'dismiss', dismiss);
    await send('Input.insertText', { text: dismiss });
  }
  async function press(key, windowsVirtualKeyCode) {
    const event = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }
  async function clickBackdrop(button) {
    const click = { ...backdrop, button, clickCount: 1 };
    await send('Input.dispatchMouseEvent', { ...click, type: 'mousePressed' });
    await send('Input.dispatchMouseEvent', { ...click, type: 'mouseReleased' });
  }
  async function tapBackdrop() {
    await send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ ...backdrop, radiusX: 2, radiusY: 2 }],
    });
    await delay(60);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  await waitForFixtureAction(evaluate, 'pause', 'ready');
  await press('ArrowDown', 40);

  await editForDismissal('escape');
  await press('Escape', 27);

  await editForDismissal('backdrop');
  await clickBackdrop('left');

  await editForDismissal('right-click-then-escape');
  await clickBackdrop('right');
  const dialogOpen = await evaluate('chatSettingsFixture.isDialogOpen()');
  assert.equal(dialogOpen, true, 'Right-clicking the backdrop keeps settings open');
  await press('Escape', 27);

  await editForDismissal('touch');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await tapBackdrop();
  await checkRenderedFixtureOutput({ evaluate });

  // Allow the click synthesized from the tap to reach its target.
  await delay(350);
  const backgroundClicks = await evaluate(
    "document.getElementById('result').dataset.backgroundClicks",
  );
  assert.equal(
    backgroundClicks,
    '0',
    'The tap that closes settings leaves the page button untouched',
  );
  const elementAtTap = await evaluate(
    `document.elementFromPoint(${backdrop.x}, ${backdrop.y})?.id`,
  );
  assert.equal(elementAtTap, 'settings-background-button');
  await tapBackdrop();
  await waitForFixtureAction(evaluate, 'backgroundClicks', '1');
}

const fixtureKeys = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  KeyA: { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a' },
  KeyD: { key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, text: 'd' },
  KeyS: { key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, text: 's' },
};

async function confirmFixtureActions({ send, evaluate }, dataKey) {
  let previous = '';
  for (const [name, code] of Object.entries(fixtureActions[dataKey])) {
    await waitForFixtureAction(evaluate, dataKey, name, previous);
    previous = name;
    const { text, ...key } = fixtureKeys[code];
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text, unmodifiedText: text });
    await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  }
  await checkRenderedFixtureOutput({ evaluate });
}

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

async function waitForRecentEmotes(evaluate) {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const mounted = await evaluate('Boolean(globalThis.recentEmotesFixture)');
    if (mounted) {
      return;
    }
    assert.ok(Date.now() < deadline, 'Chrome did not mount the recent emotes fixture.');
    await delay(20);
  }
}

async function clickRecentEmoteTarget({ send, evaluate }, target, button = 'left') {
  const point = await evaluate(`(() => {
    const { x, y, width, height } = ${target}.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  const event = { ...point, button, clickCount: 1 };
  await send('Input.dispatchMouseEvent', { ...event, type: 'mousePressed' });
  await send('Input.dispatchMouseEvent', { ...event, type: 'mouseReleased' });
}

const recentTiles = `document.getElementById('tcl-emote-menu').shadowRoot.querySelectorAll('[data-group="sevenTV-recent"] button.emote')`;
const recentTile = `${recentTiles}[0]`;

async function checkRecentCollision(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  await evaluate('recentEmotesFixture.reset()');
  const { alias, winner, resolvedSavedCode } = await evaluate(`(() => {
    const { alias, winner, resolveCode } = recentEmotesFixture;
    return { alias, winner, resolvedSavedCode: resolveCode(winner.code) };
  })()`);
  assert.deepEqual(resolvedSavedCode, winner, 'The channel emote still wins the shared code');

  await clickRecentEmoteTarget(
    input,
    'document.querySelector("[data-a-target=emote-picker-button]")',
  );
  const recentEmotes = await evaluate(`Array.from(${recentTiles}, (button) => ({
      code: button.getAttribute('aria-label'),
      image: button.querySelector('img').src,
    }))`);
  assert.deepEqual(
    recentEmotes,
    [{ code: alias.code, image: alias.image }],
    'Recent emotes show the insertable alias and omit the emote without one',
  );

  await clickRecentEmoteTarget(input, recentTile);
  const { draft, history } = await evaluate('recentEmotesFixture.read()');
  assert.equal(draft, `${alias.code} `, 'The trusted recent click inserts the available code');
  assert.deepEqual(history, [{ provider: alias.provider, id: alias.id, code: alias.code }]);
  const insertedEmote = await evaluate(
    'recentEmotesFixture.resolveCode(recentEmotesFixture.read().draft.trim())',
  );
  assert.deepEqual(
    insertedEmote,
    alias,
    'The inserted code resolves to the same emote shown in the picker',
  );
}

async function checkRecentEmoteHistory({ send, evaluate }) {
  await waitForRecentEmotes(evaluate);
  const emote = await evaluate('recentEmotesFixture.identity');

  async function expectSelection({ name, query, scripted, trusted }) {
    for (const input of [
      { name: 'scripted', select: scripted, history: [] },
      { name: 'trusted', select: trusted, history: [emote] },
    ]) {
      await evaluate('recentEmotesFixture.reset()');
      if (query) {
        await send('Input.insertText', { text: query });
      }
      await input.select();
      const { draft, history } = await evaluate('recentEmotesFixture.read()');
      assert.equal(draft, `${emote.code} `, `Draft after ${name} with ${input.name} input`);
      assert.deepEqual(history, input.history, `History after ${name} with ${input.name} input`);
    }
  }

  const keyCodes = { Enter: 13, Tab: 9 };
  for (const { name, query, key } of [
    { name: 'Enter on a highlighted suggestion', query: ':fi', key: 'Enter' },
    { name: 'Tab on a highlighted suggestion', query: ':fi', key: 'Tab' },
    { name: 'Tab on a plain word', query: 'fi', key: 'Tab' },
  ]) {
    await expectSelection({
      name,
      query,
      scripted: () =>
        evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key: '${key}', bubbles: true, cancelable: true,
      }))`),
      async trusted() {
        const event = { key, code: key, windowsVirtualKeyCode: keyCodes[key] };
        await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' });
        await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
      },
    });
  }

  for (const mouse of [
    {
      name: 'clicking a suggestion',
      query: ':fi',
      selector: 'button[role="option"][aria-selected="true"]',
      button: 'left',
      event: 'click',
    },
    {
      name: 'right-clicking a chat emote',
      selector: '#chat-emote',
      button: 'right',
      event: 'contextmenu',
    },
  ]) {
    const target = `document.querySelector(${JSON.stringify(mouse.selector)})`;
    await expectSelection({
      name: mouse.name,
      query: mouse.query,
      scripted: () =>
        evaluate(`${target}.dispatchEvent(new MouseEvent('${mouse.event}', {
        bubbles: true, cancelable: true,
      }))`),
      trusted: () => clickRecentEmoteTarget({ send, evaluate }, target, mouse.button),
    });
  }

  await evaluate('recentEmotesFixture.reset()');
  await clickRecentEmoteTarget(
    { send, evaluate },
    'document.querySelector("[data-a-target=emote-picker-button]")',
  );
  const menu = "document.getElementById('tcl-emote-menu').shadowRoot";
  await clickRecentEmoteTarget({ send, evaluate }, `${menu}.querySelector('[data-provider=ffz]')`);
  await clickRecentEmoteTarget(
    { send, evaluate },
    `${menu}.querySelector('[data-group=ffz-channel] button.emote')`,
  );
  const selection = await evaluate('recentEmotesFixture.read()');
  assert.deepEqual(selection, {
    draft: 'fallDamage ',
    history: [{ provider: 'ffz', id: '739826', code: 'fallDamage' }],
  });

  for (const [id, draft, history] of [
    [
      'giant-emote',
      'MegaWave ',
      [{ provider: 'sevenTV', id: '100000000000000000000004', code: 'MegaWave' }],
    ],
    ['foreign-emote', 'MegaWave ', []],
    ['stale-emote', 'MegaWave ', []],
    ['changed-source', 'MegaWave ', []],
    ['overlay-emote', 'FixtureWave ', [emote]],
    ['hidden-emote', 'ZrehplaR ', []],
  ]) {
    await evaluate('recentEmotesFixture.reset()');
    await clickRecentEmoteTarget({ send, evaluate }, `document.getElementById('${id}')`, 'right');
    const result = await evaluate('recentEmotesFixture.read()');
    assert.deepEqual(result, { draft, history }, `Right-clicking ${id}`);
  }
}

async function checkEmoteReplacement(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  const opener = 'document.querySelector("[data-a-target=emote-picker-button]")';
  for (const [text, expected] of [
    ['helloWorld', 'hello ChannelAlias '],
    ['hello World', 'hello ChannelAlias '],
    ['hello\tWorld', 'hello\tChannelAlias '],
    ['hello\u00a0World', 'hello\u00a0ChannelAlias '],
  ]) {
    await evaluate(`recentEmotesFixture.reset(${JSON.stringify(text)}, ${text.indexOf('World')})`);
    await clickRecentEmoteTarget(input, opener);
    await clickRecentEmoteTarget(input, recentTile);
    const result = await evaluate('recentEmotesFixture.read()');
    assert.equal(result.draft, expected, 'Keep one separator before the selected emote');
  }
  const editable = await evaluate('recentEmotesFixture.replaceEditableSelection(false)');
  assert.equal(editable, 'hello FixtureWave ', 'Separate the code in a contenteditable field');
  const slate = await evaluate('recentEmotesFixture.replaceEditableSelection(true)');
  assert.deepEqual(slate, { text: ' FixtureWave ', start: 5, end: 10 });
  const afterBreak = await evaluate("recentEmotesFixture.replaceEditableSelection(false, 'br')");
  assert.equal(afterBreak, 'hello\nFixtureWave ', 'A line break already separates the emote');
  const newBlock = await evaluate("recentEmotesFixture.replaceEditableSelection(true, 'block')");
  assert.deepEqual(newBlock, { text: 'FixtureWave ', start: 0, end: 5 });
  const inline = await evaluate("recentEmotesFixture.replaceEditableSelection(true, 'inline')");
  assert.deepEqual(inline, { text: ' FixtureWave ', start: 0, end: 5 });

  for (const [draft, expected] of [
    [{ prefix: '' }, 'ChannelAlias '],
    [{ prefix: 'hi ' }, 'ChannelAlias '],
    [{ prefix: 'hi\n' }, 'ChannelAlias '],
    [{ prefix: 'hi\t' }, ' ChannelAlias '],
    [{ prefix: 'hi\u00a0' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: '' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: ' ' }, 'ChannelAlias '],
    [{ afterEmote: true, prefix: '\t' }, ' ChannelAlias '],
    [{ afterEmote: true, prefix: '\u00a0' }, ' ChannelAlias '],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickRecentEmoteTarget(input, opener);
    await clickRecentEmoteTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const caret = draft.prefix.length || 1;
    assert.deepEqual(
      insertion,
      { text: expected, selected: '', start: caret, end: caret },
      `Insert the selected emote at the Slate caret after ${JSON.stringify(draft)}`,
    );
  }

  const selected = { afterEmote: true, prefix: ' abc def', selectFrom: 5 };
  for (const [draft, value, expected] of [
    [
      selected,
      'FixtureWave abc def',
      { text: 'ChannelAlias ', selected: 'def', start: 16, end: 19 },
    ],
    [selected, 'FixtureWave abc xyz', { text: ' ChannelAlias ', selected: '', start: 19, end: 19 }],
    [
      { afterEmote: true, prefix: '' },
      'FixtureWave',
      { text: ' ChannelAlias ', selected: '', start: 11, end: 11 },
    ],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickRecentEmoteTarget(input, opener);
    await evaluate(`recentEmotesFixture.replaceSlateText(${JSON.stringify(value)})`);
    await clickRecentEmoteTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    assert.deepEqual(insertion, expected, 'Restore the selection only in the same draft');
  }

  for (const [draft, value, expected] of [
    [{ prefix: 'old draft', selectFrom: 4 }, 'new words', { selected: '', start: 9, end: 9 }],
    [{ prefix: 'old draft', selectFrom: 4 }, 'longer text', { selected: '', start: 11, end: 11 }],
    [{ prefix: 'old draft', selectFrom: 4 }, 'old draft', { selected: 'draft', start: 4, end: 9 }],
    [
      { previousLeaf: 'old ', prefix: 'draft', selectFrom: 0, backward: true },
      'draft',
      { selected: 'draft', start: 0, end: 5 },
    ],
  ]) {
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickRecentEmoteTarget(input, opener);
    await evaluate(`recentEmotesFixture.updateSlateLeaf(${JSON.stringify(value)})`);
    await clickRecentEmoteTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const text = expected.selected ? 'ChannelAlias ' : ' ChannelAlias ';
    assert.deepEqual(
      insertion,
      { text, ...expected },
      'Recover offsets after an in-place Slate edit',
    );
  }

  for (const kind of ['br', 'div', 'p', 'marker', 'explicit']) {
    const previousLeaf = kind === 'explicit' ? 'old\n' : 'old ';
    const draft = { previousLeaf, prefix: 'draft', selectFrom: 0 };
    await evaluate(`recentEmotesFixture.focusSlate(${JSON.stringify(draft)})`);
    await clickRecentEmoteTarget(input, opener);
    await evaluate(`recentEmotesFixture.splitSlateLines('${kind}')`);
    await clickRecentEmoteTarget(input, recentTile);
    const insertion = await evaluate('recentEmotesFixture.takeSlateInsertion()');
    const sameDraft = kind === 'marker' || kind === 'explicit';
    const expected = sameDraft
      ? { text: 'ChannelAlias ', selected: 'draft', start: 0, end: 5 }
      : { text: ' ChannelAlias ', selected: '', start: 5, end: 5 };
    assert.deepEqual(insertion, expected, `Respect logical Slate line breaks for ${kind}`);
  }

  await evaluate('recentEmotesFixture.focusEditable()');
  await clickRecentEmoteTarget(input, opener);
  await evaluate(
    "document.querySelector('[contenteditable]').prepend(document.createElement('br'))",
  );
  await clickRecentEmoteTarget(input, recentTile);
  const updated = await evaluate("document.querySelector('[contenteditable]').textContent");
  assert.equal(
    updated,
    'old draft ChannelAlias ',
    'Keep the selected text after adding a line break in a plain editor',
  );
  await evaluate('recentEmotesFixture.finishEditable()');

  for (const [setup, field, content] of [
    ["recentEmotesFixture.reset('old draft', 4)", 'textarea', 'value'],
    ['recentEmotesFixture.focusEditable()', '[contenteditable]', 'textContent'],
  ]) {
    for (const value of ['new words', 'longer text']) {
      await evaluate(setup);
      await clickRecentEmoteTarget(input, opener);
      const target = `document.querySelector('${field}')`;
      const property = field === 'textarea' ? 'value' : 'firstChild.data';
      await evaluate(`${target}.${property} = ${JSON.stringify(value)}`);
      await clickRecentEmoteTarget(input, recentTile);
      const draft = await evaluate(`${target}.${content}`);
      assert.equal(draft, `${value} ChannelAlias `, `Keep the new draft in ${field}`);
      await evaluate("document.execCommand('undo')");
      const undone = await evaluate(`${target}.${content}`);
      assert.equal(undone, value, 'Undo only the emote insertion');
      if (field !== 'textarea') {
        await evaluate('recentEmotesFixture.finishEditable()');
      }
    }
  }

  for (const change of ['rebuildSuggestions', 'moveEditor']) {
    await evaluate("recentEmotesFixture.reset('old draft', 4)");
    await clickRecentEmoteTarget(input, opener);
    await evaluate("document.querySelector('textarea').setRangeText('words', 4, 9, 'preserve')");
    await evaluate(`recentEmotesFixture.${change}()`);
    await clickRecentEmoteTarget(input, recentTile);
    const changedDraft = await evaluate('recentEmotesFixture.read().draft');
    assert.equal(changedDraft, 'old words ChannelAlias ', 'Keep new text after ' + change);
  }

  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickRecentEmoteTarget(input, opener);
  await evaluate("document.querySelector('textarea').setRangeText('words', 4, 9, 'preserve')");
  await evaluate('recentEmotesFixture.addSecondComposer(false)');
  await clickRecentEmoteTarget(input, recentTile);
  const afterMount = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(
    afterMount,
    'old words ChannelAlias ',
    'Keep the changed draft when another editor appears while the picker is open',
  );
  await evaluate("document.execCommand('undo')");
  const undone = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(undone, 'old words');
  await evaluate("document.getElementById('second-picker').parentElement.remove()");
  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickRecentEmoteTarget(input, opener);
  await clickRecentEmoteTarget(input, opener);
  await evaluate("document.querySelector('textarea').setSelectionRange(0, 4)");
  await clickRecentEmoteTarget(input, opener);
  await clickRecentEmoteTarget(input, recentTile);
  const reopened = await evaluate('recentEmotesFixture.read().draft');
  assert.equal(
    reopened,
    'ChannelAlias draft',
    'Discard the cancelled selection before reopening the menu',
  );

  await evaluate("recentEmotesFixture.focusSlate({ prefix: 'old draft', selectFrom: 4 })");
  await clickRecentEmoteTarget(input, opener);
  await evaluate("recentEmotesFixture.replaceSlateText('old draft')");
  await evaluate('recentEmotesFixture.rebuildSuggestions()');
  await clickRecentEmoteTarget(input, recentTile);
  const restored = await evaluate('recentEmotesFixture.takeSlateInsertion()');
  assert.deepEqual(
    restored,
    { text: 'ChannelAlias ', selected: 'draft', start: 4, end: 9 },
    'Restore the Slate selection after rebuilding suggestions for the same draft',
  );

  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await clickRecentEmoteTarget(input, opener);
  await evaluate(`(() => {
    const previous = document.querySelector('textarea');
    const next = document.createElement('textarea');
    next.dataset.aTarget = 'chat-input';
    next.value = 'next';
    previous.before(next);
    previous.hidden = true;
  })()`);
  await clickRecentEmoteTarget(input, recentTile);
  const drafts = await evaluate(
    "Array.from(document.querySelectorAll('textarea'), input => input.value)",
  );
  assert.deepEqual(
    drafts,
    ['next ChannelAlias ', 'old draft'],
    'Keep the old selection in the hidden editor',
  );
}

async function checkSecondComposer(input) {
  const { evaluate } = input;
  await waitForRecentEmotes(evaluate);
  await evaluate("recentEmotesFixture.reset('old draft', 4)");
  await evaluate('recentEmotesFixture.addSecondComposer()');
  await clickRecentEmoteTarget(input, "document.getElementById('second-picker')");
  await clickRecentEmoteTarget(input, recentTile);
  const drafts = "Array.from(document.querySelectorAll('textarea'), input => input.value)";
  const afterNested = await evaluate(drafts);
  assert.deepEqual(
    afterNested,
    ['second ChannelAlias ', 'old draft'],
    'Use the editor beside the picker when it becomes enabled without receiving focus',
  );
  await clickRecentEmoteTarget(input, "document.getElementById('original-picker')");
  await clickRecentEmoteTarget(input, recentTile);
  const afterOuter = await evaluate(drafts);
  assert.deepEqual(
    afterOuter,
    ['second ChannelAlias ', 'old ChannelAlias '],
    'Return to the outer composer even when the nested editor is still available',
  );
  const keptPanel = await evaluate(`(() => {
    const panel = document.querySelector('.tcl-composer');
    const picker = document.getElementById('second-picker');
    picker.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    picker.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    return panel.isConnected && panel.nextElementSibling === document.activeElement;
  })()`);
  assert.ok(keptPanel, 'An aborted click must leave suggestions with the active editor');
}

testInBrowser(
  'preview consent is independent of host access and shared images honor cancellation and priority',
  'preview-lifecycle.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
);
testInBrowser(
  'a reused preview anchor waits for its own visibility report',
  'preview-zone.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
);
testInBrowser(
  'image previews bound downloads, decode animations, and preserve separate link permissions',
  'preview-image.fixture.ts',
  (launch) =>
    withChromeInput(launch, async (input) => {
      await confirmFixtureActions(input, 'previewConsent');
      await checkAnimationPlayback(input);
    }),
);
testInBrowser(
  'the emote menu follows its button, fits the viewport and returns keyboard focus',
  'emote-menu.fixture.ts',
  (launch) =>
    withChromeInput(launch, async ({ send, evaluate }) => {
      await checkRenderedFixtureOutput({ evaluate });
      const waitForLayout = () =>
        send('Runtime.evaluate', {
          expression:
            'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
          awaitPromise: true,
        });
      async function resize(width, height) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await waitForLayout();
      }
      async function press(key, windowsVirtualKeyCode, text) {
        const event = { key, code: key, windowsVirtualKeyCode };
        await send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text });
        await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
      }
      async function expectMenuBounds(expected) {
        const bounds = await evaluate(`(() => {
          const menu = document.querySelector('#tcl-emote-menu:popover-open');
          const { x, y, width, height } = menu.getBoundingClientRect();
          return { x, y, width, height };
        })()`);
        assert.deepEqual(bounds, expected);
      }
      await resize(800, 600);
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await press('Enter', 13, '\r');
      await expectMenuBounds({ x: 435, y: 160, width: 350, height: 384 });
      const inputFocused = await evaluate(
        "document.activeElement.shadowRoot.activeElement.matches('input')",
      );
      assert.ok(inputFocused);
      const shadow = "document.querySelector('#tcl-emote-menu').shadowRoot";
      await evaluate(`${shadow}.querySelector('button.emote').focus()`);
      await evaluate('menuFixture.clearCatalog()');
      await waitForLayout();
      const restored = await evaluate(`${shadow}.activeElement?.matches('input')`);
      assert.ok(restored, 'Focus search after removing the last group');
      for (const language of ['ru', 'be', 'uk', 'en']) {
        await evaluate(`menuFixture.setLanguage('${language}')`);
        await waitForLayout();
        const label = await evaluate('menuFixture.catalogLabel()');
        const { nodes } = await send('Accessibility.getFullAXTree');
        const catalogs = nodes.filter(
          ({ role, name }) => role?.value === 'group' && name?.value === label,
        );
        assert.equal(catalogs.length, 1, `Expose one named catalog group in ${language}`);
      }
      await press('Escape', 27);
      const activeId = await evaluate('document.activeElement.id');
      assert.equal(activeId, 'opener', 'Escape returns focus to the opener after a live update');
      await evaluate(`(() => {
        document.documentElement.dir = 'rtl';
        document.querySelector('#opener').style.right = '450px';
      })()`);
      await press('Enter', 13, '\r');
      await expectMenuBounds({ x: 10, y: 160, width: 350, height: 384 });
      await evaluate(`(() => {
        document.documentElement.dir = 'ltr';
        document.body.style.height = '1200px';
        const style = document.querySelector('#opener').style;
        style.position = 'absolute';
        style.inset = '65px auto auto 15px';
      })()`);
      await expectMenuBounds({ x: 10, y: 106, width: 350, height: 384 });

      async function scrollTo(y) {
        await evaluate(`window.scrollTo(0, ${y})`);
        await waitForLayout();
        const scrollY = await evaluate('window.scrollY');
        assert.equal(scrollY, y);
      }
      await scrollTo(50);
      await expectMenuBounds({ x: 10, y: 56, width: 350, height: 384 });
      await resize(300, 240);
      await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
      await scrollTo(0);
      await expectMenuBounds({ x: 10, y: 106, width: 280, height: 124 });
      // Make room on the same side again without resizing the viewport.
      await scrollTo(50);
      await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
      await scrollTo(0);

      // Scrolling can flip the menu without resizing either the opener or the viewport.
      await evaluate("document.querySelector('#opener').style.top = '175px'");
      await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
      await scrollTo(45);
      await expectMenuBounds({ x: 10, y: 10, width: 280, height: 113 });
      await scrollTo(0);
      await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
      await scrollTo(160);
      await expectMenuBounds({ x: 10, y: 56, width: 280, height: 174 });
      await scrollTo(0);
      await expectMenuBounds({ x: 10, y: 10, width: 280, height: 158 });
      await press('Escape', 27);
      const focusRestored = await evaluate(
        "document.activeElement.matches('#opener:not([aria-expanded])')",
      );
      assert.ok(focusRestored);
      const menuRemoved = await evaluate("document.querySelector('#tcl-emote-menu') === null");
      assert.equal(menuRemoved, true);

      await clickRecentEmoteTarget({ send, evaluate }, "document.querySelector('#opener')");
      const focus = 'document.activeElement.shadowRoot.activeElement';
      const search = await evaluate(`${focus}.matches('input[type="search"]')`);
      assert.ok(search, 'Opening with a pointer focuses the search field');
      await press('Tab', 9);
      const close = await evaluate(`${focus}.matches('button.close')`);
      assert.ok(close, 'Tab moves from the search field to the close button');
      await press('Enter', 13, '\r');
      const returnTarget = await evaluate('document.activeElement.id');
      assert.equal(returnTarget, 'opener', 'Activating the close button returns focus');
    }),
);
testInBrowser(
  'the emote picker preserves paging, search, focus and Twitch load state',
  'emote-palette.fixture.ts',
);
testInBrowser(
  'channel emotes and avatars recover on navigation and Twitch picker reads cancel on close',
  'channel-transition.fixture.ts',
  checkFixtureOutput,
  { pathname: '/alpha' },
);
testInBrowser(
  'the Twitch bridge follows the committed channel when React reuses the chat root',
  'channel-identity.fixture.tsx',
  checkFixtureOutput,
  { pathname: '/alpha' },
);
testInBrowser(
  'channel emotes update through 7TV and BetterTTV events without reloading chat',
  'live-channel-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
);
testInBrowser(
  'cached emote replies keep their deadline and survive the clock moving backwards',
  'emote-cache.fixture.ts',
);
testInBrowser(
  'FrankerFaceZ catalogs respect channel and global availability and image variants',
  'frankerfacez.fixture.ts',
);
testInBrowser(
  'emote suggestions combine Twitch, 7TV, BetterTTV and FrankerFaceZ in the Boo composer',
  'emote-suggestions.fixture.ts',
);
testInBrowser(
  'recent emotes insert the available alias when a saved code collides',
  'recent-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkRecentCollision),
);
testInBrowser(
  'recent emotes are recorded only for trusted keyboard and mouse selections',
  'recent-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkRecentEmoteHistory),
);
testInBrowser(
  'replacing a selection keeps emote word boundaries in textarea, contenteditable and Slate',
  'recent-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkEmoteReplacement),
);
testInBrowser(
  'an enabled picker inserts into its own editor while the previous draft is still editable',
  'recent-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkSecondComposer),
);
testInBrowser(
  'draft emotes use the active catalog and replace only the completed word',
  'draft-emotes.fixture.ts',
);
testInBrowser(
  'Boo settings remount, control Twitch chat pause and isolate dialog keyboard input',
  'chat-settings.fixture.ts',
  (launch) => withChromeInput(launch, checkSettingsDialog),
);
testInBrowser(
  'Boo settings follow the new chat opener when Twitch keeps its menu',
  'chat-settings.fixture.ts',
  (launch) => withChromeInput(launch, (input) => confirmFixtureActions(input, 'settings')),
  { pathname: '/retained-settings-menu' },
);
testInBrowser(
  'filter drafts survive delayed storage notifications and commit on blur',
  'legacy-import.fixture.ts',
  (launch) =>
    withChromeInput(launch, async ({ send, evaluate }) => {
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await waitForFixtureAction(evaluate, 'draft', 'start');
      await send('Input.insertText', { text: '=abc' });
      await waitForFixtureAction(evaluate, 'draft', 'resume');
      await send('Input.insertText', { text: 'd' });
      await waitForFixtureAction(evaluate, 'draft', 'edit');
      await send('Input.insertText', { text: 'd' });
      await waitForFixtureAction(evaluate, 'draft', 'revert');
      const backspace = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
      await send('Input.dispatchKeyEvent', { ...backspace, type: 'rawKeyDown' });
      await send('Input.dispatchKeyEvent', { ...backspace, type: 'keyUp' });
      await checkRenderedFixtureOutput({ evaluate });
    }),
  { pathname: '/filter-draft' },
);
testInBrowser(
  'legacy import reconciles a lost storage acknowledgement without retrying',
  'legacy-import.fixture.ts',
  checkFixtureOutput,
  { pathname: '/import-acknowledgement' },
);
test('popup localizes its description and version without bundling full catalogs', async () => {
  const { outputFiles } = await build({
    ...reactBuildOptions,
    entryPoints: [fileURLToPath(new URL('../src/app/entrypoints/popup.ts', import.meta.url))],
    minify: true,
    write: false,
  });
  const [popup] = outputFiles;
  const manifest = { name: 'Test extension', version: '1.2.3' };
  const catalog = (language) =>
    readFile(new URL(`../src/shared/i18n/locales/${language}.json`, import.meta.url));
  for (const [stored, browser, chromeLocale, language] of [
    ['en', 'be', 'ru', 'en'],
    ['ru', 'uk', 'uk', 'ru'],
    ['uk', 'en', 'en', 'uk'],
    ['be', 'en', 'en', 'be'],
    ['auto', 'be-BY', 'en', 'be'],
    ['auto', 'fr', 'fr', 'en'],
    ['invalid', 'en', 'uk', 'uk'],
    [undefined, 'en', 'ru', 'ru'],
  ]) {
    const source = await catalog(language);
    const messages = JSON.parse(source);
    const fields = { name: {}, description: {}, version: {} };
    const document = { documentElement: {}, getElementById: (id) => fields[id] };
    function get() {
      if (stored === undefined) {
        throw new Error('Storage unavailable');
      }
      return { language: stored };
    }
    const chrome = {
      i18n: { getMessage: () => chromeLocale },
      runtime: { getManifest: () => manifest },
      storage: { local: { get } },
    };
    runInNewContext(
      popup.text,
      { chrome, document, navigator: { language: browser } },
      { microtaskMode: 'afterEvaluate' },
    );
    assert.equal(document.documentElement.lang, language);
    assert.equal(fields.name.textContent, manifest.name);
    assert.equal(fields.description.textContent, messages.extensionDescription.message);
    assert.equal(
      fields.version.textContent,
      messages.settingsVersion.message.replace('$VERSION$', manifest.version),
    );
  }
  const english = await catalog('en');
  assert.ok(
    popup.contents.byteLength < english.byteLength,
    'Keep the popup smaller than one full catalog',
  );
});

testInBrowser(
  'locale updates reach separate React roots and keep the options page independent',
  'i18n.fixture.ts',
);
testInBrowser(
  'suggestions and emote insertion follow the focused editor while the old draft stays mounted',
  'chat-mutations.fixture.ts',
  (launch) =>
    withChromeInput(launch, async ({ send, evaluate }) => {
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await checkRenderedFixtureOutput({ evaluate });
    }),
  { pathname: '/editor-switch' },
);
testInBrowser(
  'only replies to the viewer use the optional reply highlight and respect explicit rule colors',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/reply-highlights' },
);
testInBrowser(
  'failed chat starts leave no storage subscriptions behind',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/failed-start' },
);
testInBrowser(
  'chat updates preserve preview focus, refresh pinned rows and discover bonus controls',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/emote-srcset-focus' },
);
testInBrowser(
  'removed chat rows release their controls after losing the Twitch class',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/removed-rows' },
);
testInBrowser(
  'badge presentation changes preserve rendered messages and badge filters',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/badge-changes' },
);
testInBrowser(
  'a timed-out settings popover releases the detached chat',
  'chat-mutations.fixture.ts',
  (launch) =>
    withChromeInput(launch, async ({ send, evaluate }) => {
      await checkRenderedFixtureOutput({ evaluate });
      await send('HeapProfiler.collectGarbage');
      const released = await evaluate('window.oldChat.deref() === undefined');
      assert.ok(released, 'Release the old chat once the settings observer has stopped');
    }),
  { pathname: '/popover-cleanup' },
);
testInBrowser(
  'incoming messages and extension UI skip control searches',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/control-search' },
);
testInBrowser(
  'chat rows are scanned once per mount, channel switch or root replacement',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/first' },
);
testInBrowser(
  'deleted messages restore only the original message in the same channel',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/original' },
);
testInBrowser(
  'combined settings refresh the draft once with the updated provider status',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/combined-settings' },
);
testInBrowser(
  'native GIF description updates preserve expansion and focus',
  'chat-mutations.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/gif-description' },
);
testInBrowser(
  'copy actions survive chat edits, follow the locale, and report clipboard outcomes',
  'chat-copy-actions.fixture.ts',
);
testInBrowser(
  'chat tooltips preserve reply context and open previews for all third-party providers',
  'chat-tooltips.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
);
testInBrowser(
  'chat tooltip resizing accounts for the visible height of a clipped chat',
  'chat-tooltips.fixture.ts',
  (launch) =>
    withChromeInput(
      { ...launch, args: [...launch.args, '--window-size=800,460'] },
      checkRenderedFixtureOutput,
    ),
);
testInBrowser(
  'moving across overlapping reply tooltips switches immediately and preserves wheel scrolling',
  'chat-tooltip-pointer.fixture.ts',
  (launch) => withChromeInput(launch, checkOverlappingReplies),
);
testInBrowser(
  'keyboard readers can scroll long replies and open emote sources without losing their place in chat',
  'chat-tooltip-keyboard.fixture.ts',
  (launch) => withChromeInput(launch, checkTooltipKeyboard),
);
testInBrowser(
  'browser fixture waits respect deadlines and keep the first successful result',
  'browser-wait.fixture.ts',
);
testInBrowser(
  'FFZ:GE redemptions enlarge only the last 7TV emote in the matching chat message',
  'giant-emotes.fixture.ts',
  (launch) => withChromeInput(launch, checkRenderedFixtureOutput),
  { pathname: '/praden' },
);
testInBrowser(
  'legacy preferences stay pending until the extension options page approves them',
  'legacy-import.fixture.ts',
  (launch) => withChromeInput(launch, (input) => confirmFixtureActions(input, 'confirmImport')),
);
