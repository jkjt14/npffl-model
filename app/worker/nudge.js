// When to say "a better lineup is ready", and what changed. Nothing here sends a lineup: Joel reviews and sends it himself.
import { mainKick } from "./checks.js"; import { bestLineups } from "../web/engine.js";
const MIN = 6e4, GAIN = 0.5, D8 = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }), date = (t) => D8.format(new Date(t));

/** The look due right now, or null. Thursday and Saturday: once the lines are in, about 55 minutes before the day's first kickoff (35 at the latest). Sunday: 12:35 pm. Never Monday. */
export function look(games, now, linesIn) {
  const G = games.filter((g) => !g.off), next = G.find((g) => g.kick > now); if (!next) return null; const day = date(next.kick), D = G.filter((g) => date(g.kick) === day), main = mainKick(games), sunday = date(main) === day;
  if (!sunday && next.kick > main) return null; const kick = sunday ? main : D[0].kick, left = kick - now; if (left < 3 * MIN || left > (sunday ? 25 : linesIn ? 55 : 35) * MIN) return null;
  return { day, kick, until: sunday ? Infinity : D.at(-1).kick, first: G[0].kick === D[0].kick && G[0].kick > now };
}
/** Compare the best lineup with the one on MFL. Before Sunday only players who lock today count, since everyone else can still be changed later. */
export function better(P, mine, now, until, { keep = [], drop: never = [] } = {}) {
  const by = new Map(P.map((p) => [p.id, p])), on = new Set(mine); if (mine.some((i) => !by.has(i))) return null; const fixed = mine.filter((i) => by.get(i).kick <= now), today = (p) => p.kick > now && p.kick <= until;
  const pool = P.filter((p) => fixed.includes(p.id) || (p.kick > now && !p.out && !never.includes(p.id))).map((p) => (fixed.includes(p.id) && !(p.proj > 0) ? { ...p, proj: 0.01 } : p)), held = keep.filter((i) => !fixed.includes(i) && pool.some((p) => p.id === i && p.proj > 0)), L = (held.length && bestLineups(pool, { k: 1, lock: [...fixed, ...held] })[0]) || bestLineups(pool, { k: 1, lock: fixed })[0]; if (!L) return null;
  let was; if (until === Infinity) was = mine.reduce((a, i) => { const p = by.get(i); return a + (p.out ? 0 : p.proj || 0); }, 0);
  else { const stay = mine.filter((i) => today(by.get(i)) && pool.some((p) => p.id === i && p.proj > 0)); was = bestLineups(pool.filter((p) => !today(p) || stay.includes(p.id)), { k: 1, lock: [...fixed, ...stay] })[0]?.v ?? 0; }
  const add = L.ids.filter((i) => !on.has(i)).map((i) => by.get(i)).filter(today), drop = mine.filter((i) => !L.ids.includes(i)).map((i) => by.get(i)).filter(today), gain = L.v - was; return { gain, add, drop, v: L.v, worth: gain >= GAIN && add.length + drop.length > 0 };
}
/** The same comparison with the numbers as they stood when he sent this lineup. If he knowingly sent a near-tie, that gap was his choice, so only what changed since counts. */
export function sinceSent(b, P, mine, now, until, prefs, then) {
  if (!b?.worth || !then) return b; const q = new Map(then.map((p) => [p.id, p])), b0 = better(P.map((p) => { const o = q.get(p.id); return o ? { ...p, proj: o.proj, out: !!o.out } : p; }), mine, now, until, prefs);
  return b0 && b.gain - Math.max(0, b0.gain) < GAIN ? { ...b, worth: false, chosen: true } : b;
}
const names = (l) => { const n = l.map((p) => p.name); return n.length > 3 ? `${n.slice(0, 2).join(", ")} and ${n.length - 2} more` : n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0]; };
export const words = (b) => `${b.add.length ? `In: ${names(b.add)}. ` : ""}${b.drop.length ? `Out: ${names(b.drop)}. ` : ""}Worth ${b.gain.toFixed(1)} points.`;
