# One job, one tree: the ROW is a preference, the PHRASE is a key

A `SPAWN` line names a job, not a directory. Before this rule the panel asked whether an unfinished tree's task
text overlapped the new brief, and placed the run there when the words looked close enough. On 2026-11-30 that
rule was measured three times in one hour: a `SPAWN AS <phrase>` line was placed in ANOTHER row's tree because the
two briefs shared the words admin, agent, card, detail, fix and json, while the spelled phrase never cut a tree.
Row 828's worker edited row 797's branch twice and row 818's landed branch once.

The reuse key is the **ROW** or the **PHRASE**, and nothing else. What each key MEANS was settled on 2026-12-04
(queue row 935): the row is a **preference**, the phrase is a **key**.

## 1. The ROW is a preference, never a requirement

A queue row records the trees its work went to. `worktree` is its CURRENT tree, and it moves with the newest run;
`trees` is the history `{path, branch, kind, reason, at}` and `threadTrees` is the tree each agent ran in. A row is
not one tree: a task may hold several worktrees at once, so any code that reads `row.worktree` as "the row's tree"
is reading a convenience field, not the truth.

A SPAWN carrying the row asks each tree the row records, its current one first:

- the first tree that **can take the worker** is reused, and the run starts in it (`existing: true`). The note says
  `reused the tree row #N already had: <path> (<branch>) - a second tree was not cut`, exactly as before;
- a tree that **cannot** take the worker is LEFT, and the cut goes on. The obstacles are the three the panel
  already knows: a landed branch, a per-round review branch, and a live run in that tree. A stale base (one main has
  left far behind) is the fourth. None of them refuses the row any more;
- a DIRTY tree is not an obstacle (queue row 989): uncommitted files are where an interrupted run stopped, so the
  first such tree is reused, and the worker is briefed to read those files before it overwrites anything. The tooltip
  and the card name them;
- a tree that is not a worktree of this project at all (the checkout, another project's tree, a released tree, a
  path nothing on the board or in the store shows) is skipped with a sentence on the card, because the row has no
  tree here.

The note names what was left and why, so the reader sees both trees in order rather than one overwritten path:

    row #924's tree <path> (<branch>) cannot take the job (its branch has landed (MERGED (2 commits))), so a
    fresh tree is cut beside it

A held tree names the run that holds it (`job 5962 on thread ..., running`), so the reader knows which run to wait
on, and the fresh tree is cut beside it rather than the worker being refused.

## 2. The PHRASE is a key, and it never softens

`SPAWN AS <phrase>` names ONE directory: `<phrase>-<tag>`, where the tag is the six-hex identity every cut draws
(`lib/jobs.js makeWorktree`). The matcher looks for that exact directory name among the board's rows and the job
store's trees. A match is the tree the phrase names; no word of the brief is consulted.

- A phrase that names a usable tree runs there (`existing: true`).
- A phrase that names **no tree in this project** cuts one, named by the phrase. That is the first dispatch under a
  new phrase, and it is why the phrase is a placement rule rather than a rename.
- The store lookup is what makes a second dispatch safe in the seconds before the scan sees the first tree: the
  just-cut tree is already on the job record, so the same phrase cannot cut a twin.
- A phrase that names a tree a worker **cannot** use is a REFUSAL, whichever line asked. One phrase names one
  tree, so cutting a second tree under it is the duplication this key exists to stop. The one obstacle left is a base
  main has left far behind; a DIRTY tree is reused, not refused (queue row 989):

      the PHRASE rule refused to cut a second tree: the phrase `spawnPhraseCut` already names the tree <path>
      (<branch>), and its branch has landed (MERGED (3 commits)). Spell a different phrase for a new tree, or
      land and remove <path> first - one phrase names one tree.

### The one exception: the row's own naming is spent, not refused

A SPAWN that names a row and spells no phrase takes the phrase the row's TITLE folds to (`lib/assistant.js`
`spawnSpecPrep`, `camelPhrase`). When that phrase names the very tree the row just left, refusing the row would
make the panel's own naming rule block its own hand-off. So the decision treats it as a **spent family**: the row
cuts a fresh tree, the phrase keeps naming exactly the one tree it named, and the new tree is named from the row's
own title instead (`phrase: null` on the decision, `treeSlug(title)` at the cut):

    row #935's tree <path> (<branch>) cannot take the job (its branch has landed (MERGED (2 commits))), so a
    fresh tree is cut beside it; the phrase `reuseSoften` keeps naming <path> (its branch has landed
    (MERGED (2 commits))), one phrase names one tree, so the fresh tree is named from the row's own title

A phrase the LINE spelled for a tree the row does not own is not this exception: it is a refusal, and the remedy is
to spell a different phrase.

## 3. A cut that names a directory with a live run is still refused

`SPAWN IN <tree>` is a different door and keeps its own refusals (`lib/assistant.js` `spawnCheck`, `lib/jobs.js`
`create`). One live agent per DIRECTORY is a hard rule: a cut that names a directory a live run holds is refused,
naming that run. The softened ROW rule never puts a second worker in one directory either, because a tree held by
a live run is LEFT and the cut moves to a fresh one.

## The two keys, in order

The ROW is asked first, because a row's own work is the safest place for its next dispatch, and the first usable
tree it records wins. The PHRASE is asked when the row records no usable tree, and it is the placement rule for a
line that names no row. A phrase spelled for a row that already has a usable tree does not override that tree: the
row's record is the work, and the phrase is the name a fresh cut would carry.

## What left

`taskWords`, `taskOverlap`, `REUSE_MIN_SHARED` and `REUSE_MIN_SCORE` are gone. The threshold was a judgement over
ordinary English, and the measured defect is that ordinary English is shared by every pair of panel briefs. The
brief is still accepted by `reuseDecision` as `task` so a caller cannot mistake its absence for a rule; the
function documents that it is never read.

The ROW's four refusals (`reuse_row_landed`, `reuse_row_review`, `reuse_row_held`, `reuse_row_unfit`) are gone with
the gate they raised. `reuse_phrase_landed`, `reuse_phrase_review`, `reuse_phrase_held` and `reuse_phrase_unfit`
remain, because the phrase key remains a key.

## The decision's answer

`reuseDecision` answers one of three shapes:

    { reuse, rule: "row"|"phrase", note }        run in that tree, no second tree cut
    { reuse: null, refusal, note: "" }           the PHRASE names a tree that cannot take a worker
    { reuse: null, refusal: null, note, phrase, left }

The third is a fresh cut. `left` is the trees passed over, each `{path, branch, kind, why}`, so a caller can append
them to the row's own history; `phrase` is the name the cut may carry, and `null` means the row's title names it,
because the family is spent.

## The proof

`test/spawn-reuse.test.js` has a pure half and an integration half.

Pure (`reuseDecision`, no git):

1. three briefs built from the measured words (admin, agent, card, detail, fix, json), against three trees whose
   names and prompts contain the same words: none of them reuses, and `reuseKeyPaths` names no tree to measure;
2. the same row re-issued, beside a tree whose words overlap the brief: the row's own tree is the answer;
3. a phrase that names an exact directory reuses it; a phrase that names nothing cuts one;
4. **a reused tree**: a row's usable tree is reused and the note says so; a row with several trees reuses the first
   one that can take the job, its current tree first, and `reuseKeyPaths` measures all of them;
5. **a fresh tree beside a landed one**: a row whose tree has landed (or is held, or stale) is not refused, the
   left tree and its reason are on the note and in `left`, and the phrase the row was named with is spent rather
   than refused;
6. **a refused phrase family**: a phrase naming a landed tree is refused even when a row asks, a phrase naming a
   held or stale tree is refused with the obstacle named, and a phrase naming a tree the row itself left is the one
   exception, answered with `phrase: null`;
7. a store record of a phrase's tree is enough before the board has a row, and a row whose recorded tree is gone
   falls through to the phrase.

Integration (the real spawner, a real `git worktree` and a stub gateway):

8. a queue row carrying a recorded tree, re-issued: the run lands in that tree and no second tree is cut;
9. a row whose tree LANDED, re-issued with the phrase derived from its title: a fresh tree is cut beside it, named
   from the row's title, and the card says why the old tree was left;
10. two `SPAWN AS spawnPhraseCut` dispatches: the first cuts `spawnPhraseCut-<tag>`, the second, with no board row
    and the first run settled, reuses that tree from the store.
