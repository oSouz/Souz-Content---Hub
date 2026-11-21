'use strict';

const {createHash, createPublicKey, verify, randomUUID} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const PRODUCT = /^[a-z][a-z0-9-]{0,39}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_SIZE = 4096;
const DAY = 86400;

function machineBinding() {
  if (process.platform !== 'win32') throw new Error('Licenças locais requerem Windows.');
  const registry = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  const entry = execFileSync(registry, [
    'query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'
  ], {encoding: 'utf8', windowsHide: true, timeout: 4000});
  const id = /MachineGuid\s+REG_SZ\s+([a-f0-9-]+)\s*$/im.exec(entry)?.[1];
  if (!id || !UUID.test(id)) throw new Error('Não foi possível identificar esta instalação do Windows.');
  return createHash('sha256').update('souz-machine-v1:' + id.toLowerCase()).digest('hex');
}

function receiptDirectory() {
  const root = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(root, 'Souz Content', 'Licenses');
}

function receiptPath(product) {
  if (!PRODUCT.test(product)) throw new Error('Produto inválido.');
  return path.join(receiptDirectory(), product + '.souz-license');
}

function verifyReceipt(receipt, {publicKey, product, machine, now = Date.now()}) {
  if (typeof receipt !== 'string' || receipt.length > MAX_SIZE) throw new Error('Licença local inválida.');
  const parts = /^SOUZ1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(receipt);
  if (!parts) throw new Error('Formato de licença inválido.');
  const [, payload, signature] = parts;
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048
    || !verify('RSA-SHA256', Buffer.from('SOUZ1.' + payload), key, Buffer.from(signature, 'base64url'))) {
    throw new Error('Assinatura da licença inválida.');
  }
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const time = Math.floor(now / 1000);
  if (!claims || claims.product !== product || claims.machine !== machine || !DIGEST.test(machine)
    || !UUID.test(claims.account) || !UUID.test(claims.device)
    || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
    || claims.iat > time + 60 || claims.exp <= time
    || claims.exp <= claims.iat || claims.exp - claims.iat > DAY) {
    throw new Error('Licença vencida ou incompatível com este produto e computador.');
  }
  return claims;
}

function readReceipt(product) {
  const fd = fs.openSync(receiptPath(product), 'r');
  try {
    const bytes = Buffer.alloc(MAX_SIZE + 1);
    const length = fs.readSync(fd, bytes, 0, bytes.length, 0);
    return bytes.toString('utf8', 0, length);
  } finally {
    fs.closeSync(fd);
  }
}

function saveReceipt(product, value) {
  const file = receiptPath(product);
  const temporary = file + '.' + randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(file), {recursive:true});
  try {
    fs.writeFileSync(temporary, value, {flag:'wx', mode:0o600});
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, {force:true});
  }
}

function removeReceipt(product) {
  fs.rmSync(receiptPath(product), {force:true});
}

function removeLocalReceipts() {
  let files;
  try {
    files = fs.readdirSync(receiptDirectory(), {withFileTypes:true});
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of files) {
    const match = /^([a-z][a-z0-9-]{0,39})\.souz-license$/.exec(entry.name);
    if (match && (entry.isFile() || entry.isSymbolicLink())) removeReceipt(match[1]);
  }
}

module.exports = {machineBinding, readReceipt, verifyReceipt, saveReceipt, removeReceipt, removeLocalReceipts};
