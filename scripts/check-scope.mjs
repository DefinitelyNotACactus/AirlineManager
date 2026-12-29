import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

function fail(message) {
  console.error(`Scope check failed: ${message}`);
  process.exit(1);
}

function readTaskScope(slug, taskId) {
  const tasksPath = path.join('specs', slug, 'tasks.md');
  if (!existsSync(tasksPath)) {
    fail(`${tasksPath} not found.`);
  }
  const lines = readFileSync(tasksPath, 'utf8').split('\n');
  const headingIndex = lines.findIndex((line) => line.startsWith(`## ${taskId}:`));
  if (headingIndex === -1) {
    fail(`task ${taskId} not found in ${tasksPath}.`);
  }
  const nextHeadingOffset = lines
    .slice(headingIndex + 1)
    .findIndex((line) => line.startsWith('## '));
  const sectionEnd = nextHeadingOffset === -1 ? lines.length : headingIndex + 1 + nextHeadingOffset;
  const scopeLine = lines
    .slice(headingIndex + 1, sectionEnd)
    .find((line) => line.trimStart().startsWith('- **Scope:**'));
  if (scopeLine === undefined) {
    fail(`task ${taskId} has no Scope line.`);
  }
  const entries = [...scopeLine.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  if (entries.length === 0) {
    fail(`task ${taskId} Scope lists no backticked paths.`);
  }
  return { tasksPath, entries };
}

function escapeRegex(text) {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function toMatcher(entry) {
  if (entry.endsWith('/')) {
    return (file) => file.startsWith(entry);
  }
  if (entry.includes('*')) {
    const pattern = entry
      .split('**')
      .map((segment) => segment.split('*').map(escapeRegex).join('[^/]*'))
      .join('.*');
    const regex = new RegExp(`^${pattern}$`);
    return (file) => regex.test(file);
  }
  return (file) => file === entry;
}

function listChangedFiles() {
  const output = execFileSync('git', ['status', '--porcelain=v1', '-uall', '-z'], {
    encoding: 'utf8',
  });
  const records = output.split('\0').filter((record) => record.length > 0);
  const files = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const status = record.slice(0, 2);
    files.push(record.slice(3));
    if (status.startsWith('R') || status.startsWith('C')) {
      index += 1;
    }
  }
  return files;
}

function main() {
  const [slug, taskId] = process.argv.slice(2);
  if (slug === undefined || taskId === undefined) {
    fail('usage: node scripts/check-scope.mjs <feature-slug> <task-id>');
  }
  const { tasksPath, entries } = readTaskScope(slug, taskId);
  const matchers = [...entries, tasksPath].map(toMatcher);
  const changed = listChangedFiles();
  const outOfScope = changed.filter((file) => !matchers.some((matches) => matches(file)));
  console.log(
    `Scope check for ${slug} ${taskId}: ${changed.length} changed file(s), ${outOfScope.length} out of scope.`,
  );
  if (outOfScope.length > 0) {
    for (const file of outOfScope) {
      console.error(`  out of scope: ${file}`);
    }
    fail(`allowed paths are ${entries.join(', ')}.`);
  }
}

main();
