// LINKS CARRY TAGS TOO, IN THE BOARD'S ONE REGISTRY (queue row 1580): a link's OWN tags are stored on the link, the
// ones it INHERITS from an initiative it is filed under are DERIVED on every read, and the registry's two-step delete
// counts both kinds.
//
// What this file pins, as behaviour:
//
//   1. A LINK'S OWN TAGS ARE STORED, and a link may carry one with NO initiative anywhere: the registry is board-wide,
//      not initiative-first. The store writes the id and the view reads it back.
//   2. INHERITED IS DERIVED, NEVER COPIED. A link filed under an initiative with t1,t2 reads t1,t2 from the
//      attachment; adding or removing a tag on the initiative moves the link's set with no write to the link at all.
//   3. A DETACH TAKES THE INHERITED TAGS AWAY AND LEAVES THE LINK'S OWN: the two sets are additive, never a
//      precondition for one another.
//   4. THE DELETE REFUSES WHILE A LINK CARRIES THE TAG, names the count and the row, and leaves the registry bytes
//      exactly as they were - then the confirm takes the id off every link in one save.
//   5. A TAG A LINK ONLY INHERITS IS NOT A LINK USE: it belongs to the initiative, so the initiative's carrier list
//      already counts it and counting it twice would report two uses for one.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { InitiativeTags } from "../lib/initiative-tags.js";
import { Initiatives } from "../lib/initiatives.js";
import { Links, inheritedTagIds, inheritedTagSources } from "../lib/links.js";

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-links-tags-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const linksFile = path.join(dir, "links.json");
  const initiativesFile = path.join(dir, "initiatives.json");
  const tagsFile = path.join(dir, "initiative-tags.json");
  const tags = new InitiativeTags({ file: tagsFile, log: () => {} });
  const links = new Links({ file: linksFile, log: () => {} });
  const initiatives = new Initiatives({ file: initiativesFile, log: () => {}, links, tags });
  const make = (ident, name) => {
    const out = tags.create({ ident, name, color: "sky" });
    assert.equal(out.ok, true, out.error);
    return out.tag.id;
  };
  return { dir, linksFile, initiativesFile, tagsFile, tags, links, initiatives, make };
}

const initiativeOf = (initiatives) => (id) => {
  const rec = initiatives.initiativeById(id);
  return rec ? { id: rec.id, title: rec.title, tagIds: rec.tagIds } : null;
};

test("a link's own tags are stored, and a link with no initiative may carry one", (t) => {
  const { links, tagsFile, make, dir } = sandbox(t);
  const solo = make("SOLO", "a tag no initiative carries");
  const made = links.add({ name: "the runbook", url: "https://confluence.prog.sefl.com/display/MENU/Okta+login", kind: "documentation", tagIds: [solo] });
  assert.equal(made.ok, true, made.error);
  assert.equal(made.link.initiatives.length, 0, "the link is filed under no initiative");
  assert.deepEqual(made.link.tagIds, [solo], "its own tag is stored on the record");
  const readBack = links.byId(made.link.id);
  assert.deepEqual(readBack.tagIds, [solo], "and read back from the file");
  const bytes = JSON.parse(readFileSync(path.join(dir, "links.json"), "utf8"));
  assert.deepEqual(bytes.links[0].tagIds, [solo], "the tag is an id in the store, not a copied word");
  assert.equal(typeof tagsFile, "string");
});

test("a link filed under an initiative reads that card's tags as DERIVED, and a card edit moves them", (t) => {
  const { links, initiatives, make } = sandbox(t);
  const t1 = make("ONE", "the first tag");
  const t2 = make("TWO", "the second tag");
  const card = initiatives.create({ title: "Menu SSO migration", tagIds: [t1, t2] });
  assert.equal(card.ok, true, card.error);
  const made = links.add({ name: "PR 980", url: "https://github.com/JLRoper/agent-worktree-gui/pull/980", kind: "pull request", initiative: card.initiative.id });
  assert.equal(made.ok, true, made.error);
  const rec = links.byId(made.link.id);
  assert.deepEqual(inheritedTagIds(rec, initiativeOf(initiatives)), [t1, t2], "both of the card's tags are inherited");
  const sources = inheritedTagSources(rec, initiativeOf(initiatives));
  assert.deepEqual(sources.map((one) => one.from.map((f) => f.title)), [["Menu SSO migration"], ["Menu SSO migration"]], "each inherited tag names the card it came from");
  // THE CARD MOVES AND THE LINK FOLLOWS with no write to the link at all.
  const edited = initiatives.update({ id: card.initiative.id, tagIds: [t1] });
  assert.equal(edited.ok, true, edited.error);
  assert.deepEqual(inheritedTagIds(links.byId(made.link.id), initiativeOf(initiatives)), [t1], "removing a card tag removes the inherited chip");
  initiatives.update({ id: card.initiative.id, tagIds: [t1, t2] });
  assert.deepEqual(inheritedTagIds(links.byId(made.link.id), initiativeOf(initiatives)), [t1, t2], "adding it back brings the chip back");
});

test("detaching removes the inherited tags and the link's own survive both", (t) => {
  const { links, initiatives, make } = sandbox(t);
  const t1 = make("ONE", "the first tag");
  const t2 = make("TWO", "the second tag");
  const t3 = make("OWN", "the link's own tag");
  const card = initiatives.create({ title: "the card", tagIds: [t1, t2] });
  const made = links.add({ name: "the ticket", url: "https://jira.prog.sefl.com/browse/DMR-39015", kind: "ticket", initiative: card.initiative.id, tagIds: [t3] });
  const before = links.byId(made.link.id);
  assert.deepEqual(before.tagIds, [t3], "the own tag is stored");
  assert.deepEqual(inheritedTagIds(before, initiativeOf(initiatives)), [t1, t2], "the inherited pair comes from the card");
  const out = links.detach({ initiative: card.initiative.id, link: made.link.id });
  assert.equal(out.ok, true, out.error);
  const after = links.byId(made.link.id);
  assert.deepEqual(inheritedTagIds(after, initiativeOf(initiatives)), [], "the inherited tags left with the attachment");
  assert.deepEqual(after.tagIds, [t3], "the link's own tag is untouched by the detach");
  assert.equal(after.initiatives.length, 0);
});

test("the own list: an add unions, an amend replaces, an unknown-shaped list is refused", (t) => {
  const { links, make } = sandbox(t);
  const a = make("AAA", "one");
  const b = make("BBB", "two");
  const url = "https://jira.prog.sefl.com/browse/DMR-1";
  const first = links.add({ name: "ticket", url, kind: "ticket", tagIds: [a] });
  assert.equal(first.ok, true, first.error);
  const second = links.add({ name: "ticket renamed", url, kind: "ticket", tagIds: [b] });
  assert.equal(second.ok, true, second.error);
  assert.deepEqual(links.byId(first.link.id).tagIds, [a, b], "a second add unions the own tags rather than replacing them");
  const amended = links.amend({ id: first.link.id, tagIds: [b] });
  assert.equal(amended.ok, true, amended.error);
  assert.deepEqual(links.byId(first.link.id).tagIds, [b], "an amend sends the whole set, so the unticked one left");
  const refused = links.amend({ id: first.link.id, tagIds: "not-a-list" });
  assert.equal(refused.ok, false);
  assert.equal(refused.cap, "link-tags");
});

test("carriersOfTag counts OWN tags only, active and put away", (t) => {
  const { links, initiatives, make } = sandbox(t);
  const own = make("OWN", "the link's own");
  const inheritedOnly = make("INI", "the card's");
  const card = initiatives.create({ title: "card", tagIds: [inheritedOnly] });
  const made = links.add({ name: "one", url: "https://jira.prog.sefl.com/browse/DMR-11", kind: "ticket", initiative: card.initiative.id, tagIds: [own] });
  const carriers = links.carriersOfTag(own);
  assert.equal(carriers.length, 1);
  assert.equal(carriers[0].id, made.link.id);
  assert.equal(carriers[0].title, "one", "the refusal can name the row");
  assert.deepEqual(links.carriersOfTag(inheritedOnly), [], "a tag it only INHERITS is the initiative's use, not the link's");
  links.archive({ id: made.link.id });
  assert.equal(links.carriersOfTag(own).length, 1, "a row that is put away still carries its tag");
});

test("the registry refuses a delete carried only by a link, names it, and then takes it off in one save", (t) => {
  const { links, tags, tagsFile, make } = sandbox(t);
  const solo = make("SOLO", "used by a link and nothing else");
  const made = links.add({ name: "the runbook", url: "https://confluence.prog.sefl.com/display/MENU/Runbook", kind: "documentation", tagIds: [solo] });
  assert.equal(made.ok, true, made.error);
  const carriedLinks = links.carriersOfTag(solo);
  const bytesBefore = readFileSync(tagsFile, "utf8");
  const refused = tags.remove({ id: solo, confirm: false, carried: [], carriedLinks });
  assert.equal(refused.ok, false);
  assert.equal(refused.refused, "carried");
  assert.equal(refused.carried, 0, "no initiative carries it");
  assert.equal(refused.carriedLinks, 1, "one link does");
  assert.match(refused.error, /1 link \("the runbook"\)/);
  assert.equal(readFileSync(tagsFile, "utf8"), bytesBefore, "the refused delete left the registry bytes alone");
  assert.equal(tags.byId(solo).id, solo, "the tag is still there");
  // THE ROUTE'S ORDER: the carriers are cleared first, then the entry goes.
  const dropped = links.dropTag({ id: solo });
  assert.equal(dropped.ok, true, dropped.error);
  assert.equal(dropped.removed, 1);
  assert.deepEqual(links.byId(made.link.id).tagIds, [], "the link no longer carries it");
  const confirmed = tags.remove({ id: solo, confirm: true, carried: [], carriedLinks });
  assert.equal(confirmed.ok, true, confirmed.error);
  assert.equal(confirmed.carriedLinks, 1);
  assert.equal(tags.byId(solo), null, "the entry is gone");
});

test("the refusal names both kinds when both carry the tag", (t) => {
  const { links, initiatives, tags, make } = sandbox(t);
  const shared = make("BOTH", "on a card and on a link");
  const card = initiatives.create({ title: "the card", tagIds: [shared] });
  links.add({ name: "the row", url: "https://jira.prog.sefl.com/browse/DMR-77", kind: "ticket", tagIds: [shared] });
  const out = tags.remove({ id: shared, carried: initiatives.carriersOfTag(shared), carriedLinks: links.carriersOfTag(shared) });
  assert.equal(out.ok, false);
  assert.equal(out.carried, 1);
  assert.equal(out.carriedLinks, 1);
  assert.match(out.error, /1 initiative \("the card"\) and 1 link \("the row"\)/);
  assert.equal(card.ok, true);
});
