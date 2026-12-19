// The two gates a landing meets before it selects a test file (row 1280).
//
// WHY THIS FILE EXISTS. Both checks were right and neither ran where a landing looks. The css-split origin half was
// reachable only from `npm run verify:css-split`, and the absolute-paths gate only from .githooks/pre-push - so a
// receipt-less rule edit sat red on main until a later row happened to run the gate, and two records row 1273 landed
// unrecorded refused every push until the row after it allowlisted them. tools/landing-gates.mjs is the wiring:
// `npm run test:changed` runs both, whatever the diff selects.
//
// WHAT IT PINS:
//   - this repository's own tree passes both, so the wiring is not a red on the tree that carries it;
//   - an absolute path with no ALLOW entry is REFUSED, and the refusal names the file, the line and the exact entry to
//     add - on a fixture, so the count in the entry is the fixture's and not this repo's;
//   - a file that grew past its recorded count is refused with its NEW total, which is the count the allowlist means;
//   - a tree that cannot resolve the css-split base says SKIPPED with the reason instead of passing silently;
//   - tools/test-changed.mjs runs landingGates BEFORE it selects a test, and the hook still runs the same tool.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ALLOW_FILE } from "../tools/absolute-paths.mjs";
import { absolutePathsGate, cssOriginGate, landingGates } from "../tools/landing-gates.mjs";
import { ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

// The fixture's path, declared once. The gate under test refuses a drive-letter path, so a fixture has to hold one;
// this literal is the only one in this file, and it is recorded in tools/absolute-paths.allow with its reason. A
// second literal would be refused by the same gate on the commit that adds it, which is the rule this file proves.
const FIXTURE = "C:/Users/roper/AppData/Local/Temp/wag/landing-gates/x.html";
const FIXTURE_TWO = FIXTURE.replace("x.html", "y.log");

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-landing-gates-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const repo = path.join(root, "repo");
  await mkdir(repo, { recursive: true });
  git(root, "init", "-q", "-b", "main", repo);
  configureRepo(repo);
  return repo;
}

async function commit(repo, files) {
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(repo, name)), { recursive: true });
    await writeFile(path.join(repo, name), body, "utf8");
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "fixture");
}

test("this repository's tree passes both gates - the wiring is not a red on the tree that carries it", () => {
  const gates = landingGates({ root: ROOT });
  assert.equal(gates.absolutePaths.ok, true, gates.absolutePaths.lines.join("\n"));
  assert.match(gates.absolutePaths.summary, /^absolute-paths: clean - \d+ tracked files, \d+ paths in \d+ allowlisted files, none new$/, gates.absolutePaths.summary);
  assert.equal(gates.cssOrigin.ok, true, gates.cssOrigin.lines.join("\n"));
  assert.match(gates.cssOrigin.summary, /^css-split origin: (green - \d+ sheets|SKIPPED - )/, gates.cssOrigin.summary);
  assert.equal(gates.ok, true, gates.lines.join("\n"));
});

test("an absolute path with no ALLOW entry is refused, naming the file, the line and the exact entry to add", async (t) => {
  const repo = await fixture(t);
  await commit(repo, {
    "docs/landing.md": ["# a landing note", "", `the report is at ${FIXTURE}`, ""].join("\n"),
    "README.md": "fixture\n",
  });

  const refused = absolutePathsGate({ root: repo });
  assert.equal(refused.ok, false, "an unrecorded path must refuse the gate");
  const text = refused.lines.join("\n");
  assert.match(text, /absolute-paths: refused/, text);
  assert.match(text, /docs\/landing\.md:3\b/, `the refusal names the file and the line\n${text}`);
  // The exact entry, at the fixture's own count, with the reason slot the reader fills: that is the fix the row asks
  // the message to name.
  assert.match(text, /add to tools\/absolute-paths\.allow:/, `the refusal says where the record goes\n${text}`);
  assert.match(text, /^ {4}docs\/landing\.md \| 1 \| <say why this path is there.*>$/m, `the refusal names the entry to add\n${text}`);

  // Recording it - the count and a reason, in the allowlist the commit carries - turns the same tree green.
  await mkdir(path.dirname(path.join(repo, ALLOW_FILE)), { recursive: true });
  await writeFile(path.join(repo, ALLOW_FILE), "docs/landing.md | 1 | the fixture's landing note records where its report sat\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: record the fixture path");
  const allowed = absolutePathsGate({ root: repo });
  assert.equal(allowed.ok, true, allowed.lines.join("\n"));
  assert.match(allowed.summary, /absolute-paths: clean/);
});

test("a file over its recorded count is refused with its NEW total, which is the count the allowlist means", async (t) => {
  const repo = await fixture(t);
  await commit(repo, {
    "docs/landing.md": `the report is at ${FIXTURE}\n`,
    [ALLOW_FILE]: "docs/landing.md | 1 | the fixture's landing note records where its report sat\n",
  });
  // One more path in a file recorded with one: a frozen record cannot quietly grow a newer one.
  await writeFile(
    path.join(repo, "docs/landing.md"),
    `the report is at ${FIXTURE}\nand the log at ${FIXTURE_TWO}\n`,
    "utf8",
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "docs: one more record in the allowed file");

  const refused = absolutePathsGate({ root: repo });
  assert.equal(refused.ok, false, "a grown file must refuse the gate");
  const text = refused.lines.join("\n");
  assert.match(text, /docs\/landing\.md:2\b/, `the refusal names the new line\n${text}`);
  assert.match(text, /2 paths, 1 recorded/, `the refusal names the count it recorded\n${text}`);
  assert.match(text, /raise its count in tools\/absolute-paths\.allow:/, text);
  assert.match(text, /^ {4}docs\/landing\.md \| 2 \| /m, `the entry carries the file's NEW total\n${text}`);
});

test("a tree with no css-split base says SKIPPED, with the reason, rather than passing silently", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "no sheets, no history\n" });
  const gate = cssOriginGate({ root: repo });
  assert.equal(gate.ok, true, "a gate that cannot see its base does not refuse the landing");
  assert.ok(gate.skipped, "and it must say why, rather than report a pass it did not run");
  assert.match(gate.summary, /^css-split origin: SKIPPED - /, gate.summary);
  assert.match(gate.skipped, /public\/style\.css/, `the reason names the file it could not find\n${gate.skipped}`);
});

test("test:changed runs both gates before it selects a test file, and the pre-push hook runs the same tool", async () => {
  const source = await readFile(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /import \{ landingGates \} from "\.\/landing-gates\.mjs"/, "test:changed takes the one landing-gates module");
  const call = source.indexOf("landingGates({ root })");
  const select = source.indexOf("selectTests({");
  assert.ok(call > 0, "test:changed calls the gates");
  assert.ok(select > 0, "test:changed selects a set");
  assert.ok(call < select, "the gates run BEFORE a test file is selected: a receipt-less edit is not the selection's business");
  assert.match(source, /process\.exit\(1\)/, "a refused gate stops the run");

  const hook = await readFile(path.join(ROOT, ".githooks", "pre-push"), "utf8");
  assert.match(hook, /tools\/absolute-paths\.mjs" --rev "\$sha"/, "the hook judges the commit being pushed with the same tool");
  const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  assert.match(pkg.scripts["verify:landing-gates"] || "", /node tools\/landing-gates\.mjs/, "the gates have a verify:<surface> of their own");
  assert.match(pkg.scripts["test:changed"] || "", /tools\/test-changed\.mjs/, "and test:changed is still the landing's command");
});

test("the command line answers both ways, so a reader can run the gate on its own", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "clean\n" });
  const clean = spawnSync(process.execPath, [path.join(ROOT, "tools", "landing-gates.mjs")], { cwd: repo, encoding: "utf8", windowsHide: true });
  assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
  assert.match(clean.stdout, /landing gates: PASS/, clean.stdout);

  await writeFile(path.join(repo, "docs.md"), `the shots are in ${FIXTURE}\n`, "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "docs: a path nobody can open");
  const refused = spawnSync(process.execPath, [path.join(ROOT, "tools", "landing-gates.mjs")], { cwd: repo, encoding: "utf8", windowsHide: true });
  assert.equal(refused.status, 1, `${refused.stdout}${refused.stderr}`);
  assert.match(`${refused.stdout}${refused.stderr}`, /landing gates: REFUSED/, "the refusal is named on the command line too");
  assert.match(`${refused.stdout}${refused.stderr}`, /docs\.md:1\b/, "and it names the file and line");
});
