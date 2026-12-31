import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const BASE_PREFIX = '/AirlineManager/';
const MAX_ENTRY_SHELL_GZIP_BYTES = 153_600;
const MAX_LAZY_CHUNKS_GZIP_BYTES = 266_240;
const MAX_DATA_ASSETS_GZIP_BYTES = 65_536;
const BYTES_PER_KIB = 1024;
const REQUIRED_WORLD_FILE_KEYS = [
  'regions',
  'airports',
  'bridges',
  'affinities',
  'timeline',
  'manufacturers',
  'aircraftModels',
];
const REQUIRED_SCENARIO_FILE_KEYS = [
  'scenario',
  'airlines',
  'flightEdges',
  'flightCabins',
  'brandMemories',
];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PERCENT_ENCODED_PATTERN = /%[0-9a-f]{2}/i;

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

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function readLstat(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return undefined;
  }
}

function readRealpath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return undefined;
  }
}

function isStrictlyInside(parentRealPath, targetRealPath) {
  const relativePath = path.relative(parentRealPath, targetRealPath);
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

function isJsonFile(filePath) {
  return path.extname(filePath).toLowerCase() === '.json';
}

function collectDataJsonFiles(directory, dataDir, failures) {
  const entries = readdirSync(directory, { withFileTypes: true });
  const jsonFiles = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    const stats = readLstat(fullPath);
    if (stats === undefined) {
      failures.push(`Unable to inspect static data entry: ${path.relative(dataDir, fullPath)}.`);
      continue;
    }
    if (stats.isSymbolicLink()) {
      failures.push(
        `Symbolic links are not allowed in dist/data/: ${path.relative(dataDir, fullPath)}.`,
      );
      continue;
    }
    if (stats.isDirectory()) {
      jsonFiles.push(...collectDataJsonFiles(fullPath, dataDir, failures));
    } else if (stats.isFile() && isJsonFile(fullPath)) {
      jsonFiles.push(fullPath);
    }
  }

  return jsonFiles;
}

function hasSymlinkSegment(dataDir, resolvedPath) {
  const relativePath = path.relative(dataDir, resolvedPath);
  const segments = relativePath.split(path.sep);
  let current = dataDir;
  for (const segment of segments) {
    current = path.join(current, segment);
    const stats = readLstat(current);
    if (stats === undefined) {
      return false;
    }
    if (stats.isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function resolveStrictDataAssetPath(dataDir, rawRef) {
  if (typeof rawRef !== 'string' || rawRef.length === 0 || rawRef.trim() !== rawRef) {
    return undefined;
  }
  if (
    rawRef.startsWith('/') ||
    rawRef.startsWith('./') ||
    rawRef.toLowerCase().startsWith('data/') ||
    rawRef.includes('\\') ||
    rawRef.includes('?') ||
    rawRef.includes('#') ||
    rawRef.includes('//') ||
    rawRef.includes('\0') ||
    rawRef.includes(':') ||
    PERCENT_ENCODED_PATTERN.test(rawRef) ||
    !isJsonFile(rawRef)
  ) {
    return undefined;
  }
  const segments = rawRef.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    return undefined;
  }
  const resolved = path.resolve(dataDir, rawRef);
  if (!isStrictlyInside(dataDir, resolved)) {
    return undefined;
  }
  return resolved;
}

function readAndParseJson(filePath) {
  try {
    const rawText = readFileSync(filePath, 'utf8');
    return { ok: true, value: JSON.parse(rawText) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: reason };
  }
}

function validateDataAssetRef(dataDir, dataRealPath, label, rawRef, checkedPaths, failures) {
  const resolved = resolveStrictDataAssetPath(dataDir, rawRef);
  if (resolved === undefined) {
    failures.push(`Invalid static data asset path for ${label}: ${String(rawRef)}`);
    return;
  }
  if (checkedPaths.has(resolved)) {
    return;
  }
  checkedPaths.add(resolved);
  if (hasSymlinkSegment(dataDir, resolved)) {
    failures.push(`Symbolic link referenced by static data asset ${label}: ${rawRef}`);
    return;
  }
  const stats = readLstat(resolved);
  if (stats === undefined || !stats.isFile()) {
    failures.push(`Referenced static data asset not found for ${label}: ${rawRef}`);
    return;
  }
  const resolvedRealPath = readRealpath(resolved);
  if (resolvedRealPath === undefined || !isStrictlyInside(dataRealPath, resolvedRealPath)) {
    failures.push(`Referenced static data asset escapes dist/data/ for ${label}: ${rawRef}`);
    return;
  }
  const parsed = readAndParseJson(resolvedRealPath);
  if (!parsed.ok) {
    failures.push(`Invalid JSON in static data asset ${rawRef} (${label}): ${parsed.error}`);
  }
}

function validateAssetMap(obj, requiredKeys, label, dataDir, dataRealPath, checkedPaths, failures) {
  const allowedKeys = new Set(requiredKeys);
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      failures.push(`Static data manifest ${label} contains forbidden key: ${key}.`);
    } else if (!allowedKeys.has(key)) {
      failures.push(`Static data manifest ${label} contains unexpected key: ${key}.`);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(obj, key)) {
      failures.push(`Static data manifest ${label} is missing required key: ${key}.`);
      continue;
    }
    validateDataAssetRef(
      dataDir,
      dataRealPath,
      `${label}.${key}`,
      obj[key],
      checkedPaths,
      failures,
    );
  }
}

function validateStaticDataAssets(distDir, failures) {
  const dataDir = path.join(distDir, 'data');
  const dataStats = readLstat(dataDir);
  if (dataStats === undefined) {
    failures.push(`Static data directory not found at ${dataDir}.`);
    return { dataJsonCount: 0, dataGzipBytes: 0 };
  }
  if (dataStats.isSymbolicLink()) {
    failures.push(`Static data directory must not be a symbolic link: ${dataDir}.`);
    return { dataJsonCount: 0, dataGzipBytes: 0 };
  }
  if (!dataStats.isDirectory()) {
    failures.push(`Static data directory path is not a directory: ${dataDir}.`);
    return { dataJsonCount: 0, dataGzipBytes: 0 };
  }

  const distRealPath = readRealpath(distDir);
  const dataRealPath = readRealpath(dataDir);
  if (
    distRealPath === undefined ||
    dataRealPath === undefined ||
    !isStrictlyInside(distRealPath, dataRealPath)
  ) {
    failures.push(`Static data directory escapes dist/: ${dataDir}.`);
    return { dataJsonCount: 0, dataGzipBytes: 0 };
  }

  const allJsonFiles = collectDataJsonFiles(dataDir, dataDir, failures);
  let dataGzipBytes = 0;
  for (const jsonPath of allJsonFiles) {
    dataGzipBytes += gzipSync(readFileSync(jsonPath)).byteLength;
  }

  const manifestPath = path.join(dataDir, 'manifest.json');
  const manifestStats = readLstat(manifestPath);
  if (manifestStats === undefined) {
    failures.push(`Static data manifest not found at ${manifestPath}.`);
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }
  if (manifestStats.isSymbolicLink()) {
    failures.push(`Static data manifest must not be a symbolic link: ${manifestPath}.`);
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }
  if (!manifestStats.isFile()) {
    failures.push(`Static data manifest is not a regular file: ${manifestPath}.`);
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }

  const manifestRealPath = readRealpath(manifestPath);
  if (manifestRealPath === undefined || !isStrictlyInside(dataRealPath, manifestRealPath)) {
    failures.push(`Static data manifest escapes dist/data/: ${manifestPath}.`);
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }

  const manifestResult = readAndParseJson(manifestRealPath);
  if (!manifestResult.ok) {
    failures.push(`Static data manifest is not valid JSON: ${manifestResult.error}`);
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }

  const manifest = manifestResult.value;
  if (!isPlainObject(manifest)) {
    failures.push('Static data manifest must be a plain JSON object.');
    return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
  }

  if (manifest.schemaVersion !== 1) {
    failures.push(
      `Static data manifest schemaVersion must be 1, received ${String(manifest.schemaVersion)}.`,
    );
  }

  const defaultScenarioId = manifest.defaultScenarioId;
  const hasValidDefaultScenarioId =
    typeof defaultScenarioId === 'string' &&
    defaultScenarioId.length > 0 &&
    defaultScenarioId.trim() === defaultScenarioId &&
    !FORBIDDEN_KEYS.has(defaultScenarioId);
  if (!hasValidDefaultScenarioId) {
    failures.push(
      `Static data manifest defaultScenarioId must be a valid non-empty string, received ${String(defaultScenarioId)}.`,
    );
  }

  const checkedPaths = new Set();

  if (!isPlainObject(manifest.worldFiles)) {
    failures.push('Static data manifest worldFiles must be a plain object.');
  } else {
    validateAssetMap(
      manifest.worldFiles,
      REQUIRED_WORLD_FILE_KEYS,
      'worldFiles',
      dataDir,
      dataRealPath,
      checkedPaths,
      failures,
    );
  }

  if (!isPlainObject(manifest.scenarios)) {
    failures.push('Static data manifest scenarios must be a plain object.');
  } else {
    const scenarioKeys = Object.keys(manifest.scenarios);
    if (scenarioKeys.length === 0) {
      failures.push('Static data manifest scenarios must contain at least one scenario.');
    }
    for (const scenarioId of scenarioKeys) {
      if (FORBIDDEN_KEYS.has(scenarioId)) {
        failures.push(`Static data manifest scenarios contains forbidden key: ${scenarioId}.`);
        continue;
      }
      const scenarioEntry = manifest.scenarios[scenarioId];
      if (!isPlainObject(scenarioEntry)) {
        failures.push(`Static data manifest scenarios.${scenarioId} must be a plain object.`);
        continue;
      }
      validateAssetMap(
        scenarioEntry,
        REQUIRED_SCENARIO_FILE_KEYS,
        `scenarios.${scenarioId}`,
        dataDir,
        dataRealPath,
        checkedPaths,
        failures,
      );
    }
    if (hasValidDefaultScenarioId && !Object.hasOwn(manifest.scenarios, defaultScenarioId)) {
      failures.push(
        `Static data manifest scenarios is missing defaultScenarioId: ${defaultScenarioId}.`,
      );
    }
  }

  return { dataJsonCount: allJsonFiles.length, dataGzipBytes };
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

  const { dataJsonCount, dataGzipBytes } = validateStaticDataAssets(distDir, failures);

  console.log(
    `Bundle metrics | Entry Shell: index.html + ${entryJsCount} JS + ${entryCssCount} CSS ` +
      `(${entryGzipBytes} B / ${formatKiB(entryGzipBytes)} of ${formatKiB(MAX_ENTRY_SHELL_GZIP_BYTES)} gzipped) | ` +
      `Lazy Renderer Chunks: ${lazyJsCount} JS + ${lazyCssCount} CSS ` +
      `(${lazyGzipBytes} B / ${formatKiB(lazyGzipBytes)} of ${formatKiB(MAX_LAZY_CHUNKS_GZIP_BYTES)} gzipped) | ` +
      `Static Data Assets: ${dataJsonCount} JSON ` +
      `(${dataGzipBytes} B / ${formatKiB(dataGzipBytes)} of ${formatKiB(MAX_DATA_ASSETS_GZIP_BYTES)} gzipped)`,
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
  if (dataGzipBytes > MAX_DATA_ASSETS_GZIP_BYTES) {
    failures.push(
      `Static Data Assets gzipped size ${dataGzipBytes} B (${formatKiB(dataGzipBytes)}) exceeds budget of ${MAX_DATA_ASSETS_GZIP_BYTES} B (${formatKiB(MAX_DATA_ASSETS_GZIP_BYTES)}).`,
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
