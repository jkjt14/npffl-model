import test from "node:test"; import assert from "node:assert/strict"; import { encrypt, b64, unb64 } from "../worker/push.js";
const C = crypto.subtle, enc = new TextEncoder(), cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const hk = async (salt, ikm, info, n) => new Uint8Array(await C.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await C.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
test("a phone can decrypt our alerts", async () => {
  const k = await C.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]), pub = new Uint8Array(await C.exportKey("raw", k.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const m = await encrypt({ keys: { p256dh: b64(pub), auth: b64(auth) } }, "hello"), salt = m.slice(0, 16), as = m.slice(21, 86); assert.equal(m[20], 65);
  const ecdh = new Uint8Array(await C.deriveBits({ name: "ECDH", public: await C.importKey("raw", as, { name: "ECDH", namedCurve: "P-256" }, false, []) }, k.privateKey, 256)), ikm = await hk(auth, ecdh, cat(enc.encode("WebPush: info\0"), pub, as), 32);
  const key = await C.importKey("raw", await hk(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]), out = new Uint8Array(await C.decrypt({ name: "AES-GCM", iv: await hk(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12) }, key, m.slice(86)));
  assert.equal(new TextDecoder().decode(out), "hello\u0002"); assert.deepEqual(unb64(b64(auth)), auth);
});
