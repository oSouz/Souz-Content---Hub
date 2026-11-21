'use strict';

const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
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

  const commands = {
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
      }
      return {status: 'signedOut'};
    },
    linkDevice,
    async unlinkDevice({deviceId}) {
      if (typeof deviceId !== 'string' || !UUID.test(deviceId)) throw new Error('Computador inválido.');
      checked(await client.rpc('souz_unlink_device', {p_device_id: deviceId}));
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
