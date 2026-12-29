// The board-wide links registry's wire half: one read the Links tab draws, and the writes a reader or an assistant
// makes from that tab or from an initiative's own Links section.
//
//   GET    /api/links                 the whole registry: every active link newest first, the rows that are put away,
//                                     every initiative the chips resolve against, the board's TAG registry, the caps
//                                     and the kind vocabulary
//   POST   /api/links                 { name|title, url, description?, kind, initiative?, initiatives?, tagIds?, by? } - add
//   PATCH  /api/links                 { id, name?, description?, url?, kind?, initiatives?, tagIds?, by? } - amend
//   POST   /api/links/archive         { id, by? } - put it away, SOFT: memberships and order are untouched
//   POST   /api/links/restore         { id, by? } - bring it back exactly where it was
//   POST   /api/links/detach          { link, initiative, by? } - take one initiative's chip off; the row stays
//   GET    /api/links/tags            the board's ONE tag registry, under this prefix too, so a tag is created and
//   POST   /api/links/tags            searched from the Links tab without a second store: `{ ident, name, description?,
//                                     color? }` creates the same entry the Initiatives tab's registry holds
//   POST   /api/links/migrate         { dryRun?: true } - fold initiatives.json's per-initiative links in. A DRY RUN by
//                                     default: 200 with the counts and every row it would change, nothing written. The
//                                     panel runs the same plan then the apply at boot, so this route is for an operator
//                                     who wants to see the fold after a hand edit.
//
// TAGS ARE ONE REGISTRY, TWO ENTRY POINTS, AND TWO KINDS OF ATTACHMENT. A link's OWN tags are stored on it (`tagIds`)
// and may exist with no initiative anywhere: the registry is board-wide, not initiative-first. A tag INHERITED from an
// initiative the link is filed under is computed at read time (`inheritedTags`), never copied, so a tag added to or
// removed from the initiative moves the link's set with no migration. The read resolves both against the registry, and
// `tagWords` is the searchable line the Links tab's one matcher reads, so a search finds a link by either kind.
//
// NO WRITE ASKS THE PERMISSION TIER. A link is memory on the board, the same rule the note log follows: the tier
// governs the MAP (which trees belong to what), not the references the reader keeps.
//
// THE VIEW DROPS A MEMBERSHIP WHOSE INITIATIVE IS GONE, NEVER THE STORE. A link may belong to no initiative (a
// board-wide reference not filed yet) and it then draws as a no-initiative row; an initiative that was archived keeps
// its chip, because Restore brings the card back and the chip has to be there when it does.
import { LINK_DESCRIPTION_MAX, LINK_KINDS, LINK_TITLE_MAX, LINK_URL_MAX, LINKS_MAX } from "../lib/initiatives.js";
import { tagsView } from "../lib/initiative-tags.js";
import { inheritedTagSources } from "../lib/links.js";
import { deriveTaskRef } from "../lib/link-task.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const LINKS_PATH = "/api/links";
/** The board's tag registry, reachable under this prefix so the Links tab creates and reads the same entries. */
export const LINKS_TAGS_PATH = `${LINKS_PATH}/tags`;

export function createLinksRoutes({ links, initiatives, tags = null, owners = null, getConfig, sendJson, readBody, authorised, log = () => {}, onChange = () => {} } = {}) {
  if (!links || typeof links.all !== "function") throw new Error("createLinksRoutes needs the Links store");
  if (!initiatives || typeof initiatives.initiativeById !== "function") throw new Error("createLinksRoutes needs the Initiatives store");
  if (typeof getConfig !== "function") throw new Error("createLinksRoutes needs getConfig from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createLinksRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  const actorOf = (payload) => String(payload?.by || payload?.actor || "").trim() || "reader";
  // Every initiative a chip may name: active first, then archived (soft, so its chips stay and Restore returns them).
  // `tagIds` travels because a link's inherited tags are read from the initiative that carries them - the SAME ids the
  // Initiatives tab draws, never a copy taken when the link was filed.
  const knownInitiatives = () => {
    const active = typeof initiatives.initiativeList === "function" ? initiatives.initiativeList() : [];
    const archived = typeof initiatives.archivedList === "function" ? initiatives.archivedList() : [];
    return [...active, ...archived].map((init) => ({
      id: init.id,
      title: init.title,
      archivedAt: init.archivedAt || null,
      tagIds: Array.isArray(init.tagIds) ? init.tagIds.slice() : [],
    }));
  };
  const byIdOf = (list) => new Map(list.map((init) => [init.id, init]));

  // THE BOARD'S TAG REGISTRY, read once per answer and handed over whole (with its status, palette and caps), so the
  // Links tab's chips, its filter and its New tag form all draw from the same document the Initiatives tab does.
  const registryDoc = () => (tags && typeof tags.statusOf === "function" ? tagsView(tags) : null);
  const tagPublic = (tag) => (tag ? { id: tag.id, ident: tag.ident, name: tag.name, description: tag.description, color: tag.color } : null);

  // ONE ROW as the tab draws it: the record's own words, a chip per initiative still on the board, and the OWNER OF
  // ITS TASK resolved at read time. The store keeps the qualified key only; the name, the role label and the row's
  // state come from the assistant's queue on every read, so a rename or a finished row cannot be answered from a
  // stale copy. `owner.found === false` is the honest "that task is gone" state - the assistant is still on the board,
  // so the row keeps a way to ask it, but no longer claims it owns anything.
  const taskHolders = (id) => (owners && typeof owners.taskHolders === "function" ? owners.taskHolders(id) : []);
  const ownerOfRef = (ref) => (ref && owners && typeof owners.taskOwnerOf === "function" ? owners.taskOwnerOf(ref.assistant, ref.id) : null);
  const viewOf = (rec, known, registry = null) => {
    const out = links.view(rec);
    out.initiatives = out.initiatives
      .filter((m) => known.has(m.id))
      .map((m) => ({ ...m, title: known.get(m.id).title, archivedAt: known.get(m.id).archivedAt }));
    out.owner = out.task ? ownerOfRef(out.task) : null;
    const registryTags = new Map((Array.isArray(registry?.tags) ? registry.tags : []).map((tag) => [tag.id, tag]));
    // OWN: the stored ids resolved against the registry. An id the registry lost draws nothing, the forgiving read the
    // Initiatives tab's chips already follow.
    out.tags = (Array.isArray(out.tagIds) ? out.tagIds : []).map((id) => tagPublic(registryTags.get(id))).filter(Boolean);
    // INHERITED: computed at read time from the initiatives this link is filed under, never stored on the link. A tag
    // the link carries ITSELF is not drawn twice: the own chip is the one with the remove control.
    const own = new Set(out.tagIds);
    out.inheritedTags = inheritedTagSources(rec, (id) => {
      const init = known.get(id);
      return init ? { id: init.id, title: init.title, tagIds: init.tagIds } : null;
    })
      .filter((source) => !own.has(source.id))
      .map((source) => {
        const tag = tagPublic(registryTags.get(source.id));
        return tag ? { ...tag, from: source.from } : null;
      })
      .filter(Boolean);
    out.inheritedTagIds = out.inheritedTags.map((tag) => tag.id);
    // THE SEARCHABLE LINE the Links tab's one matcher reads: every own and inherited tag's ident and name, so a tag
    // finds its links whichever side it was created on. A field of the VIEW, not of the store.
    out.tagWords = [...out.tags, ...out.inheritedTags].map((tag) => `${String(tag.ident || "")} ${String(tag.name || "")}`.trim()).filter(Boolean).join(" ");
    return out;
  };

  // THE ONE-TIME DERIVATION. A link filed before the key existed names its row only inside its free text ("Review row
  // #708 - opened ..."). The first read that can answer derives the key ONCE and records it on the record, marked
  // `derived`, so the answer stops depending on the text and every later read is a lookup. Best effort by design: no
  // id in the text, or two assistants whose queues both hold that number, writes NOTHING - a guess here would name the
  // wrong assistant on a row the reader is about to ask a question about.
  const ensureTaskKey = (rec) => {
    if (!rec || rec.task) return rec;
    const ref = deriveTaskRef(rec, taskHolders);
    if (!ref) return rec;
    const out = links.recordTask({ id: rec.id, task: ref, by: "panel" });
    if (!out.ok || !out.changed) return rec;
    log(`links: derived task #${ref.id} for "${String(rec.name || "").slice(0, 80)}" on ${ref.assistant} from the row's own text`);
    return links.byId(rec.id) || rec;
  };

  const documentOf = () => {
    // Derive before the rows are read, so the answer being returned already carries the keys this pass recorded.
    for (const rec of [...links.all(), ...links.archived()]) if (!rec.task) ensureTaskKey(rec);
    const knownList = knownInitiatives();
    const known = byIdOf(knownList);
    const registry = registryDoc();
    const active = links.all().map((rec) => viewOf(rec, known, registry));
    const away = links.archived().map((rec) => viewOf(rec, known, registry));
    const status = links.statusOf();
    // `error` is the sentence the tab draws: the store's own refusal paragraph when the file cannot be read, so the
    // pane never has to compose a second one, and the parser's raw message otherwise (which is only ever empty).
    const refusal = links.refuse();
    return {
      ok: true,
      at: new Date().toISOString(),
      file: status.file,
      found: status.found,
      readable: status.readable,
      error: refusal ? refusal.error : null,
      parseError: status.error,
      migratedFrom: status.migratedFrom,
      links: active,
      archived: away,
      initiatives: knownList,
      // THE BOARD'S ONE TAG REGISTRY, beside the initiatives the chips resolve against. `null` when no registry is
      // wired (a fixture older than tags), which the tab draws as no tag controls rather than as "no tags".
      tags: registry,
      counts: {
        links: active.length,
        archived: away.length,
        noInitiative: active.filter((l) => !l.initiatives.length).length,
      },
      caps: {
        linkTitle: LINK_TITLE_MAX,
        linkDescription: LINK_DESCRIPTION_MAX,
        linkUrl: LINK_URL_MAX,
        links: LINKS_MAX,
      },
      linkKinds: LINK_KINDS,
    };
  };

  // An amend or an add may file a link under several initiatives at once. Every id has to be one the board knows: a
  // membership to nothing would draw as a phantom chip and be lost on the next migration, so it is refused by name.
  const checkInitiatives = (raw) => {
    if (raw === undefined) return { ok: true, ids: undefined };
    if (!Array.isArray(raw)) return { ok: false, error: "initiatives is a list of initiative ids" };
    const known = new Set(knownInitiatives().map((init) => init.id));
    const ids = [];
    for (const one of raw) {
      const id = String(one ?? "").trim();
      if (!id || ids.includes(id)) continue;
      if (!known.has(id)) return { ok: false, notFound: true, error: `no such initiative: ${id}` };
      ids.push(id);
    }
    return { ok: true, ids };
  };

  // A link's OWN tags, checked by NAME against the registry. An unknown id is refused rather than stored - the rule
  // the initiative update route already follows - and a registry that cannot be read refuses the write instead of
  // accepting ids nobody can resolve. NO INITIATIVE IS REQUIRED for any of this: the registry is board-wide.
  const checkTags = (raw) => {
    if (raw === undefined) return { ok: true, ids: undefined };
    if (!Array.isArray(raw)) return { ok: false, error: "tagIds is a list of tag ids" };
    const doc = registryDoc();
    if (!doc) return { ok: false, unavailable: true, error: "no tag registry is configured for this panel, so a link cannot carry tags" };
    if (doc.readable === false) return { ok: false, unavailable: true, error: `the tag registry cannot be read (${doc.error || "unknown error"}) - no tag was stored` };
    const knownIds = new Set((doc.tags || []).map((tag) => tag.id));
    const ids = [];
    for (const one of raw) {
      const id = String(one ?? "").trim();
      if (!id || ids.includes(id)) continue;
      if (!knownIds.has(id)) return { ok: false, notFound: true, error: `no such tag: ${id}` };
      ids.push(id);
    }
    return { ok: true, ids };
  };

  return async function linksRoutes(req, res, route, url) {
    if (route !== LINKS_PATH && !route.startsWith(`${LINKS_PATH}/`)) return false;
    const method = String(req.method || "").toUpperCase();

    // ---- the board's ONE tag registry, through this prefix too -----------------------------------------------------
    // A tag created in the Links tab is the SAME entry the Initiatives tab's registry holds and lists: one store, two
    // entry points, so no tag can be minted twice or live in a second file. GET is a read like the links read (no
    // token), POST is a write and is the reader's alone - the rule the initiatives tag route already keeps, because
    // the vocabulary governs both tabs.
    if (route === LINKS_TAGS_PATH || route === `${LINKS_TAGS_PATH}/`) {
      if (!tags || typeof tags.statusOf !== "function") {
        sendJson(res, 503, { ok: false, error: "no tag registry is configured for this panel" });
        return true;
      }
      if (method === "GET") {
        sendJson(res, 200, { ok: true, ...tagsView(tags) });
        return true;
      }
      if (method !== "POST") {
        sendJson(res, 405, { error: `${method} is not allowed on ${route} - the tag registry under the links prefix answers GET and POST` });
        return true;
      }
      if (!authorised(req, getConfig()?.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { error: String((err && err.message) || err) });
        return true;
      }
      const payload = body && typeof body === "object" ? body : {};
      const by = actorOf(payload);
      if (by !== "reader") {
        sendJson(res, 403, {
          ok: false,
          error: `tags are the reader's to create - ${by} may only apply an existing tag to a link (tagIds on the links routes)`,
        });
        return true;
      }
      const refusedTags = typeof tags.refuse === "function" ? tags.refuse() : null;
      if (refusedTags) {
        sendJson(res, 409, refusedTags);
        return true;
      }
      const out = tags.create({ ident: payload.ident, name: payload.name, description: payload.description, color: payload.color, by });
      if (!out.ok) {
        sendJson(res, 400, out);
        return true;
      }
      // The Initiatives tab's document is a memo, and the registry it carries just changed: the same hook a link write
      // calls drops it, so a tag created here is on the other tab's filter row at its next read.
      onChange("tag created");
      log(`initiative-tags: created "${out.tag.ident}" (${out.tag.name}) from the links tab as ${by}`);
      sendJson(res, 201, { ok: true, asked: false, changed: true, tag: out.tag, registry: tagsView(tags) });
      return true;
    }

    // THE READ. It answers the store's status even when the file cannot be read, so the tab can say so and refuse to
    // draw rows that are not there: a read that answered [] for an unreadable file would look like an empty registry
    // and the next write would be the one that noticed.
    if (route === LINKS_PATH && method === "GET") {
      const out = documentOf();
      sendJson(res, out.readable === false ? 409 : 200, out);
      return true;
    }

    const allowed = route === LINKS_PATH ? ["POST", "PATCH"] : ["POST"];
    if (!allowed.includes(method)) {
      sendJson(res, 405, {
        error: `${method} is not allowed on ${route} - links answer GET and POST at the bare path, PATCH to amend, and POST to archive, restore, detach or migrate`,
      });
      return true;
    }
    if (!authorised(req, getConfig()?.token)) {
      sendJson(res, 403, { error: "bad or missing x-panel-token" });
      return true;
    }
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: String((err && err.message) || err) });
      return true;
    }
    const payload = body && typeof body === "object" ? body : {};
    const refused = links.refuse();
    if (refused) {
      sendJson(res, 409, refused);
      return true;
    }
    const by = actorOf(payload);

    if (route === LINKS_PATH && method === "POST") {
      const checked = checkInitiatives(payload.initiatives);
      if (!checked.ok) {
        sendJson(res, checked.notFound ? 404 : 400, checked);
        return true;
      }
      const tagCheck = checkTags(payload.tagIds);
      if (!tagCheck.ok) {
        sendJson(res, tagCheck.notFound ? 404 : tagCheck.unavailable ? 503 : 400, tagCheck);
        return true;
      }
      // One initiative on the add form, or a list from a caller that files a reference under several at once.
      const single = String(payload.initiative || "").trim();
      if (single && !knownInitiatives().some((init) => init.id === single)) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${single}` });
        return true;
      }
      const out = links.add({
        name: payload.name !== undefined ? payload.name : payload.title,
        description: payload.description,
        url: payload.url,
        kind: payload.kind,
        // An explicit assistant-qualified key from a caller is honoured and stored as given; when none is sent the
        // derivation below reads the link's own words, once, and records what exactly one queue can prove.
        task: payload.task,
        // The link's OWN tags. No initiative is required for one: a board-wide reference may be the only thing that
        // carries a tag, and it is then exactly as much a use as a card's.
        tagIds: tagCheck.ids,
        initiative: single,
        by,
      });
      if (!out.ok) {
        sendJson(res, out.cap || out.notFound ? 400 : 409, out);
        return true;
      }
      // The rest of the initiative list, when the caller filed one reference under several at once. `add` takes one
      // membership; `amend` is the one writer of the whole list, so the rest goes through it rather than growing a
      // second membership writer. THE LIST IS A UNION, NOT A REPLACEMENT: filing a url that another initiative already
      // holds must add this chip without dropping the chips that were there, which is the one-row rule the tab draws.
      let changed = out.changed !== false;
      const current = links.byId(out.link.id);
      const held = (Array.isArray(current?.initiatives) ? current.initiatives : []).map((m) => m.id);
      const wanted = Array.isArray(checked.ids) ? checked.ids.filter((id) => !held.includes(id)) : [];
      if (wanted.length) {
        const merged = [...new Set([...held, ...wanted, single].filter(Boolean))];
        const amended = links.amend({ id: out.link.id, initiatives: merged, by });
        if (!amended.ok) {
          sendJson(res, 400, amended);
          return true;
        }
        if (amended.changed) changed = true;
      }
      if (changed) onChange("link added");
      log(`links: ${out.duplicate ? "added a second initiative to" : "created"} "${String(out.link?.name || "").slice(0, 80)}" (${out.link?.kind || "unknown"}) by ${by}`);
      sendJson(res, !out.duplicate && changed ? 201 : 200, {
        ok: true,
        asked: false,
        changed,
        duplicate: Boolean(out.duplicate),
        link: viewOf(ensureTaskKey(links.byId(out.link.id)), byIdOf(knownInitiatives()), registryDoc()),
        ...documentOf(),
      });
      return true;
    }

    if (route === LINKS_PATH && method === "PATCH") {
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "an amend needs the link id" });
        return true;
      }
      const checked = checkInitiatives(payload.initiatives);
      if (!checked.ok) {
        sendJson(res, checked.notFound ? 404 : 400, checked);
        return true;
      }
      const tagCheck = checkTags(payload.tagIds);
      if (!tagCheck.ok) {
        sendJson(res, tagCheck.notFound ? 404 : tagCheck.unavailable ? 503 : 400, tagCheck);
        return true;
      }
      const out = links.amend({
        id,
        name: payload.name !== undefined ? payload.name : payload.title,
        description: payload.description,
        url: payload.url,
        kind: payload.kind,
        initiatives: checked.ids,
        tagIds: tagCheck.ids,
        by,
      });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : out.duplicate || out.cap ? 400 : 409, out);
        return true;
      }
      if (out.changed !== false) onChange("link amended");
      log(`links: amended "${String(out.link?.name || "").slice(0, 80)}" (${(out.fields || []).join(" and ") || "initiatives"}) by ${by}`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives()), registryDoc()),
        fields: out.fields || [],
        ...documentOf(),
      });
      return true;
    }

    // ---- the four named writes --------------------------------------------------------------------------------------
    if (route === `${LINKS_PATH}/archive` || route === `${LINKS_PATH}/restore`) {
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: `a ${route.endsWith("archive") ? "put away" : "restore"} needs the link id` });
        return true;
      }
      const out = route.endsWith("archive") ? links.archive({ id, by }) : links.restore({ id, by });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : 409, out);
        return true;
      }
      if (out.changed !== false) onChange(route.endsWith("archive") ? "link put away" : "link restored");
      log(`links: ${route.endsWith("archive") ? "put away" : "restored"} "${String(out.link?.name || "").slice(0, 80)}" by ${by}`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives()), registryDoc()),
        ...documentOf(),
      });
      return true;
    }

    if (route === `${LINKS_PATH}/detach`) {
      const linkId = String(payload.link || payload.id || "").trim();
      const initiative = String(payload.initiative || "").trim();
      if (!linkId || !initiative) {
        sendJson(res, 400, { ok: false, error: "a detach needs the link id and the initiative id" });
        return true;
      }
      const out = links.detach({ link: linkId, initiative, by });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : 409, out);
        return true;
      }
      if (out.changed !== false) onChange("link detached");
      log(`links: detached "${String(out.link?.name || "").slice(0, 80)}" from ${initiative} by ${by}`);
      sendJson(res, 200, { ok: true, asked: false, changed: out.changed !== false, link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives()), registryDoc()), ...documentOf() });
      return true;
    }

    if (route === `${LINKS_PATH}/migrate`) {
      const dryRun = payload.dryRun !== false && payload.apply !== true;
      const plan = links.migrationPlan(initiatives);
      if (!plan.ok) {
        sendJson(res, 409, plan);
        return true;
      }
      const answer = {
        ok: true,
        asked: false,
        dryRun,
        already: Boolean(plan.already),
        changed: false,
        counts: plan.counts || null,
        changes: plan.changes || [],
      };
      if (plan.already || dryRun) {
        sendJson(res, 200, answer);
        return true;
      }
      const applied = links.applyMigration(initiatives);
      if (!applied.ok) {
        sendJson(res, 409, applied);
        return true;
      }
      if (applied.changed) onChange("links migrated");
      log(`links: migration applied by ${by} - ${applied.counts?.linksRead ?? 0} link(s) read, ${applied.counts?.created ?? 0} created, ${applied.counts?.memberships ?? 0} membership(s) added`);
      sendJson(res, 200, { ...answer, changed: applied.changed !== false, applied: applied.changed !== false, counts: applied.counts || null, changes: applied.changes || [], ...documentOf() });
      return true;
    }

    sendJson(res, 404, { error: `no such links route: ${route}` });
    return true;
  };
}
