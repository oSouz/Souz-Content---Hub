const DAY = 86400;
const encoder = new TextEncoder();
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function signReceipt(
  key: CryptoKey, grant: {account: string; product: string; device: string; machine: string},
  licenseExpiration: string | null, now = Date.now(),
) {
  const iat = Math.floor(now / 1000);
  const end = licenseExpiration ? Math.floor(Date.parse(licenseExpiration) / 1000) : iat + DAY;
  const exp = Math.min(iat + DAY, end);
  if (!Number.isSafeInteger(exp) || exp <= iat) throw new Error("License expired");
  const claims = {...grant, iat, exp};
  const part = base64url(encoder.encode(JSON.stringify(claims)));
  const message = "SOUZ1." + part;
  const signed = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(message));
  return message + "." + base64url(new Uint8Array(signed));
}

export function receiptHandler(options: {
  url: string;
  apiKey: string;
  key: CryptoKey;
  send?: typeof fetch;
}) {
  const send = options.send ?? fetch;
  return async (request: Request) => {
    if (request.method !== "POST") return new Response(null, {status: 405});
    const authorization = request.headers.get("authorization") ?? "";
    if (!/^Bearer [\w.-]+$/.test(authorization)) return Response.json({error: "unauthorized"}, {status: 401});
    let body;
    try {
      const size = Number(request.headers.get("content-length") || "0");
      if (size > 1024) return new Response(null, {status: 413});
      const text = await request.text();
      if (text.length > 1024) return new Response(null, {status: 413});
      body = JSON.parse(text);
    } catch {
      return Response.json({error: "invalid_request"}, {status: 400});
    }

    const {product, device, machine} = body ?? {};
    if (typeof product !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(product)
      || typeof device !== "string" || !uuid.test(device)
      || typeof machine !== "string" || !/^[0-9a-f]{64}$/.test(machine)) {
      return Response.json({error: "invalid_request"}, {status: 400});
    }

    try {
      const response = await send(options.url + "/rest/v1/rpc/souz_prepare_receipt", {
        method: "POST",
        headers: {authorization, apikey: options.apiKey, "content-type": "application/json"},
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({p_product_id: product, p_device_id: device, p_machine_binding: machine}),
      });
      if (response.status === 401) return Response.json({error: "unauthorized"}, {status: 401});
      if (!response.ok) return Response.json({error: "license_service_unavailable"}, {status: 503});
      const [entitlement] = await response.json();
      if (!entitlement || !uuid.test(entitlement.account_id)) {
        return Response.json({error: "no_activation"}, {status: 403});
      }
      const receipt = await signReceipt(
        options.key, {account: entitlement.account_id, product, device, machine}, entitlement.license_expiration,
      );
      return Response.json({receipt}, {headers: {"cache-control":"no-store"}});
    } catch {
      return Response.json({error: "license_service_unavailable"}, {status: 503});
    }
  };
}
