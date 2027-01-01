import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSebConfig } from '../packages/engagements/seb-lockdown.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv) {
  const args = { projectId: '', origin: '', outPath: '', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--origin' && argv[i + 1]) { args.origin = argv[++i]; }
    else if (a === '--out' && argv[i + 1]) { args.outPath = argv[++i]; }
    else if (!a.startsWith('-') && !args.projectId) { args.projectId = a; }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const projectId = String(args.projectId || '').trim();
if (!UUID_RE.test(projectId)) {
  console.error('Usage: node --env-file-if-exists=.env.local tools/seb-config.mjs <project-uuid> [--origin http://127.0.0.1:3000] [--out path.seb] [--json]');
  process.exit(1);
}

const origin = String(
  args.origin || process.env.MANFUND_PUBLIC_ORIGIN || 'http://127.0.0.1:3000',
).trim().replace(/\/+$/, '');
const allowedOrigins = [origin];
const oidcIssuer = String(process.env.OIDC_ISSUER || '').trim();
if (oidcIssuer) {
  try {
    const parsed = new URL(oidcIssuer);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !allowedOrigins.includes(parsed.origin)) {
      allowedOrigins.push(parsed.origin);
    }
  } catch {
    // Ignore malformed optional OIDC_ISSUER
  }
}

const startUrl = `${origin}/vault?project=${projectId}&seb=1`;
const seb = buildSebConfig({
  startUrl,
  allowedOrigins,
  browserExamKeySeed: process.env.MANFUND_LOCKDOWN_BROWSER_EXAM_KEY || '',
});

const defaultDir = join(process.env.USERPROFILE || homedir(), 'Downloads');
mkdirSync(defaultDir, { recursive: true });
const outFile = args.outPath
  ? resolve(args.outPath)
  : join(defaultDir, `manfund-vault-${projectId.slice(0, 8)}.seb`);
writeFileSync(outFile, seb.xml, 'utf8');

if (args.json) {
  console.log(JSON.stringify({ projectId, origin, allowedOrigins, startUrl, configKey: seb.configKey, outFile }));
} else {
  console.log(`SEB file written : ${outFile}`);
  console.log(`Start URL        : ${startUrl}`);
  console.log(`Allowed origins  : ${allowedOrigins.join(', ')}`);
  console.log(`ConfigKey        : ${seb.configKey}`);
  console.log('');
  console.log('To start MAN-FUND with SEB_LOCKDOWN verification enabled:');
  console.log(`  $env:MANFUND_LOCKDOWN_CONFIG_KEY = '${seb.configKey}'; .\\tools\\studio.ps1`);
  console.log('Or simply run:');
  console.log(`  .\\tools\\start-seb-studio.ps1 -ProjectId '${projectId}'`);
}
