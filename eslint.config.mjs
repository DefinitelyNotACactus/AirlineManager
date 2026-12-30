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

function createPackageImportPattern(pkg, message) {
  return {
    regex: `^${pkg}(?:\\/|$)`,
    message,
  };
}

const RELATIVE_IMPORT_PATTERN = {
  regex: '^\\.\\.?\\/',
  message: 'Use @/ module path aliases instead of relative imports.',
};

const NODE_BUILTIN_PATTERN = {
  regex: '^node:',
  message: 'Pure modules must not import Node.js built-in modules.',
};

function createPureRestrictedGlobals(scope) {
  return [
    { name: 'window', message: `${scope} must not reference browser globals.` },
    { name: 'document', message: `${scope} must not reference browser globals.` },
    { name: 'navigator', message: `${scope} must not reference browser globals.` },
    { name: 'self', message: `${scope} must not reference global scope aliases.` },
    { name: 'process', message: `${scope} must not reference Node.js globals.` },
    { name: 'globalThis', message: `${scope} must not reference globalThis.` },
    { name: 'localStorage', message: `${scope} must not access browser storage.` },
    { name: 'sessionStorage', message: `${scope} must not access browser storage.` },
    { name: 'indexedDB', message: `${scope} must not access browser storage.` },
    { name: 'fetch', message: `${scope} must not perform network I/O.` },
    { name: 'performance', message: `${scope} must not reference wall-clock timers.` },
    { name: 'Date', message: `${scope} must not reference wall-clock time.` },
    { name: 'crypto', message: `${scope} must not reference non-deterministic crypto.` },
    { name: 'setTimeout', message: `${scope} must not use timers.` },
    { name: 'setInterval', message: `${scope} must not use timers.` },
    { name: 'requestAnimationFrame', message: `${scope} must not use browser timers.` },
  ];
}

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

const RENDERER_PARENT_RESTRICTED_IMPORTS = [
  RELATIVE_IMPORT_PATTERN,
  createLayerImportPattern('ui', 'src/renderer/ must not import from src/ui/.'),
  createLayerImportPattern('persistence', 'src/renderer/ must not import from src/persistence/.'),
  createLayerImportPattern('data', 'src/renderer/ must not import from src/data/.'),
];

const RENDERER_PURE_FILES = [
  'src/renderer/math/**/*.{js,mjs,cjs,ts,tsx,mts,cts}',
  'src/renderer/types.ts',
  'src/renderer/viewModel.ts',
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
    ignores: RENDERER_PURE_FILES,
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['tests/helpers/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.node,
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
            createLayerImportPattern('data', 'src/engine/ must not import from src/data/.'),
            {
              regex: '^node:',
              message: 'src/engine/ must not import Node.js built-in modules.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...createPureRestrictedGlobals('src/engine/'),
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
    files: ['src/data/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      globals: {},
    },
    rules: {
      'no-restricted-globals': ['error', ...createPureRestrictedGlobals('src/data/')],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RELATIVE_IMPORT_PATTERN,
            createLayerImportPattern('ui', 'src/data/ must not import from src/ui/.'),
            createLayerImportPattern(
              'persistence',
              'src/data/ must not import from src/persistence/.',
            ),
            createLayerImportPattern('renderer', 'src/data/ must not import from src/renderer/.'),
            createPackageImportPattern('three', 'src/data/ must not import from three.'),
            createPackageImportPattern('solid-js', 'src/data/ must not import from solid-js.'),
            createPackageImportPattern(
              'world-atlas',
              'src/data/ must not import from world-atlas.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'src/data/ must not import from topojson-client.',
            ),
            NODE_BUILTIN_PATTERN,
          ],
        },
      ],
    },
  },
  {
    files: ['src/data/fetchDataset.ts'],
    languageOptions: {
      globals: {
        fetch: 'readonly',
        Response: 'readonly',
        AbortSignal: 'readonly',
      },
    },
    rules: {
      'no-restricted-globals': [
        'error',
        ...createPureRestrictedGlobals('src/data/fetchDataset.ts').filter(
          (entry) => entry.name !== 'fetch',
        ),
      ],
    },
  },
  {
    files: ['src/renderer/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: RENDERER_PARENT_RESTRICTED_IMPORTS,
        },
      ],
    },
  },
  {
    files: RENDERER_PURE_FILES,
    languageOptions: {
      globals: {},
    },
    rules: {
      'no-restricted-globals': ['error', ...createPureRestrictedGlobals('Pure renderer modules')],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...RENDERER_PARENT_RESTRICTED_IMPORTS,
            createLayerImportPattern(
              'renderer/shared',
              'Pure renderer modules must not import from src/renderer/shared/.',
            ),
            createLayerImportPattern(
              'renderer/runtime',
              'Pure renderer modules must not import from src/renderer/runtime/.',
            ),
            createLayerImportPattern(
              'renderer/globe',
              'Pure renderer modules must not import from src/renderer/globe/.',
            ),
            createLayerImportPattern(
              'renderer/fallback',
              'Pure renderer modules must not import from src/renderer/fallback/.',
            ),
            createPackageImportPattern('three', 'Pure renderer modules must not import three.'),
            createPackageImportPattern(
              'solid-js',
              'Pure renderer modules must not import solid-js.',
            ),
            createPackageImportPattern(
              'world-atlas',
              'Pure renderer modules must not import world-atlas.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'Pure renderer modules must not import topojson-client.',
            ),
            NODE_BUILTIN_PATTERN,
          ],
        },
      ],
    },
  },
  {
    files: ['src/renderer/shared/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...RENDERER_PARENT_RESTRICTED_IMPORTS,
            createLayerImportPattern(
              'renderer/runtime',
              'src/renderer/shared/ must not import from src/renderer/runtime/.',
            ),
            createLayerImportPattern(
              'renderer/globe',
              'src/renderer/shared/ must not import from src/renderer/globe/.',
            ),
            createLayerImportPattern(
              'renderer/fallback',
              'src/renderer/shared/ must not import from src/renderer/fallback/.',
            ),
            createPackageImportPattern('three', 'src/renderer/shared/ must not import three.'),
            createPackageImportPattern(
              'solid-js',
              'src/renderer/shared/ must not import solid-js.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['src/renderer/runtime/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...RENDERER_PARENT_RESTRICTED_IMPORTS,
            createLayerImportPattern(
              'engine',
              'src/renderer/runtime/ must not import from src/engine/.',
            ),
            createLayerImportPattern(
              'data',
              'src/renderer/runtime/ must not import from src/data/.',
            ),
            createLayerImportPattern(
              'renderer/globe',
              'src/renderer/runtime/ must not import from src/renderer/globe/.',
            ),
            createLayerImportPattern(
              'renderer/fallback',
              'src/renderer/runtime/ must not import from src/renderer/fallback/.',
            ),
            createLayerImportPattern(
              'renderer/shared',
              'src/renderer/runtime/ must not import from src/renderer/shared/.',
            ),
            createPackageImportPattern(
              'solid-js',
              'src/renderer/runtime/ must not import solid-js.',
            ),
            createPackageImportPattern(
              'world-atlas',
              'src/renderer/runtime/ must not import world-atlas.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'src/renderer/runtime/ must not import topojson-client.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['src/renderer/globe/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...RENDERER_PARENT_RESTRICTED_IMPORTS,
            createLayerImportPattern(
              'renderer/fallback',
              'src/renderer/globe/ must not import from src/renderer/fallback/.',
            ),
            createPackageImportPattern('solid-js', 'src/renderer/globe/ must not import solid-js.'),
            createPackageImportPattern(
              'world-atlas',
              'src/renderer/globe/ must not import world-atlas.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'src/renderer/globe/ must not import topojson-client.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['src/renderer/fallback/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...RENDERER_PARENT_RESTRICTED_IMPORTS,
            createLayerImportPattern(
              'renderer/runtime',
              'src/renderer/fallback/ must not import from src/renderer/runtime/.',
            ),
            createLayerImportPattern(
              'renderer/globe',
              'src/renderer/fallback/ must not import from src/renderer/globe/.',
            ),
            createPackageImportPattern('three', 'src/renderer/fallback/ must not import three.'),
            createPackageImportPattern(
              'solid-js',
              'src/renderer/fallback/ must not import solid-js.',
            ),
            createPackageImportPattern(
              'world-atlas',
              'src/renderer/fallback/ must not import world-atlas.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'src/renderer/fallback/ must not import topojson-client.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['src/ui/**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RELATIVE_IMPORT_PATTERN,
            createPackageImportPattern('three', 'src/ui/ must not import three directly.'),
            createPackageImportPattern(
              'world-atlas',
              'src/ui/ must not import world-atlas directly.',
            ),
            createPackageImportPattern(
              'topojson-client',
              'src/ui/ must not import topojson-client directly.',
            ),
            createLayerImportPattern(
              'renderer/runtime',
              'src/ui/ must not import from src/renderer/runtime/ directly.',
            ),
            createLayerImportPattern(
              'renderer/shared',
              'src/ui/ must not import from src/renderer/shared/ directly.',
            ),
            {
              ...createLayerImportPattern(
                'renderer/globe',
                'src/ui/ must load src/renderer/globe/ via dynamic import().',
              ),
              allowTypeImports: true,
            },
            {
              ...createLayerImportPattern(
                'renderer/fallback',
                'src/ui/ must load src/renderer/fallback/ via dynamic import().',
              ),
              allowTypeImports: true,
            },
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
            createLayerImportPattern('data', 'src/persistence/ must not import from src/data/.'),
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
]);
