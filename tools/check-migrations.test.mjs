import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkMigrations, lintMigrationSql } from './check-migrations.mjs';

test('checkMigrations passes on all 0001..0059 repository migrations', () => {
  const result = checkMigrations();
  assert.equal(result.ok, true, `Expected zero migration lint errors, got: ${result.errors.join('; ')}`);
  assert.ok(result.fileCount >= 59, `Expected >= 59 migrations, got ${result.fileCount}`);
  assert.ok(result.securityDefinerCount > 0, 'Expected SECURITY DEFINER functions to be checked');
});

test('checkMigrations fails closed on synthetic SECURITY DEFINER missing SET search_path or REVOKE ALL', () => {
  const missingSearchPath = lintMigrationSql(
    `
    INSERT INTO mf_meta.schema_version (version) VALUES (59);
    CREATE OR REPLACE FUNCTION mf_prodops.unsafe_fn()
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    AS $$
    BEGIN
      PERFORM 1;
    END;
    $$;
    REVOKE ALL ON FUNCTION mf_prodops.unsafe_fn() FROM PUBLIC;
    `,
    { file: '0059_bad_search_path.sql', version: 59 },
  );
  assert.ok(missingSearchPath.errors.some(e => e.includes('missing SET search_path')));

  const missingRevoke = lintMigrationSql(
    `
    INSERT INTO mf_meta.schema_version (version) VALUES (59);
    CREATE OR REPLACE FUNCTION mf_prodops.unrevoked_fn()
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog
    AS $$
    BEGIN
      PERFORM 1;
    END;
    $$;
    `,
    { file: '0059_bad_revoke.sql', version: 59 },
  );
  assert.ok(missingRevoke.errors.some(e => e.includes('REVOKE ALL ON FUNCTION')));

  const tmpDir = mkdtempSync(join(tmpdir(), 'mf-mig-lint-'));
  try {
    writeFileSync(
      join(tmpDir, '0001_bad.sql'),
      `CREATE FUNCTION mf_prodops.bad_fn() RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1; $$;`,
      'utf8',
    );
    const dirRes = checkMigrations(tmpDir);
    assert.equal(dirRes.ok, false);
    assert.ok(dirRes.errors.some(e => e.includes('bad_fn') && e.includes('SET search_path')));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('checkMigrations catches postfix SECURITY DEFINER after AS $fn$ body and passes when SET search_path is present', () => {
  const postfixMissingSearchPath = lintMigrationSql(
    `
    INSERT INTO mf_meta.schema_version (version) VALUES (59);
    CREATE FUNCTION mf_prodops.postfix_unsafe_fn()
    RETURNS void
    AS $fn$
    BEGIN
      PERFORM 1;
    END;
    $fn$ LANGUAGE plpgsql SECURITY DEFINER;
    REVOKE ALL ON FUNCTION mf_prodops.postfix_unsafe_fn() FROM PUBLIC;
    `,
    { file: '0059_postfix_bad.sql', version: 59 },
  );
  assert.ok(
    postfixMissingSearchPath.errors.some(e => e.includes('missing SET search_path')),
    `Expected missing SET search_path error, got: ${postfixMissingSearchPath.errors.join('; ')}`,
  );

  const postfixSafe = lintMigrationSql(
    `
    INSERT INTO mf_meta.schema_version (version) VALUES (59);
    CREATE FUNCTION mf_prodops.postfix_safe_fn()
    RETURNS void
    AS $fn$
    BEGIN
      PERFORM 1;
    END;
    $fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog;
    REVOKE ALL ON FUNCTION mf_prodops.postfix_safe_fn() FROM PUBLIC;
    `,
    { file: '0059_postfix_ok.sql', version: 59 },
  );
  assert.deepEqual(postfixSafe.errors, []);
  assert.equal(postfixSafe.securityDefinerCount, 1);
});
