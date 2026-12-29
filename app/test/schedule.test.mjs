import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const src = fs.readFileSync(new URL("../worker/model.js", import.meta.url), "utf8"), pick = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const { propsDue } = await import("data:text/javascript," + encodeURIComponent("const MIN=60000,HOUR=60*MIN,DAY=24*HOUR;" + pick("const ET =", "function etToUtc") + pick("export function propsDue", "export class Model")));
const t = (s) => Date.parse(s + ":00-05:00"), G = [["thu", "2026-12-31T20:15"], ["sat1", "2027-01-02T16:30"], ["sat2", "2027-01-02T20:00"], ["sun1", "2027-01-03T13:00"], ["sun4", "2027-01-03T16:25"], ["sun8", "2027-01-03T20:20"], ["mon", "2027-01-04T20:15"]].map(([id, k]) => ({ id, kick: t(k) }));
const at = (s, have = {}, f) => propsDue(G, have, t(s), f).map((g) => g.id);
test("player lines are bought about an hour before each game day starts, and again only when they're from the day before", () => {
  const H = 36e5, had = (s, h, ids) => Object.fromEntries(ids.map((i) => [i, { at: t(s) - h * H }]));
  assert.deepEqual(at("2026-12-31T18:00"), []); assert.deepEqual(at("2026-12-31T19:15"), ["thu"]); assert.deepEqual(at("2027-01-02T15:30"), ["sat1", "sat2"]);
  assert.deepEqual(at("2027-01-03T12:00", had("2027-01-03T12:00", 14, ["thu", "sat1", "sat2"])), ["sun1", "sun4", "sun8", "mon"]); assert.deepEqual(at("2027-01-03T12:05", had("2027-01-03T12:05", 0.1, ["sun1", "sun4", "sun8", "mon"])), []);
  assert.deepEqual(at("2027-01-03T12:00", had("2027-01-03T12:00", 15, ["sun1", "sun4", "sun8", "mon"])), ["sun1", "sun4", "sun8", "mon"]); assert.deepEqual(at("2027-01-03T19:30", had("2027-01-03T19:30", 7.5, ["sun8", "mon"])), []);
  assert.deepEqual(at("2027-01-04T19:15", had("2027-01-04T19:15", 31, ["mon"])), []); assert.deepEqual(at("2027-01-03T16:00", had("2027-01-03T16:00", 4, ["sun4", "sun8", "mon"]), true).includes("sun8"), true);
  assert.deepEqual(at("2027-01-03T09:00", {}, true), ["sun1", "sun4", "sun8", "mon"]); const early = [{ id: "ldn", kick: t("2026-10-11T09:30") }, ...["a", "b"].map((id) => ({ id, kick: t("2026-10-11T13:00") }))]; assert.deepEqual(propsDue(early, {}, t("2026-10-11T08:30")).map((g) => g.id), ["ldn"]);
});
