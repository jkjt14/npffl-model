// The NPFFL engine, shared by the cloud service and the phone. Mirrors the Python in /engine (app/test checks they agree).
export const VERSION = "1.21";      // raise with every release: the phone reloads itself when the server is newer
// Messages that mean "not posted yet", not "broken"
export const WAIT = /still last week|no prop lines|isn't set|salaries on MFL yet|MFL projections yet|aren't final|no lineup posted/;
const NEG = -1e9;

/* ---------- names and teams ---------- */
export function nameKey(n) {
  n = String(n || "");
  if (n.includes(",")) { const [a, ...b] = n.split(","); n = b.join(",").trim() + " " + a.trim(); }
  return n.toLowerCase().replace(/[^a-z ]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").split(/\s+/).filter(Boolean).join(" ");
}
// Sportsbooks and rankings use other first names than MFL (Kenny/Kenneth, Chig/Chigoziem). Exact name first; otherwise the
// same last name and first three letters. `spare` holds names nobody matched exactly.
const ALIAS = { "marquise brown": "hollywood brown", "bam knight": "zonovan knight" };
export function findName(k, table, spare) {
  if (table[k]) return k; if (ALIAS[k] && table[ALIAS[k]]) return ALIAS[k]; const l = k.split(" ").at(-1), c = spare.filter((n) => n.slice(0, 3) === k.slice(0, 3) && n.split(" ").at(-1) === l); return c.length === 1 ? c[0] : null;
}
const TM = { GB: "GBP", KC: "KCC", NE: "NEP", NO: "NOS", SF: "SFO", TB: "TBB", LV: "LVR", JAX: "JAC", LA: "LAR", WSH: "WAS", ARZ: "ARI" };
export const team = (t) => { t = String(t || "").toUpperCase(); return TM[t] || t; };
const FULL = "Arizona Cardinals ARI,Atlanta Falcons ATL,Baltimore Ravens BAL,Buffalo Bills BUF,Carolina Panthers CAR,Chicago Bears CHI,Cincinnati Bengals CIN,Cleveland Browns CLE,Dallas Cowboys DAL,Denver Broncos DEN,Detroit Lions DET,Green Bay Packers GBP,Houston Texans HOU,Indianapolis Colts IND,Jacksonville Jaguars JAC,Kansas City Chiefs KCC,Las Vegas Raiders LVR,Los Angeles Chargers LAC,Los Angeles Rams LAR,Miami Dolphins MIA,Minnesota Vikings MIN,New England Patriots NEP,New Orleans Saints NOS,New York Giants NYG,New York Jets NYJ,Philadelphia Eagles PHI,Pittsburgh Steelers PIT,San Francisco 49ers SFO,Seattle Seahawks SEA,Tampa Bay Buccaneers TBB,Tennessee Titans TEN,Washington Commanders WAS";
export const FULLTEAM = Object.fromEntries(FULL.split(",").map((s) => [s.slice(0, -4), s.slice(-3)]));

/* ---------- maths ---------- */
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
export function normInv(p) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
    b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
    c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
    d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const tail = (q) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 0.97575) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const normal = (R) => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
const clip = (x, a, b) => Math.min(Math.max(x, a), b);
const median = (a) => { a = [...a].sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; };
const has = (x) => x != null && !Number.isNaN(x);

/* ---------- sportsbook lines -> stats -> points ---------- */
const imp = (o) => (o > 0 ? 100 / (o + 100) : -o / (-o + 100));
// One game's odds from The Odds API -> { "player name": { market: [line, chance of over, books] } }
export function parseProps(ev) {
  const agg = {};
  for (const bk of ev.bookmakers || []) for (const m of bk.markets || []) {
    const per = {};
    for (const o of m.outcomes || []) { const nm = o.description || o.name; (per[nm] ||= {})[String(o.name).toLowerCase()] = [Number(o.price), o.point]; }
    for (const [nm, s] of Object.entries(per)) {
      const ov = s.over || s.yes, un = s.under || s.no; if (!ov) continue;
      let p = imp(ov[0]); if (un && ov[1] === un[1]) p = p / (p + imp(un[0]));
      const a = ((agg[nm] ||= {})[m.key] ||= [[], []]); if (has(ov[1])) a[0].push(Number(ov[1])); a[1].push(p);
    }
  }
  const out = {};
  for (const [nm, ms] of Object.entries(agg)) {
    if (/D\/ST|Defense|^No Touchdown$/.test(nm)) continue;
    out[nm] = {}; for (const [k, [l, p]] of Object.entries(ms)) out[nm][k] = [median(l), p.reduce((a, b) => a + b, 0) / p.length, p.length];
  }
  return out;
}
function poissonMean(line, p) {
  p = clip(p, 0.03, 0.97); const k = Math.floor(line); let lo = 0.01, hi = 8;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; let t = Math.exp(-m), c = t; for (let j = 1; j <= k; j++) { t *= m / j; c += t; } if (1 - c < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
const LINES = { py: ["player_pass_yds", 29.6511, 0.87323, 0.041757], ry: ["player_rush_yds", 3.85314, 0.96532, 0.35807], cy: ["player_reception_yds", 5.67882, 0.98798, 0.4271], rc: ["player_receptions", 0.39417, 0.95089, 0.49162] };
export function expectedStats(m) {
  const o = {}; if (!m) return o;
  for (const [s, [k, a, b, c]] of Object.entries(LINES)) {
    if (!m[k] || !has(m[k][0])) continue; const L = m[k][0], z = normInv(clip(m[k][1], 0.02, 0.98));
    o[s] = a + b * L + c * L * z; if (s === "ry") o[s] = Math.min(Math.max(o[s], 0.5 * L), 1.6 * L + 1);
  }
  if (m.player_pass_tds && has(m.player_pass_tds[0])) o.pt = 0.52142 + 0.6018 * poissonMean(...m.player_pass_tds);
  if (m.player_anytime_td) o.td = Math.max(0, -0.00797 + 0.82535 * -Math.log(1 - clip(m.player_anytime_td[1], 0.01, 0.95)));
  return o;
}
export function propPoints(pos, s, c = { py: 0.025, pt: 4, rec: 0.5, te: 1 }) {
  const d = (x, y) => (has(x) ? x : y); let p = null;
  if (pos === "QB" && has(s.py) && has(s.pt)) p = c.py * s.py + c.pt * s.pt - 1.5 + 0.1 * d(s.ry, 10) + 6 * d(s.td, 0.1) - 0.4;
  if (pos === "RB" && has(s.ry) && has(s.td)) p = 0.1 * s.ry + 0.05 * d(s.cy, 10) + c.rec * d(s.rc, 1.2) + 6 * s.td - 0.1;
  if ((pos === "WR" || pos === "TE") && has(s.cy) && has(s.td)) p = 0.05 * s.cy + (pos === "TE" ? c.te : c.rec) * d(s.rc, s.cy / 11.5) + 6 * s.td - 0.05;
  return p;
}

/** The same sum as propPoints, one line per stat, so the screen can show the arithmetic. A dash means no line, so a typical value stands in. */
export function propParts(pos, s, c = { py: 0.025, pt: 4, rec: 0.5, te: 1 }) {
  const r = (label, v, typical, per, digits = 0) => ({ label, v: has(v) ? v : typical, per, digits, typical: !has(v), pts: (has(v) ? v : typical) * per }), flat = (label, pts) => ({ label, pts });
  if (propPoints(pos, s, c) == null) return [];
  if (pos === "QB") return [r("passing yards", s.py, 0, c.py), r("passing TDs", s.pt, 0, c.pt, 2), r("rushing yards", s.ry, 10, 0.1), r("rushing TDs", s.td, 0.1, 6, 2), flat("Usual interceptions and fumbles", -1.9)];
  if (pos === "RB") return [r("rushing yards", s.ry, 0, 0.1), r("catches", s.rc, 1.2, c.rec, 1), r("receiving yards", s.cy, 10, 0.05), r("touchdowns", s.td, 0, 6, 2), flat("Usual fumbles and bonuses", -0.1)];
  return [r("receiving yards", s.cy, 0, 0.05), r("catches", s.rc, s.cy / 11.5, pos === "TE" ? c.te : c.rec, 1), r("touchdowns", s.td, 0, 6, 2), flat("Usual fumbles and bonuses", -0.05)];
}

/* ---------- projection ---------- */
// p: { pos, imp, oimp, rank, stats }. Returns { proj, basis, props, second }
// Pass p.second to blend with something other than the expert ranking (the Playoff Challenge uses recent games).
export function project(p, W, scoring) {
  if (p.pos === "DEF") return has(p.oimp) ? { proj: Math.max(0, W.def[0] + W.def[1] * p.oimp), basis: "vegas" } : { proj: null, basis: "" };
  const di = has(p.imp) ? p.imp - 22.5 : null, props = propPoints(p.pos, p.stats || {}, scoring); let second = p.second ?? null;
  if (second == null && has(p.rank) && p.rank < 120 && W.rank[p.pos]) { const k = W.rank[p.pos]; second = Math.max(0.1, k[0] + k[1] * Math.log(p.rank) + k[2] * Math.sqrt(p.rank)); }
  const run = (key, x) => { const c = W.blend[key][p.pos]; return { proj: Math.max(0, x.reduce((a, v, i) => a + v * c[i + 1], c[0])), basis: key, props, second }; };
  if (di == null) return { proj: null, basis: "", props, second };
  if (second != null && props != null) return run("second+props+di", [second, props, di]);
  if (props != null) return run("props+di", [props, di]);
  if (second != null && second >= 4) return run("second+di", [second, di]);
  return { proj: null, basis: "", props, second };
}

/** Points from projected stats under the league's scoring. s: pass_yd, pass_td, pass_int, rush_yd, rush_td, rec, rec_yd, rec_td, fum_lost */
export const statPoints = (pos, s) => { const v = (k) => Number(s[k]) || 0; return 0.025 * v("pass_yd") + 4 * v("pass_td") - 2 * v("pass_int") + 0.1 * v("rush_yd") + 6 * (v("rush_td") + v("rec_td")) + 0.05 * v("rec_yd") + (pos === "TE" ? 1 : 0.5) * v("rec") - 2 * v("fum_lost"); };
/** ESPN numbers its stats. Same scoring as Sleeper's, from the raw stats, and only this season's projection for this exact week. */
const ESPN = { 3: "pass_yd", 4: "pass_td", 20: "pass_int", 24: "rush_yd", 25: "rush_td", 53: "rec", 42: "rec_yd", 43: "rec_td", 72: "fum_lost" }, ESPN_POS = { 1: "QB", 2: "RB", 3: "WR", 4: "TE" };
export function espnPoints(d, year, week) {
  const o = {}; for (const { player: p } of d?.players || []) {
    const pos = ESPN_POS[p?.defaultPositionId], s = pos && (p.stats || []).find((x) => x.statSourceId === 1 && x.statSplitTypeId === 1 && x.seasonId === year && x.scoringPeriodId === week); if (!s) continue;
    const v = statPoints(pos, Object.fromEntries(Object.entries(ESPN).map(([i, n]) => [n, s.stats?.[i]]))), k = `${nameKey(p.fullName)}|${pos}`; if (v > 0 && v < 40 && !(o[k] > v)) o[k] = Math.round(v * 100) / 100;
  } return o;
}
/** Before a game's lines are bought. p.stat: projected stats scored as above. Null when there's nothing better than project(). */
export function early(p, E) {
  if (p.pos === "DEF" || p.props != null || !(p.stat > 0) || !has(p.imp)) return null; const di = p.imp - 22.5, run = (key, x) => { const c = E[key][p.pos]; return { proj: Math.max(0, x.reduce((a, v, i) => a + v * c[i + 1], c[0])), basis: key }; };
  return p.second != null ? run("stat+second+di", [p.stat, p.second, di]) : p.stat >= 4 ? run("stat+di", [p.stat, di]) : null;
}

/* ---------- exact lineup solver: best lineup, then the near-ties ---------- */
const S = 601, CAP = 60000, MOST = { QB: 1, RB: 3, WR: 4, TE: 2, DEF: 1 }, SHAPES = [[3, 3, 1], [2, 4, 1], [2, 3, 2]];
function fill(list, most) {
  const n = list.length, v = [], take = [];
  for (let c = 0; c <= most; c++) v.push(new Float64Array(S).fill(c ? NEG : 0));
  list.forEach((p) => {
    const w = p.w, t = []; for (let c = 0; c <= most; c++) t.push(new Uint8Array(S));
    for (let c = most; c >= 1; c--) { const a = v[c - 1], b = v[c], tk = t[c]; for (let s = S - 1; s >= w; s--) { const x = a[s - w] + p.v; if (x > b[s] && a[s - w] > NEG / 2) { b[s] = x; tk[s] = 1; } } }
    take.push(t);
  });
  return { v, back(c, s, out) { for (let i = n - 1; i >= 0 && c > 0; i--) if (take[i][c][s]) { out.push(list[i].id); s -= list[i].w; c--; } } };
}
function merge(a, b) {
  const v = new Float64Array(S).fill(NEG), k = new Int16Array(S);
  for (let i = 0; i < S; i++) { const x = a[i]; if (x < NEG / 2 || (i && x === a[i - 1])) continue; for (let j = 0; i + j < S; j++) { const q = x + b[j]; if (q > v[i + j]) { v[i + j] = q; k[i + j] = i; } } }
  for (let s = 1; s < S; s++) if (v[s - 1] > v[s]) { v[s] = v[s - 1]; k[s] = -1; }
  return { v, at(s) { while (k[s] === -1) s--; return [k[s], s - k[s]]; } };
}
export function solve(pool, lock = new Set(), ban = new Set()) {
  let cap = S - 1, base = 0; const need = { QB: 0, RB: 0, WR: 0, TE: 0, DEF: 0 }, by = { QB: [], RB: [], WR: [], TE: [], DEF: [] };
  for (const p of pool) {
    if (lock.has(p.id)) { need[p.pos]++; cap -= p.w; base += p.v; } else if (!ban.has(p.id) && p.v > 0) by[p.pos].push(p);
  }
  if (cap < 0) return null; const T = {};
  for (const k in by) {
    const most = MOST[k] - need[k]; if (most < 0) return null;
    const l = by[k].sort((a, b) => b.v - a.v || a.w - b.w), keep = [];
    for (const p of l) if (keep.reduce((n, q) => n + (q.w <= p.w), 0) < most) keep.push(p);   // drop players beaten on both price and points
    T[k] = fill(keep, most);
  }
  let best = null; const qd = merge(T.QB.v[1 - need.QB], T.DEF.v[1 - need.DEF]);
  for (const [r, w, t] of SHAPES) {
    const a = r - need.RB, b = w - need.WR, c = t - need.TE; if (a < 0 || b < 0 || c < 0) continue;
    const rw = merge(T.RB.v[a], T.WR.v[b]), x = merge(rw.v, T.TE.v[c]), f = merge(qd.v, x.v), v = f.v[cap];
    if (v > NEG / 2 && (!best || v > best.v + 1e-9)) {
      const ids = [], [s1, s2] = f.at(cap), [q, d] = qd.at(s1), [s3, s4] = x.at(s2), [s5, s6] = rw.at(s3);
      T.QB.back(1 - need.QB, q, ids); T.DEF.back(1 - need.DEF, d, ids); T.TE.back(c, s4, ids); T.RB.back(a, s5, ids); T.WR.back(b, s6, ids); best = { v, ids };
    }
  }
  return best && { v: best.v + base, ids: [...lock, ...best.ids] };
}
// players: [{id,pos,sal,proj}]. Returns up to k lineups, best first, all within `within` points of the best.
export function bestLineups(players, { k = 12, lock = [], ban = [], within = 99 } = {}) {
  const pool = players.filter((p) => p.proj > 0 && p.sal > 0 && p.pos in MOST).map((p) => ({ id: p.id, pos: p.pos, w: Math.ceil(p.sal / 100), v: p.proj }));
  const known = new Set(pool.map((p) => p.id)); if (lock.some((i) => !known.has(i))) return [];
  const L0 = new Set(lock), first = solve(pool, L0, new Set(ban)); if (!first) return [];
  const heap = [{ ...first, L: L0, B: new Set(ban) }], out = [];
  while (heap.length && out.length < k) {
    let b = 0; for (let i = 1; i < heap.length; i++) if (heap[i].v > heap[b].v) b = i;
    const n = heap.splice(b, 1)[0]; if (out.length && n.v < out[0].v - within) break; out.push({ v: n.v, ids: n.ids });
    const L = new Set(n.L); for (const id of n.ids) { if (n.L.has(id)) continue; const B = new Set(n.B); B.add(id); const s = solve(pool, L, B); if (s) heap.push({ ...s, L: new Set(L), B }); L.add(id); }
  }
  return out;
}

/* ---------- pick'em ---------- */
// Best expected score: favorites, most confident first. Started games keep the pick and rank already on MFL.
export function chalk(games, mine = {}, now = Date.now()) {
  const out = {}, used = new Set();
  for (const g of games) if (g.kick <= now) { const m = mine[g.id]; if (m) { out[g.id] = [...m]; used.add(m[1]); } }
  const open = games.filter((g) => g.kick > now).sort((a, b) => Math.abs(b.ph - 0.5) - Math.abs(a.ph - 0.5)); let r = games.length;
  for (const g of open) { while (used.has(r)) r--; out[g.id] = [g.ph >= 0.5 ? g.home : g.away, r--]; }
  return out;
}
// Chance to win the season pool. entrants: [{id, before, avg, picks:{game:[team,rank]}, active}] with only started games' picks for others.
// e.gap is how far his weekly score usually lands from yours. People who both follow the favorites finish close together,
// so your weeks rise and fall as one; only the gap between you is uncertain. [noise in his picks, points it costs a week, gap]
const GAPS = [[0, 0, 0], [0.1, 0.2, 3.7], [0.2, 0.7, 5.7], [0.3, 1.6, 7.8], [0.4, 2.7, 9.8], [0.6, 5.3, 12.8], [0.8, 7.4, 15], [1, 9.1, 16.7], [1.3, 11.3, 18.4]];
function habits(gap) { const g = clip(gap ?? 10, 0, 18.4), i = Math.max(1, GAPS.findIndex((r) => r[2] >= g)), [a, b] = [GAPS[i - 1], GAPS[i]], f = (g - a[2]) / (b[2] - a[2]); return { noise: a[0] + f * (b[0] - a[0]), cost: a[1] + f * (b[1] - a[1]), gap: g }; }
export function poolOdds(games, entrants, me, myPicks, weeksLeft, n = 4000) {
  const hab = entrants.map((e) => habits(e.gap)), mine = entrants.find((e) => e.id === me)?.avg || 0;
  const R = rng(17), w = entrants.map(() => 0), top3 = entrants.map(() => 0), exp = entrants.map(() => 0);
  const lg = games.map((g) => Math.log(clip(g.ph, 0.01, 0.99) / (1 - clip(g.ph, 0.01, 0.99))));
  for (let s = 0; s < n; s++) {
    const homeWon = games.map((g) => (g.win ? g.win === g.home : R() < g.ph)), tot = entrants.map((e, k) => {
      let x = e.before; const p = e.id === me ? myPicks : e.picks;
      if (e.active || e.id === me) {
        const hid = [], used = new Set(); games.forEach((g, i) => { const q = p[g.id]; if (q) { used.add(q[1]); if ((q[0] === g.home) === homeWon[i] && g.win !== "TIE") x += q[1]; } else if (!g.win && e.id !== me) hid.push([i, lg[i] + hab[k].noise * normal(R)]); });
        hid.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])); let r = games.length;
        for (const [i, y] of hid) { while (used.has(r)) r--; if ((y >= 0) === homeWon[i]) x += r; r--; }
        if (weeksLeft > 0) { x += weeksLeft * mine; if (e.id !== me) x += Math.sqrt(weeksLeft) * hab[k].gap * normal(R) - weeksLeft * hab[k].cost; }
      }
      return x;
    });
    tot.forEach((x, i) => { let r = 1; for (const y of tot) if (y > x) r++; if (r === 1) w[i]++; if (r <= 3) top3[i]++; exp[i] += x; });
  }
  return entrants.map((e, i) => ({ id: e.id, win: w[i] / n, top3: top3[i] / n, exp: exp[i] / n }));
}
// Typical spread of a player's real score around his projection
export const playerSD = (pos, p) => ({ QB: 7.2, RB: 3.6 + 0.3 * p, WR: 3.4 + 0.35 * p, TE: 3.2 + 0.4 * p, DEF: 5 }[pos] ?? 6);

/* ---------- who does an opponent have left? ---------- */
// Uses only what everyone can see: started players, their salaries, and who hasn't kicked off. 89% of 2026 lineups left
// $200 or less, so salary left says a lot. Replayed on 2026 weeks 1-15: names the player 88% of the time with one left,
// 62% of players with two, 44% with three. With four or more only the expected points are usable.
const LEAST = { QB: 1, RB: 2, WR: 3, TE: 1, DEF: 1 };
export function guessHidden(pool, started, n, hab = null) {
  if (!(n > 0) || started.length + n !== 9 || started.some((p) => !(p.sal > 0) || !(p.pos in MOST))) return null;
  const left = CAP - started.reduce((a, p) => a + p.sal, 0), cnt = {}; for (const p of started) cnt[p.pos] = (cnt[p.pos] || 0) + 1;
  if (n > 3) { const m = Math.max(4 * n, -4.1 * n + 2.24 * left / 1000); return { exp: m, sd2: 49 * n, players: [], combos: null }; }
  const room = (k) => MOST[k] - (cnt[k] || 0); let P = pool.filter((p) => p.pos in MOST && room(p.pos) > 0 && p.sal <= left && p.proj >= 3).sort((a, b) => b.proj - a.proj); if (n === 3) P = P.slice(0, 70);
  const use = hab && n > 1 ? hab : null, qb = started.find((p) => p.pos === "QB"), pairs = (L) => { const q = qb || L.find((p) => p.pos === "QB"), y = (p) => (p.pos === "WR" || p.pos === "TE") && p.team === q?.team; return q?.team && (started.some(y) || L.some(y)); }, own = () => (use ? 1.25 * pick.reduce((a, p) => a + (use.z[p.id] || 0), 0) + (pairs(pick) ? 1.5 * use.pair : 0) : 0);
  const C = [], pick = [], walk = (i, sal, v) => {
    if (pick.length === n) { const c = { ...cnt }; for (const p of pick) c[p.pos] = (c[p.pos] || 0) + 1; for (const k in MOST) if ((c[k] || 0) < LEAST[k] || (c[k] || 0) > MOST[k]) return; const un = (left - sal) / 1000; C.push({ ids: pick.map((p) => p.id), v, var: pick.reduce((a, p) => a + playerSD(p.pos, p.proj) ** 2, 0), u: 0.532 * v - 1.099 * un - 6.843 * Math.min(un, 0.5) + own() }); return; }
    for (let j = i; j < P.length; j++) if (sal + P[j].sal <= left) { pick.push(P[j]); walk(j + 1, sal + P[j].sal, v + P[j].proj); pick.pop(); }
  };
  walk(0, 0, 0); if (!C.length) return null;
  const top = C.reduce((a, c) => Math.max(a, c.u), -1e9); let t = 0; for (const c of C) t += c.p = Math.exp(c.u - top); const by = {}; let m = 0, s = 0;
  for (const c of C) { c.p /= t; m += c.p * c.v; s += c.p * (c.var + c.v * c.v); for (const i of c.ids) by[i] = (by[i] || 0) + c.p; }
  C.sort((a, b) => b.p - a.p); return { exp: m, sd2: s - m * m, players: Object.entries(by).map(([id, p]) => ({ id, p })).sort((a, b) => b.p - a.p).slice(0, 4), combos: C.filter((c) => c.p > 0.002).map(({ p, v, var: w }) => [p, v, w]) };
}
