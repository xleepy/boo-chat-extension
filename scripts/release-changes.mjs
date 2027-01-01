import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

const manifestPath = 'extension/manifest.json';
const extensionPaths = [
  'src/',
  'extension/',
  'scripts/build.mjs',
  'scripts/react-build.mjs',
  'scripts/stage-release.mjs',
  'LICENSE',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
];

function gitOutput(...args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function readManifest(revision) {
  const source = gitOutput('show', `${revision}:${manifestPath}`);
  try {
    return JSON.parse(source);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

function onlyChangesManifestVersion(commit) {
  const paths = gitOutput(
    'diff-tree',
    '--root',
    '--no-commit-id',
    '--name-status',
    '--no-renames',
    '-r',
    commit,
    '--',
    ...extensionPaths,
  ).trimEnd();
  if (paths !== `M\t${manifestPath}`) {
    return false;
  }

  const before = readManifest(`${commit}^`);
  const after = readManifest(commit);
  if (typeof before?.version !== 'string' || typeof after?.version !== 'string') {
    return false;
  }

  const { version: beforeVersion, ...beforeFields } = before;
  const { version: afterVersion, ...afterFields } = after;
  return beforeVersion !== afterVersion && isDeepStrictEqual(beforeFields, afterFields);
}

const [, , range, repositoryUrl] = process.argv;
if (!range || !repositoryUrl) {
  throw new Error('Expected a Git range and a repository URL.');
}

const entries = gitOutput(
  'log',
  '--full-history',
  '--no-merges',
  '--reverse',
  `--format=%H%x00- %s ([%h](${repositoryUrl}/commit/%H))`,
  '--end-of-options',
  range,
  '--',
  ...extensionPaths,
).split(/\r?\n/);

for (const entry of entries) {
  if (!entry) {
    continue;
  }

  const [commit, line] = entry.split('\0', 2);
  if (!onlyChangesManifestVersion(commit)) {
    console.log(line);
  }
}
