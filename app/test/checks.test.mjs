import test from "node:test"; import assert from "node:assert/strict"; import * as CK from "../worker/checks.js";
const H = 36e5, now = Date.parse("2027-01-03T16:00:00Z"), roster = () => Object.fromEntries(CK.CODES.flatMap((t, i) => ["QB", "RB", "WR", "WR", "TE", "DEF"].map((p, j) => [`${i}-${j}`, [`P${i}${j}`, p, t]])));
const G = [["BUF", "NEP", 1], ["DET", "CHI", 1], ["DAL", "NYG", 4]].map(([home, away, h]) => ({ id: `${away},${home}`, home, away, kick: now + h * H, spread: 3, total: 45 })), S = Object.fromEntries(Object.keys(roster()).map((i) => [i, 5000]));
test("32 real team codes", () => assert.equal(new Set(CK.CODES).size, 32));
test("an empty or halved injury list is refused, a new week's list isn't", () => { assert.match(CK.injuries(0, 0), /no players/); assert.match(CK.injuries(70, 156), /fell from 156/); assert.equal(CK.injuries(150, 156), ""); assert.equal(CK.injuries(60, 0), ""); });
test("a renamed team is caught by name", () => { assert.equal(CK.roster(roster()), ""); const R = roster(); for (const p of Object.values(R)) if (p[2] === "BUF") p[2] = "BUFF"; assert.match(CK.roster(R), /missing BUF \(unknown team BUFF\)/); });
test("impossible or missing salaries are refused", () => { const ok = Array(500).fill(5000); assert.equal(CK.salaries(ok, true), ""); assert.match(CK.salaries(ok.map((x) => x * 10), true), /500 of 500/); assert.match(CK.salaries(ok.slice(0, 25), true), /only 25/); assert.equal(CK.salaries(ok.slice(0, 25), false), ""); });
test("short MFL projections are refused", () => { assert.match(CK.mflProj(0, 0, true), /no MFL projections yet/); assert.match(CK.mflProj(50, 450, false), /only 50/); assert.equal(CK.mflProj(450, 450, true), ""); });
test("the week check names the problem game", () => {
  assert.equal(CK.week(G, S, roster(), now, now), ""); assert.match(CK.week([{ ...G[0], spread: null }, G[1]], S, roster(), now, now), /no point spread or total for NEP at BUF/); assert.equal(CK.week([{ ...G[0], spread: null, kick: now + 60 * H }], S, roster(), now, now), "");
  assert.match(CK.week([{ ...G[0], filed: G[0].kick + 3 * H }], S, roster(), now, now), /disagree on kickoff for NEP at BUF/); assert.match(CK.week(G, S, roster(), now, now - 100 * H), /hasn't changed in 4 days/);
  const R = roster(); for (const [i, p] of Object.entries(R)) if (p[2] === "CHI" && p[1] === "DEF") delete R[i]; assert.match(CK.week(G, S, R, now, now), /priced players for CHI/); assert.equal(CK.week(G, S, R, now + 2 * H, now), "");
});
test("the main kickoff is the one most games share", () => { assert.equal(CK.mainKick(G), now + H); assert.equal(CK.mainKick([]), null); });
test("a fingerprint changes only with the contents", () => { assert.equal(CK.print({ a: 1 }), CK.print({ a: 1 })); assert.notEqual(CK.print("ab"), CK.print("ba")); });
