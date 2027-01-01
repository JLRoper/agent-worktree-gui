// THE RECEIPT IS KEYED BY REPOSITORY AND NUMBER (queue row 1563).
//
// `pr-79.json` was one file for every repository's PR 79: IA/ai-pipeline-gui's green and IA/ai-development-factory's
// red wrote the same path, so a green from one could be read back as covering the other. This file pins the key, the
// reading rules and the queue door that depends on them, without a repository or a network:
//
//   - the `owner/repo` a url or a remote names, and the shapes that must NOT name one (a local path);
//   - two repositories' receipt files are two files, and each reads back only for its own repository;
//   - today's proved receipts (77, 78, 79, 117, 118, 119) are still readable, because every one of them carries a
//     url that names its repository - and that same url is what stops one of them being read for another repository;
//   - an unkeyed receipt is readable when no repository is named and is never evidence for a named one;
//   - the queue door judges a row by the repository it is in, and names the repositories that DO hold a receipt
//     rather than silently choosing one.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  doneReceiptRefusal,
  namedPr,
  normaliseRepoName,
  readReceipt,
  readReceipts,
  receiptFile,
  receiptRepoOf,
  repoKeyOfUrl,
  sameRepo,
  writeReceipt,
} from "../lib/landing-receipt.js";

const stateDir = () => mkdtempSync(path.join(os.tmpdir(), "wag-receipt-key-"));
const green = (extra) => ({ schema: "landing-receipt/2", phase: "post", pr: 79, ok: true, merge_commit: "a".repeat(40), reds: [], ...extra });
const red = (extra) => ({ schema: "landing-receipt/2", phase: "post", pr: 79, ok: false, merge_commit: "b".repeat(40), reds: [{ kind: "blob", path: "lib/a.js", message: "lib/a.js is blob 2222222 on origin/main" }], ...extra });

test("a repository name is read from the url shapes this board uses, and a local path is not one", () => {
  assert.equal(repoKeyOfUrl("https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/79"), "IA/ai-pipeline-gui");
  assert.equal(repoKeyOfUrl("https://github.com/JLRoper/agent-worktree-gui/pull/1660"), "JLRoper/agent-worktree-gui");
  assert.equal(repoKeyOfUrl("git@github.com:JLRoper/agent-worktree-gui.git"), "JLRoper/agent-worktree-gui");
  assert.equal(repoKeyOfUrl("ssh://git@git.sefl.com:7999/ia/ai-pipeline-gui.git"), "ia/ai-pipeline-gui");
  assert.equal(repoKeyOfUrl("https://git.sefl.com/projects/IT/repos/email-multi/pull-requests/4/files"), "IT/email-multi");
  assert.equal(repoKeyOfUrl("scratch/wag/x/origin.git"), null, "a relative path is not a repository name");
  // A drive-letter path is rejected by the same rule (its leading segment is not a host), and the shape is described
  // rather than written: an absolute path in a tracked line is what tools/absolute-paths.mjs refuses.
  assert.equal(repoKeyOfUrl("/tmp/wag/x/origin.git"), null);
  assert.equal(normaliseRepoName("IA/ai-pipeline-gui"), "IA/ai-pipeline-gui");
  assert.equal(normaliseRepoName("not a repo"), null);
  assert.equal(sameRepo("IA/ai-pipeline-gui", "ia/AI-PIPELINE-GUI"), true);
});

test("two repositories' PR 79 are two files, and each reads back only for its own repository", () => {
  const dir = stateDir();
  try {
    const a = path.join(dir, "landing-receipts", "pr-79-ia-ai-pipeline-gui.json");
    const b = path.join(dir, "landing-receipts", "pr-79-ia-ai-development-factory.json");
    mkdirSync(path.dirname(a), { recursive: true });
    assert.equal(receiptFile(dir, 79, "IA/ai-pipeline-gui"), a);
    assert.equal(receiptFile(dir, 79, "IA/ai-development-factory"), b);
    assert.notEqual(a, b);
    assert.equal(receiptFile(dir, 79, null), path.join(dir, "landing-receipts", "pr-79.json"), "a run with no repository keeps the old name");

    assert.equal(writeReceipt(dir, green({ repo: "IA/ai-pipeline-gui" })).ok, true);
    assert.equal(writeReceipt(dir, red({ repo: "IA/ai-development-factory" })).ok, true);
    assert.ok(existsSync(a) && existsSync(b));

    assert.equal(readReceipt(dir, 79, "IA/ai-pipeline-gui").ok, true);
    assert.equal(readReceipt(dir, 79, "IA/ai-development-factory").ok, false);
    assert.equal(readReceipt(dir, 79, "IT/something-else"), null, "a repository with no receipt has no receipt");
    assert.equal(readReceipts(dir).length, 2);
    // With no repository named, two candidates are an ambiguity, not an answer.
    assert.equal(readReceipt(dir, 79), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("today's proved receipts stay readable, and the url that proves them stops them answering for another repo", () => {
  const dir = stateDir();
  try {
    mkdirSync(path.join(dir, "landing-receipts"), { recursive: true });
    // The six the row names, in the shape they were actually written: one file per number, no `repo` field, a url
    // that names the repository. 79 is the interesting one - a second repository's PR 79 exists as a keyed receipt.
    const legacy = [
      { pr: 77, url: "https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/77", ok: true },
      { pr: 78, url: "https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/78", ok: true },
      { pr: 79, url: "https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/79", ok: true },
      { pr: 117, url: "https://git.sefl.com/projects/IA/repos/ai-development-factory/pull-requests/117", ok: true },
      { pr: 118, url: "https://git.sefl.com/projects/IA/repos/ai-development-factory/pull-requests/118", ok: true },
      { pr: 119, url: "https://git.sefl.com/projects/IA/repos/ai-development-factory/pull-requests/119", ok: true },
    ];
    for (const doc of legacy) {
      // WRITTEN THE WAY THE OLD TOOL WROTE IT: `pr-<n>.json`, one file per number, no `repo` field. The url is the
      // only thing that says which repository it belongs to, and it is what keeps these readable after the key change.
      const file = path.join(dir, "landing-receipts", `pr-${doc.pr}.json`);
      writeFileSync(file, `${JSON.stringify({ ...doc, phase: "post", merge_commit: "c".repeat(40), reds: [] }, null, 2)}\n`, "utf8");
      assert.ok(existsSync(file), `the legacy name still exists for PR ${doc.pr}`);
      assert.equal(JSON.parse(readFileSync(file, "utf8")).repo, undefined, "the old shape carries no repo field");
    }
    // A second repository's PR 79, written by the new tool after this change: red, and keyed.
    assert.equal(writeReceipt(dir, red({ repo: "IA/ai-development-factory" })).ok, true);

    for (const doc of legacy) {
      const repo = repoKeyOfUrl(doc.url);
      const read = readReceipt(dir, doc.pr, repo);
      assert.equal(read && read.ok, true, `PR ${doc.pr} in ${repo} is still readable and green`);
    }
    // THE COLLISION THE KEY EXISTS TO STOP: the same number, another repository, and the green is NOT handed over.
    const other = readReceipt(dir, 79, "IA/ai-development-factory");
    assert.equal(other.ok, false, "ai-development-factory#79 reads its own red receipt, not ai-pipeline-gui's green");
    assert.equal(receiptRepoOf(other), "IA/ai-development-factory");
    // A row in ai-development-factory naming PR 79 is refused on that red; a row in ai-pipeline-gui closes on its green.
    // The PR a row landed is RECORDED (selfLanded), never quoted in its prose (queue row 1735).
    const rows = readReceipts(dir);
    assert.equal(doneReceiptRefusal({ row: { id: 3, selfLanded: { pr: 79 } }, by: "assistant-3", receipts: rows, repo: "IA/ai-pipeline-gui" }), null);
    const refused = doneReceiptRefusal({ row: { id: 4, selfLanded: { pr: 79 } }, by: "assistant-3", receipts: rows, repo: "IA/ai-development-factory" });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /landing receipt is RED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unkeyed receipt is readable with no repository named and never evidence for a named one", () => {
  const dir = stateDir();
  try {
    assert.equal(writeReceipt(dir, green({ url: null })).ok, true);
    assert.equal(readReceipt(dir, 79).ok, true, "no repository named: the one receipt answers");
    assert.equal(readReceipt(dir, 79, "IA/ai-pipeline-gui"), null, "a named repository is not answered by an unkeyed receipt");
    const refused = doneReceiptRefusal({ row: { id: 5, selfLanded: { pr: 79 } }, by: "assistant-3", receipts: readReceipts(dir), repo: "IA/ai-pipeline-gui" });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /no landing receipt for it in IA\/ai-pipeline-gui/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a row's reviewPr names its repository, and the door names the repositories that hold other receipts", () => {
  assert.equal(namedPr({ reviewPr: "IA/ai-development-factory#118" }).repo, "IA/ai-development-factory");
  const receipts = [green({ pr: 118, repo: "IA/ai-pipeline-gui" })];
  const refused = doneReceiptRefusal({ row: { id: 6, reviewPr: "IA/ai-development-factory#118" }, by: "assistant-3", receipts });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /no landing receipt for it in IA\/ai-development-factory/);
  assert.match(refused.error, /There is a receipt for PR #118 in IA\/ai-pipeline-gui, not in IA\/ai-development-factory/);
  assert.match(refused.error, /--repo-key IA\/ai-development-factory/);
});

test("readReceipts caches unchanged files, invalidates on rewrite, and prunes deleted files", () => {
  const dir = stateDir();
  try {
    assert.equal(writeReceipt(dir, green({ pr: 10, repo: "IA/repo-a", at: "2026-12-02T00:00:00.000Z" })).ok, true);
    assert.equal(writeReceipt(dir, green({ pr: 11, repo: "IA/repo-a", at: "2026-12-01T00:00:00.000Z" })).ok, true);
    const badFile = path.join(dir, "landing-receipts", "pr-12-ia-repo-a.json");
    writeFileSync(badFile, "{not json", "utf8");

    const first = readReceipts(dir);
    assert.deepEqual(first.map((r) => r.pr), [11, 10], "oldest first, corrupt skipped");

    const second = readReceipts(dir);
    assert.equal(second.length, 2);
    assert.notEqual(second, first, "returns a fresh array copy so callers cannot mutate the cache");
    assert.equal(second[0], first[0], "unchanged file reuses cached parsed object");
    assert.equal(second[1], first[1], "unchanged file reuses cached parsed object");

    // Rewriting via writeReceipt invalidates the entry immediately even if size and timestamp match.
    assert.equal(writeReceipt(dir, red({ pr: 11, repo: "IA/repo-a", at: "2026-12-03T00:00:00.000Z" })).ok, true);
    const afterRewrite = readReceipts(dir);
    assert.deepEqual(afterRewrite.map((r) => r.pr), [10, 11], "resort reflects updated timestamp");
    assert.equal(afterRewrite[1].ok, false, "updated receipt contents are visible immediately");

    // Fixing the previously corrupt file in place (size changes) makes it readable.
    writeFileSync(badFile, JSON.stringify({ ...green({ pr: 12, repo: "IA/repo-a", at: "2026-12-01T12:00:00.000Z" }) }), "utf8");
    const afterFix = readReceipts(dir);
    assert.deepEqual(afterFix.map((r) => r.pr), [12, 10, 11]);

    // Removing a file prunes it immediately.
    rmSync(badFile);
    const afterDelete = readReceipts(dir);
    assert.deepEqual(afterDelete.map((r) => r.pr), [10, 11]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
