// Tests on incoming data. Each returns "" when the data is fine, or one plain sentence saying what is wrong.
// A feed that fails keeps the last good data, shows red, and shows the sentence.
import { FULLTEAM } from "../web/engine.js";
const MIN = 60000, HOUR = 60 * MIN, few = (a, n = 4) => a.slice(0, n).join(", ") + (a.length > n ? ` and ${a.length - n} more` : "");
export const CODES = Object.values(FULLTEAM), vs = (g) => `${g.away} at ${g.home}`;

/** n players listed now; was = the last good count for this same week (0 if none). */
export const injuries = (n, was, soon) => (n < 20 ? `the injury list came back with ${n || "no"} players` : was >= 40 && n < was * (soon ? 0.75 : 0.5) ? `the injury list fell from ${was} to ${n} players` : "");
/** players: {id: [name, pos, team]}. Every team needs a real roster and a defense. */
export function roster(players) {
  const n = {}, d = {}; for (const [, pos, t] of Object.values(players)) { n[t] = (n[t] || 0) + 1; if (pos === "DEF") d[t] = 1; }
  const bad = CODES.filter((t) => (n[t] || 0) < 5 || !d[t]), odd = Object.keys(n).filter((t) => t && !CODES.includes(t) && !/^FA/.test(t));
  return bad.length ? `the player list is missing ${few(bad)}${odd.length ? ` (unknown team ${few(odd)})` : ""}` : "";
}
/** prices: [number]. open = no game has kicked off yet, so nobody has been dropped from the list. */
export function salaries(prices, open) {
  const bad = prices.filter((v) => !(v >= 2000 && v <= 15000)).length; if (bad > prices.length * 0.02) return `${bad} of ${prices.length} salaries are outside $2,000 to $15,000`;
  return open && prices.length < 300 ? `only ${prices.length} salaries came back` : "";
}
export const mflProj = (n, was, open) => (!n ? "no MFL projections yet" : (open && n < 200) || n < was / 2 ? `only ${n} MFL projections came back` : "");
/** What the week still needs, game by game. S = {id: salary}, PL = players. changed = when the schedule file last changed. */
export function week(games, S, PL, now, changed) {
  const out = [], open = games.filter((g) => g.kick > now), n = {}, d = {}; if (!open.length) return "";
  for (const id of Object.keys(S)) { const p = PL[id]; if (p) { n[p[2]] = (n[p[2]] || 0) + 1; if (p[1] === "DEF") d[p[2]] = 1; } }
  const odd = open.flatMap((g) => [g.home, g.away]).filter((t) => !CODES.includes(t)), thin = open.flatMap((g) => [g.home, g.away]).filter((t) => (n[t] || 0) < 5 || !d[t]);
  if (odd.length) out.push(`unknown team ${few(odd)}`);
  if (Object.keys(S).length && thin.length) out.push(`no full set of priced players for ${few(thin)}`);
  const blank = open.filter((g) => g.kick - now < 36 * HOUR && (g.spread == null || g.total == null)); if (blank.length) out.push(`no point spread or total for ${few(blank.map(vs))}, so those players have no full projection`);
  const off = games.filter((g) => g.off && g.kick > now - 24 * HOUR); if (off.length) out.push(`${few(off.map(vs))} is no longer on MFL's schedule for this week, so those players are left out`);
  const moved = open.filter((g) => g.filed && Math.abs(g.filed - g.kick) > 15 * MIN); if (moved.length) out.push(`MFL and the schedule disagree on kickoff for ${few(moved.map(vs))}. Using MFL's time`);
  if (changed && now - changed > 72 * HOUR) out.push(`the schedule and betting line file hasn't changed in ${Math.round((now - changed) / 864e5)} days`);
  return out.join("; ");
}
/** Betting numbers for one game. Since 2015 totals ran 28.5 to 63.5 and no spread passed 22. ml = home chance from moneylines, or null. */
export function odds(spread, total, ml) {
  if (total != null && !(total >= 25 && total <= 70)) return `a total of ${total}`; if (spread != null && !(Math.abs(spread) <= 25)) return `a spread of ${spread}`;
  return ml != null && Math.abs(spread) >= 2.5 && (ml - 0.5) * Math.sign(spread) < -0.02 ? "a spread and moneyline that favor different teams" : "";
}
/** Player lines for one game, straight from the odds feed: {bookmakers: [...]}. Also drops lines a book hasn't touched in a day. */
const LIMIT = { player_pass_yds: [90, 450], player_pass_tds: [0.5, 5.5], player_rush_yds: [-1, 175], player_receptions: [0.5, 14.5], player_reception_yds: [0.5, 175], player_anytime_td: [-Infinity, Infinity] };
export function lines(ev, now) {
  if (!ev || !Array.isArray(ev.bookmakers)) return { bad: "an unexpected reply" }; let n = 0, odd = 0, wild = 0, old = 0; const out = [];
  for (const b of ev.bookmakers) { const M = []; for (const m of b.markets || []) {
    const t = Date.parse(m.last_update || b.last_update || ""); if (t && now - t > 24 * HOUR) { old++; continue; } const [lo, hi] = LIMIT[m.key] || [-Infinity, Infinity], keep = [];
    for (const o of m.outcomes || []) { n++; if (!(Math.abs(Number(o.price)) >= 100)) { odd++; continue; } if (o.point != null && !(Number(o.point) >= lo && Number(o.point) <= hi)) { wild++; continue; } keep.push(o); } M.push({ ...m, outcomes: keep }); } out.push({ ...b, markets: M }); }
  if (n && odd > n * 0.05) return { bad: "odds in the wrong format" }; if (n && wild > n * 0.05) return { bad: "impossible lines" }; if (!n && old) return { bad: "lines more than a day old" }; return { ev: { ...ev, bookmakers: out }, dropped: wild };
}
/** Enough lines to use: a normal game has 11 or more players with two kinds of line. */
export const ready = (p) => Object.values(p || {}).filter((m) => Object.keys(m).length > 1).length >= 8;
function order(a) { const s = [...a].sort((x, y) => x - y); return a.map((x) => s.indexOf(x) + s.lastIndexOf(x)); }
/** rows: [[pos, rank, salary or null]]. The better-ranked players always cost more (never weaker than -.76 since 2023). */
export function ranks(rows) {
  if (rows.filter((r) => !(r[1] > 0)).length > rows.length * 0.05) return "the rankings are missing their numbers"; for (const pos of ["QB", "RB", "WR", "TE"]) {
    const L = rows.filter((r) => r[0] === pos); if (L.length < 15) return `only ${L.length} ${pos}s are ranked`; const P = L.filter((r) => r[1] < 120 && r[2] > 0); if (P.length < 15) continue;
    const x = order(P.map((r) => r[1])), y = order(P.map((r) => r[2])), m = (a) => a.reduce((t, v) => t + v, 0) / a.length, mx = m(x), my = m(y), c = x.reduce((t, v, i) => t + (v - mx) * (y[i] - my), 0) / Math.sqrt(x.reduce((t, v) => t + (v - mx) ** 2, 0) * y.reduce((t, v) => t + (v - my) ** 2, 0) || 1);
    if (c > -0.3) return `the ${pos} rankings don't match their prices, so they may be scrambled`;
  } return "";
}
/** True when this week's numbers are last week's: at most 45% of prices ever repeat. */
export function repeat(now, before) { const k = Object.keys(now).filter((i) => before?.[i] != null); return k.length >= 150 && k.filter((i) => now[i] === before[i]).length > k.length * 0.9; }
/** Projections that can't be right, and stars who went missing. P = this week's players, S = salaries, was = {id: last projection}. */
export const TOP = { DEF: 14 }, high = (p) => p.proj > (TOP[p.pos] || 33);
export function projections(P, S, was, now) {
  const by = new Map(P.map((p) => [p.id, p])), out = [], open = P.filter((p) => p.kick > now && p.kick - now < 36 * HOUR && !p.out), h = P.filter((p) => p.wild != null); if (h.length) out.push(`impossible projection for ${few(h.map((p) => `${p.name} (${Math.round(p.wild)})`))}, so he's left out`.replace("he's", h.length > 1 ? "they're" : "he's"));
  const lost = Object.entries(S).filter(([i, v]) => v >= 7000 && !by.has(i)).map(([i, v]) => `a $${v.toLocaleString("en-US")} player (MFL number ${i})`); if (lost.length) out.push(`missing from MFL's player list: ${few(lost)}`);
  const none = open.filter((p) => p.sal >= 7000 && p.wild == null && !(p.proj > 0) && p.pos !== "DEF"), fell = open.filter((p) => p.sal >= 7000 && p.proj > 0 && !p.noLine && was[p.id] - p.proj >= 8);
  if (none.length) out.push(`no projection for ${few(none.map((p) => p.name))}. Check the news`); if (fell.length) out.push(`${few(fell.map((p) => `${p.name} fell from ${was[p.id].toFixed(1)} to ${p.proj.toFixed(1)}`))}. Check the news`); return out.join("; ");
}
/** The kickoff most games share: Sunday at 1 in a normal week. Grading uses what was known just before it. */
export function mainKick(games) { const n = {}; for (const g of games) n[g.kick] = (n[g.kick] || 0) + 1; const k = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a] || a - b); return k[0] ?? null; }
/** Short fingerprint, to tell when a source really changed. */
export function print(x) { const s = typeof x === "string" ? x : JSON.stringify(x); let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) | 0; return `${s.length}.${h >>> 0}`; }
/** The odds feed says why it refused in a short code. Only known codes are shown, so the key can never leak through. */
export const KEY = /^(the )?(odds feed|betting-line|key works, but)/i;      // from the start only: a failed purchase also mentions the odds feed, and must stay red
export function oddsError(body) {
  const c = String(body).match(/\b(INVALID_KEY|MISSING_KEY|DEACTIVATED_KEY|OUT_OF_USAGE_CREDITS|EXCEEDED_FREQ_LIMIT)\b/)?.[1];
  return { INVALID_KEY: "the odds feed doesn't recognize the key. Paste it again in Cloudflare", MISSING_KEY: "the odds feed didn't get a key. Paste it again in Cloudflare", DEACTIVATED_KEY: "the odds feed has turned this key off", OUT_OF_USAGE_CREDITS: "the betting-line credits are used up. They reset on the 1st", EXCEEDED_FREQ_LIMIT: "the odds feed asked us to slow down" }[c] || "";
}
/** True when two sets of projections for the same week clearly aren't about the same thing. Normal gaps between sites are 1 to 2 points a player. */
export function disagree(a, b) { const d = Object.keys(b).filter((k) => b[k] >= 8).map((k) => Math.abs((a[k] ?? 0) - b[k])).sort((x, y) => x - y); return d.length >= 40 && d[d.length >> 1] > 3; }
