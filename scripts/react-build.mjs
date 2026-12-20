import { readFile } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { transformAsync } from '@babel/core';
import reactCompiler from 'babel-plugin-react-compiler';

const manifestText = await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8');
const manifest = JSON.parse(manifestText);

const compiler = {
  name: 'react-compiler',
  setup(build) {
    build.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
      if (path.split(sep).includes('node_modules')) {
        return;
      }

      const tsx = path.endsWith('.tsx');
      const source = await readFile(path, 'utf8');
      const result = await transformAsync(source, {
        filename: path,
        babelrc: false,
        configFile: false,
        parserOpts: { plugins: tsx ? ['typescript', 'jsx'] : ['typescript'] },
        plugins: [reactCompiler],
        sourceMaps: 'inline',
      });
      return {
        contents: result.code,
        loader: tsx ? 'tsx' : 'ts',
        resolveDir: dirname(path),
      };
    });
  },
};

export const reactBuildOptions = {
  bundle: true,
  format: 'iife',
  target: `chrome${manifest.minimum_chrome_version}`,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'text' },
  plugins: [compiler],
};
