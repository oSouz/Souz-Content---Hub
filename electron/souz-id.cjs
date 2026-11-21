'use strict';

const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {machineBinding, readReceipt, verifyReceipt, saveReceipt, removeReceipt, removeLocalReceipts} = require('./license-receipt.cjs');

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const PRODUCT_ID = /^[a-z][a-z0-9-]{0,39}$/;
const licenseErrors = {
  unavailable: 'Essa licença não está disponível para ativação.',
  unlinked: 'Vincule este computador à sua conta Souz ID primeiro.',
  limit: 'O limite de computadores desta licença foi atingido.'
};
const STORAGE_KEY = 'souz-id-session';

function readFile(file) {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function writeFile(file, contents) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(file), {recursive: true});
  try {
    fs.writeFileSync(temp, contents, {flag: 'wx', mode: 0o600});
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, {force: true});
  }
}

function identityStorage(root, safeStorage) {
  const sessionPath = path.join(root, 'session.bin');
  const devicePath = path.join(root, 'device-id');
  const persistedId = readFile(devicePath)?.toString();
  const id = persistedId && UUID.test(persistedId) ? persistedId : randomUUID();
  if (id !== persistedId) writeFile(devicePath, id);

  const canEncrypt = safeStorage.isEncryptionAvailable()
    && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  const memory = new Map();
  return {
    id,
    storage: {
      getItem(key) {
        if (!canEncrypt) return memory.get(key) ?? null;
        if (key !== STORAGE_KEY) return null;
        const encrypted = readFile(sessionPath);
        if (!encrypted) return null;
        try {
          return safeStorage.decryptString(encrypted);
        } catch {
          fs.rmSync(sessionPath, {force: true});
          return null;
        }
      },
      setItem(key, value) {
        if (!canEncrypt) return void memory.set(key, value);
        if (key === STORAGE_KEY) writeFile(sessionPath, safeStorage.encryptString(value));
      },
      removeItem(key) {
        if (!canEncrypt) return void memory.delete(key);
        if (key === STORAGE_KEY) fs.rmSync(sessionPath, {force: true});
      }
    }
  };
}

const errors = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_not_confirmed: 'Confirme seu e-mail antes de entrar.',
  user_already_exists: 'Já existe um Souz ID com este e-mail.',
  over_email_send_rate_limit: 'Aguarde um pouco antes de solicitar outro código.',
  over_request_rate_limit: 'Muitas tentativas. Aguarde um pouco e tente novamente.',
  otp_expired: 'Código inválido ou expirado. Solicite outro código.',
  same_password: 'Escolha uma senha diferente da anterior.',
  weak_password: 'Escolha uma senha mais forte.',
  session_not_found: 'A sessão expirou. Entre na sua conta novamente.'
};

function checked({data, error}) {
  if (error) throw new Error(errors[error.code] || 'Não foi possível concluir a operação. Tente novamente.');
  return data;
}

function emailAddress(input) {
  if (typeof input !== 'string') throw new Error('Informe um e-mail válido.');
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('Informe um e-mail válido.');
  return email;
}

function passwordValue(password, minimum = 1) {
  if (typeof password !== 'string' || password.length < minimum || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error(minimum > 1 ? 'Use pelo menos 8 caracteres e no máximo 72 bytes na senha.' : 'Informe uma senha válida.');
  }
  return password;
}

function verificationCode(input) {
  if (typeof input !== 'string' || !/^\d{6,10}$/.test(input.trim())) throw new Error('Informe o código numérico recebido no e-mail.');
  return input.trim();
}

function createSouzID({createClient, transport, config, root, safeStorage}) {
  if (!config) return {invoke: async () => ({status: 'unavailable'})};

  const {id, storage} = identityStorage(root, safeStorage);
  const label = os.hostname().trim().slice(0, 80) || 'Computador Windows';
  const clientOptions = {
    auth: {detectSessionInUrl: false, autoRefreshToken: false, flowType: 'implicit', storageKey: STORAGE_KEY},
    realtime: {transport},
    global: {
      fetch(input, options) {
        const timeout = AbortSignal.timeout(15000);
        const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
        return fetch(input, {...options, signal});
      }
    }
  };
  const client = createClient(config.url, config.key, {...clientOptions, auth: {...clientOptions.auth, storage}});
  function temporaryClient() {
    return createClient(config.url, config.key, {...clientOptions, auth: {...clientOptions.auth, persistSession: false}});
  }

  async function account() {
    const {session} = checked(await client.auth.getSession());
    if (!session) return {status: 'signedOut'};
    const rows = checked(await client.from('souz_devices')
      .select('device_id,label,linked_at')
      .order('linked_at', {ascending: true}));
    const devices = rows.map(row => ({
      id: row.device_id, label: row.label, linkedAt: row.linked_at, current: row.device_id === id
    }));
    return {
      status: devices.some(device => device.current) ? 'linked' : 'unlinked',
      email: session.user.email,
      devices
    };
  }

  async function linkDevice() {
    checked(await client.rpc('souz_link_device', {p_device_id: id, p_label: label}));
    return account();
  }

  const receiptsEnabled = process.platform === 'win32' && typeof config.licensePublicKey === 'string';

  function receiptExpiration(product) {
    if (!receiptsEnabled) return null;
    try {
      const binding = getMachine();
      const claims = verifyReceipt(readReceipt(product), {
        publicKey: config.licensePublicKey, product, machine: binding
      });
      return new Date(claims.exp * 1000).toISOString();
    } catch {
      return null;
    }
  }

  let binding;
  function getMachine() {
    binding ??= machineBinding();
    return binding;
  }

  async function licenses() {
    const state = await account();
    if (state.status === 'signedOut') return state;
    const rows = checked(await client.rpc('souz_list_licenses'));
    return {
      ...state,
      receiptsEnabled,
      licenses: rows.map(row => ({
        productId: row.product_id, maxDevices: row.max_devices, expiresAt: row.expires_at,
        status: row.status, deviceIds: row.device_ids,
        ...(receiptsEnabled && {receiptExpiresAt: receiptExpiration(row.product_id)})
      }))
    };
  }

  function productId(value) {
    if (typeof value !== 'string' || !PRODUCT_ID.test(value)) throw new Error('Produto inválido.');
    return value;
  }

  const commands = {
    licenses,
    async issueReceipt({productId: input}) {
      if (!receiptsEnabled) throw new Error('A emissão de licenças locais ainda não está configurada.');
      const product = productId(input);
      const {session} = checked(await client.auth.getSession());
      if (!session) throw new Error('Entre na sua conta Souz ID.');
      const machine = getMachine();
      const response = await fetch(config.url + '/functions/v1/souz-license-receipt', {
        method:'POST',
        headers:{apikey:config.key, authorization:'Bearer ' + session.access_token, 'content-type':'application/json'},
        signal:AbortSignal.timeout(15000),
        body:JSON.stringify({product, device:id, machine})
      });
      if (response.status === 403) {
        removeReceipt(product);
        throw new Error('Ative a licença neste computador antes de preparar o acesso offline.');
      }
      if (!response.ok) throw new Error('O emissor de licenças está indisponível.');
      const {receipt} = await response.json();
      const claims = verifyReceipt(receipt, {publicKey:config.licensePublicKey, product, machine});
      if (claims.device !== id || claims.account !== session.user.id) throw new Error('A licença foi emitida para outra ativação.');
      saveReceipt(product, receipt);
      return licenses();
    },
    async activateLicense({productId: product}) {
      const result = checked(await client.rpc('souz_activate_license', {
        p_product_id: productId(product), p_device_id: id
      }));
      if (result !== 'active') throw new Error(licenseErrors[result] || 'Não foi possível ativar a licença.');
      return licenses();
    },
    async deactivateLicense({productId: product, deviceId}) {
      if (typeof deviceId !== 'string' || !UUID.test(deviceId)) throw new Error('Computador inválido.');
      checked(await client.rpc('souz_deactivate_license', {
        p_product_id: productId(product), p_device_id: deviceId
      }));
      if (receiptsEnabled && deviceId === id) removeReceipt(product);
      return licenses();
    },
    status: account,
    async signUp({email, password}) {
      checked(await temporaryClient().auth.signUp({
        email: emailAddress(email), password: passwordValue(password, 8)
      }));
      return {status: 'signedOut'};
    },
    async resend({email}) {
      checked(await temporaryClient().auth.resend({email: emailAddress(email), type: 'signup'}));
      return {status: 'signedOut'};
    },
    async confirm({email, code}) {
      checked(await client.auth.verifyOtp({email: emailAddress(email), token: verificationCode(code), type: 'email'}));
      return linkDevice();
    },
    async signIn({email, password}) {
      checked(await client.auth.signInWithPassword({email: emailAddress(email), password: passwordValue(password)}));
      return linkDevice();
    },
    async requestRecovery({email}) {
      checked(await temporaryClient().auth.resetPasswordForEmail(emailAddress(email)));
      return {status: 'signedOut'};
    },
    async resetPassword({email, code, password}) {
      const address = emailAddress(email);
      const token = verificationCode(code);
      const newPassword = passwordValue(password, 8);
      const recovery = temporaryClient();
      checked(await recovery.auth.verifyOtp({email: address, token, type: 'recovery'}));
      checked(await recovery.auth.updateUser({password: newPassword}));
      await recovery.auth.signOut({scope: 'local'}).catch(() => {});
      return {status: 'signedOut'};
    },
    async signOut() {
      try {
        await client.auth.signOut({scope: 'local'});
      } finally {
        storage.removeItem(STORAGE_KEY);
        if (receiptsEnabled) removeLocalReceipts();
      }
      return {status: 'signedOut'};
    },
    linkDevice,
    async unlinkDevice({deviceId}) {
      if (typeof deviceId !== 'string' || !UUID.test(deviceId)) throw new Error('Computador inválido.');
      checked(await client.rpc('souz_unlink_device', {p_device_id: deviceId}));
      if (receiptsEnabled && deviceId === id) removeLocalReceipts();
      return account();
    }
  };

  let pending = Promise.resolve();
  return {
    invoke(name, payload) {
      if (typeof name !== 'string' || !Object.hasOwn(commands, name)) {
        return Promise.reject(new Error('Ação do Souz ID inválida.'));
      }
      const result = pending.then(() => commands[name](payload ?? {}));
      pending = result.catch(() => {});
      return result;
    }
  };
}

module.exports = {createSouzID};
