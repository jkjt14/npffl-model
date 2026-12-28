// Web push to the phone (RFC 8291 encryption, RFC 8292 signing) with nothing but WebCrypto.
const enc = new TextEncoder(), C = crypto.subtle;
export const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, n) { const k = await C.importKey("raw", ikm, "HKDF", false, ["deriveBits"]); return new Uint8Array(await C.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8)); }

export async function newKeys() {
  const k = await C.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { jwk: await C.exportKey("jwk", k.privateKey), pub: b64(await C.exportKey("raw", k.publicKey)) };
}
export async function encrypt(sub, text) {
  const ua = unb64(sub.keys.p256dh), auth = unb64(sub.keys.auth), salt = crypto.getRandomValues(new Uint8Array(16));
  const me = await C.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]), pub = new Uint8Array(await C.exportKey("raw", me.publicKey));
  const them = await C.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []), shared = new Uint8Array(await C.deriveBits({ name: "ECDH", public: them }, me.privateKey, 256));
  const ikm = await hkdf(auth, shared, join(enc.encode("WebPush: info\0"), ua, pub), 32);
  const key = await C.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]), iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await C.encrypt({ name: "AES-GCM", iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), pub, body);
}
export async function send(sub, keys, msg, subject) {
  const url = new URL(sub.endpoint), head = b64(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" }))), claims = b64(enc.encode(JSON.stringify({ aud: url.origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: subject })));
  const k = await C.importKey("jwk", keys.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]), sig = b64(await C.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(head + "." + claims)));
  const r = await fetch(sub.endpoint, { method: "POST", headers: { Authorization: `vapid t=${head}.${claims}.${sig}, k=${keys.pub}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: "high" }, body: await encrypt(sub, JSON.stringify(msg)) });
  return r.status;
}
