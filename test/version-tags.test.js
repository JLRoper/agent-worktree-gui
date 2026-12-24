// The version bump anchors itself: apply tags the commit it makes, and the backfill repairs history once.
//
// WHY: tools/version.mjs wrote the number and stopped, so every bump was a tag somebody had to remember — and
// eight of them (0.86.0 .. 0.92.0) were forgotten until `npm run verify:version-tags` went red on main. The gate
// was right and the tool was incomplete: advice, gate and write, with nothing that anchors. These cases drive
// the real tool in a throwaway repository, because the thing being pinned is git's own behaviour — that the tag
// is annotated, that it names the commit that carries the number, that a dirty tree gets neither commit nor tag,
// and that a second backfill creates nothing rather than duplicating or failing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GIT_TEST_ENV, ROOT, git } from "../tools/panel-testkit.mjs";
import { bumpPendingLanding, checkReleaseTags } from "../tools/verify-version-tags.mjs";

const VERSION = path.join(ROOT, "tools", "version.mjs");
const GATE = path.join(ROOT, "tools", "verify-version-tags.mjs");

// One tool run, in a throwaway repo, with the identity git needs already supplied by panel-testkit's helper.
function tool(file, args, cwd) {
  const r = spawnSync(process.execPath, [file, ...args], {
    cwd, encoding: "utf8", env: GIT_TEST_ENV, windowsHide: true, timeout: 120000,
  });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}

const pkg = (version) => `{\n  "name": "fixture",\n  "version": "${version}"\n}\n`;

// A repository whose package.json history declares exactly these versions, one commit each, oldest first. No
// tags: that is the state main was in.
async function fixture(t, versions) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-version-tags-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  const shas = [];
  for (const version of versions) {
    await writeFile(path.join(dir, "package.json"), pkg(version));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", `chore: ${version}`]);
    shas.push(git(dir, ["rev-parse", "HEAD"]));
  }
  return { dir, shas };
}

const tags = (dir) =>
  git(dir, ["for-each-ref", "--format=%(refname:short)%09%(objecttype)%09%(*objectname)", "refs/tags"])
    .split("\n").filter(Boolean).map((line) => {
      const [name, type, commit] = line.split("\t");
      return { name, type, commit };
    });

test("apply commits the bump and anchors that commit with an annotated tag", async (t) => {
  const { dir, shas } = await fixture(t, ["0.1.0"]);
  const r = tool(VERSION, ["apply", "minor"], dir);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")).version, "0.2.0", "the number moved");

  const head = git(dir, ["rev-parse", "HEAD"]);
  assert.notEqual(head, shas[0], "the bump is a commit of its own");
  assert.equal(git(dir, ["log", "-1", "--format=%s"]), "chore: 0.2.0 - the version this landing carries");

  const [tag] = tags(dir);
  assert.equal(tag.name, "v0.2.0");
  assert.equal(tag.type, "tag", "annotated: a lightweight tag carries no message and the gate rejects it");
  assert.equal(tag.commit, head, "the tag names the commit that carries the bump, not an earlier one");
  assert.match(git(dir, ["cat-file", "-p", "v0.2.0"]), /package\.json first carried 0\.2\.0 at [0-9a-f]{10}/, "the message records where the number appeared");
  assert.equal(git(dir, ["status", "--porcelain"]), "", "the run leaves nothing uncommitted");
});

test("apply writes the number but neither commits nor tags a dirty tree, and says which", async (t) => {
  const { dir, shas } = await fixture(t, ["0.1.0"]);
  await writeFile(path.join(dir, "notes.txt"), "work in progress\n");

  const r = tool(VERSION, ["apply", "patch"], dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /0\.1\.0 -> 0\.1\.1/, "the number is still written: the bump is the agent's declaration");
  assert.match(r.out, /no commit and no tag/, "and it says plainly that neither happened");
  assert.match(r.out, /notes\.txt/, "naming the change that blocked the commit");

  assert.equal(git(dir, ["rev-parse", "HEAD"]), shas[0], "HEAD did not move");
  assert.deepEqual(tags(dir), [], "no tag was created against a tree that carries somebody else's work");
});

test("tag refuses a dirty tree and creates nothing", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  await writeFile(path.join(dir, "notes.txt"), "work in progress\n");

  const r = tool(VERSION, ["tag"], dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /refused — the tree is dirty/);
  assert.deepEqual(tags(dir), []);
});

test("tag anchors a bump committed by hand, and a second run changes nothing", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.2.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: 0.2.0"]);

  const first = tool(VERSION, ["tag"], dir);
  assert.equal(first.code, 0, first.err);
  const anchored = tags(dir);
  assert.deepEqual(anchored.map((x) => [x.name, x.type, x.commit]), [["v0.2.0", "tag", git(dir, ["rev-parse", "HEAD"])]]);

  const again = tool(VERSION, ["tag"], dir);
  assert.equal(again.code, 0, "an already-anchored commit is not a failure");
  assert.match(again.out, /already an annotated tag/);
  assert.deepEqual(tags(dir), anchored, "no duplicate, nothing moved");
});

test("tag --force moves the anchor onto the commit a rebase merge re-created", async (t) => {
  const { dir } = await fixture(t, ["0.1.0", "0.2.0"]);
  assert.equal(tool(VERSION, ["tag"], dir).code, 0, "anchor the branch's own commit first");
  const before = git(dir, ["rev-parse", "v0.2.0^{commit}"]);

  // What `gh pr merge --rebase` does to the branch: the same tree, a new sha.
  git(dir, ["commit", "--amend", "-m", "chore: 0.2.0 — the version this landing carries"]);
  const onMain = git(dir, ["rev-parse", "HEAD"]);
  assert.notEqual(onMain, before);

  const refused = tool(VERSION, ["tag"], dir);
  assert.equal(refused.code, 1, "a tag that already names another commit is not moved silently");
  assert.match(refused.err, /already exists at [0-9a-f]{10}.*--force/);

  const forced = tool(VERSION, ["tag", "--force"], dir);
  assert.equal(forced.code, 0, forced.err);
  assert.equal(git(dir, ["rev-parse", "v0.2.0^{commit}"]), onMain, "the anchor follows the commit main carries");
});

test("backfill anchors every version once, and a second run creates nothing and does not fail", async (t) => {
  const { dir, shas } = await fixture(t, ["0.1.0", "0.2.0", "0.3.0"]);

  const first = tool(VERSION, ["backfill"], dir);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /0 already anchored, 3 tagged now/);

  const anchored = tags(dir);
  assert.deepEqual(anchored.map((x) => x.name), ["v0.1.0", "v0.2.0", "v0.3.0"]);
  for (const [i, tag] of anchored.entries()) {
    assert.equal(tag.type, "tag", `${tag.name} is annotated`);
    assert.equal(tag.commit, shas[i], `${tag.name} names the commit that first declared it`);
  }

  const second = tool(VERSION, ["backfill"], dir);
  assert.equal(second.code, 0, "the second run must not fail");
  assert.match(second.out, /3 already anchored, 0 tagged now/);
  assert.deepEqual(tags(dir), anchored, "no duplicate and no moved tag");

  const gate = tool(GATE, [], dir);
  assert.equal(gate.code, 0, `${gate.out}${gate.err}`);
  assert.match(gate.out, /PASS/, "the gate the backfill exists to satisfy reads PASS on the fixture");
});

// The shape that mis-anchored v1.5.0: the changelog render lands on top of the bump, so the ref's tip reads the
// bumped number while its diff touches only CHANGELOG.md. Reading the version out of the tip's tree and tagging
// the tip is what this case pins against; the anchor has to be the commit whose patch carried the number.
test("tag --ref anchors the bump under a render commit, not the render tip", async (t) => {
  const { dir, shas } = await fixture(t, ["0.1.0", "0.2.0"]);
  // main's earlier bump is already anchored, so the only finding this case can produce is v0.2.0's anchor.
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  await writeFile(path.join(dir, "CHANGELOG.md"), "# Changes\n\n## v0.2.0\n\n- feat: a thing\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "docs: render the 0.2.0 section at the rebased tip"]);
  const tip = git(dir, ["rev-parse", "HEAD"]);

  const r = tool(VERSION, ["tag", "--ref", "main"], dir);
  assert.equal(r.code, 0, r.err);
  assert.equal(git(dir, ["rev-parse", "v0.2.0^{commit}"]), shas[1], "the anchor is the commit that declared 0.2.0");
  assert.notEqual(git(dir, ["rev-parse", "v0.2.0^{commit}"]), tip, "and not the render commit the ref resolves to");
  assert.match(r.out, /not main's tip/, "the run says it walked past the tip instead of tagging it");
  assert.match(git(dir, ["cat-file", "-p", "v0.2.0"]), /package\.json first carried 0\.2\.0 at [0-9a-f]{10}/);

  const gate = tool(GATE, [], dir);
  assert.equal(gate.code, 0, `${gate.out}${gate.err}`);
  assert.match(gate.out, /PASS/, "the gate accepts the anchor the fixed tool chose");
});

// The gate's other half is the repository's claim, and a claim lives on the remote. These cases build a real
// origin (a bare repo pushed to) because `git ls-remote` is the source the gate now judges: a checkout whose tags
// were fetched before a landing re-created a bump commit keeps the old sha, and reading those refs reported six
// correct anchors on main as wrong-commit. The local ref is the checkout's business; the anchor is origin's.

// A repository with commits, a bare origin, and main pushed — the shape every real clone is in.
async function remoteFixture(t, versions) {
  const base = await mkdtemp(path.join(os.tmpdir(), "wtgui-version-tags-remote-"));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const bare = path.join(base, "origin.git");
  const dir = path.join(base, "clone");
  git(base, ["init", "--bare", "-b", "main", bare]);
  git(base, ["init", "-b", "main", dir]);
  const shas = [];
  for (const version of versions) {
    await writeFile(path.join(dir, "package.json"), pkg(version));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", `chore: ${version}`]);
    shas.push(git(dir, ["rev-parse", "HEAD"]));
  }
  git(dir, ["remote", "add", "origin", bare]);
  git(dir, ["push", "-u", "origin", "main"]);
  return { dir, bare, shas };
}

test("a stale local tag is a stale-local warning, never wrong-commit", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["tag", "-a", "v0.2.0", shas[1], "-m", "v0.2.0"]);
  git(dir, ["push", "origin", "--tags"]);

  // What a clone keeps after a landing re-created the bump commit: this ref never moved, origin's did.
  git(dir, ["tag", "-f", "v0.2.0", shas[0]]);

  const json = tool(GATE, ["--ref", "origin/main", "--json"], dir);
  assert.equal(json.code, 0, `${json.out}${json.err}`);
  const out = JSON.parse(json.out);
  assert.equal(out.tagSource, "origin", "the gate asked origin, not the checkout");
  assert.deepEqual(out.findings, [], "the anchor origin publishes is right, so nothing fails");
  assert.deepEqual(out.staleLocal.map((s) => s.name), ["v0.2.0"]);
  assert.equal(out.staleLocal[0].local, shas[0], "the stale commit is named");
  assert.equal(out.staleLocal[0].remote, shas[1], "and so is the published one");

  const human = tool(GATE, ["--ref", "origin/main"], dir);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /stale-local\s+v0\.2\.0: this checkout has [0-9a-f]{10}, origin has [0-9a-f]{10}/);
  assert.match(human.out, /PASS/);
  assert.doesNotMatch(human.out, /wrong-commit/, "the finding a stale checkout used to produce");
});

test("an anchor that is wrong on origin is still wrong-commit when this checkout's tag is right", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["tag", "-a", "v0.2.0", shas[1], "-m", "v0.2.0"]);
  git(dir, ["push", "origin", "--tags"]);

  // main's landing re-created the bump — same number, new sha. The tag is moved here and never pushed, so the
  // published anchor still names the old commit. Judging the checkout would call this clean; judging origin
  // catches it, which is the whole point.
  git(dir, ["commit", "--amend", "-m", "chore: 0.2.0 — the version this landing carries"]);
  const rebuilt = git(dir, ["rev-parse", "HEAD"]);
  git(dir, ["tag", "-f", "-a", "v0.2.0", rebuilt, "-m", "v0.2.0"]);
  git(dir, ["push", "--force", "origin", "main"]);
  git(dir, ["fetch", "origin"]);

  const r = tool(GATE, ["--ref", "origin/main"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(r.out, /wrong-commit v0\.2\.0 points at [0-9a-f]{10} on origin/);
  assert.match(r.out, /this checkout's tag already names that commit and was never pushed: git push --force origin v0\.2\.0/);
  assert.doesNotMatch(r.out, /stale-local/, "the checkout is not the side at fault here");
});

test("a tag only this checkout has is missing on origin, and the message says how to push it", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);

  const r = tool(GATE, ["--ref", "origin/main"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(r.out, /missing\s+v0\.1\.0 is not tagged/);
  assert.match(r.out, /is not on origin: git push origin v0\.1\.0/);
});

// The other half: a number the ref's tree carries but no reachable commit's patch writes. A merge resolution is
// the honest shape — `git log -p` prints no diff for a merge commit unless asked — and falling back to the tip
// there would invent an anchor the gate cannot accept. The run must refuse and name what it looked for.
test("tag refuses loudly when no reachable commit declares the ref's version", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  git(dir, ["checkout", "-b", "side"]);
  await writeFile(path.join(dir, "notes.txt"), "a side note\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "docs: a side note"]);
  git(dir, ["checkout", "main"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.2.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: 0.2.0"]);
  git(dir, ["merge", "--no-commit", "--no-ff", "side"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.9.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "merge side"]);

  const r = tool(VERSION, ["tag"], dir);
  assert.equal(r.code, 1, "0.9.0 has no declaring commit, so there is no honest anchor");
  assert.match(r.err, /refused — no commit reachable from HEAD \([0-9a-f]{8}\) first carries 0\.9\.0/);
  assert.match(r.err, /looked for: the commit whose package\.json patch first writes "version": "0\.9\.0"/);
  assert.match(r.err, /2 bumps seen there: v0\.1\.0 \.\. v0\.2\.0/, "it names the history it found instead");
  assert.deepEqual(tags(dir), [], "nothing was tagged");
});

// A tag is a claim about a commit, and the reader of a release only exists on main: a tag pushed from a side
// branch for a number main never carried says "this number was released from here" about a commit nobody on main
// can open. The gate names the tag, its commit and the branch holding it, because either one is what gets moved.
test("a tag on a side branch whose commit main never carried is refused by name", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  git(dir, ["tag", "-a", "v0.1.0", git(dir, ["rev-parse", "HEAD"]), "-m", "v0.1.0"]);
  git(dir, ["checkout", "-b", "wtgui/side"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.2.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: 0.2.0 - a landing that has not landed"]);
  git(dir, ["tag", "-a", "v0.2.0", "-m", "v0.2.0"]);
  git(dir, ["checkout", "main"]);

  const r = tool(GATE, ["--ref", "main"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(
    r.out,
    /off-main\s+v0\.2\.0 points at [0-9a-f]{10}, which is not an ancestor of main - the tag is held by wtgui\/side; re-point it/,
    "the finding is the tag, the commit and the branch, not a wrong-commit about a number main does not carry",
  );
  assert.match(r.out, /FAIL - 1 failure/);
});

// The other side of the same rule: a commit no branch holds cannot be landed, so a tag on it is a fossil of a
// rewritten history rather than a claim somebody can settle. Refusing it on every run would be noise no reader
// can act on, so it is reported as a note and the gate does not fail for it.
test("a tag no branch holds is a note, not a refusal", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  git(dir, ["tag", "-a", "v0.1.0", git(dir, ["rev-parse", "HEAD"]), "-m", "v0.1.0"]);
  git(dir, ["checkout", "-b", "gone"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.2.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: 0.2.0"]);
  git(dir, ["tag", "-a", "v0.2.0", "-m", "v0.2.0"]);
  git(dir, ["checkout", "main"]);
  git(dir, ["branch", "-D", "gone"]);

  const r = tool(GATE, ["--ref", "main"], dir);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  assert.match(r.out, /no branch still holds \(a fossil of a rewritten history, not a claim somebody can land\)/);
  assert.doesNotMatch(r.out, /off-main/);
  assert.match(r.out, /PASS/);
});

// And the shape the branch workflow depends on: the bump a branch is still carrying, tagged on the commit that
// declared it, is held rather than refused. The landing moves it onto the commit main carries.
test("the branch's own pre-landing anchor is held, not refused", async (t) => {
  const { dir } = await fixture(t, ["0.1.0"]);
  git(dir, ["tag", "-a", "v0.1.0", git(dir, ["rev-parse", "HEAD"]), "-m", "v0.1.0"]);
  git(dir, ["checkout", "-b", "work"]);
  await writeFile(path.join(dir, "package.json"), pkg("0.2.0"));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: 0.2.0 - the version this landing carries"]);
  git(dir, ["tag", "-a", "v0.2.0", "-m", "v0.2.0"]);

  const r = tool(GATE, ["--ref", "work"], dir);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  assert.match(r.out, /PASS/);
});

// ---------- the landing that re-created the bump commit ----------
//
// A rebase or squash landing replaces the branch's bump commit with a new one on main and puts the release tag on
// the commit main carries. A branch that has merged main back then holds BOTH commits, and package.json's history
// reports the branch's own copy first because it is the older declaration - so judging the anchor against the
// branch's own tip read wrong-commit on a correct landing, while the same tree read PASS at main. That red line is
// what these cases pin: judged against the commit that carries the number and against main, and still refused in
// every shape that is not the landing's.
//
// The dates are fixed rather than "now" because the walk is oldest first by commit date: two commits in the same
// second would leave the case depending on git's tie-break instead of on the rule.
async function commitVersion(dir, version, message, iso) {
  await writeFile(path.join(dir, "package.json"), pkg(version));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", message], { env: { GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso } });
  return git(dir, ["rev-parse", "HEAD"]);
}

// main carries 0.1.0; `work` commits its own 0.2.0 and tags it; the landing re-creates that commit on main and the
// tag follows it; then `work` merges main back in, which is the tree the next landing's gate runs on.
async function landingShape(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-version-tags-landing-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  const base = await commitVersion(dir, "0.1.0", "chore: 0.1.0", "2026-12-01T10:00:00Z");
  git(dir, ["tag", "-a", "v0.1.0", base, "-m", "v0.1.0"]);
  git(dir, ["checkout", "-b", "work"]);
  const preLanding = await commitVersion(dir, "0.2.0", "chore: 0.2.0 - the version this landing carries", "2026-12-01T10:05:00Z");
  git(dir, ["tag", "-a", "v0.2.0", "-m", "v0.2.0"]);
  git(dir, ["checkout", "main"]);
  const onMain = await commitVersion(dir, "0.2.0", "chore: 0.2.0 - the version this landing carries", "2026-12-01T10:10:00Z");
  git(dir, ["tag", "-f", "-a", "v0.2.0", onMain, "-m", "v0.2.0"]);
  git(dir, ["checkout", "work"]);
  git(dir, ["merge", "--no-ff", "main", "-m", "Merge main into the branch after the landing"]);
  return { dir, preLanding, onMain, merged: git(dir, ["rev-parse", "HEAD"]) };
}

test("a landing that re-created the bump commit is judged against the commit that carries it", async (t) => {
  const { dir, preLanding, onMain } = await landingShape(t);

  const json = tool(GATE, ["--ref", "work", "--main", "main", "--json"], dir);
  assert.equal(json.code, 0, `${json.out}${json.err}`);
  const out = JSON.parse(json.out);
  assert.deepEqual(out.findings, [], "the anchor main carries is not a wrong commit");
  assert.deepEqual(
    out.landed.map((l) => [l.version, l.sha, l.tagCommit]),
    [["0.2.0", preLanding, onMain]],
    "the anchor is named with the copy this ref still holds and the commit the tag carries",
  );
  assert.deepEqual(out.pinned.map((p) => p.kind), [], "and this shape needs no pin: there is no finding to allow");

  const human = tool(GATE, ["--ref", "work", "--main", "main"], dir);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /1 anchor names the commit main carries, not the copy work still holds: v0\.2\.0@[0-9a-f]{8}/);
  assert.match(human.out, /every bump carries an annotated tag at its own commit or at the commit main carries for it/);
  assert.match(human.out, /PASS/);
  assert.doesNotMatch(human.out, /wrong-commit/, "the finding a correct landing used to produce");
});

test("a tag moved onto a commit the landing did not carry is still refused", async (t) => {
  const { dir, preLanding, merged } = await landingShape(t);
  // The merge commit declares 0.2.0 and this branch holds it, but main never carried it: the exemption is about the
  // commit that CARRIES the release, not about any commit that happens to read the same number.
  git(dir, ["tag", "-f", "-a", "v0.2.0", merged, "-m", "v0.2.0"]);

  const r = tool(GATE, ["--ref", "work", "--main", "main"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(
    r.out,
    new RegExp(`wrong-commit\\s+v0\\.2\\.0 points at ${merged.slice(0, 10)} on this checkout, but 0\\.2\\.0 first appeared at ${preLanding.slice(0, 10)}`),
    "the finding names the tag, the commit it moved to and the commit that declared the number",
  );
  assert.match(r.out, /is not an ancestor of main \(held by work\)/, "and says no reader of main can follow it");
  assert.match(r.out, /FAIL - 1 failure/);
});

test("a message-less tag at the landed commit is still refused", async (t) => {
  const { dir, onMain } = await landingShape(t);
  git(dir, ["tag", "-f", "v0.2.0", onMain]);

  const r = tool(GATE, ["--ref", "work", "--main", "main"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(r.out, /lightweight\s+v0\.2\.0 is a lightweight tag on this checkout at [0-9a-f]{10}, the commit main carries/);
});

// The rule's own edges, driven without a repository: the exemption is the landing's shape and nothing wider. A tag
// whose commit main carries and whose tree declares the number is still a wrong commit when the commit the walk found
// first is ALSO on main - two real commits, one number, and the anchor belongs at the first - and nothing at all is
// exempt when the caller did not measure main.
test("the exemption reaches the landing's shape and no wider", () => {
  const declared = "a".repeat(40);
  const tagged = "b".repeat(40);
  const versions = [{ version: "1.0.0", sha: declared, tag: { name: "v1.0.0", commit: tagged, onMain: true, declares: true, annotated: true } }];
  assert.deepEqual(
    checkReleaseTags({ versions, main: { ref: "main", commits: new Set([declared, tagged]) } }).map((f) => f.kind),
    ["wrong-commit"],
    "both commits are on main, so the tag belongs at the first declaration",
  );
  assert.deepEqual(
    checkReleaseTags({ versions, main: { ref: "main", commits: new Set([tagged]) } }).map((f) => f.kind),
    [],
    "the landing's shape: the tag's commit is main's, the one the walk found is not",
  );
  assert.deepEqual(checkReleaseTags({ versions }).map((f) => f.kind), ["wrong-commit"], "no measured main, nothing exempt");
});

// ---------- the other half of the same window: the number this ref is landing ----------
//
// A landing writes the number BEFORE the merge - tools/land-pr.mjs:553 writes package.json, commits that one line as
// `chore: <number> - the version this landing carries` and pushes it to the PR head - and the release tag is written
// AFTER it, on the commit main carries (tools/release-tag.mjs). Between those two moments the branch's tip carries a
// number no tag anchors yet, and the strict rule - an untagged number is `missing` - refused the landing that was in
// flight. That is what bit PR #1606 twice, with "merge main back in" as the only way out. These cases pin the narrow
// reading: the one number the ref is landing is PENDING, the merge then writes the anchor the gate already reads, and
// a number that is not this ref's own top, or one main has already reached, is still refused as missing.

// main reads 0.1.0 and carries its tag; `work` writes 0.2.0 as its own commit and nothing tags it: the window,
// reproduced exactly as tools/land-pr.mjs leaves a branch mid-landing.
async function landingWindow(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-version-tags-window-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  const base = await commitVersion(dir, "0.1.0", "chore: 0.1.0", "2026-12-01T10:00:00Z");
  git(dir, ["tag", "-a", "v0.1.0", base, "-m", "v0.1.0"]);
  git(dir, ["checkout", "-b", "work"]);
  const bump = await commitVersion(dir, "0.2.0", "chore: 0.2.0 - the version this landing carries", "2026-12-01T10:05:00Z");
  return { dir, base, bump };
}

test("the number a branch is landing reads PENDING, not missing", async (t) => {
  const { dir, bump } = await landingWindow(t);

  const json = tool(GATE, ["--ref", "work", "--main", "main", "--json"], dir);
  assert.equal(json.code, 0, `${json.out}${json.err}`);
  const out = JSON.parse(json.out);
  assert.deepEqual(out.findings, [], "the bump this branch wrote before the merge is not a missing anchor");
  assert.deepEqual(out.pending.map((p) => [p.version, p.sha]), [["0.2.0", bump]], "and it is named, with its commit");
  assert.equal(out.main.version, "0.1.0", "the reading says which number main has reached");

  const human = tool(GATE, ["--ref", "work", "--main", "main"], dir);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /1 version bump names the number work is landing - main reads 0\.1\.0 and has not reached it, and no tag anchors it yet/);
  assert.ok(human.out.includes(`v0.2.0@${bump.slice(0, 8)}`), "the pending bump is named with its own commit");
  assert.match(human.out, /PENDING, not missing/);
  assert.doesNotMatch(human.out, /missing\s+v0\.2\.0/, "the finding the landing in flight used to produce");
  assert.match(human.out, /PASS/);
});

test("the merge writes the anchor: tagged at main, and the branch's own copy is landed rather than pending", async (t) => {
  const { dir, bump } = await landingWindow(t);
  // The landing: main gets the commit that declares 0.2.0, and the tag is put on the commit main carries.
  git(dir, ["checkout", "main"]);
  const onMain = await commitVersion(dir, "0.2.0", "chore: 0.2.0 - the version this landing carries", "2026-12-01T10:10:00Z");
  git(dir, ["tag", "-a", "v0.2.0", onMain, "-m", "v0.2.0"]);

  const atMain = tool(GATE, ["--ref", "main", "--main", "main", "--json"], dir);
  assert.equal(atMain.code, 0, `${atMain.out}${atMain.err}`);
  const merged = JSON.parse(atMain.out);
  assert.deepEqual(merged.findings, [], "the landed number carries its tag at its own commit");
  assert.deepEqual(merged.pending, [], "and nothing is pending once the tag exists");
  assert.deepEqual(merged.landed, [], "the exemption is not needed at main: the tag names the declaration itself");

  // The branch still holds its own pre-landing copy. That is the anchor rule's exemption, not this one - the two
  // never both fire, so nothing here reads twice or falls between them.
  const atBranch = tool(GATE, ["--ref", "work", "--main", "main", "--json"], dir);
  assert.equal(atBranch.code, 0, `${atBranch.out}${atBranch.err}`);
  const branch = JSON.parse(atBranch.out);
  assert.deepEqual(branch.findings, []);
  assert.deepEqual(branch.landed.map((l) => [l.version, l.sha, l.tagCommit]), [["0.2.0", bump, onMain]]);
  assert.deepEqual(branch.pending, [], "the number is anchored now, so it is not pending any more");
});

test("a number main has already reached is still missing, not pending", async (t) => {
  const { dir } = await landingWindow(t);
  // main moves past the branch's number: 0.3.0 lands and is tagged while `work` still holds its own untagged 0.2.0.
  // An unpushed commit alone is not a landing in flight, and this is the shape that says so.
  git(dir, ["checkout", "main"]);
  const ahead = await commitVersion(dir, "0.3.0", "feat: another lane landed 0.3.0", "2026-12-01T10:20:00Z");
  git(dir, ["tag", "-a", "v0.3.0", ahead, "-m", "v0.3.0"]);
  git(dir, ["checkout", "work"]);

  const r = tool(GATE, ["--ref", "work", "--main", "main", "--json"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  const out = JSON.parse(r.out);
  assert.deepEqual(out.pending, [], "the number main has passed is a spent number, not a release in flight");
  assert.deepEqual(out.findings.map((f) => [f.kind, f.version]), [["missing", "0.2.0"]], "still refused by name");
});

test("a branch that never bumps is not pending, and its missing anchor still fails", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-version-tags-nobump-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  git(dir, ["init", "-b", "main"]);
  const base = await commitVersion(dir, "0.1.0", "chore: 0.1.0", "2026-12-01T10:00:00Z");
  git(dir, ["tag", "-a", "v0.1.0", base, "-m", "v0.1.0"]);
  // main's own 0.2.0 was landed with no tag: the defect this gate was built for. A branch is cut from it and adds
  // work without a number, which must read as failing rather than as a landing in flight that never settles.
  await commitVersion(dir, "0.2.0", "feat: landed with no tag", "2026-12-01T10:05:00Z");
  git(dir, ["checkout", "-b", "work"]);
  await writeFile(path.join(dir, "NOTES.md"), "work with no bump\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "docs: work that carries no number"]);

  const r = tool(GATE, ["--ref", "work", "--main", "main", "--json"], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  const out = JSON.parse(r.out);
  assert.deepEqual(out.pending, [], "a branch that adds no number has no release in flight");
  assert.deepEqual(out.findings.map((f) => [f.kind, f.version]), [["missing", "0.2.0"]], "the untagged number still fails");
});

// The rule's own edges, driven without a repository: pending is the ref's OWN top number, above main's, with no tag
// anywhere - and every one of those four conditions is load-bearing.
test("the pending rule is the ref's own top number, above main, with no tag", () => {
  const bump = "a".repeat(40);
  const other = "b".repeat(40);
  const at = (v, mainFacts = { ref: "main", commits: new Set([other]), version: "1.0.0" }, tip = "2.0.0") =>
    checkReleaseTags({ versions: [v], main: mainFacts, tip }).map((f) => f.kind);
  const version = (tag = null, sha = bump) => ({ version: "2.0.0", sha, tag });

  assert.deepEqual(at(version()), [], "this ref's top number, above main, untagged: pending, so no finding");
  assert.deepEqual(at(version(), undefined, "3.0.0"), ["missing"], "a number the branch bumped past is not the release");
  assert.deepEqual(
    at(version(), { ref: "main", commits: new Set([other]), version: "2.0.0" }),
    ["missing"],
    "main has reached this number: a spent number, not a landing in flight",
  );
  assert.deepEqual(
    at(version(), { ref: "main", commits: new Set([other]) }),
    ["missing"],
    "a caller that did not read main's number exempts nothing",
  );
  assert.deepEqual(at(version(), undefined, null), ["missing"], "and neither does a ref whose tree cannot be read");
  assert.deepEqual(at(version({ name: "v2.0.0", commit: other, onMain: false })), ["wrong-commit"], "a tag anywhere is judged by the anchor rule");
  assert.deepEqual(
    at(version(null, other)),
    ["missing"],
    "a commit main carries is judged by the anchor rule too: landing it without a tag is the defect this gate exists for",
  );
  assert.equal(bumpPendingLanding(version(), { commits: new Set([other]), version: "1.0.0" }, "2.0.0"), true, "and the predicate is the one the printout calls");
});


// A gate that fails every landing with the same historical findings is not a signal. A pin names ONE finding by
// kind, number and commit, prints it with its reason, and - when its class is allowed - stops only that finding
// failing. A pin whose finding is gone fails the gate itself, so the file can never hide the next defect of the
// same shape. These cases drive the real tool against a bare origin, because the pin file's default path, the exit
// codes and the JSON are the contract a landing reads.
test("an allowed pin stops its own finding failing and is printed with its reason", async (t) => {
  // 0.1.9 lands after main read 0.2.0: a real decrease, and an allowed entry is what says so.
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0", "0.1.9"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["tag", "-a", "v0.2.0", shas[1], "-m", "v0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.9", shas[2], "-m", "v0.1.9"]);
  git(dir, ["push", "origin", "--tags"]);
  const pins = path.join(dir, "pins.json");

  // A pin file named on the command line is a claim that it exists; a gate that shrugged would judge fewer
  // findings than it printed.
  const absent = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(absent.code, 2, `${absent.out}${absent.err}`);
  assert.match(absent.err, /pins\.json: cannot be read/);

  const bare = tool(GATE, ["--ref", "main", "--pins", pins, "--json"], dir);
  assert.equal(bare.code, 2, "the same, through the JSON route");

  await writeFile(pins, JSON.stringify({ version: 2, pins: [] }), "utf8");
  const red = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(red.code, 1, `${red.out}${red.err}`);
  assert.match(red.out, /backwards\s+package\.json goes backwards: 0\.2\.0 -> 0\.1\.9 at [0-9a-f]{10}/);
  assert.match(red.out, /FAIL - 1 failure .*\(1 unfixed, 0 repair instructions, 0 stale pins\)/);

  const pin = {
    kind: "backwards",
    version: "0.1.9",
    sha: shas[2],
    class: "allowed",
    reason: "a patch on the 0.1 line landed after main read 0.2.0, and the number, its tag and its section all agree",
  };
  await writeFile(pins, JSON.stringify({ version: 2, pins: [pin] }), "utf8");
  const green = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(green.code, 0, `${green.out}${green.err}`);
  assert.match(green.out, /allowed\s+package\.json goes backwards: 0\.2\.0 -> 0\.1\.9/, "the pinned finding is still computed and still printed");
  assert.match(green.out, /why: a patch on the 0\.1 line landed after main read 0\.2\.0/, "with the reason a person wrote");
  assert.match(green.out, /1 historical finding is allowed by name .* and printed above/);
  assert.match(green.out, /PASS/);

  const json = JSON.parse(tool(GATE, ["--ref", "main", "--pins", pins, "--json"], dir).out);
  assert.deepEqual(json.findings, [], "findings is what fails, and an allowed pin keeps its own finding out of it");
  assert.deepEqual(json.pinned.map((f) => f.version), ["0.1.9"]);
  assert.deepEqual(json.refused, []);
  assert.deepEqual(json.stalePins, []);
  assert.equal(json.ok, true);
  assert.equal(json.pins.count, 1);
  assert.deepEqual(json.pins.entries.map((e) => e.class), ["allowed"], "the JSON says which class each entry is");
});

test("a pin that names no finding fails as a stale pin", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0", "0.1.9"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["tag", "-a", "v0.2.0", shas[1], "-m", "v0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.9", shas[2], "-m", "v0.1.9"]);
  git(dir, ["push", "origin", "--tags"]);
  const pins = path.join(dir, "pins.json");
  await writeFile(
    pins,
    JSON.stringify({
      version: 2,
      pins: [
        {
          kind: "backwards",
          version: "0.1.9",
          sha: shas[2],
          class: "allowed",
          reason: "a patch on the 0.1 line landed after main read 0.2.0, and the number, its tag and its section all agree",
        },
        {
          kind: "backwards",
          version: "0.0.9",
          sha: shas[0],
          class: "allowed",
          reason: "a pin for a finding this fixture's history does not have, so the gate must refuse it",
        },
      ],
    }),
    "utf8",
  );
  const r = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(r.out, /stale-pin\s+backwards v0\.0\.9 at [0-9a-f]{10} is pinned in .*pins\.json and no finding matches it any more/);
  assert.match(r.out, /FAIL - 1 failure .*\(0 unfixed, 0 repair instructions, 1 stale pin\)/);
});

// THE CASE THAT WOULD HAVE CAUGHT THE 834-LINE CHANGELOG. A pin that says a tag write is needed is a refusal, not a
// pass: it fails the gate, it names the tag, the commit and the command, and when that command is run the pin is
// stale until it is deleted. None of those three states is green.
test("a repair instruction fails the gate with its tag, its commit and its command, then goes stale when the tag lands", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["push", "origin", "--tags"]);
  const pins = path.join(dir, "pins.json");
  await writeFile(
    pins,
    JSON.stringify({
      version: 2,
      pins: [
        {
          kind: "missing",
          version: "0.2.0",
          sha: shas[1],
          class: "repair",
          reason: "the fixture's 0.2.0 shipped on main with no tag at all, so the build is red until the command runs",
          repair: `git tag -a v0.2.0 ${shas[1]} -m "v0.2.0" && git push origin v0.2.0`,
        },
      ],
    }),
    "utf8",
  );

  const refused = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(refused.code, 1, `${refused.out}${refused.err}`);
  assert.match(refused.out, /1 repair instruction in .*pins\.json: each names a tag write that is owed/, "a repair instruction is printed as a refusal, not a decision");
  assert.match(refused.out, new RegExp(`repair-pin\\s+v0\\.2\\.0 is not tagged - first declared at ${shas[1].slice(0, 10)}`), "the failure names the tag and the commit");
  assert.match(refused.out, new RegExp(`fix: git tag -a v0\\.2\\.0 ${shas[1]} -m "v0\\.2\\.0" && git push origin v0\\.2\\.0`), "and the command that ends it");
  assert.match(refused.out, /FAIL - 1 failure .*\(0 unfixed, 1 repair instruction, 0 stale pins\)/);

  const json = JSON.parse(tool(GATE, ["--ref", "main", "--pins", pins, "--json"], dir).out);
  assert.deepEqual(json.findings, [], "nothing is unpinned");
  assert.deepEqual(json.refused.map((f) => f.version), ["0.2.0"], "the repair instruction is a failure of its own kind");
  assert.equal(json.ok, false, "a file holding one is not ok, whatever else it says");

  // Run the command the failure named: the anchor is repaired, so the pin now describes nothing.
  git(dir, ["tag", "-a", "v0.2.0", shas[1], "-m", "v0.2.0"]);
  git(dir, ["push", "origin", "--tags"]);
  const stale = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(stale.code, 1, `${stale.out}${stale.err}`);
  assert.match(stale.out, /stale-pin\s+missing v0\.2\.0 at [0-9a-f]{10} is pinned in .*pins\.json and no finding matches it any more/);
  assert.match(stale.out, new RegExp(`its tag v0\\.2\\.0 now resolves on main at ${shas[1].slice(0, 10)}`), "the stale line says the anchor is on main now");

  // Delete the pin in the commit that repaired the anchor - the only way this file gets to be green.
  await writeFile(pins, JSON.stringify({ version: 2, pins: [] }), "utf8");
  const green = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(green.code, 0, `${green.out}${green.err}`);
  assert.match(green.out, /PASS/);
});

test("an allowed entry whose reason is a repair instruction is refused, not passed", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["push", "origin", "--tags"]);
  const pins = path.join(dir, "pins.json");
  await writeFile(
    pins,
    JSON.stringify({
      version: 2,
      pins: [
        {
          kind: "missing",
          version: "0.2.0",
          sha: shas[1],
          class: "allowed",
          reason: "the fixture's 0.2.0 shipped on main with no tag and is waiting on a tag write",
        },
      ],
    }),
    "utf8",
  );
  const r = tool(GATE, ["--ref", "main", "--pins", pins], dir);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  assert.match(r.out, /refused: the entry says class: allowed but its reason is a repair instruction/);
  assert.match(r.out, /FAIL - 1 failure .*1 repair instruction/);
});

test("the pin file must classify every entry and give a repair its own command", async (t) => {
  const { dir, shas } = await remoteFixture(t, ["0.1.0", "0.2.0"]);
  git(dir, ["tag", "-a", "v0.1.0", shas[0], "-m", "v0.1.0"]);
  git(dir, ["push", "origin", "--tags"]);
  const pins = path.join(dir, "pins.json");
  const entry = { kind: "missing", version: "0.2.0", sha: shas[1], reason: "the fixture's 0.2.0 shipped on main with no tag at all" };
  const cases = [
    [{ version: 2, pins: [entry] }, /every entry says class: allowed or repair/, "an entry with no class"],
    [{ version: 1, pins: [{ ...entry, class: "repair", repair: `git tag -a v0.2.0 ${shas[1]} -m "v0.2.0"` }] }, /must declare "version": 2/, "a v1 file"],
    [{ version: 2, pins: [{ ...entry, class: "repair" }] }, /a repair entry must carry the command that fixes it/, "a repair with no command"],
    [{ version: 2, pins: [{ ...entry, class: "repair", repair: `git tag -a v9.9.9 ${shas[1]} -m "v9.9.9"` }] }, /the repair command must name v0\.2\.0/, "a command for another tag"],
    [{ version: 2, pins: [{ ...entry, class: "allowed", repair: `git tag -a v0.2.0 ${shas[1]} -m "v0.2.0"` }] }, /an allowed entry cannot carry a repair command/, "an allowed entry carrying a command"],
    [{ version: 2, pins: [{ ...entry, class: "deferred" }] }, /class "deferred" is not one of allowed, repair/, "a class that is neither"],
  ];
  for (const [body, want, what] of cases) {
    await writeFile(pins, JSON.stringify(body), "utf8");
    const r = tool(GATE, ["--ref", "main", "--pins", pins], dir);
    assert.equal(r.code, 2, `${what}: ${r.out}${r.err}`);
    assert.match(r.err, want, what);
    assert.match(r.err, /the pin file could not be read, so nothing was judged/, "exit 2 says nothing was judged");
  }
});
