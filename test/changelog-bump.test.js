// The landing tool's own version bump is the version line, not an entry.
//
// The defect this file exists for: land:pr writes its bump as a commit of its own,
// `chore: <version> - the version this landing carries`, and tools/changelog.mjs lists every commit between two
// tags - so the bump was published as a bullet. In a release the landing carried nothing else for it was the ONLY
// bullet (the reader's complaint: 3.43.89 to 3.43.91 each read as a version with that line under Other), and in
// every other release it was one line repeating what the heading above it already said.
//
// What is pinned here:
//   - the predicate: the exact shape the tool writes, and only for the version the release carries; a genuine
//     `chore:` and a bump naming ANOTHER version (a sibling lane's, arrived with a merge) do not match;
//   - the render: a bump-only release keeps its heading - version number, date, anchor and compare link - and lists
//     no entries, saying in one line that the range carried only the bump;
//   - the control: real work beside a bump is untouched, and a genuine chore still appears under Other as before;
//   - the count: the render reports how many bumps it left out, so the omission is a printed fact.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { collectReleases, renderRepo } from "../tools/changelog.mjs";
import { isLandingBumpSubject, landingBumpCommit } from "../tools/changelog-scope.mjs";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const BUMP = (version) => `chore: ${version} - the version this landing carries`;

function sandbox() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-bump-"));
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

// A release with real work in the range: the work commits first, then the bump the landing writes last.
function release(dir, version, subject) {
  setVersion(dir, version);
  git(dir, ["commit", "-q", "-am", subject]);
}

// One release section out of the rendered file, the same reading test/changelog-salvage.test.js uses.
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

test("the predicate reads the subject the landing tool writes, for its own version only", () => {
  assert.equal(isLandingBumpSubject(BUMP("3.43.92"), "3.43.92"), true);
  assert.equal(isLandingBumpSubject(BUMP("3.43.92")), true, "no version asked for: any bump is a bump");
  assert.equal(isLandingBumpSubject(`  ${BUMP("1.2.3")}  `, "1.2.3"), true, "the subject is trimmed");
  assert.equal(isLandingBumpSubject("chore: 3.43.92 - the version this landing carries, above main's 3.43.91", "3.43.92"), true, "the tool's own trailing reason");
  assert.equal(isLandingBumpSubject("chore: 1.2.3 - the version this landing carries (1.2.2 is claimed by wtgui/x)", "1.2.3"), true);

  assert.equal(isLandingBumpSubject(BUMP("3.43.92"), "3.43.93"), false, "a bump naming another version is not this release's");
  assert.equal(isLandingBumpSubject("chore: 3.43.92 - the same number, declared on a branch", "3.43.92"), false);
  for (const subject of [
    "chore: tidy the boilerplate",
    "chore: drop the dead selector",
    "chore(deps): raise the parser",
    "docs: the report names the version this landing carries",
    "feat: the changelog keeps the sections the file carries",
    "chore: 1.2.3 - the version this landing carries nothing extra",
    "Chore: 1.2.3 - the version this landing carries",
    "a bare subject with no prefix",
  ]) {
    assert.equal(isLandingBumpSubject(subject, "1.2.3"), false, JSON.stringify(subject));
  }
  assert.equal(landingBumpCommit({ subject: BUMP("1.2.3") }, "1.2.3").why, "the landing's own version bump, which is the version line itself");
  assert.equal(landingBumpCommit({ subject: "chore: tidy the boilerplate" }, "1.2.3"), null);
  // The files decide: the tool commits package.json and stops, so a bump-shaped subject carrying anything else is a
  // commit with work folded into it and stays an entry (19 of this history's 862 bumps are that shape).
  const bumpOnly = { subject: BUMP("1.2.3"), files: [{ status: "M", path: "package.json" }] };
  const withCode = { subject: BUMP("1.2.3"), files: [{ status: "M", path: "package.json" }, { status: "M", path: "lib/tree-liveness.js" }] };
  const withReport = { subject: BUMP("1.2.3"), files: [{ status: "M", path: "package.json" }, { status: "A", path: "docs/reports/x.html" }] };
  assert.ok(landingBumpCommit(bumpOnly, "1.2.3"), "package.json alone is the bump");
  assert.equal(landingBumpCommit(withCode, "1.2.3"), null, "a code file folded into the bump keeps it listed");
  assert.equal(landingBumpCommit(withReport, "1.2.3"), null, "a report folded into the bump keeps it listed");
});

test("a bump-only release keeps its version line, lists no entries and says why", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    file(dir, "one.txt", "the work v1.0.0 ships\n");
    commitAll(dir, "feat: the first capability");
    release(dir, "1.1.0", BUMP("1.1.0"));

    // The shape the reader complained about: the range after v1.0.0 is the bump and nothing else, because this
    // landing carried no work of its own (a re-land, or a tree whose work another number already took).
    const render = renderRepo({ root: dir, full: true });
    const v110 = section(render.text, "1.1.0");
    assert.match(v110, /^## v1\.1\.0 .* 0 commits$/m, "the heading still reports the version, the date and an entry count of zero");
    assert.doesNotMatch(v110, /the version this landing carries/, "the bump is not an entry");
    assert.doesNotMatch(v110, /### Other/, "and no empty group heading is left behind");
    assert.match(v110, /_Only the landing's own version bump: this release carried nothing else\._/, "the release says what it carried");
    assert.match(v110, /\[\`[0-9a-f]{7}\`\]\(https:\/\/github\.com\/acme\/sandbox\/commit\/[0-9a-f]{40}\)/, "the anchor commit is still named");
    assert.match(v110, /compare v1\.0\.0\.\.\.v1\.1\.0/, "and the compare link");
    assert.equal(render.bumped, 1, "the render says how many bumps it left out");
    assert.equal(render.salvaged, 0, "a bump is not reported as a salvage commit");
    assert.equal(render.dropped, 0, "nor as another project's report");

    // The releases around it are untouched: the work commit is listed, and the file still begins at the newest.
    assert.match(section(render.text, "1.0.0"), /feat: the first capability/);
    assert.match(render.text, /2 releases from v1\.0\.0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a genuine chore still appears under Other, beside a bump that does not", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    commitAll(dir, "feat: the first capability");
    file(dir, "feature.txt", "the change this release ships\n");
    commitAll(dir, "feat: the capability this release adds");
    file(dir, "chore.txt", "boilerplate\n");
    commitAll(dir, "chore: tidy the boilerplate");
    release(dir, "1.1.0", BUMP("1.1.0"));

    const render = renderRepo({ root: dir, full: true });
    const v110 = section(render.text, "1.1.0");
    assert.match(v110, /## v1\.1\.0 .* 2 commits$/m, "two entries: the feature and the chore, not the bump");
    assert.match(v110, /### Other\n\n- chore: tidy the boilerplate /, "an ordinary chore: is still listed under Other");
    assert.match(v110, /- feat: the capability this release adds /, "the real work is listed beside it");
    assert.doesNotMatch(v110, /the version this landing carries/, "the bump alone is left out");
    assert.equal(render.bumped, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bump naming another version is a listed entry, because it is not this release's bump", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    commitAll(dir, "feat: the first capability");
    release(dir, "1.0.1", "fix: the defect the first capability had");
    // A sibling lane's bump, arrived with a merge: it names 1.0.1 while the next release declares 1.0.2. Dropping
    // it would hide a commit this changelog has never explained, so the rule is the release's OWN number.
    file(dir, "other.txt", "the sibling lane's tree\n");
    commitAll(dir, "chore: 1.0.1 - the version this landing carries, claimed by another lane");
    release(dir, "1.0.2", BUMP("1.0.2"));

    const render = renderRepo({ root: dir, full: true });
    const v102 = section(render.text, "1.0.2");
    assert.match(v102, /the version this landing carries, claimed by another lane/, "the other number's bump is an entry here");
    assert.doesNotMatch(v102, /chore: 1\.0\.2 - the version this landing carries/, "this release's own bump is not");
    assert.equal(render.bumped, 1, "only the release's own bump was left out");
    assert.match(section(render.text, "1.0.1"), /fix: the defect the first capability had/, "the release before it is untouched");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bump-shaped commit that carries work stays listed, so nothing this release ships disappears", () => {
  const dir = sandbox();
  try {
    setVersion(dir, "1.0.0");
    commitAll(dir, "feat: the first capability");
    // The shape 2.26.4 has: the bump commit also carries the fix and its test. Dropping it by its subject would
    // hide the fix from the release, so the bump is the commit that changes package.json and nothing else.
    setVersion(dir, "1.0.1");
    file(dir, "liveness.js", "the fix the bump commit also carries\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", BUMP("1.0.1")]);
    assert.deepEqual(git(dir, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean).sort(), ["liveness.js", "package.json"]);

    const render = renderRepo({ root: dir, full: true });
    const v101 = section(render.text, "1.0.1");
    assert.match(v101, /the version this landing carries/, "the commit is listed, because it shipped a file");
    assert.match(v101, /1 commit/);
    assert.equal(render.bumped, 0, "nothing was dropped from this release");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("collectReleases counts the bump apart from the scope and the salvage drops", () => {
  const versions = [
    { version: "1.0.0", sha: "a".repeat(40), date: "2026-01-01" },
    { version: "1.1.0", sha: "b".repeat(40), date: "2026-01-02" },
  ];
  const range = [
    { sha: "1".repeat(40), subject: "feat: the work", files: [{ status: "M", path: "lib/x.js" }] },
    { sha: "2".repeat(40), subject: "wip: row 7 salvaged from run run_1", files: [{ status: "A", path: "lib/y.js" }] },
    { sha: "3".repeat(40), subject: BUMP("1.1.0"), files: [{ status: "M", path: "package.json" }] },
  ];
  const releases = collectReleases(versions, () => range, { startIndex: 1 });
  assert.equal(releases.length, 1);
  assert.deepEqual(releases[0].commits.map((c) => c.subject), ["feat: the work"]);
  assert.equal(releases[0].bumped, 1);
  assert.equal(releases[0].salvaged, 1);
  assert.equal(releases[0].dropped, 0);
  // A kept release (its section is the file's own) counts nothing of any kind: it lists no range at all.
  const kept = collectReleases(versions, () => range, { startIndex: 1, skip: () => true });
  assert.equal(kept[0].bumped, 0);
  assert.equal(kept[0].commits.length, 0);
});
