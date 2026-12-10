// The links section's wire half, over a real server in a sandbox: the four endpoints an assistant (or the tab) files a
// reference through.
//
// What this file is really pinning:
//
//   * THE FOUR PATHS ARE THE CONTRACT. POST /api/initiatives/<id>/links adds, PATCH .../links/<linkId> edits,
//     DELETE removes, POST .../links/reorder sets the order - each answered with the whole document the next GET would
//     answer, so a caller never has to re-read to find the row it just wrote.
//   * THE KIND IS REFUSED AT THE DOOR, not in the page. A missing kind, a foreign kind and a url that is not http(s)
//     are 400s carrying the store's sentence; the pre-fill is a convenience and this route is the guard.
//   * THE ORDER IS THE WHOLE SECTION. A reorder that names a partial list is refused and the stored order is untouched.
//   * THE SECTION IS INITIATIVE-ONLY. A link written on one initiative is absent from another's read, and an unknown
//     initiative is a 404 on every one of the four paths.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boot, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-initiative-links-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
const initiativesFile = path.join(sandbox, "logs", "initiatives.json");
const linksFile = path.join(sandbox, "logs", "links.json");

const panel = await boot({ dir: sandbox, config: { initiativesFile, linksFile } });
after(() => panel.stop());
const base = panel.base;

const send = async (method, route, body) => {
  const r = await fetch(`${base}${route}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a refusal that is not JSON is still a refusal; the assertion below names the status */
  }
  return { status: r.status, json, text };
};
const get = async (route) => {
  const r = await fetch(`${base}${route}`);
  return { status: r.status, json: await r.json() };
};
const cardOf = (doc, id) => (doc.initiatives || []).find((i) => i.id === id);
// THE ONE REGISTRY IS THE STORE NOW. A row belongs to an initiative through its membership, and its position is the
// membership's own `order`; this projects exactly what the pane draws, in the pane's order.
const linksOf = (id) => {
  const doc = JSON.parse(readFileSync(linksFile, "utf8"));
  return (Array.isArray(doc.links) ? doc.links : [])
    .filter((l) => !l.archivedAt && (Array.isArray(l.initiatives) ? l.initiatives : []).some((m) => m.id === id))
    .map((l) => {
      const member = l.initiatives.find((m) => m.id === id);
      return { ...l, title: l.name, order: member.order };
    })
    .sort((a, b) => a.order - b.order);
};

const JIRA = "https://jira.prog.sefl.com/browse/DMR-39015";
const PR = "https://github.com/JLRoper/agent-worktree-gui/pull/980";
const DOC = "https://confluence.prog.sefl.com/display/MENU/Okta+login";

// A free create: the tier governs the MAP, and this row is about links on a record that already exists.
const tier = await post(base, "/api/settings/initiative-tier", { body: { tier: "remove" } });
assert.equal(tier.status, 200, tier.text);

const created = await post(base, "/api/initiatives", { body: { title: "Links route", description: "the four link endpoints" } });
assert.equal(created.status, 201, created.text);
const initId = created.json.initiative.id;
const other = await post(base, "/api/initiatives", { body: { title: "Another initiative" } });
assert.equal(other.status, 201, other.text);
const otherId = other.json.initiative.id;

test("the read starts with no links, and the caps and the kind vocabulary ride it", async () => {
  const out = await get("/api/initiatives");
  assert.equal(out.status, 200);
  const card = cardOf(out.json, initId);
  assert.ok(card, "the initiative is on the read");
  assert.deepEqual(card.links, []);
  assert.equal(card.linkCount, 0);
  assert.deepEqual(
    { title: out.json.caps.linkTitle, description: out.json.caps.linkDescription, url: out.json.caps.linkUrl, links: out.json.caps.links },
    { title: 120, description: 500, url: 2048, links: 100 },
  );
  assert.deepEqual(out.json.caps.linkKinds, ["ticket", "documentation", "pull request", "unknown"]);
});

let ticketId = "";
test("POST adds a link, 201, and the answer is the whole document with the row and its position", async () => {
  const out = await send("POST", `/api/initiatives/${initId}/links`, { title: "the ticket", description: "where this started", url: JIRA, kind: "ticket" });
  assert.equal(out.status, 201, out.text);
  assert.equal(out.json.ok, true);
  assert.equal(out.json.changed, true);
  assert.equal(out.json.asked, false, "a link write never parks a permission question");
  const link = out.json.link;
  assert.match(link.id, /^link_/);
  assert.deepEqual({ title: link.title, description: link.description, url: link.url, kind: link.kind, order: link.order }, { title: "the ticket", description: "where this started", url: JIRA, kind: "ticket", order: 1 });
  // THE ADDED STAMP RIDES THE ANSWER AND THE READ THE PANE USES (row 1181): the POST's own row, the store's row, and the
  // card on a fresh GET all carry the same instant, so the section can draw a date the moment it adopts the answer.
  assert.ok(!Number.isNaN(Date.parse(link.createdAt)), `the new row carries its added stamp: ${link.createdAt}`);
  assert.equal(cardOf(out.json, initId).links[0].createdAt, link.createdAt, "the answer's card carries it");
  const reread = await get("/api/initiatives");
  assert.equal(cardOf(reread.json, initId).links[0].createdAt, link.createdAt, "and so does a fresh GET - the read every pane view goes through");
  assert.equal(cardOf(out.json, initId).links.length, 1, "the answer carries the document the next GET would answer");
  ticketId = link.id;
  assert.equal(linksOf(initId).length, 1, "and the store holds it");
});

test("POST refuses a missing kind, a foreign kind and a non-http url - by name, before anything is written", async () => {
  const missing = await send("POST", `/api/initiatives/${initId}/links`, { title: "no kind", url: PR });
  assert.equal(missing.status, 400, missing.text);
  assert.match(missing.json.error, /kind is required/);
  const foreign = await send("POST", `/api/initiatives/${initId}/links`, { title: "an epic", url: PR, kind: "epic" });
  assert.equal(foreign.status, 400, foreign.text);
  assert.match(foreign.json.error, /kind is required/);
  const badUrl = await send("POST", `/api/initiatives/${initId}/links`, { title: "a file", url: "file:///etc/passwd", kind: "documentation" });
  assert.equal(badUrl.status, 400, badUrl.text);
  assert.match(badUrl.json.error, /http\(s\)/);
  assert.equal(linksOf(initId).length, 1, "only the first link is in the store");
});

test("a second paste of the same url is not a second row: the row is kept and the newest wording wins", async () => {
  const out = await send("POST", `/api/initiatives/${initId}/links`, { title: "the ticket again", url: JIRA, kind: "ticket" });
  assert.equal(out.status, 200, out.text);
  assert.equal(out.json.changed, true, "the newest name is a change, and it wins");
  assert.equal(out.json.duplicate, true);
  assert.equal(out.json.link.id, ticketId);
  assert.equal(linksOf(initId).length, 1);
  assert.equal(linksOf(initId)[0].title, "the ticket again");
});

let prId = "";
test("PATCH edits the words and the kind, and keeps the id and the position", async () => {
  const added = await send("POST", `/api/initiatives/${initId}/links`, { title: "the pull request", url: PR, kind: "pull request" });
  assert.equal(added.status, 201, added.text);
  prId = added.json.link.id;
  assert.equal(added.json.link.order, 2);

  const patched = await send("PATCH", `/api/initiatives/${initId}/links/${prId}`, { title: "the pull request that ships it", kind: "documentation", url: DOC });
  assert.equal(patched.status, 200, patched.text);
  assert.equal(patched.json.changed, true);
  assert.deepEqual(patched.json.fields.slice().sort(), ["kind", "title", "url"]);
  assert.equal(patched.json.link.id, prId);
  assert.equal(patched.json.link.order, 2);
  // AN EDIT MOVES THE WORDS, NOT THE ADDED STAMP: the date the section draws is when the row joined the initiative.
  assert.equal(patched.json.link.createdAt, added.json.link.createdAt, "the added stamp survives an edit");
  const storedRow = linksOf(initId).find((l) => l.id === prId);
  assert.deepEqual({ title: storedRow.title, kind: storedRow.kind, url: storedRow.url }, { title: "the pull request that ships it", kind: "documentation", url: DOC });

  const noKind = await send("PATCH", `/api/initiatives/${initId}/links/${prId}`, { kind: "" });
  assert.equal(noKind.status, 400, noKind.text);
  assert.match(noKind.json.error, /kind is required/);
  const badUrl = await send("PATCH", `/api/initiatives/${initId}/links/${prId}`, { url: "javascript:alert(1)" });
  assert.equal(badUrl.status, 400, badUrl.text);
  const absent = await send("PATCH", `/api/initiatives/${initId}/links/link_nope`, { title: "x" });
  assert.equal(absent.status, 404, absent.text);
});

test("POST reorder writes the whole order, and a partial or foreign list is refused", async () => {
  const moved = await send("POST", `/api/initiatives/${initId}/links/reorder`, { ids: [prId, ticketId] });
  assert.equal(moved.status, 200, moved.text);
  assert.equal(moved.json.changed, true);
  assert.deepEqual(moved.json.links.map((l) => [l.id, l.order]), [[prId, 1], [ticketId, 2]]);
  assert.deepEqual(linksOf(initId).map((l) => l.id), [prId, ticketId], "the store is in the new order");

  const partial = await send("POST", `/api/initiatives/${initId}/links/reorder`, { ids: [ticketId] });
  assert.equal(partial.status, 400, partial.text);
  assert.match(partial.json.error, /every link id/);
  const foreign = await send("POST", `/api/initiatives/${initId}/links/reorder`, { ids: [ticketId, "link_nope"] });
  assert.equal(foreign.status, 404, foreign.text);
  const repeated = await send("POST", `/api/initiatives/${initId}/links/reorder`, { ids: [ticketId, ticketId] });
  assert.equal(repeated.status, 400, repeated.text);
  assert.deepEqual(linksOf(initId).map((l) => l.id), [prId, ticketId], "a refused reorder leaves the order alone");
});

test("DELETE removes one link and the answer carries the rows that remain", async () => {
  const out = await send("DELETE", `/api/initiatives/${initId}/links/${ticketId}`, {});
  assert.equal(out.status, 200, out.text);
  assert.equal(out.json.changed, true);
  assert.equal(out.json.deleted.id, ticketId);
  assert.deepEqual(out.json.links.map((l) => [l.id, l.order]), [[prId, 1]]);
  assert.deepEqual(linksOf(initId).map((l) => l.id), [prId]);
  const again = await send("DELETE", `/api/initiatives/${initId}/links/${ticketId}`, {});
  assert.equal(again.status, 404, again.text);
});

test("the section is per initiative, and an unknown initiative is a 404 on all four paths", async () => {
  const onOther = await get("/api/initiatives");
  assert.deepEqual(cardOf(onOther.json, otherId).links, [], "the other card has none of this section");
  const wrong = await send("POST", `/api/initiatives/${otherId}/links`, { title: "on the other", url: JIRA, kind: "ticket" });
  assert.equal(wrong.status, 200, wrong.text);
  assert.equal(wrong.json.duplicate, true, "the url already had a row, and this press added a chip to it");
  assert.equal(linksOf(initId).length, 1, "writing on one card never touches another");
  assert.equal(linksOf(otherId).length, 1);

  const nowhereAdd = await send("POST", "/api/initiatives/init_nope/links", { title: "x", url: JIRA, kind: "ticket" });
  assert.equal(nowhereAdd.status, 404, nowhereAdd.text);
  const nowhereEdit = await send("PATCH", "/api/initiatives/init_nope/links/link_x", { title: "x" });
  assert.equal(nowhereEdit.status, 404, nowhereEdit.text);
  const nowhereDelete = await send("DELETE", "/api/initiatives/init_nope/links/link_x", {});
  assert.equal(nowhereDelete.status, 404, nowhereDelete.text);
  const nowhereReorder = await send("POST", "/api/initiatives/init_nope/links/reorder", { ids: [] });
  assert.equal(nowhereReorder.status, 404, nowhereReorder.text);
});

test("the method guard is the route's own: GET on a link path is a 405, not a silent read", async () => {
  const out = await send("GET", `/api/initiatives/${initId}/links`, undefined);
  assert.equal(out.status, 405, out.text);
  assert.match(out.json.error, /not allowed/);
});
