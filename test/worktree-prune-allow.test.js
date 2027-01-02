// THE GATE ON THE SWEEP'S ACT (queue row 1729).
//
// Row 1646 was told to delete nothing and ran a 114-directory sweep anyway, because the only thing between a finished
// measurement and the act was `--apply` - a flag the worker that read the brief could set for itself. What is proved
// here is the replacement: an apply acts only on a grant a READER made, the grant names the exact paths and ledger
// records, it expires, it is spent once, and a grant that an assistant minted is refused by name.
//
// The assertions are on the artefacts and on the sentences, not on a summary: the directory that is still standing, the
// ledger file's own keys before and after, the refusal's text, and the bytes of the grant document the route wrote.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, GIT_TEST_ENV } from "../tools/panel-testkit.mjs";
import { allowKey, allowVerdict, mintAllow, readAllow, spendAllow, writeAllow } from "../lib/prune-allow.js";
import { makeRunner, pruneTrees, readQueues } from "../lib/worktree-prune.js";
import { prune } from "../tools/worktree-prune.mjs";
import { createPruneAllowRoutes, PRUNE_ALLOW_PATH } from "../routes/prune-allow.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const NOW = new Date("2026-12-31T18:00:00.000Z");
const OLD = { GIT_AUTHOR_DATE: "2026-12-20T09:00:00-05:00", GIT_COMMITTER_DATE: "2026-12-20T09:00:00-05:00" };

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-grant-${prefix}-`));
  roots.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a held directory is the OS's problem, not the suite's */
    }
  }
});

function commit(repo, file, text, message) {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  git(repo, ["add", "--", file]);
  git(repo, ["commit", "-q", "-m", message], { env: { ...GIT_TEST_ENV, ...OLD } });
}

/** One repo, two merged trees that a done row names: `reapOne-a1b2c3` and `reapTwo-b2c3d4`. */
function fixture() {
  const repo = scratch("repo");
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  commit(repo, "README.md", "the fixture\n", "the first commit");
  const cut = (name) => {
    const tree = slash(path.join(repo, ".worktrees", name));
    git(repo, ["worktree", "add", "-q", "-b", `wtgui/${name}`, tree, "main"]);
    commit(tree, `${name}.txt`, `${name}\n`, `work in ${name}`);
    git(repo, ["merge", "-q", "--ff-only", `wtgui/${name}`]);
    return tree;
  };
  const one = cut("reapOne-a1b2c3");
  const two = cut("reapTwo-b2c3d4");
  const project = path.basename(repo);
  const state = scratch("state");
  const owner = path.join(state, "assistants", "assistant-x");
  mkdirSync(owner, { recursive: true });
  const rows = [
    { id: 11, state: "done", worktree: one },
    { id: 12, state: "done", worktree: two },
  ];
  writeFileSync(path.join(owner, "queue.json"), `${JSON.stringify({ version: 1, nextId: 99, tasks: rows }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "branch-parents.json"), `${JSON.stringify({}, null, 2)}\n`, "utf8");
  const ledger = {
    [`${project}::a1b2c3`]: { dir: "reapOne-a1b2c3", branch: "wtgui/reapOne-a1b2c3", tag: "a1b2c3", at: "2026-11-01T09:00:00.000Z", cut: true },
    [`${project}::d4d4d4`]: { dir: "goneLong-d4d4d4", branch: null, tag: "d4d4d4", at: "2026-11-01T09:00:00.000Z", cut: true },
  };
  writeFileSync(path.join(state, "tree-names.json"), `${JSON.stringify({ version: 1, savedAt: NOW.toISOString(), trees: ledger }, null, 2)}\n`, "utf8");
  return { repo: slash(repo), state: slash(state), project, one, two, ledgerFile: path.join(state, "tree-names.json"), ledger };
}

const run = makeRunner();
const treesBase = (f, extra = {}) => ({ repo: f.repo, stateDir: f.state, projects: [{ name: f.project, path: f.repo }], rows: readQueues(f.state), jobs: [], panel: null, book: [], ownPaths: [scratch("own")], now: NOW, run, log: () => {}, ...extra });

// ---- the rule, alone ----------------------------------------------------------------------------------------------

test("no allow at all refuses every due path with one sentence and allows nothing", () => {
  const f = fixture();
  const verdict = allowVerdict({ due: [{ path: f.one }, { path: f.two }], now: NOW });
  assert.equal(verdict.ok, false);
  assert.match(verdict.why, /no allow: an apply acts only on a grant a reader made/);
  assert.equal(verdict.allowed.size, 0, "nothing is allowed");
  assert.equal(verdict.refused.length, 2, "both due paths are refused by name");
});

test("a grant an assistant minted is refused BY NAME, and the mint will not write one", () => {
  const minted = mintAllow({ paths: ["repo/.worktrees/one"], by: "assistant-2", now: NOW });
  assert.equal(minted.ok, false);
  assert.match(minted.why, /a grant is the reader's: "assistant-2" cannot mint one/);
  const forged = allowVerdict({ allow: { ok: true, doc: { version: 1, by: "assistant-2", at: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 60_000).toISOString(), paths: ["repo/.worktrees/one"] } }, due: [{ path: "repo/.worktrees/one" }], now: NOW });
  assert.equal(forged.ok, false);
  assert.match(forged.why, /granted by "assistant-2"; only a grant the reader made counts/);
});

test("an expired grant and a spent grant are both refused with their own sentence", () => {
  const minted = mintAllow({ paths: ["repo/.worktrees/one"], now: NOW, ttlMs: 60_000 });
  const doc = minted.doc;
  const late = allowVerdict({ allow: { ok: true, doc, file: "g.json" }, due: [{ path: "repo/.worktrees/one" }], now: new Date(NOW.getTime() + 120_000) });
  assert.equal(late.ok, false);
  assert.match(late.why, /the grant expired at .*; a sweep measured then is not a sweep pressed now/);
  const spent = allowVerdict({ allow: { ok: true, doc: { ...doc, usedAt: NOW.toISOString() }, file: "g.json" }, due: [{ path: "repo/.worktrees/one" }], now: NOW });
  assert.equal(spent.ok, false);
  assert.match(spent.why, /already spent at .*; one grant is one apply/);
});

test("a grant names paths, not a mode: an un-named due path is refused and a stale name is reported unused", () => {
  const minted = mintAllow({ paths: ["repo/.worktrees/one", "repo/.worktrees/gone"], now: NOW });
  const verdict = allowVerdict({ allow: { ok: true, doc: minted.doc }, due: [{ path: "repo/.worktrees/one" }, { path: "repo/.worktrees/two" }], now: NOW });
  assert.equal(verdict.ok, true);
  assert.deepEqual([...verdict.allowed], [allowKey("repo/.worktrees/one")]);
  assert.equal(verdict.refused.length, 1);
  assert.equal(verdict.refused[0].path, "repo/.worktrees/two");
  assert.match(verdict.refused[0].why, /does not name this path/);
  assert.deepEqual(verdict.unused, [allowKey("repo/.worktrees/gone")], "a name that is no longer due is reported, never acted on");
});

test("a grant that names no ledger record allows no record to be dropped", () => {
  const minted = mintAllow({ paths: ["repo/.worktrees/one"], now: NOW });
  const verdict = allowVerdict({ allow: { ok: true, doc: minted.doc }, due: [{ path: "repo/.worktrees/one" }], ledgerDue: [{ key: "proj::aaaaaa" }, { key: "proj::bbbbbb" }], now: NOW });
  assert.equal(verdict.allowedKeys.size, 0);
  assert.equal(verdict.refusedKeys.length, 2);
});

// ---- the act, on a repository -------------------------------------------------------------------------------------

test("an apply with no grant removes NOTHING, writes nothing, and says why in the log", async () => {
  const f = fixture();
  const logs = [];
  const refusedRun = await pruneTrees(treesBase(f, { apply: true, log: (line) => logs.push(line) }));
  assert.equal(refusedRun.ok, false, "a refused apply is not a success");
  assert.equal(refusedRun.removed.length, 0);
  assert.equal(refusedRun.due.length, 2, "the dry run's measurement is still answered");
  assert.equal(refusedRun.refused.length, 2);
  assert.ok(existsSync(f.one) && existsSync(f.two), "both directories are still standing");
  assert.match(refusedRun.refused[0].why, /refused before anything was touched: .*grant a reader made/);
  const line = logs.find((l) => l.startsWith("APPLY REFUSED:"));
  assert.ok(line, "the refusal is in the tool's own log");
  assert.match(line, /APPLY REFUSED: no allow/);
});

test("a grant naming one path reaps that one and leaves the other by name", async () => {
  const f = fixture();
  const minted = mintAllow({ paths: [f.one], now: NOW, keys: [`${f.project}::d4d4d4`] });
  const verdict = allowVerdict({ allow: { ok: true, doc: minted.doc }, due: [{ path: f.one }, { path: f.two }], ledgerDue: [{ key: `${f.project}::d4d4d4` }], now: NOW });
  assert.equal(verdict.ok, true);
  const applied = await pruneTrees(treesBase(f, { apply: true, allow: verdict }));
  assert.equal(applied.removed.length, 1);
  assert.equal(slash(applied.removed[0].path), f.one);
  assert.equal(existsSync(f.one), false, "the named directory is gone");
  assert.equal(existsSync(f.two), true, "the un-named one was not touched");
  const refused = applied.refused.find((r) => slash(r.path) === f.two);
  assert.ok(refused, "the un-named tree is refused by path");
  assert.match(refused.why, /the reader's grant does not name this path/);
});

test("the whole tool drops only the ledger record the grant names, and spends the grant", async () => {
  const f = fixture();
  const file = path.join(f.state, "prune-allow.json");
  const minted = mintAllow({ paths: [f.one], keys: [`${f.project}::d4d4d4`], now: NOW });
  writeAllow(file, minted.doc);
  const read = readAllow(file);
  assert.equal(read.ok, true);
  const measured = await prune({ repo: f.repo, stateDir: f.state, trees: true, ledger: true, apply: false, panel: false, roots: [], freshHours: 24, now: NOW, ownPaths: [scratch("own")], run, log: () => {} });
  const verdict = allowVerdict({ allow: read, due: measured.trees.due, ledgerDue: measured.ledger.due, now: NOW });
  assert.equal(verdict.ok, true, verdict.why);
  const applied = await prune({ repo: f.repo, stateDir: f.state, trees: true, ledger: true, apply: true, allow: verdict, panel: false, roots: [], freshHours: 24, now: NOW, ownPaths: [scratch("own")], run, log: () => {} });
  assert.equal(applied.trees.removed.length, 1);
  assert.equal(applied.ledger.applied.dropped, 1);
  const after = JSON.parse(readFileSync(f.ledgerFile, "utf8"));
  assert.equal(after.trees[`${f.project}::d4d4d4`], undefined, "the named record is gone");
  assert.ok(after.trees[`${f.project}::a1b2c3`], "the other record is still there");
  const spent = spendAllow({ file, doc: read.doc, now: NOW, paths: [f.one] });
  assert.equal(spent.ok, true);
  const again = allowVerdict({ allow: readAllow(file), due: applied.trees.due, now: NOW });
  assert.equal(again.ok, false);
  assert.match(again.why, /already spent/);
});

// ---- the reader's press -------------------------------------------------------------------------------------------

function transport() {
  const out = { status: 0, body: null };
  const sendJson = (_res, status, body) => {
    out.status = status;
    out.body = body;
  };
  return { out, sendJson };
}

const reqFor = (method, body = null) => ({ method, headers: { "x-panel-token": "t" }, body });
const readBody = async (req) => req.body;

test("the press mints a grant, and GET reads it back with its expiry", async () => {
  const state = scratch("route-state");
  const { out, sendJson } = transport();
  const handle = createPruneAllowRoutes({ sendJson, readBody, authorised: () => true, getConfig: () => ({ token: "t" }), stateDir: () => state, now: () => NOW, log: () => {} });
  const handed = await handle(reqFor("POST", { paths: ["repo/.worktrees/one"], keys: ["proj::aaaaaa"], note: "the dry run" }), {}, PRUNE_ALLOW_PATH);
  assert.equal(handed, true);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.by, "reader");
  assert.equal(out.body.paths, 1);
  assert.equal(out.body.keys, 1);
  const onDisk = JSON.parse(readFileSync(path.join(state, "prune-allow.json"), "utf8"));
  assert.equal(onDisk.by, "reader");
  assert.equal(onDisk.via, "panel-press");
  assert.deepEqual(onDisk.paths, ["repo/.worktrees/one"]);
  await handle(reqFor("GET"), {}, PRUNE_ALLOW_PATH);
  assert.equal(out.status, 200);
  assert.equal(out.body.granted, true);
  assert.equal(out.body.usedAt, null);
});

test("the press refuses a caller that names an assistant, and writes no document at all", async () => {
  const state = scratch("route-state");
  const { out, sendJson } = transport();
  const handle = createPruneAllowRoutes({ sendJson, readBody, authorised: () => true, getConfig: () => ({ token: "t" }), stateDir: () => state, now: () => NOW, log: () => {} });
  await handle(reqFor("POST", { paths: ["repo/.worktrees/one"], by: "assistant-2" }), {}, PRUNE_ALLOW_PATH);
  assert.equal(out.status, 403);
  assert.match(out.body.error, /an assistant may run a sweep the reader allowed and may never be the reason one is allowed/);
  assert.equal(existsSync(path.join(state, "prune-allow.json")), false, "no grant was written");
});

test("the press with no paths is a 400, never 'everything', and a bad token is a 403", async () => {
  const state = scratch("route-state");
  const { out, sendJson } = transport();
  const handle = createPruneAllowRoutes({ sendJson, readBody, authorised: (req, token) => token === "t" && req.headers["x-panel-token"] === "t", getConfig: () => ({ token: "t" }), stateDir: () => state, now: () => NOW, log: () => {} });
  await handle(reqFor("POST", { paths: [], keys: [] }), {}, PRUNE_ALLOW_PATH);
  assert.equal(out.status, 400);
  assert.match(out.body.error, /must name at least one path or ledger record/);
  await handle({ method: "POST", headers: { "x-panel-token": "wrong" }, body: { paths: ["repo/.worktrees/one"] } }, {}, PRUNE_ALLOW_PATH);
  assert.equal(out.status, 403);
  // The writer sent a token and it is not this panel's, so that is what the refusal names (queue row 1753).
  assert.match(out.body.error, /the token-match check failed/);
  assert.equal(out.body.code, "panel-token-mismatch");
});
