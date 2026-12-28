import test from "node:test"; import assert from "node:assert/strict"; import { findName } from "../web/engine.js";
test("sportsbook nicknames find the MFL player, look-alikes don't", () => {
  const t = { "kenny gainwell": 1, "chig okonkwo": 1, "malik taylor": 1, "zonovan knight": 1, "chase brown": 1 }, s = Object.keys(t);
  assert.equal(findName("kenneth gainwell", t, s), "kenny gainwell"); assert.equal(findName("chigoziem okonkwo", t, s), "chig okonkwo"); assert.equal(findName("bam knight", t, s), "zonovan knight");
  assert.equal(findName("jonathan taylor", t, s), null); assert.equal(findName("chase brown", t, []), "chase brown"); assert.equal(findName("barion brown", t, s), null);
});
