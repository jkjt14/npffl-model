import test from "node:test"; import assert from "node:assert/strict"; import { better, look, words } from "../worker/nudge.js";
const t = (s) => Date.parse(s + ":00-05:00"), K = { thu: "2026-12-31T20:15", sat1: "2027-01-02T16:30", sat2: "2027-01-02T20:00", s1: "2027-01-03T13:00", s2: "2027-01-03T13:00", s3: "2027-01-03T16:25", mon: "2027-01-04T20:15" }, G = Object.entries(K).map(([id, k]) => ({ id, kick: t(k) }));
test("one look per game day: about 55 minutes before Thursday and Saturday, 12:35 on Sunday, never Monday", () => {
  const at = (s, l = true, g = G) => look(g, t(s), l)?.day ?? null;
  assert.equal(at("2026-12-31T19:15"), null); assert.equal(at("2026-12-31T19:20"), "2026-12-31"); assert.equal(at("2026-12-31T19:20", false), null); assert.equal(at("2026-12-31T19:40", false), "2026-12-31"); assert.equal(at("2026-12-31T20:13"), null);
  assert.equal(at("2027-01-02T15:35"), "2027-01-02"); assert.equal(at("2027-01-02T19:10"), null); assert.equal(at("2027-01-03T12:34"), null); assert.equal(at("2027-01-03T12:35"), "2027-01-03"); assert.equal(at("2027-01-03T15:40"), null); assert.equal(at("2027-01-04T19:30"), null);
  assert.equal(at("2026-12-31T19:20", true, G.map((g) => (g.id === "thu" ? { ...g, off: "x" } : g))), null); assert.equal(look(G, t("2026-12-31T19:20"), true).first, true); assert.equal(look(G, t("2027-01-03T12:40"), true).until, Infinity); assert.equal(look(G, t("2027-01-02T15:40"), true).first, false);
});
const p = (id, pos, proj, k = "s1", o = {}) => ({ id, name: "P " + id, pos, proj, sal: 5000, kick: t(K[k]), ...o }), base = [p("q", "QB", 15), p("r1", "RB", 14), p("r2", "RB", 13), p("r3", "RB", 12), p("w1", "WR", 12), p("w2", "WR", 11), p("w3", "WR", 10), p("t", "TE", 9), p("d", "DEF", 6)], mine = base.map((x) => x.id), thu = t("2026-12-31T19:20"), end = t(K.thu), sun = t("2027-01-03T12:35");
test("quiet when nothing is worth changing", () => { assert.equal(better(base, mine, sun, Infinity).worth, false); assert.equal(better([...base, p("w4", "WR", 10.3)], mine, sun, Infinity).worth, false); });
test("names the swap when it's worth half a point", () => { const b = better([...base, p("w4", "WR", 12)], mine, sun, Infinity); assert.equal(b.worth, true); assert.equal(words(b), "In: P w4. Out: P w3. Worth 2.0 points."); });
test("before Sunday only players who lock today count", () => {
  assert.equal(better([...base, p("w4", "WR", 14)], mine, thu, end).worth, false);                                              // a Sunday player can wait
  const b = better([...base, p("w4", "WR", 14, "thu")], mine, thu, end); assert.equal(b.worth, true); assert.deepEqual(b.add.map((x) => x.id), ["w4"]);
  const c = better([...base.map((x) => (x.id === "w1" ? { ...x, kick: t(K.thu), proj: 8 } : x)), p("w4", "WR", 11.5)], mine, thu, end); assert.equal(c.worth, true); assert.deepEqual(c.drop.map((x) => x.id), ["w1"]);
});
test("started players stay, players who are out count as zero, and an empty MFL lineup is handled", () => {
  const S = base.map((x) => (x.id === "w3" ? { ...x, kick: t(K.thu), proj: 1 } : x)); assert.equal(better([...S, p("w4", "WR", 12)], mine, sun, Infinity).drop.some((x) => x.id === "w3"), false);
  const o = better([...base.map((x) => (x.id === "w3" ? { ...x, out: true } : x)), p("w4", "WR", 9)], mine, sun, Infinity); assert.equal(o.gain, 9); assert.equal(better([...base, p("w4", "WR", 14, "thu")], [], thu, end).worth, true); assert.equal(better(base, ["zz"], sun, Infinity), null);
});
test("a tapped reminder opens a tab that exists", async () => { const fs = await import("node:fs"), r = (f) => fs.readFileSync(new URL(f, import.meta.url), "utf8"), app = r("../web/app.js"); for (const [, h] of r("../worker/model.js").matchAll(/url: "\/#(\w+)"/g)) assert.ok(app.includes(`show("${h}")`) && new RegExp(`\\b${h}: v[A-Z]`).test(app), h); });
