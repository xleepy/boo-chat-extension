import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { reactBuildOptions } from '../scripts/react-build.mjs';
import { runRenderedFixture } from './run-rendered-fixture.mjs';

const runBrowser = promisify(execFile);
const defaultBrowser =
  {
    win32: join(
      process.env.ProgramFiles ?? 'C:/Program Files',
      'Google/Chrome/Application/chrome.exe',
    ),
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }[process.platform] ?? 'google-chrome';

async function runVirtualFixture({ executable, args, url }) {
  const { stdout } = await runBrowser(
    executable,
    [...args, '--virtual-time-budget=2000', '--dump-dom', url],
    { timeout: 15_000, windowsHide: true },
  );
  const result = stdout.match(/<output id="result" data-status="([^"]+)">([^<]*)<\/output>/);
  return { status: result?.[1], message: result?.[2] };
}

function testInBrowser(name, entry, runFixture = runVirtualFixture) {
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
          `<meta http-equiv="Content-Security-Policy" content="img-src data:; require-trusted-types-for 'script'; trusted-types 'none'">`,
          '<output id="result"></output><script src="fixture.js"></script>',
        ].join('\n'),
      );

      const { status, message } = await runFixture({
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
        url: pathToFileURL(page).href,
      }).catch((error) => {
        if (error.code === 'ENOENT') {
          throw new Error('Set CHROME_BIN to the path of Chrome or another Chromium browser.', {
            cause: error,
          });
        }
        throw error;
      });

      assert.equal(status, 'passed', message || 'The browser did not report a test result.');
    } finally {
      const resolved = await realpath(directory);
      assert.equal(dirname(resolved), tempRoot);
      assert.equal(resolved, directory);
      await rm(resolved, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

testInBrowser(
  'the emote picker preserves paging, search, focus and Twitch load state',
  'emote-palette.fixture.ts',
);
testInBrowser(
  'channel emotes and avatars recover while a Twitch navigation is settling',
  'channel-transition.fixture.ts',
);
testInBrowser(
  'emote suggestions combine Twitch, 7TV and BetterTTV in the Boo composer',
  'emote-suggestions.fixture.ts',
);
testInBrowser(
  'draft emotes use the active catalog and replace only the completed word',
  'draft-emotes.fixture.ts',
);
testInBrowser(
  'the Boo settings button remounts and the dialog keeps keys away from Twitch shortcuts',
  'chat-settings.fixture.ts',
  runRenderedFixture,
);
testInBrowser(
  'locale updates reach separate React roots and keep the options page independent',
  'i18n.fixture.ts',
);
testInBrowser(
  'copy actions survive chat edits, follow the locale, and report clipboard outcomes',
  'chat-copy-actions.fixture.ts',
);
