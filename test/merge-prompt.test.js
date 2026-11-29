// The merging agent's script, asserted where the two rules that shape main's history live in it.
//
// Both are about what a landing leaves behind, not about how a conflict is resolved:
//   - a one-commit branch fast-forwards (or rebases and fast-forwards). A merge commit around one commit says nothing
//     the commit did not, and the old text offered that route whenever `git log --merges -5` was non-empty - which the
//     merges this panel's own landings had just made always were, so the exception fed itself.
//   - a harness and its report travel inside the change's commit, not as a stacked "add harness" commit.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mergePrompt } from "../lib/merge-prompt.js";
import { ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const base = {
  project: "agent-worktree-gui",
  worktree: "C:/repo/.worktrees/lane",
  root: "C:/repo",
  branch: "wtgui/lane",
  base: "main",
  remote: "origin",
  baseRef: "origin/main",
};

test("a one-commit branch is told to rebase and fast-forward, and has no merge-commit route", () => {
  const prompt = mergePrompt({ ...base, ahead: 1, commits: ["1111111 the change"] });
  assert.match(prompt, /Fast-forward first/);
  assert.match(prompt, /this branch carries ONE commit, so there is no merge-commit route here/);
  assert.match(prompt, /the rebase in \(a\) is the whole\s+answer/);
  assert.doesNotMatch(prompt, /--no-edit/, "the merge-commit command is not in front of the agent for one commit");
  assert.doesNotMatch(prompt, /more than one commit/);
});

test("a multi-commit branch may take the merge route, but only when the repo keeps merge commits", () => {
  const prompt = mergePrompt({ ...base, ahead: 3, commits: ["1111111 one", "2222222 two", "3333333 three"] });
  assert.match(prompt, /only if this repo keeps merge commits/);
  assert.match(prompt, /git log --merges -5/);
  assert.match(prompt, /merges this\s+panel's own landings made are not a policy/);
  assert.match(prompt, /git merge --no-edit wtgui\/lane/);
  assert.doesNotMatch(prompt, /carries ONE commit/);
});

test("the harness travels in the change's own commit", () => {
  const prompt = mergePrompt({ ...base, ahead: 1 });
  assert.match(prompt, /PHASE 1C - what belongs in a commit on this branch/);
  assert.match(prompt, /A verification harness, its screenshots and its report are part of the change they measure/);
  assert.match(prompt, /not a separate "add harness" or "add report" commit stacked on top/);
});

test("the landing is a tool call: no test discovery, no browser run, and the row's gate is not repeated", () => {
  const prompt = mergePrompt({ ...base, ahead: 1, commits: ["1111111 the change"] });
  assert.match(prompt, /PHASE 3 - LAND IT: a landing is a TOOL CALL, NOT AN INVESTIGATION/);
  assert.match(prompt, /The row that produced this branch already ran its gate\. Do not run tests here\./);
  // The discovery-and-run paragraph and the browser harness are gone: a landing that starts a suite has spent the
  // row's clock twice, and the row is where the gate ran.
  assert.doesNotMatch(prompt, /Discover the commands, do not invent them/, "the discovery paragraph is gone");
  assert.doesNotMatch(prompt, /Run, and record the real result of each/, "the run list is gone");
  assert.doesNotMatch(prompt, /PLAYWRIGHT - on its own port/, "the landing starts no browser");
  assert.doesNotMatch(prompt, /--rebase --admin/, "the landing no longer offers a rebase merge");
  assert.doesNotMatch(prompt, /\.githooks\/pre-push refuses a base push whose changelog is stale/, "the old PHASE 4 render paragraph is gone");
  assert.match(prompt, /Never push when either tree is dirty, and never push main with a bare "git push"/);
});

test("PHASE 3 is the ten-command landing, in the order the reader asked for", () => {
  const prompt = mergePrompt({ ...base, ahead: 3, commits: ["1111111 one", "2222222 two", "3333333 three"] });
  // Read with the line breaks flattened, so a re-wrap of the same clause is not a failure; a different clause is.
  const flat = prompt.replace(/\s+/g, " ");
  const at = (s) => flat.indexOf(s);
  const steps = [
    "1. git fetch --prune origin",
    "2. git merge origin/main",
    "3. node tools/version.mjs apply <patch|minor|major> --no-claim",
    "4. git push origin wtgui/lane refs/tags/v<version>",
    "5. gh pr create --head wtgui/lane --base main --fill",
    "6. npm run land:pr -- <n> --squash --admin",
    "7. gh pr view <n> --json state,mergeCommit",
    "8. git rev-parse main origin/main",
  ];
  for (const step of steps) {
    assert.ok(at(step) > 0, `the landing is missing "${step}"`);
  }
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(at(steps[i - 1]) < at(steps[i]), `"${steps[i - 1]}" must come before "${steps[i]}"`);
  }
  // The four facts that make the list a landing and not a menu.
  assert.ok(flat.includes("land:pr does the changelog render and the tag move - do not run npm run land."), "the render and the tag move are land:pr's");
  assert.ok(flat.includes("package.json keeps the HIGHER version"), "a moved base keeps the higher version");
  assert.ok(flat.includes("one retry, no investigation"), "a version that moved past ours earns one retry, not an investigation");
  assert.ok(flat.includes("git merge origin/main"), "the base is merged into the branch, not rebased under it");
});

test("the landing forbids the investigation it would otherwise spend its clock on, and states the gate and the box", () => {
  const prompt = mergePrompt({ ...base, ahead: 2 });
  const flat = prompt.replace(/\s+/g, " ");
  assert.match(flat, /FORBIDDEN during the landing - each one is a turn spent on what the row already did:/);
  assert.match(flat, /- test:changed, npm test, test:batch1\.\.4/);
  assert.match(flat, /- running or patching any verify script/);
  assert.match(flat, /- re-rendering, or editing any report page or CHANGELOG by hand/);
  assert.match(flat, /- any sleep over 10 seconds/);
  // The gate line, in the landing script's own words, and the box that stops a stuck landing.
  assert.match(flat, /the whole suite refuses fast, never run it from a landing/);
  assert.match(flat, /npm test exits 1 in about a second and names test:changed, test:batch1\.\.4 and test:full/);
  assert.match(flat, /TIME BOX - 15 minutes from the first command to the push/);
  assert.match(flat, /Not pushed by then: STOP, report the last command you ran and its output/);
});

test("the changelog order names land:pr's squash route, and PHASE 4 hands the render and the tag move to it", () => {
  const prompt = mergePrompt({ ...base, ahead: 2 });
  const flat = prompt.replace(/\s+/g, " ");
  assert.match(prompt, /THE CHANGELOG IS THIS LANDING'S LAST STEP, AT THE MERGED TIP - never a follow-up row/);
  const at = (s) => flat.indexOf(s);
  const steps = [
    "1. bump the version on wtgui/lane (PHASE 1B)",
    "2. push wtgui/lane and its tag in ONE push, then open the pull request",
    "3. land it in ONE step: npm run land:pr -- <n> --squash --admin",
    "4. read it back: gh pr view <n> --json state,mergeCommit reads MERGED",
  ];
  for (const step of steps) {
    assert.ok(at(step) > 0, `the ordered block is missing "${step}"`);
  }
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(at(steps[i - 1]) < at(steps[i]), `"${steps[i - 1]}" must come before "${steps[i]}"`);
  }
  assert.match(prompt, /PHASE 4 - land:pr rendered and moved the tag: do not do either again/);
  assert.match(flat, /Do NOT run npm run land: it renders and pushes main a second time/);
  assert.doesNotMatch(prompt, /npm run land:check/, "the landing reads the PR back; it runs no check script");
  assert.doesNotMatch(prompt, /npm run verify:version-tags/, "and it runs no verify script");
  assert.doesNotMatch(prompt, /a local landing merges in PHASE 2, and then renders with npm run land/, "the local route no longer runs npm run land");
  // The reason the render is last outlives the rewrite, and still names the merge's shas.
  assert.ok(
    flat.includes("The render must follow the merge because the section has to name the shas the merge's rewrite produced."),
    "the block says why the render cannot precede the merge",
  );
  assert.ok(flat.includes("A landing that stops at the merge leaves a red tip"), "and what a merge-only landing leaves behind");
});

test("an unknown count keeps the exception conditional instead of claiming one shape", () => {
  const prompt = mergePrompt({ ...base });
  assert.match(prompt, /only if this repo keeps merge commits/);
  assert.match(prompt, /more than one commit/);
  assert.doesNotMatch(prompt, /carries ONE commit/, "nothing was counted, so nothing is claimed about the count");
});

// ---------- the order, in a real repository ----------

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  for (const f of ["land.mjs", "changelog.mjs", "changelog-scope.mjs", "changelog-scope.json", "release-history.mjs", "release-tag.mjs", "verify-version-tags.mjs"]) {
    writeFileSync(
      path.join(dest, "tools", f),
      readFileSync(path.join(ROOT, "tools", f), "utf8").split(CR + LF).join(LF),
      "utf8",
    );
  }
}

function setVersion(work, v) {
  const file = path.join(work, "package.json");
  writeFileSync(file, readFileSync(file, "utf8").replace(/"version":\s*"[^"]*"/, `"version": "${v}"`), "utf8");
}

function land(work, ...args) {
  const r = spawnSync(process.execPath, [path.join(work, "tools", "land.mjs"), ...args], {
    cwd: work,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    windowsHide: true,
  });
  return { status: r.status, text: `${r.stdout || ""}${r.stderr || ""}` };
}

test("a worker following the prompt's order lands a merged tip where the changelog is current", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-order-"));
  const work = path.join(dir, "work");
  try {
    mkdirSync(work, { recursive: true });
    git(work, ["init", "-q", "-b", "main"]);
    configureRepo(work);
    git(work, ["config", "core.autocrlf", "false"]);
    git(work, ["remote", "add", "github", "git@github.com:JTest/sandbox.git"]);
    copyTools(work);
    writeFileSync(path.join(work, "package.json"), `{\n  "name": "sandbox",\n  "version": "1.0.0",\n  "private": true\n}\n`, "utf8");
    writeFileSync(path.join(work, "CHANGELOG.md"), "# Changelog\n", "utf8");
    git(work, ["add", "-A"]);
    git(work, ["commit", "-q", "-m", "feat: the first capability, so a release has something to name"]);
    git(work, ["tag", "-a", "v1.0.0", "-m", "v1.0.0"]);

    // The branch: the change, then the bump (PHASE 1B), then the render the old rule asked for.
    git(work, ["checkout", "-q", "-b", "wtgui/lane"]);
    writeFileSync(path.join(work, "feature.txt"), "the change\n", "utf8");
    git(work, ["add", "-A"]);
    git(work, ["commit", "-q", "-m", "feat: the change this landing carries"]);
    setVersion(work, "1.1.0");
    git(work, ["commit", "-q", "-am", "chore: 1.1.0 — the version this landing carries"]);
    git(work, ["tag", "-a", "v1.1.0", "-m", "v1.1.0"]);
    const branchRender = land(work, "--render", "--no-fetch", "--no-push");
    assert.equal(branchRender.status, 0, branchRender.text);
    git(work, ["commit", "-q", "-am", "docs: render the changelog — 2 releases"]);

    // The merge the host makes: a rebase, which re-creates every sha the branch carries.
    git(work, ["checkout", "-q", "main"]);
    writeFileSync(path.join(work, "sibling.txt"), "a sibling landing\n", "utf8");
    git(work, ["add", "-A"]);
    git(work, ["commit", "-q", "-m", "docs: a sibling landing moved main"]);
    git(work, ["checkout", "-q", "wtgui/lane"]);
    git(work, ["rebase", "-q", "main"]);
    git(work, ["checkout", "-q", "main"]);
    git(work, ["merge", "-q", "--ff-only", "wtgui/lane"]);

    // The case that bit us three times: the branch render names shas the rebase replaced, so the merged tip is red.
    const red = land(work, "--check", "--no-fetch");
    assert.equal(red.status, 1, red.text);
    assert.match(red.text, /land: CHANGELOG\.md is stale/);
    assert.match(red.text, /every release is named, but the text differs/);

    // The prompt's order: render at the merged tip, in the same run.
    const render = land(work, "--no-fetch", "--no-push");
    assert.equal(render.status, 0, render.text);
    assert.match(render.text, /land: committed [0-9a-f]{7} \u2014 docs: render the changelog - 2 releases/);
    assert.match(render.text, /changelog: CHANGELOG\.md is current — 2 releases/);

    const green = land(work, "--check", "--no-fetch");
    assert.equal(green.status, 0, green.text);
    assert.match(green.text, /changelog: CHANGELOG\.md is current — 2 releases/);

    // Every sha the newest section links is a commit the merged tip carries — the reader can follow them.
    const text = readFileSync(path.join(work, "CHANGELOG.md"), "utf8");
    const newest = text.slice(text.indexOf("## v1.1.0"), text.indexOf("## v1.0.0"));
    const shas = [...newest.matchAll(/commit\/([0-9a-f]{40})/g)].map((m) => m[1]);
    assert.ok(shas.length >= 2, "the newest section links its commits");
    for (const sha of shas) {
      assert.equal(
        spawnSync("git", ["-C", work, "merge-base", "--is-ancestor", sha, "HEAD"]).status,
        0,
        `${sha} is not on the merged tip`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
