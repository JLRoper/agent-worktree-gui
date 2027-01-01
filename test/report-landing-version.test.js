// The gate that makes a report's landing version match the release that carries it (row 1573).
//
// WHY THIS FILE EXISTS. Three pages landed in one night naming a release they did not ship in: one said in prose
// that its landing carries 3.46.0 and landed as 3.47.0 (another lane claimed 3.46.0 mid-run), and two carried the
// number in their file names from the same cause. Each was honest when it was written. Nothing compared the number a
// page CLAIMS with the number that LANDED, so nothing could refuse them.
//
// WHAT IT PINS, in the order the rule is stated in tools/report-landing-version.mjs:
//   - a landing-time report is a page carrying <meta name="landing-version" content="X">, and the field is the whole
//     test: a page with no field is never judged, whatever versions its prose mentions (the false red that would
//     teach everyone to ignore the gate);
//   - a page whose claim DOES match the release that carries it passes - on a fixture with a real annotated tag, so
//     the "landed" half of the rule is judged by git and not by the fixture's opinion;
//   - a page whose claim does not match fails, and the finding names the file, the claimed number and the real one;
//   - the same is true before the merge, when no release carries the page yet: the real number is package.json's in
//     the tree being judged, which is the number the landing will carry;
//   - a page added by a change that spends a number must declare one, and the refusal names the field line to add;
//     a docs-only change is exempt, because a page landed without a number of its own cannot know its release;
//   - the landing's own write moves the field to the number it lands (the cause of all three defects) and inserts it
//     into a page that did not declare one;
//   - THE SWEEP'S CANDIDATE SET IS THE PAGES THE LANDING ADDS (row 1579): a landing that adds one report writes one
//     page and leaves every other page in the folder byte-identical, a landing that touches no page writes none, and
//     an older page the change EDITS keeps the release that first carried it;
//   - THE REPAIR RESTORES THE TRUTH FROM GIT: a page whose claim is wrong is given the release whose commit first
//     carried it (the tag query and its answer are in the returned line), a page git does not carry has the field
//     REMOVED rather than given a number, and a page that already agrees is answered, not rewritten;
//   - the CLI exits 1 on a disagreement, because a landing reads an exit code and not a sentence;
//   - this repository's own tree passes, and its folder of pages is really read (a listing that found nothing would
//     pass the last assertion for the wrong reason).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import {
  DECLARATION_FILE,
  FIELD,
  addOf,
  checkReportVersions,
  confirmLandingVersions,
  landingField,
  landingPages,
  parseClaims,
  readReleaseLine,
  removeClaim,
  repairLandingVersions,
  stampablePage,
  writeClaim,
  writeLandingVersions,
} from "../tools/report-landing-version.mjs";
import { readTakeover } from "../tools/land-version.mjs";
import { ROOT, configureRepo, fixtureExcludes, git } from "../tools/panel-testkit.mjs";

const TOOL = path.join(ROOT, "tools", "report-landing-version.mjs");

const page = (version, extra = "") =>
  `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n${landingField(version)}\n<title>t</title>\n</head><body>\n${extra}\n</body></html>\n`;

const prosePage = (extra) => `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n<title>t</title>\n</head><body>\n${extra}\n</body></html>\n`;

// A REAL PNG, AND A SMALL ONE (row 1770): signature, IHDR, IDAT, IEND, built here so the fixture's bytes are this
// test's own statement rather than a blob nobody can read. Its signature carries 0x89, and its compressed stream
// carries bytes above 0x7f - which is exactly what a UTF-8 round trip destroys: each one becomes U+FFFD, three bytes
// where there was one, which is the 78 percent growth the three landed captures were found with.
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

function png(width = 3, height = 2, rgb = [0x89, 0x40, 0xff]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const idat = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// A repository shaped like a landing: a base, a page written against the number the branch carries, the bump commit
// that declares that number, and the annotated release tag on it. The page and the bump are separate commits because
// that is the shape tools/land-pr.mjs writes: the report first, the number it ships as on top of it.
async function landedFixture(t, { claim, prose = "" } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-version-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.47.0" }, null, 2));
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.47.0 - the version this landing carries");
  git(root, "tag", "-a", "v3.47.0", "-m", "v3.47.0");
  await writeFile(path.join(root, "docs", "reports", "the-report.html"), page(claim, prose));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): the report");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.48.0" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.48.0 - the version this landing carries");
  git(root, "tag", "-a", "v3.48.0", "-m", "v3.48.0");
  return root;
}

test("the claim is one field, and only that field is read", () => {
  assert.deepEqual(parseClaims(page("3.48.0")).map((c) => c.version), ["3.48.0"]);
  assert.deepEqual(parseClaims(`<meta content='3.48.0' name='landing-version'>`).map((c) => c.version), ["3.48.0"]);
  assert.deepEqual(parseClaims(`<meta name="viewport" content="width=device-width">`), [], "another meta is not a claim");
  assert.deepEqual(parseClaims(prosePage("this landed as 3.44.4 and discusses 3.46.0")), [], "prose is never a claim");
  assert.equal(parseClaims(`<meta name="${FIELD}" content="3.48.0"><meta name="${FIELD}" content="3.49.0">`).length, 2);
});

test("the write replaces the field, or inserts it into the head, and never drops a second claim", () => {
  const moved = writeClaim(page("3.46.0"), "3.48.0");
  assert.equal(moved.existed, true);
  assert.match(moved.html, /content="3\.48\.0"/);
  assert.doesNotMatch(moved.html, /3\.46\.0/);
  const added = writeClaim(prosePage("no field here"), "3.48.0");
  assert.equal(added.existed, false);
  assert.match(added.html, /<meta name="landing-version" content="3\.48\.0">\n<\/head>/);
  const two = writeClaim(`<meta name="landing-version" content="3.46.0"><meta name="landing-version" content="3.40.0">`, "3.48.0");
  assert.match(two.html, /3\.40\.0/, "a second claim is left for the check to refuse, never silently dropped");
});

test("a page that claims the release the tag carries passes", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0", prose: "Measured on 3.47.0, and 3.44.4 is discussed here too." });
  const read = checkReportVersions({ root, base: "HEAD" });
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  assert.equal(read.claimed, 1);
  assert.equal(read.claims[0].tag, "v3.48.0");
  assert.equal(read.claims[0].real, "3.48.0");
});

test("a page whose claim is the number another lane took fails, naming the file, the claim and the release", async (t) => {
  const root = await landedFixture(t, { claim: "3.47.0" });
  // THE PAGE THIS CHANGE TOUCHES IS THE CASE (row 1694): the branch edits the page, and the claim it leaves there is
  // wrong - so the finding is the branch's and refuses it. A page this change does not touch is the inherited case.
  const pageAt = path.join(root, "docs", "reports", "the-report.html");
  await writeFile(pageAt, page("3.47.0", "<p>a note this change adds to the page</p>"));
  git(root, "add", "-f", "--", "docs/reports/the-report.html");
  git(root, "commit", "-q", "-m", "docs(reports): a note on the page this change carries");
  const read = checkReportVersions({ root, base: "HEAD~1" });
  assert.equal(read.code, 1);
  assert.equal(read.owned.length, 1, "the page this change touches is this branch's finding");
  assert.equal(read.inherited.length, 0);
  const finding = read.findings.find((f) => f.kind === "mismatch");
  assert.ok(finding, "a claim of 3.47.0 on a page shipped in v3.48.0 is a mismatch");
  assert.equal(finding.path, "docs/reports/the-report.html");
  assert.equal(finding.claimed, "3.47.0");
  assert.equal(finding.real, "3.48.0");
  assert.equal(finding.tag, "v3.48.0");
  assert.equal(finding.inherited, false);
  assert.match(finding.message, /claims 3\.47\.0, but the version it landed as is 3\.48\.0 \(the release that carries it, v3\.48\.0 at [0-9a-f]{10}\) - this change touches the page/);
});

test("before the merge, with no level the check can read, the real number is package.json's in the tree being judged", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  // The bump is on top of the page and the release tag is written after the merge. Drop both, and what is left is a
  // PR head: the page is on the branch, package.json still declares the base's number, and no tag carries the page.
  // Nothing here says what level the change is - the fixture carries no tools/version.mjs and no bump to read - so
  // the check falls back to the tree's number, which is the honest answer when no landing can be predicted.
  git(root, "tag", "-d", "v3.48.0");
  git(root, "reset", "-q", "--hard", "HEAD~1");
  const read = checkReportVersions({ root, base: "HEAD~1" });
  assert.equal(read.claims[0].real, "3.47.0", "the tree now declares 3.47.0 and no tag carries the page");
  assert.equal(read.code, 1);
  assert.match(read.findings[0].message, /claims 3\.48\.0, but the version it landed as is 3\.47\.0/);
});

test("the page gate is judged against the number the landing will write, not the branch's package.json", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  git(root, "tag", "-d", "v3.48.0");
  git(root, "reset", "-q", "--hard", "HEAD~1");
  // The branch declares 3.47.0 (the base's) and the page names 3.48.0. The lander has already read the number it
  // will write - this is the value it passes in, and the page agrees with it, so there is no finding.
  const read = checkReportVersions({ root, base: "HEAD~1", landingVersion: "3.48.0" });
  assert.equal(read.landingVersion, "3.48.0");
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  assert.equal(read.claims[0].landing, true, "the page is one this landing is the first to carry");
  assert.equal(read.claims[0].real, "3.48.0");
  // A number the landing will NOT write is still refused, and the finding names the landing's number.
  const wrong = checkReportVersions({ root, base: "HEAD~1", landingVersion: "3.49.0" });
  assert.equal(wrong.code, 1);
  assert.equal(wrong.findings[0].landing, true);
  assert.match(wrong.findings[0].message, /claims 3\.48\.0, but this landing will write 3\.49\.0/);
});

test("with no bump the check reads the level from the branch's commits, and asks the lander's own arithmetic", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  // A branch cut from main at 3.47.0 that leaves the bump to the lander, exactly as PR #1660 was: the page names the
  // next minor, package.json still declares the base's number, and the feat commit is the branch's judgement.
  const pageCommit = git(root, ["rev-parse", "HEAD~1"]);
  git(root, "checkout", "-q", "-B", "work", "HEAD~2");
  // Both trees carry a changelog, so the lander's own reading (readTakeover) can be asked the same question below.
  await writeFile(path.join(root, "CHANGELOG.md"), "# Changelog\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs: the changelog the render starts from");
  git(root, "branch", "-f", "main", "work");
  git(root, "checkout", pageCommit, "--", "docs/reports/the-report.html");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): the report");
  await writeFile(path.join(root, "lib.js"), "export const capability = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "feat: the capability this landing carries");
  git(root, "tag", "-d", "v3.48.0");
  // `node tools/version.mjs suggest` is the level reader the lander uses; the fixture carries it and its two imports.
  mkdirSync(path.join(root, "tools"), { recursive: true });
  for (const f of ["version.mjs", "version-number.mjs", "release-history.mjs"]) {
    copyFileSync(path.join(ROOT, "tools", f), path.join(root, "tools", f));
  }
  const read = checkReportVersions({ root, base: "main" });
  assert.equal(read.version, "3.47.0", "the branch still declares the base's number");
  assert.equal(read.landingVersion, "3.48.0", "a feat is a minor, so the landing writes 3.48.0");
  assert.match(read.landingWhy, /the branch did not bump, and its commits read as a minor/);
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  // THE TWO HALVES CANNOT DRIFT: the lander's own reading of the same branch names the same number.
  const takeover = readTakeover({ root, baseRef: "main", tipRef: "HEAD", level: "minor", tags: [] });
  assert.equal(takeover.version, read.landingVersion);
});

test("a page added by a change that spends a number must declare one; a docs-only change is exempt", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  await writeFile(path.join(root, "docs", "reports", "undeclared.html"), prosePage("This report discusses 3.48.0."));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): a page with no declaration");
  const refused = checkReportVersions({ root, base: "HEAD~2" });
  const undeclared = refused.findings.find((f) => f.kind === "undeclared");
  assert.ok(undeclared, "the branch writes the version line and adds a page that declares nothing");
  assert.equal(undeclared.path, "docs/reports/undeclared.html");
  assert.equal(undeclared.suggested, "3.48.0");
  assert.match(undeclared.message, /add <meta name="landing-version" content="3\.48\.0"> to its head/);

  // The same page on a change that does not touch the version line: nothing is owed, because a page landed without a
  // number of its own cannot know the release that will carry it.
  const docsOnly = await landedFixture(t, { claim: "3.48.0" });
  await writeFile(path.join(docsOnly, "docs", "reports", "quiet.html"), prosePage("This report discusses 3.44.4."));
  git(docsOnly, "add", "-A");
  git(docsOnly, "commit", "-q", "-m", "docs(reports): a page with no declaration");
  const exempt = checkReportVersions({ root: docsOnly, base: "HEAD~1" });
  assert.equal(exempt.findings.some((f) => f.kind === "undeclared"), false);
});

test("the landing's write moves the field to the number it lands, in one line", async (t) => {
  const root = await landedFixture(t, { claim: "3.46.0" });
  const moved = writeLandingVersions({ root, version: "3.48.0", base: "HEAD~2" });
  assert.equal(moved.ok, true, moved.error);
  assert.deepEqual(moved.changed, ["docs/reports/the-report.html"]);
  const html = await readFile(path.join(root, "docs", "reports", "the-report.html"), "utf8");
  assert.match(html, /<meta name="landing-version" content="3\.48\.0">/);
  assert.equal(parseClaims(html).length, 1);
});

test("the write rewrites only the pages git carries, leaves a private copy byte-identical and says the count", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-version-sweep-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  // THE HOST'S GLOBAL IGNORE IS NOT PART OF THE CASE. The tool's own git reads it, and on the machine this defect
  // was reproduced on it carries `reports/` for every repository, so the fixture names its own (empty) ignore file
  // and its own rule below - the case then says the same sentence on every host.
  git(root, "config", "core.excludesFile", fixtureExcludes());
  // THE HOST'S OWN RULE, WRITTEN FROM THE REPOSITORY'S SIDE. The machine this defect was reproduced on carries
  // `reports/` in its global ignore file, which is why docs/reports is invisible to git status there; the fixture
  // names the same shape for one file so the case does not depend on whose machine runs it.
  appendFileSync(path.join(root, ".git", "info", "exclude"), "\ndocs/reports/private-copy.html\n", "utf8");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.48.0" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.48.0 - the version this landing carries");
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  await writeFile(path.join(root, "docs", "reports", "the-report.html"), page("3.46.0"));
  git(root, "add", "-A");
  // The page is tracked IN a folder an ignore rule hides, so it is force-added - the shape this repository's own
  // 1,090 pages have.
  git(root, "add", "-f", "docs/reports/the-report.html");
  git(root, "commit", "-q", "-m", "docs(reports): the branch's own report");
  // The two pages the repository does not carry: one an ignore rule hides, one nobody ever added.
  const priv = path.join(root, "docs", "reports", "private-copy.html");
  const loose = path.join(root, "docs", "reports", "unadded.html");
  await writeFile(priv, page("3.41.0"));
  await writeFile(loose, page("3.42.0"));
  const hash = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");
  const privBefore = await hash(priv);
  const looseBefore = await hash(loose);
  const status = git(root, "status", "--porcelain");
  assert.doesNotMatch(status, /private-copy/, "the ignored page is invisible to git status, which is the whole problem");
  assert.match(status, /\?\? docs\/reports\/unadded\.html/, "the untracked one is visible as untracked, and is still not the landing's");

  // No `only`: the candidate set is git's own diff of the pages this change ADDS (row 1579). The folder is never
  // read, so a private copy is not a candidate at all - not written, and not even counted as skipped.
  const swept = writeLandingVersions({ root, version: "3.48.0", base: "HEAD~1" });
  assert.equal(swept.ok, true, swept.error);
  assert.deepEqual(swept.changed, ["docs/reports/the-report.html"], "the page the repository carries is the one rewritten");
  assert.deepEqual(swept.skipped, [], "the folder is never read, so the private copies are never candidates");
  assert.equal(swept.note, null);
  assert.match(await readFile(path.join(root, "docs", "reports", "the-report.html"), "utf8"), /content="3\.48\.0"/);
  assert.equal(await hash(priv), privBefore, "an ignored page is byte-identical");
  assert.equal(await hash(loose), looseBefore, "an untracked page is byte-identical");

  // An empty list is a landing with no report page: it writes nothing and has nothing to report. It is never a
  // licence to read the folder, which is what `pages.length ? pages : null` turned it into.
  const none = writeLandingVersions({ root, version: "3.49.0", base: "HEAD~1", only: [] });
  assert.deepEqual([...none.changed, ...none.added], [], "no page is written when the landing carried none");
  assert.equal(none.note, null);
  assert.equal(await hash(priv), privBefore);

  // A caller that NAMES a page git does not carry is refused it too: the list is a claim, and git is the answer.
  const named = writeLandingVersions({ root, version: "3.50.0", base: "HEAD~1", only: ["docs/reports/private-copy.html"] });
  assert.deepEqual([...named.changed, ...named.added], []);
  assert.deepEqual(named.skipped, ["docs/reports/private-copy.html"]);
  assert.equal(await hash(priv), privBefore);
});

// THE LANDING COPIES A FILE'S BYTES, NEVER ITS CHARACTERS (row 1770). A landing rewrote three PNG captures under
// docs/reports/assets/bugs-page-grouped/ into text: the correct file starts 89 50 4E 47, the landed one started
// EF BF BD 50 4E 47, and each was 78 percent larger. The pass that did it reads a file as text and writes it back,
// and its candidate list was a DIRECTORY PREFIX - `docs/reports/` - which `docs/reports/assets/` is under. This pins
// both halves of the fix: the extension check refuses a capture outright, and the content check refuses a file that
// is NAMED like a page whose bytes are not text. Nothing is written to either, and the bytes are the same bytes.
test("a capture under docs/reports is never decoded: the stamping pass refuses it by name and writes nothing (row 1770)", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-version-binary-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  git(root, "config", "core.excludesFile", fixtureExcludes());
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.48.0" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.48.0 - the version this landing carries");
  const assetDir = path.join(root, "docs", "reports", "assets", "bugs-page-grouped");
  await mkdir(assetDir, { recursive: true });
  const capture = png();
  const captureAt = path.join(assetDir, "grouped-before.png");
  await writeFile(captureAt, capture);
  // THE SAME BYTES UNDER A NAME THAT PASSES THE EXTENSION CHECK: the content test is the only thing between this file
  // and the write, which is why the fix is two checks and not one.
  const misnamedAt = path.join(root, "docs", "reports", "looks-like-a-page.html");
  await writeFile(misnamedAt, capture);
  // AND THE PAGE THIS LANDING DOES CARRY, so the case also shows the pass still stamps what it is for.
  await writeFile(path.join(root, "docs", "reports", "the-sweep-report.html"), page("3.47.0"));
  git(root, "add", "-f", "--", "docs/reports");
  git(root, "commit", "-q", "-m", "docs(reports): the report, the capture it links, and a mis-named copy");

  const hash = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");
  const captureBefore = await hash(captureAt);
  const misnamedBefore = await hash(misnamedAt);
  assert.equal(capture.subarray(0, 4).toString("hex"), "89504e47", "the fixture really is a PNG");

  // THE GUARDS, READ DIRECTLY: the extension answers first, the bytes second, and each refusal names its reason.
  assert.deepEqual(stampablePage("docs/reports/assets/bugs-page-grouped/grouped-before.png", capture), {
    ok: false,
    text: null,
    why: "it is not a report page - the landing-version field belongs in a .html page, and a file that is not one is carried by git, never decoded and rewritten as characters",
  });
  const bytesVerdict = stampablePage("docs/reports/looks-like-a-page.html", capture);
  assert.equal(bytesVerdict.ok, false);
  assert.equal(bytesVerdict.text, null);
  assert.match(bytesVerdict.why, /its bytes are not valid UTF-8 \(byte 0 is 0x89\), so rewriting it as text would replace it with U\+FFFD and change the file/);
  assert.equal(stampablePage("docs/reports/the-sweep-report.html", Buffer.from(page("3.48.0"))).ok, true);

  const out = writeLandingVersions({
    root,
    version: "3.48.0",
    base: "HEAD~1",
    only: ["docs/reports/assets/bugs-page-grouped/grouped-before.png", "docs/reports/looks-like-a-page.html", "docs/reports/the-sweep-report.html"],
  });
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(out.changed, ["docs/reports/the-sweep-report.html"], "the landing's own page is still stamped");
  assert.deepEqual([...out.added, ...out.skipped], [], "the captures are neither pages to add nor paths git lacks");
  assert.deepEqual(
    out.refused.map((r) => r.path),
    ["docs/reports/assets/bugs-page-grouped/grouped-before.png", "docs/reports/looks-like-a-page.html"],
    "each file that is not a text page is refused BY NAME",
  );
  assert.match(out.refused[0].why, /it is not a report page/);
  assert.match(out.refused[1].why, /not valid UTF-8 \(byte 0 is 0x89\)/);
  assert.match(await readFile(path.join(root, "docs", "reports", "the-sweep-report.html"), "utf8"), /content="3\.48\.0"/);

  // NOTHING WAS WRITTEN TO EITHER, and the signature still reads 89 50 4E 47 - the before and after, quoted.
  assert.equal(captureBefore, await hash(captureAt), "the capture is byte-identical: the pass copied neither its bytes nor its characters");
  assert.equal(misnamedBefore, await hash(misnamedAt), "the mis-named capture is byte-identical too");
  const after = await readFile(captureAt);
  assert.equal(after.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(after.length, capture.length);
  assert.equal(createHash("sha256").update(after).digest("hex"), createHash("sha256").update(capture).digest("hex"));

  // WHAT THE OLD PATH DID TO THESE VERY BYTES, so this case cannot pass on a tree that regressed quietly: a decode and
  // re-encode is what the landing wrote, and it starts with the replacement character. The fixture is small, so the
  // growth here is one byte per high byte rather than the 78 percent the three 85-99 KB captures were found with -
  // the signature and the length are the two facts that do not depend on size.
  const asText = Buffer.from(capture.toString("utf8"), "utf8");
  assert.equal(asText.subarray(0, 8).toString("hex"), "efbfbd504e470d0a");
  assert.ok(asText.length > capture.length, "the round trip grew the file the way the three landed captures were found");

  // THE CLI FAILS LOUDLY, naming the file and saying nothing was written. Its own candidate list is landingPages
  // (`.html` only, git's diff), so the capture reaches the writer through the LANDER's list, not this flag - the
  // mis-named page is the one this door can still hand over, and it is refused by name with nothing written.
  let code = 0;
  let stdout = "";
  let stderr = "";
  try {
    stdout = execFileSync(process.execPath, [TOOL, "--write", "3.48.0", "--base", "HEAD~1"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    code = e.status;
    stdout = String(e.stdout || "");
    stderr = String(e.stderr || "");
  }
  assert.equal(code, 1, `a file it refused is a failure, not a silent skip: ${stdout}${stderr}`);
  assert.match(stderr, /refused\s+docs\/reports\/looks-like-a-page\.html was not stamped - its bytes are not valid UTF-8 \(byte 0 is 0x89\)/);
  assert.match(stderr, /nothing was written/);
  assert.equal(await hash(captureAt), captureBefore, "the CLI wrote nothing to the capture either");
  assert.equal(await hash(misnamedAt), misnamedBefore, "nor to the mis-named one");
});

test("a landing that adds one report writes that page and no other page in the folder", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-version-one-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.47.0" }, null, 2));
  await writeFile(path.join(root, "docs", "reports", "old-a.html"), page("3.40.0"));
  await writeFile(path.join(root, "docs", "reports", "old-b.html"), page("3.41.0"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.47.0, with two pages from earlier releases");
  const hash = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");
  const oldA = path.join(root, "docs", "reports", "old-a.html");
  const oldB = path.join(root, "docs", "reports", "old-b.html");
  const beforeA = await hash(oldA);
  const beforeB = await hash(oldB);

  // THE LANDING: one new report, one older page edited, and the number it carries.
  await writeFile(path.join(root, "docs", "reports", "new-report.html"), page("3.47.0"));
  await writeFile(oldA, page("3.40.0", "<p>a note added by a later landing</p>"));
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.48.0" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): the landing's own report, and a note on an older page");

  assert.deepEqual(landingPages(root, "HEAD~1", "HEAD"), ["docs/reports/new-report.html"], "git names the page this change ADDS");
  const written = writeLandingVersions({ root, version: "3.48.0", base: "HEAD~1" });
  assert.equal(written.ok, true, written.error);
  assert.deepEqual(written.changed, ["docs/reports/new-report.html"], "the report the landing adds is the only page it writes");
  assert.deepEqual(written.added, []);
  assert.match(await readFile(path.join(root, "docs", "reports", "new-report.html"), "utf8"), /content="3\.48\.0"/);
  assert.notEqual(await hash(oldA), beforeA, "the older page really was edited by this change");
  assert.match(await readFile(oldA, "utf8"), /content="3\.40\.0"/, "an edited page keeps the release that first carried it");
  assert.equal(await hash(oldB), beforeB, "a page the landing does not carry is byte-identical");
});

test("a landing that touches no page writes none, however many pages the folder holds", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-version-none-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.47.0" }, null, 2));
  await writeFile(path.join(root, "docs", "reports", "old-a.html"), page("3.40.0"));
  await writeFile(path.join(root, "docs", "reports", "old-b.html"), page("3.41.0"));
  await mkdir(path.join(root, "lib"), { recursive: true });
  await writeFile(path.join(root, "lib", "one.js"), "export const one = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.47.0");
  const hash = async (file) => createHash("sha256").update(await readFile(file)).digest("hex");
  const beforeA = await hash(path.join(root, "docs", "reports", "old-a.html"));
  const beforeB = await hash(path.join(root, "docs", "reports", "old-b.html"));

  // A landing with no report page: a code change and the number it carries.
  await writeFile(path.join(root, "lib", "one.js"), "export const one = 2;\n");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.48.0" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "fix: one is two");

  assert.deepEqual(landingPages(root, "HEAD~1", "HEAD"), []);
  const written = writeLandingVersions({ root, version: "3.48.0", base: "HEAD~1" });
  assert.equal(written.ok, true, written.error);
  assert.deepEqual([...written.changed, ...written.added], [], "a landing with no page writes none");
  assert.equal(written.note, null);
  assert.equal(await hash(path.join(root, "docs", "reports", "old-a.html")), beforeA, "every tracked page is byte-identical");
  assert.equal(await hash(path.join(root, "docs", "reports", "old-b.html")), beforeB);
});

test("the CLI exits 1 on a disagreement and 0 on agreement", async (t) => {
  const wrong = await landedFixture(t, { claim: "3.47.0" });
  const pageAt = path.join(wrong, "docs", "reports", "the-report.html");
  await writeFile(pageAt, page("3.47.0", "<p>a note this change adds to the page</p>"));
  git(wrong, "add", "-f", "--", "docs/reports/the-report.html");
  git(wrong, "commit", "-q", "-m", "docs(reports): a note on the page this change carries");
  let code = 0;
  let out = "";
  try {
    out = execFileSync(process.execPath, [TOOL, "--base", "HEAD~1"], { cwd: wrong, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    code = e.status;
    out = String(e.stdout || "");
  }
  assert.equal(code, 1);
  assert.match(out, /DISAGREES\s+docs\/reports\/the-report\.html claims 3\.47\.0, landed as 3\.48\.0/);
  assert.match(out, /FAIL - 1 finding/);

  // A PAGE THE CHANGE DOES NOT TOUCH IS INHERITED: the CLI names it with its landing and exits 0 (row 1694).
  const stale = await landedFixture(t, { claim: "3.47.0" });
  const inheritedOut = execFileSync(process.execPath, [TOOL, "--base", "HEAD"], { cwd: stale, encoding: "utf8" });
  assert.match(inheritedOut, /inherited\s+docs\/reports\/the-report\.html claims 3\.47\.0, but the release that carries it is 3\.48\.0 \(v3\.48\.0 at [0-9a-f]{10}\) - inherited:/);
  assert.match(inheritedOut, /this change does not touch the page, so it is not this branch's to repair/);
  assert.doesNotMatch(inheritedOut, /DISAGREES/, "an inherited page is named, not reported as this branch's disagreement");
  assert.match(inheritedOut, /PASS/);

  const right = await landedFixture(t, { claim: "3.48.0" });
  const okOut = execFileSync(process.execPath, [TOOL, "--base", "HEAD"], { cwd: right, encoding: "utf8" });
  assert.match(okOut, /PASS/);
});

test("the field can be taken back out without leaving a blank line or a stray indent", () => {
  const out = removeClaim(page("3.46.0"));
  assert.equal(out.removed, true);
  assert.equal(parseClaims(out.html).length, 0);
  assert.match(out.html, /<meta charset="utf-8">\n<title>t<\/title>\n<\/head>/, "the head the field sat in is intact");
  assert.doesNotMatch(out.html, /\n[ \t]+<\/head>/);
  assert.equal(removeClaim(out.html).removed, false, "a page with no field is left exactly as it is");
  // a claim sharing its line with other markup loses only the tag
  const inline = removeClaim(`<head><meta name="${FIELD}" content="3.46.0"><title>t</title></head>`);
  assert.equal(inline.html, "<head><title>t</title></head>");
});

test("the repair gives a page the release whose commit FIRST carried it, asked of git", async (t) => {
  const root = await landedFixture(t, { claim: "3.47.0" });
  const out = repairLandingVersions({ root, base: "HEAD" });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.repaired.length, 1);
  const one = out.repaired[0];
  assert.equal(one.path, "docs/reports/the-report.html");
  assert.equal(one.claimed, "3.47.0");
  assert.equal(one.version, "3.48.0", "the page shipped in v3.48.0, not in the 3.47.0 it claims");
  assert.equal(one.tag, "v3.48.0");
  assert.match(one.query, /git log --diff-filter=A -1 --format=%H -- docs\/reports\/the-report\.html -> [0-9a-f]{10}/);
  assert.match(one.query, /git tag --contains [0-9a-f]{10} -> v3\.48\.0; first on HEAD is v3\.48\.0/);
  const html = await readFile(path.join(root, "docs", "reports", "the-report.html"), "utf8");
  assert.match(html, /content="3\.48\.0"/);
  const after = checkReportVersions({ root, base: "HEAD" });
  assert.equal(after.code, 0, after.findings.map((f) => f.message).join("\n"));
});

test("the repair removes the field from a page no release ever carried, and says why", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  const loose = path.join(root, "docs", "reports", "private-copy.html");
  await writeFile(loose, page("3.46.0"));
  assert.equal(parseClaims(await readFile(loose, "utf8")).length, 1, "the copy carries a stamped number");
  const out = repairLandingVersions({ root, base: "HEAD" });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.repaired.length, 0);
  assert.deepEqual(out.removed.map((r) => r.path), ["docs/reports/private-copy.html"]);
  assert.equal(out.removed[0].claimed, "3.46.0");
  assert.match(out.removed[0].why, /no commit in HEAD carries it, so no release ever carried it/);
  assert.match(out.removed[0].query, /-> no commit adds it$/);
  assert.deepEqual(parseClaims(await readFile(loose, "utf8")), [], "the invented claim is gone, not replaced");
  assert.deepEqual(out.agreed.map((a) => a.path), ["docs/reports/the-report.html"], "the page that already agreed is answered, not rewritten");
  const after = checkReportVersions({ root, base: "HEAD" });
  assert.equal(after.findings.some((f) => f.path === "docs/reports/private-copy.html"), false, "the page stays unflagged");
  // A second run has nothing left to do, which is what makes the repair safe to repeat.
  const again = repairLandingVersions({ root, base: "HEAD" });
  assert.deepEqual([...again.repaired, ...again.removed], []);
});

test("the CLI repairs with git's answer, and --dry-run writes nothing", async (t) => {
  const root = await landedFixture(t, { claim: "3.47.0" });
  const pageFile = path.join(root, "docs", "reports", "the-report.html");
  const dry = execFileSync(process.execPath, [TOOL, "--base", "HEAD", "--repair", "--dry-run"], { cwd: root, encoding: "utf8" });
  assert.match(dry, /repaired\s+docs\/reports\/the-report\.html(?: \(inherited\))? claims 3\.47\.0 -> 3\.48\.0 \(v3\.48\.0 at [0-9a-f]{10}\)/);
  assert.match(dry, /v3\.47\.0 is a release of its own and it does not carry this page, so its number belongs to another page/);
  assert.match(dry, /git tag --contains [0-9a-f]{10} -> v3\.48\.0/);
  assert.match(dry, /1 repaired, 0 fields removed, 0 unresolved \(nothing written\)/);
  assert.match(await readFile(pageFile, "utf8"), /content="3\.47\.0"/, "a dry run writes nothing");

  const applied = execFileSync(process.execPath, [TOOL, "--base", "HEAD", "--repair"], { cwd: root, encoding: "utf8" });
  assert.match(applied, /1 repaired, 0 fields removed, 0 unresolved/);
  assert.match(applied, /the check after the repair reads PASS \(1 page, 1 landing-time report\)/);
  assert.match(await readFile(pageFile, "utf8"), /content="3\.48\.0"/);

  // A page git does not carry is REMOVED, never given a number: the CLI says so and the page keeps no claim.
  const loose = path.join(root, "docs", "reports", "private-copy.html");
  await writeFile(loose, page("3.46.0"));
  const swept = execFileSync(process.execPath, [TOOL, "--base", "HEAD", "--repair"], { cwd: root, encoding: "utf8" });
  assert.match(swept, /removed\s+docs\/reports\/private-copy\.html \(claimed 3\.46\.0\) - no commit in HEAD carries it/);
  assert.match(swept, /0 repaired, 1 field removed, 0 unresolved/);
  assert.deepEqual(parseClaims(await readFile(loose, "utf8")), []);
});

// ROW 1571: A PAGE LANDED BY A RENAME. boot-pass-live-answer-3.58.0.html shipped in commit 23f7f804, which renamed
// it from boot-pass-live-answer-3.56.0.html, and `git tag --contains 23f7f804` lists v3.58.0 and v3.59.0. The
// folder-wide question - `git log --diff-filter=A -- docs/reports` - read that commit as an R (both sides of the
// rename sit inside the pathspec) and dropped it, so --repair said "it is in the index but no commit adds it yet" and
// land:pr refused the landing at its own page gate; the per-page question reads the same commit as an A. This fixture
// is that shape: a page added under one name, then renamed to the name it shipped as.
async function renamedPageFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-rename-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const body = Array.from(
    { length: 40 },
    (_, i) => `<p>Paragraph ${i} of the report, long enough that git reads the second name as a rename of the first rather than a delete and an add.</p>`,
  ).join("\n");
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.58.0" }, null, 2));
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  await writeFile(path.join(root, "docs", "reports", "old-name-report.html"), page("3.56.0", body));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): the first report");
  git(root, "tag", "-a", "v3.56.0", "-m", "v3.56.0");
  git(root, "mv", "docs/reports/old-name-report.html", "docs/reports/new-name-report.html");
  await writeFile(path.join(root, "docs", "reports", "new-name-report.html"), page("3.58.0", body));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs: v3.58.0 - the report under the name it shipped with");
  git(root, "tag", "-a", "v3.58.0", "-m", "v3.58.0");
  return root;
}

test("the add resolver is the per-page query itself, and agrees with it on a page landed by a rename (row 1571)", async (t) => {
  const root = await renamedPageFixture(t);
  const head = git(root, "rev-parse", "HEAD");
  // THE FIXTURE REPRODUCES THE BLIND SPOT, so a resolver that went back to a folder scan fails here: git pairs the two
  // names inside docs/reports, the change reads as R, and --diff-filter=A drops the commit.
  const folder = git(root, "log", "--diff-filter=A", "--name-only", "--format=%H", "HEAD", "--", "docs/reports");
  assert.equal(folder.includes("new-name-report.html"), false, "the folder-wide scan cannot see a page landed by a rename");
  // THE ONE QUESTION WITH AN ANSWER, asked the way a reader asks it and the way the resolver asks it.
  const perPage = git(root, "log", "--diff-filter=A", "-1", "--format=%H", "HEAD", "--", "docs/reports/new-name-report.html");
  assert.equal(perPage, head, "git's own per-page query finds the commit that renamed it");
  assert.equal(addOf(root, "docs/reports/new-name-report.html"), perPage, "the resolver answers the same commit the per-page query does");

  // AND THE GATE PASSES ON THAT PAGE: v3.58.0 is the first release that carries the commit the resolver found, so the
  // page's claim of 3.58.0 agrees - the refusal row 1571 was filed for, gone.
  const read = checkReportVersions({ root, base: "HEAD" });
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  const out = repairLandingVersions({ root, base: "HEAD" });
  assert.deepEqual([...out.repaired, ...out.unresolved], [], "the page is resolved, never left unresolved");
  assert.deepEqual(out.agreed.map((a) => a.path), ["docs/reports/new-name-report.html"], "and the repair answers it with git's query");
  assert.match(out.agreed[0].query, /git log --diff-filter=A -1 --format=%H -- docs\/reports\/new-name-report\.html -> [0-9a-f]{10}/);
  assert.match(out.agreed[0].query, /-> v3\.58\.0; first on HEAD is v3\.58\.0$/);
});

test("a genuinely unadded page still fails: no commit adds it, and the repair names it instead of inventing one (row 1571)", async (t) => {
  const root = await renamedPageFixture(t);
  const staged = path.join(root, "docs", "reports", "staged-only.html");
  await writeFile(staged, page("3.57.0"));
  git(root, "add", "docs/reports/staged-only.html");
  assert.equal(git(root, "log", "--diff-filter=A", "-1", "--format=%H", "HEAD", "--", "docs/reports/staged-only.html"), "", "no commit adds it");
  assert.equal(addOf(root, "docs/reports/staged-only.html"), null, "the resolver answers nothing, never the nearest commit");

  const read = checkReportVersions({ root, base: "HEAD" });
  assert.equal(read.code, 1, "a page whose claim no release can back is still named");
  const out = repairLandingVersions({ root, base: "HEAD" });
  assert.deepEqual(out.unresolved.map((u) => u.path), ["docs/reports/staged-only.html"]);
  assert.match(out.unresolved[0].why, /it is in the index but no commit adds it yet/);
  assert.match(out.unresolved[0].query, /-> no commit adds it$/);
  assert.deepEqual(out.repaired, [], "nothing is rewritten from a guess");
  assert.match(await readFile(staged, "utf8"), /content="3\.57\.0"/, "the page is left exactly as it was");
});

test("this repository's own folder of pages passes the gate it now carries", { skip: !existsSync(path.join(ROOT, ".git")) }, () => {
  const read = checkReportVersions({ root: ROOT, base: "origin/main" });
  assert.ok(read.pages >= 30, `the folder really holds pages (found ${read.pages})`);
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
});

// A gate nobody runs is not a gate: row 1280's lesson, and the reason this half is pinned by name rather than left to
// "somebody will call it". The landing step is tools/land-pr.mjs - the one door every landing goes through - and the
// pre-landing reading is tools/landing-gates.mjs, which `npm run test:changed` runs before it selects a test file.
test("the landing and the pre-landing gate both call the check", async () => {
  const land = await readFile(path.join(ROOT, "tools", "land-pr.mjs"), "utf8");
  assert.match(land, /from "\.\/report-landing-version\.mjs"/);
  assert.match(land, /const claims = checkReportVersions\(\{ root, base: baseRef, landingVersion: carriedNumber \}\)/, "the page gate is judged against the number this landing writes (row 1582)");
  assert.match(land, /landingReportRefusal\(\{/, "a refusal names the half that is wrong and the command that fixes it");
  // ROW 1720 MOVED THE CALL, AND THIS PIN HAS TO FOLLOW IT: the landing rewrites the pages it carries in the tree it
  // re-aligned (`root: at`), which is the same rewrite with the tree the merge is made in. The pin sat on `root` and
  // went red on main for every row that runs this file - which is every row that touches tools/landing-gates.mjs,
  // since this test names it. Not row 1721's file; named in that landing's close.
  assert.match(land, /writeLandingVersions\(\{ root: at, version, base: baseRef, only: pagePaths \}\)/, "the moved number rewrites the field, in the pages the landing carries");
  assert.match(land, /moveBranchBump\(\{[\s\S]{0,200}align:/, "the rewrite rides inside the bump commit");

  const gates = await readFile(path.join(ROOT, "tools", "landing-gates.mjs"), "utf8");
  // The gate's own wiring (the timed() wrapper, the list it prints) belongs to whatever row shapes it next; what this
  // test pins is that the report check is part of the landing set and is asked the tree and the base.
  assert.match(gates, /reportVersionsGate\(\{ root, base \}\)/, "the gate is asked with the tree and the base");
  assert.match(gates, /reportVersions\b/, "and it is part of the landing gate set");

  // ROW 1578: the version step writes THE PAGES IT CARRIED, and an empty list is a landing with no report page -
  // never "the list is empty, so read docs/reports" (null), which swept the private copies an ignored folder
  // leaves in a checkout and ended the landing owing a step over files the repository does not carry.
  const version = await readFile(path.join(ROOT, "tools", "land-version.mjs"), "utf8");
  assert.match(version, /writeLandingVersions\(\{ root, version, base: baseRef, only: pages \}\)/, "the step names its own pages, including none");
  assert.doesNotMatch(version, /only: pages\.length \? pages : null/, "an empty list is never a licence to read the folder");
  assert.match(version, /if \(wrotePages\.note\) notes\.push\(wrotePages\.note\)/, "a skipped page is said in one line, not owed as a step");

  // ROW 1579: EVERY WRITE NAMES ITS PAGES, AND THE NAME COMES FROM GIT. The pre-merge align sweep used to call the
  // write with no list, so the tool read docs/reports and the private copies an ignored folder leaves in a checkout
  // were stamped with the number the landing carried. The takeover names the pages the PR ADDS, and the align sweep
  // passes that list through.
  assert.match(version, /pages: landingPages\(root, baseRef, tipRef\)/, "the takeover names the pages the PR adds");
  assert.match(land, /writeLandingVersions\(\{ root: at, version, base: baseRef, only: pagePaths \}\)/, "the align sweep passes the landing's own pages");
  assert.doesNotMatch(land, /writeLandingVersions\(\{ root, version, base: baseRef \}\)/, "no call site lets the write read the folder");
  const tool = await readFile(path.join(ROOT, "tools", "report-landing-version.mjs"), "utf8");
  assert.match(tool, /export function landingPages\(root, baseRef, ref = "HEAD"\)/, "the candidate set is one function, and it is git's");
  assert.match(tool, /"--diff-filter=A"/, "the pages a landing may stamp are the ones it ADDS");
  assert.match(tool, /export function repairLandingVersions\(/, "--repair is the repair for a page that is already stamped");
});

// ---------- a repository with no release line is still judged (queue row 1563) ----------
//
// Three receipts went red in one day on "package.json in the tree being judged has no readable version" - pr-79 in
// IA/ai-pipeline-gui and pr-118/pr-119 in IA/ai-development-factory - while every touched blob matched the tested
// commit, and neither repository has a package.json at all. The check now reads the release line from whatever
// manifest the tree carries, accepts a declaration when it carries none, and still JUDGES the pages; its answer says
// which mode judged them and why, so "no release line" can never read as "skipped".

async function releaseLineFixture(t, { manifest = null, declare = null, html = null } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-release-line-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  for (const [file, text] of Object.entries(manifest || {})) await writeFile(path.join(root, file), text);
  if (declare) await writeFile(path.join(root, DECLARATION_FILE), JSON.stringify(declare, null, 2));
  await writeFile(path.join(root, "docs", "reports", "the-page.html"), html || prosePage("this page measured build 3.41.0"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "docs(reports): the page");
  return root;
}

test("a repository with no version still has its page judged, and the check says why no release was compared", async (t) => {
  const root = await releaseLineFixture(t);
  const read = checkReportVersions({ root, base: null });
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  assert.equal(read.mode, "no-release-line");
  assert.equal(read.releaseLine, false);
  assert.equal(read.version, null);
  assert.equal(read.versionSource, null);
  assert.equal(read.declaredBy, "none");
  assert.equal(read.pages, 1, "the page was really read");
  assert.equal(read.claimed, 0, "a page that declares nothing makes no claim");
  assert.equal(read.claims.length, 0);
  assert.equal(read.findings.length, 0);
  assert.match(read.why, /no manifest in the tree being judged declares a version/);
  // readReleaseLine is the one answer the receipt copies, so pin it here too.
  const line = readReleaseLine(root);
  assert.equal(line.version, null);
  assert.equal(line.declared, false);
  assert.match(line.why, /\.landing-version\.json is absent/);
});

test("a claim the repository cannot back is named in that mode, not passed", async (t) => {
  const root = await releaseLineFixture(t, { html: page("3.41.0") });
  const read = checkReportVersions({ root, base: null });
  assert.equal(read.code, 1);
  assert.equal(read.findings.length, 1);
  assert.equal(read.findings[0].kind, "unverified");
  assert.match(read.findings[0].message, /claims 3\.41\.0/);
  assert.match(read.findings[0].message, /no release can be compared with it/);
  assert.match(read.findings[0].message, new RegExp(DECLARATION_FILE.replace(".", "\\.")), "the remedy names the declaration file");
});

test("the release line is read from whatever manifest the repository has, not only package.json", async (t) => {
  const pom = await releaseLineFixture(t, {
    manifest: {
      "pom.xml": "<project><modelVersion>4.0.0</modelVersion><groupId>x</groupId><artifactId>y</artifactId><version>2.4.1-SNAPSHOT</version></project>\n",
    },
    html: page("2.4.1"),
  });
  const read = checkReportVersions({ root: pom, base: null });
  assert.equal(read.mode, "release");
  assert.equal(read.version, "2.4.1", "the -SNAPSHOT decoration is not part of the release number");
  assert.equal(read.versionSource, "pom.xml");
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));

  const composer = await releaseLineFixture(t, { manifest: { "composer.json": JSON.stringify({ name: "x/y", version: "5.0.2" }) } });
  assert.equal(checkReportVersions({ root: composer, base: null }).versionSource, "composer.json");

  const toml = await releaseLineFixture(t, { manifest: { "pyproject.toml": '[project]\nname = "x"\nversion = "6.1.0"\n\n[tool.dep]\nversion = "9.9.9"\n' } });
  const py = checkReportVersions({ root: toml, base: null });
  assert.equal(py.version, "6.1.0", "the project's version, never a dependency's");
  assert.equal(py.versionSource, "pyproject.toml");
});

test("a repository may declare it carries no release line, or name its own version", async (t) => {
  const noLine = await releaseLineFixture(t, { declare: { releaseLine: false, why: "docs only, this repository ships no releases" } });
  const read = checkReportVersions({ root: noLine, base: null });
  assert.equal(read.mode, "no-release-line");
  assert.equal(read.declaredBy, "file");
  assert.equal(read.versionSource, DECLARATION_FILE);
  assert.match(read.why, /docs only, this repository ships no releases/);
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));

  const named = await releaseLineFixture(t, { declare: { version: "7.8.9", why: "the number lives in the build" } });
  const own = checkReportVersions({ root: named, base: null });
  assert.equal(own.mode, "release");
  assert.equal(own.version, "7.8.9");
  assert.equal(own.versionSource, DECLARATION_FILE);
});

test("--no-release-line is a declaration for one run, and the check records it", async (t) => {
  const root = await releaseLineFixture(t);
  const read = checkReportVersions({ root, base: null, noReleaseLine: true });
  assert.equal(read.mode, "no-release-line");
  assert.equal(read.declaredBy, "flag");
  assert.match(read.why, /--no-release-line/);
});

// ---------- row 1694: the stale stamp that refused every landing ----------
//
// WHAT HAPPENED. A page landed under 3.79.4 (the bump commit that declared it is 4d28af20 on main), the tag v3.79.4
// never made it (v3.79.5 at b7b95f3f, the release that carries the page, is the first tag whose commit carries the
// add). The page went on saying 3.79.4, and from that moment EVERY landing was refused - not just one whose diff
// could have touched the page - because the check reported every mismatch as a bare finding and the lander counted
// any finding as the branch's. `node tools/land-pr-command.mjs 1744` refused on exactly that one line.
//
// THE FOUR CASES BELOW are the row's proofs, built from git's own facts:
//   A. the 1744 shape, in a fixture and at this repository's own commit b7b95f3f: inherited-with-a-name, nothing
//      refused;
//   B. a landing whose own new page is stamped with the number that landing writes (the write, and the re-run that
//      renumbers above its own tagless page);
//   C. two landings in flight, each page naming its own release, and the write/repair leaving both alone;
//   D. a repair that rewrites a page only to ITS OWN release, and refuses a page whose number is another release's.

// THE 1744 SHAPE, from its own facts: a page added at the number its landing declared, the bump commit that declared
// that number, NO tag for it, and the next release tagged. The page is carried by the LATER release, so its stamp
// names a release that does not carry it - and it belongs to the landing that added it.
async function taglessLandingFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-tagless-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await mkdir(path.join(root, "docs", "reports", "empty-band"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.79.3" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.79.3 - the version this landing carries");
  git(root, "tag", "-a", "v3.79.3", "-m", "v3.79.3");
  const pageAt = path.join(root, "docs", "reports", "empty-band", "index.html");
  await writeFile(pageAt, page("3.79.4"));
  git(root, "add", "-f", "--", "docs/reports/empty-band/index.html");
  git(root, "commit", "-q", "-m", "fix: the card claims no room for the approvals dock");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.79.4" }, null, 2));
  git(root, "add", "-A");
  // THE BUMP IS HERE AND THE TAG IS NOT: this is the landing whose tag never reached the base (the row-1694 cause).
  git(root, "commit", "-q", "-m", "chore: 3.79.4 - the version this landing carries");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.79.5" }, null, 2));
  await writeFile(path.join(root, "lib.js"), "export const later = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.79.5 - the version this landing carries");
  git(root, "tag", "-a", "v3.79.5", "-m", "v3.79.5");
  return { root, page: "docs/reports/empty-band/index.html", pageAt };
}

test("a page whose landing never got its tag is inherited, named with that landing, and refuses nothing (row 1694)", async (t) => {
  const { root, page } = await taglessLandingFixture(t);
  git(root, "checkout", "-q", "-b", "work");
  await writeFile(path.join(root, "lib.js"), "export const one = 2;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "feat: the branch that must not pay for it");

  const read = checkReportVersions({ root, base: "main" });
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  assert.equal(read.ok, true, "a page this branch does not touch never refuses it");
  assert.equal(read.owned.length, 0, "no finding is this branch's");
  assert.equal(read.inherited.length, 1);
  const finding = read.inherited[0];
  assert.equal(finding.kind, "mismatch");
  assert.equal(finding.path, page);
  assert.equal(finding.claimed, "3.79.4");
  assert.equal(finding.real, "3.79.5");
  assert.equal(finding.tag, "v3.79.5");
  assert.equal(finding.inherited, true);
  assert.equal(finding.owner.claimedTag, null, "no tag names the number the page's own landing wrote");
  assert.match(finding.message, /claims 3\.79\.4, but the release that carries it is 3\.79\.5 \(v3\.79\.5 at [0-9a-f]{10}\) - inherited:/);
  assert.match(finding.message, /the page was added at [0-9a-f]{10}, under the number 3\.79\.4 its landing wrote at [0-9a-f]{10}, which no release tag names/);
  assert.match(finding.message, /this change does not touch the page, so it is not this branch's to repair/);
  assert.match(finding.message, /node tools\/report-landing-version\.mjs --repair restores the release that first carried it/);
  // The claim is still WRONG for the page; what changed is whose failure it is.
  assert.equal(read.claims[0].ok, false);
  assert.equal(read.claims[0].inherited, true);
});

test("the 1744 page reads inherited-with-a-name at its own commit, not as a bare finding (row 1694)", async (t) => {
  // THE ACTUAL CASE, from this repository's own history rather than a fixture: docs/reports/empty-band/index.html at
  // b7b95f3f (v3.79.5) claims 3.79.4, the number the landing wrote at 4d28af20 and never tagged. A clone without that
  // history cannot judge the case and says so.
  let carries = true;
  try {
    git(ROOT, "rev-parse", "--verify", "--quiet", "b7b95f3f^{commit}");
    git(ROOT, "rev-parse", "--verify", "--quiet", "v3.79.5^{commit}");
    git(ROOT, "rev-parse", "--verify", "--quiet", "origin/main^{commit}");
  } catch {
    carries = false;
  }
  if (!carries) {
    t.skip("this clone does not carry the 3.79.5 history the case is read from");
    return;
  }
  const read = checkReportVersions({ root: ROOT, ref: "b7b95f3f", base: "origin/main" });
  assert.equal(read.code, 0, "the page at that commit refuses nothing at all");
  const finding = read.inherited.find((f) => f.path === "docs/reports/empty-band/index.html");
  assert.ok(finding, "the page is named as inherited, not silently passed");
  assert.equal(finding.claimed, "3.79.4");
  assert.equal(finding.real, "3.79.5");
  assert.equal(finding.tag, "v3.79.5");
  assert.match(finding.message, /under the number 3\.79\.4 its landing wrote at 4d28af2072, which no release tag names/);
  assert.equal(read.owned.length, 0, "nothing at that commit is a bare finding");
});

test("a landing stamps its own new page with the number it writes, and a re-run renumbers above its own tagless page (row 1694)", async (t) => {
  const { root, page } = await taglessLandingFixture(t);
  // B0. BEFORE THE WRITE THE CONFIRM NAMES THE PAGE: it claims 3.79.4, and the number the release that carries it
  // names is 3.79.5. The confirm writes nothing; the version step's write is what makes it agree.
  const before = confirmLandingVersions({ root, version: "3.79.5", base: "main", pages: [page] });
  assert.equal(before.ok, false);
  assert.equal(before.wrong[0].claimed, "3.79.4");
  assert.equal(before.wrong[0].real, "3.79.5", "the number the release carries, not the number the run writes");
  // B1. A LANDING'S OWN NEW PAGE IS STAMPED WITH THE NUMBER THAT LANDING WRITES. The page was born naming 3.79.4; the
  // landing that re-runs after its tag was lost writes 3.79.5, and the page follows the number - this is the half the
  // old post-merge write skipped, because the merge already carried the page.
  const wrote = writeLandingVersions({ root, version: "3.79.5", base: "main", only: [page] });
  assert.equal(wrote.ok, true, wrote.error);
  assert.deepEqual(wrote.changed, [page], "the page is rewritten to the number this landing writes");
  assert.match(await readFile(path.join(root, page), "utf8"), /content="3\.79\.5"/);

  // B2. ONCE v3.79.5 CARRIES IT, THE PAGE IS THAT RELEASE'S: a later landing writing 3.80.0 refuses to restamp it.
  const later = writeLandingVersions({ root, version: "3.80.0", base: "main", only: [page] });
  assert.equal(later.ok, true, later.error);
  assert.deepEqual([...later.changed, ...later.added], [], "a page a release carries is left byte-identical");
  assert.deepEqual(later.kept.map((f) => `${f.path} ${f.version}`), [`${page} 3.79.5`]);
  assert.match(later.kept[0].why, /it names the release that carries it, and this landing's number is another release's/);
  assert.deepEqual(later.foreign, [], "its claim is right for the release that owns it, so nothing is stale");
  assert.match(await readFile(path.join(root, page), "utf8"), /content="3\.79\.5"/, "the later write changed nothing");

  // AND THE CONFIRM READS THE SAME TWO FACTS the check reads: the release that carries the page, else this landing's
  // number. It writes nothing and answers per page.
  const confirmed = confirmLandingVersions({ root, version: "3.79.5", base: "main", pages: [page] });
  assert.equal(confirmed.ok, true);
  assert.deepEqual(confirmed.confirmed.map((p) => p.path), [page]);
  assert.equal(confirmed.confirmed[0].version, "3.79.5");
  // A page the landing carried that is not in its tree is named, never silently confirmed.
  const missing = confirmLandingVersions({ root, version: "3.79.5", base: "main", pages: ["docs/reports/gone.html"] });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missing, ["docs/reports/gone.html"]);
});

// TWO LANDINGS IN FLIGHT, the shape 3.79.4 and 3.79.5 collided in: both branches are cut from one base, each names the
// number its own landing writes, and each page ends up carrying the release its own tag anchors.
async function twoLandingFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wag-report-inflight-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  configureRepo(root);
  await mkdir(path.join(root, "docs", "reports"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version: "3.79.3" }, null, 2));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: 3.79.3 - the version this landing carries");
  git(root, "tag", "-a", "v3.79.3", "-m", "v3.79.3");

  const landing = async (branch, name, claim, version) => {
    git(root, "checkout", "-q", "-B", branch, "main");
    // THE FOLDER MAY HAVE JUST BEEN REMOVED BY THE CHECKOUT (git drops a directory no file occupies), so it is made
    // again per landing rather than once per fixture.
    await mkdir(path.join(root, "docs", "reports"), { recursive: true });
    await writeFile(path.join(root, "docs", "reports", `${name}.html`), page(claim));
    git(root, "add", "-f", "--", `docs/reports/${name}.html`);
    // The page alone, unless the branch also carries its own bump. The first landing carries one (the number it spends)
    // and the second one takes its number from the base, so their package.json edits never meet in a rebase.
    if (version) {
      await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", version }, null, 2));
      git(root, "add", "-A");
    }
    git(root, "commit", "-q", "-m", `fix: ${name}, the report this landing carries`);
    return `docs/reports/${name}.html`;
  };
  // CUT BEFORE THE OTHER LANDS: both branches see main at 3.79.3.
  const pageA = await landing("a", "page-a", "3.79.4", "3.79.4");
  const pageB = await landing("b", "page-b", "3.79.5", null);
  return {
    root,
    pageA,
    pageB,
    land: async (branch, tag) => {
      git(root, "checkout", "-q", branch);
      // THE SECOND LANDING IS REPLAYED ONTO THE FIRST (the rebase merge the lander uses), so its page sits above the
      // other landing's on the base's first-parent chain.
      git(root, "rebase", "-q", "main");
      git(root, "checkout", "-q", "main");
      git(root, "merge", "-q", "--ff-only", branch);
      git(root, "tag", "-a", tag, "-m", tag, "HEAD");
    },
  };
}

test("two landings in flight: each page names its own release, and neither write nor repair touches the other (row 1694)", async (t) => {
  const { root, pageA, pageB, land } = await twoLandingFixture(t);
  // IN FLIGHT: each landing judges its own page against the number it will write, and nothing else.
  git(root, "checkout", "-q", "a");
  const inA = checkReportVersions({ root, base: "main", landingVersion: "3.79.4" });
  assert.equal(inA.code, 0, inA.findings.map((f) => f.message).join("\n"));
  assert.equal(inA.claims.find((c) => c.path === pageA).landing, true);
  assert.equal(inA.claimed, 1, "branch a carries one page, and it is its own");

  // The first landing lands and tags 3.79.4. The second branch renumbers to 3.79.5 and its page says so.
  await land("a", "v3.79.4");
  git(root, "checkout", "-q", "b");
  const inB = checkReportVersions({ root, base: "main", landingVersion: "3.79.5" });
  assert.equal(inB.code, 0, inB.findings.map((f) => f.message).join("\n"));
  assert.equal(inB.claims.find((c) => c.path === pageB).landing, true);
  assert.equal(inB.claimed, 1);

  // BOTH LANDED: each page names the release whose tag carries its own add commit, and the check agrees with both.
  await land("b", "v3.79.5");
  git(root, "checkout", "-q", "main");
  const read = checkReportVersions({ root, base: "main" });
  assert.equal(read.code, 0, read.findings.map((f) => f.message).join("\n"));
  const claims = new Map(read.claims.map((c) => [c.path, c]));
  assert.equal(claims.get(pageA).claimed, "3.79.4");
  assert.equal(claims.get(pageA).tag, "v3.79.4");
  assert.equal(claims.get(pageB).claimed, "3.79.5");
  assert.equal(claims.get(pageB).tag, "v3.79.5");
  assert.equal(read.inherited.length + read.owned.length, 0, "two landings' pages are two releases, and both are right");

  // THE REPAIR LEAVES BOTH ALONE: each claim is the release that first carried its page, so there is nothing to
  // rewrite - it never applies one release's number to the other release's page.
  const repair = repairLandingVersions({ root, base: "main" });
  assert.deepEqual([...repair.repaired, ...repair.removed], [], "nothing is rewritten");
  assert.deepEqual(repair.agreed.map((a) => `${a.path} ${a.version}`).sort(), [`${pageA} 3.79.4`, `${pageB} 3.79.5`].sort());
  // AND --write REFUSES A PAGE A RELEASE OWNS, by name.
  const write = writeLandingVersions({ root, version: "3.80.0", base: "main", only: [pageA, pageB] });
  assert.deepEqual([...write.changed, ...write.added], []);
  assert.deepEqual(write.kept.map((k) => `${k.path} ${k.version}`).sort(), [`${pageA} 3.79.4`, `${pageB} 3.79.5`].sort());
});

test("a repair gives a page its OWN release, and refuses a number that is correct for another release (row 1694)", async (t) => {
  // 3.47.0 IS A REAL RELEASE that does not carry this page: the honest answer is not "the number is a release, leave
  // it" and not "use the tree's number" - it is the release that first carried THIS page, and the line says so.
  const root = await landedFixture(t, { claim: "3.47.0" });
  const out = repairLandingVersions({ root, base: "HEAD" });
  assert.equal(out.repaired.length, 1);
  assert.equal(out.repaired[0].version, "3.48.0");
  assert.equal(out.repaired[0].claimedRelease, "v3.47.0");
  assert.match(out.repaired[0].why, /^v3\.47\.0 is a release of its own and it does not carry this page, so its number belongs to another page - v3\.48\.0 is the release that first carried this one$/);
  // The page is now the release that carried it, and a second repair has nothing to do.
  assert.match(await readFile(path.join(root, "docs", "reports", "the-report.html"), "utf8"), /content="3\.48\.0"/);
  const again = repairLandingVersions({ root, base: "HEAD" });
  assert.deepEqual([...again.repaired, ...again.removed], []);
  // THE REFUSAL: writing a landing's number over a page a release already carries changes nothing.
  const refused = writeLandingVersions({ root, version: "3.49.0", base: "HEAD", only: ["docs/reports/the-report.html"] });
  assert.deepEqual([...refused.changed, ...refused.added], []);
  assert.deepEqual(refused.kept.map((k) => k.version), ["3.48.0"]);
});
