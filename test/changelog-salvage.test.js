// A salvage commit is machine provenance, never a release entry.
//
// The defect this file exists for: the panel commits a reaped run's uncommitted files as `wip: row <id> salvaged
// from run <run>` (lib/jobs.js). `wip:` is not one of the conventional-commit prefixes, so tools/changelog.mjs
// grouped it under "### Other" and published it as a bullet: five of them by v2.26.0 (CHANGELOG.md lines 32, 938,
// 939, 1383 and 1483), the newest under 2.26.0. The reader's question was "how the heck does this even end up in a
// PR changelog".
//
// What is pinned here:
//   - the predicate: `wip:` at the start, or a subject that names the run being salvaged, and nothing else;
//   - the render: the salvage commit is left out of its release, and the feature commit written after it still
//     renders - the drop is one commit, never the one beside it;
//   - the control: an ordinary `chore:` and a bare subject are still listed, so the filter is about the machine
//     subject and not a blanket rule against classes of commit;
//   - the history: a forward render keeps a section the file already carries, so a line published before the
//     filter survives until a deliberate `--full` render. That is the choice the landing states in its PR body.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { renderRepo } from "../tools/changelog.mjs";
import { isSalvageSubject, salvageCommit } from "../tools/changelog-scope.mjs";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const SALVAGE = "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848";

function sandbox() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-salvage-"));
  git(dir, ["init", "-q", "-b", "main"]);
  configureRepo(dir);
  git(dir, ["config", "core.autocrlf", "false"]);
  git(dir, ["remote", "add", "origin", "https://github.com/acme/sandbox.git"]);
  return dir;
}

function setVersion(dir, version) {
  writeFileSync(path.join(dir, "package.json"), `{\n  "name": "sandbox",\n  "version": "${version}",\n  "private": true\n}\n`, "utf8");
}

function commitAll(dir, subject) {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", subject]);
}

function file(dir, name, text) {
  writeFileSync(path.join(dir, name), text, "utf8");
}

function release(dir, version, subject) {
  setVersion(dir, version);
  git(dir, ["commit", "-q", "-am", subject]);
}

// One release section out of the rendered file, the same reading test/changelog-scope.test.js uses.
function section(text, version) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => l.startsWith(`## v${version} `));
  assert.ok(start >= 0, `the file names v${version}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## v")) {
      end = i;
      break;
    }
  }
  while (end > start && lines[end - 1].trim() === "") end -= 1;
  return lines.slice(start, end).join("\n");
}

test("the salvage predicate reads the subject the panel writes, and no ordinary subject", () => {
  assert.equal(isSalvageSubject(SALVAGE), true);
  assert.equal(isSalvageSubject("wip: salvaged from run run_4acd02022ffa4f6a84c1564b5692f055"), true);
  assert.equal(isSalvageSubject("wip: a subject that names no run at all"), true, "the prefix alone is enough");
  assert.equal(isSalvageSubject("row 899 salvaged from run run-salvage-1"), true, "the sentence alone is enough");
  for (const subject of [
    "chore: 1.2.3 - the version this landing carries",
    "feat: the changelog keeps the sections the file carries",
    "a bare subject with no prefix",
    "fix: unsalvaged content is still a change",
    "docs: the word salvaged is not a run",
  ]) {
    assert.equal(isSalvageSubject(subject), false, JSON.stringify(subject));
  }
  assert.equal(salvageCommit({ subject: SALVAGE }).why, "a reaped run's salvaged working tree, not a change this release ships");
  assert.equal(salvageCommit({ subject: "chore: 1.1.0 - the version this landing carries" }), null);
});

test("a salvage commit is left out of its release and the feature commit written after it still renders", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    commitAll(dir, "feat: the first capability");

    // The shape the defect has: the panel saves the reaped run's files, then the next worker's own commit carries
    // the work forward. The salvaged files are in the successor's tree too, so only the message is machine noise.
    file(dir, "salvaged.txt", "the reaped run's files\n");
    commitAll(dir, SALVAGE);
    file(dir, "feature.txt", "the work the run was doing\n");
    commitAll(dir, "feat: the capability the salvaged run was building");
    file(dir, "chore.txt", "boilerplate\n");
    commitAll(dir, "chore: tidy the boilerplate");
    file(dir, "bare.txt", "unclassified\n");
    commitAll(dir, "a bare subject with no prefix");
    release(dir, "1.1.0", "chore: 1.1.0 - the version this landing carries");

    const render = renderRepo({ root: dir, full: true });
    const v110 = section(render.text, "1.1.0");
    assert.doesNotMatch(v110, /wip:|salvaged from run/, "the machine subject is not a bullet");
    assert.match(v110, /feat: the capability the salvaged run was building/, "the feature commit after it still renders");
    assert.match(v110, /chore: tidy the boilerplate/, "an ordinary chore: is still a release entry");
    assert.match(v110, /a bare subject with no prefix/, "a bare subject is still a release entry");
    // Five commits in the range and two left out: the salvage commit, and the landing's own version bump, which is
    // the release's version line rather than an entry (test/changelog-bump.test.js pins that half).
    assert.match(v110, /## v1\.1\.0 .* 3 commits$/m, "five commits in the range, two left out");
    assert.equal(render.salvaged, 1, "the render says how many salvage commits it left out");
    assert.equal(render.dropped, 0, "a salvage commit is not reported as another project's report");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a forward render keeps a published section, so an old salvage line survives until a full render", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    commitAll(dir, "feat: the first capability");
    file(dir, "salvaged.txt", "the reaped run's files\n");
    commitAll(dir, SALVAGE);
    file(dir, "feature.txt", "the work the run was doing\n");
    commitAll(dir, "feat: the capability the salvaged run was building");
    release(dir, "1.1.0", "chore: 1.1.0 - the version this landing carries");

    // The file as the unfixed renderer wrote it: the same section, plus the salvage bullet the old renderer added
    // under "### Other" (the shape CHANGELOG.md line 32 has under 2.26.0).
    const first = renderRepo({ root: dir, full: true });
    // The section as the unfixed renderer wrote it: the feature bullet, plus the salvage bullet under Other.
    const published = section(first.text, "1.1.0");
    const injected = first.text.replace(
      published,
      `${published}\n\n### Other\n\n- ${SALVAGE} ([\`8eadb8a\`](https://github.com/acme/sandbox/commit/8eadb8aeaf9a217f98ac0ad88f9e7abdbf072c02))`,
    );
    assert.notEqual(injected, first.text, "the fixture carries the bullet the old renderer wrote");
    writeFileSync(path.join(dir, "CHANGELOG.md"), injected, "utf8");
    assert.match(section(injected, "1.1.0"), /wip: row 1112/, "the old render published it");

    const forward = renderRepo({ root: dir });
    assert.equal(forward.mode, "forward", "the file is the seed, so this is the landing's own render path");
    assert.equal(section(forward.text, "1.1.0"), section(injected, "1.1.0"), "a kept section is byte for byte the file's own");
    assert.match(section(forward.text, "1.1.0"), /wip: row 1112/, "the already-published line is history, not this render's bullet");

    // A deliberate full render is what rewrites it, and only then does the old line go.
    const full = renderRepo({ root: dir, full: true });
    assert.equal(full.mode, "full");
    assert.doesNotMatch(section(full.text, "1.1.0"), /wip:/, "the full rebuild drops it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
