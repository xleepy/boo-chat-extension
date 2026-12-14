import { build } from 'esbuild';
import { reactBuildOptions } from './react-build.mjs';

await build({
  ...reactBuildOptions,
  entryPoints: [
    'src/app/entrypoints/chat.ts',
    'src/app/entrypoints/twitch-channel.ts',
    'src/app/entrypoints/options.ts',
    'src/app/entrypoints/popup.ts',
    'src/app/entrypoints/worker.ts',
  ],
  outdir: 'extension/generated',
  minify: true,
  logLevel: 'info',
});
