// The initiative writes: the tag registry, create, the words, the note log, the reader's order, the one move that
// asks, archive and restore, and the GET this prefix answers with - moved line for line out of routes/initiatives.js by
// row 515, the module-separation plan's entry 18. Nothing below was renamed or rewritten: every line of the dispatcher
// is the line the parent carried, at the same indentation, composed by routes/initiatives.js's create factory.
//
// WHAT STAYED: the prefix, its guard, and the read the tab draws - initiativesView, the archive blockers, the memo
// (cachedView) and the wave-key rebuild. They are handed in below (view, cachedView, rebuildView, dropView), so a
// write's answer is the whole document the next GET would answer, built from the same fold.
//
// WHY ONE DISPATCHER AND NOT ONE EXPORT PER ROUTE. The routes share the guard above them (the prefix, the token, the
// method, the body parse) and the memo each answer carries. Exporting them separately would rewrite every sendJson
// call and every `return true` into a different shape, which is not a move. The dispatcher is handed the same names it
// read from the parent's closure, so the cut stays byte-identical.
import { TITLE_MAX } from "../lib/initiatives.js";
import { tagsView } from "../lib/initiative-tags.js";
import { initiativeAsks } from "../lib/initiative-permissions.js";
// The one attach/detach decision, shared with the panel's own cut (lib/assistant.js `fileCutOnWaveInitiative`): the
// tier asks in one place, so a route press and a cut's filing cannot disagree (queue row 1198).
import { moveTreeWithTier } from "../lib/initiative-attach.js";
// The read's own phase clock, used by the GET's ?profile=1 branch.
import { profileReport, withProfile } from "../lib/read-profile.js";

/** The write half of /api/initiatives, composed by createInitiativesRoutes with the read it answers with. */
export function createInitiativeWrites({
  INITIATIVES_PATH,
  TAGS_PATH,
  initiatives,
  tags = null,
  // THE LINKS REGISTRY, for the one half of a tag delete the initiatives cannot see: a link may carry a tag as its
  // OWN with no initiative anywhere (the registry is board-wide), so the refusal counts both kinds and a confirmed
  // delete clears both. Optional, so a fixture without links still drives every other route.
  links = null,
  remoteWrites,
  projectForPath,
  sendJson,
  readBody,
  authorised,
  onChange = () => {},
  log = () => {},
  tierOf,
  actorOf,
  unreadable,
  view,
  cachedView,
  rebuildView,
  dropView,
  nameOf,
  archiveBlockers,
  ownersForTree = () => [],
  // The board's own row for (project, tree), or null. An attach writes the branch the row carries when the payload
  // does not name one (queue row 1247); the page sends no branch, and the record must not be written without the
  // identity the backfill would otherwise have to find later.
  rowFor = null,
} = {}) {
  return async function initiativeWrites(req, res, route, url, config, params) {
    // ---- the board's tag registry (lib/initiative-tags.js) ---------------------------------------------------------
    // ABOVE THE READ AND ITS METHOD GUARDS, because this is the one path on the prefix that answers GET, POST, PATCH
    // and DELETE - a second method set than the rest of the prefix, and the reason the guard below says "GET on the
    // bare path" rather than "GET anywhere".
    //
    // ONE DOCUMENT FOR BOTH STORES. The registry answers alone here (and inside GET /api/initiatives as `tags`), and
    // the ids on an initiative resolve against it in the tab. That is what makes a rename follow every card and every
    // saved filter in one write: nothing copied a tag's words onto a card in the first place.
    //
    // THE THREE WRITES ARE THE READER'S ALONE. `by` is the actor the page never sends (it means the reader) and an
    // assistant always does; an assistant may APPLY an existing tag through the initiative routes, but the vocabulary
    // itself is the reader's. 403 rather than a silent no-op, because a worker that thought it had named a tag should
    // be told it did not.
    if (route === TAGS_PATH) {
      if (!tags || typeof tags.statusOf !== "function") {
        sendJson(res, 503, { ok: false, error: "no tag registry is configured for this panel" });
        return true;
      }
      if (req.method === "GET") {
        sendJson(res, 200, { ok: true, ...tagsView(tags) });
        return true;
      }
      if (req.method !== "POST" && req.method !== "PATCH" && req.method !== "DELETE") {
        sendJson(res, 405, { error: `${req.method} is not allowed on ${route} - the registry answers GET, POST, PATCH and DELETE` });
        return true;
      }
      if (!authorised(req, config.token)) {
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
          error: `tags are the reader's to create, rename and delete - ${by} may only apply an existing tag to an initiative (tagIds on the create/update routes)`,
        });
        return true;
      }
      // An unreadable registry refuses every write with the store's own sentence, BEFORE anything is parked or written:
      // the bytes stay where they are for the reader to fix.
      const refusedTags = typeof tags.refuse === "function" ? tags.refuse() : null;
      if (refusedTags) {
        sendJson(res, 409, refusedTags);
        return true;
      }
      // The registry rides the tab's cached read, so a write here must drop that document or the next GET answers the
      // vocabulary from before the change.
      dropView();

      if (req.method === "POST") {
        const out = tags.create({ ident: payload.ident, name: payload.name, description: payload.description, color: payload.color, by });
        if (!out.ok) {
          sendJson(res, 400, out);
          return true;
        }
        log(`initiative-tags: created "${out.tag.ident}" (${out.tag.name}) as ${by}`);
        sendJson(res, 201, { ok: true, asked: false, changed: true, tag: out.tag, registry: tagsView(tags) });
        return true;
      }
      if (req.method === "PATCH") {
        const id = String(payload.id || "").trim();
        if (!id) {
          sendJson(res, 400, { ok: false, error: "a rename needs the tag id" });
          return true;
        }
        const out = tags.rename({ id, ident: payload.ident, name: payload.name, description: payload.description, color: payload.color, by });
        if (!out.ok) {
          sendJson(res, out.notFound ? 404 : 400, out);
          return true;
        }
        if (out.changed !== false) log(`initiative-tags: renamed "${out.tag.ident}" (${id}) by ${by} - ${(out.fields || []).join(" and ")}`);
        sendJson(res, 200, { ok: true, asked: false, changed: out.changed !== false, tag: out.tag, fields: out.fields || [], registry: tagsView(tags) });
        return true;
      }

      // DELETE. Refused while any initiative OR ANY LINK carries the tag unless the reader confirmed, and the
      // refusal's sentence names the count of each (lib/initiative-tags.js). A confirmed delete takes the id off
      // every carrier FIRST - initiatives in one save, then links in one save - and only then drops the entry: if a
      // carrier write failed, the tag would still exist and be unused, which a second press fixes. The other order
      // would leave cards and rows naming a tag the registry had already lost.
      if (req.method !== "DELETE") {
        sendJson(res, 405, { error: `${req.method} is not allowed on ${route} - the registry answers GET, POST, PATCH and DELETE` });
        return true;
      }
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "a delete needs the tag id" });
        return true;
      }
      const confirm = payload.confirm === true || payload.confirm === "true" || payload.confirm === 1;
      const carried = typeof initiatives.carriersOfTag === "function" ? initiatives.carriersOfTag(id) : [];
      // THE LINK SIDE. Own tags only: a tag a link inherits belongs to an initiative, and that initiative is already
      // in `carried` - counting it twice would say "2 uses" for one.
      const carriedLinks = links && typeof links.carriersOfTag === "function" ? links.carriersOfTag(id) : [];
      let removedFrom = 0;
      let removedFromLinks = 0;
      if (carried.length && confirm) {
        const dropped = initiatives.dropTag({ id, by });
        if (!dropped.ok) {
          sendJson(res, dropped.refused === "unreadable" ? 409 : 500, dropped);
          return true;
        }
        removedFrom = Number(dropped.removed) || 0;
      }
      if (carriedLinks.length && confirm) {
        const dropped = links.dropTag({ id, by });
        if (!dropped.ok) {
          sendJson(res, dropped.refused === "unreadable" ? 409 : 500, dropped);
          return true;
        }
        removedFromLinks = Number(dropped.removed) || 0;
      }
      const out = tags.remove({ id, confirm, carried, carriedLinks, by });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : out.refused === "carried" || out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (removedFrom || removedFromLinks) onChange("tag deleted");
      const takenFrom = [
        removedFrom ? `${removedFrom} initiative${removedFrom === 1 ? "" : "s"}` : "",
        removedFromLinks ? `${removedFromLinks} link${removedFromLinks === 1 ? "" : "s"}` : "",
      ].filter(Boolean);
      log(`initiative-tags: deleted "${out.deleted.ident}" (${id}) by ${by}${takenFrom.length ? ` - taken off ${takenFrom.join(" and ")}` : ""}`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: true,
        deleted: out.deleted,
        carried: Number(out.carried) || 0,
        carriedLinks: Number(out.carriedLinks) || 0,
        removedFrom,
        removedFromLinks,
        registry: tagsView(tags),
      });
      return true;
    }

    // ---- the links section: add, amend, remove, reorder -------------------------------------------------------------
    // THE INITIATIVE'S OWN LINKS, addressed under its id so an assistant can file one without reading the tab first:
    //
    //   POST   /api/initiatives/<id>/links              { title, description?, url, kind, by? }
    //   PATCH  /api/initiatives/<id>/links/<linkId>     { title?, description?, url?, kind?, by? }
    //   DELETE /api/initiatives/<id>/links/<linkId>     { by? }
    //   POST   /api/initiatives/<id>/links/reorder      { ids: [...], by? }   the whole section, once each
    //
    // THE KIND IS THE STORE'S GUARD, NOT THE PAGE'S PRE-FILL: a missing kind and a foreign one are refused here (400,
    // with the store's sentence naming the four), and so is a URL that is not http(s). The three writes never ask the
    // permission tier - a link is memory on a record the reader already has, the same rule the note log follows - and
    // every answer carries the whole document the next GET would have answered, so the tab adopts it rather than
    // re-reading. `reorder` is matched BEFORE the <linkId> form: the tail is a word, not an id.
    const linkRoute = route.match(/^\/api\/initiatives\/([^/]+)\/links(?:\/([^/]+))?$/);
    if (linkRoute) {
      const method = String(req.method || "").toUpperCase();
      const initiativeId = decodeURIComponent(linkRoute[1] || "");
      const tail = linkRoute[2] ? decodeURIComponent(linkRoute[2]) : "";
      const verb = !tail ? "add" : tail === "reorder" ? "reorder" : "item";
      const allowed = verb === "item" ? ["PATCH", "DELETE"] : ["POST"];
      if (!allowed.includes(method)) {
        sendJson(res, 405, { error: `${method} is not allowed on ${route} - links answer POST to add or reorder, PATCH to edit and DELETE to remove` });
        return true;
      }
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      let linkBody;
      try {
        linkBody = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { error: String((err && err.message) || err) });
        return true;
      }
      const linkPayload = linkBody && typeof linkBody === "object" ? linkBody : {};
      dropView();
      const refusedLinks = unreadable();
      if (refusedLinks) {
        sendJson(res, 409, refusedLinks);
        return true;
      }
      const linkOwner = initiatives.initiativeById(initiativeId);
      if (!linkOwner) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${initiativeId || "(none)"}` });
        return true;
      }
      const linkBy = actorOf(linkPayload);
      const out =
        verb === "add"
          ? initiatives.addLink({
              initiative: initiativeId,
              title: linkPayload.title,
              description: linkPayload.description,
              url: linkPayload.url,
              kind: linkPayload.kind,
              by: linkBy,
            })
          : verb === "reorder"
            ? initiatives.reorderLinks({ initiative: initiativeId, ids: linkPayload.ids, by: linkBy })
            : method === "DELETE"
              ? initiatives.deleteLink({ initiative: initiativeId, link: tail, by: linkBy })
              : initiatives.editLink({
                  initiative: initiativeId,
                  link: tail,
                  title: linkPayload.title,
                  description: linkPayload.description,
                  url: linkPayload.url,
                  kind: linkPayload.kind,
                  by: linkBy,
                });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : 400, out);
        return true;
      }
      const linkChanged = out.changed !== false;
      if (linkChanged) onChange(`link ${verb === "add" ? "added" : verb === "reorder" ? "reordered" : method === "DELETE" ? "deleted" : "edited"}`);
      const linkWhat =
        verb === "add"
          ? `linked "${String(out.link?.title || "").replace(/\s+/g, " ").slice(0, 80)}" (${out.link?.kind || "unknown"}) on`
          : verb === "reorder"
            ? "reordered the links on"
            : `${method === "DELETE" ? "deleted a link on" : "edited a link on"}`;
      log(`initiatives: ${linkWhat} "${linkOwner.title}" (${linkOwner.id}) by ${linkBy}${linkChanged ? "" : " - nothing changed"}`);
      sendJson(res, verb === "add" && linkChanged && !out.duplicate ? 201 : 200, {
        ok: true,
        asked: false,
        changed: linkChanged,
        ...(verb === "add" ? { duplicate: Boolean(out.duplicate), link: out.link } : {}),
        ...(verb === "reorder" ? { links: out.links } : {}),
        ...(verb === "item" && method === "PATCH" ? { link: out.link, fields: out.fields || [] } : {}),
        ...(verb === "item" && method === "DELETE" ? { deleted: out.deleted, links: out.links || out.initiative?.links || [] } : {}),
        ...(await rebuildView()),
      });
      return true;
    }

    // One read, at the bare path: the whole document the tab draws. Every other route on this prefix is a write.
    if (req.method === "GET") {
      if (route !== INITIATIVES_PATH) {
        sendJson(res, 405, { error: `GET is not allowed on ${route}` });
        return true;
      }
      // THE TAB GETS THE CACHED DOCUMENT; AN OPERATOR ASKING FOR PHASES GETS A REAL BUILD. `?profile=1` is a
      // measurement request (lib/read-profile.js), so it must not be answered from a cache - the phases of a cache hit
      // describe the hit, not the read. The tab never sends it, and the document it draws is the one `cachedView`
      // keeps, with no new key.
      if (String(params.get("profile") || "") === "1") {
        sendJson(
          res,
          200,
          await withProfile(true, async () => {
            const document = await view();
            document.profile = profileReport();
            return document;
          }),
        );
        return true;
      }
      sendJson(res, 200, await cachedView(), { etag: true });
      return true;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route}` });
      return true;
    }
    if (!authorised(req, config.token)) {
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
    // A write is about to change the map: the memoised read must not answer the next GET with the state from before it.
    dropView();

    // ---- create ----------------------------------------------------------------------------------------------------
    if (route === INITIATIVES_PATH) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const title = String(payload.title ?? "").replace(/\s+/g, " ").trim();
      if (!title) {
        sendJson(res, 400, { ok: false, error: "an initiative needs a title - one line saying what the work is" });
        return true;
      }
      const by = actorOf(payload);
      // The level decides whether this asks. At `all` it does, and the card names the proposed initiative - there is no
      // tree yet, so the tree line is empty rather than invented. The resume creates it, on the same store the plain
      // path writes, so an answered card and an unasked create cannot diverge.
      if (initiativeAsks(tierOf(), "create", { actor: by })) {
        const request = remoteWrites.request({
          kind: "initiative",
          worktree: "",
          project: "",
          title: `Create initiative "${title.slice(0, TITLE_MAX)}"`,
          command: `create initiative "${title.slice(0, TITLE_MAX)}"`,
          description: `${by === "reader" ? "you are" : `${by} is`} adding an initiative to your map of the work. Nothing is created until you answer; Deny leaves the map exactly as it is.`,
          allowed: ["once", "deny"],
          grants: false,
          // The subject of the question, so a retried POST reuses this card instead of drawing a twin.
          dedupeKey: `initiative-create:${title.slice(0, TITLE_MAX)}`,
          resume: () => {
            const out = initiatives.create({ title: payload.title, description: payload.description, tagIds: payload.tagIds, by });
            if (out.ok) onChange("created");
            return out;
          },
        });
        log(`initiatives: asked (${request.id}) to create "${title.slice(0, TITLE_MAX)}" as ${by}`);
        sendJson(res, 202, {
          ok: true,
          asked: true,
          id: request.id,
          deadline: request.deadline,
          timeoutSeconds: request.timeoutSeconds,
          action: "create",
          title: title.slice(0, TITLE_MAX),
          tier: tierOf(),
          note: "the question is in the dock, bottom right - the initiative is created when you answer it",
        });
        return true;
      }
      const out = initiatives.create({ title: payload.title, description: payload.description, tagIds: payload.tagIds, by });
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      log(`initiatives: "${out.initiative.title}" created (${out.initiative.id}) by ${by}, not asked (tier ${tierOf()})`);
      onChange("created");
      sendJson(res, 201, { ok: true, asked: false, changed: true, initiative: out.initiative, ...(await rebuildView()) });
      return true;
    }

    // ---- edit the words ---------------------------------------------------------------------------------------------
    if (route === `${INITIATIVES_PATH}/update`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || "").trim();
      const existing = initiatives.initiativeById(id);
      if (!existing) {
        sendJson(res, 404, { error: `no such initiative: ${id || "(none)"}` });
        return true;
      }
      if (payload.title === undefined && payload.description === undefined && payload.tagIds === undefined) {
        sendJson(res, 400, { ok: false, error: "nothing to change: send a title, a description, a tag list, or several" });
        return true;
      }
      const by = actorOf(payload);
      if (initiativeAsks(tierOf(), "edit", { actor: by })) {
        const bits = [payload.title !== undefined ? "the title" : "", payload.description !== undefined ? "the description" : "", payload.tagIds !== undefined ? "the tags" : ""].filter(Boolean);
        const request = remoteWrites.request({
          kind: "initiative",
          worktree: "",
          project: "",
          title: `Edit initiative "${existing.title}"`,
          command: `edit initiative "${existing.title}" (${bits.join(" and ")})`,
          description: `${by === "reader" ? "you are" : `${by} is`} changing the words of an initiative on your map of the work. Nothing changes until you answer; Deny leaves it exactly as it is.`,
          allowed: ["once", "deny"],
          grants: false,
          dedupeKey: `initiative-edit:${existing.id}`,
          resume: () => {
            const out = initiatives.update({ id: existing.id, title: payload.title, description: payload.description, tagIds: payload.tagIds, by });
            if (out.ok && out.changed !== false) onChange("edited");
            return out;
          },
        });
        log(`initiatives: asked (${request.id}) to edit "${existing.title}" as ${by}`);
        sendJson(res, 202, {
          ok: true,
          asked: true,
          id: request.id,
          deadline: request.deadline,
          timeoutSeconds: request.timeoutSeconds,
          action: "edit",
          initiative: { id: existing.id, title: existing.title },
          tier: tierOf(),
          note: "the question is in the dock, bottom right - the words change when you answer it",
        });
        return true;
      }
      const out = initiatives.update({ id: existing.id, title: payload.title, description: payload.description, tagIds: payload.tagIds, by });
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (out.changed !== false) onChange("edited");
      log(`initiatives: "${out.initiative.title}" edited (${out.initiative.id}) by ${by}, not asked (tier ${tierOf()})`);
      sendJson(res, 200, { ok: true, asked: false, changed: out.changed !== false, initiative: out.initiative, ...(await rebuildView()) });
      return true;
    }

    // ---- the note log: add, edit, delete ---------------------------------------------------------------------------
    // One entry is appended, one is amended, one is removed, and every answer carries the whole document the next GET
    // would answer (the rebuild below), so a caller never has to re-read to find the note it just wrote. The store's
    // own refusals are the answers: 400 with its sentence for an empty note or an over-cap one, 404 for an initiative
    // or a note that does not exist.
    if (route === `${INITIATIVES_PATH}/notes/add` || route === `${INITIATIVES_PATH}/notes/edit` || route === `${INITIATIVES_PATH}/notes/delete`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || payload.initiative || "").trim();
      const existing = initiatives.initiativeById(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${id || "(none)"}` });
        return true;
      }
      const by = actorOf(payload);
      const verb = route.slice(`${INITIATIVES_PATH}/notes/`.length);
      const noteId = String(payload.note || payload.noteId || "").trim();
      if (verb !== "add" && !noteId) {
        sendJson(res, 400, { ok: false, error: `a note ${verb} needs the note id` });
        return true;
      }
      const out =
        verb === "add"
          ? initiatives.addNote({ initiative: id, text: payload.text, url: payload.url, label: payload.label, by })
          : verb === "edit"
            ? initiatives.editNote({ initiative: id, note: noteId, text: payload.text, label: payload.label, by })
            : initiatives.deleteNote({ initiative: id, note: noteId, by });
      if (!out.ok) {
        sendJson(res, out.notFound ? 404 : 400, out);
        return true;
      }
      const changed = out.changed !== false;
      if (changed) onChange(`note ${verb === "add" ? "added" : verb === "edit" ? "edited" : "deleted"}`);
      const did = verb === "add" ? "noted" : verb === "edit" ? "edited" : "deleted";
      const what = verb === "add" ? `${did} "${String(out.note?.text || "").replace(/\s+/g, " ").slice(0, 80)}" on` : `${did} a note on`;
      log(`initiatives: ${what} "${existing.title}" (${existing.id}) by ${by}${changed ? "" : " - nothing changed"}`);
      sendJson(res, verb === "add" && changed ? 201 : 200, {
        ok: true,
        asked: false,
        changed,
        ...(verb === "add" ? { duplicate: Boolean(out.duplicate), note: out.note } : {}),
        ...(verb === "edit" ? { note: out.note } : {}),
        ...(verb === "delete" ? { deleted: out.deleted } : {}),
        ...(await rebuildView()),
      });
      return true;
    }

    // ---- the reader's order -------------------------------------------------------------------------------------------
    // A REORDER IS NOT A MOVE. `/move` above attaches or detaches a TREE and can park a permission card; this route
    // moves the CARD, saves at once (the reader asked for no Save button), and never asks: the tier is about the map's
    // membership, not about the order the reader keeps his own list in. `to` is 1-based in the ACTIVE list, exactly the
    // waves route's contract, and the answer is the whole document the next GET would answer plus a plain `order` list
    // a caller can assert against without reading the fold.
    if (route === `${INITIATIVES_PATH}/reorder`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "a reorder needs the initiative id" });
        return true;
      }
      const existing = initiatives.initiativeById(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${id}` });
        return true;
      }
      if (existing.archivedAt) {
        sendJson(res, 409, { ok: false, error: `"${existing.title}" is archived - restore it before moving it in the list` });
        return true;
      }
      const by = actorOf(payload);
      const out = initiatives.reorder({ id, to: payload.to, by });
      if (out.notFound) {
        sendJson(res, 404, out);
        return true;
      }
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (out.changed !== false) onChange("reordered");
      const view = await rebuildView();
      log(`initiatives: "${existing.title}" (${id}) moved to position ${out.to} by ${by}${out.changed === false ? " - already there" : ""}`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        to: out.to,
        // The new order, plainly: the document below carries the same list folded, and this is the one line a caller
        // can assert a reorder against without reading the fold (the waves route's own answer shape).
        order: view.initiatives.map((init, at) => ({ id: init.id, position: at + 1 })),
        ...view,
      });
      return true;
    }

    // A PIN IS THE SAME KIND OF WRITE AS A REORDER: the reader's own bookkeeping, saved at once, never a permission
    // question. It writes two fields (`pinned`, `pinOrder`) and leaves `order` and `lastChangedAt` exactly as they
    // are - which is what lets an unpin return the card to its own place - so the answer is the whole document, like
    // the reorder's, and the page can draw the block from it without a second read.
    if (route === `${INITIATIVES_PATH}/pin`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "a pin needs the initiative id" });
        return true;
      }
      if (payload.pinned !== undefined && typeof payload.pinned !== "boolean") {
        sendJson(res, 400, { ok: false, error: "pinned is true (pin the card) or false (take the pin off); send neither to toggle it" });
        return true;
      }
      const out = initiatives.pin({ id, pinned: payload.pinned, by: actorOf(payload) });
      if (out.notFound) {
        sendJson(res, 404, out);
        return true;
      }
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (out.changed !== false) onChange("pinned");
      const view = await rebuildView();
      // THE BLOCK IN ITS OWN ORDER, not in the store's positional order: a pinned card's place is `pinOrder`, and the
      // whole point of the flag is that the block keeps the order the pins were made in.
      const blocked = view.initiatives
        .filter((init) => init.pinned === true)
        .sort((a, b) => (Number.isInteger(a.pinOrder) ? a.pinOrder : Number.MAX_SAFE_INTEGER) - (Number.isInteger(b.pinOrder) ? b.pinOrder : Number.MAX_SAFE_INTEGER));
      const pinned = blocked.map((init, at) => ({ id: init.id, place: at + 1, title: init.title }));
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        pinned: out.initiative ? out.initiative.pinned === true : false,
        pinOrder: out.initiative ? out.initiative.pinOrder : null,
        // The block, plainly: the ids in the order the pinned cards draw in, so a caller can assert a pin without
        // reading the whole fold (the reorder's `order` line is the same idea).
        pinnedBlock: pinned,
        ...view,
      });
      return true;
    }

    // ---- the one write that asks ------------------------------------------------------------------------------------
    if (route === `${INITIATIVES_PATH}/move`) {
      const tree = String(payload.tree || payload.path || "").trim();
      const initiativeId = String(payload.initiative || payload.initiativeId || "").trim();
      const action = String(payload.action || "add").trim().toLowerCase();
      if (!tree) {
        sendJson(res, 400, { error: "a move needs the worktree's path" });
        return true;
      }
      if (action !== "add" && action !== "remove") {
        sendJson(res, 400, { error: `a move is add or remove, not ${action || "(none)"}` });
        return true;
      }
      // The store is re-read before a question: an unreadable file is a 409 now, not a card whose only answer is a
      // failure, and a membership that is already what was asked for changes nothing and asks nothing.
      const refusedMove = unreadable();
      if (refusedMove) {
        sendJson(res, 409, refusedMove);
        return true;
      }
      const rec = initiatives.initiativeById(initiativeId);
      if (!rec) {
        sendJson(res, 404, { error: `no such initiative: ${initiativeId || "(none)"}` });
        return true;
      }
      // An archived initiative is out of the map: a tree cannot be attached to it or taken out of it until it is back
      // in the list, so its saved membership is exactly what Restore returns.
      if (rec.archivedAt) {
        sendJson(res, 409, { ok: false, error: `"${rec.title}" is archived - restore it before moving a worktree in or out of it` });
        return true;
      }
      const has = initiatives.forTree(tree).some((i) => i.id === rec.id);
      // THE OWNER IS PART OF THE ATTACH (queue row 994). A tree carries the assistants whose queue rows name it, and the
      // card's Assistants section is written from that pair at the same moment as its Projects section. A tree already in
      // the initiative whose owner is not yet recorded is therefore NOT "already there": the filing still has one half to
      // write, and the answer must say so rather than answering changed:false to a change that was made.
      const owners = (() => {
        if (action !== "add") return [];
        try {
          const found = ownersForTree(tree);
          return Array.isArray(found) ? found : [];
        } catch {
          return []; // a queue read that fails is no owner fact; the tree half still lands
        }
      })();
      const recorded = (typeof initiatives.assistantsFor === "function" ? initiatives.assistantsFor(rec.id) : []).map((a) => a.id);
      const missing = owners.filter((id) => !recorded.includes(id));
      if ((action === "add" && has && !missing.length) || (action === "remove" && !has)) {
        sendJson(res, 200, {
          ok: true,
          changed: false,
          initiative: { id: rec.id, title: rec.title },
          tree,
          note: action === "add" ? "that worktree is already in this initiative" : "that worktree is not in this initiative",
          ...(await rebuildView()),
        });
        return true;
      }
      const project = String(projectForPath(tree)?.name || "");
      const by = actorOf(payload);
      // THE BRANCH A NEW ATTACH WRITES (queue row 1247). The page sends no branch, so the move route would write
      // `branch: null` for every attach made from the tab, and the record would be exactly the shape the backfill
      // exists to repair. The board's row for this tree already carries the branch; the payload wins when it names
      // one (an assistant filing its own cut), and an absent row leaves the field empty rather than guessing from a
      // directory name.
      const boardRow = action === "add" && typeof rowFor === "function" ? rowFor(project, tree) : null;
      const attachBranch = String(payload.branch || "").trim() || String(boardRow?.branch || "").trim();
      // THE DECISION IS ONE FUNCTION (queue row 1198). `moveTreeWithTier` is what the panel's own cut calls to file the
      // tree a SPAWN made, so the route and the cut cannot disagree about whether this tier asks - the defect was a cut
      // that attached silently at `all`, where this route would have put a card in the dock. The store's own `move` is
      // still the only writer; the helper only decides, asks, and writes through it.
      const out = moveTreeWithTier({
        initiatives,
        remoteWrites,
        tier: tierOf(),
        tree,
        initiative: rec,
        action,
        by,
        assistants: owners,
        branch: attachBranch,
        project,
        nameOf,
        onChange: () => onChange("moved"),
        log,
      });
      if (!out.ok) {
        sendJson(res, 400, out);
        return true;
      }
      if (out.asked) {
        sendJson(res, 202, {
          ok: true,
          asked: true,
          id: out.request.id,
          deadline: out.request.deadline,
          timeoutSeconds: out.request.timeoutSeconds,
          initiative: out.initiative,
          tree,
          action,
          tier: out.tier,
          note: "the question is in the dock, bottom right - the tree moves when you answer it",
        });
        return true;
      }
      if (out.changed === false) {
        sendJson(res, 200, {
          ok: true,
          changed: false,
          initiative: out.initiative,
          tree,
          note: out.note,
          ...(await rebuildView()),
        });
        return true;
      }
      log(
        `initiatives: ${action === "add" ? "attached" : "detached"} ${tree.replace(/\\/g, "/")} ${action === "add" ? "to" : "from"} "${rec.title}" as ${by}, not asked (tier ${tierOf()})`,
      );
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: true,
        initiative: out.initiative,
        tree,
        action,
        ...(await rebuildView()),
      });
      return true;
    }

    // ---- archive: put it away, but only when nothing under it is open ----------------------------------------------
    // THE REFUSAL IS THE POINT OF THIS ROUTE (the reader's answer 2). The blocking rows are read from the SAME fold
    // the tab draws and the wave drive closes a wave from (archiveBlockers -> lib/waves.js waveIsOpen/waveMemberOpen),
    // built fresh for this request rather than from the memoised read: a task that started a second ago must refuse
    // the archive, and a document up to two seconds old would let it through. The answer names every blocking row by
    // id and title, so the reader knows exactly which card to close.
    if (route === `${INITIATIVES_PATH}/archive`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "an archive needs the initiative id" });
        return true;
      }
      const existing = initiatives.initiativeById(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${id}` });
        return true;
      }
      const by = actorOf(payload);
      if (existing.archivedAt) {
        sendJson(res, 200, { ok: true, asked: false, changed: false, note: `"${existing.title}" is already archived`, ...(await cachedView()) });
        return true;
      }
      // One fresh fold, used twice: its lanes are the rows the refusal names, and the write below is what the answer's
      // document draws. The document that answers is rebuilt after the write, so an archived initiative is absent from
      // the list the tab gets back in the very same breath.
      const fresh = await rebuildView();
      const entry = fresh.initiatives.find((init) => init.id === id) || null;
      if (!entry) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${id}` });
        return true;
      }
      const blockers = archiveBlockers(entry);
      if (blockers.length) {
        const names = blockers.map((b) => (b.kind === "wave" ? `wave ${b.id} "${b.title}"` : `#${b.id} "${b.title}"`));
        const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join("; ")} and ${names[names.length - 1]}`;
        const error = `"${existing.title}" cannot be archived while ${blockers.length === 1 ? "this is" : "these are"} still open: ${list} - close ${blockers.length === 1 ? "it" : "them"}, then archive again`;
        log(`initiatives: refused to archive "${existing.title}" (${id}) - ${blockers.map((b) => b.why).join("; ")}`);
        sendJson(res, 409, { ok: false, asked: false, changed: false, blocked: blockers, error, initiative: { id, title: existing.title } });
        return true;
      }
      const out = initiatives.archive({ id, by });
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (out.changed) onChange("archived");
      log(`initiatives: archived "${existing.title}" (${id}) by ${by} - no wave or task under it was open`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        archived: { id, title: existing.title, archivedAt: out.initiative?.archivedAt || null, archivedBy: out.initiative?.archivedBy || null },
        ...(await rebuildView()),
      });
      return true;
    }

    // ---- restore: back to the place the number names ---------------------------------------------------------------
    if (route === `${INITIATIVES_PATH}/restore`) {
      const refused = unreadable();
      if (refused) {
        sendJson(res, 409, refused);
        return true;
      }
      const id = String(payload.id || "").trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: "a restore needs the initiative id" });
        return true;
      }
      const existing = initiatives.initiativeById(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: `no such initiative: ${id}` });
        return true;
      }
      const by = actorOf(payload);
      const out = initiatives.restore({ id, by });
      if (!out.ok) {
        sendJson(res, out.refused === "unreadable" ? 409 : 400, out);
        return true;
      }
      if (out.changed) onChange("restored");
      const view = await rebuildView();
      const back = view.initiatives.find((init) => init.id === id) || null;
      log(`initiatives: restored "${existing.title}" (${id}) by ${by}${back ? ` at position ${back.position}` : ""}`);
      sendJson(res, 200, {
        ok: true,
        asked: false,
        changed: out.changed !== false,
        restored: { id, title: existing.title, position: back ? back.position : null },
        ...view,
      });
      return true;
    }

    sendJson(res, 404, { error: `no such initiatives route: ${route}` });
    return true;
  };
}
