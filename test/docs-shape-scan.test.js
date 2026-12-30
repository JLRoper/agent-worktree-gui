// The two shapes that make the model provider's content filter refuse a request, and the
// rewrite that clears them. Four merges died on that refusal before this scanner existed,
// and each death cost a fresh session, so the shapes are pinned here as a gate: a rule that
// stops reporting one of them, or a scrub that leaves a hit behind, fails this file rather
// than waiting for the next merge to find it.
//
// Every sample is built at run time. A literal hit in this file would be a hit in the tree
// the scanner reports on, which is the defect the scanner exists to find.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findShapes, generatedDataRule, maskLine, scanFile } from "../tools/docs-shape-scan.mjs";
import { scrubText } from "../tools/docs-shape-scrub.mjs";

const SCANNER = fileURLToPath(new URL("../tools/docs-shape-scan.mjs", import.meta.url));

/** The at-sign, never written as one so this file holds no address-shaped string. */
const AT = String.fromCharCode(64);
const address = (local, domain) => `${local}${AT}${domain}`;
/** Eleven digits, assembled so the digits are not a run in this source. */
const longDigits = (...parts) => parts.join("");
const hex = (parts) => parts.join("");

test("an address-shaped token is reported once, at its line and column", () => {
  const text = `first line\ncontact ${address("someone", "example.com")} for access\n`;
  const hits = findShapes(text, "sample.md");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "address");
  assert.equal(hits[0].line, 2);
  assert.equal(hits[0].column, 9);
});

test("a run of eleven digits is a hit and ten is not", () => {
  assert.equal(findShapes(longDigits("1234", "5678", "901"), "t").length, 1, "eleven digits");
  assert.equal(findShapes(longDigits("1234", "5678", "90"), "t").length, 0, "ten digits");
  assert.equal(findShapes(longDigits("1234", "5678", "901", "2"), "t").length, 1, "twelve digits");
});

test("digits broken by a separator are not a run", () => {
  assert.equal(findShapes(longDigits("1234", "5678", "901").split("").join("-"), "t").length, 0);
});

test("a digit run inside a hex id is the id, not a naked number", () => {
  const run = longDigits("1234", "5678", "901");
  assert.equal(findShapes(hex([run, "f"]), "t").length, 0, "a twelve character commit id");
  assert.equal(findShapes(hex(["a", run]), "t").length, 0, "hex letters before the run");
  assert.equal(findShapes(run, "t").length, 1, "the same digits standing alone");
  assert.equal(findShapes(`${run}z`, "t").length, 1, "a non hex letter does not shield the run");
  assert.equal(findShapes(run, "t")[0].kind, "digits", "the standalone run keeps its kind");
});

test("an asset scale marker is not an address", () => {
  assert.equal(findShapes(`shot${AT}2x.png`, "t").length, 0);
});

test("the masked form of a hit holds no hit, so a printed line is safe", () => {
  const line = `write to ${address("someone", "example.com")} or call ${longDigits("1555", "1234", "5678")}`;
  assert.equal(findShapes(maskLine(line), "t").length, 0);
});

test("a file scan reports lines, and the report carries no matched text", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-"));
  try {
    const file = path.join(dir, "page.html");
    const body = [
      `<p>${address("someone", "example.com")}</p>`,
      "<p>nothing to report on this line</p>",
      `<p>${longDigits("1234", "5678", "901")}</p>`,
    ].join("\n");
    await writeFile(file, `${body}\n`, "utf8");
    const hits = scanFile(file);
    assert.deepEqual(
      hits.map((hit) => [hit.line, hit.kind]),
      [
        [1, "address"],
        [3, "digits"],
      ],
      "both shapes, by line",
    );
    const serialised = JSON.stringify(hits);
    assert.ok(!serialised.includes(address("someone", "example.com")), "no address in the report");
    assert.ok(!serialised.includes(longDigits("1234", "5678", "901")), "no digit run in the report");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a long decimal fraction is rounded, and the line keeps its meaning", () => {
  const fraction = longDigits("1234", "5678", "9012", "3456", "78");
  const { text, remaining } = scrubText(`  "share": 0.${fraction},`, "sample.json");
  assert.equal(remaining.length, 0, "no shape survives");
  assert.match(text, /"share": 0\.123457,/, "six places, rounded from the seventh");
});

test("a digest is grouped in eights and the groups recover the original", () => {
  const digest = hex(["d2738e56", "64b00a0d", "93b19d3e", "67841858", "68532701", "56"]);
  const { text, remaining } = scrubText(`sha256 ${digest}`, "sample.html");
  assert.equal(remaining.length, 0);
  const shown = text.trim().split(" ").at(-1);
  assert.match(shown, /^[0-9a-f]{8}(-[0-9a-f]{8})*-[0-9a-f]{1,8}$/, "eight-character groups, hyphen joined");
  assert.equal(shown.split("-").join(""), digest, "nothing dropped");
});

test("an address becomes the word at, with the user and the host legible", () => {
  const { text, remaining } = scrubText(`clone over ssh as ${address("git", "host.example.com")}`, "sample.md");
  assert.equal(remaining.length, 0);
  assert.match(text, /ssh as git at host\.example\.com$/);
});

/**
 * The generated-data rule: a JSON report a tool writes is fields, not prose, so
 * it is named as not judged and never counted. The scan still bites on the page
 * beside it, which is what a rule that only made the gate quiet would not do.
 */
test("a generated JSON report is not judged while the page beside it is", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-generated-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    const assets = path.join(dir, "docs", "assets");
    await mkdir(reports, { recursive: true });
    await mkdir(assets, { recursive: true });
    // A value long enough to be read as a credential value when it is prose.
    const value = longDigits("1234", "5678", "9012", "3456");
    const record = `{\n  "token": "${value}"\n}\n`;
    await writeFile(path.join(reports, "data.json"), record, "utf8");
    await writeFile(path.join(reports, "page.html"), `<p>token: "${value}"</p>\n`, "utf8");
    // The same record outside docs/reports is a page the scan still judges.
    await writeFile(path.join(assets, "data.json"), record, "utf8");

    const run = spawnSync(process.execPath, [SCANNER, "docs", "--no-baseline", "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 1, "the pages beside the report still fail the gate");
    assert.match(run.stdout, /docs\/reports\/data\.json  not judged  report-json  /, "the skip is printed with its rule");
    assert.match(run.stdout, /docs\/reports\/page\.html  address 0  digit-run 1  credential 1  justified 0  new 2/);
    assert.match(run.stdout, /docs\/assets\/data\.json  address 0  digit-run 1  credential 1  justified 0  new 2/);
    assert.match(run.stdout, /\(2 judged, 1 not judged as generated data\)/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a .json under docs/reports that does not parse is judged like any page", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-badjson-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    await mkdir(reports, { recursive: true });
    const value = longDigits("1234", "5678", "9012", "3456");
    // A half-written report: the parse guard is what keeps it in the scan.
    await writeFile(path.join(reports, "half.json"), `{"token": "${value}"\n`, "utf8");
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--no-baseline", "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 1);
    // Both shapes: the value is long enough to be a credential and a digit run.
    assert.match(run.stdout, /docs\/reports\/half\.json  address 0  digit-run 1  credential 1  justified 0  new 2/);
    assert.doesNotMatch(run.stdout, /half\.json  not judged/, "the parse guard keeps a broken report in the scan");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the generated-data rule carries the reason it applies, and no path outside docs/reports", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-rule-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    const assets = path.join(dir, "docs", "assets");
    const evidence = path.join(reports, "assets", "brain-three-position");
    await mkdir(reports, { recursive: true });
    await mkdir(assets, { recursive: true });
    await mkdir(evidence, { recursive: true });
    await writeFile(path.join(reports, "data.json"), "{}\n", "utf8");
    await writeFile(path.join(assets, "data.json"), "{}\n", "utf8");
    await writeFile(path.join(evidence, "results.json"), "{}\n", "utf8");
    const rule = generatedDataRule(path.join(reports, "data.json"));
    assert.equal(rule?.id, "report-json");
    assert.match(rule.reason, /machine-generated data/, "the rule records why it exempts");
    // A report's evidence folder is written by the same kind of tool as the report
    // itself, so the depth in the path was never what made the rule right: the
    // thinking-stream gate's results.json sits two directories down and was judged
    // for 66 epoch-millisecond stamps (queue row 1418).
    assert.equal(generatedDataRule(path.join(evidence, "results.json"))?.id, "report-json", "a nested evidence record is not judged either");
    assert.equal(generatedDataRule(path.join(assets, "data.json")), null, "another docs directory is judged");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a nested JSON record under docs/reports that does not parse is still judged", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-nested-bad-"));
  try {
    const evidence = path.join(dir, "docs", "reports", "assets", "capture");
    await mkdir(evidence, { recursive: true });
    const value = longDigits("1234", "5678", "9012", "3456");
    // The same half-written report, one directory deeper: the parse guard is the rule, not the path alone.
    await writeFile(path.join(evidence, "results.json"), `{"token": "${value}"\n`, "utf8");
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--no-baseline", "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /docs\/reports\/assets\/capture\/results\.json  address 0  digit-run 1  credential 1  justified 0  new 2/);
    assert.doesNotMatch(run.stdout, /results\.json  not judged/, "a broken record at depth is still scanned");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * THE GATE'S DELTA, WHICH IS THE WHOLE POINT OF THE BASELINE (row 1669). A hit
 * the baseline explains is INHERITED and says so; a hit it does not explain is
 * NEW, and one new hit reads as one - not as the standing set plus one. The
 * case that matters most is the third test here: a page whose line already
 * carries two standing hits, with a third added to the same line, still reports
 * one new hit, because the pool gives one entry per hit and never shields an
 * extra one behind a neighbouring entry.
 */
async function writeBaselineFixture(dir, entries) {
  await writeFile(
    path.join(dir, "baseline.json"),
    `${JSON.stringify({ version: 1, note: "fixture", entries }, null, 2)}\n`,
    "utf8",
  );
}

const DIGITS_REASON = "a measured epoch stamp in a frozen report page: the evidence the page exists to carry";

test("a hit the baseline explains is reported as inherited, and the gate passes", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-inherited-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    await mkdir(reports, { recursive: true });
    const wide = longDigits("1798", "560110487");
    await writeFile(path.join(reports, "page.html"), `<p>failed by 1 ms: <code>${wide}</code> against <code>${wide}</code></p>\n`, "utf8");
    await writeBaselineFixture(dir, [
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
    ]);
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--check", "--baseline", "baseline.json", "--inherited"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, "two standing hits are not a failure");
    assert.match(run.stdout, /docs\/reports\/page\.html  address 0  digit-run 2  credential 0  justified 2 \(inherited\)  new 0/);
    assert.match(run.stdout, /  inherited line 1  digit-run  13 digits  col \d+  a measured epoch stamp/);
    assert.match(run.stdout, /2 hits in 1 file are inherited from baseline\.json - nothing fails the gate/);
    assert.doesNotMatch(run.stdout, /  line 1  digit-run/, "an inherited hit is never printed as a new one");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("one added hit is reported as exactly one new hit, with the inherited ones named", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-delta-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    await mkdir(reports, { recursive: true });
    const wide = longDigits("1798", "560110487");
    await writeFile(path.join(reports, "page.html"), `<p><code>${wide}</code> against <code>${wide}</code></p>\n`, "utf8");
    await writeBaselineFixture(dir, [
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
    ]);
    // The landing's own change: one more page, one more naked run.
    await writeFile(path.join(reports, "new.html"), `<p>stamp ${wide}</p>\n`, "utf8");
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--check", "--baseline", "baseline.json"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 1, "the new hit fails the gate");
    assert.match(run.stdout, /docs\/reports\/new\.html  address 0  digit-run 1  credential 0  justified 0  new 1/);
    assert.match(run.stdout, /docs\/reports\/page\.html  address 0  digit-run 2  credential 0  justified 2 \(inherited\)  new 0/);
    assert.match(run.stdout, /2 hits in 1 file are inherited from baseline\.json - they were on the base before this tree, and only the 1 new hit above fails the gate/);
    // The standing file is named as inherited on its own count line, and the run
    // that is red prints the reason for them only when they share a file with a
    // new hit (the case the next test pins) or when --inherited asks for it.
    assert.doesNotMatch(run.stdout, /  inherited line/, "no reason lines for a file with nothing new");
    const newLines = run.stdout.split("\n").filter((line) => /^ {2}line \d+ {2}digit-run/.test(line));
    assert.equal(newLines.length, 1, "exactly one new hit is detailed");
    assert.match(newLines[0], /^ {2}line 1 {2}digit-run/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a hit added to a line the baseline already covers is still new", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-same-line-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    await mkdir(reports, { recursive: true });
    const wide = longDigits("1798", "560110487");
    const narrow = longDigits("1798", "560110489");
    await writeFile(path.join(reports, "page.html"), `<p><code>${wide}</code> <code>${wide}</code> <code>${narrow}</code></p>\n`, "utf8");
    await writeBaselineFixture(dir, [
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
    ]);
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--check", "--baseline", "baseline.json"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 1, "the third run on a covered line has no entry of its own");
    assert.match(run.stdout, /justified 2 \(inherited\)  new 1/, "two entries justify two hits, not three");
    assert.equal(run.stdout.split("\n").filter((line) => /^ {2}line \d+ {2}digit-run/.test(line)).length, 1);
    // A mixed file is the one place the two kinds sit side by side, so the reason
    // for each inherited hit is printed beside the new one.
    assert.equal(run.stdout.split("\n").filter((line) => /^ {2}inherited line 1 {2}digit-run/.test(line)).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a baseline entry whose line no longer holds its shape is reported stale and does not fail the gate", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-stale-"));
  try {
    const reports = path.join(dir, "docs", "reports");
    await mkdir(reports, { recursive: true });
    const wide = longDigits("1798", "560110487");
    await writeFile(path.join(reports, "page.html"), `<p>no stamp on this line</p>\n<p>${wide}</p>\n`, "utf8");
    await writeBaselineFixture(dir, [
      { path: "docs/reports/page.html", line: 1, shape: "digits", reason: DIGITS_REASON },
      { path: "docs/reports/page.html", line: 2, shape: "digits", reason: DIGITS_REASON },
    ]);
    const run = spawnSync(process.execPath, [SCANNER, "docs", "--check", "--baseline", "baseline.json"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, "a stale entry is a pruning note, not a red gate");
    assert.match(run.stdout, /stale baseline entries \(1\): the line no longer holds that shape\n  docs\/reports\/page\.html:1  digits/);
    assert.match(run.stdout, /0 new, 1 stale/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
