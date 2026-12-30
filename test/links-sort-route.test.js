// THE LINKS TAB'S ORDER SETTING: /api/settings/links-sort, and the two rings the pane reads it from.
//
// Why this file is not "the rule's test" (that is test/links-tab-rule.test.js) and not "the page's test" (that is
// tools/verify-links-sort.mjs): this is the half only a real panel answers. The mode is a PANEL preference, so the
// promise is that config.json holds it, the snapshot carries it, and the read still delivers the stamps the page sorts
// on. What it pins:
//
//   1. THE READ'S ORDER IS THE REGISTRY'S, and it is edited-first: two rows whose updatedAt differ come back newest
//      change first whatever their insertion order, and every row carries BOTH stamps. The control never invents a
//      field and never needs the store changed; it only reorders what this read already answers.
//   2. THE DEFAULT IS NOT WRITTEN. A panel that has never been told answers `linksSort: "edited"` on its snapshot, and
//      config.json carries no `linksSort` key at all - the file stays keyless until the control is pressed, the same
//      rule the initiative order follows.
//   3. A SAVE IS THE PANEL'S, NOT THE TAB'S. POST created answers the settings document, writes config.json, and the
//      snapshot the page paints answers `created` on its next read. (A REAL RESTART reading it back is proved beside
//      this file, in test/settings-persist-boot.test.js, which boots the same folder twice.)
//   4. A VALUE OUTSIDE THE TWO IS REFUSED BY NAME and writes nothing, so a typo cannot become a third mode nobody can
//      read.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boot, post, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { LINK_SORT_DEFAULT, LINK_SORT_INFO, LINK_SORT_MODES, linkSortModeFrom, linkSortModeInfo } from "../lib/link-view-order.js";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-links-sort-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
const linksFile = path.join(sandbox, "logs", "links.json");
const configFile = path.join(sandbox, "config.json");

// THE THREE ROWS ARE BUILT SO THE TWO ORDERS DISAGREE, which is the whole subject: `a` was filed first and touched
// last, `b` sits between them on both clocks, and `c` was filed last and never amended. Edited order is c, a, b;
// created order is c, b, a. Insertion order (a, b, c) is neither, so a read that answered the file's own array would
// fail both assertions below.
const rec = (id, name, createdAt, updatedAt) => ({
  id,
  url: `https://example.invalid/${id}`,
  name,
  description: "",
  kind: "documentation",
  task: null,
  initiatives: [],
  tagIds: [],
  createdAt,
  updatedAt,
  addedBy: "reader",
});
mkdirSync(path.join(sandbox, "logs"), { recursive: true });
writeFileSync(
  linksFile,
  JSON.stringify(
    {
      version: 1,
      savedAt: "2026-03-10T00:00:00.000Z",
      links: [
        rec("a", "AAA filed first, touched last", "2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z"),
        rec("b", "BBB filed second, touched second", "2026-02-01T00:00:00.000Z", "2026-02-15T00:00:00.000Z"),
        rec("c", "CCC filed last, never touched", "2026-03-05T00:00:00.000Z", "2026-03-05T00:00:00.000Z"),
      ],
    },
    null,
    2,
  ),
  "utf8",
);

const panel = await boot({ dir: sandbox, config: { linksFile } });
after(() => panel.stop());
const base = panel.base;
const get = async (route) => {
  const r = await fetch(`${base}${route}`);
  return { status: r.status, json: await r.json() };
};
const view = async () => (await get("/api/links")).json;
const state = async () => (await get("/api/state")).json;
const ids = (list) => (Array.isArray(list) ? list.map((l) => l.id) : []);

// THE ONE DEFINITION THE OTHER THREE READERS VALIDATE AGAINST (lib/link-view-order.js): the route refuses anything
// outside the two, the boot normalises a stored value through the same function, and the snapshot carries the rows.
test("the module owns two modes and one default, and nothing else is a mode", () => {
  assert.deepEqual(LINK_SORT_MODES, ["edited", "created"]);
  assert.equal(LINK_SORT_DEFAULT, "edited");
  assert.deepEqual(LINK_SORT_INFO.map((row) => row.id), LINK_SORT_MODES, "the rows the control draws are the modes");
  assert.equal(linkSortModeFrom("created"), "created");
  assert.equal(linkSortModeFrom(" Edited "), "edited");
  assert.equal(linkSortModeFrom("alphabetical"), "edited", "a value this build does not know reads as the default");
  assert.equal(linkSortModeFrom(undefined), "edited");
  assert.equal(linkSortModeInfo("created").label, "created");
  assert.equal(linkSortModeInfo(null).id, "edited");
});

test("the read is edited-first and carries both stamps the control sorts on", async () => {
  const doc = await view();
  assert.deepEqual(ids(doc.links), ["c", "a", "b"], "newest change first, never the file's insertion order");
  for (const link of doc.links) {
    assert.equal(typeof link.createdAt, "string", `${link.id} carries createdAt`);
    assert.equal(typeof link.updatedAt, "string", `${link.id} carries updatedAt`);
  }
});

test("a panel that has never been told draws the registry's order and writes no key", async () => {
  const s = await state();
  assert.equal(s.settings.linksSort, "edited", "the snapshot names the order in force");
  assert.deepEqual(
    (s.settings.linksSorts || []).map((row) => row.id),
    ["edited", "created"],
    "and the two rows the control draws",
  );
  assert.equal(existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")).linksSort : undefined, undefined, "the default is not written");
});

test("a press is saved in config.json and the next snapshot answers it", async () => {
  const saved = await post(base, "/api/settings/links-sort", { body: { mode: "created" } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.mode, "created");
  assert.equal(saved.json.sort.label, "created");
  assert.equal(existsSync(configFile), true, "the save wrote the panel's config");
  assert.equal(JSON.parse(readFileSync(configFile, "utf8")).linksSort, "created");
  const s = await state();
  assert.equal(s.settings.linksSort, "created", "the snapshot the page paints carries the saved order");
  // The read itself is unchanged: the page sorts what this answers, so the stamps have to still be on every row.
  const doc = await view();
  assert.deepEqual(doc.links.map((l) => [l.id, l.createdAt, l.updatedAt]), [
    ["c", "2026-03-05T00:00:00.000Z", "2026-03-05T00:00:00.000Z"],
    ["a", "2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z"],
    ["b", "2026-02-01T00:00:00.000Z", "2026-02-15T00:00:00.000Z"],
  ]);
});

test("a mode outside the two is refused by name and writes nothing", async () => {
  const bad = await post(base, "/api/settings/links-sort", { body: { mode: "alphabetical" } });
  assert.equal(bad.status, 400, bad.text);
  assert.match(bad.json.error, /edited, created/);
  assert.equal(JSON.parse(readFileSync(configFile, "utf8")).linksSort, "created", "a refused mode leaves the file alone");
  assert.equal((await state()).settings.linksSort, "created", "and the order in force");
});

test("back to edited is a save like any other", async () => {
  const back = await post(base, "/api/settings/links-sort", { body: { mode: "edited" } });
  assert.equal(back.status, 200, back.text);
  assert.equal(JSON.parse(readFileSync(configFile, "utf8")).linksSort, "edited");
  assert.equal((await state()).settings.linksSort, "edited");
});
