import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const manifestPath = 'extension/manifest.json';
const versionPaths = [manifestPath, 'package.json', 'package-lock.json'];
const chromeVersionPartLimit = 65535;

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version)) {
    return null;
  }

  const parts = version.split('.').map(Number);
  if (parts.every((part) => part === 0) || parts.some((part) => part > chromeVersionPartLimit)) {
    return null;
  }
  return parts;
}

function releaseSource(tag) {
  if (!/^v[0-9]+(\.[0-9]+){0,3}$/.test(tag)) {
    throw new Error(`Invalid release tag ${tag}.`);
  }

  const revision = `refs/tags/${tag}^{commit}`;
  const [commit, parents, recordedSource] = git(
    'show',
    '-s',
    '--format=%H%n%P%n%(trailers:key=Release-Source,valueonly,separator=%x2C)',
    revision,
  ).split('\n');

  // Older tags point directly to their promoted source commit.
  if (recordedSource === parents && parents && !parents.includes(' ')) {
    return parents;
  }
  return commit;
}

function isAncestor(ancestor, descendant) {
  try {
    git('merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch (error) {
    if (error.status === 1) {
      return false;
    }
    throw error;
  }
}

function selectReleaseVersion(source) {
  const tags = git('tag', '--list', 'v*', '--sort=-version:refname')
    .split('\n')
    .filter((tag) => versionParts(tag.slice(1)));

  const existingTag = tags.find((tag) => releaseSource(tag) === source);
  if (existingTag) {
    return existingTag.slice(1);
  }

  const [latestTag] = tags;
  if (latestTag && isAncestor(source, releaseSource(latestTag))) {
    console.error(`Skipping ${source} because ${latestTag} already tags a later source commit.`);
    return null;
  }

  const baseVersion = latestTag ? latestTag.slice(1) : readJson(manifestPath).version;
  const parts = versionParts(baseVersion);
  if (!parts) {
    throw new Error(`Expected a Chrome-compatible X.Y.Z version. Got ${baseVersion}.`);
  }

  const [major, minor, patch] = parts;
  if (patch === chromeVersionPartLimit) {
    throw new Error(`Cannot increment the patch component of ${baseVersion} past 65535.`);
  }
  return `${major}.${minor}.${patch + 1}`;
}

function stageReleaseVersion(version) {
  if (!versionParts(version)) {
    throw new Error(`Invalid extension release version ${version}.`);
  }

  const versionFiles = versionPaths.map(readJson);
  const [manifest, packageJson, lockfile] = versionFiles;
  const lockfileRoot = lockfile.packages?.[''];
  if (!lockfileRoot) {
    throw new Error('Expected the root package entry in package-lock.json.');
  }

  manifest.version = version;
  packageJson.version = version;
  lockfile.version = version;
  lockfileRoot.version = version;

  for (const [index, path] of versionPaths.entries()) {
    writeFileSync(path, `${JSON.stringify(versionFiles[index], null, 2)}\n`);
  }
  git('add', '--', ...versionPaths);
  return git('write-tree');
}

function createReleaseCommit(version, builtTree) {
  const tree = stageReleaseVersion(version);
  if (tree !== builtTree) {
    throw new Error('The release tree differs from the tree used to build the ZIP.');
  }

  const source = git('rev-parse', 'HEAD');
  return git(
    '-c',
    'user.name=github-actions[bot]',
    '-c',
    'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit-tree',
    tree,
    '-p',
    source,
    '-m',
    `Bump release version to ${version}`,
    '-m',
    `Release-Source: ${source}`,
  );
}

const [, , command, argument, builtTree] = process.argv;
switch (command) {
  case 'prepare': {
    const version = selectReleaseVersion(git('rev-parse', 'HEAD'));
    if (version) {
      const tree = stageReleaseVersion(version);
      console.log(`version=${version}\ntree=${tree}`);
    }
    break;
  }
  case 'commit':
    console.log(createReleaseCommit(argument, builtTree));
    break;
  case 'source':
    console.log(releaseSource(argument));
    break;
  default:
    throw new Error('Expected one of prepare, commit, or source.');
}
