// THE REGISTRY'S NAME MOVED AND NO TAG MOVED WITH IT (queue row 1584).
//
// The store was born `initiative-tags.json`, when only an initiative could carry a tag. 3.54.0 made the registry
// board-wide - one store behind /api/initiatives/tags and /api/links/tags - and the name then said the links' tags
// lived somewhere they do not. It is `tags.json` now, and the rename is a READ MIGRATION rather than a `git mv`:
// a state dir that holds only the old file must come up with the same four tags, the first write must be the one that
// creates the new file (carrying the old tags AND the new one), and the old file must be left byte-identical as the
// backup. What this file pins, in that order:
//
//   1. A STATE DIR WITH ONLY THE OLD FILE loads its tags, and the registry's `file` field NAMES THE NEW PATH with
//      `pendingMigration: true` and `source` naming the old one. Nothing is written by a read.
//   2. THE FIRST WRITE IS THE MIGRATION. `tags.json` holds the four old tags plus the new one, and
//      `initiative-tags.json` is byte-identical to what the reader left there - a migration that ate the backup would
//      be the one failure this row cannot survive.
//   3. AN OLD FILE THAT CANNOT BE READ IS REFUSED, never skipped: no new file is created and no tag is lost to an empty
//      start. This is the store's own rule (an unreadable registry is not an empty one) extended to the old name.
//   4. BOTH ROUTES ANSWER THE IDENTICAL BODY, before and after the migration write, and the body names `tags.json` -
//      the identity 3.54.0 established, now with a name that says what the registry is.
//
// The four tags are the live host's own registry copied in as the fixture - the same ids, names, colours and stamps this
// machine's state directory held at 2026-11-28T05:30:56.844Z - because the migration's job is those four tags and not
// an invented pair.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { InitiativeTags, LEGACY_TAGS_FILENAME, TAGS_FILENAME } from "../lib/initiative-tags.js";

after(stopBootedPanels);

const LIVE_TAGS = [
  { id: "tag_mwzkdbqd_qcs78n", ident: "CitDev", name: "Citizen Developer", description: "Initial work for Citizen developer", color: "sky", createdAt: "2026-11-27T22:39:35.078Z" },
  { id: "tag_mwzoyjxn_45i7qe", ident: "SSO", name: "single sign on migration", description: "All efforts to set up SSO oauth2-multi through the menu login.", color: "pink", createdAt: "2026-11-28T00:48:03.947Z" },
  { id: "tag_mwzvdtmv_3mwr33", ident: "Kafka", name: "kafka general", description: "Event driven processing changes related to kafka.", color: "green", createdAt: "2026-11-28T03:47:54.055Z" },
  { id: "tag_mwzz2cb0_62ry39", ident: "WAMGui", name: "worktree agent monitor gui", description: "agent-worktree-gui aka worktree agent monitor improvements", color: "red", createdAt: "2026-11-28T05:30:56.844Z" },
];
const LIVE_BYTES = `${JSON.stringify({ version: 1, savedAt: "2026-11-28T05:30:56.844Z", tags: LIVE_TAGS }, null, 2)}\n`;

// A state dir that has only the OLD file in it, exactly as this host's ~/.wag/state/ does before the panel restarts.
function oldOnlyState(t, name = "store") {
  const dir = mkdtempSync(path.join(tmpdir(), `wag-tag-migration-${name}-`));
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const legacyFile = path.join(logs, LEGACY_TAGS_FILENAME);
  const tagsFile = path.join(logs, TAGS_FILENAME);
  writeFileSync(legacyFile, LIVE_BYTES, "utf8");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { dir, logs, legacyFile, tagsFile };
}

// ---- the two routes, over a real panel whose state dir holds only the old file -------------------------------------
// THE BOOT COMES BEFORE EVERY test() IN THIS FILE, not beside its own tests: node:test registers a test the moment it is
// declared and starts it while the module is still suspended on a top-level await, so a boot placed after the store
// tests leaves those tests to run against a sandbox the file's own `after` hooks then remove. Booting first makes the
// module finish loading (and the panel answer) before the runner starts anything.
const sandbox = mkdtempSync(path.join(tmpdir(), "wag-tag-migration-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
const logsDir = path.join(sandbox, "logs");
mkdirSync(logsDir, { recursive: true });
const routeLegacy = path.join(logsDir, LEGACY_TAGS_FILENAME);
const routeTags = path.join(logsDir, TAGS_FILENAME);
writeFileSync(routeLegacy, LIVE_BYTES, "utf8");

// No `initiativeTagsFile` override: this boots the DEFAULT the composition root gets, so the test proves the path in
// lib/paths.js rather than one the test chose for it.
const panel = await boot({ dir: sandbox });
after(() => panel.stop());
const base = panel.base;

const get = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, json: await r.json() };
};
const send = async (method, route, body) => {
  const r = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a refusal that is not JSON still carries a status the assertion reads */
  }
  return { status: r.status, json, text };
};

test("a state dir with only the old file loads its four tags, and the read names the new path", (t) => {
  const { tagsFile, legacyFile } = oldOnlyState(t);
  const tags = new InitiativeTags({ file: tagsFile, log: () => {} });

  const status = tags.statusOf();
  assert.equal(status.file, tagsFile, "the registry says where it lives, which is the new name");
  assert.equal(path.basename(status.file), "tags.json");
  assert.equal(status.source, legacyFile, "and it says which file this read came from");
  assert.equal(status.pendingMigration, true);
  assert.equal(status.found, true);
  assert.equal(status.readable, true);
  assert.equal(status.at, "2026-11-28T05:30:56.844Z", "the old file's own stamp travels with the tags");
  assert.deepEqual(tags.list().map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui"], "all four, oldest first");
  assert.equal(existsSync(tagsFile), false, "a read is not a migration: nothing is written until a write");
});

test("the first write creates tags.json with the four tags plus the new one, and the old file is byte-identical", (t) => {
  const { tagsFile, legacyFile } = oldOnlyState(t);
  const logs = [];
  const tags = new InitiativeTags({ file: tagsFile, log: (line) => logs.push(line) });

  const made = tags.create({ ident: "LNK", name: "used by a link", color: "teal" });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.file, tagsFile, "the write landed in the new file");
  assert.equal(existsSync(tagsFile), true);

  const written = JSON.parse(readFileSync(tagsFile, "utf8"));
  assert.equal(written.version, 1);
  assert.deepEqual(written.tags.map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui", "LNK"], "the four came across, and the new tag is last");
  assert.equal(written.tags[0].id, "tag_mwzkdbqd_qcs78n", "the ids are the old file's own, not re-minted");
  assert.equal(written.tags[4].ident, "LNK");

  assert.equal(readFileSync(legacyFile, "utf8"), LIVE_BYTES, "the old file is the backup, byte for byte");

  const status = tags.statusOf();
  assert.equal(status.pendingMigration, false, "the migration is done the moment the new file exists");
  assert.equal(status.source, tagsFile);
  assert.equal(logs.some((line) => /migrated .*initiative-tags\.json .*tags\.json \(5 tags in the new file/.test(line)), true, "the migration is written down");

  // A SECOND INSTANCE reads the new file and no longer consults the old one, which is what makes the backup inert.
  const again = new InitiativeTags({ file: tagsFile, log: () => {} });
  assert.deepEqual(again.list().map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui", "LNK"]);
  assert.equal(again.statusOf().source, tagsFile);
});

test("an old file that cannot be read is refused, and no new file is created", (t) => {
  const { tagsFile, legacyFile } = oldOnlyState(t);
  writeFileSync(legacyFile, "{ this is not json", "utf8");
  const before = readFileSync(legacyFile, "utf8");
  const tags = new InitiativeTags({ file: tagsFile, log: () => {} });

  const status = tags.statusOf();
  assert.equal(status.readable, false, "the old file's corruption is not read as an empty vocabulary");
  assert.equal(status.pendingMigration, true);
  assert.equal(status.source, legacyFile);

  const made = tags.create({ ident: "LNK", name: "would lose every tag" });
  assert.equal(made.ok, false);
  assert.equal(made.refused, "unreadable");
  assert.match(made.error, /initiative-tags\.json could not be read/, "the refusal names the file that is broken, not the one that does not exist yet");
  assert.equal(existsSync(tagsFile), false, "no empty registry was started over the top of a fixable file");
  assert.equal(readFileSync(legacyFile, "utf8"), before);
});

test("a caller that configures the OLD name as its primary file is honoured, with no sibling fallback", (t) => {
  const { legacyFile } = oldOnlyState(t);
  const tags = new InitiativeTags({ file: legacyFile, log: () => {} });
  assert.equal(tags.legacyFile, null, "the same path twice is not a fallback");
  const status = tags.statusOf();
  assert.equal(status.file, legacyFile);
  assert.equal(status.source, legacyFile);
  assert.equal(status.pendingMigration, false, "a deployment pinned to the old name is not a migration in progress");
  assert.deepEqual(tags.list().map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui"]);
});

test("both routes answer the identical body, and it names tags.json while the migration is pending", async () => {
  const card = await get("/api/initiatives/tags");
  const links = await get("/api/links/tags");
  assert.equal(card.status, 200);
  assert.equal(links.status, 200);
  assert.deepEqual(links.json, card.json, "one store, one body - the identity 3.54.0 established");

  assert.equal(card.json.file, routeTags);
  assert.equal(path.basename(card.json.file), "tags.json", "the registry names the new path");
  assert.equal(card.json.source, routeLegacy, "and says it was read from the old one");
  assert.equal(card.json.pendingMigration, true);
  assert.deepEqual(card.json.tags.map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui"]);
  assert.equal(existsSync(routeTags), false, "two reads wrote nothing");
});

test("the first tag written through a route migrates the old tags, and both routes then answer from the new file", async () => {
  const made = await send("POST", "/api/links/tags", { ident: "LNK", name: "used by a link", color: "teal" });
  assert.equal(made.status, 201, made.text);
  assert.deepEqual(made.json.registry.tags.map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui", "LNK"]);

  assert.equal(existsSync(routeTags), true, "the write created the new file");
  const written = JSON.parse(readFileSync(routeTags, "utf8"));
  assert.deepEqual(written.tags.map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui", "LNK"]);
  assert.equal(readFileSync(routeLegacy, "utf8"), LIVE_BYTES, "the old file survives the migration byte-identical");

  const card = await get("/api/initiatives/tags");
  const links = await get("/api/links/tags");
  assert.deepEqual(links.json, card.json, "still one body, after the migration");
  assert.equal(card.json.file, routeTags);
  assert.equal(card.json.source, routeTags, "the new file is the store now");
  assert.equal(card.json.pendingMigration, false);
  assert.deepEqual(card.json.tags.map((tag) => tag.ident), ["CitDev", "SSO", "Kafka", "WAMGui", "LNK"]);
});
