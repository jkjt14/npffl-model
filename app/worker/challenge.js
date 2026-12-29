// The Playoff Challenge side of the model: which round it is, recent form, projections, saved lineups.
// It uses public data and the lineups saved here. It never reads anyone's contest entry.
import { expectedStats, findName, nameKey, project, team, VERSION } from "../web/engine.js";
import { ROUNDS, SCORING, byes, ratings, reach, seeds } from "../web/playoffs.js";
import { PLAYOFF as W } from "../web/weights.js";

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR, TYPICAL = { QB: 14, RB: 5, WR: 5, TE: 4 }, LIMIT = { QB: 1, RB: 3, WR: 4, TE: 2, DEF: 1 };
const done = (g) => g.hs != null && g.as != null, winner = (g) => (done(g) ? (g.hs > g.as ? g.home : g.away) : "");

/** The round to set a lineup for: the next one that hasn't kicked off, or the one being played. */
export function round(games, now) {
  const by = ROUNDS.map((r) => games.filter((g) => g.type === r).sort((a, b) => a.kick - b.kick)); if (!by[0].length) return null;
  for (let i = 0; i < 4; i++) { if (!by[i].length) return { i, name: ROUNDS[i], games: [], prev: by[i - 1] }; if (by[i].some((g) => !done(g)) || now < by[i].at(-1).kick + 6 * HOUR) return { i, name: ROUNDS[i], games: by[i], week: by[i][0].week, lock: by[i][0].kick, prev: by[i - 1] }; }
  return { i: 4, over: true, games: [] };
}
export const pointsAllowed = (x) => (x <= 0 ? 7 : x <= 6 ? 5 : x <= 13 ? 3 : x <= 21 ? 1 : x <= 27 ? 0 : x <= 34 ? -1 : x <= 45 ? -3 : -5);

/** Contest points for every player and defense, every week, from the public stats file (8 MB, so only the needed columns are read). */
// `twoWay` lists players MFL calls offensive but the stats file doesn't (Travis Hunter, a cornerback there): {"name|team": position}.
export function readStats(text, games, twoWay = {}) {
  const eol = text.indexOf("\n"), H = text.slice(0, eol).trim().split(","), at = Object.fromEntries(H.map((h, i) => [h, i])), need = ["passing_yards", "passing_tds", "passing_interceptions", "sack_fumbles_lost", "passing_2pt_conversions", "rushing_yards", "rushing_tds", "rushing_fumbles_lost", "rushing_2pt_conversions", "receptions", "receiving_yards", "receiving_tds", "receiving_fumbles_lost", "receiving_2pt_conversions", "special_teams_tds", "def_sacks", "def_interceptions", "fumble_recovery_opp", "fumble_recovery_tds", "def_tds", "def_safeties", "def_punt_blocks", "def_pat_blocks", "def_fg_blocks"];
  if (need.slice(0, 21).some((n) => at[n] == null)) throw new Error("the stats file changed its columns"); const most = Math.max(...need.map((n) => at[n] ?? 0)) + 1, P = {}, D = {}, pa = {};
  for (const g of games) if (done(g)) { pa[`${g.week}|${g.home}`] = g.as; pa[`${g.week}|${g.away}`] = g.hs; }
  for (let i = eol + 1; i < text.length;) {
    let e = text.indexOf("\n", i); if (e < 0) e = text.length; let s = text.slice(i, e); if (s.includes('"')) s = s.replace(/"[^"]*"/g, (q) => q.replaceAll(",", " ").slice(1, -1)); const r = s.split(",", most); i = e + 1; if (r.length < most) continue;
    const n = (k) => Number(r[at[k]]) || 0, wk = n0(r[at.week]), t = team(r[at.team]), raw = r[at.position] === "FB" ? "RB" : r[at.position], pos = TYPICAL[raw] ? raw : twoWay[`${nameKey(r[at.player_display_name])}|${t}`];
    if (TYPICAL[pos]) {
      const py = n("passing_yards"), ry = n("rushing_yards"), cy = n("receiving_yards");
      // The contest gives kick and punt return touchdowns to the defense, not the player.
      const pts = py / 40 + 6 * n("passing_tds") - 2 * n("passing_interceptions") + 0.1 * ry + 0.05 * cy + n("receptions") + 6 * (n("rushing_tds") + n("receiving_tds")) - 2 * (n("rushing_fumbles_lost") + n("receiving_fumbles_lost") + n("sack_fumbles_lost")) + 2 * (n("passing_2pt_conversions") + n("rushing_2pt_conversions") + n("receiving_2pt_conversions")) + 2 * ((py >= 400) + (ry >= 200) + (cy >= 200));
      const k = `${nameKey(r[at.player_display_name])}|${pos}`; ((P[k] ||= {})[t] ||= []).push([wk, Math.round(pts * 100) / 100]);
    }
    const d = (D[`${wk}|${t}`] ||= [0]); d[0] += n("def_sacks") + 2 * n("def_interceptions") + 2 * n("fumble_recovery_opp") + 6 * (n("def_tds") + n("special_teams_tds") + Math.min(n("fumble_recovery_tds"), n("fumble_recovery_opp"))) + 2 * n("def_safeties") + 2 * (n("def_punt_blocks") + n("def_pat_blocks") + n("def_fg_blocks"));
  }
  const def = {}; for (const [k, v] of Object.entries(D)) if (pa[k] != null) { const [wk, t] = k.split("|"); (def[t] ||= []).push([Number(wk), v[0] + pointsAllowed(pa[k])]); }
  return { P, def };
}
const n0 = (x) => Number(x) || 0;

async function loadForm(m) {
  const y = m.env.MFL_YEAR, f = await m.raw(`/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${y}.csv`, "Player stats", "tag:stats2:" + y, m.env.FILE_BASE); if (!f) return m.get("feeds", {})["Recent games"]?.note;
  const twoWay = Object.fromEntries(Object.values(m.get("players", {})).filter((d) => TYPICAL[d[1]]).map((d) => [`${nameKey(d[0])}|${d[2]}`, d[1]]));
  const { P, def } = readStats(f.text, m.get("games", []), twoWay), form = {}, pts = {}; let last = 0;
  for (const [k, by] of Object.entries(P)) { const pos = k.split("|")[1], g = Object.values(by).flat().sort((a, b) => a[0] - b[0]), l = g.slice(-8), t = Object.entries(by).sort((a, b) => b[1].at(-1)[0] - a[1].at(-1)[0])[0][0]; last = Math.max(last, g.at(-1)[0]); form[k] = [Math.round((l.reduce((a, x) => a + x[1], 0) + 3 * TYPICAL[pos]) / (l.length + 3) * 100) / 100, t, g.at(-1)[0], g.length, Math.round(g.filter((x) => x[0] > g.at(-1)[0] - 8).reduce((a, x) => a + x[1], 0))]; for (const [w, x] of g) if (w > 18) (pts[w] ||= {})[k] = x; }
  for (const [t, g] of Object.entries(def)) for (const [w, x] of g) if (w > 18) (pts[w] ||= {})[`${t}|DEF`] = x;
  if (Object.keys(form).length < 300) throw new Error("the stats file came back short"); m.put("po:form", form); m.put("po:pts", pts); m.mark("Recent games", form); f.done(); return `through week ${last}`;
}

export async function tick(m) {
  const now = m.now(), G = m.get("games", []), r = round(G, now); if (r?.over && m.age("po:tick") < DAY) return;
  const toLock = r?.lock ? r.lock - now : Infinity, near = toLock > 0 && toLock < 3 * HOUR, buy = near && toLock < 65 * MIN && r.games.some((g) => !m.get("props:" + r.week, {})[g.id]) && now - m.get("propsTry", 0) > 9 * MIN;
  if (buy || m.age("po:tick") >= (near ? 10 * MIN : 3 * HOUR) - MIN) { m.put("po:tick", 1); await pull(m, false); }
}
export async function pull(m, force) {
  await m.feed("Schedule and betting lines", () => m.loadGames()); const r = round(m.get("games", []), m.now()); if (!r || r.over) return;
  if (r.week) await m.kicks(r.week); if (m.age("players") > DAY) await m.feed("Player list", () => m.loadPlayers());
  await m.feed("Injuries", () => m.loadInjuries()); await m.feed("Recent games", () => loadForm(m));
  if (r.week) { const lock = Math.min(...m.games(r.week).map((g) => g.kick)), left = lock - m.now(), have = m.get("props:" + r.week, {}), due = r.games.filter((g) => !have[g.id] && g.kick > m.now()); if (due.length && left > 0 && left < (force ? 36 * HOUR : 65 * MIN)) { m.put("propsTry", m.now()); await m.feed("Player props", () => m.loadProps(r.week, due)); } }
  build(m); await m.feed("Projections", () => { if (m.wild?.length) throw new Error(`impossible projection for ${m.wild.slice(0, 4).join(", ")}, so they're left out`); return "none out of range"; }); await alerts(m); if (r.week) await m.watch(r.week);
}

function build(m) {
  const now = m.now(), G = m.get("games", []), r = round(G, now); if (!r || r.over) return null;
  const bye = r.i === 0 ? byes(G) : [], rate = ratings(G), cur = r.games.map((g) => ({ ...g, win: winner(g) })); let field = [...new Set([...cur.flatMap((g) => [g.home, g.away]), ...bye])];
  const seed = seeds(G, [...byes(G), ...field]);
  // The next round's matchups aren't posted yet: whoever is still in has reached it.
  if (!cur.length) { field = [...new Set([...(r.prev || []).flatMap((g) => (winner(g) ? [winner(g)] : [g.home, g.away])), ...(r.i === 1 ? byes(G) : [])])]; }
  const P = cur.length ? reach(cur, bye, seed, rate, r.i) : Object.fromEntries(field.map((t) => [t, [0, 0, 0, 0].map((_, q) => (q < r.i ? 0 : q === r.i ? 1 : 0.5 ** (q - r.i)))]));
  const by = {}; for (const g of cur) { const hi = g.total != null && g.spread != null ? (g.total + g.spread) / 2 : null; by[g.home] = [g, true, hi, hi == null ? null : g.total - hi]; by[g.away] = [g, false, hi == null ? null : g.total - hi, hi]; }
  const PL = m.get("players", {}), I = m.get("inj", {}), F = m.get("po:form", {}), PR = r.week ? m.get("props:" + r.week, {}) : {}, wild = (m.wild = []), lastWk = Math.max(18, ...(r.prev || []).map((g) => g.week)), out = [];
  const names = new Set(Object.values(PL).map((d) => nameKey(d[0]))), fs = {}, spare = {}; for (const k of Object.keys(F)) { const [n, pos] = k.split("|"); if (!names.has(n)) (fs[pos] ||= []).push(n); } for (const [g, v] of Object.entries(PR)) spare[g] = Object.keys(v.p).filter((n) => !names.has(n) && Object.keys(v.p[n]).length > 1);
  for (const [id, [name, pos, tm]] of Object.entries(PL)) {
    if (!P[tm]) continue; const x = by[tm], k = nameKey(name), st = I[id]?.[0] || "", long = st === "IR" || st === "SUS", isOut = long || st === "O" || st === "D", side = (rate[tm] || 0) / 2; let form = null, second = null, load = 0, base, now_ = { proj: 0, basis: "" }, own = null, lines = null;
    if (pos === "DEF") { base = Math.max(0, W.def[0] + W.def[1] * (22.5 - side)); if (x) now_ = project({ pos, oimp: x[3] ?? 22.5 - side }, W); }
    else {
      const f = F[`${k}|${pos}`] || F[`${findName(k, {}, fs[pos] || [])}|${pos}`]; lines = x && PR[x[0].id]?.p; own = lines && lines[findName(k, lines, spare[x[0].id])]; if (f && f[2] >= lastWk - 4) { second = form = f[0]; load = f[4] || 0; } if (second == null && !own) continue;
      /* bench players still fill spots late */ const bench = second == null ? 0 : 0.5 * second; base = project({ pos, imp: 22.5 + side, second }, W).proj ?? bench;
      if (x) now_ = project({ pos, imp: x[2] ?? 22.5 + side, second, stats: expectedStats(own) }, W, SCORING); if (x && now_.proj == null) now_.proj = bench; if (base < 1.5 && !(now_.proj >= 1.5)) continue;
    }
    let proj = now_.proj ?? 0, noLine = false; const full = lines && Object.values(lines).filter((v) => Object.keys(v).length > 1).length >= 8; if (pos !== "DEF" && full && now_.props == null && (second ?? 0) >= 8) { const n = own ? Object.keys(own).length : 0; noLine = !n; proj *= n ? 0.5 : 0.2; }
    if (proj > 45 || base > 45) { wild.push(name); continue; }      // no player has ever been worth this much
    if (isOut) proj = 0; if (long) base = 0; else if (isOut || noLine) base *= 0.6; const rd = (v) => Math.round(v * 100) / 100;
    out.push({ load, id, name, pos, team: tm, opp: x ? (x[1] ? x[0].away : x[0].home) : "", home: !!x?.[1], kick: x?.[0].kick || null, proj: rd(proj), base: rd(base), form, props: now_.props ?? null, inj: st, note: I[id]?.[1] || "", out: isOut, noLine, lined: !!lines, imp: x ? (pos === "DEF" ? x[3] : x[2]) : null, key: pos === "DEF" ? `${tm}|DEF` : `${k}|${pos}` });
  }
  // One quarterback per team: the one with a passing line, else the healthy one who has produced the most lately. Backups can't fill the spot.
  const qb = {}; for (const p of out) if (p.pos === "QB" && !p.out) { const v = (p.props != null ? 1e4 : 0) + p.load; if (!qb[p.team] || v > qb[p.team][0]) qb[p.team] = [v, p.id]; }
  for (let i = out.length - 1; i >= 0; i--) { const p = out[i]; if (p.pos === "QB" && qb[p.team]?.[1] !== p.id) { if (p.out) continue; out.splice(i, 1); } } for (const p of out) delete p.load;
  out.sort((a, b) => b.proj - a.proj || b.base - a.base);
  const d = { round: r.name, i: r.i, week: r.week || null, lock: r.week ? Math.min(...m.games(r.week).map((g) => g.kick)) : null, games: cur, teams: field.map((t) => ({ team: t, seed: seed[t], rate: rd2(rate[t]), P: (P[t] || [0, 0, 0, 0]).map(rd2), bye: bye.includes(t) })).sort((a, b) => b.P[3] - a.P[3]), players: out }; m.put("po:now", d); if (d.week) m.keep(d.week, out, now, row, d.lock); return d;
}
const row = (p) => ({ n: p.name, pos: p.pos, t: p.team, kick: p.kick, proj: p.proj, base: p.base, form: p.form, props: p.props, imp: p.imp, inj: p.inj, out: p.out, noLine: p.noLine });      // what gets kept with the time of its inputs
const rd2 = (v) => Math.round((v || 0) * 1000) / 1000;

export async function view(m) {
  if (m.age("po:now") > 3 * HOUR && m.get("games", []).some((g) => g.type === "WC")) { while (m.busy) await m.busy; m.busy = pull(m, false).finally(() => (m.busy = null)); await m.busy; }
  const G = m.get("games", []), now = m.now(), r = round(G, now), d = m.get("po:now"), saved = m.get("po:saved", {}), pts = m.get("po:pts", {}), wk = Object.fromEntries(ROUNDS.map((n) => [n, G.find((g) => g.type === n)?.week]));
  for (const [n, s] of Object.entries(saved)) for (const p of s.players) p.pts = pts[wk[n]]?.[p.key] ?? null;
  const base = { version: VERSION, now, saved, feeds: m.get("feeds", {}), credits: m.get("credits") };
  if (!r) return { ...base, waiting: true }; if (r.over) return { ...base, over: true }; if (!d || d.round !== r.name) return { ...base, waiting: true, round: r.name };
  const have = d.week ? Object.keys(m.get("props:" + d.week, {})).length : 0, left = d.lock ? d.lock - now : null; return { ...base, ...d, locked: left != null && left <= 0, propsReady: have, propsCost: left > 0 && left < 36 * HOUR ? 6 * d.games.filter((g) => !m.get("props:" + d.week, {})[g.id]).length : 0, at: now - m.age("po:now") };
}
/** Remember the lineup you entered, so those players count as used from then on. */
export function save(m, { round: name, ids = [] }) {
  const d = m.get("po:now"), saved = m.get("po:saved", {}); ids = ids.map(String); if (!ROUNDS.includes(name)) throw new Error("Unknown round."); if (!d || d.round !== name) throw new Error("That round isn't open.");
  const earlier = new Set(ROUNDS.slice(0, d.i).flatMap((r) => (saved[r]?.players || []).map((p) => p.id))), T = ids.map((i) => d.players.find((p) => p.id === i)); if (T.some((p) => !p) || new Set(ids).size !== ids.length) throw new Error("One of those players isn't available this round.");
  const n = { QB: 0, RB: 0, WR: 0, TE: 0, DEF: 0 }; for (const p of T) { n[p.pos]++; if (earlier.has(p.id)) throw new Error(`You already used ${p.name}.`); } if (Object.keys(n).some((k) => n[k] > LIMIT[k]) || Math.max(0, n.RB - 2) + Math.max(0, n.WR - 3) + Math.max(0, n.TE - 1) > 1) throw new Error("That isn't a legal set of positions.");
  if (T.length) saved[name] = { at: m.now(), players: T.map((p) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team, proj: p.proj, key: p.key })) }; else delete saved[name]; m.put("po:saved", saved); if (T.length && d.week) m.freeze(d.week, "challenge", ids, d.players, m.now(), row); return view(m);
}
async function alerts(m) {
  const d = m.get("po:now"), s = m.get("po:saved", {})[d?.round]; if (!s || !d.lock || !m.get("subs", []).length) return; const left = d.lock - m.now(); if (left <= 0 || left > DAY) return;
  const told = m.get("po:told:" + d.round, {}), bad = s.players.map((p) => d.players.find((q) => q.id === p.id)).filter((p) => p && (p.out || p.noLine) && !told[p.id]); if (!bad.length) return;
  for (const p of bad) if (await m.push({ title: `Playoff Challenge: ${p.name} ${p.out ? "is out" : "has no betting line"}`, body: "Lineups lock at the first kickoff. Tap to see the new plan.", url: "/#challenge" })) { told[p.id] = 1; m.put("po:told:" + d.round, told); }
}
