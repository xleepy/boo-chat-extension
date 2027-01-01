import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const manifest = 'extension/manifest.json';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'boo-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

  // Even a test launched from a Git hook must use its own worktree and index.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = join(root, 'empty-git-config');
  function run(program, args, cwd = root) {
    return execFileSync(program, args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
      windowsHide: true,
      timeout: 15_000,
    }).trimEnd();
  }
  function cli(script, ...args) {
    return run(process.execPath, [join(project, 'scripts', script), ...args]);
  }
  function write(path, data) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  return { root, run, cli, write };
}

function checkout(t) {
  const { root, run, cli, write } = workspace(t);
  const git = (...args) => run('git', args);
  const version = (...args) => cli('release-version.mjs', ...args);
  const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  function commit(message) {
    git('add', '--all');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }

  git('init', '-q', '--initial-branch=main');
  git('config', 'user.name', 'Release fixture');
  git('config', 'user.email', 'release@example.test');
  const initial = { version: '0.2.3' };
  write(manifest, JSON.stringify(initial));
  write('package.json', JSON.stringify(initial));
  write('package-lock.json', JSON.stringify({ ...initial, packages: { '': initial } }));
  const first = commit('Initial draft');
  return { git, cli, version, write, json, commit, first };
}

test('release preparation, repeat and late promotion keep the selected source and tree', (t) => {
  const { git, version, write, json, commit, first } = checkout(t);
  write('src/chat.ts', 'export {};');
  const source = commit('Promoted source');
  const prepared = version('prepare');
  const tree = git('write-tree');
  assert.equal(prepared, 'version=0.2.4\ntree=' + tree);
  for (const path of [manifest, 'package.json', 'package-lock.json']) {
    assert.equal(json(path).version, '0.2.4', path);
  }
  assert.equal(json('package-lock.json').packages[''].version, '0.2.4');

  const release = version('commit', '0.2.4', tree);
  assert.equal(git('rev-parse', 'HEAD'), source);
  assert.equal(git('rev-parse', release + '^'), source);
  assert.equal(git('rev-parse', release + '^{tree}'), tree);
  git('tag', 'v0.2.4', release);
  assert.equal(version('source', 'v0.2.4'), source);

  git('restore', '--staged', '--worktree', '.');
  assert.equal(version('prepare'), prepared, 'Repeat the same release without a new version');
  git('restore', '--staged', '--worktree', '.');
  git('switch', '--detach', first);
  assert.equal(version('prepare'), '', 'A later source has already been released');
  assert.equal(git('status', '--porcelain'), '');
});

test('release tags distinguish direct sources and unrelated Release-Source trailers', (t) => {
  const { git, version, write, commit, first } = checkout(t);
  git('tag', 'v1.2.9', first);
  assert.equal(version('source', 'v1.2.9'), first);
  write('src/chat.ts', 'export {};');
  commit('Other source');
  assert.match(version('prepare'), /^version=1\.2\.10\n/);
  const unrelated = git(
    'commit-tree',
    git('write-tree'),
    '-p',
    'HEAD',
    '-m',
    'Different parent',
    '-m',
    'Release-Source: ' + first,
  );
  git('tag', 'v1.2.10', unrelated);
  assert.equal(version('source', 'v1.2.10'), unrelated, 'A trailer cannot name a different parent');
  assert.throws(() => version('source', 'HEAD'), /Invalid release tag/);
});

test('release commits reject a changed build tree and Chrome patch overflow', (t) => {
  const { git, version, write, commit, first } = checkout(t);
  git('tag', 'v1.0.65534', first);
  git('tag', 'v1.0.65536', first);
  write('src/chat.ts', 'export {};');
  const source = commit('Last patch');
  assert.match(version('prepare'), /^version=1\.0\.65535\n/);
  const tree = git('write-tree');
  write(manifest, JSON.stringify({ version: '1.0.65535', name: 'Changed after build' }));
  assert.throws(() => version('commit', '1.0.65535', tree), /release tree differs/);
  assert.equal(git('rev-parse', 'HEAD'), source);

  git('tag', 'v1.0.65535', first);
  assert.throws(() => version('prepare'), /past 65535/);
});

test('release notes omit documentation and manifest-only version bumps', (t) => {
  const { git, cli, write, commit, first } = checkout(t);
  write('README.md', 'Documentation');
  commit('Update documentation');
  write(manifest, JSON.stringify({ version: '0.2.4' }));
  commit('Version only');
  write(manifest, JSON.stringify({ version: '0.2.5', name: 'New name' }));
  const rename = commit('Rename extension');
  write('src/chat.ts', 'export {};');
  const chat = commit('Update chat');

  const url = 'https://example.test/boo';
  const link = (id) => '([' + git('rev-parse', '--short', id) + '](' + url + '/commit/' + id + '))';
  assert.equal(
    cli('release-changes.mjs', first + '..HEAD', url),
    '- Rename extension ' + link(rename) + '\n- Update chat ' + link(chat),
  );
});

test('release notes include changes to the packaged license and staging script', (t) => {
  const { cli, write, commit, first } = checkout(t);
  write('LICENSE', 'License for the packaged extension');
  commit('Update packaged license');
  write('scripts/stage-release.mjs', "copyFileSync('LICENSE', join(stage, 'LICENSE'));");
  commit('Stage the extension license');
  write('README.md', 'Packaging instructions');
  commit('Document packaging');

  const changes = cli('release-changes.mjs', first + '..HEAD', 'https://example.test/boo');
  assert.deepEqual(
    changes.split('\n').map((line) => line.split(' (')[0]),
    ['- Update packaged license', '- Stage the extension license'],
  );
});

test('the release package contains only the extension, translations and licenses', (t) => {
  const { root, cli, run, write } = workspace(t);
  cpSync(join(project, 'extension'), join(root, 'extension'), { recursive: true });
  const expected = new Map();
  function include(source, target) {
    const bytes = readFileSync(join(project, source));
    write(source, bytes);
    expected.set(target, bytes);
  }
  include('LICENSE', 'LICENSE');
  for (const name of ['react', 'react-dom', 'scheduler', 'zustand']) {
    include('node_modules/' + name + '/LICENSE', 'licenses/' + name + '.txt');
  }

  const metadata = JSON.parse(readFileSync(join(root, manifest), 'utf8'));
  const scripts = [
    metadata.background.service_worker,
    ...metadata.content_scripts.flatMap(({ js }) => js),
    'generated/popup.js',
    'generated/options.js',
  ];
  const languages = ['en', 'ru', 'uk'];
  // npm test can run directly after npm ci. CI builds first and checks the actual bundles.
  if (
    !existsSync(join(root, 'extension/generated')) &&
    !existsSync(join(root, 'extension/_locales'))
  ) {
    for (const script of scripts) {
      write('extension/' + script, '// ' + script);
    }
    for (const language of languages) {
      write(
        'extension/_locales/' + language + '/messages.json',
        readFileSync(join(project, 'src/shared/i18n/locales', language + '.json')),
      );
    }
  }
  const assets = [
    'manifest.json',
    metadata.options_ui.page,
    metadata.action.default_popup,
    'ui.css',
    'options.css',
    'popup.css',
    'icons/popup-mascot.gif',
    ...metadata.content_scripts.flatMap(({ css }) => css ?? []),
    ...Object.values(metadata.icons),
    ...Object.values(metadata.action.default_icon),
    ...metadata.web_accessible_resources.flatMap(({ resources }) => resources),
    ...scripts,
    ...languages.map((language) => '_locales/' + language + '/messages.json'),
  ];
  for (const path of assets) {
    expected.set(path, readFileSync(join(root, 'extension', path)));
  }

  write('README.md', 'Keep repository files out of the archive');
  const stage = join(root, 'stage');
  mkdirSync(stage);
  cli('stage-release.mjs', stage);
  assert.throws(() => cli('stage-release.mjs', stage), /empty staging directory/);
  const paths = readdirSync(stage, { recursive: true })
    .filter((name) => statSync(join(stage, name)).isFile())
    .map((name) => name.split(sep).join('/'));
  assert.deepEqual(paths.sort(), [...expected.keys()].sort());
  for (const [path, bytes] of expected) {
    assert.ok(bytes.length && bytes.equals(readFileSync(join(stage, path))), path);
  }

  if (process.platform === 'linux') {
    const archive = join(root, 'release.zip');
    run('zip', ['-q', '-X', '-r', archive, '.'], stage);
    run('unzip', ['-tq', archive]);
    const entries = run('unzip', ['-Z1', archive])
      .split('\n')
      .filter((path) => !path.endsWith('/'));
    assert.deepEqual(entries.sort(), paths);
  }
});
