'use strict';

const fs = require('node:fs');
const path = require('node:path');

function readAuthConfig(development) {
  const file = path.join(__dirname, 'souz-id-config.json');
  const embedded = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const urlValue = development ? process.env.SOUZ_ID_URL || embedded.url : embedded.url;
  const key = development ? process.env.SOUZ_ID_PUBLISHABLE_KEY || embedded.key : embedded.key;
  if (!urlValue || typeof key !== 'string') return null;

  const url = new URL(urlValue);
  const hosted = url.protocol === 'https:' && /^[a-z0-9]+\.supabase\.co$/.test(url.hostname) && !url.port;
  const local = development && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((!hosted && !local) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Endereço do Souz ID inválido.');
  }

  const anonKey = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key)
    && JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon';
  if (!/^sb_publishable_[\w-]+$/.test(key) && !anonKey) {
    throw new Error('O Souz ID exige uma chave publicável.');
  }
  return {url: url.origin, key, licensePublicKey: embedded.licensePublicKey};
}

module.exports = {readAuthConfig};
