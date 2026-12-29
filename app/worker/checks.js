// Tests on incoming data. Each returns "" when the data is fine, or one plain sentence saying what is wrong.
// A feed that fails keeps the last good data, shows red, and shows the sentence.
import { FULLTEAM } from "../web/engine.js";
const MIN = 60000, HOUR = 60 * MIN, few = (a, n = 4) => a.slice(0, n).join(", ") + (a.length > n ? ` and ${a.length - n} more` : "");
export const CODES = Object.values(FULLTEAM), vs = (g) => `${g.away} at ${g.home}`;

/** n players listed now; was = the last good count for this same week (0 if none). */
export const injuries = (n, was) => (n < 20 ? `the injury list came back with ${n || "no"} players` : was >= 40 && n < was / 2 ? `the injury list fell from ${was} to ${n} players` : "");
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
  const moved = open.filter((g) => g.filed && Math.abs(g.filed - g.kick) > 15 * MIN); if (moved.length) out.push(`MFL and the schedule disagree on kickoff for ${few(moved.map(vs))}. Using MFL's time`);
  if (changed && now - changed > 72 * HOUR) out.push(`the schedule and betting line file hasn't changed in ${Math.round((now - changed) / 864e5)} days`);
  return out.join("; ");
}
/** The kickoff most games share: Sunday at 1 in a normal week. Grading uses what was known just before it. */
export function mainKick(games) { const n = {}; for (const g of games) n[g.kick] = (n[g.kick] || 0) + 1; const k = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a] || a - b); return k[0] ?? null; }
/** Short fingerprint, to tell when a source really changed. */
export function print(x) { const s = typeof x === "string" ? x : JSON.stringify(x); let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) | 0; return `${s.length}.${h >>> 0}`; }
