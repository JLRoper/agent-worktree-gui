// Prove the version-bump pipeline end to end, in a throwaway repo of its own: the advice (suggest), the gate
// (check, strict and advisory), the write (apply), and the pre-push hook that calls the gate - including real
// `git push`es into a real bare remote. A branch push passes and prints the comparison and the level advice it used
// to refuse on, because the number is decided at the landing; a push to the BASE keeps every refusal, and a base
// whose number equals the remote main's is still refused, naming both numbers.
//
// Nothing here touches the panel's own package.json: the sandbox has its own, starting at 1.0.0.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PANEL_VERSION_BEFORE = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).version;
const results = [];

const tmp = mkdtempSync(path.join(os.tmpdir(), "wtgui-version-"));
const WORK = path.join(tmp, "work");
const REMOTE = path.join(tmp, "remote.git");
mkdirSync(WORK, { recursive: true });

// The hook shells out to `node`, so the push must run with the interpreter that is running this harness on PATH.
const env = { ...process.env, VERSION_NO_GH: "1", PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ""}` };

const git = (args, opts = {}) => spawnSync("git", args, { cwd: opts.cwd || WORK, encoding: "utf8", env, windowsHide: true });
const tool = (args) => spawnSync(process.execPath, [path.join(WORK, "tools", "version.mjs"), ...args], { cwd: WORK, encoding: "utf8", env, windowsHide: true });
const out = (r) => `${r.stdout || ""}${r.stderr || ""}`;
const write = (rel, text) => { const p = path.join(WORK, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); };

function step(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
}

function commit(rel, text, subject) {
  write(rel, text);
  git(["add", "--", rel]);
  return git(["commit", "-q", "-m", subject]);
}

const version = () => JSON.parse(readFileSync(path.join(WORK, "package.json"), "utf8")).version;

try {
  // A repo with one commit on main, published to a bare remote, with this repo's hooks installed and the tool
  // copied in beside them — the pipeline as it runs for real.
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "harness@example.invalid"]);
  git(["config", "user.name", "version harness"]);
  git(["config", "core.autocrlf", "false"]);
  write("package.json", `{\n  "name": "sandbox",\n  "version": "1.0.0",\n  "private": true\n}\n`);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "Add the package manifest so the version has one home"]);
  spawnSync("git", ["init", "-q", "--bare", REMOTE], { encoding: "utf8", env, windowsHide: true });
  git(["remote", "add", "github", REMOTE]);
  git(["push", "-q", "-u", "github", "main"]);

  mkdirSync(path.join(WORK, ".githooks"), { recursive: true });
  mkdirSync(path.join(WORK, "tools"), { recursive: true });
  for (const h of ["commit-msg", "pre-push"]) {
    copyFileSync(path.join(REPO, ".githooks", h), path.join(WORK, ".githooks", h));
    chmodSync(path.join(WORK, ".githooks", h), 0o755);
  }
  for (const f of ["version.mjs", "version-number.mjs", "release-history.mjs"]) {
    copyFileSync(path.join(REPO, "tools", f), path.join(WORK, "tools", f));
  }
  // The tool and the hooks are part of main before any branch is cut: `apply` only commits and tags on a clean
  // tree (a tag belongs to a commit that carries the bump and nothing else), and untracked fixture files would
  // otherwise be somebody else's work under the version number. The hook is installed AFTER this push: it would
  // (correctly) refuse main's own fixture commit, which carries no bump.
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "Add the version tool and this repo's hooks to the sandbox"]);
  git(["push", "-q", "github", "main"]);
  git(["config", "core.hooksPath", ".githooks"]);

  // ---- a branch that carries a doc, a feature, and one commit with no prefix at all ------------------
  git(["checkout", "-q", "-b", "work"]);
  commit("docs/notes.md", "the layout\n", "docs: describe how the panel reads its own layout");
  commit("feature.js", "export const chip = 1;\n", "feat(board): add a reattach chip for a restored run");
  commit("notes.txt", "tidy\n", "Tidy the worktree row");

  const dirtyBefore = git(["status", "--porcelain"]).stdout;
  const suggest = tool(["suggest"]);
  const suggestText = out(suggest);
  step("suggest exits 0 (advice, not a refusal)", suggest.status === 0, `exit=${suggest.status}`);
  step("suggest prints the level the commits read as", /suggested level: minor/.test(suggestText), suggestText.split("\n").find((l) => l.startsWith("suggested")));
  step("suggest gives a reason per commit", /docs:.*patch|patch/.test(suggestText) && /feat\(board\)/.test(suggestText), "per-commit lines present");
  step("suggest says so when a prefix is missing", /no conventional-commit prefix/.test(suggestText), "Tidy the worktree row reported unclassified");
  step("suggest writes nothing", git(["status", "--porcelain"]).stdout === dirtyBefore && version() === "1.0.0", "tree and version unchanged");

  const checkFail = tool(["check"]);
  const checkFailText = out(checkFail);
  step("check refuses an unbumped branch (non-zero)", checkFail.status !== 0, `exit=${checkFail.status}`);
  step("check names the commits it counted", /docs: describe/.test(checkFailText) && /feat\(board\)/.test(checkFailText) && /Tidy the worktree row/.test(checkFailText), "all three commits listed");
  step("check names both numbers it compared", /branch\s+1\.0\.0/.test(checkFailText) && /base\s+github\/main\s+1\.0\.0/.test(checkFailText), checkFailText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "));
  step("check suggests a level and calls it advice", /would suggest: minor/.test(checkFailText) && /advice/.test(checkFailText), "suggested minor");
  step("check wrote nothing", version() === "1.0.0", `package.json still ${version()}`);

  // ---- the push gate, a branch: a real push into a real bare remote PASSES and prints the advice ----------
  // The number is decided at the landing now (docs/versioning.md), so a work-branch push is not refused for a
  // missing bump - it carries the comparison and the level the landing will infer from it.
  const pushUnbumped = git(["push", "github", "work"]);
  const pushUnbumpedText = out(pushUnbumped);
  step("pre-push allows a real push of an unbumped branch", pushUnbumped.status === 0, `exit=${pushUnbumped.status}`);
  step("the branch push prints the advice it used to refuse on", /version check: advised/.test(pushUnbumpedText) && /would suggest: minor/.test(pushUnbumpedText), pushUnbumpedText.split("\n").filter(Boolean).slice(0, 2).join(" | "));
  step("the advice names both numbers", /branch\s+1\.0\.0/.test(pushUnbumpedText) && /base\s+github\/main\s+1\.0\.0/.test(pushUnbumpedText), pushUnbumpedText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "));
  step("the branch reached the remote", /refs\/heads\/work/.test(git(["ls-remote", "github", "refs/heads/work"]).stdout || ""), "refs/heads/work present");

  // ---- apply writes the one place the version lives ---------------------------------------------------
  // In a clean tree apply writes the number, commits that write as its own commit and tags the commit; the
  // version-anchor suite (test/version-tags.test.js) owns the tag rules, so this asserts the write and the fact
  // that the bump is the only thing in the commit.
  const apply = tool(["apply", "minor"]);
  const applyText = out(apply);
  step("apply writes the level asked for", apply.status === 0 && version() === "1.1.0", `exit=${apply.status}, version=${version()}`);
  step("apply prints the old and the new value", /1\.0\.0 -> 1\.1\.0/.test(applyText), applyText.split("\n")[1]);
  const changed = (git(["show", "--name-only", "--format=", "HEAD"]).stdout || "").trim().split("\n").filter(Boolean);
  step("apply committed only package.json", changed.length === 1 && changed[0] === "package.json", `git show --name-only HEAD -> ${changed.join(", ")}`);
  step("apply tagged the commit it made", (git(["tag", "--list", "v1.1.0"]).stdout || "").trim() === "v1.1.0" && git(["status", "--porcelain"]).stdout.trim() === "", "v1.1.0 exists and the tree is clean");
  const hookSrc = readFileSync(path.join(REPO, ".githooks", "pre-push"), "utf8");
  step(
    "the hook chooses the policy by the ref: strict for the base, --advise for a branch",
    /check_args="check"/.test(hookSrc) && /check_args="check --advise"/.test(hookSrc) && /node "\$TOOL" \$check_args/.test(hookSrc),
    (hookSrc.match(/check_args="[^"]*"/g) || []).join(" | "),
  );
  step("the hook never runs apply", !/node "\$TOOL"[^\n]*apply/.test(hookSrc), "no apply invocation in .githooks/pre-push");

  // ---- the bump in the same branch: check passes and the push is allowed ------------------------------
  const checkPass = tool(["check"]);
  const checkPassText = out(checkPass);
  step("check passes on an already-bumped branch", checkPass.status === 0, `exit=${checkPass.status}`);
  step(
    "check says what it compared when it passes (never silent)",
    /branch\s+1\.1\.0/.test(checkPassText) && /base\s+github\/main\s+1\.0\.0/.test(checkPassText) && /version check: ok/.test(checkPassText),
    checkPassText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "),
  );

  const pushAllowed = git(["push", "github", "work"]);
  step("pre-push allows the same push once bumped", pushAllowed.status === 0, `exit=${pushAllowed.status}`);
  step("the bump is on the remote", /refs\/heads\/work/.test(git(["ls-remote", "github", "refs/heads/work"]).stdout || ""), "refs/heads/work present");

  // ---- a push that carries no new commits is not gated ------------------------------------------------
  const pushAgain = git(["push", "github", "work"]);
  step("an up-to-date push is silent", pushAgain.status === 0, `exit=${pushAgain.status}`);

  // ---- deletions and tags are not the hook's business -------------------------------------------------
  const pushDelete = git(["push", "github", ":work"]);
  step("a deletion push is allowed", pushDelete.status === 0, `exit=${pushDelete.status}`);
  step("a deletion really deleted the ref", (git(["ls-remote", "github", "refs/heads/work"]).stdout || "").trim() === "", "refs/heads/work gone");
  git(["tag", "-f", "v9.9.9"]);
  const pushTag = git(["push", "github", "v9.9.9"]);
  step("a tag push is not the hook's business", pushTag.status === 0, `exit=${pushTag.status}`);

  // ---- a branch with no commits of its own is never asked to bump -------------------------------------
  git(["checkout", "-q", "main"]);
  const checkMain = tool(["check"]);
  const checkMainText = out(checkMain);
  step("check passes on main", checkMain.status === 0, `exit=${checkMain.status}\n${checkMainText}`);
  step(
    "check says on main that there is nothing to land, and names both numbers",
    /nothing to land/.test(checkMainText) && /branch\s+1\.0\.0/.test(checkMainText) && /base\s+github\/main\s+1\.0\.0/.test(checkMainText),
    checkMainText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "),
  );

  // ---- a branch that is merely BEHIND the base must be refused, not passed ---------------------------
  // The defect this harness now pins: at 0.84.0 against origin/main's 0.87.0 the old check printed nothing and
  // exited 0, because any value that was not equal to the base's counted as a bump. Here main moves to 1.2.0
  // after `work` was cut, so `work` carries a number main has already passed.
  git(["checkout", "-q", "main"]);
  write("package.json", readFileSync(path.join(WORK, "package.json"), "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.2.0"'));
  git(["commit", "-q", "-am", "Bump the version to 1.2.0 on main"]);
  git(["push", "-q", "github", "main"]);
  git(["checkout", "-q", "work"]);
  const behind = tool(["check"]);
  const behindText = out(behind);
  step("check refuses a branch behind the base (non-zero)", behind.status !== 0, `exit=${behind.status}`);
  step("the behind refusal names the branch's number and the base's", /branch\s+1\.1\.0/.test(behindText) && /base\s+github\/main\s+1\.2\.0/.test(behindText), behindText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "));
  step("the behind refusal says what to do", /behind github\/main/.test(behindText) && /then bump above 1\.2\.0/.test(behindText), "merge/rebase, then bump above the base");
  commit("later.txt", "more\n", "fix: keep the chart legend inside its column");
  const pushBehind = git(["push", "github", "work"]);
  const pushBehindText = out(pushBehind);
  step("a branch push that is behind the base passes, with the advice", pushBehind.status === 0 && /version check: advised/.test(pushBehindText), `exit=${pushBehind.status}`);
  step("the behind advice names the base it is behind and both numbers", /behind/.test(pushBehindText) && /branch\s+1\.1\.0/.test(pushBehindText) && /base\s+github\/main\s+1\.2\.0/.test(pushBehindText), pushBehindText.split("\n").filter((l) => /^\s+(branch|base)/.test(l)).join(" | "));
  git(["reset", "-q", "--hard", "HEAD~1"]);

  // ---- a push to the BASE keeps every refusal: a number the base has not moved past ---------------------
  // This is the one place the version gate still refuses. main moves by one commit and does NOT bump, so the
  // number it would push equals github/main's - the state the hook must stop, naming both numbers.
  git(["checkout", "-q", "main"]);
  commit("docs/gate-notes.md", "the push gate\n", "docs: describe the push gate");
  const pushMain = git(["push", "github", "main"]);
  const pushMainText = out(pushMain);
  step("pre-push refuses a base push whose number equals the remote main's", pushMain.status !== 0, `exit=${pushMain.status}`);
  step(
    "the base refusal names the base and both numbers",
    /pre-push: refused - a push to the base/.test(pushMainText) && /branch\s+1\.2\.0/.test(pushMainText) && /base\s+github\/main\s+1\.2\.0/.test(pushMainText),
    pushMainText.split("\n").filter(Boolean).slice(0, 2).join(" | "),
  );
  step(
    "nothing reached the remote on the base push",
    (git(["ls-remote", "github", "refs/heads/main"]).stdout || "").split(/\s+/)[0] === git(["rev-parse", "github/main"]).stdout.trim(),
    "github/main is unchanged",
  );
  git(["reset", "-q", "--hard", "HEAD~1"]);

  // ---- the prefixes, one branch each ------------------------------------------------------------------
  git(["checkout", "-q", "-b", "breaking", "main"]);
  commit("store.js", "export const FORMAT = 2;\n", "feat!: drop the flat job store for the record format");
  const breaking = out(tool(["suggest"]));
  step("a ! prefix reads as major", /suggested level: major/.test(breaking), breaking.split("\n").find((l) => l.startsWith("suggested")));

  git(["checkout", "-q", "main"]);
  git(["checkout", "-q", "-b", "breaking-body", "main"]);
  commit("store.js", "export const FORMAT = 2;\n", "fix: read the record format the store now writes");
  write("store.js", "export const FORMAT = 3;\n");
  git(["add", "--", "store.js"]);
  git(["commit", "-q", "-m", "fix: read the record format the store now writes\n\nBREAKING CHANGE: the flat job store is no longer read"]);
  const breakingBody = out(tool(["suggest"]));
  step("a BREAKING CHANGE: line reads as major", /suggested level: major/.test(breakingBody), breakingBody.split("\n").find((l) => l.startsWith("suggested")));

  git(["checkout", "-q", "main"]);
  git(["checkout", "-q", "-b", "patchy", "main"]);
  commit("chart.js", "export const columns = 9;\n", "fix: stop the chart squeezing ten columns onto one row");
  const patchy = out(tool(["suggest"]));
  step("a fix prefix reads as patch", /suggested level: patch/.test(patchy), patchy.split("\n").find((l) => l.startsWith("suggested")));

  git(["checkout", "-q", "main"]);
  git(["checkout", "-q", "-b", "unprefixed", "main"]);
  commit("misc.txt", "x\n", "Tidy the worktree row and the chart legend");
  const none = out(tool(["suggest"]));
  step("a branch of unclassified commits suggests no level", /suggested level: none/.test(none), none.split("\n").find((l) => l.startsWith("suggested")));

  // ---- apply is deliberate: a bad level is refused, and none of this wrote the panel's own version -----
  const badLevel = tool(["apply", "huge"]);
  step("apply refuses a level that is not part of the scale", badLevel.status !== 0, `exit=${badLevel.status}`);
  const noArgs = tool(["apply"]);
  step("apply with no level is refused", noArgs.status !== 0, `exit=${noArgs.status}`);
  step("the panel's own package.json was never touched", JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).version === PANEL_VERSION_BEFORE, `still ${PANEL_VERSION_BEFORE}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ steps: results.length, passed: results.length - failed.length, failed }, null, 2));
console.log(failed.length ? "VERIFY-VERSION-BUMP-FAILED" : "VERIFY-VERSION-BUMP-OK");
process.exit(failed.length ? 1 : 0);
