// Settings > Board's live-tree caps, on the wire: the two numbers a SPAWN is refused on are written to config.json
// (so they survive a restart), applied to the LIVE config the cut reads (so the next SPAWN meets them), and a value
// outside the range is refused BY NAME instead of being clamped or silently defaulted.
//
// The cap's own behaviour is pinned in test/tree-caps.test.js, against an Assistant fixture whose config carries the
// stored number. This file is the other half: the route the Settings row posts to, and the answer /api/config gives
// without a restart.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startPanel, post } from "../tools/panel-testkit.mjs";

const readConfig = async (panel) => JSON.parse(await readFile(panel.configPath, "utf8"));

test("the tree-caps route writes both numbers, applies them live, and refuses a value outside its range", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  // BEFORE anyone saves: the compiled numbers are the answer, so an untouched panel behaves exactly as it did
  // before this row existed.
  const before = await (await fetch(`${panel.base}/api/config`)).json();
  assert.equal(before.treeCapPerAssistant, 4, "the compiled assistant cap is the default");
  assert.equal(before.treeCapPerBranch, 3, "the compiled branch cap is the default");

  const ok = await post(panel.base, "/api/settings/tree-caps", { body: { perAssistant: 5, perBranch: 2 } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.settings.treeCapPerAssistant, 5);
  assert.equal(ok.json.settings.treeCapPerBranch, 2);

  // The durable half: a restart must come back to these numbers.
  const file = await readConfig(panel);
  assert.equal(file.treeCapPerAssistant, 5, "the assistant cap lands in config.json");
  assert.equal(file.treeCapPerBranch, 2, "the branch cap lands in config.json");

  // The live half: /api/config is built from the running config, and Assistant#cutCapCheck reads that same object.
  const live = await (await fetch(`${panel.base}/api/config`)).json();
  assert.equal(live.treeCapPerAssistant, 5, "applied without a restart");
  assert.equal(live.treeCapPerBranch, 2);

  // One half alone is a save too, and it leaves the other half where it was.
  const one = await post(panel.base, "/api/settings/tree-caps", { body: { perAssistant: 4 } });
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.settings.treeCapPerAssistant, 4);
  assert.equal((await readConfig(panel)).treeCapPerBranch, 2, "the half the request did not name keeps its value");

  // Below the floor, above the ceiling, a fraction, and an empty box: each is refused with the field's own name,
  // and the file keeps the last good value.
  const bad = [
    [{ perAssistant: 0 }, /live trees per assistant/],
    [{ perAssistant: 21 }, /live trees per assistant/],
    [{ perAssistant: 2.5 }, /live trees per assistant/],
    [{ perBranch: "" }, /live child trees per turnover branch/],
    [{ perBranch: 21 }, /live child trees per turnover branch/],
  ];
  for (const [body, needle] of bad) {
    const refused = await post(panel.base, "/api/settings/tree-caps", { body });
    assert.equal(refused.status, 400, `${JSON.stringify(body)}: ${refused.text}`);
    assert.match(refused.json.error, needle, "the refusal names the field the reader typed into");
    assert.match(refused.json.error, /between 1 and 20/, "and the range it has to be in");
  }

  const empty = await post(panel.base, "/api/settings/tree-caps", { body: {} });
  assert.equal(empty.status, 400, empty.text);
  assert.match(empty.json.error, /perAssistant/);

  const unchanged = await readConfig(panel);
  assert.equal(unchanged.treeCapPerAssistant, 4, "a refused write leaves the last good assistant cap");
  assert.equal(unchanged.treeCapPerBranch, 2, "a refused write leaves the last good branch cap");
});
