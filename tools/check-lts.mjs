import { readFileSync } from 'node:fs';

export function checkLts(pin, version, lts) {
  if (version !== pin) throw new Error('Node pin mismatch. Expected ' + pin + ', found ' + version);
  if (!lts) throw new Error('Node LTS required. No LTS label on ' + version);
}

if (import.meta.main) {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  try {
    checkLts(manifest.engines.node, process.versions.node, process.release.lts);
    console.log('PASS Node pin and LTS label', process.version, process.release.lts);
  } catch (error) {
    console.error('FAIL', error.message);
    process.exitCode = 1;
  }
}
