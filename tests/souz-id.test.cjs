'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createClient} = require('@supabase/supabase-js');
const {createSouzID} = require('../electron/souz-id.cjs');

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01'}});
}

test('uses verified accounts, keeps recovery separate and restores a protected device session', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'souz-id-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const email = 'artista@example.test';
  const user = {id: '00000000-0000-4000-8000-000000000001', email, aud: 'authenticated'};
  const fixtureSession = {
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    user
  };
  const devices = new Map();
  const activations = new Set();
  const seen = [];
  let password = 'primeira senha';
  let confirmed = false;
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(Buffer.from(value).toString('base64')),
    decryptString: value => Buffer.from(value.toString(), 'base64').toString()
  };
  function createFixture() {
    return createSouzID({
      root, safeStorage, transport: require('ws'), config: {url: 'https://test.supabase.co', key: 'test'},
      createClient(url, key, options) {
        return createClient(url, key, {
          ...options,
          global: {
            async fetch(input, init) {
              const request = new Request(input, init);
              const {pathname} = new URL(request.url);
              const body = request.body ? await request.json() : {};
              seen.push(pathname);
              switch (pathname) {
                case '/auth/v1/signup': return json(user);
                case '/auth/v1/recover': return json({});
                case '/auth/v1/verify':
                  assert.match(body.token, /^(012345|01234567)$/);
                  if (body.type === 'email') confirmed = true;
                  return json(fixtureSession);
                case '/auth/v1/token':
                  return confirmed && body.password === password
                    ? json(fixtureSession)
                    : json({code: 'invalid_credentials', msg: 'Invalid login'}, 400);
                case '/auth/v1/user':
                  assert.equal(request.headers.get('authorization'), 'Bearer test-access-token');
                  password = body.password;
                  return json(user);
                case '/auth/v1/logout': return new Response(null, {status: 204});
                case '/rest/v1/souz_devices':
                  assert.equal(request.headers.get('authorization'), 'Bearer test-access-token');
                  return json([...devices.values()]);
                case '/rest/v1/rpc/souz_link_device':
                  devices.set(body.p_device_id, {
                    device_id: body.p_device_id, label: body.p_label, linked_at: '2026-01-10T12:00:00Z'
                  });
                  return json(true);
                case '/rest/v1/rpc/souz_list_licenses':
                  return json([{product_id: 'lyra', max_devices: 1, expires_at: null,
                    status: 'valid', device_ids: [...activations]}]);
                case '/rest/v1/rpc/souz_activate_license':
                  assert.equal(body.p_product_id, 'lyra');
                  if (!devices.has(body.p_device_id)) return json('unlinked');
                  activations.add(body.p_device_id);
                  return json('active');
                case '/rest/v1/rpc/souz_deactivate_license':
                  assert.equal(body.p_product_id, 'lyra');
                  activations.delete(body.p_device_id);
                  return new Response(null, {status: 204});
                case '/rest/v1/rpc/souz_unlink_device':
                  devices.delete(body.p_device_id);
                  return new Response(null, {status: 204});
                default: throw new Error('Unexpected fixture request ' + pathname);
              }
            }
          }
        });
      }
    });
  }

  let service = createFixture();
  assert.deepEqual(await service.invoke('status'), {status: 'signedOut'});
  assert.deepEqual(await service.invoke('signUp', {email, password}), {status: 'signedOut'});
  assert.equal(devices.size, 0);
  await assert.rejects(service.invoke('signIn', {email, password}), /incorretos/);
  const connected = await service.invoke('confirm', {email, code: '01234567'});
  assert.equal(connected.status, 'linked');
  assert.equal(connected.devices[0].current, true);
  assert.equal(connected.email, email);
  const deviceId = connected.devices[0].id;
  const loaded = await service.invoke('licenses');
  assert.deepEqual(loaded.licenses, [
    {productId:'lyra', maxDevices:1, expiresAt:null, status:'valid', deviceIds:[]}
  ]);
  await assert.rejects(service.invoke('activateLicense', {productId:'invalid product'}), /Produto inválido/);
  const activated = await service.invoke('activateLicense', {productId:'lyra'});
  assert.deepEqual(activated.licenses[0].deviceIds, [deviceId]);
  const deactivated = await service.invoke('deactivateLicense', {productId:'lyra', deviceId});
  assert.deepEqual(deactivated.licenses[0].deviceIds, []);

  assert.equal(fs.readFileSync(path.join(root, 'session.bin'), 'utf8').includes('test-refresh-token'), false);

  service = createFixture();
  assert.deepEqual(await service.invoke('status'), connected);
  assert.equal((await service.invoke('unlinkDevice', {deviceId: connected.devices[0].id})).status, 'unlinked');
  assert.equal((await service.invoke('linkDevice')).status, 'linked');
  await service.invoke('signOut');
  assert.deepEqual(await service.invoke('status'), {status: 'signedOut'});

  await service.invoke('requestRecovery', {email});
  const newPassword = 'outra senha longa';
  await service.invoke('resetPassword', {email, code: '012345', password: newPassword});
  assert.deepEqual(await service.invoke('status'), {status: 'signedOut'});
  assert.equal((await service.invoke('signIn', {email, password: newPassword})).status, 'linked');
  assert.equal(seen.includes('/auth/v1/recover'), true);
});

test('does not expose authentication when the service is unconfigured', async () => {
  assert.deepEqual(await createSouzID({config: null}).invoke('status'), {status: 'unavailable'});
});

