'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {APPS, validateRelease, inspectArtifact} = require('../electron/release-artifact.cjs');

async function main() {
  const [productId, version, source] = process.argv.slice(2);
  if (!source) throw new Error('Uso: npm run release:prepare -- <produto> <versão> <arquivo>');
  const kind = APPS.has(productId) ? 'desktop-app' : 'ffgl-plugin';
  const artifact = {file:path.basename(source), ...await inspectArtifact(source, kind)};
  const manifest = validateRelease({schema:1, productId, version, kind, os:'win32', arch:'x64', artifact});
  const output = path.join(path.dirname(source), productId + '-' + version + '.souz-release.json');
  await fs.writeFile(output, JSON.stringify(manifest,null,2) + '\n', {flag:'wx'});
  console.log(output);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
