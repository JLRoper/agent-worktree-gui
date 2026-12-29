// THE NETWORK GIT READS ASK THE POOL, AND STILL ANSWER WHAT THEY ANSWERED (queue row 1590).
//
// `git ls-remote` (the boot's heads answer, the write verifier's proof) and `git remote` (the base-ref probe) are ONE
// CreateProcess each, and on this host the CreateProcess is what the panel's loop pays for: 272-526 ms per ls-remote
// and 265-423 ms per base-ref probe measured inside the boot window. Both ran on the loop that answers every request.
// lib/remote-reads.js is the seam that lets the spawn run in a worker thread, the same move lib/tree-seed-list.js made
// for the tree listing (row 1588) and lib/pids-worker.js for the process table (row 1589).
//
// What is pinned here:
//
//   1. a pool is asked, and the in-process read is NOT made - and the answer carries the worker's `threadId`, which is
//      the only evidence that separates "the read happened" from "the loop paid for it";
//   2. a pool that refuses does not lose the answer: the read falls back to this thread rather than answering nothing;
//   3. a caller with no pool (a probe, a bench, a bare Scheduler) still gets its read, on this thread, as before;
//   4. the seam refuses a command it does not carry, so the pool's job cannot be used as a general git door;
//   5. a REAL Pool, a real worker thread and real git answer the same heads and the same remote names as the
//      in-process calls - and lib/base-ref.js's substitution is the same answer either way.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { chooseRemote, resolveBaseRef } from "../lib/base-ref.js";
import { Pool } from "../lib/pool.js";
import { gitRead, remoteReadStats } from "../lib/remote-reads.js";

const root = mkdtempSync(path.join(tmpdir(), "wag-remote-reads-"));
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* Windows keeps a handle on a directory a git process just used */
  }
});

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
const repo = path.join(root, "repo");
const bare = path.join(root, "origin.git");
mkdirSync(repo, { recursive: true });
mkdirSync(bare, { recursive: true });
git(bare, "init", "-q", "--bare", "-b", "main");
for (const branch of ["main", "feature/one"]) {
  git(repo, "init", "-q", "-b", "main");
  if (branch !== "main") git(repo, "checkout", "-q", "-b", branch);
  git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", `${branch} base`);
}
git(repo, "remote", "add", "origin", bare);
git(repo, "push", "-q", "origin", "main", "feature/one");
const project = { name: "repo", path: repo.replace(/\\/g, "/"), remote: "origin", mainBranch: "main" };

test("a pool is asked and the in-process read is not made", async () => {
  const asked = [];
  const pool = {
    gitRead: async (p, args) => {
      asked.push(`${p.name}: ${args.join(" ")}`);
      return { ok: true, out: "origin", threadId: 7 };
    },
  };
  const answer = await gitRead(project, ["remote"], { pool, timeoutMs: 5000, kind: "remotes" });
  assert.deepEqual(asked, ["repo: remote"], "the pool was asked for this project's read");
  assert.equal(answer.ok, true);
  assert.equal(answer.out, "origin");
  assert.equal(answer.threadId, 7, "the answer carries the thread that read it");
  assert.equal(remoteReadStats().last.remotes.threadId, 7, "and the stats book names that thread");
});

test("a refused job falls back to this thread rather than answering nothing", async () => {
  const before = remoteReadStats().counts.loop;
  const answer = await gitRead(project, ["remote"], {
    pool: {
      gitRead: async () => {
        throw new Error("SCAN_QUEUE_DEFERRED: the queue is full");
      },
    },
    timeoutMs: 15000,
    kind: "remotes",
  });
  assert.equal(answer.ok, true, "the read still answered");
  assert.equal(answer.out, "origin", "with the remote this checkout has");
  assert.equal(answer.threadId, 0, "read on this thread, and said so");
  assert.equal(remoteReadStats().counts.loop, before + 1, "the stats book counted it here");
});

test("a caller with no pool reads it itself, exactly as before", async () => {
  const answer = await gitRead(project, ["ls-remote", "--heads", "origin"], { timeoutMs: 15000, kind: "heads" });
  assert.equal(answer.ok, true);
  assert.equal(answer.threadId, 0);
  assert.match(answer.out, /refs\/heads\/main/, `the heads are the bare repository's own: ${answer.out}`);
});

test("the seam refuses a git command it does not carry", async () => {
  await assert.rejects(
    () => gitRead(project, ["status"], { pool: { gitRead: async () => assert.fail("the pool must not be asked") } }),
    /carries only ls-remote and remote/,
  );
  await assert.rejects(() => gitRead({ path: "" }, ["remote"], {}), /needs a project with a path/);
});

// The worker branch itself, not a stub: a real Pool, a real worker thread, a real git inside it. A stub pool proves
// the seam's order of attempts; only this proves the panel's own loop is not the thread that spawns.
test("the pool answers the same heads and the same remote names, on a worker thread", async () => {
  const headsHere = await gitRead(project, ["ls-remote", "--heads", "origin"], { timeoutMs: 15000, kind: "heads" });
  const namesHere = await gitRead(project, ["remote"], { timeoutMs: 15000, kind: "remotes" });
  const pool = new Pool(1);
  try {
    const headsThere = await gitRead(project, ["ls-remote", "--heads", "origin"], { pool, timeoutMs: 15000, kind: "heads" });
    const namesThere = await gitRead(project, ["remote"], { pool, timeoutMs: 15000, kind: "remotes" });
    const heads = (text) => String(text || "").split("\n").map((l) => l.replace(/^[0-9a-f]+\s+/, "")).sort();
    assert.deepEqual(heads(headsThere.out), heads(headsHere.out), "the worker's heads are the loop's heads");
    assert.ok(heads(headsThere.out).includes("refs/heads/feature/one"), "including the branch that is not main");
    assert.equal(namesThere.out, namesHere.out, "and the remote names are the same list");
    assert.ok(headsThere.threadId > 0, `the ls-remote ran on a worker thread (threadId ${headsThere.threadId})`);
    assert.ok(namesThere.threadId > 0, `the remote names ran on a worker thread (threadId ${namesThere.threadId})`);
    const stats = remoteReadStats();
    assert.ok(stats.counts.worker >= 2, `the stats book counts the worker's reads (${JSON.stringify(stats.counts)})`);
    assert.equal(stats.last.heads.threadId, headsThere.threadId);
    assert.equal(stats.last.remotes.threadId, namesThere.threadId);
  } finally {
    await pool.close();
  }
});

// The base-ref probe end to end: the substitution rule (lib/base-ref.js `chooseRemote`) reads the SAME names off a
// worker thread, and a configured remote the checkout does not have is still replaced rather than left to break
// every row's base ref.
test("the base-ref probe reads its names on a worker thread and substitutes the same remote", async () => {
  const pool = new Pool(1);
  try {
    const missing = await resolveBaseRef({ ...project, remote: "github" }, { pool });
    assert.equal(missing.remote, "origin", "the configured 'github' is not here, so 'origin' is the answer");
    assert.equal(missing.substituted, true);
    assert.equal(missing.remoteRef, "origin/main");
    assert.equal(remoteReadStats().last.remotes.threadId > 0, true, "and the names were read in a worker");
    const names = (await gitRead(project, ["remote"], { timeoutMs: 15000, kind: "remotes" })).out.split("\n");
    const rule = chooseRemote("github", names);
    for (const field of ["remote", "substituted", "note"]) {
      assert.equal(missing[field], rule[field], `the same rule answers the same '${field}'`);
    }
  } finally {
    await pool.close();
  }
});
