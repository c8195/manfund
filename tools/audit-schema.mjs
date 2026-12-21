import { writeFileSync } from 'node:fs';
import { localPostgres } from '../db/local-postgres.mjs';

// Derive the diagram exclusively from a new disposable synthetic cluster.
const cleanup = [];
try {
  const db = await localPostgres({ after(fn) { cleanup.push(fn); } }, { auth: true });
  cleanup.push(() => db.pool.end());
  const { rows } = await db.pool.query(`
    SELECT n.nspname||'_'||c.relname AS entity, a.attname AS col, t.typname AS typ, a.attnotnull AS required,
      EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p' AND a.attnum=ANY(k.conkey)) AS pk,
      EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype IN ('p','u') AND k.conkey=ARRAY[a.attnum]) AS uq,
      ARRAY(SELECT ns.nspname||'_'||r.relname FROM pg_constraint f
        JOIN pg_class r ON f.confrelid=r.oid JOIN pg_namespace ns ON ns.oid=r.relnamespace
        WHERE f.conrelid=c.oid AND f.contype='f' AND a.attnum=ANY(f.conkey) ORDER BY 1) AS refs
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid JOIN pg_type t ON t.oid=a.atttypid
    WHERE n.nspname LIKE 'mf_%' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
    ORDER BY entity,a.attnum`);
  const tables = Object.groupBy(rows, r => r.entity);
  const diagram = ['erDiagram','  %% FK edges by column. Check DDL for composite keys and partial indexes.'];
  for (const [name, cols] of Object.entries(tables)) {
    diagram.push('  '+name+' {');
    for (const r of cols) {
      const keys = [r.pk && 'PK', r.refs.length && 'FK', r.uq && !r.pk && 'UK'].filter(Boolean);
      diagram.push(('    '+(r.typ.startsWith('_') ? r.typ.slice(1)+'[]' : r.typ)+' '+r.col+' '+keys.join(', ')).trimEnd());
    }
    diagram.push('  }');
  }
  for (const r of rows) {
    for (const ref of r.refs) {
      diagram.push('  '+ref+' '+(r.required?'||':'|o')+'--'+(r.uq?'o|':'o{')+' '+r.entity+' : '+r.col);
    }
  }
  if (!tables.mf_hiring_application?.some(r=>r.col==='evidence_id')) throw Error('Incomplete migration set');
  writeFileSync(new URL('../docs/audit/B06_ER_DIAGRAM.mmd', import.meta.url), diagram.join('\n')+'\n');
  console.log(Object.keys(tables).length, 'tables,', rows.length, 'columns');
  const controls = await db.pool.query(`
    SELECT n.nspname, p.proname, p.proconfig,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname LIKE 'mf_%' AND p.prosecdef ORDER BY 1,2`);
  console.log(controls.rows.length, 'definers. Inspect exceptions:', controls.rows.filter(
    r => r.public_execute || !r.proconfig?.includes('search_path=pg_catalog')));
} finally {
  for (const close of cleanup.reverse()) await close();
}
