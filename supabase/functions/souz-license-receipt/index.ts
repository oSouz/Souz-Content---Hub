import {receiptHandler} from "./receipt.ts";

const url = Deno.env.get("SUPABASE_URL");
const apiKey = Deno.env.get("SUPABASE_ANON_KEY");
const encodedKey = Deno.env.get("SOUZ_LICENSE_PRIVATE_KEY_B64");
if (!url || !apiKey || !encodedKey) throw new Error("License signer is not configured.");

const key = await crypto.subtle.importKey(
  "pkcs8", Uint8Array.from(atob(encodedKey), char => char.charCodeAt(0)),
  {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["sign"],
);
if ((key.algorithm as RsaHashedKeyAlgorithm).modulusLength < 2048) throw new Error("Invalid license signing key.");
Deno.serve(receiptHandler({url, apiKey, key}));
