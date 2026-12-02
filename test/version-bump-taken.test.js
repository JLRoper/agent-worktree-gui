// A bump to a number origin/main already carries, or a tag already names, is refused by name at commit time.
//
// WHY: the number is chosen on a branch from what main said when the branch was cut, and spent at the merge. When
// another lane lands or claims the same number in between, the branch's bump merges as a no-op: package.json
// already says what the branch says, the merge drops that commit, and the release tag names the commit that got
// there first. Measured on 2026-12-02: v1.210.2 named f499a264 while the replay guard, the actual fix, landed one
// commit later at cc11a4b under the same number. The tool now reads origin/main's package.json (refreshed) and the
// v-tags on the remote BEFORE it writes, and refuses a number either of them holds in a sentence naming the number
// and the tag that holds it. These cases drive the shipped tool through that race in a throwaway remote, and one
// ordinary bump through the unchanged path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { takenNumber, takenSentence } from "../tools/version-number.mjs";
import { GIT_TEST_ENV, ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const pkg = (version) => `{\n  "name": "bump-fixture",\n  "version": "${version}",\n  "private": true\n}\n`;

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  for (const f of ["version.mjs", "version-number.mjs", "release-history.mjs"]) {
    writeFileSync(
      path.join(dest, "tools", f),
      readFileSync(path.join(ROOT, "tools", f), "utf8").split(CR + LF).join(LF),
      "utf8",
    );
  }
}

// One tool run, from inside a lane, with the identity git needs already supplied by panel-testkit.
function tool(work, args) {
  const r = spawnSync(process.execPath, [path.join(work, "tools", "version.mjs"), ...args], {
    cwd: work, encoding: "utf8", env: { ...GIT_TEST_ENV, VERSION_NO_GH: "1" }, windowsHide: true, timeout: 120000,
  });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}

// A bare origin whose main declares 1.0.0 and carries its anchor tag, and clones made at different moments: the
// whole point is that a lane only sees the main and the claims that existed when it last spoke to the remote.
function sandbox() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-bump-taken-"));
  const remote = path.join(dir, "remote.git");
  const seed = path.join(dir, "seed");
  mkdirSync(seed, { recursive: true });
  git(dir, ["init", "-q", "--bare", "-b", "main", remote]);
  git(seed, ["init", "-q", "-b", "main"]);
  configureRepo(seed);
  git(seed, ["config", "core.autocrlf", "false"]);
  copyTools(seed);
  writeFileSync(path.join(seed, "package.json"), pkg("1.0.0"), "utf8");
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "Add the manifest so the version has one home"]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "-q", "-u", "origin", "main"]);
  git(seed, ["tag", "-a", "v1.0.0", "-m", "v1.0.0"]);
  git(seed, ["push", "-q", "origin", "refs/tags/v1.0.0"]);

  const clone = (name) => {
    const dest = path.join(dir, name);
    // autocrlf=false at clone time, not after: the tools were committed LF and a CRLF checkout would show every
    // one of them as a modified file, which the bump would then refuse to sit under.
    git(dir, ["clone", "-q", "-c", "core.autocrlf=false", remote, dest]);
    configureRepo(dest);
    return dest;
  };
  return { dir, remote, seed, clone, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function commitFile(work, rel, text, subject) {
  writeFileSync(path.join(work, rel), text, "utf8");
  git(work, ["add", "--", rel]);
  git(work, ["commit", "-q", "-m", subject]);
}

const versionOf = (work) => JSON.parse(readFileSync(path.join(work, "package.json"), "utf8")).version;

test("the refusal sentence names the number and the tag that holds it", () => {
  const claimed = takenNumber({ version: "1.2.3", baseVersion: "1.2.3", tag: { name: "v1.2.3", commit: "abc1234def" } });
  assert.equal(claimed.taken, true);
  assert.equal(
    takenSentence(claimed, { baseRef: "origin/main", remote: "origin" }),
    "1.2.3 is taken: v1.2.3 already names abc1234def on origin, and origin/main carries 1.2.3",
  );
  // A number the base has passed, with its own tag: both facts are in the sentence.
  const passed = takenNumber({ version: "1.2.2", baseVersion: "1.2.3", tag: { name: "v1.2.2", commit: "abc1234def" } });
  assert.match(
    takenSentence(passed, {}),
    /^1\.2\.2 is taken: v1\.2\.2 already names abc1234def on origin, and origin\/main carries 1\.2\.3$/,
  );
  // A number the base has passed, and only the base's tag to name it: the base is said first, and the tag that
  // anchors it follows.
  const baseOnly = takenNumber({ version: "1.2.2", baseVersion: "1.2.3", tag: null, baseTag: { name: "v1.2.3", commit: "abc1234def" } });
  assert.match(
    takenSentence(baseOnly, {}),
    /^1\.2\.2 is taken: origin\/main carries 1\.2\.3, and v1\.2\.3 already names abc1234def on origin$/,
  );
  assert.equal(takenNumber({ version: "1.2.4", baseVersion: "1.2.3", tag: null }).taken, false);
});

test("a number another lane claimed is refused at the commit, and the next run takes the number above it", () => {
  const box = sandbox();
  try {
    const lane = box.clone("lane");
    commitFile(lane, "lane.txt", "lane\n", "feat: the lane's own change");

    // The claim, from a clone that bumped first and pushed only its tag: main itself has not moved.
    const other = box.clone("other");
    writeFileSync(path.join(other, "package.json"), pkg("1.0.1"), "utf8");
    git(other, ["commit", "-q", "-am", "chore: 1.0.1 - the version this landing carries"]);
    git(other, ["tag", "-a", "v1.0.1", "-m", "v1.0.1"]);
    git(other, ["push", "-q", "origin", "refs/tags/v1.0.1"]);

    const r = tool(lane, ["apply", "patch"]);
    assert.equal(r.code, 1, `${r.out}${r.err}`);
    assert.match(
      r.err,
      /version apply: refused - 1\.0\.1 is taken: v1\.0\.1 already names [0-9a-f]{10} on origin, and origin\/main carries 1\.0\.0/,
      "the refusal names the number and the tag",
    );
    assert.equal(versionOf(lane), "1.0.0", "nothing was written");
    assert.equal(git(lane, ["log", "-1", "--format=%s"]), "feat: the lane's own change", "no bump commit was made");
    assert.equal(git(lane, ["tag", "--list", "v1.0.1"]).trim(), "v1.0.1", "the refusal brought the claim into this clone");

    const again = tool(lane, ["apply", "patch"]);
    assert.equal(again.code, 0, `${again.out}${again.err}`);
    assert.match(again.out, /skipped\s+v1\.0\.1 is already anchored at [0-9a-f]{10}/, "it steps past the fetched claim");
    assert.match(again.out, /package\.json\s+1\.0\.0 -> 1\.0\.2/);
    assert.match(again.out, /claim\s+v1\.0\.2 is on origin at [0-9a-f]{10}/);
    assert.equal(versionOf(lane), "1.0.2");
  } finally {
    box.done();
  }
});

test("a number origin/main already carries is refused with the tag that anchors it there", () => {
  const box = sandbox();
  try {
    const lane = box.clone("lane");
    commitFile(lane, "lane.txt", "lane\n", "fix: the lane's own change");

    // Another landing takes 1.0.1 while this clone still reads main at 1.0.0: the exact window the guard closes.
    const { seed } = box;
    writeFileSync(path.join(seed, "package.json"), pkg("1.0.1"), "utf8");
    git(seed, ["commit", "-q", "-am", "chore: 1.0.1 - the version this landing carries"]);
    git(seed, ["tag", "-a", "v1.0.1", "-m", "v1.0.1"]);
    git(seed, ["push", "-q", "origin", "main", "refs/tags/v1.0.1"]);
    assert.equal(JSON.parse(git(seed, ["show", "origin/main:package.json"])).version, "1.0.1");

    const r = tool(lane, ["apply", "patch"]);
    assert.equal(r.code, 1, `${r.out}${r.err}`);
    assert.match(
      r.err,
      /version apply: refused - 1\.0\.1 is taken: v1\.0\.1 already names [0-9a-f]{10} on origin, and origin\/main carries 1\.0\.1/,
    );
    assert.equal(versionOf(lane), "1.0.0", "nothing was written");
    assert.equal(git(lane, ["log", "-1", "--format=%s"]), "fix: the lane's own change", "no bump commit was made");
    // The refresh is what makes the next run compute above main rather than above this clone's stale copy.
    assert.equal(JSON.parse(git(lane, ["show", "origin/main:package.json"])).version, "1.0.1");

    const again = tool(lane, ["apply", "patch"]);
    assert.equal(again.code, 0, `${again.out}${again.err}`);
    assert.match(again.out, /package\.json\s+1\.0\.0 -> 1\.0\.2/, "the working file still says 1.0.0; the number is above main's");
    assert.match(again.out, /base\s+origin\/main reads 1\.0\.1|free\s+1\.0\.2 is above origin\/main \(1\.0\.1\)/);
  } finally {
    box.done();
  }
});

test("an ordinary bump is unchanged: it writes, commits, tags and claims the number above main", () => {
  const box = sandbox();
  try {
    const lane = box.clone("lane");
    commitFile(lane, "lane.txt", "lane\n", "feat: the lane's own change");

    const r = tool(lane, ["apply", "patch"]);
    assert.equal(r.code, 0, `${r.out}${r.err}`);
    assert.match(r.out, /package\.json\s+1\.0\.0 -> 1\.0\.1/);
    assert.match(r.out, /free\s+1\.0\.1 is above origin\/main \(1\.0\.0\) and no origin tag names it/, "the guard says what it read");
    assert.match(r.out, /commit\s+[0-9a-f]{10}\s+chore: 1\.0\.1 - the version this landing carries/);
    assert.match(r.out, /tag\s+v1\.0\.1 \(annotated\) at [0-9a-f]{10}/);
    assert.match(r.out, /claim\s+v1\.0\.1 is on origin at [0-9a-f]{10}/);
    assert.equal(versionOf(lane), "1.0.1");
    assert.deepEqual(git(lane, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["package.json"]);
    assert.equal(git(lane, ["rev-parse", "v1.0.1^{commit}"]), git(lane, ["rev-parse", "HEAD"]));
  } finally {
    box.done();
  }
});
