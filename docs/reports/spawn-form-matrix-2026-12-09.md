# Row 1050 - every documented SPAWN form through the parser and the pre-flight
agent-worktree-gui 2.17.2 (tree wtgui/spawnRepro-117bf5 at cba5324a), asked against the live panel process serving 2.17.0 (booted 2026-12-08T22:04:04Z) on 2026-12-09. Read only: nothing was cut, no row was started, no job was created. origin/main moved to 2.17.3 (df28bc87) while this was written; no file this measurement reads changed there except lib/jobs.js.
- forms probed: 24
- parsed: 24
- answered ok: 12
- green lines the cut refuses: 2
- refusals that are the cap: 5

## The shape the prompt prints

```
SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [BUDGET <seconds>] [<task id>] [ROW <row id>] <project name> | <what the worker should do>     (FROM <parent ref> goes where the project name goes, to cut the new tree from that ref; IN <tree> goes there to start in a tree that already stands; the slots stay in this order on either form)
```

## The matrix

| # | form | parsed | check | verdict |
| --- | --- | --- | --- | --- |
| F01 | SPAWN <project> | parsed | kind-missing | refused: KIND required |
| F02 | SPAWN AS <phrase> KIND research <project> | parsed | ok | accepted |
| F03 | SPAWN AS <phrase> KIND implementation FROM <container> <project> | parsed | ok | accepted |
| F04 | SPAWN AS <phrase> KIND implementation <project> (no FROM) | parsed | ok | GREEN, and the cut refuses it |
| F05 | SPAWN AS <phrase> KIND turnover <project> | parsed | ok | accepted |
| F06 | SPAWN KIND <kind> #<id> <project> | parsed | tree_cap_assistant | refused: assistant cap (board state) |
| F07 | SPAWN #<id> <project> | parsed | kind-missing | refused: KIND required |
| F08 | SPAWN KIND <kind> ROW <id> <project> | parsed | tree_cap_assistant | refused: assistant cap (board state) |
| F09 | SPAWN KIND <kind> FROM <branch> <project> | parsed | ok | accepted |
| F10 | SPAWN KIND <kind> FROM <sha> <project> | parsed | from-commit | refused by a documented rule |
| F11 | SPAWN IN <tree> | parsed | ok | accepted |
| F12 | SPAWN IN #<id> <tree> | parsed | tree_landed | refused: the tree is finished |
| F13 | SPAWN KIND <kind> IN #<id> <tree> | parsed | tree_landed | refused: the tree is finished |
| F14 | SPAWN EPHEMERAL [markers] <project> | parsed | ok | accepted |
| F15 | SPAWN [markers] BUDGET <seconds> [<task id>] <project> | parsed | tree_cap_assistant | refused: assistant cap (board state) |
| F16 | full slot order: SPAWN EPHEMERAL AS BUDGET KIND #id <project> | parsed | tree_cap_assistant | refused: assistant cap (board state) |
| F17 | SPAWN IN <tree> KIND <kind> BUDGET <n> <project> (markers after the path) | parsed | missing | refused: the path it read does not exist |
| F03b | SPAWN AS <phrase> KIND implementation FROM <main> <project> | parsed | ok | GREEN, and the cut refuses it |
| F18 | SPAWN IN #<id> <tree> on a tree that stands and has not landed | parsed | ok | accepted |
| F19 | SPAWN KIND <kind> IN #<id> <tree> | parsed | ok | accepted |
| F20 | SPAWN IN <tree> (no row) | parsed | ok | accepted |
| F21 | SPAWN KIND <kind> FROM <branch> #<id> <project> | parsed | tree_cap_assistant | refused: assistant cap (board state) |
| F22 | SPAWN IN ROW <id> <tree> | parsed | ok | accepted |
| F23 | SPAWN KIND <wrong kind> IN #<id> <tree> | parsed | kind-tree | refused by a documented rule |

## What fails first try
1. The pre-flight is green for a cut that refuses: F04 and F03b (implementation at the root). planCut refuses both with implementation-at-root (lib/branch-kind.js:333, :361-362); spawnLineCheck never calls it (lib/assistant.js:2302-2360). Smallest change: one planCut call after step 4 of spawnLineCheck.
2. The assistant cap refuses every row-linked cutting form: F06, F08, F15, F16, F21 (5 live trees, cap 4). The cap and lane checks live inside cutForRow, which runs only for a line that links a row (lib/assistant.js:2364, :1904, :6556-6562), so the same fresh cut with no row is answered ok. Smallest change today: settle one run, or set Live trees per assistant to 5 (lib/assistant.js:1697-1698). To make the cap hold on every form: ask the same pair on the keyless path.
3. The shape brackets [KIND <kind>] as optional while the cut refuses a line without one: F01 and F07, kind-missing. Smallest change: unbracket KIND in spawnShapeLine and docs/tree-kinds.md:39-41.
4. FROM <sha> is promised in docs/using-the-board.md:342 and lib/assistant/actions.js:541 and refused at lib/jobs.js:2312: F10, from-commit. Smallest change: drop 'or a commit' from the two promises.
5. Markers after the IN path become part of the tree: F17, target carries ' KIND turnover BUDGET 1800 agent-worktree-gui'. Four lines in readSpawnTarget if the order is to be tolerated.
6. The finished-tree test is row-scoped: the same tree is refused tree_landed with a row (F12, F13) and allowed with a warning without one (F11); stated at lib/reuse-policy.js:425 and :426-431.

## Evidence

Every line, its parsed spec, and the panel's ok, reason and remedy verbatim are in the page beside this file: `docs/reports/spawn-form-matrix-2026-12-09.html`.

Frozen at 2.17.2, commit cba5324a. A later main is a new report, never an edit to this one.
