'use strict';

const fs = require('node:fs/promises');
const {createReadStream,readFileSync} = require('node:fs');
const {createHash,createPublicKey,verify} = require('node:crypto');
const path = require('node:path');
const {PLUGIN_NAMES} = require('./install-core.cjs');

const releasePublicKey = createPublicKey(readFileSync(path.join(__dirname,'release-public.pem')));

const APPS = new Map([['lyra','Lyra'], ['lyricx','Souz LyricX']]);

function validateRelease(release) {
  const {productId, version, kind, os, arch, schema, artifact} = release ?? {};
  const isApp = APPS.has(productId);
  const extension = isApp ? '.exe' : '.dll';
  if (schema !== 1 || (!isApp && !PLUGIN_NAMES.has(productId)) ||
      kind !== (isApp ? 'desktop-app' : 'ffgl-plugin') || os !== 'win32' || arch !== 'x64' ||
      typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
      typeof artifact?.file !== 'string' || !/^[a-z0-9][a-z0-9._ -]{0,119}$/i.test(artifact.file) ||
      !artifact.file.toLowerCase().endsWith(extension) || !Number.isSafeInteger(artifact.bytes) ||
      artifact.bytes < 64 || typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256)) {
    throw new Error('Manifesto de distribuição inválido.');
  }
  return release;
}

async function inspectArtifact(file, kind) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    const header = Buffer.alloc(64);
    if (!stat.isFile() || (await handle.read(header, 0, 64, 0)).bytesRead !== 64 ||
        header.toString('ascii', 0, 2) !== 'MZ') throw new Error('Arquivo Windows inválido.');
    // The NSIS bootstrapper can be x86 even when it installs an x64 app.
    const pe = Buffer.alloc(24);
    if ((await handle.read(pe, 0, pe.length, header.readUInt32LE(60))).bytesRead !== pe.length ||
        pe.readUInt32LE(0) !== 0x4550 ||
        !(kind === 'ffgl-plugin' ? [0x8664] : [0x014c, 0x8664]).includes(pe.readUInt16LE(4)) ||
        Boolean(pe.readUInt16LE(22) & 0x2000) !== (kind === 'ffgl-plugin')) {
      throw new Error('O arquivo precisa ser um binário Windows compatível com o tipo indicado.');
    }
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(file, {fd:handle.fd, autoClose:false, start:0})) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    return {bytes, sha256:hash.digest('hex')};
  } finally {
    await handle.close();
  }
}

function manifestInput(payload) {
  return Buffer.from('SOUZ-RELEASE-V1.' + payload, 'ascii');
}

function readSignedRelease(envelope) {
  const {payload, signature} = envelope ?? {};
  if (typeof payload !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(payload) ||
      typeof signature !== 'string' || !/^[A-Za-z0-9_-]{512}$/.test(signature) ||
      !verify('RSA-SHA256', manifestInput(payload), releasePublicKey, Buffer.from(signature, 'base64url'))) {
    throw new Error('O manifesto precisa de uma assinatura oficial vÃ¡lida.');
  }
  return validateRelease(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
}

async function stageInstaller(manifest, productId, stagingRoot) {
  const info = await fs.stat(manifest);
  if (!info.isFile() || info.size > 16384) throw new Error('Manifesto de distribuição inválido.');
  const release = readSignedRelease(JSON.parse(await fs.readFile(manifest,'utf8')));
  if (release.productId !== productId || release.kind !== 'desktop-app') {
    throw new Error('O manifesto pertence a outro produto.');
  }

  const folder = await fs.mkdtemp(path.join(stagingRoot,'souz-installer-'));
  const installer = path.join(folder, release.artifact.file);
  try {
    await fs.copyFile(path.join(path.dirname(manifest), release.artifact.file), installer);
    const actual = await inspectArtifact(installer, release.kind);
    if (actual.sha256 !== release.artifact.sha256 || actual.bytes !== release.artifact.bytes) {
      throw new Error('O instalador não corresponde ao manifesto.');
    }
    return {folder, installer, version:release.version};
  } catch (error) {
    await fs.rm(folder,{recursive:true,force:true});
    throw error;
  }
}

module.exports = {APPS, validateRelease, inspectArtifact, manifestInput, readSignedRelease, stageInstaller};
