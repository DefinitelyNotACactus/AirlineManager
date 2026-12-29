import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const BASE_PREFIX = '/AirlineManager/';
const MAX_ENTRY_SHELL_GZIP_BYTES = 153_600;
const MAX_LAZY_CHUNKS_GZIP_BYTES = 266_240;
const BYTES_PER_KIB = 1024;

function formatKiB(bytes) {
  return `${(bytes / BYTES_PER_KIB).toFixed(2)} KiB`;
}

function collectFiles(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

function extractAttribute(tag, attributeName) {
  const pattern = new RegExp(
    `(?:^|\\s)${attributeName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const match = pattern.exec(tag);
  if (match === null) {
    return undefined;
  }
  return match[1] ?? match[2] ?? match[3];
}

function extractEntryAssetRefs(indexHtml) {
  const refs = [];

  const scriptTags = indexHtml.matchAll(/<script\b[^>]*>/gi);
  for (const match of scriptTags) {
    const src = extractAttribute(match[0], 'src');
    if (src !== undefined && src.length > 0) {
      refs.push(src);
    }
  }

  const linkTags = indexHtml.matchAll(/<link\b[^>]*>/gi);
  for (const match of linkTags) {
    const relValue = extractAttribute(match[0], 'rel');
    if (relValue === undefined) {
      continue;
    }
    const relTokens = relValue.toLowerCase().split(/\s+/);
    if (!relTokens.includes('stylesheet') && !relTokens.includes('modulepreload')) {
      continue;
    }
    const href = extractAttribute(match[0], 'href');
    if (href !== undefined && href.length > 0) {
      refs.push(href);
    }
  }

  return refs;
}

function resolveDistAssetPath(distDir, rawRef) {
  const stripped = rawRef.split(/[?#]/, 1)[0] ?? '';
  let relativePath = stripped;

  if (relativePath.startsWith(BASE_PREFIX)) {
    relativePath = relativePath.slice(BASE_PREFIX.length);
  } else if (relativePath.startsWith('/')) {
    relativePath = relativePath.slice(1);
  } else if (relativePath.startsWith('./')) {
    relativePath = relativePath.slice(2);
  }

  const normalized = path.posix.normalize(relativePath);
  const resolved = path.resolve(distDir, normalized);
  const relativeToDist = path.relative(distDir, resolved);

  if (
    relativeToDist === '..' ||
    relativeToDist.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToDist)
  ) {
    return undefined;
  }

  return resolved;
}

function isJsOrCss(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return extension === '.js' || extension === '.css';
}

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    console.error(`Bundle budget check failed: dist directory not found at ${distDir}.`);
    process.exit(1);
  }

  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!existsSync(indexHtmlPath) || !statSync(indexHtmlPath).isFile()) {
    console.error(`Bundle budget check failed: index.html not found at ${indexHtmlPath}.`);
    process.exit(1);
  }

  const indexHtmlBuffer = readFileSync(indexHtmlPath);
  const indexHtmlText = indexHtmlBuffer.toString('utf8');
  const entryRefs = extractEntryAssetRefs(indexHtmlText);

  const failures = [];
  const entryAssetPaths = new Set();

  for (const ref of entryRefs) {
    const resolved = resolveDistAssetPath(distDir, ref);
    if (resolved === undefined) {
      failures.push(`Entry asset reference escapes dist/: ${ref}`);
      continue;
    }
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      failures.push(`Referenced entry asset not found in dist/: ${ref}`);
      continue;
    }
    entryAssetPaths.add(resolved);
  }

  let entryJsCount = 0;
  let entryCssCount = 0;
  let entryGzipBytes = gzipSync(indexHtmlBuffer).byteLength;

  for (const filePath of entryAssetPaths) {
    const content = readFileSync(filePath);
    entryGzipBytes += gzipSync(content).byteLength;
    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.js') {
      entryJsCount += 1;
    } else if (extension === '.css') {
      entryCssCount += 1;
    }
  }

  const allFiles = collectFiles(distDir);
  let lazyJsCount = 0;
  let lazyCssCount = 0;
  let lazyGzipBytes = 0;

  for (const filePath of allFiles) {
    if (filePath === indexHtmlPath || entryAssetPaths.has(filePath) || !isJsOrCss(filePath)) {
      continue;
    }
    const content = readFileSync(filePath);
    lazyGzipBytes += gzipSync(content).byteLength;
    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.js') {
      lazyJsCount += 1;
    } else if (extension === '.css') {
      lazyCssCount += 1;
    }
  }

  console.log(
    `Bundle metrics | Entry Shell: index.html + ${entryJsCount} JS + ${entryCssCount} CSS ` +
      `(${entryGzipBytes} B / ${formatKiB(entryGzipBytes)} of ${formatKiB(MAX_ENTRY_SHELL_GZIP_BYTES)} gzipped) | ` +
      `Lazy Renderer Chunks: ${lazyJsCount} JS + ${lazyCssCount} CSS ` +
      `(${lazyGzipBytes} B / ${formatKiB(lazyGzipBytes)} of ${formatKiB(MAX_LAZY_CHUNKS_GZIP_BYTES)} gzipped)`,
  );

  if (entryJsCount === 0) {
    failures.push('Expected at least one entry .js asset referenced in dist/index.html, found 0.');
  }
  if (entryCssCount === 0) {
    failures.push('Expected at least one entry .css asset referenced in dist/index.html, found 0.');
  }
  if (entryGzipBytes > MAX_ENTRY_SHELL_GZIP_BYTES) {
    failures.push(
      `Entry Shell gzipped size ${entryGzipBytes} B (${formatKiB(entryGzipBytes)}) exceeds budget of ${MAX_ENTRY_SHELL_GZIP_BYTES} B (${formatKiB(MAX_ENTRY_SHELL_GZIP_BYTES)}).`,
    );
  }
  if (lazyGzipBytes > MAX_LAZY_CHUNKS_GZIP_BYTES) {
    failures.push(
      `Lazy Renderer Chunks gzipped size ${lazyGzipBytes} B (${formatKiB(lazyGzipBytes)}) exceeds budget of ${MAX_LAZY_CHUNKS_GZIP_BYTES} B (${formatKiB(MAX_LAZY_CHUNKS_GZIP_BYTES)}).`,
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`Bundle budget check failed: ${failure}`);
    }
    process.exit(1);
  }
}

main();
