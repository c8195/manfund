import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Discover first-party unit suites explicitly. Downloaded research projects may
// carry their own test runners, dependencies and side effects.
function discover(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (['node_modules', '.next', 'dist', '.generated', '.git'].includes(entry.name)) return [];
    const path = join(directory, entry.name);
    return entry.isDirectory() ? discover(path) : /\.test\.(mjs|cjs|js|mts|ts)$/.test(entry.name) ? [path] : [];
  });
}
const suites = ['apps', 'packages', 'tools', 'db', 'infra'].flatMap(discover).sort();
if (!suites.length) throw new Error('No first-party unit tests found');
const result = spawnSync(process.execPath, ['--test', ...suites], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
