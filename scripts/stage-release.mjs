import { copyFileSync, cpSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const stage = process.argv[2];
if (!stage || readdirSync(stage).length) {
  throw new Error('Expected an empty staging directory for the release archive.');
}

cpSync('extension', stage, { recursive: true });
copyFileSync('LICENSE', join(stage, 'LICENSE'));
mkdirSync(join(stage, 'licenses'));
for (const name of ['react', 'react-dom', 'scheduler', 'zustand']) {
  copyFileSync(join('node_modules', name, 'LICENSE'), join(stage, 'licenses', name + '.txt'));
}
