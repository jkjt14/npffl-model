// Front door: sign-in, the app's files, and the API. All data work happens in the Model object.
import { b64, unb64 } from "./push.js";
import { loginPage } from "./login.js";
export { Model } from "./model.js";

const OPEN = new Set(["/manifest.webmanifest", "/icon-180.png", "/icon-512.png", "/barlow-400.woff2", "/barlow-600.woff2", "/barlow-700.woff2"]);
const YEAR = 31536000, enc = new TextEncoder();
const key = (env) => crypto.subtle.importKey("raw", enc.encode("npffl-session:" + env.APP_PASSCODE), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const HEAD = { "x-frame-options": "DENY", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
const json = (o, status = 200) => new Response(typeof o === "string" ? o : JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...HEAD } });
const wrap = (r) => { r = new Response(r.body, r); for (const [k, v] of Object.entries(HEAD)) r.headers.set(k, v); return r; };

async function signedIn(req, env) {
  const m = /(?:^|;\s*)npffl=(\d+)\.([\w-]+)/.exec(req.headers.get("cookie") || ""); if (!m || Number(m[1]) < Date.now()) return false;
  try { return await crypto.subtle.verify("HMAC", await key(env), unb64(m[2]), enc.encode(m[1])); } catch { return false; }
}
async function same(a, b) { const h = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))), x = await h(a), y = await h(b); let d = 0; x.forEach((v, i) => (d |= v ^ y[i])); return d === 0; }

export default {
  async scheduled(_, env, ctx) { ctx.waitUntil(env.MODEL.getByName("main").tick()); },
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, model = env.MODEL.getByName("main");
    if (OPEN.has(p)) return env.ASSETS.fetch(req); if (p === "/health") { const h = await model.health(); return json(h, h.ok ? 200 : 503); }
    const page = (msg, status) => new Response(loginPage(msg, !!env.APP_PASSCODE), { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...HEAD } });
    if (!env.APP_PASSCODE) return page("", 503);
    if (p === "/login" && req.method === "POST") {
      const raw = req.headers.get("cf-connecting-ip") || "", ip = raw.includes(":") ? raw.split(":").slice(0, 4).join(":") : raw;      // one IPv6 home or phone owns the whole first half
      if (!(await model.mayTry(ip))) return page("Too many tries. Wait 15 minutes, then try again.", 429);
      const f = await req.formData().catch(() => null);
      if (!f || !(await same(String(f.get("passcode") || ""), env.APP_PASSCODE))) return page("That passcode didn't match.", 401);
      await model.signedIn(ip);
      const exp = String(Date.now() + YEAR * 1000), sig = b64(await crypto.subtle.sign("HMAC", await key(env), enc.encode(exp)));
      return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `npffl=${exp}.${sig}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`, ...HEAD } });
    }
    if (!(await signedIn(req, env))) return p.startsWith("/api/") ? json({ error: "Sign in again." }, 401) : page("", 401);
    if (!p.startsWith("/api/")) { const r = wrap(await env.ASSETS.fetch(req)); r.headers.set("cache-control", "no-cache"); return r; }
    if (req.method === "POST" && !(req.headers.get("content-type") || "").startsWith("application/json")) return json({ error: "Bad request" }, 415);
    try {
      const body = req.method === "POST" ? await req.json() : {};
      switch (`${req.method} ${p}`) {
        case "GET /api/state": return json(await model.call("state", url.searchParams.get("seen")));
        case "POST /api/refresh": return json(await model.call("refresh", !!body.props));
        case "POST /api/lineup": return json(await model.call("submitLineup", (body.ids || []).map(String)));
        case "POST /api/thursday": return json(await model.call("setThu", !!body.off));
        case "POST /api/prefs": return json(await model.call("setPrefs", body));
        case "GET /api/pickem": return json(await model.call("pickem"));
        case "POST /api/pickem": return json(await model.call("submitPicks", body.picks || {}));
        case "GET /api/challenge": return json(await model.call("challenge"));
        case "POST /api/challenge": return json(await model.call("saveChallenge", body));
        case "GET /api/live": return json(await model.call("live"));
        case "GET /api/report": return json(await model.call("report"));
        case "GET /api/backup": { const r = json(await model.call("backup")); r.headers.set("content-disposition", `attachment; filename="npffl-${env.MFL_YEAR}.json"`); return r; }
        case "GET /api/push": return json(`{"key":${await model.call("pushKey")}}`);
        case "POST /api/push": return json(await model.call("subscribe", body));
      }
      return json({ error: "Not found" }, 404);
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }, 500); }
  },
};
