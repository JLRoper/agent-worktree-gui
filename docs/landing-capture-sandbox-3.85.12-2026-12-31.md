# Landing: a capture writes into a sandbox, so a gate pass cannot dirty a tracked tree (3.85.12)

Measured on this branch rebased onto origin/main `a5c7553c` (3.85.11), 2026-12-31 01:58 local / 06:58 UTC. The first
readings were taken at `090d0932`; main then landed three commits and the rebase was taken, so the two gates below were
re-run on the rebased tree and the figures quoted are that run's. They touch no file this change measures.

The reader kept meeting a dirty local main and a stash-or-cut-from-remote card on every new cut, and asked what was
causing it. The cause was our own capture tools. Each resolved its screenshots from its own file:

    const SHOT_DIR = path.join(TREE, "docs", "reports", "assets", "clarify-reask");

so running a gate wrote a PNG into a TRACKED directory, and the checkout read dirty afterwards. No ignore rule can
silence that, because git's ignore rules do not apply to tracked files: not the repo `.gitignore`, not a machine-wide
ignore, not `.git/info/exclude`. The measured file was `docs/reports/assets/clarify-reask/popup-with-reask.png`,
rewritten by a full run of `tools/verify-clarify-reask.mjs`.

## What a capture does now

`tools/capture-dir.mjs` owns the resolution, and 61 tools call it:

| invocation | where the capture goes |
|---|---|
| `node tools/verify-x.mjs` | `<tree>/.captures/<topic>/` - ignored, so a gate pass cannot touch a tracked file |
| `node tools/verify-x.mjs --shot` | `<tree>/<publish>`, the tracked path that tool used to write |
| `--shot <dir>` / `--out <dir>` / `--shots <dir>` | that directory, the flags the tools already documented |

A sandbox capture is still produced and still readable - it is the evidence for the turn that ran the gate, and its
last line says so and says how to publish it. A published capture is a DECISION: the diff it makes is the record of
somebody meaning that image to be on main, rather than a side effect of a green run.

`.gitignore` gains ONE line, `/.captures/`, and no machine-wide rule: a host-wide ignore hides files in every repo on
the machine and forces `-f` to publish one on purpose, which is a worse trap than the one being fixed. The published
captures are untouched - 134 tracked files under `docs/reports/assets` and the whole `docs/assets` tree are exactly as
they were, nothing untracked, nothing deleted, and `--shot` writes where each tool used to write by default.

## Proof 1: a full gate run in a tree where that image is tracked leaves `git status --short` EMPTY

    $ node tools/verify-clarify-reask.mjs
          capture: <tree>/.captures/clarify-reask/popup-with-reask.png
          captures: .captures/clarify-reask  (sandbox - pass --shot to publish into docs/reports/assets/clarify-reask)
    56/56 checks passed
    EXIT=0
    $ git status --short
    $
    $ ls -l .captures/clarify-reask/popup-with-reask.png
    -rw-r--r-- 1 Roper 1074247 194928 Dec 31 01:58 popup-with-reask.png

The tool prints its capture as an absolute path; the tree prefix is shown as `<tree>` here so the line reads on any
machine, and the sandbox line under it is the tool's own repo-relative rendering.

That empty status is the exact thing an ignore rule cannot do: `docs/reports/assets/clarify-reask/popup-with-reask.png`
is tracked in this tree, so before this change the same run modified it and git named it.

## Proof 2: `--shot` still publishes into `docs/reports/assets`, and says the diff is a decision

    $ node tools/verify-clarify-reask.mjs --shot
          capture: <tree>/docs/reports/assets/clarify-reask/popup-with-reask.png
          captures: docs/reports/assets/clarify-reask  (published into the tracked tree - this diff is a decision, commit it or discard it)
    56/56 checks passed
    EXIT=0
    $ git status --short
     M docs/reports/assets/clarify-reask/popup-with-reask.png

The file was then restored with `git checkout -- docs/reports/assets/clarify-reask/popup-with-reask.png` and the status
read empty again, because this landing publishes nothing.

## Proof 3: a landing pre-flight that ran the gates and left the checkout CLEAN

    $ npm run test:changed
    test:changed - the landing gates, on this working tree:
      absolute-paths: clean - 4376 tracked files, 1809 paths in 305 allowlisted files, none new
      css-split pin: green - 3934 rules in 21 sheets match tools/css-split-pin.txt
      css-split origin: green - 21 sheets, 125 accepted edit(s), 53 accepted removal(s), 0 unexplained, 0 lost
      session-cost: green - 53/53 checks held
      report-versions: green - 52 landing-time reports under docs/reports, 52 naming the release that carries them
      landing gates: 37.0 s for seven checks, eight readings
    test:changed - 20 test files selected, 1 batch, 26.3s, exit 0
      tests 195, pass 194, fail 0, skipped 1
    $ git status --short
    $

The gate set runs `tools/docs-shape-scan.mjs`, `tools/verify-version-tags.mjs` and the rest of the seven, and 20 test
files including this branch's own; not one of them left a modified tracked file behind.

## Proof 4: the seventeen, the rest of the sweep, and what was left

The row named seventeen tools writing into `docs/reports/assets`. Reading every tool under `tools/` that calls
`screenshot()` gives 229 of them, of which 63 wrote a TRACKED path by default. All 63 are converted, and they resolve 63
publish paths into three tracked roots: 27 under `docs/assets`, 32 under `docs/reports` (16 of those under
`docs/reports/assets` - the row's own family) and 4 under `ledger/verify`. Two tools (`capture-wave-lane-options`,
`probe-wave-lane-scaling`) share one publish path, `docs/reports/wave-lane-options`.

The row's own seventeen, by name:

| tool | outcome |
|---|---|
| `verify-clarify-card-base` | converted - publishes `docs/reports/assets/clarify-card-relative-2026-11-11` |
| `verify-clarify-card-caret` | converted - `docs/reports/assets/clarify-card-caret-2026-11-11` |
| `verify-clarify-card-link` | converted - `docs/reports/assets/clarify-card-link-2026-11-09` |
| `verify-clarify-card-links` | converted - `docs/reports/assets/clarify-card-links-2026-11-11` |
| `verify-clarify-card-look` | converted - `docs/reports/assets/clarify-card-built-2026-12-30` |
| `verify-clarify-cards` | converted - `docs/reports/assets/clarify-card-shape` |
| `verify-clarify-expired-card` | converted - `docs/reports/assets/clarify-expired-card-2026-12-16` |
| `verify-clarify-links` | converted - `docs/reports/assets/clarify-popup-links-2026-12-08` |
| `verify-clarify-reask` | converted - `docs/reports/assets/clarify-reask` (the file the reader saw go dirty) |
| `verify-clarify-reask-line` | converted - `docs/reports/assets/clarify-reask-line` |
| `verify-clarify-shape` | converted - `docs/reports/assets/clarify-shape` |
| `verify-initiative-links` | converted - `docs/reports/assets/initiative-links-<version>` |
| `verify-initiative-notes` | converted - `docs/reports/assets/initiative-notes-1.174.0` |
| `verify-initiatives-search` | converted - `docs/reports/assets/initiatives-search-1.221.0` |
| `verify-initiative-tags` | converted - `docs/reports/assets/initiative-tags-1.183.0` |
| `verify-links-sort` | converted - `docs/reports/assets/links-sort-<version>` |
| `docs-shape-scan` | LEFT, and it needed nothing: it writes no capture at all. Its `docs/reports/assets` mention is a comment about another tool's output plus a self-test sample string, and its only write is the `--json <path>` a caller names |

The other 46, the same shape found by the same sweep: `capture-assistant-chip`, `capture-docked-console`,
`capture-header-stats`, `capture-initiatives-card-controls`, `capture-initiatives-redesign`, `capture-latency-chip`,
`capture-orphan-group`, `capture-turn-pool`, `capture-turnover-released`, `capture-wave-lane-options`,
`css-split-review`, `probe-wave-lane-scaling`, `verify-approval-summary`, `verify-assistant-search-all`,
`verify-assistant-search-keys`, `verify-assistant-search-order`, `verify-assistant-search-scroll`,
`verify-block-layer`, `verify-board-table-sheet`, `verify-bugs-page-promote`, `verify-bugs-slice`,
`verify-chart-turnover-cut`, `verify-clarify-history`, `verify-clarify-hotkey`, `verify-clarify-late-answer`,
`verify-collision-card-fixes`, `verify-command-audit`, `verify-console-turn-sheet`, `verify-copy-full-name`,
`verify-deliver-clarify-marker`, `verify-dock-corner`, `verify-empty-band`, `verify-focus-walk`,
`verify-hot-agent-header`, `verify-hot-agent-search`, `verify-initiative-note-card`, `verify-legend`,
`verify-permissions-history`, `verify-prompt-tab`, `verify-round-tree-layout`, `verify-round-tree-names`,
`verify-search-popover`, `verify-skills-search-chord`, `verify-turnover-branches`, `verify-turnover-chart`,
`verify-two-thread-row`, `verify-wave-lane-counts`.

What was left, and why - 166 of those 229 tools already wrote outside a tracked tree, in four shapes:

- 61 write to `os.tmpdir()` (`verify-pipeline-*`, `verify-composer-*`, `verify-queue-*`, `verify-turn-*`,
  `verify-thinking-stream`, `verify-wave-folds` and the rest of that family) - no tracked path, nothing to change.
- 46 write to `.shots/`, `.worktrees/.<name>-shots/` or a `dir/shots` inside their own temp sandbox
  (`verify-row-chips`, `verify-collisions`, `verify-active-button-toggle`, `capture-kind-column`,
  `verify-deliverables-*` and their neighbours) - `.shots/` and `.worktrees/` are already ignored.
- 44 take no output directory at all by default (`--shots` / `--out` only), so nothing is written unless a person asks.
- The remaining mentions of a `docs/` path are text rather than a destination: `docs-shape-scan`'s comment about
  another tool, `verify-assistant-queue-e2e`'s task fixtures, and the paths the fixture trees of
  `verify-deliverables-ui`, `verify-review-lane` and `verify-wave-reports` write inside their own temp clones.
- `verify-spawn-todo-bullets`, `verify-steer-card` and `verify-to-card` default into `SCRATCH` or `os.tmpdir()` for
  their screenshots, and into `docs/reports` only for the `--report` evidence PAGE a run publishes on purpose - this
  change deliberately leaves a published page where it is. `measure-uiux` and `css-split-review` likewise only READ
  `docs/reports` (`uiux-baseline/measurements.json`, `css-split.html`) to cite a number they did not measure again.

## The gate that keeps it

`test/capture-dir.test.js` holds it in two halves. The unit half proves the resolution for each flag form, that the
sandbox is outside `docs/`, and that `/.captures/` is named in `.gitignore` with its reason. The repo half names the 63
converted tools and refuses a capture destination built by hand under `docs` or `ledger` - it reads every tool that
calls `screenshot()`, so the next capture tool has to use the one authority or record an exception with its reason. It
also refuses a `captureDir(` call from a file that never imported it, which `node --check` cannot see and which two of
this change's own tools did. That refusal was proved red: a probe tool carrying
`const OUT = path.join(ROOT, "docs", "reports", "probe")` was dropped into `tools/`, the gate named
`tools/zz-rot-probe.mjs:2` and failed, and it went green when the probe was removed. Ten checks, all green.

## Version

3.85.8 to 3.85.11 on the branch's own line - a patch, because nothing a reader sees on the board changes: this moves
where a dev tool puts its own evidence, and adds the test that pins it. A sibling landing then took 3.85.11 on main, so
the rebase onto `a5c7553c` re-bumped this branch to 3.85.12 rather than leave the tip carrying the number main already
has. The commits read 3.85.8 to 3.85.11 and then 3.85.11 to 3.85.12 for exactly that reason.
