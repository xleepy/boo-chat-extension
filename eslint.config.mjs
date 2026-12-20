import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import prettier from 'eslint-config-prettier/flat';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const typescriptFiles = ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'];
const jsxFiles = ['src/**/*.tsx', 'test/**/*.tsx'];
const namedAwait = {
  selector:
    ':not(ExpressionStatement, VariableDeclarator, AssignmentExpression, ReturnStatement, ArrowFunctionExpression) > AwaitExpression',
  message: 'Save the awaited result in a named variable before using it.',
};
const awaitWithoutChain = {
  selector:
    ':matches(AwaitExpression, AwaitExpression > ChainExpression) > CallExpression > MemberExpression.callee[computed=false][property.name=/^(then|catch|finally)$/]',
  message: 'Use await with try/catch/finally instead of awaiting a promise chain.',
};
const jsx = ':matches(JSXElement, JSXFragment)';
const lowercaseJsxDeclarations = [
  `:matches(Program, ExportNamedDeclaration, ExportDefaultDeclaration) > FunctionDeclaration[id.name=/^[a-z]/] > BlockStatement ReturnStatement > ${jsx}`,
  `:matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator[id.name=/^[a-z]/] > ArrowFunctionExpression > ${jsx}`,
  `:matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator[id.name=/^[a-z]/] > :matches(ArrowFunctionExpression, FunctionExpression) > BlockStatement ReturnStatement > ${jsx}`,
].join(', ');
const layers = ['shared', 'entities', 'features', 'widgets', 'pages', 'app'];
const sliceRules = layers.map((layer, index) => ({
  files: [`src/${layer}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: layers.slice(Math.max(index, 1)).map((name) => `@/${name}/**`),
            message:
              'Import lower slices by public API and modules in your own slice by relative path.',
          },
          {
            regex:
              '^@/(?:(?:entities|features|widgets|pages|shared/(?:lib|ui))/[^/]+/|shared/i18n/)',
            message: 'Import the public API instead of an internal module.',
          },
        ],
      },
    ],
  },
}));

export default [
  js.configs.recommended,
  {
    rules: { 'no-restricted-syntax': ['error', namedAwait, awaitWithoutChain] },
  },
  {
    files: ['scripts/**/*.mjs', 'test/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: typescriptFiles,
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ['typescript', 'jsx'] },
        },
      },
      globals: { ...globals.browser, chrome: 'readonly' },
    },
    // tsc validates names and unused declarations, including type-only imports.
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off', 'no-nested-ternary': 'error' },
  },
  {
    files: jsxFiles,
    plugins: { react },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      'react/prop-types': 'off',
      'react/jsx-pascal-case': 'error',
      'no-restricted-syntax': [
        'error',
        namedAwait,
        awaitWithoutChain,
        {
          selector: lowercaseJsxDeclarations,
          message: 'Give React components a PascalCase name and render them as JSX.',
        },
      ],
    },
  },
  { ...reactHooks.configs.flat.recommended, files: typescriptFiles },
  ...sliceRules,
  prettier,
  {
    rules: { curly: ['error', 'all'] },
  },
  {
    files: jsxFiles,
    rules: {
      'react/jsx-first-prop-new-line': ['error', 'multiline'],
      'react/jsx-max-props-per-line': ['error', { maximum: 1, when: 'multiline' }],
    },
  },
];
