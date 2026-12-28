// THE RELEASE STAMP IS EARNED ON THE PANEL'S OWN SERVER, NOT MERELY RULED POSSIBLE (queue row 1559's neighbour).
//
// THE DEFECT THIS FILE PINS. `mergedPrRecordsFor` (server.js) called `prIndex(project, Number(cfg?.prCacheSeconds) || 300,
// hosts)` and `cfg` does not exist at that scope: `cfg` is a local of `loadConfig`, and the module's live config is
// named `config`. A reference to an undeclared identifier THROWS before `prIndex` is ever called, so the function's own
// catch answered `ok: false` with `the pull-request list could not be read (cfg is not defined)` on EVERY call. The
// release stamp is the only consumer of a successful answer:
//
//     const prs = await mergedPrRecordsFor(project);
//     if (prs.ok) {
//       const answer = releaseStampsFor({ absent: unreleased, prs: prs.prs, at });   <-- never reached
//       releaseStamps = answer.stamps;
//     } else {
//       notStamped = unreleased.map((row) => ({ branch: row.branch, why: prs.why })); <-- always this
//     }
//
// so `releaseStampsFor` (lib/turnover-release.js) was unreachable from the panel, and the stamp it computes could never
// be written. The live board agrees: its config.json names 634 turnover entries and ZERO carry `releasedAt`/`releasedPr`.
//
// WHAT THIS FILE MEASURES. A real server.js, over a real repository, with a real pull-request list served over loopback
// HTTP by the fixture (the `rest` transport lib/project.js already reads). Two absent names:
//
//   * LANDED   - its pull request is MERGED at exactly the tip the tip book recorded, so the rule earns a stamp;
//   * UNMERGED - no merged pull request names it, so the rule must refuse one and SAY why.
//
// THE ASSERTIONS ARE THE EARNING. The first wait cannot pass unless the merged record reached the rule, the rule
// stamped the entry and the panel wrote it: if the config binding regressed to an unbound name (or the rule stopped
// stamping), the wait times out and the test reds. The second name keeps the first honest - a stamp written for
// everything would pass the first assertion alone, so a blanket write is a failure here, not a pass.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { boot, configureRepo, git, slash, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const PROJECT = "release-stamp-fixture";
const LANDED = "20261220_1010_KEY-9_landedContainer";
const UNMERGED = "20261221_1111_KEY-9_unmergedContainer";
const PR_NUMBER = 4242;
const MERGED_AT = "2026-12-20T09:14:00.000Z";

// THE PULL-REQUEST LIST THE PANEL READS. The shape is what lib/project.js `normalisePr` reads for a github host on the
// `rest` transport: `merged_at` is what makes it MERGED, and `head.ref`/`head.sha` are the branch and the commit the
// release rule compares against the entry's recorded tip.
function pullRequestList({ landedSha }) {
  return [
    {
      number: PR_NUMBER,
      state: "closed",
      merged_at: MERGED_AT,
      title: "the landed container",
      head: { ref: LANDED, sha: landedSha },
      base: { ref: "master" },
    },
  ];
}

function fixture(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-release-stamp-"));
  const repo = path.join(sandbox, "repos", PROJECT);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "master");
  configureRepo(repo);
  writeFileSync(path.join(repo, "seed.txt"), "the base\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "seed the repository");
  // TWO COMMITS THAT ARE ON NO BRANCH THE FIXTURE KEEPS. They must not be reachable from master: the resolver treats a
  // dead name whose recorded tip is now a LIVE branch's head as a RENAME and follows it there (lib/turnover-ref.js), so
  // a tip equal to master's head would be answered "renamed to master", not "absent". An orphan commit is what a merge
  // that deleted its head actually leaves: the sha survives only in the tip book.
  git(repo, "checkout", "-q", "-b", "fixture-orphan");
  writeFileSync(path.join(repo, "landed.txt"), "landed\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "the container that landed");
  const landedSha = git(repo, "rev-parse", "HEAD").trim();
  writeFileSync(path.join(repo, "unmerged.txt"), "unmerged\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "the container that never merged");
  const unmergedSha = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "checkout", "-q", "master");
  // THE MERGE'S OWN ACT: the branch existed, its pull request merged, and the host deleted the head branch with it.
  git(repo, "branch", LANDED, landedSha);
  git(repo, "branch", UNMERGED, unmergedSha);
  git(repo, "branch", "-D", LANDED);
  git(repo, "branch", "-D", UNMERGED);
  git(repo, "branch", "-D", "fixture-orphan");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { sandbox, repo, landedSha, unmergedSha };
}

const entryOf = (project, branch) =>
  (project?.turnoverBranches || []).find((e) => String(e.branch || "").toLowerCase() === branch.toLowerCase()) || null;

test("an absent container whose pull request merged earns its release stamp, and one without a merge earns none", async (t) => {
  const fx = fixture(t);
  const prs = pullRequestList({ landedSha: fx.landedSha });
  const prServer = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(prs));
  });
  await new Promise((resolve) => prServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => prServer.close(resolve)));
  const prUrl = `http://127.0.0.1:${prServer.address().port}/pulls?state=all`;

  // THE HOST THE PANEL READS ITS PR LIST FROM: the file config.json names, written before the boot because the panel
  // reads it at startup. `rest` is the transport lib/project.js already has, so nothing here is a stub of the panel's
  // own code - only of the host that answers it. A record is REFUSED by lib/hosts.js when it lacks the fields the
  // board's cells read (`links.branch`, `api.listOpenPrs`, `landing`), and a refused record maps no project at all, so
  // the three are part of the fixture's shape rather than decoration.
  const hostsFile = path.join(fx.sandbox, "hosts.json");
  writeFileSync(
    hostsFile,
    JSON.stringify({
      version: 1,
      hosts: {
        fixture: {
          name: "Fixture",
          kind: "github",
          base: "https://example.invalid",
          coordinates: { owner: "fixture", repo: "fixture-repo" },
          links: {
            branch: "{base}/{owner}/{repo}/tree/{branch}",
            pull: "{base}/{owner}/{repo}/pull/{pr}",
          },
          api: { transport: "rest", listOpenPrs: prUrl, listPullRequests: prUrl, tokenEnv: "FIXTURE_PR_TOKEN" },
          landing: "The fixture's landing doctrine: a change lands through a pull request into {main}.",
        },
      },
      projects: { [PROJECT]: { host: "fixture", coordinates: { repo: "fixture-repo" } } },
    }),
    "utf8",
  );

  // THE TIP BOOK: what git cannot answer for a deleted ref, seeded as the panel's own earlier pass would have written it.
  const tipsFile = path.join(fx.sandbox, "turnover-tips.json");
  writeFileSync(
    tipsFile,
    JSON.stringify({
      projects: {
        [PROJECT]: {
          [LANDED.toLowerCase()]: { branch: LANDED, sha: fx.landedSha, at: MERGED_AT },
          [UNMERGED.toLowerCase()]: { branch: UNMERGED, sha: fx.unmergedSha, at: MERGED_AT },
        },
      },
    }),
    "utf8",
  );

  const panel = await boot({
    config: {
      scanRoots: [slash(path.join(fx.sandbox, "repos"))],
      projects: [
        {
          name: PROJECT,
          path: slash(fx.repo),
          mainBranch: "master",
          turnoverBranches: [
            { branch: LANDED, key: "task fixture#1" },
            { branch: UNMERGED, key: "task fixture#2" },
          ],
          turnoverPolicy: "free",
        },
      ],
      hostsFile: slash(hostsFile),
      turnoverTipsFile: slash(tipsFile),
      assistant: { enabled: false },
      turnoverCheckSeconds: 10,
      worktreeSeconds: 5,
      midSeconds: 5,
      dormantSeconds: 5,
      slowSeconds: 5,
    },
    // A fixture token, not a credential: `fetchRestPrs` refuses a listing whose `tokenEnv` is empty, and the value
    // never leaves this child's environment.
    env: { FIXTURE_PR_TOKEN: "fixture-token" },
  });

  // 1. THE STAMP IS EARNED, AND THE BOARD DRAWS IT. A released name leaves the OFFERED list (turnoverView) and rides in
  //    turnoverReleased with its stamp, so that list is the board's own answer to "did this land". This is the
  //    assertion the defect could not satisfy: the merged record has to reach the rule, the rule has to accept it at
  //    the recorded tip, and the panel has to write it onto the entry.
  const state = await waitForState(
    panel.base,
    (s) => {
      const project = (s.projects || []).find((p) => p.name === PROJECT);
      const released = (project?.turnoverReleased || []).find((r) => r.branch === LANDED);
      return released && Number(released.releasedPr) === PR_NUMBER ? s : false;
    },
    "the absent landed container earns its release stamp",
    {
      panel,
      timeout: 45_000,
      stallAfter: 25_000,
      watch: (s) => {
        const project = (s.projects || []).find((p) => p.name === PROJECT);
        const released = (project?.turnoverReleased || []).find((r) => r.branch === LANDED);
        const absent = (project?.turnoverAbsent || []).map((r) => r.branch).join(",") || "none";
        return `releasedPr=${released?.releasedPr || "none"} absent=[${absent}]`;
      },
    },
  );

  const project = (state.projects || []).find((p) => p.name === PROJECT);
  const releasedRow = (project.turnoverReleased || []).find((r) => r.branch === LANDED);
  assert.equal(Number(releasedRow.releasedPr), PR_NUMBER, "the stamp carries the merged pull request's number");
  assert.equal(releasedRow.releasedAt, MERGED_AT, "the stamp carries the merge instant");
  // THE TIP THE RULE COMPARED. The stamp itself carries only the instant and the number (withReleaseStamps), so the
  // fixture states the other half of the rule as a fact: the merged record names EXACTLY the tip the tip book recorded,
  // which is the match lib/turnover-release.js requires. A record at a different tip is refused by that module's own
  // tests (test/turnover-release.test.js); this file is about the read that feeds it.
  assert.equal(prs[0].head.sha, fx.landedSha, "the fixture's merged record names the recorded tip");
  assert.equal(entryOf(project, LANDED), null, "a released name is no longer offered as a base for a cut");

  // 2. THE WRITE REACHED THE FILE. The board's copy could be right while config.json (what the next pass and the
  //    settings save read) was never written; the stamp has to be on the record the panel keeps.
  const onDisk = JSON.parse(readFileSync(panel.configPath, "utf8"));
  const stored = entryOf(
    { turnoverBranches: (onDisk.projects || []).find((p) => p.name === PROJECT)?.turnoverBranches || [] },
    LANDED,
  );
  assert.equal(Number(stored.releasedPr), PR_NUMBER, "the stamp is written to config.json, not only held in memory");
  assert.equal(stored.releasedAt, MERGED_AT, "the merge instant is written to config.json");

  // 3. NOT A BLANKET. A name with no merged pull request earns nothing, and the reason is said - so the stamp above
  //    came from the rule, not from writing a release onto every absent entry. The refusal sentence is computed by
  //    lib/turnover-release.js, which only runs when the read answered `ok`, so it is the read's own witness too.
  assert.equal(
    (project.turnoverReleased || []).some((r) => r.branch === UNMERGED),
    false,
    "a name with no merged pull request is not stamped",
  );
  assert.equal(
    Number(entryOf({ turnoverBranches: (onDisk.projects || []).find((p) => p.name === PROJECT)?.turnoverBranches || [] }, UNMERGED)?.releasedPr || 0),
    0,
    "the unmerged name carries no stamp in config.json either",
  );
  assert.match(String(panel.log()), /no merged pull request names 20261221_1111_KEY-9_unmergedContainer/, "the refusal names the branch");

  // 4. THE READ IS HONEST. The absent-name path must not log the ReferenceError sentence any more, and the pass must
  //    not report a pull-request read that failed.
  const log = panel.log();
  assert.doesNotMatch(log, /cfg is not defined/, "the unbound config is gone from the absent-name path");
  assert.doesNotMatch(log, /the pull-request list could not be read/, "the pull-request read answered the pass");
  assert.match(
    log,
    new RegExp(`turnover ref: ${PROJECT}: .*${LANDED} was released - merged as pull request #${PR_NUMBER}`),
    "the reader is told the release, once, with the pull request's number",
  );
});
