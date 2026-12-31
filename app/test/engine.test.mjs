import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import * as E from "../web/engine.js"; import W from "../web/weights.js";
const D = JSON.parse(fs.readFileSync(new URL("./parity.json", import.meta.url)));
test("same projections and lineups as the Python engine", () => {
  for (const { players, best } of D) {
    const P = players.map((p) => ({ ...p, ...E.project({ ...p, stats: p }, W), want: p.proj }));
    for (const p of P) if (p.want == null) assert.equal(p.proj, null, p.id); else assert.ok(Math.abs(p.proj - p.want) < 0.01, `${p.id} ${p.proj} ${p.want}`);
    const t = Date.now(), L = E.bestLineups(P, { k: 12 }); console.log("12 lineups in", Date.now() - t, "ms");
    best.forEach((v, i) => assert.ok(Math.abs(L[i].v - v) < 0.02, `${L[i].v} vs ${v}`)); assert.equal(new Set(L.map((l) => [...l.ids].sort().join())).size, 12);
    for (const l of L) { const q = l.ids.map((i) => P.find((p) => p.id === i)); assert.equal(q.length, 9); assert.ok(q.reduce((a, p) => a + p.sal, 0) <= 60000); assert.ok(Math.abs(q.reduce((a, p) => a + p.proj, 0) - l.v) < 1e-6); }
    const star = L[0].ids[0]; assert.ok(E.bestLineups(P, { k: 3, ban: [star] }).every((l) => !l.ids.includes(star))); assert.ok(E.bestLineups(P, { k: 3, lock: [L[11].ids[3]] }).every((l) => l.ids.includes(L[11].ids[3])));
  }
});
test("props parsing removes the vig and takes the median line", () => {
  const o = (n, p, pt) => ({ name: n, description: "A B", price: p, point: pt }), bk = (a, b, l) => ({ markets: [{ key: "player_rush_yds", outcomes: [o("Over", a, l), o("Under", b, l)] }] });
  const r = E.parseProps({ bookmakers: [bk(-110, -110, 60.5), bk(-120, 100, 64.5), bk(-110, -110, 61.5)] })["A B"].player_rush_yds; assert.equal(r[0], 61.5); assert.ok(r[1] > 0.5 && r[1] < 0.52); assert.equal(r[2], 3);
});
test("pick'em keeps started games and uses each rank once", () => {
  const g = [0.9, 0.4, 0.55, 0.2].map((ph, i) => ({ id: "g" + i, home: "H" + i, away: "A" + i, ph, kick: i ? 2e15 : 1 })), c = E.chalk(g, { g0: ["A0", 2] }, 1e15);
  assert.deepEqual(c.g0, ["A0", 2]); assert.deepEqual(Object.values(c).map((x) => x[1]).sort(), [1, 2, 3, 4]); assert.deepEqual(c.g3, ["A3", 4]);
  const o = E.poolOdds(g, [{ id: "me", before: 5, avg: 5, picks: {}, active: true }, { id: "b", before: 0, avg: 5, picks: {}, active: true }], "me", c, 0, 2000); assert.ok(o[0].win > o[1].win);
});
test("the arithmetic shown for betting lines adds up to the number used", async () => {
  const { propParts, propPoints } = await import("../web/engine.js"), S = [{ py: 251, pt: 1.7, ry: 22, td: 0.2 }, { py: 240, pt: 1.4 }, { ry: 72, cy: 22, rc: 3, td: 0.65 }, { ry: 40, td: 0.3 }, { cy: 61, rc: 5.1, td: 0.4 }, { cy: 33, td: 0.2 }];
  for (const pos of ["QB", "RB", "WR", "TE"]) for (const s of S) { const t = propPoints(pos, s), P = propParts(pos, s); if (t == null) assert.equal(P.length, 0); else assert.ok(Math.abs(P.reduce((a, x) => a + x.pts, 0) - t) < 1e-9, pos); }
});
test("early-week blend is used only before lines, and falls back cleanly", async () => {
  const { early, statPoints } = await import("../web/engine.js"), E = (await import("../web/early.js")).default, p = { pos: "RB", imp: 24, stat: 15, second: 14, props: null };
  assert.ok(Math.abs(statPoints("TE", { rec: 5, rec_yd: 60, rec_td: 0.5 }) - 11) < 1e-9); assert.ok(Math.abs(statPoints("RB", { rush_yd: 80, rush_td: 0.6, rec: 3, rec_yd: 20, fum_lost: 0.1 }) - 13.9) < 1e-9);
  for (const B of Object.values(E)) { const e = early(p, B); assert.equal(e.basis, "stat+second+di"); assert.ok(e.proj > 13 && e.proj < 17); for (const q of [{ ...p, props: 14 }, { ...p, stat: null }, { ...p, pos: "DEF" }, { ...p, imp: null }]) assert.equal(early(q, B), null); }
});
test("ESPN's stats: this week's projection only, scored our way", async () => {
  const { espnPoints } = await import("../web/engine.js"), st = (o, s) => ({ statSourceId: 1, statSplitTypeId: 1, seasonId: 2026, scoringPeriodId: 17, stats: s, ...o }), pl = (n, pos, ...stats) => ({ player: { fullName: n, defaultPositionId: pos, stats } });
  const o = espnPoints({ players: [pl("Al Back", 2, st({ statSourceId: 0 }, { 24: 200 }), st({}, { 24: 80, 25: 0.5, 53: 3, 42: 20, 72: 0.1 })), pl("Old Week", 3, st({ scoringPeriodId: 16 }, { 53: 9, 42: 99 })), pl("A Tight", 4, st({}, { 53: 5, 42: 60 })), pl("K Kicker", 5, st({}, { 24: 50 })), pl("No Stats", 1), {}] }, 2026, 17);
  assert.deepEqual(o, { "al back|RB": 13.3, "a tight|TE": 8 }); assert.deepEqual(espnPoints(null, 2026, 17), {});
});
test("ESPN is left out when it doesn't resemble Sleeper", async () => { const { disagree } = await import("../worker/checks.js"), b = Object.fromEntries(Array.from({ length: 60 }, (_, i) => ["p" + i, 8 + i / 10])), up = (d) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v + d])); assert.equal(disagree(up(1.5), b), false); assert.equal(disagree(up(5), b), true); assert.equal(disagree({}, b), true); assert.equal(disagree(up(1), {}), false); });
