// THE LINKS WIRE AND THE TASK KEY IT CARRIES: routes/links.js over the real store, with the queue answers stubbed.
//
// WHY THIS FILE EXISTS. The Links tab draws a row's task owner from THREE facts that must not be confused:
//
//   * the STORED KEY is assistant-qualified (`{ assistant, id }`), because two assistants' queues reuse #708;
//   * the OWNER'S NAME, TITLE AND STATE are NOT stored - they are read through the route's `owners` adapter on every
//     GET, so a rename or a finished row cannot be answered from a stale copy;
//   * a DERIVED key is parsed from the row's own text ONCE, marked `derived`, and only when exactly one queue holds
//     that number. Two holders writes nothing; a task that left its queue keeps the key and reports `found: false`,
//     which is the row's "no longer there" state (the press still has an assistant to open).
//
// The route is exercised as the server mounts it - the returned handler, called with the paths and a captured
// sendJson - so this is the wire shape the page receives, not a copy of it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Links } from "../lib/links.js";
import { createLinksRoutes } from "../routes/links.js";

const PR = "https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12";
const JIRA = "https://jira.prog.sefl.com/browse/DMR-44921";

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-links-task-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const file = path.join(dir, "links.json");
  const links = new Links({ file, log: () => {} });
  return { dir, file, links };
}

const INITIATIVES = {
  initiativeById: (id) => (String(id) === "init_a" ? { id: "init_a", title: "A piece of work" } : null),
  initiativeList: () => [{ id: "init_a", title: "A piece of work" }],
  archivedList: () => [],
};

// The adapter server.js hands the route, with the queue answers a test can move between reads. `found` is the live
// fact: the task is in that assistant's queue right now.
function queueWorld() {
  const world = {
    holders: { 708: ["assistant-2"], 800: ["assistant-2", "assistant-3"] },
    owners: {
      "assistant-2": { name: "Assistant #2", label: "Manager 2", found: true, title: "Links tab: kind and owner", state: "done" },
      "assistant-3": { name: "Assistant #3", label: "Manager 3", found: true, title: "another row", state: "queued" },
    },
  };
  return {
    world,
    adapter: {
      taskHolders: (id) => world.holders[String(id)] || [],
      taskOwnerOf: (own, id) => {
        const base = world.owners[String(own)];
        if (!base) return null;
        return { assistantId: String(own), name: base.name, label: base.label, found: base.found, title: base.title, state: base.state };
      },
    },
  };
}

function mount(links, owners) {
  // Each call gets its own handler and its own captured answer, because sendJson is per-request in the server's
  // transport and a shared one would let a stale response answer a later call.
  return (route, opts = {}) =>
    new Promise((resolve, reject) => {
      const req = { method: opts.method || "GET", body: opts.body || null, headers: {} };
      const res = { statusCode: 0 };
      const h = createLinksRoutes({
        links,
        initiatives: INITIATIVES,
        owners,
        getConfig: () => ({}),
        sendJson: (_res, status, payload) => resolve({ status, json: JSON.parse(JSON.stringify(payload ?? {})) }),
        readBody: async () => opts.body || {},
        authorised: () => true,
        log: () => {},
      });
      h(req, res, route, new URL(`http://panel.test${route}`)).catch(reject);
    });
}

test("a legacy row that names one queue's #708 gets a DERIVED key, and the owner's name comes back with it", async (t) => {
  const { file, links } = sandbox(t);
  const { adapter } = queueWorld();
  const added = links.add({ name: "IT/picture-viewer-lib PR 12 - DMR-44921 downloadUnknownTypes (Farich)", description: "Review row #708 - opened 2026-12-01T19:56Z; the library half of the same DMR", url: PR, kind: "pull request", initiative: "init_a" });
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.equal(added.link.task, null, "the add itself stores no key: the derivation happens on the read");

  const ask = mount(links, adapter);
  const out = await ask("/api/links");
  assert.equal(out.status, 200);
  const row = out.json.links.find((l) => l.url === PR);
  assert.deepEqual(row.task, { assistant: "assistant-2", id: 708, derived: true });
  assert.deepEqual(
    { name: row.owner.name, label: row.owner.label, found: row.owner.found, title: row.owner.title, state: row.owner.state },
    { name: "Assistant #2", label: "Manager 2", found: true, title: "Links tab: kind and owner", state: "done" },
    "the owner is read through the adapter, not copied onto the link",
  );
  // The key is recorded ONCE, marked derived, and the record keeps no name.
  const stored = JSON.parse(readFileSync(file, "utf8")).links.find((l) => l.url === PR);
  assert.deepEqual(stored.task, { assistant: "assistant-2", id: 708, derived: true });
  assert.equal(stored.owner, undefined, "no owner copy is written into the store");
});

test("a row that names no row, a row nobody holds, and a row TWO queues hold all stay unowned", async (t) => {
  const { links } = sandbox(t);
  const { adapter } = queueWorld();
  links.add({ name: "the ticket", description: "just a reference, no row named", url: JIRA, kind: "ticket", initiative: "init_a" });
  links.add({ name: "a row nobody holds", description: "see row #999 for the old wording", url: "https://example.test/a", kind: "documentation", initiative: "init_a" });
  links.add({ name: "a reused number", description: "follow-up to #800", url: "https://example.test/b", kind: "documentation", initiative: "init_a" });

  const out = await mount(links, adapter)("/api/links");
  const byUrl = (url) => out.json.links.find((l) => l.url === url);
  assert.equal(byUrl(JIRA).task, null, "no id in the text is not a key");
  assert.equal(byUrl("https://example.test/a").task, null, "an id nobody holds is not a key");
  assert.equal(byUrl("https://example.test/b").task, null, "two holders is not a guess");
  assert.equal(byUrl("https://example.test/b").owner, null);
});

test("the owner is re-read on every GET: a task that left its queue reports found false and keeps the key", async (t) => {
  const { links } = sandbox(t);
  const { world, adapter } = queueWorld();
  links.add({ name: "the pull request", description: "Review row #708", url: PR, kind: "pull request", initiative: "init_a" });
  const ask = mount(links, adapter);
  const first = await ask("/api/links");
  assert.equal(first.json.links.find((l) => l.url === PR).owner.found, true);

  world.owners["assistant-2"].found = false;
  const second = await ask("/api/links");
  const row = second.json.links.find((l) => l.url === PR);
  assert.deepEqual(row.task, { assistant: "assistant-2", id: 708, derived: true }, "the key survives: there is still an assistant to open");
  assert.equal(row.owner.found, false, "the task is gone from the queue, and the read says so");
  assert.equal(row.owner.name, "Assistant #2", "the assistant is still on the board, so its name is still known");
});

test("an explicit assistant-qualified key is stored as given, and a new row is derived from its own text", async (t) => {
  const { file, links } = sandbox(t);
  const { adapter } = queueWorld();
  const ask = mount(links, adapter);

  const explicit = await ask("/api/links", {
    method: "POST",
    body: { name: "the ticket", url: JIRA, kind: "ticket", initiative: "init_a", task: { assistant: "assistant-3", id: 12 } },
  });
  assert.equal(explicit.status, 201, JSON.stringify(explicit.json));
  assert.deepEqual(explicit.json.link.task, { assistant: "assistant-3", id: 12, derived: false }, "a caller's key is a record, not a derivation");
  assert.equal(explicit.json.link.owner.name, "Assistant #3");

  const derived = await ask("/api/links", {
    method: "POST",
    body: { name: "a follow-up", url: "https://example.test/follow-up", description: "the same thread as #708", kind: "documentation", initiative: "init_a" },
  });
  assert.equal(derived.status, 201, JSON.stringify(derived.json));
  assert.deepEqual(derived.json.link.task, { assistant: "assistant-2", id: 708, derived: true }, "a new row's text is derived the same way");
  const stored = JSON.parse(readFileSync(file, "utf8")).links.find((l) => l.url === "https://example.test/follow-up");
  assert.deepEqual(stored.task, { assistant: "assistant-2", id: 708, derived: true });
});
