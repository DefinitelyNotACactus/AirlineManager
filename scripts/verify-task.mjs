import { spawnSync } from 'node:child_process';

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const [slug, taskId] = process.argv.slice(2);
if (slug === undefined || taskId === undefined) {
  console.error('Usage: pnpm run verify:task <feature-slug> <task-id>');
  process.exit(1);
}

run('node', ['scripts/check-scope.mjs', slug, taskId]);
run('pnpm', ['run', 'verify']);
