import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {receiptHandler, signReceipt} from "./receipt.ts";

const require = createRequire(import.meta.url);
const {verifyReceipt} = require("../../../electron/license-receipt.cjs");
const grant = {
  account: "76aa6ac4-7cef-44ba-b54e-f73f24ac7c51",
  device: "f37cd3cf-b8c7-4e91-959e-9fe852594150",
  product: "lyra",
  machine: "a".repeat(64),
};

async function keys() {
  const pair = await crypto.subtle.generateKey(
    {name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: "SHA-256"},
    true, ["sign","verify"],
  );
  const publicDer = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const publicKey = "-----BEGIN PUBLIC KEY-----\n" + btoa(String.fromCharCode(...publicDer)) + "\n-----END PUBLIC KEY-----";
  return {pair, publicKey};
}

Deno.test("receipt validates only for its product, device fingerprint, signature and validity window", async () => {
  const {pair, publicKey} = await keys();
  const now = Date.UTC(2026, 10, 21);
  const limit = new Date(now + 7200000).toISOString();
  const receipt = await signReceipt(pair.privateKey, grant, limit, now);
  const options = {publicKey, product:grant.product, machine:grant.machine, now};
  assert.equal(verifyReceipt(receipt, options).exp, Date.parse(limit) / 1000);
  assert.throws(() => verifyReceipt(receipt, {...options, product:"lyricx"}));
  assert.throws(() => verifyReceipt(receipt, {...options, machine:"b".repeat(64)}));
  assert.throws(() => verifyReceipt(receipt, {...options, now:Date.parse(limit)}));
  const middle = receipt.split(".");
  middle[1] = "A" + middle[1].slice(1);
  assert.throws(() => verifyReceipt(middle.join("."), options));
  const regular = await signReceipt(pair.privateKey, grant, null, now);
  const claims = verifyReceipt(regular, options);
  assert.equal(claims.exp - claims.iat, 86400);
});

Deno.test("issuer requires a user and an active activation before signing", async () => {
  const {pair, publicKey} = await keys();
  let calls = 0;
  const send = (_: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-jwt");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_device_id:grant.device, p_product_id:grant.product, p_machine_binding:grant.machine,
    });
    return Promise.resolve(Response.json(calls === 1 ? [] : [
      {account_id:grant.account, license_expiration:null},
    ]));
  };
  const handle = receiptHandler({url:"https://example.test", apiKey:"public-test", key:pair.privateKey, send});
  const body = JSON.stringify(grant);
  const request = () => new Request("https://example.test", {
    method:"POST", body, headers:{Authorization:"Bearer test-jwt"},
  });
  assert.equal((await handle(new Request("https://example.test",{method:"POST",body}))).status,401);
  assert.equal((await handle(request())).status,403);
  const response = await handle(request());
  assert.equal(response.status,200);
  const {receipt} = await response.json();
  assert.equal(verifyReceipt(receipt,{publicKey, product:grant.product, machine:grant.machine}).device,grant.device);
});
