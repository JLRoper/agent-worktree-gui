// The decisions of the version/entry takeover, pinned where they are made (queue row 1577): the level the branch
// judged, the entry lifted out of the branch's copy of the file, the heading the lander writes, the placement at the
// top of the target's history, and the three states a re-run must be able to tell apart - write, nothing owed, and
// refuse rather than guess. The repository half (the rewrite, the landing, the collision) is
// test/land-version-collision.test.js; this file needs no repository and finishes in a second.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isLandingBumpSubject } from "../tools/changelog-scope.mjs";
import { SECTION_HEADING } from "../tools/changelog.mjs";
import {
  bumpSubject,
  composePlaced,
  entriesOf,
  entryCount,
  levelChoice,
  placedSection,
  readRecord,
  recordFile,
  splitDoc,
  takeoverPlan,
  versionField,
  versionFor,
  writeRecord,
  writeVersionField,
} from "../tools/land-version.mjs";

const EM = String.fromCharCode(8212);
const DOT = String.fromCharCode(183);
const TARGET = [
  "# Changelog",
  "",
  "Every released version of the panel, newest first.",
  "",
  `## v1.1.0 ${EM} 2026-12-01 ${DOT} 2 commits`,
  "",
  "`d411561` · [compare v1.0.0...v1.1.0](https://example.test/compare)",
  "",
  "### Added",
  "",
  "- the release before this landing",
  "",
].join("\n");

const branchWith = (heading, body) =>
  [
    "# Changelog",
    "",
    "Every released version of the panel, newest first.",
    "",
    heading,
    "",
    body,
    "",
    `## v1.1.0 ${EM} 2026-12-01 ${DOT} 2 commits`,
    "",
    "`d411561` · [compare v1.0.0...v1.1.0](https://example.test/compare)",
    "",
    "### Added",
    "",
    "- the release before this landing",
    "",
  ].join("\n");

test("the version line is read and written without touching any other byte of package.json", () => {
  const text = '{\n  "name": "panel",\n  "version": "1.4.2",\n  "private": true\n}\n';
  assert.equal(versionField(text), "1.4.2");
  const out = writeVersionField(text, "1.5.0");
  assert.equal(out.ok, true);
  assert.equal(out.text, '{\n  "name": "panel",\n  "version": "1.5.0",\n  "private": true\n}\n');
  assert.equal(writeVersionField('{\n  "name": "no version here"\n}', "1.0.0").ok, false);
});

test("the file is read tolerantly, because a branch writes its entry by hand and a strict parser would drop it", () => {
  const doc = splitDoc(branchWith("## v2.0.0 - 2026-12-20", "### Added\n\n- a plain hyphen, the brief's own rule"));
  assert.equal(doc.sections.length, 2, "a plain-hyphen heading is a section");
  assert.equal(doc.sections[0].version, "2.0.0");
  const draft = splitDoc(branchWith("## Unreleased", "### Added\n\n- a draft with no number yet"));
  assert.equal(draft.sections[0].version, null, "a draft heading is a section with its number still to come");
});

test("the entry is the branch's own section, verbatim, and a section the target already carries is not it", () => {
  const branchText = branchWith("## v2.0.0 - 2026-12-20", "### Added\n\n- the capability this landing carries, in its own words");
  const read = entriesOf({ branchText, targetText: TARGET });
  assert.equal(read.ok, true);
  assert.equal(read.entries.length, 1, "only the section the target does not carry is an entry");
  assert.equal(read.entries[0].body, "### Added\n\n- the capability this landing carries, in its own words", "the text is byte for byte");
  assert.equal(entriesOf({ branchText: TARGET, targetText: TARGET }).entries.length, 0, "a branch that wrote nothing contributes nothing");
});

test("two entries on one branch are refused rather than renumbered by guess, naming the file and both headings", () => {
  const branchText = branchWith("## v2.0.0 - 2026-12-20", "### Added\n\n- one").replace(
    "## v2.0.0 - 2026-12-20",
    "## v2.1.0 - 2026-12-20\n\n### Added\n\n- zero\n\n## v2.0.0 - 2026-12-20",
  );
  const read = entriesOf({ branchText, targetText: TARGET });
  assert.equal(read.ok, false);
  assert.match(read.why, /carries 2 entries the target does not/);
  assert.match(read.why, /CHANGELOG\.md/);
});

test("the placed heading is the renderer's own shape, the number is the target's, and the body is untouched", () => {
  const entry = { version: "2.0.0", date: "2026-12-20", body: "### Added\n\n- the capability this landing carries" };
  const placed = placedSection({ entry, version: "1.2.0", date: "2026-12-28" });
  assert.match(placed.text.split("\n")[0], SECTION_HEADING, "the renderer parses the heading or the section is lost");
  assert.equal(placed.text.split("\n")[0], `## v1.2.0 ${EM} 2026-12-28 ${DOT} 1 commit`);
  assert.match(placed.text, /- the capability this landing carries$/);

  // A branch render's own anchor line names the branch's pre-merge commit and its own version pair; the lander's
  // anchor replaces it (the renderer keeps a section only when it names a commit the base carries).
  const rendered = { version: "2.0.0", date: "2026-12-20", body: "`abc1234` · [compare v1.1.0...v2.0.0](https://example.test/c)\n\n### Added\n\n- x" };
  const anchored = placedSection({ entry: rendered, version: "1.2.0", sha: "f".repeat(40), repoUrl: "https://github.com/J/S", previous: "1.1.0" });
  assert.match(anchored.text, new RegExp(`\\[\`fffffff\`\\]\\(https://github\\.com/J/S/commit/${"f".repeat(40)}\\)`));
  assert.match(anchored.text, /\[compare v1\.1\.0\.\.\.v1\.2\.0\]/);
  assert.doesNotMatch(anchored.text, /abc1234|v2\.0\.0/, "the branch's own anchor and version pair do not survive the lander's");
  assert.equal(anchored.body, "### Added\n\n- x", "the entry's own text does survive");
});

test("the target's history is kept whole and the landing's entry goes above it", () => {
  const placed = placedSection({ entry: { body: "### Added\n\n- the new thing" }, version: "1.2.0", date: "2026-12-28" });
  const file = composePlaced({ targetText: TARGET, placed: [placed] });
  assert.equal(file.indexOf("## v1.2.0") < file.indexOf("## v1.1.0"), true, "the new entry is at the top");
  assert.equal(file.includes(TARGET.split("\n").slice(0, 3).join("\n")), true, "the target's prose is untouched");
  assert.equal(file.includes(`## v1.1.0 ${EM} 2026-12-01 ${DOT} 2 commits\n\n\`d411561\` · [compare v1.0.0...v1.1.0](https://example.test/compare)\n\n### Added\n\n- the release before this landing`), true, "and so is its release section, byte for byte");
});

test("the level is the branch's judgement read, never invented", () => {
  assert.deepEqual(levelChoice({ branchVersion: "1.3.0", cutVersion: "1.2.0" }), {
    level: "minor",
    source: "the branch's own bump",
    why: "the branch bumped 1.2.0 to 1.3.0, which reads as a minor",
  });
  assert.equal(levelChoice({ branchVersion: "2.0.0", cutVersion: "1.9.4" }).level, "major");
  assert.equal(levelChoice({ branchVersion: "1.2.1", cutVersion: "1.2.0" }).level, "patch");
  const noBump = levelChoice({ branchVersion: "1.2.0", cutVersion: "1.2.0", suggested: "minor" });
  assert.equal(noBump.level, "minor");
  assert.match(noBump.why, /did not bump/);
  const unknown = levelChoice({ branchVersion: "1.2.0", cutVersion: "1.2.0", suggested: null });
  assert.equal(unknown.level, null);
  assert.match(unknown.why, /cannot be read/);
  assert.match(unknown.why, /package\.json/);
  assert.match(unknown.why, /node tools\/version\.mjs apply patch\|minor\|major/);
});

test("a number another lane already holds is skipped, not taken twice", () => {
  assert.equal(versionFor({ targetVersion: "1.2.0", level: "patch" }).version, "1.2.1");
  assert.equal(versionFor({ targetVersion: "1.2.0", level: "patch", tags: ["1.2.1"] }).version, "1.2.2");
  assert.equal(versionFor({ targetVersion: "1.2.0", level: "minor" }).version, "1.3.0");
  assert.equal(versionFor({ targetVersion: "1.2.0", level: "major" }).version, "2.0.0");
});

test("the bump subject is the one shape the changelog drops from a release", () => {
  assert.equal(bumpSubject("1.2.3"), "chore: 1.2.3 - the version this landing carries");
  assert.equal(isLandingBumpSubject(bumpSubject("1.2.3"), "1.2.3"), true);
  assert.equal(isLandingBumpSubject(bumpSubject("1.2.3"), "1.2.4"), false, "a bump naming another release stays listed");
});

test("the plan writes the record's number and entries, and reads a finished landing as nothing to do", () => {
  const entry = { version: "1.3.0", body: "### Added\n\n- the entry" };
  const write = takeoverPlan({ tipVersion: "1.2.0", tipText: TARGET.replace("v1.1.0", "v1.2.0"), record: { version: "1.3.0", entries: [entry] } });
  assert.equal(write.action, "write");
  assert.equal(write.version, "1.3.0");
  assert.equal(write.entries.length, 1);

  const file = composePlaced({ targetText: TARGET, placed: [placedSection({ entry, version: "1.3.0", date: "2026-12-28" })] });
  const again = takeoverPlan({ tipVersion: "1.3.0", tipText: file, record: { version: "1.3.0", status: "written", entries: [entry] } });
  assert.equal(again.action, "noop", "re-running a landing is a no-op");
  assert.match(again.why, /already carries its section/);
});

test("the plan refuses rather than guess when no record and no level survive", () => {
  const refused = takeoverPlan({ tipVersion: "1.2.0", tipText: TARGET, record: null, level: null, mergedVersion: "1.2.0", targetAtMergeVersion: "1.2.0" });
  assert.equal(refused.action, "refuse");
  assert.match(refused.why, /level cannot be read/);
  assert.match(refused.why, /package\.json/);

  // A merge that itself declared a number above the target's already spent it: no second one is written.
  const carried = takeoverPlan({ tipVersion: "1.3.0", tipText: TARGET.replace("v1.1.0", "v1.3.0"), record: null, level: null, mergedVersion: "1.3.0", targetAtMergeVersion: "1.2.0" });
  assert.equal(carried.action, "noop");
  assert.equal(carried.version, "1.3.0");
});

test("two landings whose entries are the same words are two entries, because the record is the source", () => {
  const same = { version: "1.9.9", body: "### Added\n\n- the same words, written twice" };
  const first = placedSection({ entry: same, version: "1.3.0", date: "2026-12-28" });
  const afterFirst = composePlaced({ targetText: TARGET, placed: [first] });
  const second = takeoverPlan({ tipVersion: "1.3.0", tipText: afterFirst, record: { version: "1.4.0", entries: [{ ...same }] } });
  assert.equal(second.action, "write", "a sibling's identical entry is not this landing's");
  assert.equal(second.version, "1.4.0");
  assert.equal(second.entries.length, 1);
  const both = composePlaced({ targetText: afterFirst, placed: [placedSection({ entry: same, version: "1.4.0", date: "2026-12-28" })] });
  assert.equal(both.split("- the same words, written twice").length - 1, 2, "both entries are present, each once");
});

test("the landing's record is one file per pull request, and a record that cannot be read is no record", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-land-version-test-"));
  try {
    assert.equal(recordFile(dir, 12), path.join(dir, "landing-versions", "pr-12-shared.json"), "a record with no repository is keyed shared, never bare");
    assert.equal(recordFile(dir, 12, "C:/repo/.git").startsWith(path.join(dir, "landing-versions", "pr-12-")), true, "and a repository's own key is in its name");
    assert.notEqual(recordFile(dir, 12, "C:/repo/.git"), recordFile(dir, 12, "C:/other/.git"), "two repositories' PR #12 are two records");
    assert.equal(recordFile(dir, null), null);
    assert.equal(readRecord(dir, 12), null, "a missing record is null, not a throw");
    const wrote = writeRecord(dir, { schema: "landing-version/1", pr: 12, level: "minor", version: "1.2.0", entries: [{ body: "x" }] });
    assert.equal(wrote.ok, true);
    assert.equal(readRecord(dir, 12).version, "1.2.0");
    writeRecord(dir, { schema: "landing-version/1", pr: 12, version: "1.3.0", status: "written", entries: [] });
    assert.equal(readRecord(dir, 12).status, "written", "the record is rewritten, not appended");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the heading's count is the entries the body lists, which is what a placed section can honestly claim", () => {
  assert.equal(entryCount("### Added\n\n- one\n- two\n\n### Fixed\n\n- three"), 3);
  assert.equal(entryCount(""), 0);
});
