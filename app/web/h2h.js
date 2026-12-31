// Playoff weeks are won by outscoring one team, so near-equal lineups are compared by their chance of doing that.
// Everything here was measured on NPFFL history and tested on 2,254 same-week team pairs from 2026: predicted chances matched results.
import { guessHidden, normCdf, playerSD } from "./engine.js";

// How two players' scores move together, beyond what was projected. Anything not listed measured close to zero.
const SAME = { "QB|WR": 0.35, "QB|TE": 0.26 }, VERSUS = { "DEF|QB": -0.41, "DEF|RB": -0.25, "DEF|WR": -0.18, "DEF|TE": -0.08, "QB|QB": 0.17, "QB|TE": 0.09, "QB|WR": 0.08, "RB|RB": -0.11, "WR|WR": 0.05, "TE|TE": 0.09, "DEF|DEF": -0.24 };
export const link = (a, b) => { if (a.id === b.id) return 1; const k = [a.pos, b.pos].sort().join("|"); return (a.team === b.team ? SAME[k] : a.opp === b.team ? VERSUS[k] : 0) || 0; };
const SPREAD = 22, spread = (p) => (p.pos === "DEF" ? 4.4 : playerSD(p.pos, p.proj || 0));

// How often a typical owner starts each player, from projection and price (2026 lineups, weeks 1-15).
const START = { QB: [0.544, 1.686, 1], RB: [0.374, 1.365, 2.65], WR: [0.487, 1.216, 2.95], TE: [0.664, 2.108, 1.1], DEF: [0.768, 2.52, 0.95] };
export function field(pool, z = null, has = []) {
  const out = {}; for (const [pos, [b, price, most]] of Object.entries(START)) { const spots = Math.max(0, most - has.filter((p) => p.pos === pos).length), L = pool.filter((p) => p.pos === pos && p.proj >= 2 && !p.out), u = L.map((p) => b * (p.proj - price * p.sal / 1000) + (z?.[p.id] || 0)), top = Math.max(...u, -1e9), e = u.map((x) => Math.exp(x - top)), t = e.reduce((a, x) => a + x, 0) || 1; L.forEach((p, i) => (out[p.id] = Math.min(z ? 0.6 : 0.35, e[i] / t * spots))); } return out;
}
/** foe = { avg, hid, players: [started ones only: {id, pos, team, pts, left, proj}], mine: {id: [points, share of game left]} } */
export function setup(pool, foe, now) {
  const by = new Map(pool.map((p) => [p.id, p])), known = foe.players.map((p) => ({ ...p, opp: by.get(p.id)?.opp, sal: by.get(p.id)?.sal })), hid = foe.hid; let mean = foe.avg, sd2 = SPREAD ** 2, own = known.length ? field(pool.filter((p) => p.kick > now), foe.habits?.z, known) : field(pool, foe.habits?.z), mix = null, base = 0;
  if (known.length) {
    const g = hid ? guessHidden(pool.filter((p) => p.kick > now && !p.out), known, hid, foe.habits) : null; sd2 = hid ? (g ? g.sd2 : hid * 54) : 0; if (g?.combos) { own = {}; for (const x of g.players) own[x.id] = x.p; mix = g.combos; }
    base = known.reduce((a, p) => a + p.pts + (p.proj ?? 4) * p.left, 0); mean = base + (hid ? (g ? g.exp : hid * 11) : 0);
  } else if (!hid) return null;
  return { by, known: known.filter((p) => p.left > 0).map((p) => ({ ...p, proj: p.proj ?? 4 })), hid, mean, sd2, own, mix, base, mine: foe.mine || {}, now };
}
export function chance(ids, c) {
  const T = ids.map((i) => { const p = c.by.get(i), l = c.mine[i], left = p.kick > c.now ? 1 : l ? l[1] : 0; return { ...p, left, pts: left === 1 ? 0 : l ? l[0] : p.proj || 0 }; }), s = (p) => spread(p) * Math.sqrt(p.left);
  const mean = T.reduce((a, p) => a + p.pts + (p.proj || 0) * p.left, 0), sum = (A, B) => A.reduce((t, a) => t + B.reduce((u, b) => u + (a.left && b.left ? link(a, b) * s(a) * s(b) : 0), 0), 0);
  const me = sum(T, T), them = sum(c.known, c.known) + c.sd2, shown = sum(T, c.known), shared = c.hid ? T.reduce((a, p) => a + (p.left === 1 ? (c.own[p.id] || 0) * s(p) ** 2 : 0), 0) : 0;
  const v = Math.max(me + them - 2 * (shown + shared), 0.15 * (me + them)), beat = (m, x) => (x > 0.01 ? normCdf(m / Math.sqrt(x)) : m > 0 ? 1 : m < 0 ? 0 : 0.5);
  // With a few players left there are only so many teams he can have, so weigh each one instead of their average.
  const win = c.mix ? c.mix.reduce((a, [p, x, y]) => a + p * beat(mean - c.base - x, Math.max(v - c.sd2 + y, 0.15 * (me + them - c.sd2 + y))), 0) / c.mix.reduce((a, x) => a + x[0], 0) : beat(mean - c.mean, v); return { mean, sd: Math.sqrt(me), shared: shown + shared, margin: mean - c.mean, win };
}

/** Who plays whom, from the season's scores: seeds hold, and the highest left always plays the lowest. scores = {week: {id: points}}. */
export function bracket(scores, w) {
  const vp = {}, pts = {}; for (let k = 1; k <= 14; k++) { const L = Object.entries(scores[k] || {}).sort((a, b) => b[1] - a[1]); if (L.length < 12) return []; L.forEach(([id, x], i) => { vp[id] = (vp[id] || 0) + (i < 5 ? 5 : i >= L.length - 5 ? 0 : 2.5); pts[id] = (pts[id] || 0) + x; }); }
  const R = Object.keys(vp).sort((a, b) => vp[b] - vp[a] || pts[b] - pts[a]), seeds = [...R.slice(0, 8), ...R.slice(8).sort((a, b) => pts[b] - pts[a]).slice(0, 2)], s = (k, id) => scores[k]?.[id] ?? 0; if (w < 16 || w > 18 || !scores[15]) return [];
  let left = [...seeds.slice(0, 4), ...seeds.slice(4).sort((a, b) => s(15, b) - s(15, a)).slice(0, 4)]; const pairs = () => { const L = left.sort((a, b) => seeds.indexOf(a) - seeds.indexOf(b)); return L.slice(0, L.length / 2).map((id, i) => [id, L[L.length - 1 - i]]); };
  for (let k = 16; k < w; k++) { if (!scores[k]) return []; left = pairs().map(([a, b]) => (s(k, b) > s(k, a) ? b : a)); } return pairs();
}
/** Before kickoff all anyone knows is how he has scored: his last eight weeks, pulled halfway to the league average. */
export function usual(scores, id, w) {
  const all = [], his = []; for (let k = 1; k < w; k++) for (const [i, x] of Object.entries(scores[k] || {})) if (x > 0) { all.push(x); if (i === id) his.push(x); } const m = (a) => a.reduce((t, x) => t + x, 0) / a.length; return all.length < 50 ? null : his.length ? (m(his.slice(-8)) + m(all)) / 2 : m(all);
}
