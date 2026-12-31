// The model's memory and schedule. One object holds everything: feeds, projections, history, alerts.
import { DurableObject } from "cloudflare:workers";
import { FULLTEAM, early, espnPoints, statPoints, bestLineups, expectedStats, findName, nameKey, normCdf, parseProps, playerSD, project, team, chalk, guessHidden, VERSION, WAIT } from "../web/engine.js";
import W from "../web/weights.js";
import SEED from "./seed.js";
import { newKeys, send } from "./push.js";
import * as PO from "./challenge.js";
import * as CK from "./checks.js";
import EARLY from "../web/early.js"; import { bracket, chance as odds, setup, usual } from "../web/h2h.js"; import { habits, usesSolver } from "../web/habits.js"; import { better, look, sinceSent, words } from "./nudge.js";

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR, POS = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", Def: "DEF", DEF: "DEF" };
const PROPS = "player_pass_yds,player_pass_tds,player_rush_yds,player_receptions,player_reception_yds,player_anytime_td", COST = 6, KEEP = 30;
const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]), num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; }, pad = (x) => ("0000" + String(x).replace(/\D/g, "")).slice(-4);
const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
const et = (t) => { const o = Object.fromEntries(ET.formatToParts(new Date(t)).map((p) => [p.type, p.value])); return { date: `${o.year}-${o.month}-${o.day}`, hour: Number(o.hour), day: o.weekday, min: Number(o.hour) * 60 + Number(o.minute) }; };
function etToUtc(date, time) { const g = Date.parse(`${date}T${time}:00Z`); for (const h of [5, 4]) { const t = g + h * HOUR, e = et(t); if (e.date === date && e.min === Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) return t; } return g + 5 * HOUR; }
const w16 = (m) => m.now() - m.age("live:" + m.week()) || 0;
const ROW = (p) => ({ n: p.name, pos: p.pos, t: p.team, sal: p.sal, proj: p.out ? 0 : p.proj, fp: p.fp, mfl: p.mfl, basis: p.basis, props: p.props, second: p.second, out: p.out, rank: p.rank, imp: p.imp, oimp: p.oimp, inj: p.inj, stat: p.stat ?? undefined, by: p.stat != null ? p.by : undefined });
const status = (s) => { s = String(s || "").trim().toUpperCase(); if (!s) return ""; if (s[0] === "Q") return "Q"; if (/^(PROB|ACTIVE|FULL|HEALTHY|CLEARED|NONE)/.test(s)) return ""; if (s[0] === "D") return "D"; if (s.startsWith("IR")) return "IR"; if (s.startsWith("SUS")) return "SUS"; return "O"; };
const ml = (v) => { v = Number(v); return v ? (v < 0 ? -v / (-v + 100) : 100 / (v + 100)) : null; };
function csv(text, keep) {
  const out = []; let row = [], f = "", q = false, head = null;
  const end = () => { row.push(f); f = ""; if (!head) head = row; else { const o = {}; head.forEach((h, i) => (o[h] = row[i])); if (keep(o)) out.push(o); } row = []; };
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { f += c; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; } else if (c === "\n") end(); else if (c !== "\r") f += c; }
  if (f || row.length) end(); return out;
}

/** Which games' prop lines to buy now. Lines help only near kickoff, so: an hour before the first game of each
 *  game day, for that day's games (plus Monday's on Sunday). A morning game is bought on its own. */
/** Lines from the day before are bought again (never on Monday: the lineup is set by then). By hand, anything over 3 hours old is. */
export function propsDue(games, have, now, force = false) {
  const old = (g) => { const h = now - (have[g.id]?.at ?? 0); return force ? h > 3 * HOUR : h > 12 * HOUR && et(now).day !== "Mon"; };
  const open = games.filter((g) => g.kick > now && !g.off && (!have[g.id] || old(g))).sort((a, b) => a.kick - b.kick); if (!open.length) return [];
  const first = open[0], d = et(first.kick); if (first.kick - now > (force ? 36 * HOUR : 65 * MIN)) return [];
  return open.filter((g) => { const e = et(g.kick); if (d.hour < 12) return g.kick - first.kick <= 3 * HOUR; return e.date === d.date || (d.day === "Sun" && e.day === "Mon" && g.kick - first.kick < 36 * HOUR); });
}

export class Model extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql; this.skew = env.CLOCK ? Date.parse(env.CLOCK) - Date.now() : 0; this.busy = null;
    this.sql.exec("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT, at INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS proj(week INTEGER, id TEXT, d TEXT, at INTEGER, PRIMARY KEY(week,id))");       // last projection before each player's kickoff
    // What the model knew, and when. Rows are only ever added: every projection that changed, and the time of every input behind it.
    this.sql.exec("CREATE TABLE IF NOT EXISTS run(week INTEGER, at INTEGER, src TEXT, PRIMARY KEY(week,at))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS hist(week INTEGER, id TEXT, at INTEGER, d TEXT)"); this.sql.exec("CREATE INDEX IF NOT EXISTS hist_i ON hist(week,id,at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS frozen(week INTEGER, at INTEGER, kind TEXT, d TEXT)");      // the whole pool as it stood when a lineup or picks were sent
    this.sql.exec("CREATE TABLE IF NOT EXISTS sent(week INTEGER, at INTEGER, kind TEXT, d TEXT, ok INTEGER, reply TEXT)");
  }
  now() { return Date.now() + this.skew; }
  get(k, d = null) { const r = this.sql.exec("SELECT v FROM kv WHERE k=?", k).toArray()[0]; return r ? JSON.parse(r.v) : d; }
  put(k, v) { this.sql.exec("INSERT OR REPLACE INTO kv VALUES(?,?,?)", k, JSON.stringify(v), this.now()); }
  age(k) { const r = this.sql.exec("SELECT at FROM kv WHERE k=?", k).toArray()[0]; return r ? this.now() - r.at : Infinity; }
  /** Weeks turn over Tuesday at 5 am, unless a postponed game is still to be played. */
  week() { const t = this.now() - Date.parse(this.env.SEASON_START + "T10:00:00Z"), w = Math.max(1, Math.floor(t / (7 * DAY)) + 1); return w > 1 && t % (7 * DAY) < 2 * DAY && this.games(w - 1).some((g) => !g.off && g.kick > this.now() - 4 * HOUR) ? w - 1 : w; }
  get me() { return pad(this.env.MFL_FRANCHISE); }

  /** For the outside monitor: is the clock running, and is anything wrong close to kickoff? Says nothing about players or lineups. */
  health() {
    const now = this.now(), w = this.week(), next = this.games(w).find((g) => g.kick > now && !g.off), near = !!next && next.kick - now < 3 * HOUR, age = Math.min(this.age("tick"), this.age("po:tick")), late = age > (near ? 30 * MIN : 7 * HOUR), bad = Object.values(this.get("feeds", {})).filter((f) => !f.ok && !f.wait && now - (f.tried || 0) < HOUR).length;
    return { ok: !late && !(near && bad), version: VERSION, minutes: Number.isFinite(age) ? Math.round(age / MIN) : null, near, failed: bad };
  }

  /* ---------- sign-in throttle ---------- */
  /** Counts the try before the passcode is checked, so a burst of parallel guesses can't slip through. */
  /** Ten tries per connection, so a stranger's wrong guesses can't lock Joel out, and 50 in all, so many connections can't guess freely. */
  mayTry(ip = "") { const t = this.get("tries", []).filter((x) => Array.isArray(x) && x[0] > Date.now() - 15 * MIN); if (t.length >= 50 || t.filter((x) => x[1] === ip).length >= 10) return false; this.put("tries", [...t, [Date.now(), ip]]); return true; }
  signedIn(ip = "") { this.put("tries", this.get("tries", []).filter((x) => x[1] !== ip)); }

  /* ---------- outside world. Keys are added here and never appear in errors, logs or replies. ---------- */
  async get_(url, what, headers = {}) {
    let r; try { r = await fetch(url, { headers: { "User-Agent": this.env.MFL_UA, ...headers }, signal: AbortSignal.timeout(25000) }); } catch { throw new Error(`${what} didn't answer`); }
    if (!r.ok) { const code = what === "Odds feed" ? CK.oddsError(await r.text().catch(() => "")) : ""; throw new Error(code || `${what} answered ${r.status}`); } return r;
  }
  /** A public file from GitHub, or null when it hasn't changed since we last used it. */
  async raw(path, what, tag, base = this.env.RAW_BASE) {
    const old = this.age(tag) < 12 * HOUR ? this.get(tag) : null, r = await fetch(base + path, { headers: old ? { "If-None-Match": old } : {}, signal: AbortSignal.timeout(25000) }).catch(() => { throw new Error(`${what} didn't answer`); });
    if (r.status === 304) return null; if (!r.ok) throw new Error(`${what} answered ${r.status}`); return { text: await r.text(), done: () => { const e = r.headers.get("etag"); if (e) this.put(tag, e); } };
  }
  async mfl(type, extra = {}, open = false) {
    const e = this.env, base = open ? e.MFL_API_BASE : e.MFL_BASE; if (!open && !e.MFL_APIKEY) throw new Error("MFL_APIKEY isn't set yet");
    const q = new URLSearchParams({ TYPE: type, JSON: "1", ...(open ? {} : { L: e.MFL_LEAGUE, APIKEY: e.MFL_APIKEY }), ...extra }), j = await (await this.get_(`${base}/${e.MFL_YEAR}/export?${q}`, "MFL " + type)).json().catch(() => { throw new Error(`MFL ${type} sent something unreadable`); });
    if (j.error) throw new Error(`MFL ${type}: ${String(j.error.$t || j.error).slice(0, 120)}`); return j;
  }
  async post(body) {
    const e = this.env; if (!e.MFL_APIKEY) throw new Error("MFL_APIKEY isn't set yet");
    let r; try { r = await fetch(`${e.MFL_BASE}/${e.MFL_YEAR}/import`, { method: "POST", headers: { "User-Agent": e.MFL_UA, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...body, L: e.MFL_LEAGUE, FRANCHISE_ID: this.me, APIKEY: e.MFL_APIKEY }), signal: AbortSignal.timeout(25000) }); }
    catch { return { ok: false, text: "MFL didn't answer. It may still have saved, so check before sending again." }; }
    const t = await r.text(), ok = /<status>\s*OK|"OK"/i.test(t);
    return { ok, text: ok ? "OK" : t.replace(/&lt;br\/&gt;|<[^>]+>|&lt;|&gt;/g, " ").replaceAll(e.MFL_APIKEY, "").replace(/\s+/g, " ").trim().slice(0, 220) || `MFL answered ${r.status}` };
  }
  async feed(name, fn) { const f = this.get("feeds", {}); try { const note = (await fn()) || ""; f[name] = { ok: true, at: this.now(), note, src: this.get("src:" + name)?.[1] ?? null }; } catch (e) { f[name] = { ...(f[name] || {}), ok: false, tried: this.now(), note: String(e.message || e).slice(0, 400), wait: WAIT.test(String(e.message || e)) }; } const g = this.get("feeds", {}); g[name] = f[name]; this.put("feeds", g); }

  /** Remember when a source's contents last changed, which isn't the same as when it was last checked. */
  mark(name, v) { const h = CK.print(v), o = this.get("src:" + name); if (o?.[0] !== h) this.put("src:" + name, [h, this.now()]); }

  /** Projected stats from Sleeper and ESPN, for games whose lines aren't in yet. Extras, not a need: with one down the other is used alone, and with both down those players fall back to rankings and Vegas. */
  async loadStats(w) {
    const sl = await this.sleeper(w).catch(() => null), es = await this.espn(w).catch(() => null), many = (o) => Object.values(o || {}).filter((v) => v >= 6).length, ok = (o) => many(o) >= 80 && many(o) <= 260;
    if (ok(sl)) this.put("stats:" + w, sl); else if (this.age("stats:" + w) > DAY) this.put("stats:" + w, {});
    const S = this.get("stats:" + w, {}), odd = ok(es) && CK.disagree(es, S);      // a wrong week or a changed feed shows up as two sources that don't resemble each other
    if (ok(es) && !odd) this.put("espn:" + w, es); else if (odd || this.age("espn:" + w) > DAY) this.put("espn:" + w, {});
    const E = this.get("espn:" + w, {}), a = many(S), b = many(E), why = odd ? "ESPN's numbers don't look right, so they're left out" : "ESPN isn't available right now";
    if (a && b) return `Sleeper and ESPN averaged (${a} and ${b} players projected for 6 or more), used until their betting lines are in${ok(sl) && ok(es) ? "" : `. ${ok(sl) ? "ESPN" : "Sleeper"} didn't answer just now, so its last good numbers are in use`}`;
    if (a) return `Sleeper only, ${a} players projected for 6 or more. ${why}`; if (b) return `ESPN only, ${b} players projected for 6 or more. Sleeper isn't available right now`;
    return "not available right now, so players without lines use rankings and Vegas";
  }
  async sleeper(w) {
    const r = await fetch(`${this.env.STATS_BASE}/projections/nfl/${this.env.MFL_YEAR}/${w}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE`, { headers: { Accept: "application/json", "User-Agent": "npffl-model" }, signal: AbortSignal.timeout(20000) }), L = r.ok ? await r.json() : null;
    const o = {}, near = this.games(w), lo = near[0].kick - 2 * DAY, hi = near.at(-1).kick + 2 * DAY;
    if (Array.isArray(L)) for (const x of L) { const p = x?.player, pos = p?.position === "FB" ? "RB" : p?.position, at = Date.parse(x?.date || ""); if (!["QB", "RB", "WR", "TE"].includes(pos) || !(at > lo - DAY && at < hi)) continue; const v = statPoints(pos, x.stats || {}), k = `${nameKey(`${p.first_name} ${p.last_name}`)}|${pos}`; if (v > 0 && v < 40 && !(o[k] > v)) o[k] = Math.round(v * 100) / 100; }
    return o;
  }
  /** The top 300 by projection, 100 at a time because ESPN's replies are large. All three pages or nothing. */
  async espn(w) {
    const Y = Number(this.env.MFL_YEAR), o = {};
    for (const offset of [0, 100, 200]) {
      const filter = { players: { limit: 100, offset, filterSlotIds: { value: [0, 2, 4, 6] }, sortAppliedStatTotal: { sortAsc: false, sortPriority: 1, value: `11${Y}${w}` }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [`11${Y}${w}`] }, filterRanksForScoringPeriodIds: { value: [w] }, filterRanksForRankTypes: { value: ["STANDARD"] }, filterRanksForSlotIds: { value: [0] } } };
      const r = await fetch(`${this.env.ESPN_BASE}/apis/v3/games/ffl/seasons/${Y}/segments/0/leaguedefaults/3?scoringPeriodId=${w}&view=kona_player_info`, { headers: { Accept: "application/json", "User-Agent": "npffl-model", "X-Fantasy-Filter": JSON.stringify(filter) }, signal: AbortSignal.timeout(20000) }); if (!r.ok) return null;
      Object.assign(o, espnPoints(await r.json(), Y, w));
    }
    return o;
  }

  async loadGames() {
    const y = String(this.env.MFL_YEAR), note = () => `${this.games(this.week()).filter((g) => g.total != null && g.spread != null).length} of ${this.games(this.week()).length} games with lines this week`, f = await this.raw("/nflverse/nfldata/master/data/games.csv", "NFL schedule", "tag:games:" + y); if (!f) return note();
    const at = f.text.indexOf(`\n${y}_`), rows = at < 0 ? [] : csv(f.text.slice(0, f.text.indexOf("\n")) + f.text.slice(at), (r) => r.season === y);
    const reg = rows.filter((r) => r.season_type === "REG" || r.game_type === "REG").length; if (reg < 270) throw new Error(`NFL schedule came back short: ${reg} of 272 games`); const had = Object.fromEntries(this.get("games", []).map((g) => [`${g.week}|${g.id}`, g])), odd = [], now = this.now();
    const G = rows.map((r) => {
      const h = team(r.home_team), a = team(r.away_team), n = (x) => (x === "" || x === "NA" || x == null ? null : Number(x)), sp = n(r.spread_line), tot = n(r.total_line), H = ml(r.home_moneyline), A = ml(r.away_moneyline);
      const kick = etToUtc(r.gameday, /^\d\d:\d\d$/.test(r.gametime) ? r.gametime : "13:00"), old = had[`${r.week}|${a},${h}`], pm = H && A ? H / (H + A) : null, bad = CK.odds(sp, tot, pm);
      if (bad && kick > now) { odd.push(`${a} at ${h} (${bad})`); if (old) return { ...old, kick }; return { id: `${a},${h}`, week: Number(r.week), type: r.game_type, home: h, away: a, kick, spread: null, total: null, hs: null, as: null, neutral: r.location === "Neutral", roof: r.roof, wind: null, ph: pm ?? 0.5 }; }
      return { id: `${a},${h}`, week: Number(r.week), type: r.game_type, home: h, away: a, kick, spread: sp, total: tot, hs: n(r.home_score), as: n(r.away_score), neutral: r.location === "Neutral", roof: r.roof, wind: n(r.wind), ph: H && A ? H / (H + A) : sp != null ? normCdf(sp / 13.86) : 0.5 };
    });
    const gone = this.games(this.week()).filter((g) => !G.some((x) => x.week === g.week && x.id === g.id)); if (gone.length) throw new Error(`the schedule file is missing ${gone.map(CK.vs).join(", ")}`);
    this.put("games", G); this.mark("Schedule and betting lines", f.text); if (odd.length) throw new Error(`impossible numbers for ${odd.slice(0, 4).join(", ")}, so the last good ones stay`); f.done(); return note();
  }
  games(w) { return this.get("games", []).filter((g) => g.week === w).sort((a, b) => a.kick - b.kick || (a.id < b.id ? -1 : 1)); }
  async loadPlayers() {
    const j = await this.mfl("players", {}, true), out = {}; for (const p of list(j.players?.player)) if (POS[p.position] && !(out[pad5(p.id)] && !CK.CODES.includes(p.team))) { const [l, f] = String(p.name).split(", "); out[pad5(p.id)] = [f ? `${f} ${l}` : l, POS[p.position], p.team]; }
    const bad = Object.keys(out).length < 300 ? "MFL player list came back short" : CK.roster(out), old = Object.keys(this.get("players", {})).length; if (bad && old) throw new Error(bad);
    const S = this.get("sal:" + this.week(), {}), was = this.get("players", {}), lost = Object.keys(S).filter((i) => !out[i] && was[i]); for (const i of lost) out[i] = was[i];      // a priced player MFL's list forgot
    this.put("players", out); this.mark("Player list", out); const big = lost.filter((i) => S[i] >= 7000); if (big.length) throw new Error(`MFL's player list is missing ${big.map((i) => was[i][0]).slice(0, 4).join(", ")}, so his last entry stays`); if (bad) throw new Error(bad); return `${Object.keys(out).length} players on 32 teams`;
  }
  async loadSalaries(w) {
    const pl = list((await this.mfl("contestPlayers", { W: w, F: this.me })).contest_players?.player); if (!pl.length) throw new Error(`no week ${w} salaries on MFL yet`);
    const k = Object.keys(pl[0]).find((x) => /salar/i.test(x) || /^(cost|price)$/i.test(x)); if (!k) throw new Error("MFL salary field not found");
    const S = { ...(SEED[`${this.env.MFL_YEAR}-${w}`] || {}), ...this.get("sal:" + w, {}) }; let n = 0, odd = 0; const V = pl.map((p) => [pad5(p.id), Number(String(p[k]).replace(/[$,]/g, ""))]).filter((x) => x[1] > 0), g = this.games(w), bad = CK.salaries(V.map((x) => x[1]), !!g.length && g[0].kick > this.now()); if (bad) throw new Error(bad);
    if (CK.repeat(Object.fromEntries(V), this.get("sal:" + (w - 1)))) throw new Error(`no week ${w} salaries on MFL yet (it's still showing week ${w - 1}'s)`);
    for (const [id, v] of V) if (v >= 2000 && v <= 15000) { S[id] = v; n++; } else odd++;   // MFL drops players at kickoff; the saved price stays
    this.put("sal:" + w, S); this.mark("Salaries", V); return `${n} salaries${odd ? `, ${odd} skipped for an impossible price` : ""}`;
  }
  async loadInjuries() { const o = {}; for (const p of list((await this.mfl("injuries", {}, true)).injuries?.injury)) o[pad5(p.id)] = [status(p.status), String(p.details || "").slice(0, 60)];
    const n = Object.keys(o).length, w = this.week(), was = this.get("injN"), next = this.games(w).find((g) => g.kick > this.now()), bad = CK.injuries(n, was?.[0] === w ? was[1] : 0, !!next && next.kick - this.now() < 36 * HOUR), low = this.get("injLow");
    if (bad && (n < 20 || !low || Math.abs(low[0] - n) > 5 || this.now() - low[1] < 90 * MIN)) { if (!low || Math.abs(low[0] - n) > 5) this.put("injLow", [n, this.now()]); throw new Error(bad); } if (low) this.put("injLow", null);      // a list that stays short for 90 minutes is believed
    this.put("inj", o); this.put("injN", [w, n]); this.mark("Injuries", o); return `${Object.keys(o).length} listed`; }
  async loadRanks(w) {
    const g = this.games(w), lo = g[0].kick - 2 * DAY, hi = g.at(-1).kick + DAY, pg = { qb: "QB", "ppr-rb": "RB", "ppr-wr": "WR", "ppr-te": "TE" };
    const f = await this.raw("/dynastyprocess/data/master/files/fp_latest_weekly.csv", "Expert rankings", "tag:rank:" + w); if (!f) return this.get("feeds", {})["Expert rankings"]?.note;
    const rows = csv(f.text, (r) => pg[r.page]);
    const cur = rows.filter((r) => { const k = Number(r.player_game_kickoff_ts) * 1000; return k > lo && k < hi; });
    if (cur.length < 150) throw new Error("still last week's rankings");
    const S = this.get("sal:" + w, {}), price = {}; for (const [i, p] of Object.entries(this.get("players", {}))) if (S[i]) price[`${nameKey(p[0])}|${p[1]}`] = S[i]; const bad = CK.ranks(cur.map((r) => [pg[r.page], Number(r.ecr), price[`${nameKey(r.player_name)}|${pg[r.page]}`] ?? null])); if (bad) throw new Error(bad);
    const o = {}, now = this.now(); for (const r of cur) if (Number(r.player_game_kickoff_ts) * 1000 > now) (o[`${nameKey(r.player_name)}|${pg[r.page]}`] ||= []).push([Number(r.ecr), Number(r.r2p_pts) || null, team(r.team)]);
    this.put("rank:" + w, { ...this.get("rank:" + w, {}), ...o }); this.mark("Expert rankings", f.text); f.done(); return `scraped ${rows[0].scrape_date}`;
  }
  async loadMflProj(w) { const o = {}; for (const p of list((await this.mfl("projectedScores", { W: w })).projectedScores?.playerScore)) if (num(p.score)) o[pad5(p.id)] = num(p.score);
    const g = this.games(w), bad = CK.mflProj(Object.keys(o).length, Object.keys(this.get("mflp:" + w, {})).length, !!g.length && g[0].kick > this.now()); if (bad) throw new Error(bad); if (CK.repeat(o, this.get("mflp:" + (w - 1)))) throw new Error(`no MFL projections yet for week ${w} (it's still showing week ${w - 1}'s)`); this.put("mflp:" + w, o); this.mark("MFL projections", o); return `${Object.keys(o).length} players`; }
  async loadProps(w, due) {
    const e = this.env, key = encodeURIComponent((e.ODDS_KEY || "").trim()); if (!key) throw new Error("ODDS_KEY isn't set yet"); const base = `${e.ODDS_BASE}/v4/sports/americanfootball_nfl`, er = await this.get_(`${base}/events?apiKey=${key}&dateFormat=iso`, "Odds feed"), evs = await er.json().catch(() => null); let n = 0; if (!Array.isArray(evs)) throw new Error("the odds feed sent an unexpected reply"); const miss = [], want = due.length;
    // The events list is free and reports the balance. A balance saved last month says nothing: credits reset on the 1st.
    const h = er.headers.get("x-requests-remaining"), month = et(this.now()).date.slice(0, 7); if (h != null) this.put("credits", Number(h)); else if (this.get("creditMonth") !== month) this.put("credits", null); this.put("creditMonth", month); this.put("oddsKey", 1);
    if (!due.length) { const c = this.get("credits"); if (c != null && c < KEEP + COST) throw new Error(`the key works, but only ${c} credits are left until the 1st`); return `the key works${c != null ? `, ${c} credits left` : ""}. Lines are bought about an hour before kickoff`; }      // the free daily check
    const left = this.get("credits"), can = left == null ? due.length : Math.max(0, Math.floor((left - KEEP) / COST)); if (!can) throw new Error(`skipped ${want} games to protect credits (${left} left)`);
    const short = due.length - can, all = due; if (short > 0) due = [...due].sort((a, b) => (b.total || 0) - (a.total || 0)).slice(0, can); const cut = all.filter((g) => !due.includes(g)).map(CK.vs);      // not enough for every game: buy the highest-scoring ones
    for (const g of due) {
      const ev = evs.find((x) => { const t = [FULLTEAM[x.home_team], FULLTEAM[x.away_team]]; return t.includes(g.home) && t.includes(g.away) && Math.abs(Date.parse(x.commence_time) - g.kick) < DAY; }); if (!ev) { miss.push(`${CK.vs(g)} (not in the odds feed)`); continue; }
      const t = Date.parse(ev.commence_time); if (Math.min(t, g.kick) <= this.now()) { miss.push(`${CK.vs(g)} (already started)`); continue; }      // lines from a game in progress know too much
      if (Math.abs(t - g.kick) > 15 * MIN) miss.push(`${CK.vs(g)} (bought, but the odds feed has kickoff ${Math.round(Math.abs(t - g.kick) / MIN)} minutes ${t > g.kick ? "later" : "earlier"})`);
      try {
        const r = await this.get_(`${base}/events/${ev.id}/odds?apiKey=${key}&bookmakers=draftkings,fanduel,betmgm,williamhill_us,betrivers,espnbet&markets=${PROPS}&oddsFormat=american`, "Odds feed"), c = r.headers.get("x-requests-remaining"); if (c != null) this.put("credits", Number(c));
        const L = CK.lines(await r.json().catch(() => null), this.now()), P = this.get("props:" + w, {}); if (L.bad) { miss.push(`${CK.vs(g)} (${L.bad})`); continue; } const p = parseProps(L.ev), late = g.kick - this.now() < 25 * MIN; if (Object.keys(p).length && !CK.ready(p) && !late) { miss.push(`${CK.vs(g)} (only some lines are posted, so it will try again)`); continue; }
        if (Object.keys(p).length) { P[g.id] = { at: this.now(), p: Object.fromEntries(Object.entries(p).map(([k, v]) => [nameKey(k), v])) }; this.put("props:" + w, P); n++; } else miss.push(`${CK.vs(g)} (lines not posted)`);
      } catch (x) { miss.push(`${CK.vs(g)} (${x.message})`); }
    }
    if (n) this.put("src:Player props", ["", this.now()]);
    const soon = due[0] && Math.min(...due.map((g) => g.kick)) - this.now() < 45 * MIN; if (!n && miss.every((x) => x.endsWith("(lines not posted)"))) throw new Error(`${soon ? "still no" : "no prop"} lines posted${soon ? "" : " yet"} for ${want} game${want > 1 ? "s" : ""}`);
    const note = `${n} of ${want} games bought, ${this.get("credits") ?? "?"} credits left${cut.length ? `. Skipped to protect credits: ${cut.join(", ")}` : ""}`; if (miss.length) throw new Error(`${note}. Check ${miss.join(", ")}`); return note;
  }
  /** Your own starters on MFL. The reply lists every team; the others are dropped here, unread. */
  /** Joel's own lineup. MFL's results feed is empty until games start, so ask live scoring next, then use the last lineup he sent from here. Only his own team is ever read. */
  async loadMine(w) {
    const starters = (o) => { const L = list(o?.players?.player || o?.player).filter((p) => !p.status || p.status === "starter").map((p) => pad5(p.id)); return L.length ? L : String(o?.starters || "").split(",").filter(Boolean).map(pad5); }, set = (ids, from, note) => { this.put("mine:" + w, ids); this.put("mineFrom:" + w, from); return note; };
    const s = starters(own(await this.mfl("weeklyResults", { W: w }), "weeklyResults", this.me)); if (s.length) return set(s, "mfl", `${s.length} starters on MFL`);
    let l = null, n = 0; try { l = own(await this.mfl("liveScoring", { W: w, DETAILS: "1" }), "liveScoring", this.me); n = num(l?.playersYetToPlay) + num(l?.playersCurrentlyPlaying); } catch { }
    const t = starters(l); if (t.length === 9) return set(t, "mfl", "9 starters on MFL");
    const had = this.get("mine:" + w, []), row = this.sql.exec("SELECT d FROM sent WHERE week=? AND kind='lineup' AND ok=1 ORDER BY at DESC LIMIT 1", w).toArray()[0], last = row ? JSON.parse(row.d) : null;
    if (had.length && this.get("mineFrom:" + w) === "mfl") throw new Error("MFL sent back no lineup for you, so the last one it showed stays");
    if (last) return set(last, "sent", `using the lineup you last sent from here. ${n === 9 ? "MFL shows 9 starters but not their names" : "MFL doesn't show lineups until games start"}`);
    return set([], "", "MFL shows no lineup for you yet. It may not until games start");
  }

  /* ---------- projections ---------- */
  build(w) {
    const now = this.now(), G = this.games(w), S = this.get("sal:" + w, {}), PL = this.get("players", {}), I = this.get("inj", {}), R = this.get("rank:" + w, {}), PR = this.get("props:" + w, {}), M = this.get("mflp:" + w, {}), PS = this.get("stats:" + w, {}), ES = this.get("espn:" + w, {}), from = !Object.keys(ES).length ? "sleeper" : Object.keys(PS).length ? "both" : "espn", by = {};
    for (const g of G) { by[g.home] = [g, true]; by[g.away] = [g, false]; }
    const out = [], keys = new Set(Object.keys(S).map((i) => PL[i] && nameKey(PL[i][0]))), spare = {}, rspare = Object.keys(R).map((x) => x.split("|")).filter(([n]) => !keys.has(n));
    for (const [g, v] of Object.entries(PR)) spare[g] = Object.keys(v.p).filter((n) => !keys.has(n) && Object.keys(v.p[n]).length > 1);
    for (const [id, sal] of Object.entries(S)) {
      const d = PL[id]; if (!d) continue; const [name, pos, tm] = d, x = by[tm]; if (!x) continue; const [g, home] = x, k = nameKey(name);
      const hi = g.total != null && g.spread != null ? (g.total + g.spread) / 2 : null, ai = hi == null ? null : g.total - hi, rk = R[`${k}|${pos}`] ? k : findName(k, {}, rspare.filter((x) => x[1] === pos).map((x) => x[0])), c = R[`${rk}|${pos}`] || [], r = c.find((q) => q[2] === tm) || (c.length === 1 && rk === k ? c[0] : null), lines = PR[g.id] && !(PR[g.id].at >= g.kick) ? PR[g.id].p : undefined, own = lines && lines[findName(k, lines, spare[g.id])], st = g.off ? "PP" : I[id]?.[0] || "";
      const p = { id, name, pos, team: tm, opp: home ? g.away : g.home, home, game: g.id, kick: g.kick, sal, imp: home ? hi : ai, oimp: home ? ai : hi, rank: r?.[0] ?? null, fp: r?.[1] ?? null, mfl: M[id] ?? null, inj: st, note: I[id]?.[1] || "", stats: expectedStats(own) };
      Object.assign(p, project(p, W)); p.lined = !!lines; if (!lines) { const sl = PS[`${k}|${pos}`] ?? null, es = ES[`${k}|${pos}`] ?? null; p.stat = sl != null && es != null ? (sl + es) / 2 : sl ?? es; p.by = [sl, es]; const e = early(p, EARLY[from]); if (e) Object.assign(p, e); }      // until his game's lines are bought
      if (p.proj == null && pos !== "DEF" && !Object.keys(R).length && p.mfl > 0) { p.proj = p.mfl; p.basis = "mfl"; }      // early in the week, before rankings and lines
      // Players ranked for 8+ points with no line of any kind near kickoff, and not already listed out, scored about a fifth of that
      // (21 cases, 2023-26; 16 scored nothing). With one line, about a third (14 cases).
      // Only trust that when the game's lines are properly posted.
      const n = own ? Object.keys(own).length : 0, full = lines && Object.values(lines).filter((x) => Object.keys(x).length > 1).length >= 8, big = pos !== "DEF" && full && p.props == null && (p.second ?? 0) >= 8;
      p.noLine = !!big && n === 0; if (p.proj != null && big && n < 2) p.proj *= n ? 0.5 : 0.2;
      p.out = ["O", "D", "IR", "SUS", "PP"].includes(st); if (CK.high(p)) { p.wild = p.proj; p.proj = null; } if (p.proj != null) p.proj = Math.round(p.proj * 100) / 100; out.push(p);
    }
    const was = new Map(this.sql.exec("SELECT id,d FROM proj WHERE week=?", w).toArray().map((r) => [r.id, r.d]));       // once a game starts, its players keep their last pregame numbers
    for (const p of out) if (p.kick <= now && was.has(p.id)) { const d = JSON.parse(was.get(p.id)); for (const k of ["proj", "fp", "mfl", "basis", "props", "second", "rank", "out"]) if (k in d) p[k] = d[k]; }
    this.bad = CK.projections(out, S, Object.fromEntries([...was].map(([i, d]) => [i, JSON.parse(d).proj])), now);
    out.sort((a, b) => (b.proj ?? -1) - (a.proj ?? -1)); this.put("now:" + w, out);
    this.keep(w, out, now); return out;
  }
  /** The time of every input behind this projection: when each was last checked, and when its contents last changed. */
  inputs(w) {
    const F = this.get("feeds", {}), src = {}; for (const k of ["Schedule and betting lines", "Player list", "Salaries", "Injuries", "Expert rankings", "MFL projections", ...(w > 18 ? ["Recent games"] : [])]) if (F[k]) src[k] = { ok: F[k].ok, checked: F[k].at ?? null, changed: F[k].src ?? null, ...(k === "Expert rankings" || !F[k].ok ? { note: F[k].note } : {}) };
    return { version: VERSION, feeds: src, props: Object.fromEntries(Object.entries(this.get("props:" + w, {})).map(([g, v]) => [g, v.at])), lines: Object.fromEntries(this.games(w).map((g) => [g.id, [g.spread, g.total, g.kick]])) };
  }
  /** Save what changed. `proj` holds the last projection before each player's kickoff; `hist` keeps every earlier one too. */
  keep(w, out, now, row = ROW, lock = CK.mainKick(this.games(w))) {
    const had = new Map(this.sql.exec("SELECT id,d FROM proj WHERE week=?", w).toArray().map((r) => [r.id, r.d])), ch = []; for (const p of out) if ((p.kick ?? Infinity) > now && (p.proj != null || p.mfl != null || p.fp != null)) { const d = JSON.stringify(row(p)); if (had.get(p.id) !== d) ch.push([p.id, d]); }
    this.ctx.storage.transactionSync(() => {
      if (ch.length) this.sql.exec("INSERT OR REPLACE INTO run VALUES(?,?,?)", w, now, JSON.stringify(this.inputs(w)));
      for (const [id, d] of ch) { this.sql.exec("INSERT OR REPLACE INTO proj VALUES(?,?,?,?)", w, id, d, now); this.sql.exec("INSERT INTO hist VALUES(?,?,?,?)", w, id, now, d); }
      if (now < lock) { this.sql.exec("DELETE FROM frozen WHERE week=? AND kind='main'", w); this.freeze(w, "main", null, out, now, row); }      // stops changing at the week's main kickoff, or the Challenge lock
    });
  }
  freeze(w, kind, sent, P, now, row = ROW) { this.sql.exec("INSERT INTO frozen VALUES(?,?,?,?)", w, now, kind, JSON.stringify({ sent, inputs: this.inputs(w), players: P.map((p) => ({ id: p.id, kick: p.kick, noLine: p.noLine, ...row(p) })) })); }

  /* ---------- schedule ---------- */
  async tick() {
    if (this.busy) return this.busy; const w = this.week(); if (w > 18) return (this.busy = (this.get("grade:18") || this.age("try18") < 3 * HOUR ? Promise.resolve() : (this.put("try18", 1), this.settle(18))).then(() => PO.tick(this)).then(() => this.saveSeason(w)).finally(() => (this.busy = null)));
    this.busy = (async () => {
      const now = this.now(), next = this.games(w).find((g) => g.kick > now), near = next && next.kick - now < 2.5 * HOUR, every = near ? 10 * MIN : 3 * HOUR, due = next ? propsDue(this.games(w), this.get("props:" + w, {}), now) : [];
      const retry = this.get("propsTry", 0); if (this.get("ran") !== VERSION || this.age("tick") >= every - MIN || (this.look(w) && this.age("tick") > 4 * MIN) || (due.length && now - retry > 9 * MIN)) { this.put("tick", 1); this.put("ran", VERSION); await this.pull(w, "due"); }
      await this.saveSeason(w);
    })().finally(() => (this.busy = null)); return this.busy;
  }
  async refresh(props) { const w = this.week(); while (this.busy) await this.busy; this.busy = (w > 18 ? PO.pull(this, props) : this.pull(w, props ? "force" : "")).finally(() => (this.busy = null)); await this.busy; return this.state(); }
  async pull(w, props) {
    await this.feed("Schedule and betting lines", () => this.loadGames()); if (!this.games(w).length) return; await this.kicks(w);
    if (this.age("players") > DAY) await this.feed("Player list", () => this.loadPlayers());
    await Promise.all([this.feed("Salaries", () => this.loadSalaries(w)), this.feed("Injuries", () => this.loadInjuries()), this.feed("Expert rankings", () => this.loadRanks(w)), this.feed("MFL projections", () => this.loadMflProj(w)), this.feed("Your MFL lineup", () => this.loadMine(w))]);
    let bought = false; if (props) { const due = propsDue(this.games(w), this.get("props:" + w, {}), this.now(), props === "force"); if (due.length) { bought = true; this.put("propsTry", this.now()); await this.feed("Player props", () => this.loadProps(w, due)); } }
    const f = this.get("feeds", {})["Player props"]; if (!bought && (this.age("oddsKey") > 20 * HOUR || (f && !f.ok && CK.KEY.test(f.note)))) await this.feed("Player props", () => this.loadProps(w, []));      // a dead key should show up days before it's needed, not an hour before
    await this.feed("This week's games", () => { const G = this.games(w), bad = CK.week(G, this.get("sal:" + w, {}), this.get("players", {}), this.now(), this.get("src:Schedule and betting lines")?.[1]); if (bad) throw new Error(bad); return "every team, price, line and kickoff checks out"; });
    if (w >= 16) await this.feed("Playoff opponent", () => this.loadFoe(w)); else if (this.games(w).some((g) => g.kick <= this.now())) await this.live();
    { const have = this.get("props:" + w, {}); if (this.age("statsAt") > 2 * HOUR && this.games(w).some((g) => g.kick > this.now() && !have[g.id])) { this.put("statsAt", 1); await this.feed("Projected stats", () => this.loadStats(w)); } }
    const P = this.build(w); await this.feed("Projections", () => { if (this.bad) throw new Error(this.bad); return `${P.filter((p) => p.proj > 0).length} players, none out of range`; });
    await this.alerts(w, P); await this.watch(w); await this.nudge(w, P);
  }

  /* ---------- playoff opponent ---------- */
  /** Final scores of past weeks, fetched once each: they set the bracket and how much an opponent usually scores. */
  async loadFoe(w) {
    const S = this.get("scores", {}); let n = 0;
    for (let k = 1; k < w; k++) { if (S[k] || this.now() < (this.games(k).at(-1)?.kick ?? Infinity) + 4 * HOUR) continue; const wr = (await this.mfl("weeklyResults", { W: k })).weeklyResults || {}, o = {}; for (const f of [...list(wr.matchup).flatMap((m) => list(m.franchise)), ...list(wr.franchise)]) if (num(f.score) > 0) o[pad(f.id)] = num(f.score); if (Object.keys(o).length < 4) throw new Error(`week ${k} scores aren't final yet`); if (k < w - 1 || this.now() > this.games(k).at(-1).kick + 30 * HOUR) S[k] = o; else this.put("scoresNew", { [k]: o }); this.put("scores", S); n++; }
    await this.live(); const f = this.foe(w); if (!f) throw new Error("no week " + w + " opponent found yet"); return `${f.name}, usually about ${Math.round(f.avg)} points${f.other ? `. MFL's schedule lists ${f.other} instead, but the league's seeding rule decides` : ""}`;
  }
  /** This week's opponent: the league's seeding rule (highest left plays lowest left), else MFL's matchup, which can be a leftover schedule. Only his players who have kicked off are ever included. */
  foe(w) {
    if (w < 16 || w > 18) return null; const S = { ...this.get("scoresNew", {}), ...this.get("scores", {}) }, L = this.get("live:" + w, { T: {}, pairs: [] }), m = L.pairs.find((p) => p.includes(this.me)), b = bracket(S, w).find((p) => p.includes(this.me)), id = (b || m)?.find((x) => x !== this.me), alt = b && m?.find((x) => x !== this.me); if (!id) return null;
    const t = L.T[id], avg = usual(S, id, w); if (avg == null) return null; const mine = Object.fromEntries((L.T[this.me]?.players || []).filter((p) => p.started).map((p) => [p.id, [p.pts, p.left]])), players = (t?.players || []).filter((p) => p.started).map((p) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team, pts: p.pts, left: p.left, proj: p.proj }));
    return { id, name: this.get("names", {})[id] || id, avg, from: b ? "bracket" : "mfl", other: alt && alt !== id ? this.get("names", {})[alt] || alt : null, hid: players.length ? t.toPlay : 9, players, mine, habits: this.habits(id, w) };
  }
  /** How a playoff opponent usually builds a lineup, from finished weeks only. */
  habits(id, w) {
    if (w < 16 || w > 18 || id === this.me) return null; const W = {}; for (let k = 1; k < w; k++) { const L = this.get("lineups:" + k); if (L) W[k] = Object.fromEntries(Object.entries(L).map(([f, t]) => [f, t.ids])); }
    const P = this.get("now:" + w, []), best = {}; if (usesSolver(id)) { const at = this.now() - this.age("now:" + w); if (this.near?.[0] !== at) { const c = {}, L = bestLineups(P.filter((p) => !p.out && p.proj > 0), { k: 60, within: 2.5 }); for (const l of L) for (const i of l.ids) c[i] = (c[i] || 0) + 1 / L.length; this.near = [at, c]; } Object.assign(best, this.near[1]); }
    return habits(W, this.get("players", {}), P, id, w, best);
  }

  /* ---------- alerts ---------- */
  /** Best legal swap for each starter who looks out, keeping everyone else. */
  swaps(P, mine) {
    const now = this.now(), by = new Map(P.map((p) => [p.id, p])), bad = mine.map((i) => by.get(i)).filter((p) => p && p.kick > now && (p.out || p.noLine)); if (!bad.length) return [];
    const badIds = new Set(bad.map((p) => p.id)), keep = mine.filter((i) => by.has(i) && !badIds.has(i)), no = this.prefs().drop, open = P.filter((p) => keep.includes(p.id) || (p.kick > now && !p.out && !p.noLine && !no.includes(p.id))).map((p) => (keep.includes(p.id) && !(p.proj > 0) ? { ...p, proj: 0.01 } : p)), L = bestLineups(open, { k: 1, lock: keep })[0];
    const add = L ? L.ids.filter((i) => !keep.includes(i)).map((i) => by.get(i)) : [];
    return bad.map((p) => { const j = add.findIndex((q) => q.pos === p.pos), q = add.splice(j < 0 ? 0 : j, 1)[0]; return { out: p.id, name: p.name, why: p.out ? `is ${({ O: "out", D: "doubtful", IR: "on injured reserve", SUS: "suspended", PP: "in a postponed game" })[p.inj]}` : "has no betting line, so check the news", in: q?.id, inName: q?.name, inProj: q?.proj }; });
  }
  async alerts(w, P) {
    const mine = this.get("mine:" + w, []); if (mine.length !== 9) return; const told = this.get("told:" + w, {}), now = this.swaps(P, mine).map((s) => s.out), kick = new Map(P.map((p) => [p.id, p.kick])); if (!this.get("subs", []).length) return;
    for (const i of Object.keys(told)) if (!now.includes(i)) delete told[i]; this.put("told:" + w, told);      // back in: a second scratch is news again
    const S = this.swaps(P, mine).filter((s) => !told[s.out] && kick.get(s.out) - this.now() < DAY); if (!S.length) return;      // game day only: MFL can carry an old lineup into a new week
    for (const s of S) if (await this.push({ title: `${s.name} ${s.why}`, body: s.in ? `Best swap: ${s.inName} (${s.inProj.toFixed(1)}). Tap to review.` : "No legal one-for-one swap. Open the app to rebuild.", url: "/" })) { told[s.out] = this.now(); this.put("told:" + w, told); }      // only a delivered alert counts, so a lost one goes out again
  }
  /** Three hours before kickoff the data has to be right. One alert per problem per day, and one if MFL has no lineup from you. */
  async watch(w) {
    const now = this.now(), next = this.games(w).find((g) => g.kick > now && !g.off), main = CK.mainKick(this.games(w)); if (!next || next.kick - now > 3 * HOUR || !this.get("subs", []).length) return; const day = et(now).date, said = this.get("said", {}), tell = async (k, title, body) => { if (said[k] === day) return; if (await this.push({ title, body: body.slice(0, 160), url: "/" })) { said[k] = day; this.put("said", said); } };
    const bad = Object.entries(this.get("feeds", {})).filter(([k, f]) => !f.ok && !f.wait && k !== "Phone alerts" && now - (f.tried || 0) < HOUR); if (bad.length) await tell("feed:" + bad.map((b) => b[0]).sort()[0], bad.length > 1 ? `${bad.length} data checks failed` : `Data check failed: ${bad[0][0]}`, bad.map((b) => b[1].note).join(". "));
    if (main && main > now && main - now < HOUR && this.get("mine:" + w, []).length !== 9 && (w < 16 || this.foe(w))) await tell("lineup", "No lineup on MFL yet", "The main games kick off within the hour.");
  }
  /** Today's lineup look, if it's due and hasn't been done. */
  look(w) { const l = look(this.games(w), this.now(), !!this.get("feeds", {})["Player props"]?.ok); return l && this.get("subs", []).length && this.get("looked") !== l.day ? l : null; }
  /** One look per game day, right before players lock. Speaks up only when a change is worth making, and never sends a lineup itself. */
  async nudge(w, P) {
    const l = this.look(w); if (!l) return; let ok = true; const N = Object.entries(this.get("feeds", {})).filter(([k, f]) => !f.ok && !f.wait && !/^(Phone|Pick|Playoff|Live|Lineup)/.test(k)).map(([k]) => k), at = new Date(this.now()).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(/\s/g, " ").toLowerCase();
    if (l.first && w <= Number(this.env.POOL_LAST)) {
      await this.feed("Pick'em pool", () => this.loadPool()); const f = this.get("feeds", {})["Pick'em pool"], n = Object.keys(this.get("pool", {})[this.me]?.[w] || {}).length, sent = this.sql.exec("SELECT 1 FROM sent WHERE week=? AND kind='picks' AND ok=1 LIMIT 1", w).toArray().length;
      if (f?.ok && !sent && n < this.games(w).length && this.get("askedPicks") !== w) { if (await this.push({ title: n ? `Only ${n} of ${this.games(w).length} picks are in` : `Week ${w} picks aren't in yet`, body: "Your suggested picks are ready. Tap to review and send.", url: "/#picks" })) this.put("askedPicks", w); else ok = false; }
    }
    if (this.get("noThu", false) && new Date(l.kick - 5 * HOUR).getUTCDay() === 4) await this.feed("Lineup check", () => `at ${at}: Thursday players are switched off, so nothing to change`);
    else if (w < 16 || this.foe(w)) {
      const mine = this.get("mine:" + w, []), pf = this.prefs(), sent = this.sql.exec("SELECT d FROM frozen WHERE week=? AND kind='lineup' ORDER BY at DESC LIMIT 1", w).toArray()[0], sd = sent && JSON.parse(sent.d), then = sd && mine.length === 9 && mine.every((i) => sd.sent.includes(i)) ? sd.players : null, b = mine.length === 9 || l.until !== Infinity ? sinceSent(better(P, mine.length === 9 ? mine : [], this.now(), l.until, pf), P, mine, this.now(), l.until, pf, then) : null, odd = b && (b.v > 145 || b.v < 85);
      if (b?.worth && !odd) ok = !!(await this.push({ title: N.length ? "Lineup change to check" : "Better lineup ready", body: `${words(b)} ${N.length ? `Check Report first: ${N.slice(0, 2).join(", ")}.` : "Tap to review and send."}`, url: "/" })) && ok;
      await this.feed("Lineup check", () => { if (odd) throw new Error(`the best lineup came out at ${b.v.toFixed(1)}, which can't be right. No alert was sent`); if (!b) return `looked at ${at}, with no full lineup on MFL to compare`; return b.worth ? `at ${at}: ${words(b)}` : b.chosen ? `at ${at}: nothing has changed enough since you sent your lineup` : `at ${at}: no change worth making`; });
    }
    if (ok) this.put("looked", l.day);      // a lost alert is tried again in five minutes
  }
  async pushKey() { let k = this.get("vapid"); if (!k) { k = await newKeys(); this.put("vapid", k); } return k.pub; }
  async push(msg) { const k = this.get("vapid"), subs = this.get("subs", []); if (!k || !subs.length) return 0; const keep = []; let sent = 0; for (const s of subs) { let c = 0; try { c = await send(s, k, msg, this.env.PUSH_SUBJECT); } catch { } if (c >= 200 && c < 300) sent++; if (c !== 404 && c !== 410) keep.push(s); } if (keep.length !== subs.length) this.put("subs", keep); await this.feed("Phone alerts", () => { if (!sent) throw new Error("the last alert couldn't be delivered. Turn alerts on again if this stays"); return "the last alert was delivered"; }); return sent; }
  async subscribe(s) {
    let h = ""; try { const u = new URL(s.endpoint); if (u.protocol === "https:") h = u.hostname; } catch { }
    if (!/(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(h) || !s.keys?.p256dh || !s.keys?.auth) throw new Error("This browser's alerts aren't supported.");
    this.put("subs", [...this.get("subs", []).filter((x) => x.endpoint !== s.endpoint), { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }].slice(-5)); await this.push({ title: "Alerts are on", body: "You'll hear from me when a starter looks out, a better lineup is ready before players lock, or something is wrong close to kickoff.", url: "/" }); return { ok: true };
  }

  /* ---------- screens ---------- */
  /** Everything the phone asks for, already as text, so the front door stays far under its CPU limit. */
  async call(name, arg) { if (!["state", "refresh", "submitLineup", "setThu", "setPrefs", "pickem", "submitPicks", "live", "report", "pushKey", "subscribe", "backup", "challenge", "saveChallenge"].includes(name)) throw new Error("Not found"); if (name === "state" && this.games(this.week()).some((g) => g.kick <= this.now() && this.now() < g.kick + 4.5 * HOUR) && this.age("live:" + this.week()) > 110000) await this.live(); return JSON.stringify(await this[name](arg)); }
  challenge() { return PO.view(this); }
  saveChallenge(b) { return PO.save(this, b); }
  backup() { const kv = {}; for (const r of this.sql.exec("SELECT k,v FROM kv WHERE k LIKE 'props:%' OR k LIKE 'rank:%' OR k LIKE 'mflp:%' OR k LIKE 'grade:%' OR k LIKE 'stats:%' OR k LIKE 'espn:%' OR k LIKE 'lineups:%' OR k LIKE 'scores:%' OR k = 'pool' OR k = 'names' OR k = 'players' OR k = 'games' OR k = 'po:saved'").toArray()) kv[r.k] = JSON.parse(r.v); return { season: this.env.MFL_YEAR, at: this.now(), projections: this.sql.exec("SELECT week,id,d,at FROM proj").toArray().map((r) => ({ week: r.week, id: r.id, at: r.at, ...JSON.parse(r.d) })), sent: this.sql.exec("SELECT * FROM sent").toArray(), runs: this.sql.exec("SELECT * FROM run ORDER BY at").toArray().map((r) => ({ week: r.week, at: r.at, ...JSON.parse(r.src) })), history: this.sql.exec("SELECT * FROM hist ORDER BY at").toArray().map((r) => [r.week, r.id, r.at, JSON.parse(r.d)]), frozen: this.sql.exec("SELECT * FROM frozen ORDER BY at").toArray().map((r) => ({ week: r.week, at: r.at, kind: r.kind, ...JSON.parse(r.d) })), feeds: this.get("feeds", {}), salaries: Object.fromEntries(this.sql.exec("SELECT k,v FROM kv WHERE k LIKE 'sal:%'").toArray().map((r) => [r.k.slice(4), JSON.parse(r.v)])), ...kv }; }
  state(seen) {
    const stamp = [VERSION, this.week(), ...["now:", "mine:", "sal:"].map((k) => this.age(k + this.week())).map((a) => (a === Infinity ? 0 : this.now() - a)), this.get("subs", []).length, this.get("noThu", false), w16(this)].join("-"); if (seen && seen === stamp) return { version: VERSION, same: true, now: this.now() };
    const w = this.week(), P = this.get("now:" + w, []), mine = this.get("mine:" + w, []), now = this.now(), G = this.games(w), have = this.get("props:" + w, {}), can = propsDue(G, have, now, true);
    return { version: VERSION, stamp, week: w, now, projAt: P.length ? now - this.age("now:" + w) : null, players: P.map(({ stats, note, ...p }) => ({ ...p, note, stats })), mine, swaps: mine.length ? this.swaps(P, mine) : [], foe: this.foe(w), points: Object.fromEntries((this.get("live:" + w)?.T?.[this.me]?.players || []).filter((p) => p.started).map((p) => [p.id, [p.pts, p.left]])), prefs: this.get("prefs:" + w), noThu: this.get("noThu", false), mineFrom: this.get("mineFrom:" + w, ""), games: G, feeds: this.get("feeds", {}), credits: this.get("credits"), propsReady: Object.keys(have).length, propsAt: Math.min(...G.filter((g) => g.kick > now && have[g.id]).map((g) => have[g.id].at)), propsCost: can.length * COST,
      missing: ["MFL_APIKEY", "ODDS_KEY"].filter((k) => !this.env[k]), lastSent: this.sql.exec("SELECT at,d,ok,reply FROM sent WHERE week=? AND kind='lineup' ORDER BY at DESC LIMIT 1", w).toArray().filter((r) => now - r.at < 6 * HOUR && !JSON.parse(r.d).every((i) => mine.includes(i)))[0] || null, alerts: this.get("subs", []).length, mflPage: `${this.env.MFL_BASE}/${this.env.MFL_YEAR}/options?L=${this.env.MFL_LEAGUE}&O=02` };
  }
  /** Keep and Drop choices for this week, saved here so alerts respect them. */
  setPrefs({ week, keep = [], drop = [] }) { const ids = (a) => [...new Set((Array.isArray(a) ? a : []).map(String))].slice(0, 200); if (Number(week) === this.week()) this.put("prefs:" + this.week(), { keep: ids(keep), drop: ids(drop) }); return { ok: true }; }
  /** Players he chose to keep or drop this week. Alerts and swap ideas follow them too. */
  prefs() { return { keep: [], drop: [], ...this.get("prefs:" + this.week(), {}) }; }
  /** Joel's Thursday rule. Kept here, not on the phone, so alerts follow it too. */
  setThu(on) { this.put("noThu", !!on); return this.state(); }
  async submitLineup(ids) {
    const w = this.week(); await this.feed("Your MFL lineup", () => this.loadMine(w));       // what MFL has right now, not three hours ago
    const P = this.get("now:" + w, []), by = new Map(P.map((p) => [p.id, p])), now = this.now(), mine = this.get("mine:" + w, []), T = ids.map((i) => by.get(i)), n = {}; if (mine.some((i) => !by.has(i))) throw new Error("Some of your starters have already played, and the app has no saved salary for them. Make changes on MFL's lineup page.");
    if (ids.length !== 9 || new Set(ids).size !== 9 || T.some((p) => !p)) throw new Error("A lineup needs 9 different players from this week's pool."); T.forEach((p) => (n[p.pos] = (n[p.pos] || 0) + 1));
    if (n.QB !== 1 || n.DEF !== 1 || !(n.RB >= 2 && n.RB <= 3) || !(n.WR >= 3 && n.WR <= 4) || !(n.TE >= 1 && n.TE <= 2)) throw new Error("That isn't a legal set of positions.");
    if (T.reduce((a, p) => a + p.sal, 0) > 60000) throw new Error("That lineup is over the $60,000 cap.");
    const hurt = T.filter((p) => p.out && p.kick > now); if (hurt.length) throw new Error(`${hurt[0].name} is ${hurt[0].inj === "PP" ? "in a postponed game" : "listed out"}. Refresh, then pick again.`);
    if (mine.length && !this.get("feeds", {})["Your MFL lineup"]?.ok && this.games(w).some((g) => g.kick <= now)) throw new Error("The app can't read your current lineup from MFL, so it can't tell who has already played. Make the change on MFL's lineup page.");
    const late = T.filter((p) => p.kick <= now && !mine.includes(p.id)); if (late.length) throw new Error(`${late[0].name}'s game has already started.`);
    const lost = mine.filter((i) => by.get(i)?.kick <= now && !ids.includes(i)); if (lost.length) throw new Error(`${by.get(lost[0]).name} has already played and has to stay in.`);
    const r = await this.post({ TYPE: "lineup", W: String(w), STARTERS: ids.join(",") }); this.sql.exec("INSERT INTO sent VALUES(?,?,?,?,?,?)", w, now, "lineup", JSON.stringify(ids), r.ok ? 1 : 0, r.text); if (r.ok) this.freeze(w, "lineup", ids, P, now);
    await this.feed("Your MFL lineup", () => this.loadMine(w)); const on = this.get("mine:" + w, []), match = this.get("mineFrom:" + w) === "mfl" && on.length === 9 && ids.every((i) => on.includes(i));
    return { ok: r.ok, confirmed: match, reply: r.ok ? "" : r.text, state: this.state() };
  }

  /** Everyone's picks, but another entrant's pick is dropped right here unless that game has kicked off. */
  async loadPool() {
    const now = this.now(), all = {}, out = {}, old = this.get("pool", {}), lost = new Set(); for (const g of this.get("games", [])) { all[`${g.week}|${g.id}`] = g; all[`${g.week}|${g.home},${g.away}`] = g; }      // MFL may list a neutral-site game the other way round
    for (const f of list((await this.mfl("pool", { POOLTYPE: "NFL" })).poolPicks?.franchise)) { const id = pad(f.id), o = (out[id] = {}); for (const wk of list(f.week)) { const n = Number(wk.week); for (const x of list(wk.game)) { const g = all[`${n}|${x.matchup}`]; if (!g) { if (x.pick) { lost.add(`week ${n} ${x.matchup}`); o[n] = { ...old[id]?.[n], ...o[n] }; } continue; } if (!x.pick || (id !== this.me && g.kick > now)) continue; (o[n] ||= {})[g.id] = [String(x.pick), num(x.rank)]; } } }
    const n = Object.keys(out).length, was = Object.keys(old).length; if (!n || n < was / 2) throw new Error(n ? `only ${n} of ${was} entrants came back` : "no entrants came back");
    this.put("pool", out); this.mark("Pick'em pool", out); if (lost.size) throw new Error(`picks that match no scheduled game: ${[...lost].slice(0, 4).join(", ")}`); return `${n} entrants, every pick matched to a game`;
  }
  async names() { if (this.age("names") > DAY) await this.feed("League teams", async () => { const o = {}; for (const f of list((await this.mfl("league")).league?.franchises?.franchise)) o[pad(f.id)] = String(f.name).replace(/<[^>]+>/g, ""); this.put("names", o); }); return this.get("names", {}); }
  async pickem() {
    const w = this.week(), now = this.now(); if (this.age("pool") > 60000) await this.feed("Pick'em pool", () => this.loadPool()); const N = await this.names(); await this.clock(w);
    const all = this.get("games", []), win = (g) => (g.hs == null || g.as == null ? "" : g.hs > g.as ? g.home : g.as > g.hs ? g.away : "TIE"), res = Object.fromEntries(all.map((g) => [`${g.week}|${g.id}`, win(g)])), C = this.get("clock:" + w, {});
    const games = this.games(w).map((g) => { const c = C[g.id], done = win(g) || (c?.sec === 0 && c.kick < now ? win({ ...g, hs: c.hs, as: c.as }) : ""); let ph = g.ph; if (!done && c && c.sec < 3600 && g.kick <= now) ph = normCdf((c.hs - c.as + g.spread * c.sec / 3600) / Math.max(0.5, 13.86 * Math.sqrt(c.sec / 3600))); return { id: g.id, home: g.home, away: g.away, kick: g.kick, spread: g.spread, ph, win: done, score: c && g.kick <= now ? [c.as, c.hs] : g.hs != null ? [g.as, g.hs] : null }; });
    const pool = this.get("pool", {}), ents = Object.entries(pool).map(([id, wk]) => { const pts = {}; for (const [k, ps] of Object.entries(wk)) if (Number(k) < w) pts[k] = Object.entries(ps).reduce((a, [g, [t, r]]) => a + (res[`${k}|${g}`] === t ? r : 0), 0); const v = Object.values(pts); return { id, name: N[id] || id, before: v.reduce((a, b) => a + b, 0), weeks: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0, pts, picks: wk[w] || {}, active: !!pts[w - 1] || !!wk[w] || w === 1 }; }).filter((e) => e.weeks || Object.keys(e.picks).length);
    const lg = ents.filter((e) => e.avg).reduce((a, e, _, l) => a + e.avg / l.length, 0); for (const e of ents) e.avg = 0.7 * lg + 0.3 * (e.avg || lg);
    const my = ents.find((e) => e.id === this.me)?.pts || {};      // his usual weekly gap to you, eased toward 10 points so a trailing rival can still get bold
    for (const e of ents) { const d = Object.keys(e.pts).filter((k) => e.pts[k] > 0 && my[k] > 0).map((k) => my[k] - e.pts[k]), a = d.reduce((x, y) => x + y, 0) / (d.length || 1); e.gap = Math.sqrt((d.reduce((x, y) => x + (y - a) ** 2, 0) + 300) / (Math.max(0, d.length - 1) + 3)); delete e.pts; }
    const mine = pool[this.me]?.[w] || {}; return { week: w, now, me: this.me, games, entrants: ents, mine, suggested: chalk(games, mine, now), weeksLeft: Math.max(0, Number(this.env.POOL_LAST) - w), feed: this.get("feeds", {})["Pick'em pool"] };
  }
  async submitPicks(picks) {
    await this.feed("Pick'em pool", () => this.loadPool()); const w = this.week(), G = this.games(w), now = this.now(), body = { TYPE: "poolPicks", POOLTYPE: "NFL", WEEK: String(w) }, used = new Set(), mine = this.get("pool", {})[this.me]?.[w] || {};
    for (const g of G) { let p = picks[g.id]; if (g.kick <= now) { p = mine[g.id]; if (!p) continue; } if (!p || ![g.home, g.away].includes(p[0])) throw new Error(`Pick a winner for ${g.away} at ${g.home}.`); const r = Number(p[1]); if (!Number.isInteger(r) || r < 1 || r > G.length || used.has(r)) throw new Error(`Confidence ${p[1]} is used twice or isn't valid.`); used.add(r); body["PICK" + g.id] = p[0]; body["RANK" + g.id] = String(r); }
    const r = await this.post(body); this.sql.exec("INSERT INTO sent VALUES(?,?,?,?,?,?)", w, now, "picks", JSON.stringify(picks), r.ok ? 1 : 0, r.text); if (r.ok) this.sql.exec("INSERT INTO frozen VALUES(?,?,?,?)", w, now, "picks", JSON.stringify({ sent: picks, games: G.map((g) => ({ id: g.id, kick: g.kick, spread: g.spread, ph: g.ph })) })); await this.feed("Pick'em pool", () => this.loadPool());
    const on = this.get("pool", {})[this.me]?.[w] || {}, match = G.every((g) => !body["PICK" + g.id] || (on[g.id]?.[0] === body["PICK" + g.id] && on[g.id]?.[1] === Number(body["RANK" + g.id]))); return { ok: r.ok, confirmed: match, reply: r.ok ? "" : r.text };
  }
  async clock(w) {
    if (this.age("clock:" + w) < 45000) return; await this.feed("Live scores", async () => { const o = {}; for (const m of list((await this.mfl("nflSchedule", { W: w }, true)).nflSchedule?.matchup)) { const t = list(m.team), h = t.find((x) => String(x.isHome) === "1"), a = t.find((x) => String(x.isHome) !== "1"); if (h && a) o[`${a.id},${h.id}`] = { kick: Number(m.kickoff) * 1000 || null, sec: m.gameSecondsRemaining === "" || m.gameSecondsRemaining == null ? 3600 : Number(m.gameSecondsRemaining), hs: num(h.score), as: num(a.score) }; } this.put("clock:" + w, o); });
  }
  /** MFL decides when players lock, so its kickoff times win over the schedule file's (flexed or moved games). */
  async kicks(w) {
    await this.clock(w); const C = this.get("clock:" + w, {}), G = this.get("games", []), now = this.now(), own = G.filter((g) => g.week === w), at = (g) => (C[g.id] || C[`${g.home},${g.away}`])?.kick, far = (g) => !at(g) || Math.abs(at(g) - g.kick) >= 5 * DAY; let n = 0;
    // A few games gone from MFL's schedule within a day and a half of kickoff are postponed or canceled. Many at once just means times aren't set.
    const lost = w <= 18 && Object.keys(C).length >= 8 && this.get("feeds", {})["Live scores"]?.ok ? own.filter((g) => far(g) && now > g.kick - 36 * HOUR && g.hs == null) : [], off = lost.length <= 3 ? lost : [];
    for (const g of own) { const k = at(g), o = off.includes(g); if (!!g.off !== o) { g.off = o; n++; } if (!o && k && k !== g.kick && Math.abs(k - g.kick) < 5 * DAY) { g.filed ??= g.kick; g.kick = k; n++; } } if (n) this.put("games", G);
  }
  async live() {
    const w = this.week(), now = this.now(), N = await this.names(), P = new Map(this.get("now:" + w, []).map((p) => [p.id, p])), PL = this.get("players", {}); if (this.age("live:" + w) > 45000) await this.feed("Live scoring", async () => {
      const ls = (await this.mfl("liveScoring", { W: w, DETAILS: "1" })).liveScoring || {}, pairs = [], T = {}, add = (f) => {
        const id = pad(f.id), pl = []; let hidden = num(f.playersYetToPlay), seen = 0;
        for (const p of list(f.players?.player)) { if (p.status && p.status !== "starter") continue; const pid = pad5(p.id), q = P.get(pid), sec = p.gameSecondsRemaining === "" || p.gameSecondsRemaining == null ? 3600 : num(p.gameSecondsRemaining), started = sec < 3600 || (q && q.kick <= now); if (started) seen++; if (id !== this.me && !started) continue; pl.push({ id: pid, name: q?.name || PL[pid]?.[0] || "Player " + pid, pos: q?.pos || PL[pid]?.[1] || "", team: q?.team || PL[pid]?.[2] || "", pts: num(p.score), left: sec / 3600, proj: q?.out && !started ? 0 : q?.proj ?? q?.mfl ?? null, started }); }
        if (f.playersYetToPlay == null || f.playersYetToPlay === "") hidden = Math.max(0, 9 - seen);
        T[id] = { id, name: N[id] || id, score: num(f.score), toPlay: hidden, players: pl }; return id; };
      for (const m of list(ls.matchup)) { const f = list(m.franchise).map(add); if (f.length === 2) pairs.push(f); } list(ls.franchise).forEach((f) => { if (!T[pad(f.id)]) add(f); }); this.put("live:" + w, { T, pairs });
    });
    const S = this.get("sal:" + w, {}), left = [...P.values()].filter((p) => p.kick > now && !p.out);
    const L = this.get("live:" + w, { T: {}, pairs: [] }), teams = Object.values(L.T).map((t) => { let m = t.score, v = 0, open = 0; for (const p of t.players) { const pr = p.proj ?? 4; if (p.left > 0) { m += pr * p.left; v += playerSD(p.pos, pr) ** 2 * p.left; } if (!p.started) open++; } const hid = t.id === this.me ? Math.max(0, t.toPlay - open) : t.toPlay; let guess = null, combos = null; if (t.id !== this.me && hid) { const g = guessHidden(left, t.players.map((p) => ({ pos: p.pos, team: p.team, sal: S[p.id] })), hid, this.habits(t.id, w)); if (g) { m += g.exp; v += g.sd2; combos = g.combos; guess = g.players.map((x) => ({ name: P.get(x.id).name, pos: P.get(x.id).pos, proj: P.get(x.id).proj, p: x.p })); } else { m += hid * 11; v += hid * 49; } } else { m += hid * 11; v += hid * 49; }
      return { ...t, hid, exp: m, sd: Math.sqrt(v), guess, combos }; });
    const by = Object.fromEntries(teams.map((t) => [t.id, t])), foe = this.foe(w), pr = L.pairs.find((p) => p.includes(this.me)), opp = foe ? by[foe.id] : pr && by[pr.find((x) => x !== this.me)], me = by[this.me], beat = (e, v) => { const s = Math.hypot(me.sd, Math.sqrt(Math.max(0, v))); return s > 0.01 ? normCdf((me.exp - e) / s) : me.exp > e ? 1 : 0; };
    let chance = null; if (opp && me) { if (opp.combos) { const g0 = opp.combos.reduce((a, c) => a + c[0], 0), ge = opp.combos.reduce((a, c) => a + c[0] * c[1], 0) / g0, gv = opp.combos.reduce((a, c) => a + c[0] * (c[2] + c[1] * c[1]), 0) / g0 - ge * ge, e = opp.exp - ge, v = Math.max(0, opp.sd ** 2 - gv); chance = opp.combos.reduce((a, [p, x, y]) => a + p * beat(e + x, v + y), 0) / g0; } else chance = beat(opp.exp, opp.sd ** 2); }
    // In the playoffs, use the same estimate the Lineup screen uses, for the lineup he really has in.
    const on = me?.players.length === 9 ? me.players.map((p) => p.id) : this.get("mine:" + w, []); if (foe && opp && me && on.length === 9 && on.every((i) => P.has(i))) { const c = setup([...P.values()], foe, now); if (c) { const r = odds(on, c); chance = r.win; opp.exp = c.mean; me.exp = r.mean; } }
    return { week: w, now, me: this.me, opponent: opp?.id || null, chance, teams: teams.map(({ combos, ...t }) => t).sort((a, b) => b.exp - a.exp), pairs: L.pairs, feed: this.get("feeds", {})["Live scoring"] };
  }

  /* ---------- grading ---------- */
  /** Once a week is over, save real scores next to what every source projected before kickoff. */
  async settle(w) {
    if (w < 1 || w > 18 || this.get("grade:" + w) || !this.sql.exec("SELECT 1 FROM proj WHERE week=? LIMIT 1", w).toArray().length) return; const G = this.games(w); if (!G.length || this.now() < G.at(-1).kick + 10 * HOUR) return;
    if (this.sql.exec("SELECT COUNT(*) c FROM proj WHERE week=?", w).one().c < 150) return;                     // the app wasn't running for the whole week
    await this.feed("Grading", async () => {
      const A = {}; for (const p of list((await this.mfl("playerScores", { W: w })).playerScores?.playerScore)) if (p.score !== "") A[pad5(p.id)] = num(p.score); if (Object.keys(A).length < 150) throw new Error("scores aren't final yet");
      const R = this.sql.exec("SELECT id,d FROM proj WHERE week=?", w).toArray().map((r) => ({ id: r.id, ...JSON.parse(r.d), act: A[r.id] ?? 0, played: r.id in A })), fz = this.sql.exec("SELECT at,d FROM frozen WHERE week=? AND kind='main' ORDER BY at DESC LIMIT 1", w).toArray()[0], F0 = fz && JSON.parse(fz.d).players.filter((p) => p.kick > fz.at).map((p) => ({ ...p, act: A[p.id] ?? 0 })), src = { Model: "proj", "Expert rankings": "second", "MFL projections": "mfl" }, out = {};
      for (const [n, k] of Object.entries(src)) {
        const v = R.filter((r) => r.pos !== "DEF" && r[k] != null && r.second >= 6 && r.second != null && r.mfl != null && !r.out && r.played), D = (F0 || R).filter((r) => !r.out).map((r) => ({ ...r, proj: r[k] ?? (r.pos === "DEF" ? r.proj : null) })), L = bestLineups(D, { k: 25 }), ac = Object.fromEntries((F0 || R).map((r) => [r.id, r.act]));
        out[n] = { players: v.length, miss: v.reduce((a, r) => a + Math.abs(r[k] - r.act), 0) / (v.length || 1), lineup: L.length ? L.reduce((a, l) => a + l.ids.reduce((s, i) => s + ac[i], 0), 0) / L.length : null, top: L.length ? L[0].ids.reduce((s, i) => s + ac[i], 0) : null };
      }
      const wr = (await this.mfl("weeklyResults", { W: w })).weeklyResults || {}, F = [...list(wr.matchup).flatMap((m) => list(m.franchise)), ...list(wr.franchise)].map((f) => [pad(f.id), num(f.score)]).filter((x) => x[1] > 0), sc = [...new Map(F).entries()];
      const ls = this.sql.exec("SELECT at,d FROM frozen WHERE week=? AND kind='lineup' ORDER BY at DESC LIMIT 1", w).toArray()[0], lp = ls && JSON.parse(ls.d), sum = (f) => lp.sent.reduce((a, i) => a + (f(i) || 0), 0), pj = lp && new Map(lp.players.map((p) => [p.id, p.proj]));
      this.put("grade:" + w, { week: w, src: out, frozenAt: fz?.at ?? null, sent: lp ? { at: ls.at, proj: sum((i) => pj.get(i)), act: sum((i) => A[i]) } : null, you: sc.find((x) => x[0] === this.me)?.[1] ?? null, league: sc.length ? sc.reduce((a, x) => a + x[1], 0) / sc.length : null, high: sc.length ? Math.max(...sc.map((x) => x[1])) : null, misses: R.filter((r) => r.proj >= 8 && !r.out).sort((a, b) => Math.abs(b.act - b.proj) - Math.abs(a.act - a.proj)).slice(0, 8).map((r) => ({ name: r.n, pos: r.pos, team: r.t, proj: r.proj, act: r.act })) }); return `week ${w} graded`;
    });
  }
  /** One archive step, away from kickoffs, so catching up on the season never slows a game day. */
  async saveSeason(w) { if (this.age("archTry") < 9 * MIN || this.games(w).some((g) => Math.abs(g.kick - this.now()) < 3 * HOUR)) return; this.put("archTry", 1); await this.feed("Season archive", () => this.archive(w).catch((e) => `couldn't add a week just now, will try again (${String(e.message || e).slice(0, 80)})`)); }
  /** Keep every team's lineup and every player's real score, one finished week at a time, back to week 1. Never a week that's still being played. */
  async archive(w) {
    const done = (v) => { const G = this.games(v); return G.length && this.now() > G.at(-1).kick + 10 * HOUR; }, todo = []; for (let v = 1; v <= Math.min(w, 18); v++) if (!this.get("lineups:" + v) && done(v)) todo.push(v);
    const note = () => { const n = this.sql.exec("SELECT COUNT(*) c FROM kv WHERE k LIKE 'lineups:%'").one().c; return `every team's lineup and every score saved for ${n} finished week${n === 1 ? "" : "s"}`; }; if (!todo.length) return note();
    const K = this.get("archSkip", {}), v = todo.sort((a, b) => (K[a] || 0) - (K[b] || 0) || b - a)[0], wr = (await this.mfl("weeklyResults", { W: v })).weeklyResults || {}, T = {}; for (const f of [...list(wr.matchup).flatMap((m) => list(m.franchise)), ...list(wr.franchise)]) { const s = list(f.player).filter((p) => !p.status || p.status === "starter").map((p) => pad5(p.id)), ids = s.length ? s : String(f.starters || "").split(",").filter(Boolean).map(pad5); if (ids.length) T[pad(f.id)] = { score: num(f.score), ids }; }
    const A = {}; for (const p of list((await this.mfl("playerScores", { W: v })).playerScores?.playerScore)) if (p.score !== "") A[pad5(p.id)] = num(p.score);
    if (Object.keys(T).length < 2 || Object.keys(A).length < 150) { this.put("archSkip", { ...K, [v]: (K[v] || 0) + 1 }); return `week ${v} isn't ready on MFL yet, will try again. ${note()}`; }
    this.put("scores:" + v, A); this.put("lineups:" + v, T); return note();
  }
  async report() { const w = this.week(); await this.settle(Math.min(w - 1, 18)); const L = this.games(w); if (L.length && this.now() > L.at(-1).kick + 10 * HOUR) await this.settle(w); const out = []; for (let i = 1; i <= 18; i++) { const g = this.get("grade:" + i); if (g) out.push(g); } return { week: w, weeks: out, feeds: this.get("feeds", {}), credits: this.get("credits"), now: this.now() }; }
}
// MFL ids are text with at least 4 digits ("0511" is a team defense)
function pad5(x) { const s = String(x).trim(); return s.length < 4 ? s.padStart(4, "0") : s; }
function own(j, k, me) { const r = j[k] || {}; for (const f of [...list(r.matchup).flatMap((m) => list(m.franchise)), ...list(r.franchise)]) if (pad(f.id) === me) return f; return null; }
