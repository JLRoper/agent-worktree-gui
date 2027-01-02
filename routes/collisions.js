// THE COLLISIONS ROUTE. One read and three writes on `/api/collisions`:
//
//   GET  /api/collisions                 every record, its state (assistants | reader | ruled | superseded | absent),
//                                        and the evidence
//   POST /api/collisions {op:"sweep"}    look now, instead of waiting for the panel's own tick
//   POST /api/collisions {op:"canary"}   build a throwaway repository with two branches that MUST collide, and report
//                                        whether the badge still counts the pair and still asks a person
//   POST /api/collisions {op:"ask", key} the reader saying "bring this one to me" - the third of the three conditions
//   POST /api/collisions {op:"rule", key, pick:"a"|"b"|"clear", note}
//                                        the reader's ruling: which side goes first. Stored AGAINST THE PAIR, so a
//                                        re-detected collision renders as already ruled, and broadcast to both
//                                        assistants as a queue row (routes/assistant-queue.js's own writer).
//
// WHY A RULING IS A WRITE AND AN ASK IS NOT A DECISION. The ask only moves the pair in front of the reader; it decides
// nothing and changes no work. The ruling decides who yields, so it goes through the book (the one durable record) and
// then through the queue, and the row the queue carries is what both assistants actually read on their next wake - a
// ruling that lived only in the panel's memory would be a decision nobody was told about.
//
// The file is deliberately thin: the book owns the records and the wording, and `fileRuling` is this composition
// root's own writer, so the route cannot invent a task, a state or an assistant.
//
// THE CANARY (`op:"canary"`) is the one thing here that touches a disk it did not come from: it builds a throwaway
// repository, cuts two branches with one unlanded commit each on the same file, and asks the panel's own detection
// and sweep whether the pair is STILL reported and STILL a person's question. Every suppression rule the badge grew
// (queue row 1307) is a way to count nothing, and a badge that counts nothing is decoration unless something proves
// it can still count.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { COLLISION_STATES, CollisionBook, stateOf, waitingOf } from "../lib/collisions.js";
import { sweepCollisions } from "../lib/collision-flow.js";
import { probePairMergeAsync } from "../lib/collision-merge.js";
import { refuseWrite } from "../lib/http/transport.js";

export const COLLISIONS_PATH = "/api/collisions";
// The history the header's Collisions button reads: every record the book holds, waiting ones first, filtered by row,
// branch or file. A separate path because it is a different question from the live state and a different shape - the
// popup wants every pair with its reason, while /api/collisions answers the board's live view.
export const COLLISIONS_HISTORY_PATH = "/api/collisions/history";

const pickOne = (body, ...names) => {
  for (const name of names) {
    if (body && body[name] !== undefined && body[name] !== null && String(body[name]).trim() !== "") return body[name];
  }
  return null;
};

/**
 * THE CANARY (queue row 1307): a real pair that the suppression rules must NOT eat.
 *
 * Every rule the badge grew says "this is not a collision". Six of them, and a badge that applies six ways to count
 * nothing is decoration - a green light that means "nothing was compared". So this builds the shape that MUST survive,
 * in a throwaway repository, with git doing the work rather than a table of rows:
 *
 *   - one commit on main, then two branches cut from it (canary-a, canary-b);
 *   - each carries ONE commit of its own, editing the same line of the same file, so neither tip is an ancestor of
 *     the other and git says both merge directions conflict;
 *   - two real worktrees, so the paths are the panel's own `<root>/.worktrees/<name>` layout;
 *   - `ahead` read from git (`rev-list --count main..HEAD`) is 1 on each side, so "nothing ahead" cannot fire.
 *
 * Then the panel's own `detectCollisions` and `sweepCollisions` run over those rows, and the answer says whether the
 * pair was reported, which files it named, what state it reached and whether it is WAITING ON A PERSON. `ok` is false
 * - and the route answers 500 - when any of that stopped being true.
 */
export async function runCollisionCanary({ git = null, root = null, now = Date.parse("2026-12-20T00:00:00.000Z") } = {}) {
  const run = git || ((args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim());
  const where = root || mkdtempSync(path.join(os.tmpdir(), "wag-collision-canary-"));
  const steps = [];
  const note = (text) => {
    steps.push(text);
    return text;
  };
  try {
    note("init a throwaway repository on main, one commit");
    run(["init", "-q", "-b", "main"], where);
    run(["config", "user.email", "canary@example.invalid"], where);
    run(["config", "user.name", "collision canary"], where);
    run(["config", "commit.gpgsign", "false"], where);
    mkdirSync(path.join(where, "lib"), { recursive: true });
    writeFileSync(path.join(where, "lib", "shared.js"), 'export const line = "base";\n', "utf8");
    run(["add", "-A"], where);
    run(["commit", "-q", "-m", "base"], where);
    const base = run(["rev-parse", "HEAD"], where);
    note("cut two branches from it, each with one unlanded commit on the same line");
    const trees = ["canary-a", "canary-b"].map((branch) => {
      const dir = path.join(where, ".worktrees", branch);
      run(["worktree", "add", "-q", "-b", branch, dir], where);
      writeFileSync(path.join(dir, "lib", "shared.js"), `export const line = "${branch}";\n`, "utf8");
      run(["add", "-A"], dir);
      run(["commit", "-q", "-m", `the ${branch} edit`], dir);
      const head = run(["rev-parse", "HEAD"], dir);
      const ahead = Number(run(["rev-list", "--count", "main..HEAD"], dir)) || 0;
      const commitFiles = run(["diff", "--name-only", "main...HEAD"], dir).split("\n").map((line) => line.trim()).filter(Boolean);
      return {
        project: "collision-canary",
        path: dir.replace(/\\/g, "/"),
        name: branch,
        branch,
        head,
        parent: "main",
        parentSha: base,
        ahead,
        behind: 0,
        live: true,
        dirtyFiles: [],
        untrackedFiles: [],
        commitFiles,
      };
    });
    const ancestor = (one, two) => {
      try {
        run(["merge-base", "--is-ancestor", one, two], where);
        return true;
      } catch {
        return false;
      }
    };
    const aAncestorOfB = ancestor(trees[0].head, trees[1].head);
    const bAncestorOfA = ancestor(trees[1].head, trees[0].head);
    note(`neither is an ancestor of the other (a ${aAncestorOfB ? "is" : "is not"}, b ${bAncestorOfA ? "is" : "is not"})`);
    const book = new CollisionBook({ file: null });
    const sweep = (at) =>
      sweepCollisions({
        rows: trees,
        book,
        now: at,
        ownerOf: () => "assistant-canary",
        tasksFor: () => [],
        fileQueue: () => ({ taskId: 1 }),
        probeMerge: (pair) => probePairMergeAsync(pair),
      });
    const first = await sweep(now);
    const second = await sweep(now + 4000);
    const rec = book.all()[0] || null;
    const state = rec ? stateOf(rec) : null;
    const waiting = rec ? waitingOf(rec) : false;
    const files = rec?.files || [];
    const reported = first.pairs === 1 && Boolean(rec) && files.includes("lib/shared.js");
    const ok = Boolean(reported && !aAncestorOfB && !bAncestorOfA && state === "reader" && waiting === true);
    return {
      ok,
      say: ok
        ? "the canary pair is still reported and still waiting on a person"
        : "THE CANARY PAIR WAS NOT REPORTED: a suppression rule has eaten a real collision",
      steps,
      pair: rec?.key || null,
      files,
      base,
      heads: trees.map((tree) => tree.head),
      ahead: trees.map((tree) => tree.ahead),
      ancestor: { aOfB: aAncestorOfB, bOfA: bAncestorOfA },
      pairs: first.pairs,
      settled: first.settled,
      escalated: second.escalated,
      state,
      waiting,
      merge: rec?.merge
        ? { aFirst: rec.merge.aFirst?.clean ?? null, bFirst: rec.merge.bFirst?.clean ?? null, error: rec.merge.error || null }
        : null,
      records: book.all().length,
    };
  } finally {
    try {
      rmSync(where, { recursive: true, force: true });
    } catch {
      /* the throwaway repository is the caller's to remove when a root was handed in */
    }
  }
}

export function createCollisionsRoutes({ book, getConfig = () => ({}), sweep = null, fileRuling = null, refresh = null, sendJson, readBody, authorised, log = () => {} }) {
  const view = () => {
    // THE FIRST READ SETTLES THE STALE RECORDS ON DISK (queue row 1307): the pass `load()` runs in memory is persisted
    // here, so the file says what the badge says. After the first read there is nothing left to settle and this
    // writes nothing.
    try {
      book.settleSuppressed({ save: true });
    } catch (err) {
      log(`collisions: could not settle the stale records (${String((err && err.message) || err)})`);
    }
    const state = book.state();
    // The count the Human button's collision switch reads is the READER's list, not every pair the panel knows about:
    // a pair still in the assistants' pass is not waiting on the reader. `total` is the whole book, for the tab.
    //
    // `landOrders` is the version-line answer, broken out because it is the one kind of pair the reader has been asked
    // about and should not be: a pair named here is counted in `byState.ruled`, and says so on its own card.
    // `suppressions` is the same idea for the six rules that settle a record without an order: the rule id and how
    // many records it cleared, so a reader asking "why is the badge empty" is answered by the badge itself.
    const records = Array.isArray(state.records) ? state.records : [];
    const suppressions = {};
    for (const rec of records) {
      const rule = rec.absent && typeof rec.absent === "object" ? String(rec.absent.how || "") : "";
      if (rule) suppressions[rule] = (suppressions[rule] || 0) + 1;
    }
    return {
      ...state,
      counts: state.byState,
      states: COLLISION_STATES,
      landOrders: records.filter((rec) => rec.landOrder).length,
      suppressions,
    };
  };
  return async function handle(req, res, { url } = {}) {
    const route = String(url?.pathname || req.url || "").split("?")[0].replace(/\/+$/, "") || "/";
    // ---- the HISTORY ---------------------------------------------------------------------------------------------
    // The read the header's Collisions button makes: every record, settled ones included, with the reason field on each.
    // `waiting` counts ONLY the pairs a person has to rule on - an auto-ruled pair, a land order, a superseded pair and
    // a verdict are all settled and never raise the badge. `limit` is the popup's render cap and never a filter.
    if (route === COLLISIONS_HISTORY_PATH) {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: `only GET on ${route}` });
        return true;
      }
      const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const raw = Number(params.get("limit"));
      const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
      const q = String(params.get("q") || "");
      // history() counts byState in the same fold it builds the rows with; state() would fold the book again.
      const out = book.history({ q, limit });
      sendJson(res, 200, { ...out, states: COLLISION_STATES }, { etag: true });
      return true;
    }
    if (route !== COLLISIONS_PATH) {
      sendJson(res, 404, { error: `no such route: ${route}` });
      return true;
    }
    if (req.method === "GET") {
      sendJson(res, 200, view(), { etag: true });
      return true;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route}` });
      return true;
    }
    if (refuseWrite(req, res, (getConfig() || {}).token, authorised, sendJson)) {
      return true;
    }
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: String((err && err.message) || err) });
      return true;
    }
    const op = String(pickOne(body, "op", "action") || "").trim().toLowerCase();
    const key = String(pickOne(body, "key", "pairKey", "pair") || "").trim();
    try {
      if (op === "sweep") {
        // The sweep is async now (its landing probe asks git without holding the loop): awaiting it here keeps the
        // route answering with the report it always did, not a promise.
        const report = typeof sweep === "function" ? await sweep({ why: "asked" }) : null;
        sendJson(res, 200, {
          ok: true,
          say: report
            ? `swept ${report.pairs} pair${report.pairs === 1 ? "" : "s"}, settled ${(report.settled || []).length} automatically, filed ${report.filed.length}, handed over ${report.escalated.length}${
                (report.landOrder || []).length ? `, ${report.landOrder.length} named as a land order (version line only)` : ""
              }${(report.landOrderWithdrawn || []).length ? `, ${report.landOrderWithdrawn.length} land order withdrawn` : ""}${
                (report.noticeClosed || []).length ? `, ${report.noticeClosed.length} notice${report.noticeClosed.length === 1 ? "" : "s"} closed because the pair settled` : ""
              }${(report.gone || []).length ? `, closed ${report.gone.length} whose trees are gone` : ""}
              }`
            : "no sweep is wired",
          report,
          state: view(),
        });
        return true;
      }
      if (op === "canary") {
        // THE PROOF THE SUPPRESSIONS DID NOT EAT THE BADGE. A POST because it builds and removes a throwaway
        // repository; it writes nothing the panel serves, and the answer is the pair, its files, its state and
        // whether it is waiting on a person.
        const result = await runCollisionCanary();
        sendJson(res, result.ok ? 200 : 500, { ...result, state: view() });
        return true;
      }
      if (!key) {
        sendJson(res, 400, { error: "this write needs the pair `key` it is about (GET /api/collisions lists them)" });
        return true;
      }
      const rec = book.get(key);
      if (!rec) {
        sendJson(res, 404, { error: `no collision is recorded for ${key}` });
        return true;
      }
      if (op === "ask") {
        const asked = book.ask(key, { by: "reader" });
        const saved = book.save();
        if (typeof refresh === "function") refresh();
        log(`collisions: the reader asked for ${key}`);
        sendJson(res, 200, {
          ok: true,
          say: `brought to you: ${rec.a?.name || "one tree"} and ${rec.b?.name || rec.bTarget || "the other"} on ${rec.files.length} shared file${rec.files.length === 1 ? "" : "s"}`,
          record: asked ? { ...asked, state: stateOf(asked) } : null,
          error: saved.ok ? null : saved.error,
          state: view(),
        });
        return true;
      }
      if (op === "rule") {
        const pick = String(pickOne(body, "pick", "priority", "first", "side") || "").trim().toLowerCase();
        const out = book.rule(key, { pick, note: pickOne(body, "note", "say", "why") || "", by: "reader" });
        if (!out.ok) {
          sendJson(res, 400, { error: out.error });
          return true;
        }
        const saved = book.save();
        if (pick !== "clear" && typeof fileRuling === "function") {
          try {
            fileRuling(out.record);
          } catch (err) {
            log(`collisions: could not broadcast the ruling on ${key} (${String((err && err.message) || err)})`);
          }
        }
        if (typeof refresh === "function") refresh();
        log(`collisions: the reader ruled ${key} (${pick})`);
        sendJson(res, 200, {
          ok: true,
          say: out.say,
          record: { ...out.record, state: stateOf(out.record) },
          error: saved.ok ? null : saved.error,
          state: view(),
        });
        return true;
      }
      if (op === "forget") {
        // A reported note whose target named no row can be dropped once the reader has read it: there is no pair left
        // to keep. A DETECTED pair is never forgotten this way - it comes back on the next sweep, and a ruling is the
        // way to settle one.
        const out = book.forget(key);
        if (!out.ok) {
          sendJson(res, 409, { error: out.error });
          return true;
        }
        if (typeof refresh === "function") refresh();
        sendJson(res, 200, { ok: true, say: out.say, error: out.error, state: view() });
        return true;
      }
      sendJson(res, 400, { error: `unknown op "${op}" - one of sweep, ask, rule, forget` });
      return true;
    } catch (err) {
      sendJson(res, 500, { error: String((err && err.message) || err) });
      return true;
    }
  };
}
