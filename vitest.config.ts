import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import solid from 'vite-plugin-solid';
import { defineConfig } from 'vitest/config';

function readAppVersion(): string {
  const packageJsonUrl = new URL('./package.json', import.meta.url);
  const parsed: unknown = JSON.parse(readFileSync(packageJsonUrl, 'utf8'));
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string' &&
    parsed.version.trim().length > 0
  ) {
    return parsed.version.trim();
  }
  return '0.0.0';
}

const RENDERER_DOM_TEST_GLOBS = [
  'tests/renderer/runtime/**/*.test.ts',
  'tests/renderer/globe/**/*.test.ts',
  'tests/renderer/shared/**/*.test.ts',
  'tests/renderer/fallback/**/*.test.ts',
];

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@tests': fileURLToPath(new URL('./tests', import.meta.url)),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(readAppVersion()),
    __GIT_SHA__: JSON.stringify('dev'),
  },
  test: {
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    coverage: {
      provider: 'v8',
      include: [
        'src/engine/**/*.ts',
        'src/renderer/math/**/*.ts',
        'src/renderer/viewModel.ts',
        'src/data/tabular.ts',
        'src/data/codecs.ts',
        'src/data/parseDataset.ts',
        'src/data/fetchDataset.ts',
      ],
      exclude: ['src/engine/index.ts'],
      thresholds: {
        'src/engine/**': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/renderer/math/**': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/renderer/viewModel.ts': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/data/tabular.ts': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/data/codecs.ts': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/data/parseDataset.ts': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
        'src/data/fetchDataset.ts': {
          lines: 90,
          branches: 90,
          perFile: true,
        },
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: [
            'tests/ui/**',
            ...RENDERER_DOM_TEST_GLOBS,
            'e2e/**',
            'node_modules/**',
            'dist/**',
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'renderer-dom',
          environment: 'jsdom',
          include: RENDERER_DOM_TEST_GLOBS,
        },
      },
      {
        extends: true,
        plugins: [solid()],
        resolve: {
          conditions: ['development', 'browser'],
        },
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['tests/ui/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
});
