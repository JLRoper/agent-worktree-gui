// THE CHECKER WAS THE BROKEN LINK (queue row 1085).
//
// The panel journals every action line before its effect and reconciles it afterwards by reading the stores back.
// On 2026-12-14 that store held 600 entries: 358 applied, 221 MISSING, 21 refused - and 178 carried the literal
// error "the reconciliation threw spawn is not defined", 175 of them TODO lines. The reconciler recorded its OWN
// crash as MISSING, and MISSING is the state that tells the author "the store does not hold it - re-issue it or
// correct it". The audit's note of 2026-12-10 16:55 records four TODO writes reported as lost that were in
// todos.json all along: a checker that mis-reports manufactures the duplicates it exists to prevent.
//
// The three cases below are the row's own proof, and each one is red on the tree before the fix:
//
//   1. a reconcile whose reader throws records `unverified` with the error text, raises no MISSING card, and is
//      judged again on the next pass (on the old tree it recorded MISSING and the entry was never read again);
//   2. a refused SPAWN wakes its author exactly once, with the refused line, the remedy and the row id (on the old
//      tree the refusal woke nobody - the lesson waited for a digest);
//   3. an unverified TODO wakes nobody and is not listed as "not carried out" (on the old tree it was MISSING, it
//      raised a card and it printed the re-issue sentence).
//
// The last case pins the one-character bug behind the throw: `Number.isFinite(spawn)` where the value computed two
// lines above is `spawned`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { createSpawn } from "../lib/features/spawn.js";
import { reconcileEntry } from "../lib/assistant/command-audit.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const nowIso = () => new Date().toISOString();

function gitRun(dir, ...args) {
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  return execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A panel with no projects and no stores but the ones the audit reads: enough to journal a line, reconcile it under
// a reader the test controls, and see what the author would be told.
function barePanel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-unverified-"));
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile: path.join(dir, "assistant.json"),
      defaultCwd: dir,
    },
    jobs: { list: () => [], get: () => null, push: () => null },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, assistant };
}

// A repository and a real spawner, so a refused SPAWN is refused by the CUT and not by a stub: the remedy sentence
// the wake carries is then the one the panel really writes.
function spawnPanel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-unverified-spawn-"));
  const checkout = slash(path.join(dir, "demo"));
  mkdirSync(checkout, { recursive: true });
  gitRun(checkout, "init", "-q", "-b", "main");
  writeFileSync(path.join(checkout, "README.md"), "seed\n");
  gitRun(checkout, "add", "-A");
  gitRun(checkout, "commit", "-q", "-m", "seed");
  const project = { name: "demo", path: checkout, mainBranch: "main" };
  const config = { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true } });
  const rows = [];
  const spawner = createSpawn({ getConfig: () => ({ defaultCwd: dir, remoteBranchPolicy: "allow" }), getProjects: () => [project], jobs, getRows: () => rows });
  const make = () =>
    new Assistant({
      config,
      jobs,
      spawner: spawner.assistantSpawnRun,
      getProjects: () => [project],
      getRows: () => rows,
      getChildren: () => ({}),
      onEvent: () => {},
      onLog: () => {},
    });
  const assistant = make();
  assistant.setSettings({ spawn: "auto" });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, checkout, project, jobs, rows, assistant, make };
}

const turnOf = (id, text, who = "assistant-1") => ({
  id,
  thread: `plain-thread-${id}`,
  assistantId: who,
  status: "done",
  prompt: "",
  startedAt: nowIso(),
  lines: [{ kind: "text", text }],
});

// One TODO line's audit entry, journalled the way the harvest writes it: the line names the SPAWN above it by index
// and no tree, which is the exact shape that used to throw.
function todoEntry(turn, over = {}) {
  return {
    assistantId: "assistant-1",
    thread: ASSISTANT_THREAD,
    runId: "run-1",
    turn,
    verb: "todo",
    raw: "TODO add: run the gate",
    parsed: { op: "add", text: "run the gate", spawn: 0 },
    at: nowIso(),
    lineIndex: 1,
    occurrence: 0,
    baseline: { todoIds: [] },
    state: "pending",
    ...over,
  };
}

test("a reconcile whose reader throws records unverified, raises no card, and is judged again next pass", async (t) => {
  const p = barePanel(t);
  const turn = "turn-reader-throws";
  p.assistant.commandAudit.journal(todoEntry(turn));
  // The reader the reconciler cannot use. `ReferenceError` is the class the live panel hit 178 times. The job list
  // resolves the SPAWN above the line, so the TODO read is the one that throws - the exact path the live throw
  // took, where the tree was known and the list read failed.
  p.assistant.commandAuditReads = () => ({
    journal: () => [],
    jobs: () => [{ cwd: "demo/.worktrees/one", origin: { turnId: turn } }],
    todos: () => {
      throw new ReferenceError("spawn is not defined");
    },
  });

  const first = p.assistant.reconcileCommandAudit({ id: turn });
  assert.equal(first.length, 1, "the entry was reconciled");
  assert.equal(first[0].state, "unverified", "a reader failure is UNVERIFIED, never MISSING");
  assert.match(String(first[0].showed), /spawn is not defined/, "the error text is recorded: " + first[0].showed);
  assert.equal(p.assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "no MISSING card was raised");
  assert.deepEqual(p.assistant.commandAuditWarningLines("assistant-1"), [], "and nothing is listed as not carried out");

  const persisted = JSON.parse(readFileSync(path.join(p.dir, "command-audit.json"), "utf8"));
  assert.equal(persisted.entries[0].state, "unverified", "the file agrees with the memory");

  // THE NEXT PASS JUDGES IT AGAIN. The store reads fine this time and the item is there, so the line is applied -
  // the old tree left it MISSING and never looked at it again.
  p.assistant.commandAuditReads = () => ({
    journal: () => [],
    jobs: () => [{ cwd: "demo/.worktrees/one", origin: { turnId: turn } }],
    todos: (where) => ({ key: String(where), items: [{ id: 9, text: "run the gate", status: "open", at: nowIso() }] }),
  });
  const second = p.assistant.reconcileCommandAudit({ id: turn });
  assert.equal(second.length, 1, "an unverified entry is re-read on the next reconcile");
  assert.equal(second[0].state, "applied", "and it settles applied when the store is readable: " + second[0].showed);
});

test("a TODO line that names a SPAWN index and no tree no longer throws", () => {
  const at = Date.now() - 1000;
  const entry = todoEntry("turn-index", { baseline: { todoIds: [] }, at: new Date(at).toISOString() });
  const out = reconcileEntry(entry, {
    journal: () => [],
    jobs: () => [{ cwd: "demo/.worktrees/one", origin: { turnId: "turn-index" } }],
    todos: (where) => ({ key: String(where), items: [{ id: 9, text: "run the gate", status: "open", at: new Date(at + 500).toISOString() }] }),
  });
  assert.equal(out.state, "applied", "the tree is resolved from the SPAWN above and the item is found: " + out.showed);
  assert.match(String(out.showed), /item #9/, "and the item is named");
});

test("a refused SPAWN wakes its author exactly once, with the line, the remedy and the row id", async (t) => {
  const p = spawnPanel(t);
  const turn = "turn-refused";
  const line = "SPAWN KIND research #4242 demo | write the docs";
  await p.assistant.harvest(turnOf(turn, line));

  const entry = p.assistant.commandAudit.forTurn(turn).find((e) => e.verb === "spawn") || null;
  assert.ok(entry, "the line was audited");
  assert.equal(entry.state, "refused", "the entry reads refused");

  const wakes = p.assistant.pendingWake.filter((w) => String(w.rule || "") === "command-refused");
  assert.equal(wakes.length, 1, `the refusal woke its author once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.match(said, /SPAWN line was refused/, "the wake names the verb: " + said);
  assert.ok(said.includes(line), "the wake carries the refused line: " + said);
  assert.match(said, /the fix: /, "the wake carries a remedy: " + said);
  assert.match(said, /row #4242/, "the wake names the row: " + said);
  assert.equal(wakes[0].assistantId, "assistant-1", "it went to the assistant whose turn wrote the line");
  assert.ok(entry.remedyWokeAt || p.assistant.commandAudit.forTurn(turn).some((e) => e.remedyWokeAt), "the wake is stamped on the audit entry");

  // ONCE. The same turn, refused again - a re-harvest or a boot that re-reads the stored turn - is still one wake.
  await p.assistant.raiseSpawnRefusalCard({ what: "SPAWN KIND research #4242 demo", taskId: 4242, reason: "no such row", remedy: "drop the id", rawLine: line, turnId: turn, who: "assistant-1" });
  assert.equal(p.assistant.pendingWake.filter((w) => String(w.rule || "") === "command-refused").length, 1, "a second raise for the same turn and line does not wake twice");

  // ...AND ACROSS A BOOT: the stamp is on the entry, so a fresh Assistant reading the same files does not wake again.
  const reloaded = p.make();
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (reloaded[timer]) clearTimeout(reloaded[timer]);
  });
  const again = reloaded.wakeRefusedCommand({ verb: "spawn", rawLine: line, reason: "no such row", turnId: turn, who: "assistant-1", rowId: 4242 });
  assert.equal(again, null, "the durable stamp answers the second boot");
  assert.equal(reloaded.pendingWake.length, 0, "so nothing was queued on it");
});

test("an unverified TODO wakes nobody and is not listed as not carried out", async (t) => {
  const p = barePanel(t);
  const turn = "turn-quiet";
  p.assistant.commandAudit.journal(todoEntry(turn));
  p.assistant.commandAuditReads = () => ({
    journal: () => [],
    jobs: () => [{ cwd: "demo/.worktrees/one", origin: { turnId: turn } }],
    todos: () => {
      throw new TypeError("todos store is not readable");
    },
  });
  // The harvest's own end-of-turn reconcile is the pass that judges this turn.
  p.assistant.reconcileCommandAudit({ id: turn });

  const entry = p.assistant.commandAudit.forTurn(turn)[0];
  assert.equal(entry.state, "unverified", "the read failed, so the line is unverified");
  assert.equal(p.assistant.pendingWake.length, 0, "an unverified line wakes nobody - there is nothing to repair");
  assert.deepEqual(p.assistant.commandAuditWarningLines("assistant-1"), [], "and it is not in the not-carried-out list");

  const preamble = (p.assistant.digestNotices("assistant-1") || []).join("\n\n");
  assert.match(preamble, /could NOT VERIFY/, "the preamble says the read failed, in its own block: " + preamble);
  assert.match(preamble, /nothing is owed and nothing is re-issued/, "in the unverified wording");
  assert.doesNotMatch(preamble, /re-issue it or correct it/, "and never with the MISSING sentence");
  assert.doesNotMatch(preamble, /NOT carry out/, "it is not listed under the not-carried-out block");
  assert.equal(p.assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "and no board card claims it was lost");
});
