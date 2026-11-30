# One job, one tree: the ROW or the PHRASE decides

A `SPAWN` line names a job, not a directory. Before this rule the panel asked whether an unfinished tree's task
text overlapped the new brief, and placed the run there when the words looked close enough. On 2026-11-30 that
rule was measured three times in one hour: a `SPAWN AS <phrase>` line was placed in ANOTHER row's tree because the
two briefs shared the words admin, agent, card, detail, fix and json, while the spelled phrase never cut a tree.
Row 828's worker edited row 797's branch twice and row 818's landed branch once.

The reuse key is the **ROW** or the **PHRASE**, and nothing else.

## 1. The ROW: a row that already had a tree

A queue row records the tree its work went to (`row.worktree`, written by `linkTaskRun` when the run starts). A
later SPAWN carrying the same row - a re-issue after a dead run, or a second dispatch - runs in **that tree**,
whatever its directory is called and whatever a new brief says. The tree is looked up on the board and in the job
store, so a row whose tree the scanner has not reached yet is still found.

This is the disruption case the board already documents (`docs/using-the-board.md`, "Worktree reuse"): the run
that was cut off is restarted in the same tree, with its work still there. The no-clean-tree exemption a re-issue
after a DEAD run gets (`lib/jobs.js` `create`) is unchanged; a key that names a tree with no such exemption is
refused by the fitness gate (section 3) rather than silently reused.

## 2. The PHRASE: the exact directory it names

`SPAWN AS <phrase>` names ONE directory: `<phrase>-<tag>`, where the tag is the six-hex identity every cut draws
(`lib/jobs.js makeWorktree`). The matcher looks for that exact directory name among the board's rows and the job
store's trees. A match is the tree the phrase names; no word of the brief is consulted.

- A phrase that names a usable tree runs there (`existing: true`).
- A phrase that names **no tree in this project** cuts one, named by the phrase. That is the first dispatch under a
  new phrase, and it is why the phrase is a placement rule rather than a rename.
- The store lookup is what makes a second dispatch safe in the seconds before the scan sees the first tree: the
  just-cut tree is already on the job record, so the same phrase cannot cut a twin.

## 3. A key that names a tree a worker cannot use is a REFUSAL

Cutting a second tree under the same key is the duplication this rule exists to stop, so the cut stops and the
sentence names **which rule refused** and why:

    the ROW rule refused to cut a second tree: row #828 already had the tree <path> (<branch>), and its branch
    has landed (MERGED (2 commits)). The row's work is on main - close or requeue the row before another cut...

    the PHRASE rule refused to cut a second tree: the phrase `spawnPhraseCut` already names the tree <path>
    (<branch>), and a live run holds it (job 5962 on thread ...). Wait for job 5962 ... to end (or steer it),
    then re-issue...

The obstacles are the four the panel already knows: a landed branch, a live run holding the tree, a per-round
review branch (a coder/reviewer pair's second tree), and a tree the fitness gate refuses (uncommitted files, or a
base main has left far behind). The refusal is raised on a card by `lib/assistant.js`, the same way a held or
unfit tree already was, and nothing is cut: no tree, no job, no thread.

A row whose recorded directory is not a worktree of this project any more (the checkout, another project, a tree
that was released, or a path nothing on the board or in the store shows) is not a tree the row **has**. The cut
says so on the card and falls through to the phrase, or to a fresh tree.

## The two keys, in order

The ROW is asked first, because a row's own work is the safest place for its next dispatch. The PHRASE is the
fallback when the row records no tree. A phrase spelled for a row that already has a tree does not override that
tree: the row's record is the work, and the phrase is the name a fresh cut would carry.

## What left

`taskWords`, `taskOverlap`, `REUSE_MIN_SHARED` and `REUSE_MIN_SCORE` are gone. The threshold was a judgement over
ordinary English, and the measured defect is that ordinary English is shared by every pair of panel briefs. The
brief is still accepted by `reuseDecision` as `task` so a caller cannot mistake its absence for a rule; the
function documents that it is never read.

## The proof

`test/spawn-reuse.test.js` has a pure half and an integration half.

Pure (`reuseDecision`, no git):

1. three briefs built from the measured words (admin, agent, card, detail, fix, json), against three trees whose
   names and prompts contain the same words: none of them reuses, and `reuseKeyPaths` names no tree to measure;
2. the same row re-issued, beside a tree whose words overlap the brief: the row's own tree is the answer;
3. a phrase that names an exact directory reuses it; a phrase that names nothing cuts one;
4. a phrase that names a landed tree is refused by the PHRASE rule, and a row whose tree landed is refused by the
   ROW rule;
5. a live run in the row's tree is refused by the ROW rule, naming the job and thread; a tree the fitness gate
   refuses is refused by the key that named it, not silently cut around;
6. a store record of a phrase's tree is enough before the board has a row, and a row whose recorded tree is gone
   falls through to the phrase.

Integration (the real spawner, a real `git worktree` and a stub gateway):

7. a queue row carrying a recorded tree, re-issued: the run lands in that tree and no second tree is cut;
8. two `SPAWN AS spawnPhraseCut` dispatches: the first cuts `spawnPhraseCut-<tag>`, the second, with no board row
   and the first run settled, reuses that tree from the store.

On the parent commit the first dispatch of a phrase and the row re-issue both cut a second tree, which is the red
half of the record.
