// A turnover registry entry whose branch is gone: the pure rule, the ref read, and the one write.
//
// What is pinned here, each one a way the prune can look right and be wrong:
//
//   1. an entry whose branch is under `refs/heads` is KEPT, and one that is only under the last fetch's
//      `refs/remotes/origin` is kept too - a branch that exists anywhere the checkout can see is a branch;
//   2. a branch that resolves nowhere is DROPPED, and the drop names the branch and its key in the journal, AFTER the
//      save answered ok - a line about a write that failed is a lie;
//   3. the comparison is case-insensitive, because a ref name is not a case fact on Windows and a settings list must
//      not prune a branch a reader typed in another case;
//   4. a NO-OP pass writes nothing and journals nothing: the registry is only touched when an entry is dead;
//   5. a REF READ THAT FAILED prunes nothing - the fail-closed rule, proved with a git that answers an error and with
//      a project whose path is missing;
//   6. a WRITE THAT FAILED leaves the returned `kept` as the registry actually is (the old list), not as the pass
//      wished it were;
//   7. a real repository read: the tab-separated for-each-ref output is parsed by namespace, so a LOCAL branch with a
//      slash in its name is not mistaken for a remote branch and `origin/HEAD` is never read as a branch.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { deadTurnoverEntries, pruneProjectTurnover, readTurnoverRefs, turnoverDropLine } from "../lib/turnover-prune.js";

const entries = (...pairs) => pairs.map(([branch, key]) => ({ branch, key: key || null }));

test("an entry that resolves locally or on the remote is kept; one that resolves nowhere is dropped", () => {
  const list = entries(["main-work", "task 1"], ["only-local", null], ["only-remote", null], ["dead", "task 4"], ["DEAD-CASE", null]);
  const { kept, dropped } = deadTurnoverEntries(list, { heads: ["main-work", "only-local", "dead-case"], remoteBranches: ["only-remote", "Main-Work"] });
  assert.deepEqual(kept.map((e) => e.branch), ["main-work", "only-local", "only-remote", "DEAD-CASE"]);
  assert.deepEqual(dropped.map((e) => e.branch), ["dead"]);
});

// QUEUE ROW 1217: a dead entry the panel SAW LIVE (it has a recorded tip) is KEPT and reads absent, so the state read
// can name the sha it used to carry and follow a rename. Only a name this panel never saw resolve is dropped.
test("a dead entry with a recorded tip is kept as absent, not dropped by name", () => {
  const list = entries(["seen-live", "task 7"], ["never-seen", null]);
  const { kept, dropped, absent } = deadTurnoverEntries(list, { heads: [], remoteBranches: [], recorded: ["seen-live"] });
  assert.deepEqual(kept.map((e) => e.branch), ["seen-live"]);
  assert.deepEqual(dropped.map((e) => e.branch), ["never-seen"]);
  assert.deepEqual(absent.map((e) => e.branch), ["seen-live"]);
});

test("a recorded dead entry is a quiet pass: nothing is written, nothing is journalled, and it is named absent", async () => {
  let wrote = 0;
  const journal = [];
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [{ branch: "seen-live" }] },
    git: okGit(refLines(["refs/heads/something-else", "something-else"])),
    recorded: ["seen-live"],
    save: async () => {
      wrote += 1;
      return { ok: true };
    },
    journal: (line) => journal.push(line),
  });
  assert.equal(out.ok, true);
  assert.equal(wrote, 0, "the entry stays: the check reports it absent");
  assert.deepEqual(journal, []);
  assert.deepEqual(out.absent.map((e) => e.branch), ["seen-live"]);
});

test("the key rides with the entry and survives both sides of the rule", () => {
  const list = entries(["alive", "init_mx0hbwc0_eqq4ly"], ["gone", "task 821"]);
  const { kept, dropped } = deadTurnoverEntries(list, { heads: ["alive"] });
  assert.deepEqual(kept, [{ branch: "alive", key: "init_mx0hbwc0_eqq4ly" }]);
  assert.deepEqual(dropped, [{ branch: "gone", key: "task 821" }]);
});

test("the journal line names the branch, its key and the project", () => {
  assert.equal(
    turnoverDropLine({ branch: "20261130_1729_pyTerritoryResume", key: "task 821" }, { project: "sales-territory-poc-python" }),
    "sales-territory-poc-python: turnover registry: dropped 20261130_1729_pyTerritoryResume (key task 821) - its branch resolves neither under refs/heads nor under the last fetch's refs/remotes",
  );
  assert.match(turnoverDropLine({ branch: "x", key: null }), /\(no key\)/);
});

// The path is a fixture's own shape, not a folder on the machine that wrote the line: the ref read is injected
// here, and the one test that runs a real git builds its repository under os.tmpdir().
const project = { name: "alpha", path: "/fixtures/alpha", remote: "origin" };
const okGit = (lines) => async () => ({ ok: true, out: lines });
const refLines = (...refs) => refs.map(([full, short]) => `${full}\t${short}`).join("\n");

test("a dead entry is saved away, and the journal names it after the save answered ok", async () => {
  const calls = [];
  const journal = [];
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [{ branch: "alive" }, { branch: "gone", key: "task 7" }] },
    git: okGit(refLines(["refs/heads/alive", "alive"], ["refs/remotes/origin/alive", "origin/alive"])),
    save: async (kept, dropped) => {
      calls.push({ kept, dropped });
      return { ok: true };
    },
    journal: (line) => journal.push(line),
  });
  assert.equal(out.ok, true);
  assert.equal(calls.length, 1, "one write");
  assert.deepEqual(calls[0].kept.map((e) => e.branch), ["alive"]);
  assert.deepEqual(calls[0].dropped.map((e) => e.branch), ["gone"]);
  assert.equal(journal.length, 1);
  assert.match(journal[0], /alpha: turnover registry: dropped gone \(key task 7\)/);
});

test("a no-op pass writes nothing and journals nothing", async () => {
  let wrote = 0;
  const journal = [];
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [{ branch: "alive" }] },
    git: okGit(refLines(["refs/heads/alive", "alive"])),
    save: async () => {
      wrote += 1;
      return { ok: true };
    },
    journal: (line) => journal.push(line),
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.dropped, []);
  assert.equal(wrote, 0);
  assert.deepEqual(journal, []);
});

test("a project that names no branch is a quiet pass with no git read at all", async () => {
  let reads = 0;
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [] },
    git: async () => {
      reads += 1;
      return { ok: true, out: "" };
    },
    save: async () => ({ ok: true }),
  });
  assert.equal(out.ok, true);
  assert.equal(reads, 0);
});

test("a failed ref read prunes NOTHING, and says why", async () => {
  let wrote = 0;
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [{ branch: "maybe-gone" }] },
    git: async () => ({ ok: false, out: "", err: "fatal: not a git repository" }),
    save: async () => {
      wrote += 1;
      return { ok: true };
    },
  });
  assert.equal(out.ok, false);
  assert.match(out.why, /git could not list the refs/);
  assert.equal(wrote, 0, "nothing was written");
  assert.deepEqual(out.kept.map((e) => e.branch), ["maybe-gone"], "the registry reads as it stands");
});

test("a project with no path on this machine is a refusal, not an empty read", async () => {
  const out = await readTurnoverRefs({ name: "beta" }, { git: async () => ({ ok: true, out: "" }) });
  assert.equal(out.ok, false);
  assert.match(out.why, /no path/);
});

test("a write that refused leaves the kept list as the registry actually is", async () => {
  const out = await pruneProjectTurnover({
    project: { ...project, turnoverBranches: [{ branch: "gone" }] },
    git: okGit(refLines(["refs/heads/something-else", "something-else"])),
    save: async () => ({ ok: false, error: "could not write the turnover branch: EPERM" }),
    journal: () => assert.fail("a failed write journals nothing"),
  });
  assert.equal(out.ok, false);
  assert.match(out.why, /EPERM/);
  assert.deepEqual(out.kept.map((e) => e.branch), ["gone"]);
});

test("the ref read parses a REAL repository: local slashes stay local, origin/HEAD is not a branch", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-prune-"));
  const run = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  run("init", "--quiet");
  run("config", "user.email", "test@example.invalid");
  run("config", "user.name", "test");
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  run("add", "a.txt");
  run("commit", "--quiet", "-m", "one");
  run("branch", "feat/kept", "HEAD");
  run("update-ref", "refs/remotes/origin/main", "HEAD");
  run("update-ref", "refs/remotes/origin/on-the-remote", "HEAD");
  run("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  const git = async (cwd, args, timeout) => {
    try {
      const out = execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: timeout || 25000 });
      return { ok: true, out: out.replace(/\r\n/g, "\n").trim() };
    } catch (e) {
      return { ok: false, out: String(e.stdout || ""), err: String(e.stderr || e.message || "") };
    }
  };
  const refs = await readTurnoverRefs({ path: dir, remote: "origin" }, { git });
  assert.equal(refs.ok, true, refs.why || "");
  const branch = run("rev-parse", "--abbrev-ref", "HEAD").trim();
  assert.ok(refs.heads.includes(branch), `the checked-out branch is local (${refs.heads.join(",")})`);
  assert.ok(refs.heads.includes("feat/kept"), "a local branch with a slash is a local branch, not a remote one");
  assert.ok(refs.remoteBranches.includes("on-the-remote"), "an origin branch is read, with the prefix off");
  assert.ok(!refs.remoteBranches.includes("HEAD"), "origin/HEAD is refused");
  assert.ok(!refs.remoteBranches.includes("feat/kept"), "the local slash branch never leaks into the remote list");
  // ...AND EACH REF'S SHA (queue row 1217): a recorded tip is compared against these, and an absent turnover reports one.
  assert.equal(refs.shas["feat/kept"], run("rev-parse", "feat/kept").trim().toLowerCase(), "a local branch carries its sha");
  assert.equal(refs.shas["on-the-remote"], run("rev-parse", "HEAD").trim().toLowerCase(), "a remote-only branch carries the sha the ref holds");
});

test("an entry whose branch is only on the project's own remote (not origin) is kept", async () => {
  const out = await pruneProjectTurnover({
    project: { ...project, remote: "github", turnoverBranches: [{ branch: "github-only" }, { branch: "dead" }] },
    git: okGit(refLines(["refs/remotes/github/github-only", "github/github-only"])),
    save: async () => ({ ok: true }),
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.kept.map((e) => e.branch), ["github-only"]);
});

test("a directory named like a repo that git refuses is a refusal, never a prune of everything", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-notrepo-"));
  const git = async (cwd, args) => {
    try {
      execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      return { ok: true, out: "" };
    } catch (e) {
      return { ok: false, err: String(e.stderr || e.message || "") };
    }
  };
  const out = await pruneProjectTurnover({
    project: { name: "notrepo", path: dir, remote: "origin", turnoverBranches: [{ branch: "keep-me" }] },
    git,
    save: async () => assert.fail("a failed read must not write"),
  });
  assert.equal(out.ok, false);
  assert.deepEqual(out.kept.map((e) => e.branch), ["keep-me"]);
});

// A guard on the shape the reader's list actually has: the projects with dead entries measured on 2026-12-04 carry
// a key on most of them (a per-initiative registry), so a prune that dropped the key would break the one-per-feature
// join even while it removed the right branch.
test("a kept entry keeps the exact {branch, key} shape the config row carried", () => {
  const list = [{ branch: "a", key: "init_mx0hbwc0_eqq4ly" }, { branch: "b" }];
  const { kept } = deadTurnoverEntries(list, { heads: ["a", "b"] });
  assert.deepEqual(kept, [{ branch: "a", key: "init_mx0hbwc0_eqq4ly" }, { branch: "b" }]);
  assert.equal("key" in kept[1], false, "an entry that had no key does not grow one");
});
