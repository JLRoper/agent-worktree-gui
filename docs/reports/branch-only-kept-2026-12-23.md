# The 18 kept branches: one verdict each

Row 1472, agent-worktree-gui. Measured 2026-12-23 against local `main` at `90411d3a` (package.json `3.43.103`), which also read as `origin/main`. Row 1462's sweep was measured at `710a4de7` (3.43.99) and main took 10 commits after it, so every verdict here was re-measured at `90411d3a`. No fetch was run by this row.

Content is the judge. This repository squash-lands, so ancestry, ahead counts and PR state prove nothing about what a branch would add. Every verdict was decided from the branch's own diff at its merge base, the text of the file it would add, and the landed commit on main that already does the same thing, or fails to.

Counts: 18 judged, 12 archive, 4 land, 2 park, 0 deleted, 0 with a remote copy.

- **ARCHIVE** - the unlanded content is provably obsolete, or is superseded by something on main, and losing it loses no fact a reader still needs. The superseding commit and file:line are named. Nothing is deleted by this row.
- **LAND** - the content is unique on every ref, is still true or still open at main's tip, and a later row should cherry-pick it into a fresh tree.
- **PARK** - the ref holds more than one kind of content, or the call needs a person; the pieces are listed one by one.

## One row per branch

| Branch | Ahead | Paths (new / changed) | Never on main | Verdict | Why |
|---|---:|---|---:|---|---|
| `20261221_0122_KEY-741984_lastFramePerTreeKeys` (tip `2cb04fdb`) | 4 | 7 (3 / 4) | 3 | ARCHIVE | Row 1345's per-tree key landed as `c44f4f83` at 02:08:42, seven minutes before this tip: `lib/worktrees.js:599` `treeScanStamp`, read at `lib/scan.js:474`, pinned by `test/tree-scan-stamp.test.js`. This branch is the other implementation, and its page measures that other module. |
| `backup-row1345-prebase` (tip `2cb04fdb`) | 4 | 7 (3 / 4) | 3 | ARCHIVE | Same tip as the branch above: its pre-rebase backup. One decision, two refs. |
| `cleanup/salvage-2026-12-21` (tip `ce990f28`) | 10 | 17 (13 / 4) | 13 | PARK | Five research pages, four salvage patches and the two spawn guards as code. One patch is the only copy of a deleted tree's 26-path diff; the composer instrument exists on no other ref. Pieces below. |
| `salvage/run_969277b20cee4d67985110e91f5ef833` (tip `2fa4bf85`) | 1 | 2 (2 / 0) | 2 | PARK | A landscape page about two OTHER repositories' pipelines plus a config backup that must never land. Both sole copy; a person decides whether the page goes to ai-development-factory first. |
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261204-2012-1ea7` | 8 | 15 (2 / 12) | 2 | ARCHIVE | The Ask-owner design landed as `d157ce1d`: `docs/clarify-ask-owner-design-2026-12-01.md` (359 lines), `lib/clarify-owner.js`, `test/clarify-ask-owner.test.js`. This pair's HTML and MD are earlier drafts of the same control. |
| `cleanup/wtgui-clarifyAskOwnerDesign-0b0d6e-20261205-0156-72ae` | 8 | 15 (2 / 12) | 2 | ARCHIVE | Sibling of the row above, same report blobs (`edb18c71` HTML). Goes with it. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261204-2012-a60a` | 7 | 14 (1 / 12) | 1 | LAND | The only written assessment of initiative `init_mx566qdo_29v98x`. The initiative is still on the board's map and no page on main covers it. |
| `cleanup/wtgui-codeReviewPlan-82ef8b-20261205-0156-e820` | 7 | 14 (1 / 12) | 1 | LAND | Sibling, same report blob (`e5105d65`). One cherry-pick covers the pair. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261204-2012-0d0a` | 7 | 14 (1 / 12) | 1 | LAND | Row 852's five refusals, each attributed to the function that decided it. Two fixes are on main; the landing pre-flight fix is not (`lib/assistant.js:2538`), so the page is still a live list. |
| `cleanup/wtgui-rootCauseWhySpawnCutsSpawnCheckRefusals-69a411-20261205-0156-72ef` | 7 | 14 (1 / 12) | 1 | LAND | Sibling, same report blob (`8a24311b`). One cherry-pick and one allowlist line cover the pair. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261204-2012-d098` | 7 | 14 (1 / 12) | 1 | ARCHIVE | A withdrawn 1.203.9 bump. Main is 3.43.103 and `v1.203.9` does not exist; the page's own conclusion is that its remedy cannot be carried out. |
| `cleanup/wtgui-row-797-read-its-full-detail-in-wag-2a17b1-20261205-0156-91d6` | 7 | 14 (1 / 12) | 1 | ARCHIVE | Sibling, same report blob (`2678f557`). Goes with it. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261204-2012-dd30` | 6 | 14 (1 / 12) | 1 | ARCHIVE | A dry run at 1.225.0 over 98 trees. All 12 trees it would drop are gone and the checkout holds 32 worktree entries today. |
| `cleanup/wtgui-cleanupInventoryRunCleanupChipPlanRead-adc676-20261205-0156-7e2a` | 6 | 14 (1 / 12) | 1 | ARCHIVE | Sibling, same report blob (`1e473cc2`). Goes with it. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261204-2012-c696` | 6 | 14 (1 / 12) | 1 | ARCHIVE | Its two trees and both local branches are gone, PR #1009's squash merge `d35b3897` is on main, and later cleanup pages on main cover the practice. |
| `cleanup/wtgui-sweep-two-finished-trees-their-work-is-c379d1-20261205-0156-5d46` | 6 | 14 (1 / 12) | 1 | ARCHIVE | Sibling, same report blob (`7fe69f22`). Goes with it. |
| `cleanup/wtgui-charterResolver-ab5b22-20261204-2012-8be8` | 6 | 26 (1 / 24) | 1 | ARCHIVE | Its one new file asserts Assistant #1's charter moves to `assistants/assistant-1/charter.md`. Main deliberately does not migrate (`lib/assistant.js:4495`, `lib/assistant/profile.js:5`), and row 1209's `71cf504b` closed the same defect with a stronger test. |
| `cleanup/wtgui-charterResolver-ab5b22-20261205-0156-e748` | 6 | 26 (1 / 24) | 1 | ARCHIVE | Sibling, same test blob. Goes with it. |

## The twelve archives

Six pairs. In every one, the twelve changed cleanup paths are byte-identical to blobs main carried at `58df9376` (2026-12-03 22:37) and later replaced; for six of the seven pairs that is the whole code half. What is left unlanded is one page, or (charterResolver) one test. Each unlanded file is a sole copy between the pair's two refs, so the pair is one decision.

1. **row-1345 pair.** Holds `lib/tree-stamp.js` (184 lines), `test/tree-stamp-skip.test.js` (210 lines), `docs/reports/last-frame-per-tree-keys-2026-12-21.html` (130 lines), four edits. Main carries `c44f4f83` instead: `lib/worktrees.js:599` `treeScanStamp`, `lib/scan.js:474`, `test/tree-scan-stamp.test.js`. The branch's last commit is seven minutes after that landing: the two implementations raced and main kept the other. The page cites `lib/tree-stamp.js:110` and measures that module, so its numbers do not describe main. Both refs gone loses the page, the module and its test; the behaviour stays.
2. **clarifyAskOwner pair.** Holds `docs/reports/clarify-worker-owner-handoff-2026-12-01.html` (568 lines) and `.md` (413 lines): one quiet row under the reader's answer row, the card handed to the assistant that owns the worker. Main carries `d157ce1d` instead: `docs/clarify-ask-owner-design-2026-12-01.md` (359 lines, "a sibling row, not a fifth choice"), `lib/clarify-owner.js`, `test/clarify-ask-owner.test.js` (asserts "Ask Assistant #3 to decide" at `:99`). The draft's layout is the shipped shape; the drafts were written before the implementation.
3. **row-797 pair.** Holds `docs/reports/row-797-version-record-1.203.9-2026-11-29.html` (180 lines): a bump to 1.203.9 that main passed while the tree worked, so the bump and its local tag were withdrawn. Provable now: `package.json` is 3.43.103 (1358 releases rendered) and `git tag -l 'v1.203.*'` holds no `v1.203.9` and no `v1.203.10`. The remedy cannot be carried out, and `tools/verify-version-tags.mjs` is the gate that now asks origin about each declared version.
4. **cleanupInventory pair.** Holds `docs/reports/cleanup-inventory-2026-12-03.html` (148 lines): a 586.9 s dry run at 1.225.0 over 98 trees, 12 to drop, 32 to merge into a child, 54 to keep. All 12 trees it would drop were each checked and none is there; `git worktree list` holds 32 entries today (main and 31 trees); the plan's rules live in `lib/cleanup-plan.js`. Rows 1304, 1338 and 1457 moved the population after it.
5. **two-finished-trees pair.** Holds `docs/reports/worktree-cleanup-two-finished-trees-2026-11-29.html` (169 lines): two trees removed by something other than the run reading them, proofs reconstructed. Both branches are gone from `refs/heads`, PR #1009's squash merge `d35b3897` is on main, and later pages on main (`worktree-cleanup-2026-11-28-1559.html`, `worktree-sweep-2026-12-05.html`, `worktree-cleanup-2026-12-20.html`, `worktree-cleanup-2026-12-21.html`) cover the practice.
6. **charterResolver pair.** Holds `test/assistant-charter-resolution.test.js` (132 lines) and 24 edits. The test asserts #1's charter moves to `assistants/assistant-1/charter.md`; main's `charterPathOf` returns the panel's own `charterFile` for #1 (`lib/assistant.js:4495`), `lib/assistant.js:4651` reads it there, and `lib/assistant/profile.js:5` says the files are not migrated. The defect the test targets - a save that ignored `assistantId` - was closed by `71cf504b` (row 1209) with `test/assistant-charter-target.test.js` (232 lines), a stronger contract: other assistants' files byte-identical, an unknown id a 404 by name, an unnamed save refused, the pad route checked too. The branch's test would fail against main's design.

## The four lands

1. **codeReview pair** - take `docs/reports/code-review-initiative-2026-12-01.html` (835 lines, 33 KB), the same blob on both refs (`e5105d65`). Self-contained, no external asset, no host path, so a docs-only cherry-pick is the whole landing. It is the only written assessment of `init_mx566qdo_29v98x`, still on the board's map among 47 initiatives, and `git grep` finds no page about it on main. Its measured claim - a queue that works with no intake, nothing files a row when a PR appears - is still true of main's code, and the weekly sweep it recommends as the first fix is still unbuilt. Rows 707-711 are closed now; the page's "measured at 1.205.2" header makes that honest.
2. **spawn-cut pair** - take `docs/reports/spawn-cut-refusals-2026-12-01.html` (484 lines, 44 KB), the same blob on both refs (`8a24311b`), plus one line in `tools/absolute-paths.allow` for the host paths a frozen record of the night's stores quotes. Self-contained, no external asset. Two of its six named fixes are on main: the AS marker (`lib/assistant/actions.js:189-191`, `test/spawn-forms-suite.test.js` pins both orders) and the row-check label (`lib/spawn-check.js:219` `ROW_CHECK_VIA`, no "another tree" sentence left). One is not: `spawnCheck` takes `assistantId`, `taskId`, `project`, `tree`, `rowToken` and no landing shape (`lib/assistant.js:2538`), so section 9 item (c) is still open. That is why it is land, not archive. A later row should read it as a frozen record and check each fix against main before filing anything.

## The two parks

**`cleanup/salvage-2026-12-21`** - the salvage depot, 17 paths, four fates:

| Piece | What it is | Worth |
|---|---|---|
| `docs/reports/composer-typing-2.30.2.html`, `docs/reports/composer-typing-2.30.2/measure-baseline.json`, `.../measure-busy-long.json`, `tools/measure-composer-typing.mjs`, the `measure:composer-typing` script | The only measurement of the composer's per-keystroke cost (p50 4.8 ms, p95 15.4 ms against a blank page's 4.7 / 15.4) and the instrument that produced it, with both raw runs | LAND-worthy: no equivalent page or tool on main, and the subject is still live (rows 1154-1157 were filed against the board work this page identifies as the real lag, the 51 to 73 ms row-reorder flush) |
| `docs/reports/session-cost-model-switch-2026-12-14.html` | Row 1103's answer: the session figure is the gateway's per-model recorded cost, so a switch adds a row instead of repricing history | PARK: unique question; main's newer cost pages do not ask it |
| `docs/reports/cleanup-turnover-drop-2026-12-18.html` | The proof for one deleted turnover tree and its branch | History: the deletion happened; no main page covers that tree |
| `docs/reports/worktree-triage-2026-12-18.html` | Row 1212's triage of unmerged and orphan trees | Superseded: the reap series on main (`worktree-reap-stage1-2026-12-18.html`, `worktree-reap-stage2-2026-12-18.html`, `worktree-count-truth-2026-12-21.html`) records what happened next |
| `docs/reports/row-1232-clarify-links-2026-12-18.md` | A negative result: a worker turn could not produce the purple clarify marker because the clarify tool had no links and DELIVER landed only at settle | Obsolete: both halves shipped after it; it also quotes six host paths |
| `docs/reports/salvage-2026-12-21/20261130_1920_submitBringNewTurnViewNewestPageFivePlus.patch` | 26 paths of a deleted tree's work, lifted verbatim | SOLE COPY: that branch exists on no ref; nothing may delete this ref before the patch is landed, handed over or deliberately dropped |
| `.../20261201_0429_integrationAgent.patch`, `.../20261201_0526_fanoutDrive.patch`, `.../20261210_2105_KEY-741984_clarifyQueue.patch` | Three more trees as patches (29, 18, 14 paths) | Duplicated by live trees: each patch tip equals the HEAD its worktree holds (`9ae2c429`, `28af68a2`, `692ae037`) |
| `lib/features/spawn.js`, `lib/jobs.js`, `test/landing-cut.test.js`, `test/repo-identity-guard.test.js` | The repo-identity guard (row 864) and the brief-vs-landing guard (row 859), salvaged from tree `20261209_0952_ASSISTANT-1_spawnBriefLandingGuard` onto a 2026-12-21 main | Duplicated by a live tree: that branch holds both guards (`bf104d12`, `9dfae7f2`, merge `932e1584`) with the same two test files. Neither guard is on main (`git grep push-vs-local-landing main` finds nothing), so their fate belongs to that tree's row |

Why park, not archive: three pieces are archive-worthy, two land-worthy, one patch is a sole copy and the code is a duplicate of a live tree. Why park, not land: landing the depot whole would put a superseded triage page, an obsolete negative result and a config-shaped salvage diff on main beside the two pages worth taking.

**`salvage/run_969277b20cee4d67985110e91f5ef833`** - `.agentboard/reports/poc-pipeline-landscape-2026-12-01.html` (180 lines) is a landscape of the break and rebuild pipelines in `ai-development-factory` and `sales-territory-poc`, read 2026-12-01: nine stages S160-S168, two of six layer questions answered for real, the front-end stage a declared stub. It names six host paths, sits in an untracked `.agentboard/reports` path, and is not this repository's work. `config.json.bak-assistant2-000940` (456 lines) is a copy of the panel's config as Assistant #2 had it: `host 0.0.0.0`, a Matrix room id, 13 projects, absolute paths. It must never land: the live config is the source of truth and `config.example.json:34` has shipped `127.0.0.1` since row 1317 (`46b8b6bf`). Both files are sole copy. Park, because the landscape page is out of scope rather than obsolete, and it may be worth handing to `ai-development-factory` before the ref goes.

## What this row did not do

- No branch, tag or remote ref was deleted, renamed or moved.
- Nothing was pushed and no pull request was opened. The only write was this page and its `.md` sibling, committed on this research tree.
- No worktree was created to compare a branch: every read was `git show`, `git diff`, `git rev-parse`, `git ls-tree` or `git log` against the existing refs.
- The deletions this table recommends are a second row.

## Limits

The population is local branches only: none of the 18 has a remote copy, so there is no remote tip to read and none was fetched. `main` and `origin/main` both read `90411d3a` at measurement time. The sweep's base was `710a4de7` (3.43.99) and main took 10 commits while this row ran, which is why every verdict was re-measured at `90411d3a`. Blob identity is not semantic identity: a fix re-authored with different bytes reads as different, which is why the charter and row-1345 blocks name the landed behaviour at file:line instead of trusting file names.

## Reproduce

From the checkout that holds the branches, with `main` at `90411d3a`:

```
mb=$(git merge-base main <branch>)
git diff --name-status -z "$mb" "<branch>"          # the branch's own paths, A/M/D/R
git diff --numstat "$mb" "<branch>"                 # the numbers this page quotes
git rev-parse "<branch>:<path>" ; git rev-parse "main:<path>"
git log --format=%H --find-object=<branch blob> main -- <path>   # did main ever hold these bytes
git worktree list                                   # the live trees today
git for-each-ref refs/heads refs/remotes            # every other ref, for the sole-copy test
```

The sole-copy test compared each unlanded file's blob against the tip tree of every other local and remote ref (one `git ls-tree -r` per ref, membership tested in memory). A pair's page is held by its sibling and by nothing else; `salvage/run_969277b20cee4d67985110e91f5ef833`'s two files are held by no other ref at all.

Frozen at main `90411d3a` (3.43.103): a later main is a new report, never an edit of this one.
