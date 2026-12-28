// Playoff Challenge: each player once, four rounds, 9 starters (QB, 2 RB, 3 WR, TE, one flex, DEF). Shared by server and phone.
import { normCdf, playerSD, rng } from "./engine.js";
export const ROUNDS = ["WC", "DIV", "CON", "SB"], ROUND_NAME = { WC: "Wild Card", DIV: "Divisional", CON: "Championship", SB: "Super Bowl" };
export const SCORING = { py: 1 / 40, pt: 6, ry: 0.1, cy: 0.05, rec: 1, te: 1 };
const SLOTS = [["QB"], ["RB"], ["RB"], ["WR"], ["WR"], ["WR"], ["TE"], ["RB", "WR", "TE"], ["DEF"]], HOME = 2, win = (s) => normCdf(s / 13);
const AFC = new Set("BAL BUF CIN CLE DEN HOU IND JAC KCC LVR LAC MIA NEP NYJ PIT TEN".split(" "));
export const isAFC = (t) => AFC.has(t);

/** Team strength in points, from the last nine weeks of betting spreads (ridge regression). */
export function ratings(games) {
  const G = games.filter((g) => g.type === "REG" && g.spread != null), last = Math.max(...G.map((g) => g.week)), use = G.filter((g) => g.week > last - 9), T = [...new Set(G.flatMap((g) => [g.home, g.away]))].sort(), n = T.length, ix = Object.fromEntries(T.map((t, i) => [t, i]));
  const M = T.map((_, i) => T.map((_, j) => (i === j ? 0.3 : 0))), b = T.map(() => 0);
  for (const g of use) { const h = ix[g.home], a = ix[g.away], y = g.spread - (g.neutral ? 0 : HOME); M[h][h]++; M[a][a]++; M[h][a]--; M[a][h]--; b[h] += y; b[a] -= y; }
  for (let i = 0; i < n; i++) { const p = M[i][i]; for (let r = i + 1; r < n; r++) { const f = M[r][i] / p; if (!f) continue; for (let c = i; c < n; c++) M[r][c] -= f * M[i][c]; b[r] -= f * b[i]; } }
  const x = Array(n); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c]; x[i] = s / M[i][i]; }
  return Object.fromEntries(T.map((t, i) => [t, x[i]]));
}
/** Seeds, read off the Wild Card pairings (2 v 7, 3 v 6, 4 v 5) and records. The two teams missing from the round are the 1 seeds. */
export function seeds(games, field) {
  const wins = {}; for (const g of games) if (g.type === "REG" && g.hs != null) { const d = g.hs - g.as; wins[g.home] = (wins[g.home] || 0) + (d > 0 ? 1 : d ? 0 : 0.5); wins[g.away] = (wins[g.away] || 0) + (d < 0 ? 1 : d ? 0 : 0.5); }
  const out = {}, wc = games.filter((g) => g.type === "WC");
  for (const c of [true, false]) { const p = wc.filter((g) => isAFC(g.home) === c).sort((a, b) => wins[b.home] - wins[a.home] || wins[a.away] - wins[b.away]); p.forEach((g, i) => { out[g.home] = i + 2; out[g.away] = 7 - i; }); }
  for (const t of field || []) if (!out[t]) out[t] = 1; return out;
}
/** The bye teams: best record in each conference among teams not in the Wild Card round, decided by who shows up next if known. */
export function byes(games) {
  const wc = games.filter((g) => g.type === "WC"), div = games.filter((g) => g.type === "DIV"), inWc = new Set(wc.flatMap((g) => [g.home, g.away])); if (!wc.length) return [];
  const seen = [...new Set(div.flatMap((g) => [g.home, g.away]))].filter((t) => !inWc.has(t)); if (seen.length === 2) return seen;
  const wins = {}, diff = {}; for (const g of games) if (g.type === "REG" && g.hs != null) for (const [t, d] of [[g.home, g.hs - g.as], [g.away, g.as - g.hs]]) { wins[t] = (wins[t] || 0) + (d > 0 ? 1 : d ? 0 : 0.5); diff[t] = (diff[t] || 0) + d; }
  return [true, false].map((c) => Object.keys(wins).filter((t) => isAFC(t) === c && !inWc.has(t)).sort((a, b) => wins[b] - wins[a] || diff[b] - diff[a])[0]);
}
/** Chance each team plays in each round. games: this round's [{home, away, spread, done}] ; reseeds like the NFL does. */
export function reach(games, bye, seed, rate, rnd, n = 8000) {
  const R = rng(29), P = {}; for (const g of games) for (const t of [g.home, g.away]) { P[t] = [0, 0, 0, 0]; P[t][rnd] = 1; } for (const t of bye) P[t] = [0, 0, 0, 0];
  const p = games.map((g) => (g.win ? (g.win === g.home ? 1 : 0) : win(g.spread ?? rate[g.home] - rate[g.away] + HOME)));
  for (let s = 0; s < n; s++) {
    let alive = [...bye, ...games.map((g, i) => (R() < p[i] ? g.home : g.away))];
    for (let q = rnd + 1; q < 4; q++) {
      for (const t of alive) P[t][q] += 1 / n; if (q === 3) break; const next = [];
      for (const c of [true, false]) { const z = alive.filter((t) => isAFC(t) === c).sort((a, b) => seed[a] - seed[b]); for (let i = 0; i < z.length >> 1; i++) { const a = z[i], b = z[z.length - 1 - i]; next.push(R() < win(rate[a] - rate[b] + HOME) ? a : b); } }
      alive = next;
    }
  }
  return P;
}
/** Best assignment of players to every remaining round's nine spots (Hungarian method, exact).
 *  players: [{id,pos,v:[value per remaining round]}]. locks: {id: remaining-round index}. Returns [[ids] per remaining round]. */
export function assign(players, rounds, locks = {}) {
  const S = []; for (let r = 0; r < rounds; r++) for (const s of SLOTS) S.push([r, s]);
  const n = S.length, m = players.length + n, BIG = 1e5, cost = (i, j) => { if (j > players.length) return 0; const p = players[j - 1], [r, s] = S[i - 1]; if (!s.includes(p.pos)) return BIG; const L = locks[p.id]; if (L != null) return L === r ? -1000 - p.v[r] : BIG; return p.v[r] > 0.5 ? -p.v[r] : BIG; };
  const u = new Float64Array(n + 1), v = new Float64Array(m + 1), p = new Int32Array(m + 1), way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0; const minv = new Float64Array(m + 1).fill(Infinity), used = new Uint8Array(m + 1);
    do { used[j0] = 1; const i0 = p[j0]; let d = Infinity, j1 = 0; for (let j = 1; j <= m; j++) if (!used[j]) { const c = cost(i0, j) - u[i0] - v[j]; if (c < minv[j]) { minv[j] = c; way[j] = j0; } if (minv[j] < d) { d = minv[j]; j1 = j; } } for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]] += d; v[j] -= d; } else minv[j] -= d; j0 = j1; } while (p[j0]);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = Array.from({ length: rounds }, () => []); for (let j = 1; j <= players.length; j++) if (p[j] && cost(p[j], j) < BIG) out[S[p[j] - 1][0]].push(players[j - 1].id); return out;
}
/** The plan, plus how often each player is started now across 24 versions with slightly different projections.
 *  pool: [{id,pos,team,proj,base}], P from reach(). save: how hard to hold players back.
 *  Replayed on the 2009-25 playoffs (376 points a year taking the most now): 0.5 gained 7, 0.75 gained 8, 1 gained 9 but swung twice as much. */
export function plan(pool, P, rnd, { used = [], start = [], hold = [], save = 0.75, tries = 24 } = {}) {
  const U = new Set(used), H = new Set(hold), rounds = 4 - rnd, base = pool.filter((p) => !U.has(p.id) && P[p.team]), R = rng(41), nz = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
  const val = (p, k) => { const v = []; for (let q = rnd; q < 4; q++) v.push(q === rnd ? (H.has(p.id) || !P[p.team][rnd] ? 0 : Math.max(0, (p.proj || 0) * k)) : save * P[p.team][q] * (p.base || 0) * k); return { id: p.id, pos: p.pos, v }; };
  // only players who could matter: the best 36 slots' worth at each position in any round
  const keep = new Set(start); for (const pos of ["QB", "RB", "WR", "TE", "DEF"]) { const l = base.filter((p) => p.pos === pos).map((p) => val(p, 1)); for (let r = 0; r < rounds; r++) [...l].sort((a, b) => b.v[r] - a.v[r]).slice(0, { QB: 6, RB: 16, WR: 20, TE: 10, DEF: 6 }[pos]).forEach((p) => keep.add(p.id)); }
  const cand = base.filter((p) => keep.has(p.id)), locks = Object.fromEntries(start.map((i) => [i, 0])), best = assign(cand.map((p) => val(p, 1)), rounds, locks), cnt = {};
  for (let t = 0; t < tries; t++) for (const i of assign(cand.map((p) => val(p, 1 + 0.08 * nz())), rounds, locks)[0]) cnt[i] = (cnt[i] || 0) + 1 / tries;
  return { rounds: Object.fromEntries(best.map((l, i) => [ROUNDS[rnd + i], l])), now: cnt };
}
export { playerSD };
