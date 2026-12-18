import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bin = process.env.PG_BIN || '';
export const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const fixtureDb = 'manfund_synthetic';

export function createCluster(t) {
  const root = mkdtempSync(join(tmpdir(), 'manfund-pg-'));
  const data = join(root, 'data');
  t.after(() => {
    if (existsSync(join(data, 'postmaster.pid'))) {
      run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  function run(program, args, input = '') {
    const options = {
      cwd: root, encoding: 'utf8', timeout: 30000,
      // Do not leave inherited pipes open in the temporary postmaster.
      ...(program === 'pg_ctl' ? { stdio: 'ignore' } : { input }),
      env: { ...process.env, LC_ALL: 'C', PGDATA: data },
    };
    let result = spawnSync(join(bin, program), args, options);
    if (process.platform === 'win32' && program === 'postgres' &&
        result.stderr?.includes('administrative permissions')) {
      const helper = fileURLToPath(new URL('standalone-windows.py', import.meta.url));
      result = spawnSync('python', ['-B', helper, join(bin, 'postgres.exe'), ...args], options);
    }
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    return result;
  }

  run('initdb', ['-D', data, '-U', 'mf_bootstrap', '--no-locale', '-E', 'UTF8',
    '--auth=reject', '--no-sync', '-c', 'listen_addresses=']);
  function sql(command, { db = fixtureDb, error } = {}) {
    // Single-user mode can exit zero after a SQL error. Check diagnostics too.
    const { stdout, stderr } = run('postgres',
      ['--single', '-j', '-D', data, '-c', 'log_error_verbosity=verbose', db],
      command.trim().replace(/\r?\n\s*\r?\n/g, '\n') + '\n\n');
    const errors = Array.from(stderr.matchAll(/(?:ERROR|FATAL|PANIC):\s+(\w+)/g), m => m[1]);
    assert.deepEqual(errors, error ? [error] : [], stderr);
    return stdout;
  }
  return { data, run, sql };
}
