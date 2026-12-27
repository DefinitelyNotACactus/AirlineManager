import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const MAX_GZIPPED_JS_CSS_BYTES = 153_600;
const MAX_TOTAL_DIST_BYTES = 512_000;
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

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    console.error(`Bundle budget check failed: dist directory not found at ${distDir}.`);
    process.exit(1);
  }

  const files = collectFiles(distDir);
  let jsAssetCount = 0;
  let cssAssetCount = 0;
  let gzippedJsCssBytes = 0;
  let totalUncompressedBytes = 0;

  for (const filePath of files) {
    const content = readFileSync(filePath);
    totalUncompressedBytes += content.byteLength;

    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.js') {
      jsAssetCount += 1;
      gzippedJsCssBytes += gzipSync(content).byteLength;
    } else if (extension === '.css') {
      cssAssetCount += 1;
      gzippedJsCssBytes += gzipSync(content).byteLength;
    }
  }

  console.log(
    `Bundle metrics: ${jsAssetCount} JS, ${cssAssetCount} CSS | ` +
      `gzipped JS+CSS: ${gzippedJsCssBytes} B (${formatKiB(gzippedJsCssBytes)} / ${formatKiB(MAX_GZIPPED_JS_CSS_BYTES)}) | ` +
      `uncompressed dist: ${totalUncompressedBytes} B (${formatKiB(totalUncompressedBytes)} / ${formatKiB(MAX_TOTAL_DIST_BYTES)})`,
  );

  const failures = [];

  if (jsAssetCount === 0) {
    failures.push('Expected at least one .js asset in dist/, found 0.');
  }
  if (cssAssetCount === 0) {
    failures.push('Expected at least one .css asset in dist/, found 0.');
  }
  if (gzippedJsCssBytes > MAX_GZIPPED_JS_CSS_BYTES) {
    failures.push(
      `Gzipped JS+CSS size ${gzippedJsCssBytes} B (${formatKiB(gzippedJsCssBytes)}) exceeds budget of ${MAX_GZIPPED_JS_CSS_BYTES} B (${formatKiB(MAX_GZIPPED_JS_CSS_BYTES)}).`,
    );
  }
  if (totalUncompressedBytes > MAX_TOTAL_DIST_BYTES) {
    failures.push(
      `Total uncompressed dist size ${totalUncompressedBytes} B (${formatKiB(totalUncompressedBytes)}) exceeds budget of ${MAX_TOTAL_DIST_BYTES} B (${formatKiB(MAX_TOTAL_DIST_BYTES)}).`,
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
