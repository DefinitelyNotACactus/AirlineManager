import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier';
import solidTypescript from 'eslint-plugin-solid/configs/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ALL_CODE_FILES = ['**/*.{js,mjs,cjs,ts,tsx,mts,cts}'];
const TS_FILES = ['**/*.{ts,tsx,mts,cts}'];
const TYPE_CHECKED_FILES = ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'];

const FOCUSED_OR_SKIPPED_TEST_PROPERTIES = ['describe', 'it', 'test'].flatMap((object) =>
  ['only', 'skip', 'todo'].map((property) => ({
    object,
    property,
    message: 'Focused, skipped, or todo tests are forbidden; every test must run.',
  })),
);

const noCommentsPlugin = {
  meta: {
    name: 'airline-manager-local',
  },
  rules: {
    'no-comments': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow all comments in source files.',
        },
        schema: [],
        messages: {
          forbidden: 'Comments are forbidden in source files.',
        },
      },
      create(context) {
        return {
          Program() {
            const comments = context.sourceCode.getAllComments();
            for (const comment of comments) {
              context.report({
                loc: comment.loc,
                messageId: 'forbidden',
              });
            }
          },
        };
      },
    },
  },
};

function createLayerImportPattern(layer, message) {
  return {
    regex: `^(?:(?:\\.\\.?\\/)+|\\/?src\\/|@\\/)(?:src\\/)?${layer}(?:\\/|$)`,
    message,
  };
}

const RELATIVE_IMPORT_PATTERN = {
  regex: '^\\.\\.?\\/',
  message: 'Use @/ module path aliases instead of relative imports.',
};

const TEST_RESTRICTED_GLOBALS = [
  {
    name: 'setTimeout',
    message: 'Do not use sleep or setTimeout waits in tests; assert behavior with timeouts.',
  },
  {
    name: 'setInterval',
    message: 'Do not use setInterval waits in tests; assert behavior with timeouts.',
  },
];

const ENGINE_RESTRICTED_GLOBALS = [
  { name: 'window', message: 'src/engine/ must not reference browser globals.' },
  { name: 'document', message: 'src/engine/ must not reference browser globals.' },
  { name: 'navigator', message: 'src/engine/ must not reference browser globals.' },
  { name: 'self', message: 'src/engine/ must not reference global scope aliases.' },
  { name: 'process', message: 'src/engine/ must not reference Node.js globals.' },
  { name: 'globalThis', message: 'src/engine/ must not reference globalThis.' },
  { name: 'localStorage', message: 'src/engine/ must not access browser storage.' },
  { name: 'sessionStorage', message: 'src/engine/ must not access browser storage.' },
  { name: 'indexedDB', message: 'src/engine/ must not access browser storage.' },
  { name: 'fetch', message: 'src/engine/ must not perform network I/O.' },
  { name: 'performance', message: 'src/engine/ must not reference wall-clock timers.' },
  { name: 'Date', message: 'src/engine/ must not reference wall-clock time.' },
  { name: 'crypto', message: 'src/engine/ must not reference non-deterministic crypto.' },
  { name: 'setTimeout', message: 'src/engine/ must not use timers.' },
  { name: 'setInterval', message: 'src/engine/ must not use timers.' },
  { name: 'requestAnimationFrame', message: 'src/engine/ must not use browser timers.' },
];

export default defineConfig([
  globalIgnores([
    'dist/**',
    'coverage/**',
    'node_modules/**',
    'playwright-report/**',
    'test-results/**',
    'blob-report/**',
  ]),
  {
    files: ALL_CODE_FILES,
    linterOptions: {
      noInlineConfig: true,
    },
    plugins: {
      local: noCommentsPlugin,
    },
    extends: [js.configs.recommended],
    rules: {
      'local/no-comments': 'error',
    },
  },
  {
    files: TS_FILES,
    extends: [...tseslint.configs.strict],
  },
  {
    files: TYPE_CHECKED_FILES,
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  },
  {
    files: [
      '*.{js,mjs,cjs,ts,mts,cts}',
      'scripts/**/*.{js,mjs,cjs,ts,mts,cts}',
      'e2e/**/*.{js,mjs,cjs,ts,mts,cts}',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: [
      'src/ui/**/*.{ts,tsx}',
      'src/persistence/**/*.{ts,tsx}',
      'src/renderer/**/*.{ts,tsx}',
      'src/main.tsx',
      'tests/**/*.{ts,tsx}',
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['**/*.tsx', 'src/ui/**/*.{ts,tsx}', 'tests/ui/**/*.{ts,tsx}'],
    ...solidTypescript,
  },
  {
    files: [
      'src/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
      'tests/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
      'e2e/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [RELATIVE_IMPORT_PATTERN],
        },
      ],
    },
  },
  {
    files: ['tests/**/*.{js,mjs,cjs,ts,tsx,mts,cts}', 'e2e/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-globals': ['error', ...TEST_RESTRICTED_GLOBALS],
      '@typescript-eslint/only-throw-error': 'off',
      'no-restricted-properties': [
        'error',
        {
          property: 'waitForTimeout',
          message: 'Do not use waitForTimeout sleeps in tests; assert behavior with timeouts.',
        },
        ...FOCUSED_OR_SKIPPED_TEST_PROPERTIES,
      ],
    },
  },
  {
    files: ['src/engine/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      globals: {},
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RELATIVE_IMPORT_PATTERN,
            createLayerImportPattern('ui', 'src/engine/ must not import from src/ui/.'),
            createLayerImportPattern(
              'persistence',
              'src/engine/ must not import from src/persistence/.',
            ),
            createLayerImportPattern('renderer', 'src/engine/ must not import from src/renderer/.'),
            {
              regex: '^node:',
              message: 'src/engine/ must not import Node.js built-in modules.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...ENGINE_RESTRICTED_GLOBALS,
        { name: 'Intl', message: 'src/engine/ must not use locale-dependent Intl APIs.' },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'src/engine/ must not use Math.random(); use the seeded PRNG.',
        },
        {
          property: 'localeCompare',
          message: 'src/engine/ must use UTF-16 code-point ordering, never localeCompare.',
        },
        {
          property: 'toLocaleString',
          message: 'src/engine/ must not format locale-dependent strings.',
        },
      ],
      'no-param-reassign': ['error', { props: true }],
      '@typescript-eslint/prefer-readonly-parameter-types': [
        'error',
        { ignoreInferredTypes: true, treatMethodsAsReadonly: true },
      ],
    },
  },
  {
    files: ['src/renderer/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RELATIVE_IMPORT_PATTERN,
            createLayerImportPattern('ui', 'src/renderer/ must not import from src/ui/.'),
            createLayerImportPattern(
              'persistence',
              'src/renderer/ must not import from src/persistence/.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['src/persistence/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RELATIVE_IMPORT_PATTERN,
            createLayerImportPattern('ui', 'src/persistence/ must not import from src/ui/.'),
            createLayerImportPattern(
              'renderer',
              'src/persistence/ must not import from src/renderer/.',
            ),
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
]);
