// THE BOARD-WIDE LINKS REGISTRY (lib/links.js): one row per normalised url, carrying the initiatives it belongs to
// and each initiative's own order.
//
// What this file pins, as behaviour rather than prose:
//
//   1. ONE ROW PER URL. The same ticket filed under two initiatives is ONE record with two chips. The newest wording
//      wins (the later initiative's name and description replace the earlier one), and both memberships survive with
//      their own positions.
//   2. A LINK MAY HAVE NO INITIATIVE. A record with no chip is a board-wide reference the reader has not filed yet,
//      and it is a state the tab draws, not an error. Detaching an initiative's last chip leaves the row, never
//      deletes it.
//   3. THE MIGRATION IS A FOLD THAT KEEPS ORDER. Every initiative's links land in the registry keyed by normalised
//      url, each membership keeps the position it held, a dry run prints the counts and the rows, and the second run
//      changes nothing.
//   4. THE RULES ARE THE INITIATIVES TAB'S OWN. `file:` and `javascript:` urls, a missing kind, a foreign kind and
//      every over-cap write are REFUSED by name; a put-away row is soft and Restore brings it back where it was.
//   5. THE PANE AND THE TAB CANNOT DRIFT. With the registry wired, lib/initiatives.js `linksFor`, `addLink`, `editLink`,
//      `deleteLink` and `reorderLinks` all read and write the one store.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Initiatives, LINK_KINDS } from "../lib/initiatives.js";
import {
  LINK_NAME_MAX,
  Links,
  LINKS_VERSION,
  foldInitiativeLinks,
  migrateLinksOnBoot,
  normaliseLinkUrl,
} from "../lib/links.js";

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-links-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const linksFile = path.join(dir, "links.json");
  const initiativesFile = path.join(dir, "initiatives.json");
  let clock = Date.parse("2026-12-02T12:00:00.000Z");
  const make = ({ withInitiatives = false } = {}) => {
    const links = new Links({ file: linksFile, log: () => {}, now: () => clock });
    const initiatives = new Initiatives({ file: initiativesFile, log: () => {}, links });
    return { links, initiatives };
  };
  return {
    dir,
    linksFile,
    initiativesFile,
    make,
    tick: (ms = 1000) => {
      clock += ms;
      return new Date(clock).toISOString();
    },
    at: () => new Date(clock).toISOString(),
    writeInitiatives: (doc) => writeFileSync(initiativesFile, JSON.stringify(doc, null, 2), "utf8"),
    readLinks: () => JSON.parse(readFileSync(linksFile, "utf8")),
  };
}

const JIRA = "https://jira.prog.sefl.com/browse/DMR-39015";
const PR = "https://github.com/JLRoper/agent-worktree-gui/pull/980";
const DOC = "https://confluence.prog.sefl.com/display/MENU/Okta+login";

const LEGACY = {
  version: 1,
  initiatives: [
    {
      id: "init_a",
      title: "A piece of work",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-05T00:00:00.000Z",
      links: [
        { id: "link_a2", title: "the document", url: DOC, kind: "documentation", order: 2, description: "how it works" },
        { id: "link_a1", title: "the ticket, old wording", url: JIRA, kind: "ticket", order: 1 },
      ],
    },
    {
      id: "init_b",
      title: "A later piece",
      createdAt: "2026-02-01T00:00:00.000Z",
      updatedAt: "2026-02-05T00:00:00.000Z",
      links: [
        { id: "link_b1", title: "the ticket, new wording", url: `${JIRA}/`, kind: "ticket", order: 1, description: "the ticket both pieces use" },
        { id: "link_b2", title: "the pull request", url: PR, kind: "pull request", order: 2 },
      ],
    },
  ],
  trees: {},
};

test("a missing store is empty, the first add normalises the url, and no initiative is a real answer", (t) => {
  const box = sandbox(t);
  const { links } = box.make();
  assert.equal(links.statusOf().found, false);
  assert.equal(links.statusOf().readable, true);
  assert.deepEqual(links.all(), []);

  const made = links.add({ name: "the ticket", url: `${JIRA}/`, description: "why", kind: "ticket", by: "reader" });
  assert.equal(made.ok, true, made.error);
  assert.equal(made.link.url, JIRA, "the trailing slash is normalised away");
  assert.deepEqual(made.link.initiatives, [], "a link with no initiative is allowed");
  assert.equal(links.all().length, 1);

  const stored = box.readLinks();
  assert.equal(stored.version, LINKS_VERSION);
  assert.equal(stored.links.length, 1);
  assert.equal(stored.links[0].url, JIRA);
});

test("the same url under two initiatives is one row, the newest wording wins, and both chips keep their order", (t) => {
  const box = sandbox(t);
  box.writeInitiatives(LEGACY);
  const { links, initiatives } = box.make();

  const applied = links.applyMigration(initiatives);
  assert.equal(applied.ok, true, applied.error);
  assert.equal(applied.changed, true);

  const all = links.all();
  assert.equal(all.length, 3, "the two ticket rows folded into one");
  const ticket = links.byUrl(JIRA);
  assert.ok(ticket, "the ticket is one record under its normalised url");
  assert.equal(ticket.name, "the ticket, new wording", "the later initiative's name won");
  assert.equal(ticket.description, "the ticket both pieces use", "the later description won");
  assert.deepEqual(
    ticket.initiatives.map((m) => m.id).sort(),
    ["init_a", "init_b"],
    "both memberships are on the one record",
  );

  const a = links.listForInitiative("init_a");
  assert.deepEqual(
    a.map((l) => [l.name, l.order]),
    [
      ["the ticket, new wording", 1],
      ["the document", 2],
    ],
    "A keeps the reader's order: the ticket first, the document second",
  );
  // THE ADDED STAMP TRAVELS ON THE ROW THE INITIATIVE VIEWS READ (row 1181): the fold dated each record from the
  // initiative it came from, never from the migration's clock, and the projection carries it out.
  assert.ok(
    a.every((l) => typeof l.createdAt === "string" && !Number.isNaN(Date.parse(l.createdAt))),
    `every row carries its added stamp: ${JSON.stringify(a.map((l) => l.createdAt))}`,
  );
  assert.ok(
    a.every((l) => Date.parse(l.createdAt) < Date.now() - 60_000),
    "a folded row is dated from the record it came from, not from this run",
  );
  const b = links.listForInitiative("init_b");
  assert.deepEqual(
    b.map((l) => [l.name, l.order]),
    [
      ["the ticket, new wording", 1],
      ["the pull request", 2],
    ],
  );

  // Adding the same url again under A is not a second row: it is the one row, and nothing changes twice.
  const again = links.add({ name: "the ticket, new wording", url: JIRA, kind: "ticket", initiative: "init_a" });
  assert.equal(again.ok, true);
  assert.equal(again.duplicate, true);
  assert.equal(links.all().length, 3);
});

test("the migration is idempotent and every dry run names the rows it would change", (t) => {
  const box = sandbox(t);
  box.writeInitiatives(LEGACY);
  const { links, initiatives } = box.make();

  const plan = links.migrationPlan(initiatives);
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.already, false);
  assert.deepEqual(plan.counts, {
    initiatives: 2,
    linksRead: 4,
    created: 3,
    updated: 1,
    memberships: 4,
    duplicates: 1,
    skipped: 0,
  });
  assert.equal(plan.changes.length, 5, "three creates, one update and one membership the created rows do not carry");
  assert.ok(plan.changes.some((c) => c.action === "create" && c.url === JIRA));
  assert.ok(plan.changes.some((c) => c.action === "update" && c.url === JIRA && c.name === "the ticket, new wording"));
  assert.equal(existsSync(box.linksFile), false, "a dry run writes nothing");

  const applied = links.applyMigration(initiatives);
  assert.equal(applied.changed, true);
  const first = box.readLinks();
  assert.equal(first.migratedFrom.initiatives, 2);
  assert.equal(first.migratedFrom.links, 4);

  // A second instance, off the same bytes, is already migrated and writes nothing.
  const second = box.make();
  const before = readFileSync(box.linksFile, "utf8");
  const again = second.links.applyMigration(second.initiatives);
  assert.equal(again.already, true);
  assert.equal(again.changed, false);
  assert.equal(readFileSync(box.linksFile, "utf8"), before, "the second run left the file byte-identical");

  // And the pure fold, run against its own output, creates nothing and adds no membership.
  const folded = foldInitiativeLinks({ doc: first, initiatives: [...second.initiatives.initiativeList(), ...second.initiatives.archivedList()] });
  assert.equal(folded.counts.created, 0);
  assert.equal(folded.counts.memberships, 0);
  assert.deepEqual(
    folded.doc.links.map((r) => [r.url, r.name, r.initiatives.map((m) => `${m.id}:${m.order}`)]).sort(),
    first.links.map((r) => [r.url, r.name, r.initiatives.map((m) => `${m.id}:${m.order}`)]).sort(),
  );
});

test("file: and javascript: urls, a missing kind and a foreign kind are refused by name", (t) => {
  const box = sandbox(t);
  const { links } = box.make();
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ftp://example.test/x", "not a url"]) {
    const out = links.add({ name: "bad", url, kind: "ticket" });
    assert.equal(out.ok, false, `${url} must be refused`);
    assert.equal(out.cap, "link-url");
    assert.match(out.error, /http\(s\) url/);
    assert.ok(out.error.includes(url), `the refusal names the url it refused: ${out.error}`);
  }
  const missing = links.add({ name: "no kind", url: JIRA });
  assert.equal(missing.ok, false);
  assert.equal(missing.cap, "link-kind");
  assert.match(missing.error, /kind is required/);
  const foreign = links.add({ name: "no kind", url: JIRA, kind: "spreadsheet" });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.cap, "link-kind");
  assert.match(foreign.error, /not one of them/);
  assert.equal(links.all().length, 0, "nothing was written by any refusal");
  assert.equal(existsSync(box.linksFile), false);
});

test("the caps refuse instead of clipping, and LINKS_MAX bounds one initiative", (t) => {
  const box = sandbox(t);
  const { links } = box.make();
  const longName = "n".repeat(LINK_NAME_MAX + 1);
  const name = links.add({ name: longName, url: JIRA, kind: "ticket" });
  assert.equal(name.ok, false);
  assert.equal(name.cap, "link-title");
  const desc = links.add({ name: "x", url: JIRA, kind: "ticket", description: "d".repeat(501) });
  assert.equal(desc.ok, false);
  assert.equal(desc.cap, "link-description");
  const longUrl = `https://example.test/${"p".repeat(2100)}`;
  const url = links.add({ name: "x", url: longUrl, kind: "ticket" });
  assert.equal(url.ok, false);
  assert.equal(url.cap, "link-url");
  assert.match(url.error, /at most 2048/);

  // A full initiative refuses the 101st link with the count in its sentence.
  for (let i = 0; i < 100; i += 1) {
    const out = links.add({ name: `link ${i}`, url: `https://example.test/${i}`, kind: "unknown", initiative: "init_full" });
    assert.equal(out.ok, true, out.error);
  }
  assert.equal(links.countForInitiative("init_full"), 100);
  const over = links.add({ name: "one more", url: "https://example.test/one-more", kind: "unknown", initiative: "init_full" });
  assert.equal(over.ok, false);
  assert.equal(over.cap, "links");
  assert.match(over.error, /already holds 100 links/);
});

test("a no-initiative link survives a detach, and put away is soft", (t) => {
  const box = sandbox(t);
  const { links } = box.make();
  const made = links.add({ name: "board-wide", url: JIRA, kind: "ticket" });
  assert.equal(made.ok, true);
  assert.equal(links.countForInitiative("init_a"), 0);
  assert.deepEqual(links.listForInitiative("init_a"), []);

  const filed = links.add({ name: "board-wide", url: JIRA, kind: "ticket", initiative: "init_a" });
  assert.equal(filed.duplicate, true);
  assert.equal(links.countForInitiative("init_a"), 1);

  const detached = links.detach({ link: made.link.id, initiative: "init_a" });
  assert.equal(detached.ok, true);
  const row = links.byId(made.link.id);
  assert.ok(row, "the record is still there with no chip");
  assert.deepEqual(row.initiatives, []);
  assert.equal(links.all().length, 1);

  const put = links.archive({ id: row.id, by: "reader" });
  assert.equal(put.ok, true);
  assert.equal(links.all().length, 0);
  assert.equal(links.archived().length, 1);
  assert.ok(links.byId(row.id).archivedAt);
  const back = links.restore({ id: row.id });
  assert.equal(back.ok, true);
  assert.equal(links.all().length, 1);
  assert.equal(links.byId(row.id).archivedAt, null);

  // An add of a put-away url brings it back rather than leaving a hidden row behind a duplicate answer.
  links.archive({ id: row.id });
  const readd = links.add({ name: "board-wide", url: JIRA, kind: "ticket" });
  assert.equal(readd.ok, true);
  assert.equal(readd.duplicate, true);
  assert.equal(links.byId(row.id).archivedAt, null);
});

test("the initiative pane reads and writes the one registry, and archiving an initiative never deletes a link", (t) => {
  const box = sandbox(t);
  box.writeInitiatives(LEGACY);
  const { links, initiatives } = box.make();
  links.applyMigration(initiatives);

  assert.deepEqual(
    initiatives.linksFor("init_a").map((l) => l.title),
    ["the ticket, new wording", "the document"],
    "linksFor is the registry's subset in A's own order",
  );

  const added = initiatives.addLink({ initiative: "init_a", title: "the pull request", url: PR, kind: "pull request" });
  assert.equal(added.ok, true, added.error);
  assert.equal(initiatives.linksFor("init_a").length, 3);
  const pr = links.byUrl(PR);
  assert.deepEqual(pr.initiatives.map((m) => m.id).sort(), ["init_a", "init_b"]);

  const edited = initiatives.editLink({ initiative: "init_a", link: pr.id, title: "the pull request, renamed", kind: "pull request" });
  assert.equal(edited.ok, true, edited.error);
  assert.equal(links.byId(pr.id).name, "the pull request, renamed");
  assert.equal(initiatives.linksFor("init_b")[1].title, "the pull request, renamed", "the other pane sees the same rename");

  const ids = initiatives.linksFor("init_a").map((l) => l.id);
  const reordered = initiatives.reorderLinks({ initiative: "init_a", ids: [ids[2], ids[0], ids[1]] });
  assert.equal(reordered.ok, true, reordered.error);
  assert.deepEqual(
    initiatives.linksFor("init_a").map((l) => l.id),
    [ids[2], ids[0], ids[1]],
    "the pane's order is the registry's membership order",
  );

  // The pane's Delete takes the chip off THIS initiative; the row stays, and B still holds it.
  const removed = initiatives.deleteLink({ initiative: "init_a", link: pr.id });
  assert.equal(removed.ok, true, removed.error);
  assert.equal(links.byId(pr.id) !== null, true, "the link itself is not deleted");
  assert.deepEqual(links.byId(pr.id).initiatives.map((m) => m.id), ["init_b"]);
  assert.equal(initiatives.linksFor("init_a").length, 2);

  // PUT THE INITIATIVE AWAY. Its links stay on the board, with their membership, so Restore brings them back.
  const archived = initiatives.archive({ id: "init_b", by: "reader" });
  assert.equal(archived.ok, true, archived.error);
  const ticket = links.byUrl(JIRA);
  assert.deepEqual(ticket.initiatives.map((m) => m.id).sort(), ["init_a", "init_b"]);
  assert.equal(ticket.archivedAt, null, "archiving an initiative does not put a link away");
  assert.equal(links.byId(pr.id).initiatives.length, 1);
});

test("the boot migration logs its dry run before it applies, and a boot with nothing to fold is a no-op", (t) => {
  const box = sandbox(t);
  box.writeInitiatives(LEGACY);
  const { links, initiatives } = box.make();
  const lines = [];
  const out = migrateLinksOnBoot({ links, initiatives, log: (line) => lines.push(String(line)) });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.changed, true);
  assert.ok(lines.some((l) => l.startsWith("links: migration dry run - 2 initiatives, 4 links read")), lines.join("\n"));
  assert.ok(lines.some((l) => l.startsWith("links: would create")), lines.join("\n"));
  assert.ok(lines.some((l) => l.startsWith("links: would update")), lines.join("\n"));
  assert.equal(box.readLinks().links.length, 3);

  // A second boot, off the same bytes: already, and no line that says it changed anything.
  const second = box.make();
  const again = [];
  const out2 = migrateLinksOnBoot({ links: second.links, initiatives: second.initiatives, log: (line) => again.push(String(line)) });
  assert.equal(out2.already, true);
  assert.deepEqual(again, []);
});

test("an amend can clear every chip and the description, and the row stays a no-initiative row", (t) => {
  const box = sandbox(t);
  const { links } = box.make();
  const made = links.add({ name: "a reference", url: JIRA, description: "why it matters", kind: "ticket", initiative: "init_a" });
  assert.equal(made.ok, true, made.error);
  assert.equal(made.link.initiatives.length, 1);

  const cleared = links.amend({ id: made.link.id, description: "", initiatives: [] });
  assert.equal(cleared.ok, true, cleared.error);
  assert.equal(cleared.changed, true);
  const row = links.byId(made.link.id);
  assert.ok(row, "the record is still there");
  assert.deepEqual(row.initiatives, [], "every chip was taken off");
  assert.equal(row.description, "", "the description the reader cleared stayed cleared");
  assert.equal(row.name, "a reference");
  assert.equal(links.all().length, 1);
  assert.deepEqual(links.listForInitiative("init_a"), []);
});

test("normaliseLinkUrl is the uniqueness key: the fragment goes, the query stays", () => {
  assert.equal(normaliseLinkUrl(`${JIRA}/#comment-1`), JIRA);
  assert.equal(normaliseLinkUrl(`${JIRA}?filter=10000`), `${JIRA}?filter=10000`);
  assert.equal(normaliseLinkUrl("HTTPS://JIRA.PROG.SEFL.COM/browse/DMR-39015"), JIRA);
  assert.deepEqual(LINK_KINDS, ["ticket", "documentation", "pull request", "unknown"]);
});
