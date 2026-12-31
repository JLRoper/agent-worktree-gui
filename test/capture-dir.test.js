// Where a capture goes, asserted. Queue row 1751.
//
// THE DEFECT. Seventeen tools under tools/ resolved their screenshots from their own file - the shape was
// `path.join(TREE, "docs", "reports", "assets", "clarify-reask")` - into the checkout's TRACKED docs tree, so running
// a gate left a tracked PNG modified and `git status --short` named it. No ignore rule can silence that: git's ignore
// rules do not apply to tracked files, so a repo .gitignore, a machine-wide ignore and .git/info/exclude all fail on
// exactly the file that IS tracked. The measured one was docs/reports/assets/clarify-reask/popup-with-reask.png,
// rewritten by a full run of tools/verify-clarify-reask.mjs.
//
// THE RULE this file pins, and the reason it is a test rather than a note in a doc:
//
//   default                  -> <tree>/.captures/<topic>/   (ignored, so a gate pass cannot touch a tracked file)
//   --shot                   -> the tracked path the tool published to, deliberately
//   --shot <dir>             -> that directory
//   --out <dir>, --shots <dir>, --out=<dir> -> that directory (the flags the tools already documented)
//
// The unit half proves the resolution for each flag form. The repo half is what keeps it from rotting back: it reads
// every tool under tools/ and refuses a capture destination that does not come from tools/capture-dir.mjs, so a new
// capture tool has to use the one authority, and a tool that must keep writing a tracked path has to say why in
// KEEPS_TRACKED below.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { SANDBOX, TREE, captureDir, captureLine, isPublished } from "../tools/capture-dir.mjs";

const DOCS = path.join(TREE, "docs");
const topic = "clarify-reask";
const publish = "docs/reports/assets/clarify-reask";

test("a capture's default is the sandbox, and the sandbox is outside the tracked docs tree", () => {
  const dir = captureDir(topic, publish, { argv: [] });
  assert.equal(dir, path.join(TREE, ".captures", topic), "no flag means the sandbox, named by the topic");
  assert.equal(SANDBOX, path.join(TREE, ".captures"), "the sandbox root is <tree>/.captures");
  assert.ok(!dir.startsWith(DOCS + path.sep), `the sandbox is not inside docs/ - that is the whole point: ${dir}`);
  assert.ok(!isPublished(dir), "a sandbox capture is not published");
});

test("the sandbox is gitignored, so a capture cannot appear in git status", () => {
  const ignore = readFileSync(path.join(TREE, ".gitignore"), "utf8");
  assert.match(ignore, /^\/\.captures\/$/m, ".gitignore names /.captures/ - without it the sandbox is untracked noise");
  // The one thing an ignore rule cannot do, stated where somebody will read it before "fixing" this with a broader
  // pattern: the published captures ARE tracked, and no ignore rule reaches a tracked file.
  assert.match(ignore, /do not apply to\s*\n?#?\s*tracked files/, "the .gitignore entry says why tracked files are the case it cannot fix");
});

test("--shot publishes into the tracked path the tool used to write", () => {
  const dir = captureDir(topic, publish, { argv: ["--shot"] });
  assert.equal(dir, path.resolve(TREE, publish), "a bare --shot is the deliberate publish, at the tool's own path");
  assert.ok(isPublished(dir), "and it is published, which the tool's own last line says out loud");
  assert.match(captureLine(dir, publish), /published into the tracked tree/, "a published capture names its cost");
});

test("an explicit directory wins, under every flag the tools already documented", () => {
  const explicit = path.join(TREE, ".captures", "elsewhere");
  for (const argv of [["--shot", explicit], ["--out", explicit], ["--shots", explicit], [`--out=${explicit}`]]) {
    assert.equal(captureDir(topic, publish, { argv }), explicit, `${argv[0]} with a value is the caller's directory`);
  }
});

test("a flag with no value is the publish form, and an unrelated flag is not read", () => {
  assert.equal(
    captureDir(topic, publish, { argv: ["--shot", "--keep"] }),
    path.resolve(TREE, publish),
    "a following flag is not a directory - --shot alone publishes, and --keep stays a flag",
  );
  assert.equal(
    captureDir(topic, publish, { argv: ["--keep", "--quiet"] }),
    path.join(TREE, ".captures", topic),
    "no capture flag at all means the sandbox, whatever else the command line carries",
  );
});

test("the sandbox line tells the reader how to publish, and the published line says the diff is a decision", () => {
  const sandbox = captureLine(path.join(SANDBOX, topic), publish);
  assert.match(sandbox, /\.captures\/clarify-reask/, "it names the capture's own path, repo-relative");
  assert.match(sandbox, /pass --shot to publish into docs\/reports\/assets\/clarify-reask/, "and how to publish it");
  const published = captureLine(path.join(TREE, publish), publish);
  assert.match(published, /published into the tracked tree/, "a published capture is not reported as a sandbox one");
});

// THE TOOLS THAT RESOLVE THROUGH THE ONE AUTHORITY. Every one of these wrote a TRACKED path by default before this
// change; the list is by name so that dropping the helper from one of them fails here rather than quietly returning
// to the defect. It is longer than the row's own seventeen because the same shape was in docs/assets, in bare
// docs/reports folders and in ledger/verify as well - 61 tools, measured by reading every tool that calls screenshot().
const CONVERTED = [
  "capture-assistant-chip", "capture-docked-console", "capture-header-stats", "capture-initiatives-card-controls",
  "capture-initiatives-redesign", "capture-latency-chip", "capture-orphan-group", "capture-turnover-released",
  "capture-turn-pool", "capture-wave-lane-options", "css-split-review", "probe-wave-lane-scaling",
  "verify-approval-summary", "verify-assistant-search-all", "verify-assistant-search-keys",
  "verify-assistant-search-order", "verify-assistant-search-scroll", "verify-block-layer", "verify-board-table-sheet",
  "verify-bugs-page-promote", "verify-bugs-slice", "verify-chart-turnover-cut", "verify-clarify-card-base",
  "verify-clarify-card-caret", "verify-clarify-card-link", "verify-clarify-card-links", "verify-clarify-card-look",
  "verify-clarify-cards", "verify-clarify-expired-card", "verify-clarify-history", "verify-clarify-hotkey",
  "verify-clarify-late-answer", "verify-clarify-links", "verify-clarify-reask", "verify-clarify-reask-line",
  "verify-clarify-shape", "verify-collision-card-fixes", "verify-command-audit", "verify-console-turn-sheet",
  "verify-copy-full-name", "verify-deliver-clarify-marker", "verify-dock-corner", "verify-empty-band",
  "verify-focus-walk", "verify-hot-agent-header", "verify-hot-agent-search", "verify-initiative-links",
  "verify-initiative-note-card", "verify-initiative-notes", "verify-initiatives-search", "verify-initiative-tags",
  "verify-legend", "verify-links-sort", "verify-permissions-history", "verify-prompt-tab", "verify-round-tree-layout",
  "verify-round-tree-names", "verify-search-popover", "verify-skills-search-chord", "verify-turnover-branches",
  "verify-turnover-chart", "verify-two-thread-row", "verify-wave-lane-counts",
];

// THE EXCEPTIONS, and why each one has to keep writing where it writes. An entry is the shape a tool takes when its
// tracked path is not a capture directory: a page a run publishes on purpose, or one named file rather than a folder.
// Nothing is here today - every capture directory under tools/ resolves through capture-dir.mjs - and a tool that
// needs an entry has to say which of those two shapes it is.
const KEEPS_TRACKED = {};

test("the converted tools are real, and every one of them imports the one authority", () => {
  const dir = path.join(TREE, "tools");
  const present = new Set(readdirSync(dir).filter((name) => name.endsWith(".mjs")));
  const missing = CONVERTED.filter((name) => !present.has(`${name}.mjs`));
  assert.deepEqual(missing, [], `CONVERTED names tools that no longer exist: ${missing.join(", ")}`);
  for (const name of CONVERTED) {
    const src = readFileSync(path.join(dir, `${name}.mjs`), "utf8");
    assert.match(src, /from "\.\/capture-dir\.mjs"/, `tools/${name}.mjs must import capture-dir.mjs, not build its own path`);
    assert.match(src, /captureDir\(/, `tools/${name}.mjs must resolve its capture directory through captureDir()`);
  }
  assert.equal(CONVERTED.length, 63, "the converted set is the measured 63: raise this with the tool you converted");
});

// A CALL WITHOUT THE IMPORT IS A REFERENCE ERROR AT THE FIRST CAPTURE, and a tool that is not in the list above would
// not be caught by it: two of this change's own tools called captureDir() from a file that never imported it, which
// node --check cannot see. This is the cheap half that does.
test("every tool that calls captureDir imports it", () => {
  const dir = path.join(TREE, "tools");
  const missing = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".mjs") && n !== "capture-dir.mjs")) {
    const src = readFileSync(path.join(dir, name), "utf8");
    if (!src.includes("captureDir(")) continue;
    if (src.includes('from "./capture-dir.mjs"')) continue;
    missing.push(`tools/${name}`);
  }
  assert.deepEqual(missing, [], `captureDir() is called without importing tools/capture-dir.mjs: ${missing.join(", ")}`);
});

// THE ROT GATE. A capture tool's destination is whatever line builds it - OUT, OUTDIR, SHOT, SHOTS, SHOT_DIR,
// shotsDir, outDir, out, shotDir - and the defect was that such a line could name a TRACKED path directly. This reads
// every tool that screenshots and refuses one, so the next capture tool cannot reintroduce the dirty tree without
// failing here. The roots are the tracked trees a capture tool has been found writing into: docs/ and ledger/.
const DESTINATION = /^\s*(?:const|let|var)\s+(?:OUT|OUTDIR|OUT_DIR|SHOT|SHOTS|SHOT_DIR|SHOTS_DIR|shots|shotsDir|shotDir|outDir|out)\b/m;
const TRACKED_ROOTS = ["docs", "ledger"];

test("no capture tool outside the exception list builds a tracked destination by hand", () => {
  const dir = path.join(TREE, "tools");
  const offenders = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".mjs")).sort()) {
    const src = readFileSync(path.join(dir, name), "utf8");
    if (!src.includes("screenshot(")) continue;
    for (const [index, line] of src.split("\n").entries()) {
      if (!DESTINATION.test(line)) continue;
      if (!TRACKED_ROOTS.some((root) => line.includes(root))) continue;
      if (line.includes("captureDir(")) continue;
      if (Object.hasOwn(KEEPS_TRACKED, `tools/${name}`)) continue;
      offenders.push(`tools/${name}:${index + 1}: ${line.trim()}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `a capture writes into a tracked tree by default - resolve it through captureDir(topic, publish) from ` +
      `tools/capture-dir.mjs, or record the exception in KEEPS_TRACKED with its reason:\n${offenders.join("\n")}`,
  );
});

test("every recorded exception names a real tool and says why", () => {
  for (const [file, reason] of Object.entries(KEEPS_TRACKED)) {
    assert.ok(readFileSync(path.join(TREE, file), "utf8").length > 0, `${file} is a real tool`);
    assert.ok(typeof reason === "string" && reason.length > 40, `${file} must say why it keeps its tracked path`);
  }
});
