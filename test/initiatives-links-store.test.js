// The links section's own half: the ordered list on an initiative record, the caps that REFUSE, and the kind that is
// required. It sits beside test/initiatives-store.test.js (the document, its keys and its moves) and pins the rules the
// Links fold rests on:
//
//   * A LINK IS FIVE FACTS, NOT A NOTE. id, title, description, url, kind and a stored order; the id and the position
//     are the panel's, minted on the add, and an edit never rewrites either.
//   * THE KIND IS THE STORE'S GUARD. A missing kind and a foreign kind are both refused by name, with a sentence that
//     says the kind is required - the page's pre-fill is a convenience and this is the door.
//   * A URL THAT IS NOT HTTP(S) IS REFUSED BY NAME. `file:` and `javascript:` never reach the record, and neither does
//     a url past its cap.
//   * THE CAPS ARE THE NOTEs' SHAPE: title 120, description 500, url 2048 and 100 links per initiative, each refused
//     rather than clipped, with the number in the sentence.
//   * A REORDER NAMES THE WHOLE SECTION, once each: a list that drops one, repeats one or names a stranger is refused
//     and the stored order is untouched.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Initiatives, LINK_DESCRIPTION_MAX, LINK_TITLE_MAX, LINK_URL_MAX, LINKS_MAX } from "../lib/initiatives.js";

function store(t, name = "links") {
  const dir = mkdtempSync(path.join(tmpdir(), `wtgui-initiative-${name}-`));
  const file = path.join(dir, "initiatives.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file, make: () => new Initiatives({ file, log: () => {} }) };
}

const JIRA = "https://jira.prog.sefl.com/browse/DMR-39015";
const PR = "https://github.com/JLRoper/agent-worktree-gui/pull/980";
const DOC = "https://confluence.prog.sefl.com/display/MENU/Okta+login";

function seeded(t) {
  const { file, make } = store(t);
  const s = make();
  const init = s.create({ title: "Links work" }).initiative;
  return { s, init, file };
}

test("a link is added with the panel's id and the end of the list, and reads back after a restart", (t) => {
  const { s, init, file } = seeded(t);
  const added = s.addLink({ initiative: init.id, title: "the ticket", description: "where this started", url: JIRA, kind: "ticket" });
  assert.equal(added.ok, true);
  assert.equal(added.changed, true);
  assert.match(added.link.id, /^link_/);
  assert.equal(added.link.order, 1);
  assert.deepEqual(
    { title: added.link.title, description: added.link.description, url: added.link.url, kind: added.link.kind },
    { title: "the ticket", description: "where this started", url: JIRA, kind: "ticket" },
  );
  const second = s.addLink({ initiative: init.id, title: "the pull request", url: PR, kind: "pull request" });
  assert.equal(second.link.order, 2, "a second link lands at the end of the section");

  // A restart, in the panel's terms: a NEW store over the same file, nothing carried in memory.
  const again = make_same(file);
  const links = again.linksFor(init.id);
  assert.equal(links.length, 2);
  assert.deepEqual(links.map((l) => l.kind), ["ticket", "pull request"]);
  assert.deepEqual(links.map((l) => l.order), [1, 2]);
});

function make_same(file) {
  return new Initiatives({ file, log: () => {} });
}

test("a saved link carries the six fields the section draws plus the stamp it now shows", (t) => {
  const { s, init, file } = seeded(t);
  s.addLink({ initiative: init.id, title: "the doc", description: "", url: DOC, kind: "documentation" });
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const stored = raw.initiatives.find((i) => i.id === init.id).links[0];
  // SEVEN FIELDS, and the seventh is the date the section draws (row 1181). It is a REAL INSTANT on the row itself,
  // never a value the page derives at paint: a derived stamp would move the moment the card's recency moved.
  assert.deepEqual(Object.keys(stored).sort(), ["createdAt", "description", "id", "kind", "order", "title", "url"]);
  assert.ok(!Number.isNaN(Date.parse(stored.createdAt)), `the stamp is an instant: ${stored.createdAt}`);
});

test("every kind persists the added stamp, and a legacy row reads the card's own last change", (t) => {
  const { s, init, file } = seeded(t);
  const kinds = [
    ["ticket", JIRA],
    ["pull request", PR],
    ["documentation", DOC],
    ["unknown", "https://example.test/a-plain-note"],
  ];
  for (const [kind, url] of kinds) {
    const out = s.addLink({ initiative: init.id, title: `${kind} row`, url, kind });
    assert.equal(out.ok, true, `${kind}: ${out.error || ""}`);
  }
  const read = make_same(file).linksFor(init.id);
  assert.deepEqual(read.map((l) => l.kind), ["ticket", "pull request", "documentation", "unknown"]);
  assert.ok(
    read.every((l) => typeof l.createdAt === "string" && !Number.isNaN(Date.parse(l.createdAt))),
    `every kind carries the stamp on the read: ${JSON.stringify(read.map((l) => l.createdAt))}`,
  );
  const stored = JSON.parse(readFileSync(file, "utf8")).initiatives.find((i) => i.id === init.id);
  assert.ok(stored.links.every((l) => typeof l.createdAt === "string"), "and the row on disk carries it too");

  // A store written before the field existed: the rows lose their stamps, the card keeps the instant it last moved.
  // The read dates each row from that instant - the closest honest answer the file holds - and never from `now`.
  const legacy = JSON.parse(readFileSync(file, "utf8"));
  const rec = legacy.initiatives.find((i) => i.id === init.id);
  rec.lastChangedAt = "2026-11-20T07:20:00.000Z";
  for (const link of rec.links) delete link.createdAt;
  writeFileSync(file, `${JSON.stringify(legacy, null, 2)}\n`, "utf8");
  const backfilled = make_same(file);
  const rows = backfilled.linksFor(init.id);
  assert.deepEqual([...new Set(rows.map((l) => l.createdAt))], ["2026-11-20T07:20:00.000Z"], "a legacy row is dated from the card, never a made-up now");

  // THE BACKFILL IS WRITTEN ONCE. The next save of the document freezes it onto the row, so a later change to the
  // card cannot move a date the reader has already been shown.
  backfilled.addLink({ initiative: init.id, title: "a fifth row", url: "https://example.test/fifth", kind: "documentation" });
  const after = JSON.parse(readFileSync(file, "utf8")).initiatives.find((i) => i.id === init.id);
  assert.deepEqual(after.links.slice(0, 4).map((l) => l.createdAt), Array(4).fill("2026-11-20T07:20:00.000Z"), "the backfilled stamps survive the next write");
});

test("the kind is required: a missing one and a foreign one are both refused by name", (t) => {
  const { s, init } = seeded(t);
  const missing = s.addLink({ initiative: init.id, title: "no kind", url: JIRA });
  assert.equal(missing.ok, false);
  assert.equal(missing.cap, "link-kind");
  assert.match(missing.error, /kind is required/);
  const blank = s.addLink({ initiative: init.id, title: "blank kind", url: JIRA, kind: "   " });
  assert.equal(blank.ok, false);
  assert.match(blank.error, /kind is required/);
  const foreign = s.addLink({ initiative: init.id, title: "wiki?", url: JIRA, kind: "wiki" });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.cap, "link-kind");
  assert.match(foreign.error, /kind is required/);
  assert.match(foreign.error, /ticket, documentation, pull request, unknown/);
  assert.deepEqual(s.linksFor(init.id), [], "nothing was written");
});

test("a url that is not http(s) is refused by name - file: and javascript: never reach the record", (t) => {
  const { s, init } = seeded(t);
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ftp://example.test/x", "jira.prog.sefl.com/browse/DMR-1"]) {
    const out = s.addLink({ initiative: init.id, title: "bad", url, kind: "ticket" });
    assert.equal(out.ok, false, url);
    assert.equal(out.cap, "link-url");
    assert.match(out.error, /http\(s\)/);
  }
  assert.deepEqual(s.linksFor(init.id), []);
});

test("the title, the description and the url each refuse at their cap, with the number in the sentence", (t) => {
  const { s, init } = seeded(t);
  const longTitle = s.addLink({ initiative: init.id, title: "t".repeat(LINK_TITLE_MAX + 1), url: JIRA, kind: "ticket" });
  assert.equal(longTitle.ok, false);
  assert.equal(longTitle.cap, "link-title");
  assert.match(longTitle.error, new RegExp(String(LINK_TITLE_MAX)));

  const longDescription = s.addLink({ initiative: init.id, title: "ok", description: "d".repeat(LINK_DESCRIPTION_MAX + 1), url: JIRA, kind: "ticket" });
  assert.equal(longDescription.ok, false);
  assert.equal(longDescription.cap, "link-description");
  assert.match(longDescription.error, new RegExp(String(LINK_DESCRIPTION_MAX)));

  const longUrl = `https://example.test/${"u".repeat(LINK_URL_MAX)}`;
  const longUrlOut = s.addLink({ initiative: init.id, title: "ok", url: longUrl, kind: "documentation" });
  assert.equal(longUrlOut.ok, false);
  assert.equal(longUrlOut.cap, "link-url");
  assert.match(longUrlOut.error, new RegExp(String(LINK_URL_MAX)));

  const empty = s.addLink({ initiative: init.id, title: "   ", url: JIRA, kind: "ticket" });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /needs a title/);

  // At exactly the caps the write lands, so the boundary is the cap and not one short of it.
  const exact = s.addLink({ initiative: init.id, title: "t".repeat(LINK_TITLE_MAX), url: JIRA, kind: "ticket" });
  assert.equal(exact.ok, true, exact.error);
  assert.equal(exact.link.title.length, LINK_TITLE_MAX);
});

test("one initiative holds at most LINKS_MAX links, and the refusal says how many", (t) => {
  const { s, init } = seeded(t);
  for (let n = 1; n <= LINKS_MAX; n += 1) {
    const out = s.addLink({ initiative: init.id, title: `link ${n}`, url: `https://example.test/page/${n}`, kind: "documentation" });
    assert.equal(out.ok, true, `${n}: ${out.error}`);
  }
  assert.equal(s.linksFor(init.id).length, LINKS_MAX);
  const over = s.addLink({ initiative: init.id, title: "one too many", url: "https://example.test/page/over", kind: "documentation" });
  assert.equal(over.ok, false);
  assert.equal(over.cap, "links");
  assert.match(over.error, new RegExp(String(LINKS_MAX)));
});

test("an edit changes the words and the kind, keeps the id and the position, and refuses the same bad input", (t) => {
  const { s, init } = seeded(t);
  const first = s.addLink({ initiative: init.id, title: "first", url: JIRA, kind: "ticket" }).link;
  s.addLink({ initiative: init.id, title: "second", url: PR, kind: "pull request" });

  const edited = s.editLink({ initiative: init.id, link: first.id, title: "the ticket, renamed", kind: "documentation", url: DOC });
  assert.equal(edited.ok, true);
  assert.equal(edited.changed, true);
  assert.deepEqual(edited.fields.sort(), ["kind", "title", "url"]);
  assert.equal(edited.link.id, first.id);
  assert.equal(edited.link.order, 1);
  assert.equal(edited.link.kind, "documentation");

  const noKind = s.editLink({ initiative: init.id, link: first.id, kind: "" });
  assert.equal(noKind.ok, false);
  assert.match(noKind.error, /kind is required/);
  const foreign = s.editLink({ initiative: init.id, link: first.id, kind: "epic" });
  assert.equal(foreign.ok, false);
  const badUrl = s.editLink({ initiative: init.id, link: first.id, url: "javascript:alert(1)" });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.cap, "link-url");

  const nothing = s.editLink({ initiative: init.id, link: first.id, title: "the ticket, renamed" });
  assert.equal(nothing.ok, true);
  assert.equal(nothing.changed, false, "an edit that changes nothing writes nothing");
  const unaddressed = s.editLink({ initiative: init.id, link: first.id });
  assert.equal(unaddressed.ok, false);
  assert.match(unaddressed.error, /nothing to change/);
});

test("delete removes one row and renumbers the ones under it", (t) => {
  const { s, init } = seeded(t);
  const a = s.addLink({ initiative: init.id, title: "a", url: "https://example.test/a", kind: "unknown" }).link;
  const b = s.addLink({ initiative: init.id, title: "b", url: "https://example.test/b", kind: "unknown" }).link;
  const c = s.addLink({ initiative: init.id, title: "c", url: "https://example.test/c", kind: "unknown" }).link;
  const out = s.deleteLink({ initiative: init.id, link: b.id });
  assert.equal(out.ok, true);
  assert.equal(out.deleted.id, b.id);
  assert.deepEqual(s.linksFor(init.id).map((l) => [l.id, l.order]), [[a.id, 1], [c.id, 2]]);
  const missing = s.deleteLink({ initiative: init.id, link: b.id });
  assert.equal(missing.ok, false);
  assert.equal(missing.notFound, true);
});

test("a reorder is the whole section once each - and a list that drops, repeats or invents an id is refused", (t) => {
  const { s, init } = seeded(t);
  const a = s.addLink({ initiative: init.id, title: "a", url: "https://example.test/a", kind: "unknown" }).link;
  const b = s.addLink({ initiative: init.id, title: "b", url: "https://example.test/b", kind: "unknown" }).link;
  const c = s.addLink({ initiative: init.id, title: "c", url: "https://example.test/c", kind: "unknown" }).link;

  const moved = s.reorderLinks({ initiative: init.id, ids: [c.id, a.id, b.id] });
  assert.equal(moved.ok, true);
  assert.equal(moved.changed, true);
  assert.deepEqual(s.linksFor(init.id).map((l) => [l.title, l.order]), [["c", 1], ["a", 2], ["b", 3]]);

  const same = s.reorderLinks({ initiative: init.id, ids: [c.id, a.id, b.id] });
  assert.equal(same.ok, true);
  assert.equal(same.changed, false);

  const dropped = s.reorderLinks({ initiative: init.id, ids: [c.id, a.id] });
  assert.equal(dropped.ok, false);
  assert.match(dropped.error, /every link id/);
  const repeated = s.reorderLinks({ initiative: init.id, ids: [c.id, c.id, a.id] });
  assert.equal(repeated.ok, false);
  assert.match(repeated.error, /twice/);
  const stranger = s.reorderLinks({ initiative: init.id, ids: [c.id, a.id, "link_nope"] });
  assert.equal(stranger.ok, false);
  assert.equal(stranger.notFound, true);
  assert.deepEqual(s.linksFor(init.id).map((l) => l.title), ["c", "a", "b"], "a refused reorder leaves the order alone");
});

test("a hand-edited file cannot put a broken link on the page: no id or no openable url is dropped, a foreign kind reads unknown", (t) => {
  const { make, file } = store(t, "hand-edit");
  const s = make();
  const init = s.create({ title: "Edited by hand" }).initiative;
  const doc = JSON.parse(readFileSync(file, "utf8"));
  doc.initiatives[0].links = [
    { id: "link_a", title: "good", url: JIRA, kind: "ticket", order: 1 },
    { id: "link_b", title: "no url", kind: "ticket", order: 2 },
    { title: "no id", url: PR, kind: "pull request", order: 3 },
    { id: "link_d", title: "a file", url: "file:///srv/app/config", kind: "documentation", order: 4 },
    { id: "link_e", title: "epic?", url: "https://example.test/e", kind: "epic", order: 5 },
    { id: "link_f", title: "orderless", url: "https://example.test/f", kind: "ticket" },
  ];
  writeFileSync(file, JSON.stringify(doc));
  const links = make_same(file).linksFor(init.id);
  assert.deepEqual(links.map((l) => l.id), ["link_a", "link_e", "link_f"], "the openable rows survive, in order, and the orderless one lands last");
  assert.equal(links[1].kind, "unknown");
  assert.deepEqual(links.map((l) => l.order), [1, 2, 3]);
});

test("the section is per initiative: a link on one card is not on another, and an unknown initiative is refused", (t) => {
  const { s } = seeded(t);
  const one = s.create({ title: "One" }).initiative;
  const two = s.create({ title: "Two" }).initiative;
  s.addLink({ initiative: one.id, title: "only on one", url: JIRA, kind: "ticket" });
  assert.equal(s.linksFor(one.id).length, 1);
  assert.deepEqual(s.linksFor(two.id), []);
  const nowhere = s.addLink({ initiative: "init_nope", title: "x", url: JIRA, kind: "ticket" });
  assert.equal(nowhere.ok, false);
  assert.equal(nowhere.notFound, true);
  assert.deepEqual(s.linksFor("init_nope"), []);
});
