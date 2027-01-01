import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { reactBuildOptions } from '../scripts/react-build.mjs';
import { dumpChromePage, withChromeInput } from './chrome-input.mjs';

const defaultBrowser =
  {
    win32: join(
      process.env.ProgramFiles ?? 'C:/Program Files',
      'Google/Chrome/Application/chrome.exe',
    ),
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }[process.platform] ?? 'google-chrome';

async function checkFixtureOutput(launch) {
  const stdout = await dumpChromePage(launch);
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

async function buildFixturePage(directory, fixture) {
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

  return page;
}

export function testInBrowser(name, entry, options) {
  test(name, { timeout: 25_000 }, () => runBrowserFixture(entry, options));
}

export async function runBrowserFixture(
  entry,
  { input, pathname, args = [], executable = process.env.CHROME_BIN ?? defaultBrowser } = {},
) {
  const fixture = fileURLToPath(new URL(entry, import.meta.url));
  const tempRoot = await realpath(tmpdir());
  const directory = await mkdtemp(join(tempRoot, '7tv-emote-ui-'));
  try {
    const page = await buildFixturePage(directory, fixture);
    function run(url) {
      const launch = {
        executable,
        args: [
          ...args,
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
      };
      return input ? withChromeInput(launch, input) : checkFixtureOutput(launch);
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
}
