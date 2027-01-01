import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultMigrationsDir = join(root, 'db/migrations');

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips SQL line (`--`) and block C-style comments while preserving
 * single-quoted string literals and PostgreSQL dollar-quoted strings (`$tag$...$tag$`).
 */
export function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment
    if (ch === '-' && next === '-') {
      while (i < len && sql[i] !== '\n') i++;
      if (i < len) { out += '\n'; i++; }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') { depth++; i += 2; }
        else if (sql[i] === '*' && sql[i + 1] === '/') { depth--; i += 2; }
        else { if (sql[i] === '\n') out += '\n'; i++; }
      }
      out += ' ';
      continue;
    }

    // Single-quoted literal
    if (ch === '\'') {
      out += ch;
      i++;
      while (i < len) {
        out += sql[i];
        if (sql[i] === '\'' && sql[i + 1] === '\'') {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === '\'') { i++; break; }
        i++;
      }
      continue;
    }

    // Dollar-quoted literal ($tag$...$tag$)
    if (ch === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        out += tag;
        i += tag.length;
        const endIdx = sql.indexOf(tag, i);
        if (endIdx === -1) {
          out += sql.slice(i);
          break;
        }
        out += sql.slice(i, endIdx + tag.length);
        i = endIdx + tag.length;
        continue;
      }
    }

    out += ch;
    i++;
  }
  return out;
}

function findMatchingParen(sql, openIdx) {
  let depth = 0;
  let i = openIdx;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    if (ch === '\'') {
      i = skipBodyLiteral(sql, i);
      continue;
    }
    if (ch === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        i = skipBodyLiteral(sql, i);
        continue;
      }
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function skipBodyLiteral(sql, startIdx) {
  const ch = sql[startIdx];
  if (ch === '$') {
    const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(startIdx));
    if (m) {
      const tag = m[0];
      const endIdx = sql.indexOf(tag, startIdx + tag.length);
      return endIdx === -1 ? sql.length : endIdx + tag.length;
    }
  }
  if (ch === '\'') {
    let i = startIdx + 1;
    while (i < sql.length) {
      if (sql[i] === '\'' && sql[i + 1] === '\'') { i += 2; continue; }
      if (sql[i] === '\'') return i + 1;
      i++;
    }
    return sql.length;
  }
  return startIdx;
}

function findStatementEnd(sql, startIdx) {
  let i = startIdx;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    if (ch === '\'') {
      i = skipBodyLiteral(sql, i);
      continue;
    }
    if (ch === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        i = skipBodyLiteral(sql, i);
        continue;
      }
    }
    if (ch === ';') return i;
    i++;
  }
  return len;
}

function findAsBody(sql, startIdx, endIdx) {
  let i = startIdx;
  while (i < endIdx) {
    const ch = sql[i];
    if (ch === '\'') {
      i = skipBodyLiteral(sql, i);
      continue;
    }
    if (ch === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, endIdx));
      if (m) {
        i = skipBodyLiteral(sql, i);
        continue;
      }
    }
    if ((ch === 'A' || ch === 'a') && (i === 0 || !/[A-Za-z0-9_$]/.test(sql[i - 1]))) {
      const m = /^AS\s+(\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$|')/i.exec(sql.slice(i, endIdx));
      if (m) {
        return {
          asIdx: i,
          bodyStart: i + m[0].length - m[1].length,
        };
      }
    }
    i++;
  }
  return null;
}

/**
 * Lints a single migration SQL string for:
 * - `mf_meta.schema_version` insert (when version >= 2)
 * - `SECURITY DEFINER` functions defining `SET search_path = ...` (or `TO ...`)
 * - `>= 0059` `SECURITY DEFINER` functions having `REVOKE ALL ON FUNCTION ... FROM PUBLIC`
 */
export function lintMigrationSql(sql, { file = 'inline.sql', version = null } = {}) {
  const cleaned = stripSqlComments(sql);
  const errors = [];
  const functions = [];
  const secDefCountsByName = new Map();

  if (version !== null && version >= 2) {
    const verRe = new RegExp(
      `INSERT\\s+INTO\\s+mf_meta\\.schema_version\\s*(?:\\(\\s*version\\s*\\))?\\s*VALUES\\s*\\(\\s*${version}\\b`,
      'i',
    );
    if (!verRe.test(cleaned)) {
      errors.push(`${file}: missing mf_meta.schema_version insert for version ${version}`);
    }
  }

  const fnStartRe = /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*\(/gi;
  let match;
  while ((match = fnStartRe.exec(cleaned)) !== null) {
    const fnName = match[1];
    const openParenIdx = match.index + match[0].length - 1;
    const closeParenIdx = findMatchingParen(cleaned, openParenIdx);
    if (closeParenIdx === -1) {
      errors.push(`${file}: unterminated parameter list for function ${fnName}`);
      continue;
    }

    const afterParenIdx = closeParenIdx + 1;
    const stmtEnd = findStatementEnd(cleaned, afterParenIdx);
    const asMatch = findAsBody(cleaned, afterParenIdx, stmtEnd);
    const header = asMatch
      ? cleaned.slice(afterParenIdx, asMatch.asIdx)
      : cleaned.slice(afterParenIdx, stmtEnd);

    let postfixEnd = stmtEnd;
    let postfix = '';
    if (asMatch) {
      const bodyEnd = skipBodyLiteral(cleaned, asMatch.bodyStart);
      postfixEnd = findStatementEnd(cleaned, bodyEnd);
      postfix = cleaned.slice(bodyEnd, postfixEnd);
    }

    const attrs = asMatch ? `${header} ${postfix}` : header;
    const isSecurityDefiner = /\bSECURITY\s+DEFINER\b/i.test(attrs);
    const hasSearchPath = /\bSET\s+search_path\s*(?:=|TO)\s*\S+/i.test(attrs);

    let hasRevokePublic = true;
    if (isSecurityDefiner) {
      if (!hasSearchPath) {
        errors.push(`${file}: SECURITY DEFINER function ${fnName} missing SET search_path = ...`);
      }
      const key = fnName.toLowerCase();
      secDefCountsByName.set(key, (secDefCountsByName.get(key) ?? 0) + 1);
    }

    functions.push({
      name: fnName,
      securityDefiner: isSecurityDefiner,
      hasSearchPath,
      hasRevokePublic,
    });

    fnStartRe.lastIndex = asMatch ? postfixEnd : stmtEnd;
  }

  if (version !== null && version >= 59) {
    for (const [fnLower, neededCount] of secDefCountsByName.entries()) {
      const revokeRe = new RegExp(
        `\\bREVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${escapeRegex(fnLower)}\\s*\\([^)]*\\)\\s*FROM\\s+PUBLIC\\b`,
        'gi',
      );
      const revokes = cleaned.match(revokeRe) ?? [];
      const hasRevoke = revokes.length >= neededCount;
      for (const fn of functions) {
        if (fn.securityDefiner && fn.name.toLowerCase() === fnLower) {
          fn.hasRevokePublic = hasRevoke;
        }
      }
      if (!hasRevoke) {
        errors.push(`${file}: SECURITY DEFINER function ${fnLower} missing REVOKE ALL ON FUNCTION ... FROM PUBLIC`);
      }
    }
  }

  return {
    errors,
    securityDefinerCount: functions.filter(f => f.securityDefiner).length,
    functions,
  };
}

/**
 * Lints all `db/migrations/*.sql` files in sorted filename order.
 */
export function checkMigrations(migrationsDir = defaultMigrationsDir) {
  const files = readdirSync(migrationsDir)
    .filter(name => name.endsWith('.sql'))
    .sort();

  const errors = [];
  let securityDefinerCount = 0;

  if (files.length === 0) {
    errors.push(`No migration *.sql files found in ${migrationsDir}`);
    return { ok: false, fileCount: 0, securityDefinerCount: 0, errors };
  }

  let expectedVersion = 1;
  for (const file of files) {
    const m = /^(\d{4})_[a-z0-9_]+\.sql$/i.exec(file);
    if (!m) {
      errors.push(`${file}: invalid migration filename (expected NNNN_name.sql)`);
      continue;
    }
    const version = Number(m[1]);
    if (version !== expectedVersion) {
      errors.push(`${file}: expected sequential prefix ${String(expectedVersion).padStart(4, '0')}, got ${m[1]}`);
      expectedVersion = version + 1;
    } else {
      expectedVersion++;
    }

    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    const result = lintMigrationSql(sql, { file, version });
    securityDefinerCount += result.securityDefinerCount;
    errors.push(...result.errors);
  }

  return {
    ok: errors.length === 0,
    fileCount: files.length,
    securityDefinerCount,
    errors,
  };
}

export const lintMigrations = checkMigrations;

if (import.meta.main) {
  const dirArgIdx = process.argv.indexOf('--dir');
  const migrationsDir = dirArgIdx !== -1 && process.argv[dirArgIdx + 1]
    ? resolve(process.argv[dirArgIdx + 1])
    : defaultMigrationsDir;
  const result = checkMigrations(migrationsDir);
  if (!result.ok) {
    console.error(`FAIL migration lint (${result.errors.length} error(s))`);
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exitCode = 1;
  } else {
    console.log(`PASS migration lint (${result.fileCount} files, ${result.securityDefinerCount} SECURITY DEFINER functions checked)`);
  }
}
