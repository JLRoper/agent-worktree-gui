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
//   - the CLI exits 1 on a disagreement, because a landing reads an exit code and not a sentence;
//   - this repository's own tree passes, and its folder of pages is really read (a listing that found nothing would
//     pass the last assertion for the wrong reason).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FIELD,
  checkReportVersions,
  landingField,
  parseClaims,
  writeClaim,
  writeLandingVersions,
} from "../tools/report-landing-version.mjs";
import { ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const TOOL = path.join(ROOT, "tools", "report-landing-version.mjs");

const page = (version, extra = "") =>
  `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n${landingField(version)}\n<title>t</title>\n</head><body>\n${extra}\n</body></html>\n`;

const prosePage = (extra) => `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n<title>t</title>\n</head><body>\n${extra}\n</body></html>\n`;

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
  const read = checkReportVersions({ root, base: "HEAD" });
  assert.equal(read.code, 1);
  const finding = read.findings.find((f) => f.kind === "mismatch");
  assert.ok(finding, "a claim of 3.47.0 on a page shipped in v3.48.0 is a mismatch");
  assert.equal(finding.path, "docs/reports/the-report.html");
  assert.equal(finding.claimed, "3.47.0");
  assert.equal(finding.real, "3.48.0");
  assert.equal(finding.tag, "v3.48.0");
  assert.match(finding.message, /claims 3\.47\.0, but the version it landed as is 3\.48\.0 \(the release that carries it, v3\.48\.0 at [0-9a-f]{10}\)/);
});

test("before the merge the real number is package.json's in the tree being judged", async (t) => {
  const root = await landedFixture(t, { claim: "3.48.0" });
  // The bump is on top of the page and the release tag is written after the merge. Drop both, and what is left is a
  // PR head: the page is on the branch, package.json still declares the base's number, and no tag carries the page.
  git(root, "tag", "-d", "v3.48.0");
  git(root, "reset", "-q", "--hard", "HEAD~1");
  const read = checkReportVersions({ root, base: "HEAD~1" });
  assert.equal(read.claims[0].real, "3.47.0", "the tree now declares 3.47.0 and no tag carries the page");
  assert.equal(read.code, 1);
  assert.match(read.findings[0].message, /claims 3\.48\.0, but the version it landed as is 3\.47\.0/);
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

test("the CLI exits 1 on a disagreement and 0 on agreement", async (t) => {
  const wrong = await landedFixture(t, { claim: "3.47.0" });
  let code = 0;
  let out = "";
  try {
    out = execFileSync(process.execPath, [TOOL, "--base", "HEAD"], { cwd: wrong, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    code = e.status;
    out = String(e.stdout || "");
  }
  assert.equal(code, 1);
  assert.match(out, /DISAGREES\s+docs\/reports\/the-report\.html claims 3\.47\.0, landed as 3\.48\.0/);
  assert.match(out, /FAIL - 1 finding/);

  const right = await landedFixture(t, { claim: "3.48.0" });
  const okOut = execFileSync(process.execPath, [TOOL, "--base", "HEAD"], { cwd: right, encoding: "utf8" });
  assert.match(okOut, /PASS/);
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
  assert.match(land, /const claims = checkReportVersions\(\{ root, base: baseRef \}\)/);
  assert.match(land, /writeLandingVersions\(\{ root, version, base: baseRef \}\)/, "the moved number rewrites the field");
  assert.match(land, /moveBranchBump\(\{[\s\S]{0,200}align:/, "the rewrite rides inside the bump commit");

  const gates = await readFile(path.join(ROOT, "tools", "landing-gates.mjs"), "utf8");
  assert.match(gates, /const reportVersions = reportVersionsGate\(\{ root, base \}\)/, "the gate is in the aggregate");
  assert.match(gates, /for \(const gate of \[[^\]]*reportVersions\]\)/, "and its lines are printed in its own block");
});
