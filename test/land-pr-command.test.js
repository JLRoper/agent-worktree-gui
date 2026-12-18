// The npm route to a landing must never be able to answer "success" for a run that landed nothing (row 1082).
//
// What happened: `npm run land:pr -- 1374` printed nothing and merged nothing, and the same PR landed at once when
// `node tools/land-pr.mjs 1374` was run by hand. The npm script was the bare tool, so the npm route's answer was
// the tool's answer and nothing more - a run that was lost before the tool's own main() (an entry guard that
// matched nothing, a module that exited without a word) exited 0 and read as a no-op that had done its job.
//
// The argument was never the problem, and this file does not pin a handoff that already works: `npm run land:pr --
// 7` hands `7` to node intact, with and without the `--` (measured on npm 11.16.0 and 12.2.2, and the sandbox
// landing in test/land-pr-repo.test.js runs the whole route through npm). What it pins is the VERDICT: the route
// reads the pull request back after the tool has run, and a route that did not land a PR cannot exit 0.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { invokedAsScript, npmRouteVerdict } from "../tools/land-pr-command.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMMAND = path.join(ROOT, "tools", "land-pr-command.mjs");

const view = (over = {}) => ({
  number: 7,
  state: "OPEN",
  merged: false,
  mergeCommit: null,
  base: "main",
  head: "feature",
  ...over,
});

test("the npm script is the route with a verdict, not the bare tool", () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["land:pr"], "node tools/land-pr-command.mjs");
  // The route the wrapper runs is still the tool: one grammar, one landing, one render.
  assert.ok(readFileSync(COMMAND, "utf8").includes('path.join(HERE, "land-pr.mjs")'));
});

test("a run that exited 0 and merged nothing is refused, naming the PR and its state", () => {
  const v = npmRouteVerdict({ toolExit: 0, toolSaid: 0, pr: view() });
  assert.equal(v.code, 1, "a landing route must not exit 0 on an unmerged PR");
  assert.match(v.line, /the landing exited 0, but PR #7 reads OPEN, not MERGED/);
  assert.match(v.line, /nothing was landed/);
});

test("a run whose PR cannot be read back is not called a success either", () => {
  const v = npmRouteVerdict({ toolExit: 0, toolSaid: 0, readError: "gh: not logged in" });
  assert.equal(v.code, 1);
  assert.match(v.line, /could not be read back - gh: not logged in/);
  assert.match(v.line, /will not report success/);
});

test("a landed PR is answered with the merge, and exit 0", () => {
  const v = npmRouteVerdict({ toolExit: 0, toolSaid: 400, pr: view({ state: "MERGED", merged: true, mergeCommit: "abc1234def" }) });
  assert.equal(v.code, 0);
  assert.match(v.line, /the npm route landed - PR #7 is MERGED at abc1234/);
});

test("a tool that refused keeps its own code, and its own line is the reason", () => {
  const spoke = npmRouteVerdict({ toolExit: 1, toolSaid: 120, pr: view() });
  assert.equal(spoke.code, 1);
  assert.equal(spoke.line, null, "the tool already named the refusal");

  // Silence with a non-zero code is the other half of the defect: nothing to act on, and nothing to read.
  const silent = npmRouteVerdict({ toolExit: 1, toolSaid: 0, pr: view() });
  assert.equal(silent.code, 1);
  assert.match(silent.line, /the landing exited 1 and printed nothing/);
});

test("--check and --help are not landings, and say so instead of reading as one", () => {
  const judge = npmRouteVerdict({ toolExit: 0, toolSaid: 200, judge: true, pr: view({ state: "MERGED", merged: true }) });
  assert.equal(judge.code, 0);
  assert.match(judge.line, /--check judges only - PR #7 reads MERGED, and this route merged nothing/);

  const judgeRefused = npmRouteVerdict({ toolExit: 1, toolSaid: 200, judge: true, pr: view() });
  assert.equal(judgeRefused.code, 1, "a refused --check is still a refusal");

  const help = npmRouteVerdict({ toolExit: 0, toolSaid: 900, help: true });
  assert.equal(help.code, 0);
  assert.equal(help.line, null, "usage is not a landing and needs no verdict");
});

test("the entry-point test answers identity, not spelling", () => {
  assert.equal(invokedAsScript(COMMAND), true);
  assert.equal(invokedAsScript(path.join(ROOT, "tools", "land-pr.mjs")), false);
  assert.equal(invokedAsScript(undefined), false);
  if (process.platform === "win32") {
    // The silent no-op: a run started by a path spelled in another case executed none of the file and exited 0.
    assert.equal(invokedAsScript(COMMAND.toUpperCase()), true);
  }
});

// The failure shape end to end, with no repository and no host: the route's own tool is a stand-in that exits 0
// and says nothing, and the stand-in gh answers that the pull request is still OPEN. This is the row's report -
// printed nothing, merged nothing, exit 0 - and the route must now refuse it in words.
//
// The stand-in RE-EXPORTS the real tool (the route imports its argument grammar and its reader from it, and a
// stand-in that dropped them would only test a copy of the route), then does the lost run: nothing printed, 0.
function routeBox(toolBody, view) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-land-pr-route-"));
  mkdirSync(path.join(dir, "tools"), { recursive: true });
  copyFileSync(COMMAND, path.join(dir, "tools", "land-pr-command.mjs"));
  writeFileSync(
    path.join(dir, "tools", "land-pr.mjs"),
    `export * from ${JSON.stringify(pathToFileURL(path.join(ROOT, "tools", "land-pr.mjs")).href)};
import { fileURLToPath } from "node:url";
import pathOf from "node:path";
// Only when this stand-in is the run, never when the route imports it for its argument grammar and reader.
if (process.argv[1] && pathOf.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
${toolBody}
}
`,
    "utf8",
  );
  writeFileSync(
    path.join(dir, "fake-gh.mjs"),
    [
      'const argv = process.argv.slice(2);',
      'if (argv[0] === "pr" && argv[1] === "view") {',
      `  console.log(JSON.stringify(${JSON.stringify({ baseRefName: "main", headRefName: "feature", headRefOid: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", ...view })}));`,
      "  process.exit(0);",
      "}",
      'console.error("fake gh: unsupported " + argv.join(" "));',
      "process.exit(2);",
      "",
    ].join("\n"),
    "utf8",
  );
  return dir;
}

function runRoute(dir, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, "tools", "land-pr-command.mjs"), ...args], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("close", (status) => resolve({ status, text: `${out}${err}` }));
  });
}

test("the route refuses the silent no-op: exit 0 from the tool, PR still OPEN, exit 1 and a named refusal", async () => {
  const dir = routeBox("// the run is lost here: no plan, no output, exit 0\nprocess.exit(0);\n", { number: 7, state: "OPEN", mergeCommit: null });
  try {
    const r = await runRoute(dir, ["7", "--gh-script", path.join(dir, "fake-gh.mjs")]);
    assert.equal(r.status, 1, r.text);
    assert.match(r.text, /PR #7 reads OPEN, not MERGED/);
    assert.match(r.text, /nothing was landed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the route lands when its tool does: the PR reads MERGED and the answer is the merge", async () => {
  // A stand-in that answers the way the real tool does after a landing, with its own line; the stand-in gh then
  // reports the PR MERGED to the route's read-back.
  const dir = routeBox('console.log("land-pr: merged - PR #7 is MERGED at abc1234");\nprocess.exit(0);\n', {
    number: 7,
    state: "MERGED",
    mergeCommit: { oid: "abc1234def5678" },
  });
  try {
    const r = await runRoute(dir, ["7", "--gh-script", path.join(dir, "fake-gh.mjs")]);
    assert.equal(r.status, 0, r.text);
    assert.match(r.text, /the npm route landed - PR #7 is MERGED at abc1234/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
