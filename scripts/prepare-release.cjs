'use strict';

const fs = require('node:fs/promises');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const {APPS, validateRelease, inspectArtifact, manifestInput, readSignedRelease} = require('../electron/release-artifact.cjs');

async function main() {
  const [productId, version, source] = process.argv.slice(2);
  if (!source) throw new Error('Uso: npm run release:prepare -- <produto> <versão> <arquivo>');
  const kind = APPS.has(productId) ? 'desktop-app' : 'ffgl-plugin';
  const artifact = {file:path.basename(source), ...await inspectArtifact(source, kind)};
  const manifest = validateRelease({schema:1, productId, version, kind, os:'win32', arch:'x64', artifact});
  const payload = Buffer.from(JSON.stringify(manifest)).toString('base64url');
  const signed = spawnSync('pwsh.exe', [
    '-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'sign-release.ps1')
  ], {input:manifestInput(payload), encoding:'utf8', windowsHide:true});
  if (signed.error || signed.status !== 0) {
    throw new Error('NÃ£o foi possÃ­vel assinar com a chave local de distribuiÃ§Ã£o.');
  }
  const envelope = {payload, signature:signed.stdout.trim()};
  readSignedRelease(envelope);

  const output = path.join(path.dirname(source), productId + '-' + version + '.souz-release.json');
  await fs.writeFile(output, JSON.stringify(envelope,null,2) + '\n', {flag:'wx'});
  console.log(output);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
