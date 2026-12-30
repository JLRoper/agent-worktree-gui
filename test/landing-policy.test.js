// A project's LANDING POLICY: pr-only by default, self-merge where the repository is the reader's own, and
// sefl-promote where a SEFL reviewer merges and a manager runs the Promote Que job, neither of which an agent does.
//
// What is pinned here, each one a way the feature can look right and be wrong:
//
//   1. the WALK: the project's own value, then its remote repository's, then the shipped pr-only - each scope beating
//      the one below it, and absence reading as not recorded rather than as permission to merge;
//   2. the SAVE: a mode is accepted, an empty value clears the project's own key (so the repository decides again),
//      and a word nobody knows is refused with the list;
//   3. the PARAGRAPH: a turnover container is told the park sentence under pr-only, the land sentence under
//      self-merge, and the promote sentence under sefl-promote, because a row that merges on nobody's word is what
//      this feature exists to stop;
//   4. the ROUTE: 200/400/403/404/405, and the read answers the mode IN FORCE and where it came from;
//   5. the CHIP: drawn beside the gate's, saying the resolved mode and the source, and its bar posting the one select.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import {
  DEFAULT_LANDING_MODE,
  LANDING_MODE_INFO,
  LANDING_MODES,
  LANDING_REPO_DEFAULTS,
  landingChipLabel,
  landingChipTitle,
  landingFrom,
  landingModeOrNull,
  projectLandingRow,
  resolveLanding,
  validateLanding,
} from "../lib/landing-policy.js";
import { LANDING_PATH, createProjectLandingRoutes, landingBase, landingOut } from "../routes/project-landing.js";
import { branchLandingLine } from "../lib/branch-policy.js";
import { boot, configureRepo, git as runGit, sliceRegion, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

after(stopBootedPanels);

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- 1: the walk ------------------------------------------------------------------------------------------------
test("the shipped default is pr-only, and absence is not a mode", () => {
  assert.equal(DEFAULT_LANDING_MODE, "pr-only");
  assert.deepEqual(LANDING_MODES, ["pr-only", "self-merge", "sefl-promote"]);
  // Junk is not a value: a number, an array, an unknown word and an absent key all read as "not recorded".
  for (const junk of [undefined, null, "", "merge", 3, true, ["self-merge"], { mode: "sometimes" }]) {
    assert.equal(landingModeOrNull(junk), null, `${JSON.stringify(junk)} is not a mode`);
    assert.equal(landingFrom({ landing: junk }), null);
  }
  // The stored forms the panel and a hand-edited file can both write.
  assert.equal(landingModeOrNull(" SELF-MERGE "), "self-merge");
  assert.deepEqual(landingFrom({ landing: "self-merge" }), { mode: "self-merge" });
  assert.deepEqual(landingFrom({ landing: { mode: "pr-only" } }), { mode: "pr-only" });

  // A project whose remote names neither shipped repository answers the shipped default, and says so.
  const plain = resolveLanding({ project: { name: "acme", remoteUrl: "ssh://host.example/acme.git", remote: "origin" }, gate: {} });
  assert.equal(plain.repo, "other");
  assert.equal(plain.mode, "pr-only");
  assert.equal(plain.source, "default");
  assert.equal(plain.repoMode, null);

  // No value anywhere at all - the assistant's turn, a project the board does not know - is still the default.
  assert.equal(resolveLanding({}).mode, "pr-only");
  assert.equal(resolveLanding({}).source, "default");
});

test("a repository value overrides the default, shipped or set in the panel", () => {
  // The shipped table: github/JLRoper is the reader's own account, so its PRs are the reader's to land.
  const gh = resolveLanding({ project: { name: "agent-worktree-gui", remoteUrl: "https://github.com/JLRoper/agent-worktree-gui.git", remote: "origin" }, gate: {} });
  assert.equal(gh.repo, "github/JLRoper");
  assert.equal(gh.mode, "self-merge");
  assert.equal(gh.source, "repo");
  assert.equal(gh.repoDefault, true);

  // A SEFL section ships pr-only, so its answer comes from the repository even though it matches the default's word.
  const sefl = resolveLanding({ project: { name: "menu", remoteUrl: "ssh://git.sefl.com:7999/IT/menu.git" }, gate: {} });
  assert.equal(sefl.repo, "git.sefl.com/IT");
  assert.equal(sefl.mode, "pr-only");
  assert.equal(sefl.source, "repo");

  // A config value wins over the shipped table, in both directions.
  const flipped = resolveLanding({ project: { name: "agent-worktree-gui", prRepo: "JLRoper/agent-worktree-gui" }, gate: { landingPermissions: { repos: { "github/JLRoper": "pr-only" } } } });
  assert.equal(flipped.mode, "pr-only");
  assert.equal(flipped.source, "repo");
  assert.equal(flipped.repoDefault, false, "a config value is not the shipped default");
  const lifted = resolveLanding({ project: { name: "acme", remoteUrl: "ssh://host.example/acme.git" }, gate: { landingPermissions: { repos: { other: "self-merge" } } } });
  assert.equal(lifted.mode, "self-merge");
  assert.equal(lifted.source, "repo");
  assert.equal(lifted.repoDefault, false);

  // The config ROW a project is cut from carries no remoteUrl, only its prRepo: the walk reads the same section from it,
  // which is how lib/jobs.js resolves the mode without the registry.
  const fromConfigRow = resolveLanding({ project: { name: "agent-worktree-gui", remote: "origin", prRepo: "JLRoper/agent-worktree-gui" }, gate: {} });
  assert.equal(fromConfigRow.repo, "github/JLRoper");
  assert.equal(fromConfigRow.mode, "self-merge");
});

test("a project value overrides the repository's", () => {
  const held = resolveLanding({ project: { name: "agent-worktree-gui", prRepo: "JLRoper/agent-worktree-gui", landing: "pr-only" }, gate: {} });
  assert.equal(held.mode, "pr-only");
  assert.equal(held.source, "project");
  assert.equal(held.projectMode, "pr-only");
  assert.equal(held.repoMode, "self-merge", "the repository's answer is still reported - it is what was overridden");
  // The same override in the other direction, on a repository that ships pr-only.
  const own = resolveLanding({ project: { name: "menu", remoteUrl: "ssh://git.sefl.com:7999/IT/menu.git", landing: { mode: "self-merge" } }, gate: {} });
  assert.equal(own.mode, "self-merge");
  assert.equal(own.source, "project");
});

test("the save accepts a mode, clears on empty, and refuses a word nobody knows", () => {
  assert.deepEqual(validateLanding("self-merge"), { mode: "self-merge" });
  assert.deepEqual(validateLanding({ mode: "pr-only" }), { mode: "pr-only" });
  assert.deepEqual(validateLanding(""), { mode: null }, "empty is the clear, not a refusal");
  assert.deepEqual(validateLanding(null), { mode: null });
  assert.match(validateLanding("merge").error, /pr-only, self-merge/);
  assert.match(validateLanding(7).error, /pr-only, self-merge/);

  const existing = { name: "menu", path: "/srv/repos/menu", gate: { fast: "mvn test", verify: [], full: "", fullPolicy: "never" } };
  assert.deepEqual(projectLandingRow(existing, "menu", "self-merge"), { ...existing, landing: { mode: "self-merge" } });
  assert.equal(existing.landing, undefined, "the row handed in is not mutated");
  // Clearing removes the key, because absence is what lets the repository decide.
  assert.deepEqual(projectLandingRow({ name: "menu", landing: { mode: "self-merge" } }, "menu", ""), { name: "menu" });
  // No path invented for a project config.json does not name yet: discovery owns where the repo is.
  assert.deepEqual(projectLandingRow(null, "menu", "pr-only"), { name: "menu", landing: { mode: "pr-only" } });
});

// ---- 2: the paragraph --------------------------------------------------------------------------------------------
test("pr-only composes the park sentence and self-merge composes the land sentence", () => {
  const base = { kind: "turnover", parent: "main", turnoverBranch: "feature/turnover", branch: "feature/turnover", policy: "allow" };
  const park = branchLandingLine(base);
  assert.match(park, /landing policy is PR-ONLY/);
  assert.match(park, /open the pull request and stop; the row then parks on the reviewer with the PR and head sha/);
  assert.match(park, /WAITING ON THE REVIEWER: <PR> at <sha>/, "the parked row's shape is named, so the composer does not invent one");
  assert.doesNotMatch(park, /read back MERGED/);
  assert.doesNotMatch(park, /project's own rule/, "the old guess-it-yourself sentence is gone");

  const land = branchLandingLine({ ...base, landing: "self-merge" });
  assert.match(land, /landing policy is SELF-MERGE/);
  assert.match(land, /open the pull request and land it with the repository's own `npm run land:pr` script where its package\.json has one, else by the authenticated REST merge as the signed-in user; either way, read back MERGED, and prove the touched files on origin\/main/);
  assert.doesNotMatch(land, /parks on the reviewer/);

  // A mode the caller passes as junk is the default, never a third state a worker has to guess at.
  const junk = branchLandingLine({ ...base, landing: "merge-it" });
  assert.match(junk, /landing policy is PR-ONLY/);

  // The mode changes NOTHING for a tree that is not the container: a research or implementation tree still lands locally.
  const research = branchLandingLine({ kind: "research", parent: "main", branch: "wtgui/research-a1b2c3", policy: "allow", landing: "self-merge" });
  assert.match(research, /This is a research tree/);
  assert.doesNotMatch(research, /landing policy is/);
});

// ---- 2b: the self-merge sentence is honest about the mechanism ---------------------------------------------------
// Two workers stopped on this sentence in a repository with no root package.json and no land tool: the mode named ONLY
// `npm run land:pr`, so the one command it gave could not run. The composer is handed a mode and nothing else, so its
// answer cannot depend on whether the project happens to carry a land script - it names the script WITH the condition
// that picks it, and the REST merge that needs no local script at all. These are the ways that can go wrong again.
test("a self-merge project with no land:pr script is told the REST merge, and no composer probes for one", () => {
  const base = { kind: "turnover", parent: "main", turnoverBranch: "feature/turnover", branch: "feature/turnover", policy: "allow" };
  const land = branchLandingLine({ ...base, landing: "self-merge", cwd: "scratch/one" });

  // 1. Both mechanisms, and the condition that picks between them - never one bare command.
  assert.match(land, /the repository's own `npm run land:pr` script where its package\.json has one/);
  assert.match(land, /else by the authenticated REST merge as the signed-in user/);
  assert.doesNotMatch(land, /land it with `npm run land:pr`, read back MERGED/, "the unconditional npm command is what stopped two workers in a repo with no package.json");

  // 2. The read-back and the proof bind BOTH mechanisms, not only the script.
  assert.match(land, /either way, read back MERGED, and prove the touched files on origin\/main/);

  // 3. The answer cannot depend on the tree it was composed for: the same mode composes the same policy line for a
  //    directory that does not exist, which is what "no probe at compose time" has to mean.
  const elsewhere = branchLandingLine({ ...base, landing: "self-merge", cwd: "scratch/two" });
  const policyOf = (line) => line.slice(line.indexOf("This project's landing policy is"), line.indexOf("Remote writes are allowed"));
  assert.ok(policyOf(land).length > 0, "the policy line is in the paragraph at all");
  assert.equal(policyOf(land), policyOf(elsewhere), "the composed policy is a function of the mode, not of the project on disk");

  // 4. And neither module can have grown a probe behind the test's back: composing reads no file and runs no command,
  //    so a project whose files are not on this host is composed exactly like one that is.
  for (const name of ["../lib/landing-policy.js", "../lib/branch-policy.js"]) {
    const source = readFileSync(new URL(name, import.meta.url), "utf8");
    assert.doesNotMatch(source, /node:fs|node:child_process|readFileSync|existsSync|execFileSync|spawnSync/, `${name} composes from the mode alone`);
  }

  // 5. The chip and the paragraph read the SAME resolved mode and quote the SAME sentence: a record lib/projects.js
  //    stamped cannot show one thing on the head line and brief a worker with another.
  const record = { name: "adf", landingMode: "self-merge", landingSource: "project", landingRepo: "github/JLRoper" };
  assert.equal(landingChipLabel(record.landingMode), "landing: self-merge");
  const title = landingChipTitle(record);
  assert.ok(title.includes(LANDING_MODE_INFO["self-merge"].sentence), "the tooltip quotes the sentence the composer used");
  assert.ok(land.includes(LANDING_MODE_INFO["self-merge"].sentence), "and the paragraph quotes that same sentence");

  // A pr-only project is untouched by this: it still parks, and names neither mechanism.
  const park = branchLandingLine({ ...base, landing: "pr-only" });
  assert.match(park, /landing policy is PR-ONLY/);
  assert.match(park, /parks on the reviewer with the PR and head sha/);
  assert.doesNotMatch(park, /land:pr|authenticated REST merge/);
});

// ---- 2c: the third mode, sefl-promote ---------------------------------------------------------------------------
// A SEFL repository moves its master twice: a reviewer merges the PR, and a manager promotes the green Promote Que job
// for the branch, carried by a CM. Neither half is an agent's to make, so the mode parks the row on the PROMOTE rather
// than on the reviewer. It is NOT shipped to any project: the repo table is untouched, so a git.sefl.com project still
// answers pr-only until the reader names the mode on its own row.
test("sefl-promote: the chip, the save and the paragraph park on the promote, and the shipped answer stays pr-only", () => {
  const info = LANDING_MODE_INFO["sefl-promote"];
  assert.ok(LANDING_MODES.includes("sefl-promote"), "the mode is in the list the page, the bar and the route read");
  assert.equal(info.label, "SEFL - Promote Que");
  assert.equal(info.short, "sefl-promote");
  assert.equal(
    info.sentence,
    "open the pull request and stop; a reviewer merges it to master; a manager promotes the green Jenkins Promote Que job for this branch, carried by a CM; no agent merges to master and no agent promotes",
  );
  assert.equal(info.note, "the row parks on WAITING ON THE PROMOTE, CM and Promote Que job named");
  // Every mode the list offers states all four fields: a bar drawing one with no words is the hole this test closes.
  for (const mode of LANDING_MODES) {
    for (const field of ["label", "short", "sentence", "note"]) {
      assert.ok(String(LANDING_MODE_INFO[mode]?.[field] || "").trim(), `${mode} states a ${field}`);
    }
  }

  // The save takes it, and a typo is refused with the list rather than saved as the default on a record that looks saved.
  assert.deepEqual(validateLanding("sefl-promote"), { mode: "sefl-promote" });
  assert.deepEqual(validateLanding({ mode: "sefl-promote" }), { mode: "sefl-promote" });
  for (const typo of ["sefl-promot", "seflpromote", "promote", "self-promote"]) {
    assert.match(validateLanding(typo).error, /pr-only, self-merge, sefl-promote/, `${typo} is refused with the list`);
  }
  // The stored form and the config row keep it.
  assert.deepEqual(landingFrom({ landing: "sefl-promote" }), { mode: "sefl-promote" });
  assert.deepEqual(projectLandingRow({ name: "menu" }, "menu", "sefl-promote"), { name: "menu", landing: { mode: "sefl-promote" } });

  // The chip: the short word on the pill, and the tooltip quoting the sentence and the park note.
  assert.equal(landingChipLabel("sefl-promote"), "landing: sefl-promote");
  const title = landingChipTitle({ name: "menu", landingMode: "sefl-promote", landingSource: "project", landingRepo: "git.sefl.com/IT" });
  assert.match(title, /^menu lands its turnover containers by sefl-promote - set on the project's own row\./);
  assert.ok(title.includes(info.sentence), "the tooltip quotes the sentence the composer uses");
  assert.ok(title.includes(info.note), "and the note names what the row parks on");
  assert.doesNotMatch(title, /land it yourself/, "nothing on this mode says an agent lands it");

  // THE SHIPPED ANSWER IS UNTOUCHED: no repo row and no project row is still pr-only, for both SEFL sections.
  assert.equal(DEFAULT_LANDING_MODE, "pr-only");
  assert.equal(LANDING_REPO_DEFAULTS["git.sefl.com/IT"], "pr-only");
  assert.equal(LANDING_REPO_DEFAULTS["git.sefl.com/SA"], "pr-only");
  const sefl = resolveLanding({ project: { name: "menu", remoteUrl: "ssh://git.sefl.com:7999/IT/menu.git" }, gate: {} });
  assert.equal(sefl.repo, "git.sefl.com/IT");
  assert.equal(sefl.mode, "pr-only");
  assert.equal(sefl.source, "repo");
  assert.equal(sefl.repoDefault, true, "a project with no row answers the shipped repository value");
  // A project that names it is the only way onto the mode, and the overridden repository answer is still reported.
  const named = resolveLanding({ project: { name: "menu", remoteUrl: "ssh://git.sefl.com:7999/IT/menu.git", landing: "sefl-promote" }, gate: {} });
  assert.equal(named.mode, "sefl-promote");
  assert.equal(named.source, "project");
  assert.equal(named.repoMode, "pr-only");

  // The composed LANDING paragraph carries the promote sentence and the park note, and never a word about landing it.
  const base = { kind: "turnover", parent: "main", turnoverBranch: "feature/turnover", branch: "feature/turnover", policy: "allow" };
  const line = branchLandingLine({ ...base, landing: "sefl-promote" });
  assert.ok(line.includes(`This project's landing policy is SEFL-PROMOTE: ${info.sentence} - ${info.note}.`), "the paragraph quotes the entry");
  assert.doesNotMatch(line, /land it yourself/);
  assert.doesNotMatch(line, /read back MERGED|authenticated REST merge|land:pr/);
  assert.doesNotMatch(line, /parks on the reviewer/);
  // A typo page-side or hand-written is the shipped default, never a fourth state a worker has to guess at.
  assert.match(branchLandingLine({ ...base, landing: "sefl-promot" }), /landing policy is PR-ONLY/);
});

// ---- 3: the route's contract, with a recorder instead of a socket ------------------------------------------------
function routeHarness({ body = {}, token = null, method = "POST", query = "" } = {}) {
  const sent = [];
  const calls = [];
  const registry = {
    projects: [
      { name: "gh", prRepo: "JLRoper/agent-worktree-gui" },
      { name: "plain", remoteUrl: "ssh://host.example/plain.git", remote: "origin" },
      { name: "menu", remoteUrl: "ssh://git.sefl.com:7999/IT/menu.git", remote: "origin" },
    ],
  };
  const config = { token, landingPermissions: { repos: { other: "pr-only" } } };
  const routes = createProjectLandingRoutes({
    getConfig: () => config,
    registry,
    setProjectLanding: async (name, mode) => {
      calls.push({ name, mode });
      const found = registry.projects.find((p) => p.name === name);
      if (!found) return { status: 404, error: "unknown project: nope" };
      if (mode) found.landing = { mode };
      else delete found.landing;
      const resolved = resolveLanding({ project: found, gate: config });
      return { ok: true, project: name, landing: found.landing || null, mode: resolved.mode, source: resolved.source };
    },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async () => body,
    authorised: (req) => req.authorised !== false,
  });
  const req = { method, url: `${LANDING_PATH}${query}`, authorised: true };
  return { routes, req, sent, calls, registry };
}

test("the route answers the mode in force, where it came from, and every refusal", async () => {
  // The list read: every project's resolved mode, so the page can draw a chip per project without a second call.
  {
    const h = routeHarness({ method: "GET" });
    assert.equal(await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`)), true);
    assert.equal(h.sent[0].status, 200);
    assert.deepEqual(h.sent[0].payload.projects, {
      gh: { mode: "self-merge", source: "repo", repo: "github/JLRoper" },
      plain: { mode: "pr-only", source: "repo", repo: "other" },
      menu: { mode: "pr-only", source: "repo", repo: "git.sefl.com/IT" },
    });
    assert.deepEqual(h.sent[0].payload.modes, LANDING_MODES);
    assert.equal(h.sent[0].payload.defaultMode, DEFAULT_LANDING_MODE);
  }
  // One project: its own block (null when it never stated one), the resolved mode, and the label the chip draws.
  {
    const h = routeHarness({ method: "GET" });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}?project=gh`));
    assert.equal(h.sent[0].status, 200);
    assert.equal(h.sent[0].payload.landing, null, "a project that states no mode has no block");
    assert.equal(h.sent[0].payload.mode, "self-merge");
    assert.equal(h.sent[0].payload.source, "repo");
    assert.equal(h.sent[0].payload.repoDefault, true);
    assert.equal(h.sent[0].payload.label, "landing: self-merge");
  }
  // A project the board does not carry is a 404, not an empty answer.
  {
    const h = routeHarness({ method: "GET" });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}?project=nope`));
    assert.equal(h.sent[0].status, 404);
    assert.match(h.sent[0].payload.error, /unknown project/);
  }
  // A save: the mode reaches the writer, and the answer carries what is now in force.
  {
    const h = routeHarness({ body: { project: "gh", landing: "pr-only" } });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 200);
    assert.deepEqual(h.calls[0], { name: "gh", mode: "pr-only" });
    assert.deepEqual(h.sent[0].payload.landing, { mode: "pr-only" });
    assert.equal(h.sent[0].payload.mode, "pr-only");
    assert.equal(h.sent[0].payload.source, "project");
    assert.equal(h.sent[0].payload.label, "landing: pr-only");
  }
  // The clear is a save with an empty value, and it reaches the writer as null.
  {
    const h = routeHarness({ body: { project: "gh", landing: "" } });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 200);
    assert.deepEqual(h.calls[0], { name: "gh", mode: null });
    assert.equal(h.sent[0].payload.mode, "self-merge", "the repository's answer decides again");
    assert.equal(h.sent[0].payload.source, "repo");
  }
  // The refusals: no project, no landing, a bad mode crossing nothing, an unknown project, a bad method, a bad token.
  {
    const h = routeHarness({ body: { landing: "self-merge" } });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /project is required/);
  }
  {
    const h = routeHarness({ body: { project: "gh" } });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /landing is required/);
  }
  {
    const h = routeHarness({ body: { project: "gh", landing: "merge-it" } });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /pr-only, self-merge/);
    assert.deepEqual(h.calls, [], "a refused mode never reaches the writer");
    assert.equal(h.sent[0].payload.mode, "self-merge", "the refusal carries what is still in force");
  }
  {
    const h = routeHarness({ method: "PUT" });
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 405);
    assert.match(h.sent[0].payload.error, /PUT is not allowed/);
  }
  {
    const h = routeHarness({ body: { project: "gh", landing: "pr-only" }, token: "tok-test-landing" });
    h.req.authorised = false;
    await h.routes(h.req, {}, LANDING_PATH, new URL(`http://x${LANDING_PATH}`));
    assert.equal(h.sent[0].status, 403);
    assert.deepEqual(h.calls, [], "an unauthorised save never reaches the writer");
  }
  // A path this prefix does not answer falls through to the rest of the chain.
  {
    const h = routeHarness({ method: "GET" });
    assert.equal(await h.routes(h.req, {}, "/api/project-gate", new URL("http://x/api/project-gate")), false);
    assert.deepEqual(h.sent, []);
  }
});

test("landingOut is the read's one shape, and landingBase is the one vocabulary", () => {
  const registry = { projects: [{ name: "gh", prRepo: "JLRoper/agent-worktree-gui", landing: { mode: "pr-only" } }, { name: "plain", remoteUrl: "ssh://host.example/plain.git" }] };
  const one = landingOut(registry, {}, "plain");
  assert.equal(one.mode, "pr-only");
  assert.equal(one.source, "default");
  assert.equal(one.landing, null);
  const own = landingOut(registry, {}, "gh");
  assert.deepEqual(own.landing, { mode: "pr-only" });
  assert.equal(own.source, "project");
  const missing = landingOut(registry, {}, "nope");
  assert.equal(missing.landing, null);
  assert.match(missing.error, /unknown project/);
  assert.deepEqual(landingBase().modes, LANDING_MODES);
  assert.equal(landingBase().modeLabels["pr-only"], "PR only - open it and stop");
  assert.equal(landingBase().defaultMode, "pr-only");
  assert.equal(landingChipLabel("self-merge"), "landing: self-merge");
});

// ---- 4: the chip and its bar, run out of the page's own section -------------------------------------------------
const scaffold = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");
const projectsSource = readFileSync(new URL("../public/board/project-order.js", import.meta.url), "utf8");
// The landing chip's press moved out of app.js into public/board/click-router.js (step 2.1), which the page loads
// immediately before app.js.
const appSource = [readFileSync(new URL("../public/board/click-router.js", import.meta.url), "utf8"), readFileSync(new URL("../public/app.js", import.meta.url), "utf8")].join("\n");
const css = readStyleSheets();
const landingCode = sliceRegion(scaffold, "the landing chip");

function uiHarness({ records = {}, selects = {}, answer = () => ({ ok: true, status: 200, body: {} }), projectNode = () => null } = {}) {
  const seen = { fetches: [] };
  const state = {
    projects: new Map(Object.entries(records).map(([name, rec]) => [name, { name, ...rec }])),
    bars: new Map(),
    landingBar: null,
  };
  const document = {
    querySelectorAll: (sel) => selects[sel] || [],
  };
  // The page's own field reader is a gate-region helper, so the landing region is handed the same one: a test that
  // re-implemented it could pass while the page read the wrong attribute.
  const gateFieldTyped = (name, attr) => {
    const key = attr.replace("data-", "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    for (const el of document.querySelectorAll(`[${attr}]`)) {
      if (String(el.dataset?.[key] || "") === String(name)) return String(el.value || "").trim();
    }
    return "";
  };
  const api = new Function(
    "state", "esc", "projectNode", "barsOf", "openBar", "closeBar", "repaintBars", "repaintBar", "apiFetch", "document", "gateFieldTyped",
    `${landingCode}\nreturn { landingOf, landingChipSig, landingChipHtml, refreshLandingChip, landingBarHtml, landingSummary, landingTitle, landingLine, landingModes, landingSentence, landingBarOpen, toggleLandingBar, closeLandingBar, saveProjectLanding };`,
  )(
    state,
    esc,
    projectNode,
    (name) => [...(state.bars.get(name) || [])],
    (name, kind) => state.bars.set(name, [...(state.bars.get(name) || []).filter((k) => k !== kind), kind]),
    (name) => state.bars.set(name, (state.bars.get(name) || []).filter((k) => k !== "landing")),
    () => {},
    () => {},
    async (url, opts = {}) => {
      seen.fetches.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      const r = await answer(seen.fetches.length, url, opts);
      return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body || {} };
    },
    document,
    gateFieldTyped,
  );
  return { api, state, seen };
}

test("the chip says the resolved mode beside the gate's, and its bar writes the one select", async () => {
  // A project the repository lifts to self-merge, with no block of its own: green, and the tooltip names the source.
  {
    const { api } = uiHarness({ records: { acme: { landingMode: "self-merge", landingSource: "repo", landingRepo: "github/JLRoper", landingRepoDefault: true } } });
    const html = api.landingChipHtml("acme");
    assert.match(html, /class="btn-landing is-self"/);
    assert.match(html, />landing: self-merge</);
    assert.match(html, /data-landing-project="acme"/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /the shipped default for github\/JLRoper/, "the tooltip says where the mode came from");
    assert.match(html, /read back MERGED and prove the touched files on origin\/main|read back MERGED, and prove the touched files on origin\/main/);
  }
  // A record that states nothing still draws the control, at the shipped default.
  {
    const { api } = uiHarness({ records: { acme: {} } });
    const html = api.landingChipHtml("acme");
    assert.match(html, /class="btn-landing"/);
    assert.doesNotMatch(html, /is-self/);
    assert.match(html, />landing: pr-only</);
    assert.match(html, /the panel's shipped default/);
    assert.match(html, /parks on the reviewer with the PR and head sha/);
  }
  // The bar: one select, the mode marked, and the sentence in force under it.
  {
    const { api, state } = uiHarness({ records: { acme: { landingMode: "pr-only", landingSource: "project" } } });
    state.bars.set("acme", ["landing"]);
    const bar = api.landingBarHtml("acme");
    assert.match(bar, /data-landing-bar="acme"/);
    assert.match(bar, /data-landing-mode="acme"/);
    assert.equal((bar.match(/<option /g) || []).length, LANDING_MODES.length, "one option per mode, and no more");
    assert.match(bar, /<option value="pr-only" selected/);
    assert.match(bar, /in force: open the pull request and stop/);
  }
  // The third mode draws on the same bar and pill from the page's own table, which is what a page that has not read
  // the route yet offers: every mode, its label, its sentence and the note naming what the row parks on.
  {
    const { api, state } = uiHarness({ records: { sefl: { landingMode: "sefl-promote", landingSource: "project" } } });
    state.bars.set("sefl", ["landing"]);
    const bar = api.landingBarHtml("sefl");
    assert.equal((bar.match(/<option /g) || []).length, LANDING_MODES.length, "one option per mode, the third included");
    assert.match(bar, /<option value="sefl-promote" selected/);
    assert.match(bar, /SEFL - Promote Que/);
    assert.match(bar, /in force: open the pull request and stop; a reviewer merges it to master/);
    assert.match(bar, /the row parks on WAITING ON THE PROMOTE/);
    assert.match(api.landingChipHtml("sefl"), />landing: sefl-promote</);
  }
  // Opening the bar reads the route and takes its vocabulary and its answer.
  {
    const { api, state, seen } = uiHarness({
      records: { acme: {} },
      answer: () => ({
        ok: true,
        status: 200,
        body: {
          modes: LANDING_MODES,
          modeLabels: { "pr-only": "PR only - open it and stop", "self-merge": "self-merge - land it yourself" },
          modeSentences: { "pr-only": "open the pull request and stop; the row then parks on the reviewer with the PR and head sha", "self-merge": "open the pull request and land it" },
          defaultMode: "pr-only",
          landing: null,
          mode: "self-merge",
          source: "repo",
          repoLabel: "github/JLRoper",
          repoDefault: true,
        },
      }),
    });
    await api.toggleLandingBar("acme");
    assert.equal(seen.fetches[0].url, "/api/project-landing?project=acme");
    assert.equal(api.landingBarOpen("acme"), true);
    assert.equal(state.projects.get("acme").landingMode, "self-merge");
    assert.equal(api.landingOf("acme"), "self-merge");
  }
  // Saving posts the one select, and the answer is what the chip then draws.
  {
    const { api, state, seen } = uiHarness({
      records: { acme: { landingMode: "pr-only", landingSource: "default" } },
      selects: { "[data-landing-mode]": [{ dataset: { landingMode: "acme" }, value: "self-merge" }] },
      answer: () => ({ ok: true, status: 200, body: { landing: { mode: "self-merge" }, mode: "self-merge", source: "project", label: "landing: self-merge" } }),
    });
    state.bars.set("acme", ["landing"]);
    state.landingBar = { project: "acme", busy: false, line: "", error: false };
    const ok = await api.saveProjectLanding("acme");
    assert.equal(ok, true);
    assert.deepEqual(seen.fetches[0], { url: "/api/project-landing", body: { project: "acme", landing: "self-merge" } });
    assert.equal(state.projects.get("acme").landingMode, "self-merge");
    assert.match(state.landingBar.line, /^landing saved: landing: self-merge/);
  }
  // A refusal keeps the route's own sentence on the bar.
  {
    const { api, state } = uiHarness({
      records: { acme: {} },
      selects: { "[data-landing-mode]": [{ dataset: { landingMode: "acme" }, value: "merge-it" }] },
      answer: () => ({ ok: false, status: 400, body: { error: "landing.mode must be one of pr-only, self-merge" } }),
    });
    state.bars.set("acme", ["landing"]);
    state.landingBar = { project: "acme", busy: false, line: "", error: false };
    const ok = await api.saveProjectLanding("acme");
    assert.equal(ok, false);
    assert.equal(state.landingBar.line, "landing.mode must be one of pr-only, self-merge");
    assert.equal(state.landingBar.error, true);
  }
});

test("the chip is in the project's head line, its press is wired, and the pill is the gate's", () => {
  assert.match(projectsSource, /\$\{gateChipHtml\(name\)\}\$\{landingChipHtml\(name\)\}\$\{boardChipHtml\(name\)\}/, "the landing chip sits beside the gate's");
  assert.match(projectsSource, /refreshLandingChip\(name\)/, "a snapshot repaints the chip");
  assert.match(appSource, /void toggleLandingBar\(rland\.dataset\.landingProject\)/, "the chip's press is wired");
  assert.match(appSource, /void saveProjectLanding\(rlSave\.dataset\.landingSave\)/, "the save is wired");
  assert.match(appSource, /closeLandingBar\(rlClose\.dataset\.landingClose\)/, "the close is wired");
  assert.match(scaffold, /if \(kind === "landing"\) return landingBarHtml\(name\);/, "the bar rides the shared stack");
  assert.match(scaffold, /if \(kind === "landing"\) return "\[data-landing-bar\]";/, "and the stack can find its node");
  assert.match(css, /button\.btn-landing\s*\{[^}]*padding: 1px 7px;[^}]*font: 10\.5px\/1\.6 var\(--mono\);[^}]*border-radius: 9px;/s, "the chip is the same pillow as the gate's");
  assert.match(css, /button\.btn-landing\.is-self\s*\{/);
  assert.match(css, /button\.btn-landing\.is-open/);
});

test("a snapshot repaints the landing chip only when its signature moved, and a chip that is not there is no error", () => {
  // `refreshChips` reaches for `refreshLandingChip` on every snapshot, so this is the chip's own refresh path driven
  // against the shipped body. `projectNode` is the only thing faked: the node comes back from it, and only a moved
  // signature may rewrite it - the contract the rules and board chips are held to in test/board-lookups.test.js.
  let chip = { dataset: { landingSig: "pr-only|default||0|0" }, outerHTML: null };
  const { api, state } = uiHarness({
    records: { acme: { landingMode: "pr-only", landingSource: "default" } },
    projectNode: () => chip,
  });
  assert.equal(api.landingChipSig("acme"), "pr-only|default||0|0", "the signature the chip carries is the one the page computes");
  api.refreshLandingChip("acme");
  assert.equal(chip.outerHTML, null, "a chip whose mode and source did not move is not rewritten");

  // The mode moved (a save in another tab arrives on the snapshot): one swap, and the new node is the self-merge chip.
  state.projects.set("acme", { name: "acme", landingMode: "self-merge", landingSource: "project" });
  api.refreshLandingChip("acme");
  assert.match(chip.outerHTML, /class="btn-landing is-self"/, "the new chip is drawn for the mode in force");
  assert.match(chip.outerHTML, /data-landing-sig="self-merge\|project\|\|0\|0"/, "and it carries the signature that stops the next refresh from rewriting it");

  // The section was rebuilt and this project has no chip: a snapshot is a no-op, not a throw.
  chip = null;
  api.refreshLandingChip("acme");
});

// ---- 5: the round trip through a real panel ---------------------------------------------------------------------
test("a save lands in config.json, reads back out of the route, and rides the next project record", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-landing-"));
  const repos = path.join(dir, "repos");
  mkdirSync(repos, { recursive: true });
  const repo = path.join(repos, "alpha");
  mkdirSync(repo, { recursive: true });
  runGit(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "alpha", private: true, scripts: { test: "node --test" } }, null, 1));
  runGit(repo, ["add", "-A"]);
  runGit(repo, ["commit", "-q", "-m", "first"]);
  const alphaPath = repo.replace(/\\/g, "/");
  const panel = await boot({
    dir,
    keep: false,
    config: {
      scanRoots: [repos.replace(/\\/g, "/")],
      // A repository the shipped table lifts to self-merge, so the first read proves the walk rather than the default.
      projects: [{ name: "alpha", path: alphaPath, mainBranch: "main", prRepo: "JLRoper/alpha" }],
      assistant: { enabled: false },
      worktreeSeconds: 60,
      midSeconds: 60,
      dormantSeconds: 60,
      slowSeconds: 60,
    },
  });
  const get = async (query = "") => {
    const r = await fetch(`${panel.base}${LANDING_PATH}${query}`);
    return { status: r.status, json: await r.json() };
  };
  const postLanding = async (project, landing) => {
    const r = await fetch(`${panel.base}${LANDING_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project, landing }),
    });
    return { status: r.status, json: await r.json() };
  };
  try {
    for (let i = 0; i < 100; i++) {
      const state = await (await fetch(`${panel.base}/api/state`)).json();
      if ((state.projects || []).length >= 1) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    // The first read: no block of its own, and the repository's shipped answer.
    const before = await get("?project=alpha");
    assert.equal(before.status, 200);
    assert.equal(before.json.landing, null);
    assert.equal(before.json.mode, "self-merge");
    assert.equal(before.json.source, "repo");
    assert.equal(before.json.repoDefault, true);

    // A save, then THE FILE is the store: read it rather than trust the answer.
    const saved = await postLanding("alpha", "pr-only");
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.landing, { mode: "pr-only" });
    assert.equal(saved.json.source, "project");
    const file = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    assert.deepEqual(file.projects.find((p) => p.name === "alpha").landing, { mode: "pr-only" });
    assert.equal(file.projects.find((p) => p.name === "alpha").path, alphaPath, "the row keeps the path it already had");

    // The record the chip draws from: the save has to reach /api/state before the next discovery pass.
    let record = null;
    for (let i = 0; i < 40; i++) {
      const state = await (await fetch(`${panel.base}/api/state`)).json();
      record = (state.projects || []).find((p) => p.name === "alpha");
      if (record && record.landingMode === "pr-only") break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(record.landingMode, "pr-only");
    assert.equal(record.landingSource, "project");
    assert.deepEqual(record.landing, { mode: "pr-only" });

    // Clearing is a real save: the key goes, and the repository decides again.
    const cleared = await postLanding("alpha", "");
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.mode, "self-merge");
    assert.equal(cleared.json.source, "repo");
    const after = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    assert.equal("landing" in after.projects.find((p) => p.name === "alpha"), false, "a clear removes the key");

    // A refusal is a 400 and the file is untouched.
    const bad = await postLanding("alpha", "merge-it");
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /pr-only, self-merge/);
    assert.equal((await get("?project=nope")).status, 404);
  } finally {
    if (panel?.stop) await panel.stop();
  }
});
