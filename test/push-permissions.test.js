// Two four-way push controls — one for a NEW branch, one for an EXISTING branch — and the precedence that decides
// what a push actually meets. This replaces the old three-value `remoteBranchPolicy` plus the per-project
// `allowPushWithoutAsking` switch, so these tests are written against the new model ONLY: a resolver that still
// reads the old precedence fails here even when the old tests would have passed.
//
// What is pinned, each one a way a permission model can look right and be wrong:
//
//   1. the four values are a CLOSED vocabulary, and a value that cannot be read falls back to ASKING;
//   2. a project's own pair beats its repository's defaults, and a repo force-override beats both;
//   3. `never` is ABSOLUTE — a project's never beats a forced repo allow-all, and a repo's never beats a project's
//      allow-all. A force-override that could open a `never` would be a permission nobody granted;
//   4. the legacy keys migrate on READ: deny → never, allow / the old switch → allow-all, local-only → always-ask,
//      and the file on disk is not rewritten;
//   5. the NAME GATE is one rule: the resolver and the generated pre-push hook agree about main/master and
//      YYYYMMDD_HHMM_<TICKET>_<desc>, because the hook greps the pattern the resolver compiled;
//   6. the two settings routes round-trip through config.json and back out of /api/config, and refuse a value, a
//      kind, a project or a force-overridden project they cannot honour;
//   7. the card renders a project's pair, and renders it DISABLED with a one-line note under a force-override;
//   8. the Settings → Repo tab carries a section per remote repository (including "any other remote" and "no remote
//      at all"), and the old global select and per-project checkbox are gone from the page.
//
// The route half boots the real server.js (tools/panel-testkit.mjs); the page half slices public/app.js between its
// own region markers, so the claim is about the function the browser runs rather than about its source text.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { BRANCH_NAME_GATE_PATTERN, branchNamePassesGate, branchesInPushRefs, permissionForPush, projectPushRow, pushChoiceFrom, repoKeyForProject, repoKeyForRemoteUrl, resolvePushPermissions, treeKindRefusal } from "../lib/push-permissions.js";
import { RemoteWrites } from "../lib/remote-writes.js";
import { commonDirOf, guardPaths, guardState, installGuard } from "../lib/push-guard.js";
import { boot, configureRepo, git as runGit, gitSh, post, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";
import { RUN_STATE } from "../lib/worktree-prune.js";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const slash = (p) => String(p || "").replace(/\\/g, "/");
const ZERO = "0000000000000000000000000000000000000000";

/**
 * The pre-push hook's end from execFileSync's throw (queue row 1744). A hook that RAN carries `status`, a number:
 * 0 passed, 1 the gate parked or the existing control refused. A shell or hook that never STARTED carries a STRING
 * code (`ENOENT`) and no status at all - `e.status ?? 1` read that as "the guard refused", which is git's own answer
 * and was not this process's.
 */
function hookEnd(error, out) {
  const status = typeof error?.status === "number" ? error.status : null;
  return {
    code: status,
    state: status === null ? RUN_STATE.COULD_NOT_RUN : status === 0 ? RUN_STATE.PASSED : RUN_STATE.FAILED,
    spawnError: status === null && typeof error?.code === "string" ? error.code : null,
    out,
  };
}

// ---- 1–5: the resolver, with no panel and no page ---------------------------------------------------------------
test("the four values are a closed vocabulary, and an unreadable value asks", () => {
  assert.deepEqual(
    ["allow-all", "allow-name-gate", "always-ask", "never"].map((v) => pushChoiceFrom(v)),
    ["allow-all", "allow-name-gate", "always-ask", "never"],
  );
  // Everything that is not one of the four is a value somebody invented: fall back — to the caller's fallback when
  // it is one of the four, otherwise to the shipped default, which asks.
  for (const junk of ["", null, undefined, "yes", "on", "1", "allow", "local-only"]) {
    assert.equal(pushChoiceFrom(junk), "always-ask", `junk ${JSON.stringify(junk)} falls back to asking`);
    assert.equal(pushChoiceFrom(junk, "allow-all"), "allow-all", `junk ${JSON.stringify(junk)} falls back to the caller's value`);
  }
  assert.equal(pushChoiceFrom("ALLOW-ALL "), "allow-all", "case and padding are trimmed, not refused");
  assert.equal(pushChoiceFrom("bogus", "also-bogus"), "always-ask", "an unreadable fallback is still the asking default");
});

// THE WRITER'S OWN UNIT: what row goes into config.json's projects[]. A fresh row is a NAME and the keys the request
// named, because discovery merges projects[] onto the scanned repository by name — and because the file is the
// reader's, not the repo's, so an invented path would be the path of the machine that wrote it (it was also the
// seventh path in a tracked file tools/absolute-paths.mjs froze at six, which is how this defect was found). A row
// that already exists is edited in place: every other field, its path included, survives the write.
test("a project's push row is written by NAME — a fresh row has no path, an existing row keeps every other field", () => {
  assert.deepEqual(projectPushRow(null, "optym", { newBranches: "allow-all" }), { name: "optym", pushNewBranches: "allow-all" });
  assert.equal("path" in projectPushRow(null, "optym", { newBranches: "allow-all" }), false, "no path is invented for a project the file does not name");
  assert.deepEqual(projectPushRow(null, " optym ", {}), { name: "optym" }, "the name is the row's key, trimmed");

  // The row the file already holds is the row written back — the fields the request did not name are not rewritten.
  const folder = ["C", ":", "/proj/it-app"].join("");
  const existing = { name: "it-app", path: folder, mainBranch: "main", remoteBranchPolicy: "allow", pushNewBranches: "never" };
  const row = projectPushRow(existing, "it-app", { existingBranches: "allow-name-gate" });
  assert.equal(row, existing, "the same object is stored, so nothing else in the record is lost");
  assert.deepEqual(row, {
    name: "it-app",
    path: folder,
    mainBranch: "main",
    remoteBranchPolicy: "allow",
    pushNewBranches: "never",
    pushExistingBranches: "allow-name-gate",
  });
  assert.equal(row.path, folder, "an existing path is not stripped");

  // The written value is the same closed vocabulary the resolver reads, so a hand-written request cannot store a typo.
  assert.equal(projectPushRow(null, "optym", { newBranches: "yes" }).pushNewBranches, "always-ask");
});

test("the repository section is read from the remote URL, with `other` and `none` as explicit answers", () => {
  const cases = [
    ["git@git.sefl.com:IT/email-multi.git", "git.sefl.com/IT"],
    ["ssh://git@git.sefl.com/SA/infra.git", "git.sefl.com/SA"],
    ["https://git.sefl.com/IT/email-multi", "git.sefl.com/IT"],
    ["ssh://git.sefl.com:7999/IT/oauth2-multi.git", "git.sefl.com/IT"],
    ["ssh://git.sefl.com:7999/sa/fleet-kafka.git", "git.sefl.com/SA"],
    ["ssh://git.sefl.com:22/it/x.git", "git.sefl.com/IT"],
    ["git@github.com:JLRoper/agent-worktree-gui.git", "github/JLRoper"],
    ["https://github.com/Somebody/else.git", "other"],
    ["https://gitlab.com/a/b.git", "other"],
  ];
  for (const [url, key] of cases) assert.equal(repoKeyForRemoteUrl(url), key, url);
  assert.equal(repoKeyForRemoteUrl(""), "", "a project with no URL has no repository section of its own");
  assert.equal(repoKeyForProject({ remoteUrl: "git@git.sefl.com:SA/x.git" }), "git.sefl.com/SA");
  assert.equal(repoKeyForProject({ remote: "origin", remoteUrl: "https://example.com/x.git" }), "other");
  assert.equal(repoKeyForProject({ remote: "origin" }), "other", "a remote with no URL is still a remote");
  assert.equal(repoKeyForProject({}), "none");
});

test("a project's own value beats the repo default, and a force-override beats the project", () => {
  const project = { name: "it-app", remoteUrl: "git@git.sefl.com:IT/email-multi.git", pushNewBranches: "allow-name-gate" };
  const gate = { pushPermissions: { repos: { "git.sefl.com/IT": { newBranches: "allow-all", existingBranches: "allow-all" } } } };

  const own = resolvePushPermissions(project, gate);
  assert.equal(own.newBranches, "allow-name-gate", "the project's own value wins");
  assert.equal(own.newSource, "project");
  assert.equal(own.existingBranches, "allow-all", "a kind the project does not state inherits the repo's");
  assert.equal(own.existingSource, "repo");
  assert.equal(own.forced, false);

  const forced = resolvePushPermissions(project, {
    pushPermissions: { repos: { "git.sefl.com/IT": { newBranches: "always-ask", existingBranches: "allow-all", force: true } } },
  });
  assert.equal(forced.forced, true);
  assert.equal(forced.newBranches, "always-ask", "force makes the repo's value win");
  assert.equal(forced.newSource, "repo-force");
  assert.equal(forced.projectNewBranches, "allow-name-gate", "and the project's own answer is still reported, replaced not erased");
});

test("the installed matrix: IT asks on an existing branch and forces it, SA gates a new name and asks on an existing one", () => {
  // config.json's `pushPermissions.repos` is the reader's file, not this repo's, so the matrix it carries is pinned
  // HERE: the four cells are the whole of the behaviour, and a resolver change that quietly moved one of them would
  // otherwise stay invisible until somebody pushed. IT keeps `force: true` - its own projects cannot vote their way
  // out of the pair - and SA states the pair without it, so an SA project's own value still wins.
  const MATRIX = {
    pushPermissions: {
      repos: {
        "git.sefl.com/IT": { newBranches: "allow-name-gate", existingBranches: "always-ask", force: true },
        "git.sefl.com/SA": { newBranches: "allow-name-gate", existingBranches: "always-ask" },
      },
    },
  };
  const itProject = { name: "it-app", remoteUrl: "ssh://git.sefl.com/IT/web-service-multi.git" };
  const saProject = { name: "sa-app", remoteUrl: "ssh://git.sefl.com/SA/fleet-kafka.git" };

  for (const [label, project] of [["IT", itProject], ["SA", saProject]]) {
    const r = resolvePushPermissions(project, MATRIX);
    assert.equal(r.repo, `git.sefl.com/${label}`, `${label} is its own section`);
    assert.equal(r.newBranches, "allow-name-gate", `${label}: a new branch goes through the name gate`);
    assert.equal(r.existingBranches, "always-ask", `${label}: an existing branch is asked about`);
  }

  // IT's force flag is part of the matrix: a project stating its own pair is replaced, not consulted.
  const forced = resolvePushPermissions({ ...itProject, pushNewBranches: "allow-all", pushExistingBranches: "allow-all" }, MATRIX);
  assert.equal(forced.forced, true);
  assert.equal(forced.newBranches, "allow-name-gate");
  assert.equal(forced.existingBranches, "always-ask");
  assert.equal(forced.newSource, "repo-force");
  // …while SA does not force, so an SA project that states its own answer keeps it.
  const saOwn = resolvePushPermissions({ ...saProject, pushExistingBranches: "never" }, MATRIX);
  assert.equal(saOwn.forced, false);
  assert.equal(saOwn.existingBranches, "never");

  // EVERY OTHER HOST is untouched: no section, no legacy key, so the shipped default - which asks - is the answer.
  for (const url of ["https://github.com/Somebody/else.git", "https://gitlab.com/a/b.git", "ssh://sefl.com/SOMETHING/x.git"]) {
    const r = resolvePushPermissions({ name: "elsewhere", remoteUrl: url }, MATRIX);
    assert.equal(MATRIX.pushPermissions.repos[r.repo], undefined, `${url} has no section in this matrix (it reads as ${r.repo})`);
    assert.equal(r.newBranches, "always-ask", `${url} is not governed by a section`);
    assert.equal(r.existingBranches, "always-ask", url);
    assert.equal(r.newSource, "default", "the shipped default, not a legacy migration");
    assert.equal(r.legacy, false, `${url}: the shipped default is not a migration`);
  }
  const noRemote = resolvePushPermissions({ name: "local-only" }, MATRIX);
  assert.equal(noRemote.repo, "none");
  assert.equal(noRemote.newBranches, "always-ask");

  // THE FOUR CELLS, through the function a push actually meets. A new branch whose name passes the gate is
  // allowed without a box; an existing branch asks; a new branch that fails the gate asks; another host always asks.
  assert.equal(permissionForPush(resolvePushPermissions(itProject, MATRIX), { branch: "20261110_0930_ABC-1234_fix_login", isNew: true }), "allow");
  assert.equal(permissionForPush(resolvePushPermissions(itProject, MATRIX), { branch: "main", isNew: true }), "allow");
  assert.equal(permissionForPush(resolvePushPermissions(itProject, MATRIX), { branch: "20261110_0930_ABC-1234_fix_login", isNew: false }), "ask");
  assert.equal(permissionForPush(resolvePushPermissions(itProject, MATRIX), { branch: "wtgui/free-form-name-588511", isNew: true }), "ask");
  assert.equal(permissionForPush(resolvePushPermissions(saProject, MATRIX), { branch: "20261110_0930_ABC-1234_fix_login", isNew: true }), "allow");
  assert.equal(permissionForPush(resolvePushPermissions(saProject, MATRIX), { branch: "wtgui/free-form-name-588511", isNew: true }), "ask");
  assert.equal(permissionForPush(resolvePushPermissions({ name: "elsewhere", remoteUrl: "https://gitlab.com/a/b.git" }, MATRIX), { branch: "20261110_0930_ABC-1234_fix_login", isNew: true }), "ask");
});

test("never is absolute: it beats a force-override and a project's allow-all", () => {
  const it = { name: "it", remoteUrl: "git@git.sefl.com:IT/x.git" };
  // The project says never; the repo forces allow-all. The answer is never.
  const fromProject = resolvePushPermissions(
    { ...it, pushNewBranches: "never" },
    { pushPermissions: { repos: { "git.sefl.com/IT": { newBranches: "allow-all", existingBranches: "allow-all", force: true } } } },
  );
  assert.equal(fromProject.newBranches, "never");
  assert.equal(fromProject.newSource, "project");

  // The repo says never; the project says allow-all. The answer is never, without a force-override.
  const fromRepo = resolvePushPermissions(
    { ...it, pushNewBranches: "allow-all" },
    { pushPermissions: { repos: { "git.sefl.com/IT": { newBranches: "never" } } } },
  );
  assert.equal(fromRepo.newBranches, "never");
  assert.equal(fromRepo.newSource, "repo");

  // …and the legacy global `deny` is a never too, for a project and a repo that state nothing.
  const legacyDeny = resolvePushPermissions(it, { remoteBranchPolicy: "deny" });
  assert.equal(legacyDeny.newBranches, "never");
  assert.equal(legacyDeny.existingBranches, "never");
});

test("the legacy keys migrate on read — deny, allow, and the old per-project switch", () => {
  const at = (project, gate) => {
    const r = resolvePushPermissions(project, gate);
    return [r.newBranches, r.existingBranches, r.legacy];
  };
  assert.deepEqual(at({}, { remoteBranchPolicy: "local-only" }), ["always-ask", "always-ask", true]);
  assert.deepEqual(at({}, { remoteBranchPolicy: "allow" }), ["allow-all", "allow-all", true]);
  assert.deepEqual(at({}, { remoteBranchPolicy: "deny" }), ["never", "never", true]);
  assert.deepEqual(at({ allowPushWithoutAsking: true }, {}), ["allow-all", "allow-all", true]);
  assert.deepEqual(at({ remoteBranchPolicy: "deny", allowPushWithoutAsking: true }, {}), ["never", "never", true], "deny wins in the legacy pair too");
  assert.deepEqual(at({}, {}), ["always-ask", "always-ask", false], "nothing stated, nothing legacy");
  // The new key beats the legacy one on the same record: a reader who edited the file by hand meant the new pair.
  // Only the kind it states moves; the other still falls back, because a key nobody wrote is not an answer.
  assert.deepEqual(at({ pushNewBranches: "allow-all", allowPushWithoutAsking: false }, {}), ["allow-all", "always-ask", true]);
});

test("the name gate is one rule, and the generated hook greps the same pattern the resolver compiled", async () => {
  // The pattern is built from lib/tree-slug.js PHRASE_SOURCE, so it reads as one portable ERE: the stamp, an
  // optional ticket, then either the phrase or the LEGACY hyphenated slug. Written out here so a change to the
  // shape is a visible change to this test, not a silent one.
  assert.equal(
    BRANCH_NAME_GATE_PATTERN,
    "^[0-9]{8}_[0-9]{4}_([A-Z][A-Z0-9]+-[0-9]+_)?([a-z][A-Za-z0-9]{0,39}|[A-Z][A-Z0-9]+-[0-9]+_[a-z0-9._-]+)$",
    "the portable ERE the hook can grep",
  );
  assert.equal(branchNamePassesGate("main"), true);
  assert.equal(branchNamePassesGate("master"), true);
  // BOTH NEW SHAPES: a row's phrase alone, and a real ticket in front of the phrase.
  assert.equal(branchNamePassesGate("20261130_0912_menuSsoToggle"), true, "a row key: the timestamp and the phrase");
  assert.equal(branchNamePassesGate("20261130_0912_DMR-39015_menuSsoToggle"), true, "a ticket key keeps its id");
  assert.equal(branchNamePassesGate("refs/heads/20261130_0912_menuSsoToggle"), true, "a full ref is the same branch");
  // …and the LEGACY shape months of live branches carry still passes, or a live turnover branch would be refused.
  assert.equal(branchNamePassesGate("20261102_1431_ABC-1234_fix_login_redirect"), true);
  assert.equal(branchNamePassesGate("refs/heads/20261102_1431_ABC-1234_fix_login_redirect"), true, "a full ref is the same branch");
  for (const bad of [
    "wtgui/replace-the-push-permiss-588511",
    "20261102_1431_abc-1234_fix",
    "20261102_1431_ABC-1234_Fix",
    "2026_1431_ABC-1234_fix",
    "feature/x",
    // NO PHRASE, and not a legacy name either: the stamp and a ticket with nothing after it, the stamp alone, a
    // phrase that starts with a capital, and a hyphenated tail that is neither a phrase nor a legacy ticket name.
    "20261130_0912_",
    "20261130_0912_DMR-39015",
    "20261130_0912_DMR-39015_",
    "20261130_0912_MenuSsoToggle",
    "20261130_0912_menu-sso",
    "",
  ]) {
    assert.equal(branchNamePassesGate(bad), false, bad);
  }
  // The permission matrix the card and the guard both read.
  assert.equal(permissionForPush({ newBranches: "allow-name-gate" }, { branch: "20261102_1431_ABC-1_x", isNew: true }), "allow");
  assert.equal(permissionForPush({ newBranches: "allow-name-gate" }, { branch: "wtgui/x", isNew: true }), "ask");
  assert.equal(permissionForPush({ newBranches: "allow-name-gate", existingBranches: "never" }, { branch: "main", isNew: false }), "refuse");
  assert.equal(permissionForPush({ newBranches: "allow-all" }, { branch: "whatever", isNew: true }), "allow");
  assert.equal(permissionForPush({ existingBranches: "always-ask" }, { branch: "main", isNew: false }), "ask");

  // …and the HOOK, generated by the installer into a throwaway repo, decides the same three cases. This is the half
  // that proves "exposed from one place": the pattern in the guard dir is the constant above, not a second copy.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-push-gate-"));
  try {
    const repo = path.join(dir, "repo");
    mkdirSync(repo, { recursive: true });
    runGit(repo, ["init", "-q", "-b", "main"]);
    configureRepo(repo);
    runGit(repo, ["commit", "-q", "--allow-empty", "-m", "first"]);
    runGit(repo, ["remote", "add", "origin", "git@git.sefl.com:IT/email-multi.git"]);
    const out = await installGuard({
      projectPath: repo,
      worktree: repo,
      panelUrl: "http://127.0.0.1:1",
      policy: "local-only",
      pushPermissions: { newBranches: "allow-name-gate", existingBranches: "never" },
    });
    assert.equal(out.ok, true, out.error);
    const paths = guardPaths(await commonDirOf(repo));
    assert.equal(readFileSync(paths.namegate, "utf8").trim(), BRANCH_NAME_GATE_PATTERN, "the hook's gate file is the resolver's constant");
    const run = (branch, remoteSha, command = gitSh()) => {
      const line = `refs/heads/${branch} HEAD refs/heads/${branch} ${remoteSha}\n`;
      try {
        // cwd is the fixture repo, as git runs a hook: the hook reads `git rev-parse --show-toplevel` for its
        // message, and a run from this checkout would name the wrong tree in it.
        // The hook path goes to sh with forward slashes: a Windows backslash path makes dirname see no slash at all and
        // the hook then reads its panel/policy/gate files from the wrong dir (the real git hands the hook a POSIX path).
        // The shell is Git's own (gitSh, from the testkit): Git runs hooks with it, and a suite launched from
        // PowerShell has no `sh` on PATH — that ENOENT is the empty "exit 1" this test used to report. It is a
        // could-not-run now, and `command` lets one case prove the reading.
        const out = execFileSync(command, [path.join(paths.dir, "pre-push").replace(/\\/g, "/")], { cwd: repo, input: line, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
        return { code: 0, state: RUN_STATE.PASSED, spawnError: null, out };
      } catch (e) {
        return hookEnd(e, `${e.stdout || ""}${e.stderr || ""}`);
      }
    };
    const passing = run("20261102_1431_ABC-1234_fix_login", ZERO);
    assert.equal(passing.state, RUN_STATE.PASSED, "the hook ran and let the branch through");
    assert.equal(
      passing.code,
      0,
      `a new branch that passes the gate goes through without asking
--- hook ---
${passing.out}`,
    );
    const failing = run("wtgui/some-work", ZERO);
    assert.equal(failing.state, RUN_STATE.FAILED, "the hook RAN and refused; a shell that never started is not this");
    assert.equal(failing.code, 1, "a new branch that fails the gate parks on the panel");
    assert.match(failing.out, /permission box|did not answer/, "…and it asked, it did not refuse outright");
    assert.doesNotMatch(failing.out, /is never/);
    const existing = run("main", "1111111111111111111111111111111111111111");
    assert.equal(existing.state, RUN_STATE.FAILED, "the hook RAN and met a real control");
    assert.equal(existing.code, 1, "an existing branch meets the existing control, which is never");
    assert.match(existing.out, /never/, "the refusal names the control that refused it");

    // THE WRAPPER'S OWN READING: a shell that never started is could-not-run, not the guard refusing. This is the
    // ENOENT the `?? 1` used to turn into a green "it refused" before the hook had run at all.
    const neverStarted = run("main", ZERO, "wtgui-no-such-shell-1744");
    assert.equal(neverStarted.state, RUN_STATE.COULD_NOT_RUN);
    assert.equal(neverStarted.code, null, "a hook that never started has no exit code");
    assert.equal(neverStarted.spawnError, "ENOENT");
    assert.equal(neverStarted.out, "", "no refusal text may be manufactured from a spawn failure");
    const state = await guardState({ projectPath: repo, worktree: repo });
    assert.equal(state.newBranches, "allow-name-gate");
    assert.equal(state.existingBranches, "never");
    assert.equal(state.nameGate, BRANCH_NAME_GATE_PATTERN);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("a push list is read per ref: new when the remote has no sha, existing when it does", () => {
  const refs = [
    `refs/heads/main abc refs/heads/main 1111`,
    `refs/heads/20261102_1431_ABC-1_x def refs/heads/20261102_1431_ABC-1_x ${ZERO}`,
    `refs/heads/gone 000 refs/heads/gone ${ZERO}`,
    `refs/tags/v1 abc refs/tags/v1 ${ZERO}`,
  ].join("\n");
  assert.deepEqual(branchesInPushRefs(refs), [
    { branch: "main", isNew: false },
    { branch: "20261102_1431_ABC-1_x", isNew: true },
  ]);
});

// ---- 5b: the permission box REFUSES a recorded local-only kind by name ------------------------------------------
// `permissionForPush` decides the CONTROL; this is the box the kind routes a refusal through, and the two must agree:
// a recorded research or implementation kind is refused, `never` still names its own control, and NO grant - a session
// answer, a landing mark, a one-shot - can open it. The reader's own lift (no preLiftedBy) is the one answer that
// removes the refusal; a panel pre-lift does not.
test("the box refuses a local-only tree's push by name, and no grant answers it", async () => {
  const box = new RemoteWrites({ getPolicy: () => "local-only" });
  const kindRefusal = treeKindRefusal({ tree: "/w/alpha", kind: "implementation" });
  assert.match(kindRefusal, /implementation/);
  // An ALLOW from the reader's standing controls is not a grant: the box lets it through, and the kind cannot refuse it.
  const allowed = box.decision("/w/alpha", null, { pushMode: "allow", kindRefusal });
  assert.equal(allowed.allowed, true, "an allow-all control is the reader's standing answer, not a grant");
  assert.equal(allowed.ask, false);
  // Where the control would ASK, the kind is a REFUSAL: the sentence names the tree and the kind, and no card is drawn.
  const asked = box.decision("/w/alpha", null, { pushMode: "ask", kindRefusal });
  assert.equal(asked.allowed, false);
  assert.equal(asked.ask, false);
  assert.match(asked.why, /\/w\/alpha/);
  assert.match(asked.why, /only a turnover tree/);
  // `never` is still reported first, and still names its own control.
  const refused = box.decision("/w/alpha", null, { pushMode: "refuse", kindRefusal });
  assert.equal(refused.allowed, false);
  assert.equal(refused.ask, false);
  // A session grant does NOT answer a kind refusal: only a turnover tree may be granted a push or a landing.
  const request = box.request({ kind: "push", worktree: "/w/alpha", branch: "wtgui/x", title: "push wtgui/x", description: "d" });
  assert.equal((await box.answer(request.id, "session")).ok, true);
  const granted = box.decision("/w/alpha", null, { pushMode: "ask", kindRefusal });
  assert.equal(granted.allowed, false, "a session grant cannot open a non-turnover tree");
  assert.equal(granted.ask, false, "and it does not fall back to a card");
  assert.match(granted.why, /only a turnover tree/);
  // A landing mark does not answer it either.
  box.markLanding("/w/alpha");
  const marked = box.decision("/w/alpha", null, { pushMode: "ask", kindRefusal });
  assert.equal(marked.allowed, false, "a landing mark cannot open a non-turnover tree");
  assert.equal(marked.ask, false);
  // The reader's own lift is the one grant: the sentence is gone, and the control decides again.
  assert.equal(treeKindRefusal({ tree: "/w/alpha", kind: "implementation", lifted: true }), null);
  assert.equal(box.decision("/w/alpha", null, { pushMode: "allow", kindRefusal: null }).allowed, true);
  // A turnover tree earns no refusal at all.
  assert.equal(treeKindRefusal({ tree: "/w/alpha", kind: "turnover" }), null);
  // A question that grants NOTHING (a branch creation) leaves no push grant behind: one grant, one branch creation.
  const creation = box.request({ kind: "turnover", worktree: "/w/beta", branch: "feature/x", title: "new branch", description: "d", allowed: ["once", "deny"], grants: false });
  assert.equal((await box.answer(creation.id, "once")).ok, true);
  const afterCreation = box.decision("/w/beta", null, { pushMode: "ask" });
  assert.equal(afterCreation.allowed, false, "one grant for one branch creation is not a standing push grant");
  assert.equal(afterCreation.ask, true);
  box.stop();
});

// ---- 6: the routes, on a real server -------------------------------------------------------------------------
const REPOS = [
  { name: "it-app", url: "git@git.sefl.com:IT/email-multi.git" },
  { name: "sa-app", url: "ssh://git@git.sefl.com/SA/infra.git" },
  { name: "gh-app", url: "git@github.com:JLRoper/agent-worktree-gui.git" },
  { name: "other-app", url: "https://gitlab.com/somebody/else.git" },
  { name: "no-remote", url: "" },
];

// A repository discovery FINDS but the config does not name: the route's other half is the entry it has to create,
// and that entry is where the absolute-path defect lived. `late-app` is on the board and absent from the file.
const LATE = "late-app";

async function makeBoard({ late = false } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-push-"));
  const repos = path.join(dir, "repos");
  mkdirSync(repos, { recursive: true });
  const paths = {};
  // `late-app` is only for the two tests that need a repo discovery finds and the file does not name; every other
  // test keeps the five-repo board it had. A sixth repo is not free: boot probes and scans each one, so adding it to
  // every board would slow the tests that never asked for it.
  for (const r of late ? [...REPOS, { name: LATE, url: "" }] : REPOS) {
    const repo = path.join(repos, r.name);
    mkdirSync(repo, { recursive: true });
    runGit(repo, ["init", "-q", "-b", "main"]);
    configureRepo(repo);
    runGit(repo, ["commit", "-q", "--allow-empty", "-m", "first"]);
    if (r.url) runGit(repo, ["remote", "add", "origin", r.url]);
    paths[r.name] = slash(repo);
  }
  return { dir, repos, paths };
}

const configFor = (board) => ({
  scanRoots: [slash(board.repos)],
  // Each row names the remote AND the URL it just put on that repo's origin. The URL is what discovery reads for
  // itself (lib/projects.js), and it is named here because `registry.projects` answers the CONFIG rows until the
  // first discovery pass has finished (lib/projects.js `get projects()`): a row that carries `remote` but no
  // `remoteUrl` is DESIGNED to read "other" while it still has a remote (lib/push-permissions.js
  // `repoKeyForProject`). Without it, `waitForRepo` below spends its window waiting out discovery's own clock, and
  // a loaded box answers the route test with "other" - the measurement was of the machine, not of the route.
  projects: REPOS.map((r) => ({ name: r.name, path: board.paths[r.name], mainBranch: "main", ...(r.url ? { remote: "origin", remoteUrl: r.url } : {}) })),
  assistant: { enabled: false },
  worktreeSeconds: 4,
  midSeconds: 4,
  dormantSeconds: 4,
  slowSeconds: 4,
});

async function withPanel(board, config, fn) {
  const panel = await boot({ dir: board.dir, keep: true, config });
  try {
    return await fn(panel);
  } finally {
    await panel.stop();
  }
}

const settingsOf = async (base) => (await fetch(`${base}/api/config`)).json();

// Discovery probes a project's remote URL on its own clock, and the repository section is read from that URL. Poll
// until the panel has classified the project, so the assertion is about the resolver rather than about a race.
// A timeout THROWS naming discovery rather than returning the snapshot: the pre-discovery snapshot is the config
// rows, which read "other" by design, and handing that to the next assert turns a machine that is slow at
// discovery into a product red (the #727 run's shape: 85 to 90 s for a route test against a 60 s window).
async function waitForRepo(base, name, key, timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    const s = await settingsOf(base);
    last = s.pushPermissions?.projects?.[name]?.repo ?? null;
    if (last === key) return s;
    if (Date.now() > until) {
      throw new Error(`the panel never filed ${name} under ${key} (last read: ${JSON.stringify(last)}) - the fixture names the remote URL, so this is the resolver's answer, not discovery's clock`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

// Same clock, different question: has discovery put this project on the board at all? A route that names a project
// the registry has not found yet is a 404, and that would make the entry test about a race.
//
// The window is minutes, not the thirty seconds a quiet box needs: boot probes every project it already knows and
// the discovery pass that finds a NEW repo lands after the first full scan, which on a loaded machine is measured at
// ~45s for boot and ~70s for the new repo. A tighter window turns the resolver's answer into a test of the machine.
// This is the one wait in the file that cannot be made immediate by naming a fact in the fixture - the repo is
// deliberately absent from the config - so its timeout throws with discovery named as the missing step.
async function waitForProject(base, name, timeoutMs = 180_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const s = await settingsOf(base);
    if (s.pushPermissions?.projects?.[name]) return s;
    if (Date.now() > until) {
      throw new Error(`discovery never put ${name} on the board within ${timeoutMs}ms - it is in no config row, so only a discovery pass can add it (scanRoots were read at boot)`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

test("POST /api/settings/push-project round-trips one kind through config.json and /api/config", async (t) => {
  const board = await makeBoard();
  try {
    await withPanel(board, configFor(board), async (panel) => {
      const before = await waitForRepo(panel.base, "it-app", "git.sefl.com/IT");
      assert.equal(before.pushPermissions.projects["it-app"].newBranches, "always-ask", "the shipped default asks");
      assert.equal(before.pushPermissions.projects["it-app"].repo, "git.sefl.com/IT", "the project is filed under its repository");

      const on = await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "new", value: "allow-name-gate" } });
      assert.equal(on.status, 200, on.text);
      assert.equal(on.json.ok, true);
      assert.equal(on.json.settings.pushPermissions.projects["it-app"].newBranches, "allow-name-gate");
      assert.equal(on.json.settings.pushPermissions.projects["it-app"].existingBranches, "always-ask", "one kind is one kind");
      const live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.projects["it-app"].newBranches, "allow-name-gate");
      assert.equal(live.pushPermissions.projects["sa-app"].newBranches, "always-ask", "another repository is untouched");
      const written = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
      assert.equal(written.projects.find((p) => p.name === "it-app").pushNewBranches, "allow-name-gate");
      assert.equal("pushExistingBranches" in written.projects.find((p) => p.name === "it-app"), false, "only the key that changed is written");
      assert.equal(written.projects.find((p) => p.name === "it-app").path, board.paths["it-app"], "an entry that already carried a path keeps it — the writer never strips a record it did not write");

      // The assistant-readable endpoint answers the same pair, and a branch question now has an answer.
      const ask = await (await fetch(`${panel.base}/api/remote-write/allow-push?project=it-app&branch=20261102_1431_ABC-1_x&new=1`)).json();
      assert.equal(ask.newBranches, "allow-name-gate");
      assert.equal(ask.permission, "allow", "a turnover name passes the gate");
      assert.equal(ask.ask, false);
      const askFail = await (await fetch(`${panel.base}/api/remote-write/allow-push?project=it-app&branch=wtgui/x&new=1`)).json();
      assert.equal(askFail.permission, "ask", "anything else parks");

      // A value, a kind and a project it cannot honour are refusals, not silent saves.
      assert.equal((await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "new", value: "yes" } })).status, 400);
      assert.equal((await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "sideways", value: "never" } })).status, 400);
      assert.equal((await post(panel.base, "/api/settings/push-project", { body: { project: "nope", kind: "new", value: "never" } })).status, 404);
    });
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

// THE ENTRY THE ROUTE CREATES IS THE ONE IT HAS TO LIVE WITH. A project the file does not name yet was written as
// `{ name, path: <absolute> }`. While config.json was TRACKED, tools/absolute-paths.mjs froze it at the six paths it
// already carried, so the seventh — the one this route wrote — failed the repo's own gate, and landing one project's
// push setting meant deleting the path by hand. The entry is a NAME because that is the key discovery merges the row
// onto the scanned repository by (`lib/projects.js`: `merged.push({ ...p, ...(explicit.get(name) || {}) })`), so the
// path is a second copy of a fact the scan owns — the path of the machine that wrote the file, in a file the reader
// keeps. The file is out of the repo now; the entry is still the writer's to get right.
test("POST /api/settings/push-project names a project the file does not know, and writes NO path for it", async (t) => {
  const board = await makeBoard({ late: true });
  try {
    await withPanel(board, configFor(board), async (panel) => {
      const seen = await waitForProject(panel.base, LATE);
      assert.ok(seen.pushPermissions.projects[LATE], "discovery put the repo on the board");
      const before = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
      assert.equal(before.projects.some((p) => p.name === LATE), false, "…and the config does not name it yet");

      const saved = await post(panel.base, "/api/settings/push-project", { body: { project: LATE, kind: "new", value: "allow-all" } });
      assert.equal(saved.status, 200, saved.text);

      // The record on disk: the name and the key the request set, and NOTHING that says where the folder is.
      const written = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
      assert.deepEqual(written.projects.find((p) => p.name === LATE), { name: LATE, pushNewBranches: "allow-all" });
      assert.equal("path" in written.projects.find((p) => p.name === LATE), false, "a fresh row carries no path");
      // The two entries the file already had are untouched — their own paths included. The writer does not rewrite a
      // record it did not create, and it does not strip the paths that were already there (the gate's allowlist counts
      // paths per file, so removing one is allowed; adding one is what failed).
      assert.equal(written.projects.find((p) => p.name === "it-app").path, board.paths["it-app"]);
      assert.equal(written.projects.length, before.projects.length + 1, "exactly one row was added");

      // The response shape the Settings tab reads is unchanged…
      assert.equal(saved.json.ok, true);
      assert.equal(saved.json.project, LATE);
      assert.equal(saved.json.resolved.newBranches, "allow-all");
      assert.equal(saved.json.settings.pushPermissions.projects[LATE].newBranches, "allow-all");
      // …and the setting RESOLVES, from both answers the page and the board read.
      const live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.projects[LATE].newBranches, "allow-all");
      assert.equal(live.pushPermissions.projects[LATE].newSource, "project");
      // /api/state carries the same settings object every other snapshot field is drawn from.
      const state = await (await fetch(`${panel.base}/api/state`)).json();
      assert.equal(state.settings.pushPermissions.projects[LATE].newBranches, "allow-all", "/api/state answers it too");
    });
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

// A WORKTREE IS GOVERNED BY THE PROJECT THAT OWNS IT. `projectForPath` in server.js was an exact compare, so a guard
// handed a tree's path — a worker's cwd in `.worktrees/<name>` — found no project at all and fell back to the shipped
// `always-ask`, while the same project's own checkout answered allow-all. The question is about the project, not
// about which of its checkouts it was asked from. Pinned on the route an assistant and the pre-push hook both ask.
test("allow-push resolves a worktree of a project to that project's controls", async (t) => {
  const board = await makeBoard();
  try {
    await withPanel(board, configFor(board), async (panel) => {
      await waitForRepo(panel.base, "it-app", "git.sefl.com/IT");
      const on = await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "new", value: "allow-all" } });
      assert.equal(on.status, 200, on.text);
      const repo = path.join(board.repos, "it-app");
      const tree = path.join(repo, ".worktrees", "work-1a2b3c");
      runGit(repo, ["worktree", "add", "-q", "-b", "wtgui/work-1a2b3c", tree]);

      const ask = (p) =>
        fetch(`${panel.base}/api/remote-write/allow-push?path=${encodeURIComponent(slash(p))}&branch=${encodeURIComponent("wtgui/work-1a2b3c")}&new=1`).then((r) => r.json());
      const fromTree = await ask(tree);
      assert.equal(fromTree.project, "it-app", "a worktree of the project belongs to the project");
      assert.equal(fromTree.permission, "allow", "…and its own control decides, not the shipped default");
      assert.equal(fromTree.newSource, "project", "the answer names the project as the source");
      assert.equal(fromTree.path, slash(tree), "the answer echoes the tree that was asked about");

      // The checkout keeps answering as it did: the longest-prefix rule adds the tree, it does not move the project.
      const fromCheckout = await ask(board.paths["it-app"]);
      assert.equal(fromCheckout.project, "it-app");
      assert.equal(fromCheckout.permission, "allow");
      assert.equal(fromCheckout.newSource, "project");
    });
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

// A row with no path has to survive a BOOT, or the writer has traded a gate failure for a setting that disappears on
// the next start. It does: the config is read, discovery finds the repository under a root by name, and the merge is
// by name — `{ ...scanned, ...configured }` — so the path comes from the scan and the setting from the row.
test("a NAME-only row still resolves after the panel boots the config the route wrote", async (t) => {
  const board = await makeBoard({ late: true });
  try {
    const first = await boot({ dir: board.dir, keep: true, config: configFor(board) });
    try {
      await waitForProject(first.base, LATE);
      const saved = await post(first.base, "/api/settings/push-project", { body: { project: LATE, kind: "existing", value: "allow-name-gate" } });
      assert.equal(saved.status, 200, saved.text);
    } finally {
      await first.stop();
    }
    const written = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
    assert.deepEqual(written.projects.find((p) => p.name === LATE), { name: LATE, pushExistingBranches: "allow-name-gate" });

    const second = await boot({ dir: board.dir, keep: true, reuseConfig: true });
    try {
      // The board answers from its discovery CACHE first and merges the config rows in on the first sweep, which lands
      // well after a boot — half a minute on a quiet box, closer to two on a loaded one. The timeout is that clock, not
      // the resolver's.
      const state = await waitForState(
        second.base,
        (s) => s.settings?.pushPermissions?.projects?.[LATE]?.existingBranches === "allow-name-gate",
        "the name-only row to resolve after a boot",
        { timeout: 240_000 },
      );
      assert.equal(state.settings.pushPermissions.projects[LATE].existingSource, "project", "it is still the project's own answer");
      // And the project itself is fully on the board: the path discovery merged in is the scanned one.
      const project = (state.projects || []).find((p) => p.name === LATE);
      assert.ok(project, "the board draws the project");
      assert.equal(slash(project.path).toLowerCase(), slash(board.paths[LATE]).toLowerCase());
    } finally {
      await second.stop();
    }
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

test("POST /api/settings/push-repo writes the repository defaults and its force-override", async (t) => {
  const board = await makeBoard();
  try {
    await withPanel(board, configFor(board), async (panel) => {
      const repo = await post(panel.base, "/api/settings/push-repo", { body: { repo: "git.sefl.com/IT", kind: "existing", value: "allow-all" } });
      assert.equal(repo.status, 200, repo.text);
      assert.equal(repo.json.record.existingBranches, "allow-all");
      let live = await waitForRepo(panel.base, "it-app", "git.sefl.com/IT");
      assert.equal(live.pushPermissions.repos["git.sefl.com/IT"].existingBranches, "allow-all");
      assert.equal(live.pushPermissions.projects["it-app"].existingBranches, "allow-all", "a project that states nothing inherits it");
      assert.equal(live.pushPermissions.projects["it-app"].existingSource, "repo");
      assert.equal(live.pushPermissions.projects["sa-app"].existingBranches, "always-ask", "the SA repository has its own record");

      // The same save reaches the frame /api/state answers, not only /api/config (queue row 1384): a write that only
      // broadcasts leaves the poll after it describing the repository from before the save.
      const stateAfterRepo = await (await fetch(`${panel.base}/api/state`)).json();
      assert.equal(stateAfterRepo.settings.pushPermissions.repos["git.sefl.com/IT"].existingBranches, "allow-all", "/api/state answers the repository save too");

      // A project's own value wins while the force-override is off…
      const own = await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "existing", value: "allow-name-gate" } });
      assert.equal(own.status, 200, own.text);
      live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.projects["it-app"].existingBranches, "allow-name-gate");

      // …and stops winning the moment the repository forces its values.
      const forced = await post(panel.base, "/api/settings/push-repo", { body: { repo: "git.sefl.com/IT", force: true } });
      assert.equal(forced.status, 200, forced.text);
      live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.repos["git.sefl.com/IT"].force, true);
      assert.equal(live.pushPermissions.projects["it-app"].forced, true, "the card renders disabled on this");
      assert.equal(live.pushPermissions.projects["it-app"].existingBranches, "allow-all", "the repo's value is in force");

      // A write to a project the repository owns is refused while the override is on: the disabled select and the
      // route must tell the same story.
      const refused = await post(panel.base, "/api/settings/push-project", { body: { project: "it-app", kind: "new", value: "allow-all" } });
      assert.equal(refused.status, 409, refused.text);
      assert.match(refused.json.error, /force-override/);
      assert.match(refused.json.error, /git\.sefl\.com\/IT/);

      // `never` is still absolute: the forced repo is allow-all, the project says never, and never wins.
      const written = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
      written.projects.find((p) => p.name === "it-app").pushExistingBranches = "never";
      // (written directly: the ROUTE refuses while the override is on, which is the point of the 409 above)
      const { writeFileSync } = await import("node:fs");
      writeFileSync(path.join(board.dir, "config.json"), `${JSON.stringify(written, null, 2)}\n`);
      const reload = await post(panel.base, "/api/reload", { body: {} });
      assert.ok([200, 202, 204].includes(reload.status), `reload answered ${reload.status}`);
      live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.projects["it-app"].existingBranches, "never", "never beats the force-override");
      assert.equal(live.pushPermissions.projects["it-app"].forced, true, "the override is still on — it just cannot open a never");

      // A repository key and a force value the model cannot read are refusals.
      assert.equal((await post(panel.base, "/api/settings/push-repo", { body: { repo: "git.sefl.com/XX", force: true } })).status, 400);
      assert.equal((await post(panel.base, "/api/settings/push-repo", { body: { repo: "other", force: "yes" } })).status, 400);
    });
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

test("the legacy config keys are read, mapped, and left on disk", async (t) => {
  const board = await makeBoard();
  try {
    const cfg = configFor(board);
    // An install that never knew the new controls: a global allow, one project that says deny, one that turned the
    // old per-remote switch on. The page must draw the four-way pair the old file MEANS.
    cfg.remoteBranchPolicy = "allow";
    cfg.projects = cfg.projects.map((p) =>
      p.name === "sa-app" ? { ...p, remoteBranchPolicy: "deny" } : p.name === "gh-app" ? { ...p, allowPushWithoutAsking: true } : p,
    );
    await withPanel(board, cfg, async (panel) => {
      const live = await settingsOf(panel.base);
      assert.equal(live.pushPermissions.projects["it-app"].newBranches, "allow-all", "the global allow is both allow-all");
      assert.equal(live.pushPermissions.projects["it-app"].existingBranches, "allow-all");
      assert.equal(live.pushPermissions.projects["sa-app"].newBranches, "never", "the project's legacy deny is never");
      assert.equal(live.pushPermissions.projects["gh-app"].newBranches, "allow-all", "the old per-project switch is allow-all");
      assert.equal(live.pushPermissions.projects["other-app"].newBranches, "allow-all", "an unstated project inherits the global legacy value");
      // Nothing was written: migration happens on READ, so a downgrade still finds the file it wrote.
      const written = JSON.parse(readFileSync(path.join(board.dir, "config.json"), "utf8"));
      assert.equal(written.remoteBranchPolicy, "allow");
      assert.equal("pushPermissions" in written, false);
      assert.equal("pushNewBranches" in written.projects.find((p) => p.name === "it-app"), false);
    });
  } finally {
    try {
      await rm(board.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // A scan's git child can hold a repo for a moment after the panel stops; a temp dir the OS clears is not a
      // test failure.
    }
  }
});

// ---- 7–8: the page -------------------------------------------------------------------------------------------
function pageRegion() {
  const begin = src.indexOf("// ---- push permissions: the two controls");
  assert.ok(begin >= 0, "public/app.js carries the push-permissions region");
  const end = src.indexOf("// ---- end push permissions", begin);
  assert.ok(end > begin, "and its end marker");
  return src.slice(src.indexOf("\n", begin) + 1, end);
}

function pageWith(settings) {
  const region = pageRegion();
  const document = {
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    activeElement: null,
  };
  const $ = () => null;
  const state = { settings: { pushPermissions: settings } };
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const apiFetch = async () => ({ ok: true, json: async () => ({}) });
  const showBanner = () => {};
  const CSS = { escape: (s) => String(s) };
  return new Function("state", "$", "esc", "apiFetch", "showBanner", "document", "CSS", `${region}\nreturn { pushControlsHtml, pushOptionsHtml, pushRepoSectionHtml, paintPushPermissions, PUSH_REPO_ORDER };`)(
    state,
    $,
    esc,
    apiFetch,
    showBanner,
    document,
    CSS,
  );
}

const BLOCK = {
  choices: ["allow-all", "allow-name-gate", "always-ask", "never"],
  labels: { "allow-all": "allow all", "allow-name-gate": "name gate", "always-ask": "always ask", never: "never" },
  defaultChoice: "always-ask",
  repos: {
    "git.sefl.com/IT": { key: "git.sefl.com/IT", label: "git.sefl.com/IT", newBranches: "allow-all", existingBranches: "always-ask", force: true, projects: ["it-app"] },
    "git.sefl.com/SA": { key: "git.sefl.com/SA", label: "git.sefl.com/SA", newBranches: "always-ask", existingBranches: "allow-name-gate", force: false, projects: ["sa-app"] },
    "github/JLRoper": { key: "github/JLRoper", label: "github/JLRoper", newBranches: "always-ask", existingBranches: "always-ask", force: false, projects: [] },
    other: { key: "other", label: "any other remote", newBranches: "always-ask", existingBranches: "always-ask", force: false, projects: ["other-app"] },
    none: { key: "none", label: "no remote at all", newBranches: "always-ask", existingBranches: "always-ask", force: false, projects: ["no-remote"] },
  },
  projects: {
    "it-app": { repo: "git.sefl.com/IT", repoLabel: "git.sefl.com/IT", newBranches: "allow-all", existingBranches: "always-ask", forced: true },
    "sa-app": { repo: "git.sefl.com/SA", repoLabel: "git.sefl.com/SA", newBranches: "always-ask", existingBranches: "allow-name-gate", forced: false },
  },
};

test("the card draws both controls — and draws them disabled with a note under a force-override", () => {
  const page = pageWith(BLOCK);
  const forced = page.pushControlsHtml("it-app");
  assert.equal((forced.match(/data-push-kind="new"/g) || []).length, 1, "a NEW control");
  assert.equal((forced.match(/data-push-kind="existing"/g) || []).length, 1, "and an EXISTING control");
  assert.equal((forced.match(/ disabled/g) || []).length, 2, "both render disabled, not one");
  assert.match(forced, /repo setting in force/, "and the one-line note says why");
  assert.match(forced, /git\.sefl\.com\/IT/, "the note names the repository, not just \"the repo\"");
  assert.equal((forced.match(/<option/g) || []).length, 8, "each select offers exactly the four values");

  const free = page.pushControlsHtml("sa-app");
  assert.doesNotMatch(free, /disabled/, "no force-override, no disabled select");
  assert.doesNotMatch(free, /repo setting in force/);
  assert.match(free, /value="allow-name-gate" selected/, "the resolved value is the selected option");
  assert.match(page.pushOptionsHtml("never"), /value="never" selected/);
});

test("the Settings → Repo tab carries a section per remote repository, and the retired controls are gone", () => {
  const page = pageWith(BLOCK);
  assert.deepEqual(page.PUSH_REPO_ORDER, ["git.sefl.com/IT", "git.sefl.com/SA", "github/JLRoper", "other", "none"]);
  const it = page.pushRepoSectionHtml("git.sefl.com/IT", BLOCK.repos["git.sefl.com/IT"]);
  assert.match(it, /<details/, "a collapsible section");
  assert.match(it, /data-push-repo-kind="new"/, "its new-branch default");
  assert.match(it, /data-push-repo-kind="existing"/, "its existing-branch default");
  assert.match(it, /data-push-force="git\.sefl\.com\/IT" checked/, "the force-override toggle, checked where it is on");
  assert.match(it, /force these values for every project/);
  assert.match(it, /1 project: it-app/, "and it names the projects it governs");
  assert.match(page.pushRepoSectionHtml("other", BLOCK.repos.other), /any other remote/);
  const none = page.pushRepoSectionHtml("none", BLOCK.repos.none);
  assert.match(none, /no remote at all/);
  assert.match(page.pushRepoSectionHtml("none", { ...BLOCK.repos.none, projects: [] }), /no project on this board has no remote at all/, "the no-remote section is explicit rather than empty");
  assert.match(page.pushRepoSectionHtml("github/JLRoper", BLOCK.repos["github/JLRoper"]), /0 projects/, "a named repository with no projects still has its section");

  // The old model's two controls are gone from the markup and from the page.
  assert.doesNotMatch(html, /id="remote-policy"/, "the global Remote branches select is gone");
  assert.doesNotMatch(html, /id="remote-switch-rows"/, "the per-project switch list is gone");
  assert.doesNotMatch(src, /data-remote-allow/, "and no checkbox reads the old switch");
  assert.doesNotMatch(src, /saveRemotePolicy|remote-switch-count/, "nor its writer or count");
  assert.match(html, /data-settings-tab="repo"/);
  assert.match(html, />Repo</, "the tab is labelled Repo");
  assert.match(html, /data-settings-group="repo"/);
});
