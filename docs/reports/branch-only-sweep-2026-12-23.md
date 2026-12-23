# agent-worktree-gui branch-only sweep - 12 deleted, 31 kept

Measured 2026-12-23 00:00 (America/New_York) in the primary checkout of agent-worktree-gui, against `origin/main` at `710a4de7` (3.43.99), with 32 worktrees and 74 local branches. The 43 local branches with no worktree of their own were judged against 1546 pull requests read from the GitHub API, and against membership of `origin/main` by commit and by file content.

## Counts

- judged: 43 branches with no worktree
- deleted: 12 (10 after a MERGED pull request, 2 with 0 commits not on origin/main)
- kept: 31
  - carrying work `main` never received: 18
  - spent by content, but no MERGED pull request proves the head: 13
- no remote copy: 43 of 43 (this repo deletes the head branch at merge, so every one of these was the only ref to its commits)

## The table

| Branch | Ahead | Last commit subject | Last date | PR state | Has remote | Verdict | Reason |
|---|---:|---|---|---|---|---|---|
| `20261127_1422_TASK-371_build-the-initiative-tag` | 48 | merge: wtgui/queue-card-every-agent-on-its-own-line-71b771 (keeper: the queue card's agent line leads with project:branch and the run chip ends the row) | 2026-11-27 23:28 | MERGED #937 | no | **DELETE** | PR #937 reads MERGED and 623f386 is on origin/main; the branch carries 6 commits past the merged head, all accounted on main: the CSS split as db287788 (#940, identical file set), the queue-card agent line as f926cf32 (identical file set), and two version bumps superseded by main's 3.43.99. |
| `wtgui/spawnRefusals-522938` | 4 | Merge origin/main into wtgui/spawnRefusals-522938 | 2026-12-08 20:27 | MERGED #1191 | no | **DELETE** | PR #1191 reads MERGED, its head is this branch's tip, and merge commit a936272 is on origin/main. Spent. |
| `wtgui/spawnRepro-117bf5` | 4 | Merge origin/main into wtgui/spawnRepro-117bf5 | 2026-12-08 20:30 | MERGED #1192 | no | **DELETE** | PR #1192 reads MERGED, its head is this branch's tip, and merge commit 850d18b is on origin/main. Spent. |
| `20261208_2102_KEY-741984_stickyTableHead` | 2 | chore: 2.19.1 - the version this landing carries | 2026-12-08 21:56 | MERGED #1196 | no | **DELETE** | PR #1196 reads MERGED, its head is this branch's tip, and merge commit bdaac3a is on origin/main. Spent. |
| `docs/clarify-report-landed` | 2 | chore: 2.20.5 - the version this landing carries | 2026-12-09 02:54 | MERGED #1205 | no | **DELETE** | PR #1205 reads MERGED, its head is this branch's tip, and merge commit 07d5a9d is on origin/main. Spent. |
| `fix/panel-respawn-exit-diagnostics` | 2 | feat(panel): a death that never reaches shutdown() names its own state in the log | 2026-12-08 20:50 | MERGED #1194 | no | **DELETE** | PR #1194 reads MERGED, its head is this branch's tip, and merge commit ad61c8c is on origin/main. Spent. |
| `wtgui/1352-frame-parts` | 2 | chore: 3.43.2 - the version this landing carries | 2026-12-21 05:22 | MERGED #1456 | no | **DELETE** | PR #1456 reads MERGED, its head is this branch's tip, and merge commit d419859 is on origin/main. Spent. |
| `wtgui/1352-project-frame-sig` | 2 | chore: 3.43.3 - the version this landing carries | 2026-12-21 05:34 | MERGED #1457 | no | **DELETE** | PR #1457 reads MERGED, its head is this branch's tip, and merge commit f0d69fe is on origin/main. Spent. |
| `wtgui/spawnCorpus-92bc48` | 2 | chore(gate): the corpus page and its JSON record their quoted machine paths in the absolute-path allowlist | 2026-12-08 20:22 | MERGED #1190 | no | **DELETE** | PR #1190 reads MERGED, its head is this branch's tip, and merge commit 7a1a8ca is on origin/main. Spent. |
| `chore/changelog-on-main-2.27.1` | 1 | docs: render the changelog on main after the 2.27.1 landing | 2026-12-15 20:37 | MERGED #1259 | no | **DELETE** | PR #1259 reads MERGED, its head is this branch's tip, and merge commit 6974b62 is on origin/main. Spent. |
| `20261204_1933_KEY-741984_cssCountsAgree` | 0 | docs: the fixture clock report names the version its landing carries | 2026-12-04 19:24 | - | no | **DELETE** | 0 commits not on origin/main: nothing is lost by deleting it (git branch -d). |
| `20261221_0452_KEY-741984_framePerProjectPatchApply` | 0 | docs: render the changelog - 1270 releases | 2026-12-21 05:41 | - | no | **DELETE** | 0 commits not on origin/main: nothing is lost by deleting it (git branch -d). |
| `cleanup/salvage-2026-12-21` | 10 | salvage: 20261201_0526_fanoutDrive - its work kept as a diff, it conflicts with main | 2026-12-21 01:01 | - | no | **KEEP** | The salvage depot: 4 trees' work kept as .patch files plus reports, 13 paths never on main (docs/reports/salvage-2026-12-21/*.patch, composer-typing, session-cost, worktree-triage). Real content and the only copy: KEEP. This is the branch to read before deciding those 4 trees are gone. |
| `20261221_0122_KEY-741984_lastFramePerTreeKeys` | 4 | chore: 3.41.4 - the version this landing carries | 2026-12-21 02:15 | - | no | **KEEP** | Live tree: .worktrees/20261221_0122_KEY-741984_lastFramePerTreeKeys is checked out detached at the branch tip 2cb04fdb. 3 files never on main: lib/tree-stamp.js, test/tree-stamp-skip.test.js, docs/reports/last-frame-per-tree-keys-2026-12-21.html. Row 1345's feature did land (c44f4f83) by another implementation (lib/scan.js, lib/snapshot-cache.js); this tree's version and its report did not. KEEP and decide: land the report or file the tree. |
| `backup-row1345-prebase` | 4 | chore: 3.41.4 - the version this landing carries | 2026-12-21 02:15 | - | no | **KEEP** | Pre-rebase backup of the same row-1345 branch: tip 2cb04fdb identical to 20261221_0122_KEY-741984_lastFramePerTreeKeys. Same 3 files never on main. KEEP while the row 1345 report is unlanded. |
| `salvage/run_969277b20cee4d67985110e91f5ef833` | 1 | wip: salvaged from run run_969277b20cee4d67985110e91f5ef833 | 2026-12-05 13:27 | - | no | **KEEP** | One salvaged run: .agentboard/reports/poc-pipeline-landscape-2026-12-01.html and config.json.bak-assistant2-000940, neither ever on main. KEEP; decide whether the report is worth landing. |
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261204-2012-1ea7` | 8 | cleanup: merge wtgui/clarifyAskOwnerDesign-0b0d6e into cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261204-2012-1ea7 | 2026-12-04 20:16 | - | no | **KEEP** | Staging branch of the clarify owner handoff work (no PR of this head): docs/reports/clarify-worker-owner-handoff-2026-12-01.html and .md never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261205-0156-72ae` | 8 | cleanup: merge wtgui/clarifyAskOwnerDesign-0b0d6e into cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261205-0156-72ae | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the clarify owner handoff work (no PR of this head): docs/reports/clarify-worker-owner-handoff-2026-12-01.html and .md never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261204-2012-a60a` | 7 | cleanup: merge wtgui/codeReviewPlan-82ef8b into cleanup/wtgui-codeReviewPlan-82ef8b-20261204-2012-a60a | 2026-12-04 20:16 | - | no | **KEEP** | Staging branch of the code review plan work (no PR of this head): docs/reports/code-review-initiative-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261205-0156-e820` | 7 | cleanup: merge wtgui/codeReviewPlan-82ef8b into cleanup/wtgui-codeReviewPlan-82ef8b-20261205-0156-e820 | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the code review plan work (no PR of this head): docs/reports/code-review-initiative-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261204-2012-0d0a` | 7 | cleanup: merge wtgui/rootCauseWhySpawnCutsSpawnCheckRefusals-69a411 into cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261204-2012-0d0a | 2026-12-04 20:17 | - | no | **KEEP** | Staging branch of the spawn cut refusals work (no PR of this head): docs/reports/spawn-cut-refusals-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261205-0156-72ef` | 7 | cleanup: merge wtgui/rootCauseWhySpawnCutsSpawnCheckRefusals-69a411 into cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261205-0156-72ef | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the spawn cut refusals work (no PR of this head): docs/reports/spawn-cut-refusals-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261204-2012-d098` | 7 | cleanup: merge wtgui/row-797-read-its-full-detail-in-wag-2a17b1 into cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261204-2012-d098 | 2026-12-04 20:17 | - | no | **KEEP** | Staging branch of the row 797 version record work (no PR of this head): docs/reports/row-797-version-record-1.203.9-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261205-0156-91d6` | 7 | cleanup: merge wtgui/row-797-read-its-full-detail-in-wag-2a17b1 into cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261205-0156-91d6 | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the row 797 version record work (no PR of this head): docs/reports/row-797-version-record-1.203.9-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-charterResolver-ab5b22-20261204-2012-8be8` | 6 | cleanup: merge wtgui/charterResolver-ab5b22 into cleanup/wtgui-charterResolver-ab5b22-20261204-2012-8be8 | 2026-12-04 20:15 | - | no | **KEEP** | Staging branch of the charter resolution work (no PR of this head): test/assistant-charter-resolution.test.js never on main; the code half landed as e4733f45 'Move the charter file's IO into lib/assistant/charter-file.js'. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-charterResolver-ab5b22-20261205-0156-e748` | 6 | cleanup: merge wtgui/charterResolver-ab5b22 into cleanup/wtgui-charterResolver-ab5b22-20261205-0156-e748 | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the charter resolution work (no PR of this head): test/assistant-charter-resolution.test.js never on main; the code half landed as e4733f45 'Move the charter file's IO into lib/assistant/charter-file.js'. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261204-2012-dd30` | 6 | cleanup: merge wtgui/cleanupInventoryRunCleanupChipPlanRead-adc676 into cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261204-2012-dd30 | 2026-12-04 20:16 | - | no | **KEEP** | Staging branch of the cleanup inventory work (no PR of this head): docs/reports/cleanup-inventory-2026-12-03.html never on main; the chip itself landed as 4ab7c897. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261205-0156-7e2a` | 6 | cleanup: merge wtgui/cleanupInventoryRunCleanupChipPlanRead-adc676 into cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261205-0156-7e2a | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the cleanup inventory work (no PR of this head): docs/reports/cleanup-inventory-2026-12-03.html never on main; the chip itself landed as 4ab7c897. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261204-2012-c696` | 6 | cleanup: merge wtgui/sweep-two-finished-trees-their-work-is-c379d1 into cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261204-2012-c696 | 2026-12-04 20:17 | - | no | **KEEP** | Staging branch of the two finished trees work (no PR of this head): docs/reports/worktree-cleanup-two-finished-trees-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261205-0156-5d46` | 6 | cleanup: merge wtgui/sweep-two-finished-trees-their-work-is-c379d1 into cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261205-0156-5d46 | 2026-12-05 01:56 | - | no | **KEEP** | Staging branch of the two finished trees work (no PR of this head): docs/reports/worktree-cleanup-two-finished-trees-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `backup/row1174-pre-rebase` | 11 | chore: reconcile the pushed branch | 2026-12-17 05:37 | - | no | **KEEP** | Pre-rebase backup of the queue-read row 1174 landing; the work landed as 8d214cc0 '...asks only the rows the pane draws (row 1174) (#1303)'. No PR of this head, so KEEP. |
| `backup/1309-pre-rebase` | 7 | Merge remote-tracking branch 'origin/main' into 20261220_0143_ASSISTANT-3_bugsChipDrawsOnlyExpandedProjectCard | 2026-12-20 03:09 | - | no | **KEEP** | Pre-rebase backup of row 1309's bugs chip; the work landed as 79c7a32a and its reports as 66debb24 / f3b23aec / 473d0a56. No PR of this head, so KEEP. |
| `20261211_0151_KEY-741984_settingsPersist` | 6 | docs(reports): the settings restart sweep, and why the reader's colours were never on the server | 2026-12-11 02:40 | - | no | **KEEP** | 6 ahead, no PR of this head. Work is on main: 8b69fb1e 'docs(reports): the settings restart sweep' and 82245a3c 'fix(looks): keep the reader's project colours and console font across origins'. No MERGED PR proves the head, so KEEP. |
| `wtgui/initiativesLinkAdd-f80549` | 4 | chore: 1.203.30 - the version this landing carries | 2026-11-30 02:21 | - | no | **KEEP** | Landed as 8262000b 'feat(initiatives): the Links Add form is a disclosure... (1.203.34) (#1040)'; 7 of 12 files identical on main including public/core/link-add.js. No PR of this head, so KEEP. |
| `backup-882-20261203` | 3 | test: keep the report tree-name fixtures off drive-letter paths | 2026-12-02 23:34 | - | no | **KEEP** | Pre-rebase backup of row 882; the work landed as de49c8b5 'fix: the reports chip rides beside deliverables, and each row names its tree'. No PR of this head, so KEEP. |
| `keep/row1287-pre-rebase` | 3 | wip: salvaged from run run_f181985abde143b19835849a963e1145 | 2026-12-19 02:55 | - | no | **KEEP** | Named keep at the rebase. Work landed as eec0c600 'fix(reads): the polled reads answer once, and a second poll waits for the first (row 1287)'. 6 of 8 files identical to main. No PR of this head, so KEEP. |
| `backup-row888-before-rebase` | 2 | chore: 1.222.0 - the version this landing carries | 2026-12-03 05:52 | - | no | **KEEP** | Pre-rebase backup of the initiatives paging landing; the work landed as 6be9f784 'feat(initiatives): page the cards, ten a page, over the filtered list'. No PR of this head, so KEEP. |
| `keep/row1344-pre-replay` | 2 | chore: 3.35.1 - the version this landing carries | 2026-12-20 05:01 | - | no | **KEEP** | Named keep at the replay. Work landed as 4b932fd3 and 2ba0ae1e (row 1344); its one file is identical on main. No PR of this head, so KEEP. |
| `wtgui/followTailSessionSubmittingInputLatches-4f1eac` | 1 | fix(chat): a submitted reply latches the session pane to its newest turn | 2026-11-30 01:07 | - | no | **KEEP** | Landed as 661e5e27 'fix(chat): a submitted reply latches the session pane to its newest turn (#1034)'. No PR of this head, so KEEP. |
| `wtgui/headerToggles-9e5126` | 1 | Give the header one switch per button and drop the assistant alert count | 2026-11-30 03:26 | - | no | **KEEP** | Landed as baff872c 'feat(header): one switch per header button... (#1042)'. No PR of this head, so KEEP. |
| `wtgui/landingBoxGate-7e8af4` | 1 | fix(watchdog): the box is the gate the brief declares, never a call in flight | 2026-11-30 03:49 | - | no | **KEEP** | Landed as 04f23498 'fix(watchdog): the box is the gate the brief declares... (#1044)'. No PR of this head, so KEEP. |
| `wtgui/pageTimingUnlock-b21351` | 1 | docs: row 827 - the page-timing draft tree is unlocked and removed | 2026-11-30 03:34 | - | no | **KEEP** | Landed as 5ef7ed23 'docs: row 827 - the page-timing draft tree is unlocked and removed (1.203.39) (#1043)'; its one file is identical on main. No PR of this head, so KEEP. |
| `wtgui/turnoverAskName-92a923` | 1 | test(turnover-ask): pin the phrase-only branch name PR #1029 makes (row 849) | 2026-11-30 04:32 | - | no | **KEEP** | Landed as b8c9a003 'test(turnover-ask): repin the branch name to the phrase-only shape PR #1029 ships (1.203.40) (#1045)'. No PR of this head, so KEEP. |

## The branches that matter

### 20261127_1422_TASK-371_build-the-initiative-tag - 48 ahead, DELETED

This was the branch row 1462 flagged. PR #937 reads MERGED (2026-11-27T22:31:28Z) and its merge commit `623f3864` is on `origin/main`. The branch then took 6 commits past the merged head, and every one is accounted for on main:

- `1a219a02` the per-surface CSS split - landed as `db287788` (PR #940), identical file set
- `ee414125` the queue-card agent line - landed as `f926cf32`, identical file set
- `643738e3` the landing-version doc - already applied on main (`git cherry` marks it `-`)
- `01830fdb` the 1.193.0 version bump - superseded by main's 3.43.99
- `3767ec12` / `2c391711` the two merges that carried those commits in

48 commits ahead was the pre-squash history the landing collapsed, not work waiting to land.

### 20261221_0122_KEY-741984_lastFramePerTreeKeys - 4 ahead, KEPT

This branch still has a tree: `.worktrees/20261221_0122_KEY-741984_lastFramePerTreeKeys` is checked out detached at the branch tip `2cb04fdb`. Row 1345's feature did land (`c44f4f83`, in `lib/scan.js` and `lib/snapshot-cache.js`), but this tree's implementation never did: `lib/tree-stamp.js`, `test/tree-stamp-skip.test.js` and `docs/reports/last-frame-per-tree-keys-2026-12-21.html` have never been on main in any commit. `backup-row1345-prebase` holds the identical tip. KEEP, and the tree needs a decision: land its report, or close the tree.

### cleanup/salvage-2026-12-21 - 10 ahead, KEPT

The salvage depot. It holds four trees' work as `.patch` files (`docs/reports/salvage-2026-12-21/*.patch`), plus the composer-typing, session-cost and worktree-triage reports - 13 paths that have never been on main. This is the only copy. Do not delete it until those patches are landed or deliberately dropped.

### The 14 cleanup/wtgui-* staging branches - KEPT

Seven source works, each staged twice (2026-12-04 20:12 and 2026-12-05 01:56). The code half of each landed on main by another route, but the report - and for charterResolver the test - never did. They are pairs: if one is landed or dropped, its sibling goes with it.

| Pair | Never on main |
|---|---|
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261204-2012-1ea7` | docs/reports/clarify-worker-owner-handoff-2026-12-01.html and .md never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261205-0156-72ae` | docs/reports/clarify-worker-owner-handoff-2026-12-01.html and .md never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261204-2012-a60a` | docs/reports/code-review-initiative-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261205-0156-e820` | docs/reports/code-review-initiative-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261204-2012-0d0a` | docs/reports/spawn-cut-refusals-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261205-0156-72ef` | docs/reports/spawn-cut-refusals-2026-12-01.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261204-2012-d098` | docs/reports/row-797-version-record-1.203.9-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261205-0156-91d6` | docs/reports/row-797-version-record-1.203.9-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-charterResolver-ab5b22-20261204-2012-8be8` | test/assistant-charter-resolution.test.js never on main; the code half landed as e4733f45 'Move the charter file's IO into lib/assistant/charter-file.js'. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-charterResolver-ab5b22-20261205-0156-e748` | test/assistant-charter-resolution.test.js never on main; the code half landed as e4733f45 'Move the charter file's IO into lib/assistant/charter-file.js'. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261204-2012-dd30` | docs/reports/cleanup-inventory-2026-12-03.html never on main; the chip itself landed as 4ab7c897. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261205-0156-7e2a` | docs/reports/cleanup-inventory-2026-12-03.html never on main; the chip itself landed as 4ab7c897. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261204-2012-c696` | docs/reports/worktree-cleanup-two-finished-trees-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261205-0156-5d46` | docs/reports/worktree-cleanup-two-finished-trees-2026-11-29.html never on main. KEEP; land the report or drop the staging pair by hand. |

## Not touched

- No remote ref was deleted, and nothing was pushed.
- No branch of a live tree: the 31 branches checked out in the 32 worktrees were never candidates, and the detached tree above is the one branch-only name that still has a tree.
- The primary checkout's HEAD and working tree were read, never written.
- No branch carrying work that is not on main was deleted.

## Reproduce

Run from the primary checkout of agent-worktree-gui:

```
git worktree list --porcelain
git for-each-ref refs/heads --format='%(refname:short)'
gh api --paginate 'repos/JLRoper/agent-worktree-gui/pulls?state=all&per_page=100'
git rev-list --count origin/main..<branch>
git merge-base --is-ancestor <merge_sha> origin/main
```
