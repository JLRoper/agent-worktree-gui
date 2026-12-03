// The board-wide links registry's wire half: one read the Links tab draws, and the writes a reader or an assistant
// makes from that tab or from an initiative's own Links section.
//
//   GET    /api/links                 the whole registry: every active link newest first, the rows that are put away,
//                                     every initiative the chips resolve against, the caps and the kind vocabulary
//   POST   /api/links                 { name|title, url, description?, kind, initiative?, initiatives?, by? } - add
//   PATCH  /api/links                 { id, name?, description?, url?, kind?, initiatives?, by? } - amend
//   POST   /api/links/archive         { id, by? } - put it away, SOFT: memberships and order are untouched
//   POST   /api/links/restore         { id, by? } - bring it back exactly where it was
//   POST   /api/links/detach          { link, initiative, by? } - take one initiative's chip off; the row stays
//   POST   /api/links/migrate         { dryRun?: true } - fold initiatives.json's per-initiative links in. A DRY RUN by
//                                     default: 200 with the counts and every row it would change, nothing written. The
//                                     panel runs the same plan then the apply at boot, so this route is for an operator
//                                     who wants to see the fold after a hand edit.
//
// NO WRITE ASKS THE PERMISSION TIER. A link is memory on the board, the same rule the note log follows: the tier
// governs the MAP (which trees belong to what), not the references the reader keeps.
//
// THE VIEW DROPS A MEMBERSHIP WHOSE INITIATIVE IS GONE, NEVER THE STORE. A link may belong to no initiative (a
// board-wide reference not filed yet) and it then draws as a no-initiative row; an initiative that was archived keeps
// its chip, because Restore brings the card back and the chip has to be there when it does.
import { LINK_DESCRIPTION_MAX, LINK_KINDS, LINK_TITLE_MAX, LINK_URL_MAX, LINKS_MAX } from "../lib/initiatives.js";
import { deriveTaskRef } from "../lib/link-task.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const LINKS_PATH = "/api/links";

export function createLinksRoutes({ links, initiatives, owners = null, getConfig, sendJson, readBody, authorised, log = () => {}, onChange = () => {} } = {}) {
  if (!links || typeof links.all !== "function") throw new Error("createLinksRoutes needs the Links store");
  if (!initiatives || typeof initiatives.initiativeById !== "function") throw new Error("createLinksRoutes needs the Initiatives store");
  if (typeof getConfig !== "function") throw new Error("createLinksRoutes needs getConfig from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createLinksRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  const actorOf = (payload) => String(payload?.by || payload?.actor || "").trim() || "reader";
  // Every initiative a chip may name: active first, then archived (soft, so its chips stay and Restore returns them).
  const knownInitiatives = () => {
    const active = typeof initiatives.initiativeList === "function" ? initiatives.initiativeList() : [];
    const archived = typeof initiatives.archivedList === "function" ? initiatives.archivedList() : [];
    return [...active, ...archived].map((init) => ({ id: init.id, title: init.title, archivedAt: init.archivedAt || null }));
  };
  const byIdOf = (list) => new Map(list.map((init) => [init.id, init]));

  // ONE ROW as the tab draws it: the record's own words, a chip per initiative still on the board, and the OWNER OF
  // ITS TASK resolved at read time. The store keeps the qualified key only; the name, the role label and the row's
  // state come from the assistant's queue on every read, so a rename or a finished row cannot be answered from a
  // stale copy. `owner.found === false` is the honest "that task is gone" state - the assistant is still on the board,
  // so the row keeps a way to ask it, but no longer claims it owns anything.
  const taskHolders = (id) => (owners && typeof owners.taskHolders === "function" ? owners.taskHolders(id) : []);
  const ownerOfRef = (ref) => (ref && owners && typeof owners.taskOwnerOf === "function" ? owners.taskOwnerOf(ref.assistant, ref.id) : null);
  const viewOf = (rec, known) => {
    const out = links.view(rec);
    out.initiatives = out.initiatives
      .filter((m) => known.has(m.id))
      .map((m) => ({ ...m, title: known.get(m.id).title, archivedAt: known.get(m.id).archivedAt }));
    out.owner = out.task ? ownerOfRef(out.task) : null;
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
    const active = links.all().map((rec) => viewOf(rec, known));
    const away = links.archived().map((rec) => viewOf(rec, known));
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

  return async function linksRoutes(req, res, route, url) {
    if (route !== LINKS_PATH && !route.startsWith(`${LINKS_PATH}/`)) return false;
    const method = String(req.method || "").toUpperCase();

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
        link: viewOf(ensureTaskKey(links.byId(out.link.id)), byIdOf(knownInitiatives())),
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
      const out = links.amend({
        id,
        name: payload.name !== undefined ? payload.name : payload.title,
        description: payload.description,
        url: payload.url,
        kind: payload.kind,
        initiatives: checked.ids,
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
        link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives())),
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
        link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives())),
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
      sendJson(res, 200, { ok: true, asked: false, changed: out.changed !== false, link: viewOf(links.byId(out.link.id), byIdOf(knownInitiatives())), ...documentOf() });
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
