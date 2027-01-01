import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { reactBuildOptions } from '../scripts/react-build.mjs';
import { runBrowserFixture, testInBrowser } from './browser-runner.mjs';
import {
  checkRenderedFixtureOutput,
  confirmFixtureActions,
  waitForFixtureAction,
} from './fixture-input.mjs';
import { checkReleasedChat, checkEditorSwitch } from './chat-mutations.input.mjs';
import { checkOverlappingReplies, checkTooltipKeyboard } from './chat-tooltips.input.mjs';
import { checkEmoteMenu } from './emote-menu.input.mjs';
import { checkPreviewDownloads } from './preview-image.input.mjs';
import {
  checkRecentCollision,
  checkRecentEmoteHistory,
  checkEmoteReplacement,
  checkSecondComposer,
} from './recent-emotes.input.mjs';
import { checkSettingsDialog, checkFilterDraft } from './settings.input.mjs';

test('a missing Chrome executable reports how to select a browser', async () => {
  const executable = fileURLToPath(new URL('./missing-chrome-executable', import.meta.url));
  for (const input of [undefined, checkRenderedFixtureOutput]) {
    await assert.rejects(
      runBrowserFixture('browser-wait.fixture.ts', { input, executable }),
      (error) => {
        assert.match(error.message, /CHROME_BIN/);
        assert.equal(error.cause?.code, 'ENOENT');
        return true;
      },
    );
  }
});

test('missing files in a running scenario preserve the original error', async () => {
  const path = fileURLToPath(new URL('./missing-scenario-file', import.meta.url));
  const input = () => readFile(path);
  await assert.rejects(runBrowserFixture('browser-wait.fixture.ts', { input }), {
    code: 'ENOENT',
    path,
  });
});

test('finishing a page before the final input fails the ordered sequence', async () => {
  await assert.rejects(
    waitForFixtureAction(
      async () => ({ status: 'passed', action: 'first' }),
      'steps',
      'last',
      'first',
    ),
    /Expected steps step "last"/,
  );
});

test('a late touch click is observable after the settings fixture completes', async () => {
  const clicks = ['0', '1'];
  await waitForFixtureAction(
    async () => ({ status: 'passed', action: clicks.shift() }),
    'backgroundClicks',
    '1',
  );
});

testInBrowser(
  'preview consent is independent of host access and shared images honor cancellation and priority',
  'preview-lifecycle.fixture.ts',
  { input: checkRenderedFixtureOutput },
);
testInBrowser(
  'a reused preview anchor waits for its own visibility report',
  'preview-zone.fixture.ts',
  { input: checkRenderedFixtureOutput },
);
testInBrowser(
  'image previews bound downloads, decode animations, and preserve separate link permissions',
  'preview-image.fixture.ts',
  { input: checkPreviewDownloads },
);
testInBrowser(
  'the emote menu follows its button, fits the viewport and returns keyboard focus',
  'emote-menu.fixture.ts',
  { input: checkEmoteMenu },
);
testInBrowser(
  'the emote picker preserves paging, search, focus and Twitch load state',
  'emote-palette.fixture.ts',
);
testInBrowser(
  'channel emotes and avatars recover on navigation and Twitch picker reads cancel on close',
  'channel-transition.fixture.ts',
  { pathname: '/alpha' },
);
testInBrowser(
  'the Twitch bridge follows the committed channel when React reuses the chat root',
  'channel-identity.fixture.tsx',
  { pathname: '/alpha' },
);
testInBrowser(
  'channel emotes update through 7TV and BetterTTV events without reloading chat',
  'live-channel-emotes.fixture.ts',
  { input: checkRenderedFixtureOutput },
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
  { input: checkRecentCollision },
);
testInBrowser(
  'recent emotes are recorded only for trusted keyboard and mouse selections',
  'recent-emotes.fixture.ts',
  { input: checkRecentEmoteHistory },
);
testInBrowser(
  'replacing a selection keeps emote word boundaries in textarea, contenteditable and Slate',
  'recent-emotes.fixture.ts',
  { input: checkEmoteReplacement },
);
testInBrowser(
  'an enabled picker inserts into its own editor while the previous draft is still editable',
  'recent-emotes.fixture.ts',
  { input: checkSecondComposer },
);
testInBrowser(
  'draft emotes use the active catalog and replace only the completed word',
  'draft-emotes.fixture.ts',
);
testInBrowser(
  'Boo settings remount, control Twitch chat pause and isolate dialog keyboard input',
  'chat-settings.fixture.ts',
  { input: checkSettingsDialog },
);
testInBrowser(
  'Boo settings follow the new chat opener when Twitch keeps its menu',
  'chat-settings.fixture.ts',
  {
    input: (input) => confirmFixtureActions(input, 'settings'),
    pathname: '/retained-settings-menu',
  },
);
testInBrowser(
  'filter drafts survive delayed storage notifications and commit on blur',
  'legacy-import.fixture.ts',
  { input: checkFilterDraft, pathname: '/filter-draft' },
);
testInBrowser(
  'legacy import reconciles a lost storage acknowledgement without retrying',
  'legacy-import.fixture.ts',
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
  { input: checkEditorSwitch, pathname: '/editor-switch' },
);
testInBrowser(
  'only replies to the viewer use the optional reply highlight and respect explicit rule colors',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/reply-highlights' },
);
testInBrowser(
  'failed chat starts leave no storage subscriptions behind',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/failed-start' },
);
testInBrowser(
  'chat updates preserve preview focus, refresh pinned rows and discover bonus controls',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/emote-srcset-focus' },
);
testInBrowser(
  'removed chat rows release their controls after losing the Twitch class',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/removed-rows' },
);
testInBrowser(
  'badge presentation changes preserve rendered messages and badge filters',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/badge-changes' },
);
testInBrowser(
  'a timed-out settings popover releases the detached chat',
  'chat-mutations.fixture.ts',
  { input: checkReleasedChat, pathname: '/popover-cleanup' },
);
testInBrowser(
  'incoming messages and extension UI skip control searches',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/control-search' },
);
testInBrowser(
  'chat rows are scanned once per mount, channel switch or root replacement',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/first' },
);
testInBrowser(
  'deleted messages restore only the original message in the same channel',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/original' },
);
testInBrowser(
  'combined settings refresh the draft once with the updated provider status',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/combined-settings' },
);
testInBrowser(
  'native GIF description updates preserve expansion and focus',
  'chat-mutations.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/gif-description' },
);
testInBrowser(
  'copy actions survive chat edits, follow the locale, and report clipboard outcomes',
  'chat-copy-actions.fixture.ts',
);
testInBrowser(
  'chat tooltips preserve reply context and open previews for all third-party providers',
  'chat-tooltips.fixture.ts',
  { input: checkRenderedFixtureOutput },
);
testInBrowser(
  'chat tooltip resizing accounts for the visible height of a clipped chat',
  'chat-tooltips.fixture.ts',
  { input: checkRenderedFixtureOutput, args: ['--window-size=800,460'] },
);
testInBrowser(
  'moving across overlapping reply tooltips switches immediately and preserves wheel scrolling',
  'chat-tooltip-pointer.fixture.ts',
  { input: checkOverlappingReplies },
);
testInBrowser(
  'keyboard readers can scroll long replies and open emote sources without losing their place in chat',
  'chat-tooltip-keyboard.fixture.ts',
  { input: checkTooltipKeyboard },
);
testInBrowser(
  'browser fixture waits respect deadlines and keep the first successful result',
  'browser-wait.fixture.ts',
);
testInBrowser(
  'FFZ:GE redemptions enlarge only the last 7TV emote in the matching chat message',
  'giant-emotes.fixture.ts',
  { input: checkRenderedFixtureOutput, pathname: '/praden' },
);
testInBrowser(
  'legacy preferences stay pending until the extension options page approves them',
  'legacy-import.fixture.ts',
  { input: (input) => confirmFixtureActions(input, 'confirmImport') },
);
