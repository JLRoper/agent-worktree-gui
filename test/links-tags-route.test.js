// TAGS ACROSS THE TWO TABS, OVER A REAL SERVER (queue row 1580): ONE registry, two entry points, and a link that
// derives the tags of the initiative it is filed under.
//
// What this file pins:
//
//   * ONE REGISTRY. A tag created through POST /api/links/tags is in GET /api/initiatives/tags, and a tag created
//     through POST /api/initiatives/tags is in the `tags` the links read carries. Both tabs list the same ids.
//   * A LINK'S OWN TAGS ARE ON THE WIRE: POST/PATCH take `tagIds`, the read answers `tags` (resolved) and `tagWords`
//     (the searchable line), and an unknown id is refused BY NAME rather than stored.
//   * INHERITED TAGS ARE DERIVED AT READ TIME: a link filed under an initiative that carries a tag reads it in
//     `inheritedTags` with the card's title as its source, and it disappears when the link is detached while the
//     link's own tags stay.
//   * THE DELETE COUNTS BOTH KINDS. A tag only a card carries refuses with `carried` and `carriedLinks: 0` (the
//     link's inherited use is the card's use, not a second one); a tag only a LINK carries refuses with `carried: 0`
//     and `carriedLinks: 1`; the registry bytes are untouched by a refusal, and the confirm clears the carriers.
//   * THE WRITES ARE THE READER'S. An assistant that names itself on the tag create is refused 403 through this
//     prefix too, the rule the initiatives tag route already keeps.
//
// The tier is set to `none` for the seeding writes so an initiative create lands at once; the tag routes never consult
// the tier, and test/initiative-tier-route.test.js owns the levels.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-links-tags-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

const initiativesFile = path.join(sandbox, "logs", "initiatives.json");
const tagsFile = path.join(sandbox, "logs", "initiative-tags.json");
const linksFile = path.join(sandbox, "logs", "links.json");

const panel = await boot({ dir: sandbox, config: { initiativesFile, initiativeTagsFile: tagsFile, linksFile } });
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
    body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a refusal that is not JSON still carries a status the test can assert */
  }
  return { status: r.status, json, text };
};
const linkDoc = async () => (await get("/api/links")).json;
const tagDoc = async () => (await get("/api/initiatives/tags")).json;
const findLink = async (name) => (await linkDoc()).links.find((one) => one.name === name) || null;

const tier = await send("POST", "/api/settings/initiative-tier", { tier: "none" });
assert.equal(tier.status, 200, tier.text);

let linkOnly = "";
let cardTag = "";

test("a tag created through the links prefix is the initiatives registry's tag", async () => {
  const made = await send("POST", "/api/links/tags", { ident: "LNK", name: "used by a link", color: "sky" });
  assert.equal(made.status, 201, made.text);
  assert.equal(made.json.ok, true);
  assert.equal(made.json.tag.ident, "LNK");
  assert.match(String(made.json.tag.createdAt || ""), /^\d{4}-\d{2}-\d{2}T/);
  linkOnly = made.json.tag.id;
  const registry = await tagDoc();
  assert.deepEqual(registry.tags.map((tag) => tag.ident), ["LNK"], "the initiatives registry lists it");
  const links = await linkDoc();
  assert.equal(links.tags.readable, true);
  assert.deepEqual(links.tags.tags.map((tag) => tag.id), [linkOnly], "the links read carries the same registry");
});

test("a tag created through the initiatives prefix is on the links read", async () => {
  const made = await send("POST", "/api/initiatives/tags", { ident: "CARD", name: "used by a card", color: "violet" });
  assert.equal(made.status, 201, made.text);
  cardTag = made.json.tag.id;
  const links = await linkDoc();
  assert.deepEqual(
    links.tags.tags.map((tag) => tag.ident),
    ["LNK", "CARD"],
    "one registry, oldest first, whichever tab minted the entry",
  );
  const registry = await tagDoc();
  assert.deepEqual(registry.tags.map((tag) => tag.id), [linkOnly, cardTag]);
});

test("an assistant may not mint a tag through either prefix", async () => {
  const throughLinks = await send("POST", "/api/links/tags", { ident: "NOPE", name: "not the reader", by: "assistant-2" });
  assert.equal(throughLinks.status, 403, throughLinks.text);
  assert.match(String(throughLinks.json?.error || ""), /the reader's to create/);
  const throughInitiatives = await send("POST", "/api/initiatives/tags", { ident: "NOPE", name: "not the reader", by: "assistant-2" });
  assert.equal(throughInitiatives.status, 403, throughInitiatives.text);
  assert.deepEqual((await tagDoc()).tags.map((tag) => tag.ident), ["LNK", "CARD"], "nothing was minted");
});

let cardId = "";
let linkId = "";

test("a link carries its own tag with no initiative anywhere, and the read resolves it", async () => {
  const made = await send("POST", "/api/links", {
    name: "the runbook",
    url: "https://confluence.prog.sefl.com/display/MENU/Runbook",
    kind: "documentation",
    tagIds: [linkOnly],
  });
  assert.equal(made.status, 201, made.text);
  assert.deepEqual(made.json.link.tagIds, [linkOnly]);
  assert.deepEqual(made.json.link.tags.map((tag) => tag.ident), ["LNK"]);
  assert.deepEqual(made.json.link.inheritedTags, [], "no initiative, so nothing inherited");
  assert.equal(made.json.link.initiatives.length, 0);
  assert.match(made.json.link.tagWords, /LNK used by a link/);
  linkId = made.json.link.id;
});

test("an unknown tag id is refused by name, not stored", async () => {
  const bad = await send("POST", "/api/links", {
    name: "a row with a bad tag",
    url: "https://jira.prog.sefl.com/browse/DMR-1",
    kind: "ticket",
    tagIds: ["tag_does_not_exist"],
  });
  assert.equal(bad.status, 404, bad.text);
  assert.match(String(bad.json?.error || ""), /no such tag: tag_does_not_exist/);
  assert.equal(await findLink("a row with a bad tag"), null, "nothing was written");
});

test("a link filed under a card INHERITS the card's tags, derived on every read", async () => {
  const card = await send("POST", "/api/initiatives", { title: "Menu SSO migration", tagIds: [cardTag] });
  assert.equal(card.status, 201, card.text);
  cardId = card.json.initiative.id;
  const filed = await send("PATCH", "/api/links", { id: linkId, initiatives: [cardId] });
  assert.equal(filed.status, 200, filed.text);
  const row = await findLink("the runbook");
  assert.deepEqual(row.tags.map((tag) => tag.ident), ["LNK"], "its own tag is still the stored one");
  assert.deepEqual(row.inheritedTags.map((tag) => tag.ident), ["CARD"], "the card's tag arrives as inherited");
  assert.deepEqual(row.inheritedTags[0].from.map((one) => one.title), ["Menu SSO migration"], "the chip names its source");
  assert.deepEqual(row.tagIds, [linkOnly], "the inherited tag was NOT copied onto the link");
  assert.match(row.tagWords, /CARD used by a card/, "one search line covers both kinds");
  assert.match(row.tagWords, /LNK used by a link/);
});

test("a card tag is refused while the card carries it, and the link's inherited use is not counted twice", async () => {
  const bytesBefore = readFileSync(tagsFile, "utf8");
  const refused = await send("DELETE", "/api/initiatives/tags", { id: cardTag });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.refused, "carried");
  assert.equal(refused.json.carried, 1, "one initiative carries it");
  assert.equal(refused.json.carriedLinks, 0, "the link inherits it FROM the card, which is not a second use");
  assert.match(String(refused.json.error || ""), /1 initiative \("Menu SSO migration"\)/);
  assert.equal(readFileSync(tagsFile, "utf8"), bytesBefore, "the refused delete left the registry bytes alone");
});

test("detaching takes the inherited tags away and leaves the link's own tag", async () => {
  const out = await send("POST", "/api/links/detach", { link: linkId, initiative: cardId });
  assert.equal(out.status, 200, out.text);
  const row = await findLink("the runbook");
  assert.deepEqual(row.inheritedTags, [], "the inherited chip left with the attachment");
  assert.deepEqual(row.tags.map((tag) => tag.ident), ["LNK"], "the link's own tag survives the detach");
  assert.deepEqual(row.initiatives, []);
});

test("a tag only a link carries is refused with the link named, then the confirm clears it", async () => {
  const bytesBefore = readFileSync(tagsFile, "utf8");
  const refused = await send("DELETE", "/api/initiatives/tags", { id: linkOnly });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.json.refused, "carried");
  assert.equal(refused.json.carried, 0, "no initiative carries it");
  assert.equal(refused.json.carriedLinks, 1, "one link does");
  assert.match(String(refused.json.error || ""), /1 link \("the runbook"\)/);
  assert.equal(readFileSync(tagsFile, "utf8"), bytesBefore, "a refusal writes nothing");
  assert.deepEqual((await findLink("the runbook")).tagIds, [linkOnly], "the link still carries it");
  const confirmed = await send("DELETE", "/api/initiatives/tags", { id: linkOnly, confirm: true });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(confirmed.json.removedFromLinks, 1, "the link's own list was cleared");
  assert.equal(confirmed.json.removedFrom, 0);
  assert.deepEqual((await findLink("the runbook")).tagIds, [], "the row no longer carries it");
  assert.ok(!(await tagDoc()).tags.some((tag) => tag.id === linkOnly), "the entry is gone");
});

test("the card's tag deletes once the card lets it go", async () => {
  const cleared = await send("POST", "/api/initiatives/update", { id: cardId, tagIds: [] });
  assert.equal(cleared.status, 200, cleared.text);
  const gone = await send("DELETE", "/api/initiatives/tags", { id: cardTag, confirm: true });
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.json.carried, 0);
  assert.equal(gone.json.carriedLinks, 0);
  assert.deepEqual((await tagDoc()).tags, []);
});
