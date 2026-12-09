// A REFUSED SPAWN LINE LEAVES ITS AUTHOR A LINE THEY CAN PASTE BACK (queue row 1051).
//
// The defect: a SPAWN that the panel will refuse was harvested, failed, and the lesson landed on a board list its
// author never reads. The fix is three surfaces measured against the same record:
//
//   1. THE AUDIT ENTRY for the line carries `remedy` and `remedyLine` - the line rewritten to what the cut accepts,
//      built from the stores the cut reads (the queue rows, the project's turnover branch, the project's refs).
//   2. THE PREAMBLE prints it, in the block the command audit already uses for a MISSING line, so the ONE reader that
//      can act on it sees it on its next turn.
//   3. THE BOARD CARD carries it, so the reader sees the same fix.
//
// And two halves of the same row are pinned here from the CUT side:
//
//   4. A KEYLESS line is refused by the assistant cap exactly as a `ROW <id>` line is (it used to skip lane and caps).
//   5. A refused makeWorktree cut is refused BY NAME on a keyless line - it used to reach the `spawned` journal line
//      and read as a tree that was cut.
//
// Every repository under this file is real (a temp git init with one commit on `main`), and the spawner is the REAL
// one (`createSpawn`), so the refusal sentences are the cut's own and not a paraphrase.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { createSpawn } from "../lib/features/spawn.js";
import { parseActions } from "../lib/assistant/actions.js";

const slash = (p) => String(p).replace(/\\/g, "/");

function gitRun(dir, ...args) {
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  return execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-remedy-"));
  const checkout = slash(path.join(dir, "demo"));
  mkdirSync(checkout, { recursive: true });
  gitRun(checkout, "init", "-q", "-b", "main");
  writeFileSync(path.join(checkout, "README.md"), "seed\n");
  gitRun(checkout, "add", "-A");
  gitRun(checkout, "commit", "-q", "-m", "seed");
  const project = { name: "demo", path: checkout, mainBranch: "main" };
  const config = { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  // The gateway probe is the world, not the line: answered reachable so a refusal measured here is the cut's own.
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true } });
  const rows = [];
  const spawner = createSpawn({ getConfig: () => ({ defaultCwd: dir, remoteBranchPolicy: "allow" }), getProjects: () => [project], jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    spawner: spawner.assistantSpawnRun,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  // The harvest acts only at `auto`: at the default `ask` a legal line becomes a card instead of a cut, and these
  // cases are about what the CUT says, so the switch is set explicitly.
  assistant.setSettings({ spawn: "auto" });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, checkout, project, jobs, rows, assistant };
}

const turnOf = (id, text, who = "assistant-1") => ({
  id,
  thread: `plain-thread-${id}`,
  assistantId: who,
  status: "done",
  prompt: "",
  startedAt: new Date().toISOString(),
  lines: [{ kind: "text", text }],
});

const auditOf = (p, turnId) => (p.assistant.commandAudit ? p.assistant.commandAudit.forTurn(turnId) : []);
const jobsInStore = (p) => [...p.jobs.jobs.values()];
const treesNow = (p) =>
  gitRun(p.checkout, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => slash(line.slice("worktree ".length).trim()));

test("a refused SPAWN line leaves an audit record, a preamble line and a card, all with the rewrite", async (t) => {
  const p = fixture(t);
  const line = "SPAWN demo | write the docs";
  const before = { trees: treesNow(p), jobs: jobsInStore(p).length };
  await p.assistant.harvest(turnOf("turn-refused", line));

  // 1. THE AUDIT ENTRY: refused, with the remedy and the LINE.
  const entry = auditOf(p, "turn-refused").find((e) => e.verb === "spawn") || null;
  assert.ok(entry, "the line was audited");
  assert.equal(entry.state, "refused", "the entry reads refused, not pending");
  assert.equal(entry.remedyLine, "SPAWN KIND research demo | write the docs", `the entry carries the rewritten line: ${JSON.stringify(entry.remedyLine)}`);
  assert.match(String(entry.remedy), /KIND research/, "and the sentence naming what changed");

  // 2. THE PREAMBLE: the block the command audit already owns, now with the line to write instead.
  const preamble = (p.assistant.digestNotices("assistant-1") || []).join("\n\n");
  assert.match(preamble, /SPAWN LINES THE PANEL REFUSED/, "the refused block is in the preamble");
  assert.match(preamble, /write instead: SPAWN KIND research demo \| write the docs/, `the rewrite is printed: ${preamble}`);

  // 3. THE CARD: the same fix, on the board.
  const card = (p.assistant.alerts || []).find((a) => a.rule === "spawn-refused" && a.status === "open") || null;
  assert.ok(card, "a refusal card was raised");
  assert.match(String(card.detail), /write instead: SPAWN KIND research demo \| write the docs/, "the card names the line to write: " + card.detail);

  // NOTHING WAS STARTED, and the journal says so in the refusal kind - never `spawned`.
  assert.equal(jobsInStore(p).length, before.jobs, "no job");
  assert.deepEqual(treesNow(p), before.trees, "no tree");
  const kinds = (p.assistant.journal || []).map((j) => j.kind);
  assert.ok(kinds.includes("spawn-refused"), "the refusal is journalled");
  assert.equal(kinds.includes("spawned"), false, "and nothing reads as spawned");
});

test("a keyless cut the spawner refuses is refused by name, never reported as spawned", async (t) => {
  const p = fixture(t);
  const line = "SPAWN KIND implementation demo | change the code";
  const before = treesNow(p);
  await p.assistant.harvest(turnOf("turn-root", line));

  assert.deepEqual(treesNow(p), before, "nothing was cut");
  const kinds = (p.assistant.journal || []).map((j) => j.kind);
  assert.ok(kinds.includes("spawn-refused"), "the refusal is journalled as a refusal: " + JSON.stringify(kinds));
  assert.equal(kinds.includes("spawned"), false, "the keyless half does not journal a tree that was refused");
  const entry = auditOf(p, "turn-root").find((e) => e.verb === "spawn") || null;
  assert.ok(entry, "the line was audited");
  assert.equal(entry.state, "refused", "the audit reads the cut's refusal");
  assert.equal(entry.remedyLine, "SPAWN KIND turnover demo | change the code", `an implementation at the root is rewritten to the container: ${entry.remedyLine}`);
});

test("the assistant cap refuses a KEYLESS cut exactly as it refuses a ROW-linked one", async (t) => {
  const p = fixture(t);
  // Four live trees held by assistant-1 - the reader's default cap.
  for (let i = 1; i <= 4; i += 1) {
    const at = slash(path.join(p.dir, "trees", `live-${i}-dddd44`));
    p.jobs.jobs.set(`job-live-${i}`, {
      id: `job-live-${i}`,
      thread: `wtgui-live-${i}`,
      status: "running",
      cwd: at,
      worktreePath: at,
      branch: `wtgui/live-${i}-dddd44`,
      assistantId: "assistant-1",
      prompt: `live ${i}`,
      lines: [],
      origin: { kind: "assistant-spawn" },
    });
  }
  const keyless = "SPAWN KIND research demo | a fifth piece of work with no row";
  const dry = await p.assistant.spawnLineCheck({ line: keyless });
  assert.equal(dry.code, "tree_cap_assistant", `the dry run answers the cap: ${JSON.stringify({ code: dry.code, reason: dry.reason })}`);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "the fifth piece of work", kind: "research" }).task;
  const linked = `SPAWN ROW ${row.id} KIND research demo | a fifth piece of work with a row`;
  const linkedDry = await p.assistant.spawnLineCheck({ line: linked });
  assert.equal(linkedDry.code, "tree_cap_assistant", "the row-linked line is refused by the same cap");
  const bare = (text) => String(text).replace(/#\d+/g, "").replace(/\s+/g, " ").trim();
  assert.equal(bare(dry.reason), bare(linkedDry.reason), "the two answers are the same sentence, so the cap is not a function of the row token");
  assert.equal(dry.remedy, linkedDry.remedy, "and the FIX is the same sentence for both - only the reason names the row");
  // THE CUT SIDE: the keyless line is refused and journals a refusal rather than a spawn.
  await p.assistant.harvest(turnOf("turn-cap", keyless));
  const kinds = (p.assistant.journal || []).map((j) => j.kind);
  assert.ok(kinds.includes("spawn-refused"), "the keyless cut is refused: " + JSON.stringify(kinds));
  assert.equal(kinds.includes("spawned"), false, "and not reported as spawned");
  assert.equal(parseActions(keyless).spawn[0].taskId, null, "the fixture line really is keyless");
});
