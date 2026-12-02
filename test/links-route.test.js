// THE LINKS PREFIX OVER A REAL SERVER: the one read the Links tab draws and every write the tab and an assistant make.
//
// What this file is really pinning:
//
//   * THE FOLD HAPPENS ONCE, AT BOOT, AND THE READ SAYS SO. An initiatives.json carrying per-initiative links is
//     folded into links.json before the first request answers, `migratedFrom` names the counts, and a second POST of
//     the migration answers `already` with no change.
//   * ONE ROW PER URL, EVERY FIELD THE TAB DRAWS. Two initiatives that hold the same ticket are ONE row with two
//     chips, each chip carrying the initiative's title (the tooltip's words), the newest wording on the row, and each
//     initiative's own order on its own membership.
//   * THE PANE AND THE TAB CANNOT DRIFT. GET /api/initiatives draws the same links, in the same order, from the same
//     registry.
//   * THE STORE'S RULES ARE THE DOOR'S. `file:` and `javascript:` urls and a missing kind are 400s with the store's
//     sentence; an unreadable store is a 409 whose bytes are left exactly as they were.
//   * PUT AWAY IS SOFT and DETACH KEEPS THE ROW: archive takes a link out of the active list, Restore returns it,
//     and taking one initiative's chip off never deletes the reference.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-links-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
const initiativesFile = path.join(sandbox, "logs", "initiatives.json");
const linksFile = path.join(sandbox, "logs", "links.json");

const JIRA = "https://jira.prog.sefl.com/browse/DMR-39015";
const PR = "https://github.com/JLRoper/agent-worktree-gui/pull/980";
const DOC = "https://confluence.prog.sefl.com/display/MENU/Okta+login";

// THE LEGACY DOCUMENT, written before the boot: the fold this row is about has to happen on the first read.
mkdirSync(path.join(sandbox, "logs"), { recursive: true });
writeFileSync(
  initiativesFile,
  JSON.stringify(
    {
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
    },
    null,
    2,
  ),
  "utf8",
);

const panel = await boot({ dir: sandbox, config: { initiativesFile, linksFile } });
after(() => panel.stop());
const base = panel.base;

const get = async (route) => {
  const r = await fetch(`${base}${route}`);
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const send = async (method, route, body) => {
  const r = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a refusal that is not JSON is still a refusal, and the status names it */
  }
  return { status: r.status, json, text };
};
const stored = () => JSON.parse(readFileSync(linksFile, "utf8"));
const rowOf = (doc, url) => (doc.links || []).find((l) => l.url === url) || null;
const initiativeCard = async (id) => {
  const out = await get("/api/initiatives");
  assert.equal(out.status, 200);
  return (out.json.initiatives || []).find((init) => init.id === id) || null;
};

test("the boot fold answers on the first read, with the counts it folded", async () => {
  const out = await get("/api/links");
  assert.equal(out.status, 200, JSON.stringify(out.json));
  const doc = out.json;
  assert.equal(doc.readable, true);
  assert.equal(doc.file, linksFile);
  assert.equal(doc.links.length, 3, "A's ticket and document and B's pull request - B's ticket joined the one row");
  assert.equal(doc.archived.length, 0);
  assert.equal(doc.counts.links, 3);
  assert.equal(doc.counts.noInitiative, 0);
  assert.equal(doc.migratedFrom.links, 4);
  assert.equal(doc.migratedFrom.initiatives, 2);
  assert.deepEqual(doc.caps, { linkTitle: 120, linkDescription: 500, linkUrl: 2048, links: 100 });
  assert.deepEqual(doc.linkKinds, ["ticket", "documentation", "pull request", "unknown"]);
  assert.deepEqual(
    doc.initiatives.map((init) => init.title).sort(),
    ["A later piece", "A piece of work"],
    "the chips' words come with the read",
  );
  assert.equal(stored().links.length, 3);
});

test("one row per url: two chips with their initiative's title, the newest wording, each order kept", async () => {
  const out = await get("/api/links");
  const ticket = rowOf(out.json, JIRA);
  assert.ok(ticket, "the normalised url is the key");
  assert.equal(ticket.name, "the ticket, new wording");
  assert.equal(ticket.description, "the ticket both pieces use");
  assert.deepEqual(
    ticket.initiatives.map((m) => [m.id, m.title, m.order]).sort(),
    [
      ["init_a", "A piece of work", 1],
      ["init_b", "A later piece", 1],
    ],
    "each chip names its initiative, which is the words the tooltip draws",
  );

  const a = await initiativeCard("init_a");
  assert.deepEqual(
    a.links.map((l) => [l.title, l.order]),
    [
      ["the ticket, new wording", 1],
      ["the document", 2],
    ],
    "the pane draws the registry's subset in the reader's order",
  );
  assert.equal(a.linkCount, 2);
  const b = await initiativeCard("init_b");
  assert.deepEqual(
    b.links.map((l) => [l.title, l.order]),
    [
      ["the ticket, new wording", 1],
      ["the pull request", 2],
    ],
  );
});

test("an add from the tab files one row under several initiatives, and an add with none is a real row", async () => {
  // The tier governs the MAP, not links: this row needs a third initiative to attach, so it is made freely first.
  const tier = await send("POST", "/api/settings/initiative-tier", { tier: "remove" });
  assert.equal(tier.status, 200, tier.text);
  const made = await send("POST", "/api/initiatives", { title: "A third piece" });
  assert.equal(made.status, 201, made.text);
  const third = made.json.initiative.id;

  const added = await send("POST", "/api/links", {
    name: "the ticket",
    url: JIRA,
    description: "the ticket both pieces use",
    kind: "ticket",
    initiatives: ["init_a", third],
  });
  assert.equal(added.status, 200, added.text);
  assert.equal(added.json.duplicate, true, "the url already had a row");
  assert.equal(added.json.changed, true, "the third initiative's chip was added");
  assert.deepEqual(
    added.json.link.initiatives.map((m) => m.id).sort(),
    ["init_a", "init_b", third],
  );

  const nowhere = await send("POST", "/api/links", { name: "the runbook", url: DOC.replace("Okta+login", "Runbook"), kind: "documentation" });
  assert.equal(nowhere.status, 201, nowhere.text);
  assert.deepEqual(nowhere.json.link.initiatives, [], "no initiative is a real answer");
  assert.equal(nowhere.json.counts.noInitiative, 1);

  const read = await get("/api/links");
  assert.equal(read.json.links.length, 4);
  const runbook = read.json.links.find((l) => l.initiatives.length === 0);
  assert.ok(runbook, "the no-initiative row is drawn by the read");
});

test("file: and javascript: urls and a missing kind are refused at the door, and nothing is written", async () => {
  const before = readFileSync(linksFile, "utf8");
  for (const url of ["file:///C:/secrets.txt", "javascript:alert(1)"]) {
    const out = await send("POST", "/api/links", { name: "bad", url, kind: "ticket" });
    assert.equal(out.status, 400, `${url}: ${out.text}`);
    assert.equal(out.json.ok, false);
    assert.match(out.json.error, /http\(s\) url/);
  }
  const noKind = await send("POST", "/api/links", { name: "no kind", url: "https://example.test/x" });
  assert.equal(noKind.status, 400);
  assert.match(noKind.json.error, /kind is required/);
  const foreign = await send("POST", "/api/links", { name: "no kind", url: "https://example.test/y", kind: "spreadsheet" });
  assert.equal(foreign.status, 400);
  assert.match(foreign.json.error, /not one of them/);
  assert.equal(readFileSync(linksFile, "utf8"), before, "a refusal wrote nothing");
});

test("an amend renames one row for every surface, and refuses a url another row already holds", async () => {
  const read = await get("/api/links");
  const pr = rowOf(read.json, PR);
  const amended = await send("PATCH", "/api/links", { id: pr.id, name: "the pull request, renamed", description: "shipped by", initiatives: ["init_b"] });
  assert.equal(amended.status, 200, amended.text);
  assert.equal(amended.json.link.name, "the pull request, renamed");
  assert.deepEqual(amended.json.fields, ["name", "description"]);
  const b = await initiativeCard("init_b");
  assert.equal(b.links.find((l) => l.id === pr.id).title, "the pull request, renamed");

  const clash = await send("PATCH", "/api/links", { id: pr.id, url: JIRA });
  assert.equal(clash.status, 400);
  assert.equal(clash.json.duplicate, true);
  assert.match(clash.json.error, /already another row/);

  const detached = await send("POST", "/api/links/detach", { link: pr.id, initiative: "init_b" });
  assert.equal(detached.status, 200, detached.text);
  assert.deepEqual(detached.json.link.initiatives, []);
  assert.ok(rowOf(detached.json, PR), "the row itself stays, with no chip");
});

test("put away is soft, restore returns the row where it was, and the migration is already done", async () => {
  const read = await get("/api/links");
  const doc = rowOf(read.json, PR);
  const away = await send("POST", "/api/links/archive", { id: doc.id });
  assert.equal(away.status, 200, away.text);
  assert.ok(away.json.link.archivedAt);
  assert.equal(rowOf(away.json, PR), null, "the active list no longer draws it");
  assert.equal(away.json.archived.length, 1);
  assert.equal(away.json.archived[0].id, doc.id);

  const back = await send("POST", "/api/links/restore", { id: doc.id });
  assert.equal(back.status, 200, back.text);
  assert.equal(back.json.link.archivedAt, null);
  assert.ok(rowOf(back.json, PR));
  assert.equal(back.json.archived.length, 0);

  const migrate = await send("POST", "/api/links/migrate", { dryRun: true });
  assert.equal(migrate.status, 200, migrate.text);
  assert.equal(migrate.json.already, true, "the boot fold marked the file");
  assert.deepEqual(migrate.json.changes, []);
});

test("an unreadable links store is a 409 with the store's sentence, and its bytes are left alone", async () => {
  const broken = "{ this is not json";
  writeFileSync(linksFile, broken, "utf8");
  const read = await get("/api/links");
  assert.equal(read.status, 409);
  assert.equal(read.json.readable, false);
  assert.match(read.json.error, /could not be read/);
  const write = await send("POST", "/api/links", { name: "x", url: "https://example.test/z", kind: "unknown" });
  assert.equal(write.status, 409);
  assert.equal(write.json.refused, "unreadable");
  assert.match(write.json.error, /it was NOT overwritten/);
  assert.equal(readFileSync(linksFile, "utf8"), broken, "the bytes were not repaired or replaced");
});
