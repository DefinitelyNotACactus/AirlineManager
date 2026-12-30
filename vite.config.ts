import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

const GIT_SHA_PATTERN = /^[0-9a-f]{7}$/;

function normalizeGitSha(raw: string | undefined): string {
  if (raw === undefined) {
    return 'dev';
  }
  const normalized = raw.trim().slice(0, 7).toLowerCase();
  return GIT_SHA_PATTERN.test(normalized) ? normalized : 'dev';
}

function readGitHeadSha(): string | undefined {
  try {
    const output = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return output.length > 0 ? output : undefined;
  } catch {
    return undefined;
  }
}

function resolveGitSha(): string {
  const buildGitSha = process.env['BUILD_GIT_SHA']?.trim();
  if (buildGitSha !== undefined && buildGitSha.length > 0) {
    return normalizeGitSha(buildGitSha);
  }

  const headSha = readGitHeadSha();
  if (headSha !== undefined) {
    return normalizeGitSha(headSha);
  }

  const githubSha = process.env['GITHUB_SHA']?.trim();
  if (githubSha !== undefined && githubSha.length > 0) {
    return normalizeGitSha(githubSha);
  }

  return 'dev';
}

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

export default defineConfig({
  base: '/AirlineManager/',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [solid(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(readAppVersion()),
    __GIT_SHA__: JSON.stringify(resolveGitSha()),
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three-core',
              test: /node_modules[\\/].*three[\\/]build[\\/]three\.core/,
              priority: 20,
            },
            {
              name: 'three',
              test: /node_modules[\\/]three[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
