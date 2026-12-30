# Versioning this panel

The version is one number, declared once, in `package.json`'s `"version"`. The server reads that field and hands
it to the page, which prints it on the board's own config line (`v0.84.0 · 9 project(s) · …`), so a bump is a
one-line change and is visible where you already look. Two things anchor the number to history: an annotated
`v<version>` tag at the commit that first declared it, and `CHANGELOG.md`, rendered from the commits between
consecutive tags. `npm run verify:version-tags` fails when a bump has no tag; `npm run changelog` rewrites the
changelog and `npm run changelog:check` fails when it is stale.

## The tag, and the changelog it renders

A version number is anchored by an annotated tag, `v<version>`, at the commit on `main` that first declared it,
and `CHANGELOG.md` is rendered from the commits between consecutive tags — so the two cannot describe different
history. The gate is `npm run verify:version-tags`: it walks `git log -p --follow -- package.json` and fails when
a bump has no tag at its commit, when the tag points at another commit, when it is lightweight, when it names
a version `package.json` never held, or when a commit's own patch replaces a higher version with a lower one -
unless that exact finding is pinned as class: allowed in `tools/version-tags-pins.json` - a class: repair entry
there is an unfixed defect and fails the gate (see "Findings that are pinned by name" below).

**A tag is an anchor only where `main` carries its commit.** A tag is a repository-wide claim, and a reader of
`main` can only follow a commit `main` took, so a version tag that names a commit `main` never carried is refused
as `off-main` - the finding names the tag, its commit and the branch still holding it. Two shapes stay notes
rather than failures, because neither is a claim somebody can settle by landing: a tag no branch holds at all (a
fossil of a rewritten history; deleting it is a cleanup row's job, not every landing's), and the branch's own
newest bump, tagged on the commit that declared it (the pre-landing anchor `node tools/version.mjs apply` writes -
the branch carries it so the gate can read it, and the landing moves it onto the commit `main` carries). A rebase
merge re-creates the bump commit, so the tag then names the branch's pre-merge sha; the landing's own render exempts
exactly the tag its release-tag step is about to move, and a plain render or the gate - which repair nothing -
still refuses it.

The two honest dispositions for an off-main tag, both named in the finding:

    git tag -f -a v1.191.1 <commit main carries> -m "v1.191.1" && git push --force origin v1.191.1   # re-point
    git push origin :refs/tags/v1.193.1 && git tag -d v1.193.1                                      # delete

Re-pointing is for a number `main` does carry, at the commit that first declared it on `main`; deleting is for a
number `main` never carried, and the branch the tag came from is named in the commit that records the repair. An
orphan tag whose own commit does not declare the number at all (`orphan-tag`) is retired the same way, once its
row is closed.

`npm run changelog` refuses on the same rule, scoped to the sections it is about to write: a version tag for a
release above the file's newest section, whose commit `main` never carried, stops the render before anything is
written, with the tag, its commit and its branch in the message. The scope matters - a kept section is the file's
own business and the gate's, and another branch's unlanded bump is not this render's claim, so a render of `main`
is never blocked by a neighbour's draft tag.

A rebase merge re-creates the branch's commits on `main` with new shas, so the anchor has to move with them.
`node tools/version.mjs apply <level>` does the anchoring itself: on a clean tree it writes the number, commits it as
`chore: <version> — the version this landing carries`, and creates `v<version>` annotated on that commit — so the
branch carries a tag the gate can read. On a dirty tree it writes the number and stops, saying which it did,
because a tag belongs to a commit that carries the bump and nothing else; commit the change by hand, then
`node tools/version.mjs tag`.

A bump may not take a number another release already holds. Before `apply` writes, it refreshes `origin/main` and
reads the `v*` tags on the remote; a number the base already carries, or one a tag already names, is refused before
anything is written, in a sentence naming the number and the tag that holds it (`1.210.2 is taken: v1.210.2 already
names f499a264 on origin, and origin/main carries 1.210.1`). The claim that caused the refusal is fetched into the
clone, so a second run takes the number above it. This is the bump-time half of the race; `npm run land:pr` is the
landing-time half. It re-reads the branch's number against `origin/main` just before the merge, and when the base has
caught up with it, moves the number on the branch's own tip, pushes that commit, and says which number it moved to -
so the merge carries the bump like any other, and the release tag names the commit that first declared it. A branch
whose bump was taken therefore lands one release above the number it originally chose, never as a no-op under the
base's number.

The MOVE is the landing's, not a hand step after it. A rebase merge re-creates the bump commit, so the tag still
names the branch's pre-merge sha and `npm run verify:version-tags` reads `wrong-commit` on `origin` the moment the
landing is called finished — that is how v1.66.6 was left on `e0a2875` while `main` carried `d11bb9bf`. So
`npm run land:pr` and `npm run land` both run the move themselves, through `tools/release-tag.mjs`: after the
merge, they anchor `v<version>` at the commit the merged `main` shows first declaring it, push it with `--force`,
and read `origin` back to print where it landed. A tag already right on `origin` is left alone — no force-push —
which is what makes a second run a no-op. Landing by hand is one command too:

    node tools/release-tag.mjs --ref origin/main

`tools/release-tag.mjs` reads the number from the ref's tree and the commit from the same walk the gate judges,
refuses to anchor a number that walk does not show being declared, and is a no-op (exit 0) when the tag already
names the right commit. `node tools/version.mjs tag` is still there for a tag the branch writes before its merge.

A bump that reached `main` without its tag is repaired by one idempotent pass:

    node tools/version.mjs backfill --push

It tags every version in `package.json`'s history that has none, at the commit the walk says first declared it,
and sends only the tags it created. An already-anchored version is counted and skipped, so a second run creates
nothing and exits 0 — it never duplicates a tag, and it will not rewrite a pushed one.

## Findings that are pinned by name

A gate's value is the difference between what it read today and what it read yesterday. `main` carried fourteen
findings before this file existed - three numbers that went backwards, seven tags on commits `main` never carried,
four releases with no tag at all - and every landing read the same fourteen beside its own damage. A reader could
not tell them apart, so the gate stopped being a signal.

`tools/version-tags-pins.json` names those findings once. A pin is one finding's identity (kind, number, the commit
the finding is about and, for a wrong anchor, the commit the tag points at), a class, and a written reason. The gate
still computes every finding and still prints every pinned one on every run. There are TWO classes, and the file must
say which:

| class | what it means | does it fail the gate? |
| --- | --- | --- |
| `allowed` | The tag genuinely cannot sit on `main` and never will: `main` never carried that number, so there is no commit on `main` to re-point it at. The reason names the release and the branch that still holds it. | no - it is printed with its reason |
| `repair` | An unfixed defect whose fix is a command somebody still has to run. The entry carries that command, and the failure names the tag, the commit and the command. | YES - the gate exits 1 until the command runs |

A pin may never mean "this is broken and I could not fix it" and pass. An `allowed` entry whose reason reads as an
instruction ("waiting on a tag write", a `git tag ...` command) is refused as a mislabelled repair. Four rules keep
the file honest:

- **Nothing is dropped.** Pinned findings are printed with their reasons, and the counts are on the gate's own lines,
  so a green gate never reads as "nothing was found".
- **A pin covers exactly one finding.** A tag moved onto another wrong commit, a different declaring commit, or an
  event that no longer happens is a new fact, not the pinned one.
- **A stale pin fails.** When a repair lands the finding goes, and the pin must be deleted in that same commit. A pin
  whose tag now resolves on `main` is stale for the same reason, and says so, naming the tag and the commit it reads.
- **A repair entry fails.** It is a defect, not a decision: the gate is red until the command beside it runs.

The file as it stands: eight `allowed` entries - three numbers that went backwards on an older line, and five tags
`main` never carried and a branch still holds - and five `repair` entries: v1.82.2, v1.173.2, v1.191.0, v3.43.14 and
v3.43.58, each with the `git tag -a ...` that writes it. The check exits 1 until those five tags are pushed, which is
the point. A landing cannot make the list longer: `npm run test:changed` refuses a change that adds a finding, adds a
pin over a finding `main` never carried, relabels a repair instruction as allowed, or leaves a pin naming nothing.

    node tools/verify-version-tags.mjs                 # HEAD; a fixture with no pins file has no pins
    node tools/verify-version-tags.mjs --ref main      # the release branch, the read a landing is judged by
    node tools/verify-version-tags.mjs --offline       # this checkout's refs only, never the network
    node tools/verify-version-tags.mjs --pins <file>   # another file; a missing one is exit 2, not a pass

The full classification of the fifteen findings this file was written for - each one's tag, commit, changelog line
and verdict, with the gate's output before and after - is `docs/reports/verify-version-tags-15-2026-11-28.html`.
This reread, the two classes and the landing gate that now enforces them are
`docs/reports/version-tag-pins-gate-2026-12-23.html`.

## The changelog lands at the merged tip, in the landing's own last step

A landing renders `CHANGELOG.md` once, at the merged tip, after the merge — never on the branch, and never as a
follow-up row. Every section links the shas of the commits it lists, and a rebase or squash merge re-creates the
branch's commits on `main` with new ones: a section written on the branch names commits the reader cannot follow,
and the merged tip is red the moment it lands. The order is the rule, and the merge and the render are ONE command:

    node tools/version.mjs apply <level>   # 1. the bump, on the branch; the tag anchors that commit
    git push -u origin <branch>            # 2. the branch and its pull request
    npm run land:pr -- <n>                 # 3. the merge, the anchor moved, the render at the merged tip, the push

`npm run land:pr` (`tools/land-pr.mjs`) is a landing that finishes its own changelog and its own anchor. A bare
`gh pr merge <n> --rebase --admin` bypasses the pre-push hook that renders, which is how `CHANGELOG.md` went stale
at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and at 1.65.3: the merge landed, the next tip was red, and the
render was a second command no brief named. So a brief names THIS command, not a merge. It does, in order:

1. reads the pull request and judges it BEFORE anything is merged - a CLOSED PR, a PR into another base, one GitHub
   reads as CONFLICTING or DIRTY, or a pull request whose base moved are all refusals that leave the tip untouched,
   because a merge that cannot be followed by its render is worse than no merge: nobody then owns the render. THE
   PRIMARY CHECKOUT'S OWN STATE IS NOT ONE OF THEM. Its dirty files, its staged index and the branch it is on are
   facts about that checkout, and a landing is decided by the branch, the pull request and the remote: one run's
   scratch files must not stop another run's landing. The post-merge half runs in a tree of the landing's own, so the
   checkout never has to be clean - it is reported in one line, and nothing here writes it;
2. merges it with `gh pr merge <n> --rebase --admin`, reads the PR back until it reads MERGED with a merge commit,
   and never reports a landing it did not read back;
3. cuts the landing's own tree - a `git clone --shared` of the primary, on the base at the merged tip, with the
   primary's remotes and hooks - and does the rest of the work there;
4. moves the release tag onto the merged commit (`tools/release-tag.mjs`), before the render, so a render that fails
   still leaves the number anchored at the commit `verify-version-tags` reads;
5. runs the render in that tree through `npm run land`: the incremental path, one `CHANGELOG.md` docs commit, the push;
6. proves the tip is not red by running `changelog --check` and printing the release count it read, e.g.
   `land-pr: done - PR #412 landed at 8f2a1b3, changelog --check reads current - 445 releases, tag v1.66.7 at 8f2a1b3`.
   The tree is removed and the primary's index is proved untouched on every exit path, a crash included, so the next
   landing cannot be blocked by this one; the primary is then OFFERED a fast-forward, and a checkout that declines it
   is a note rather than an owed step.

`--check` is the same judgment with nothing touched: it prints the PR's state, where the primary checkout stands and
whether the command would merge. The steps it composes, for a PR already merged or a landing done by hand, are still
runnable one at a time:

    gh pr merge <n> --rebase --admin       # the merge, when the PR does not already read MERGED
    npm run land                           # at the merged tip: render, commit only CHANGELOG.md, move the tag, push
    npm run land:check                     # "changelog: CHANGELOG.md is current — N releases"

`node tools/land.mjs` renders from the base's own history (the shas the merge produced, never the branch's), refuses
a branch, a dirty tree or a base that moved, commits the render as its own docs commit (no version, no tag), moves
the release tag onto the commit the base's history shows first declaring it, pushes both, and proves itself by
re-rendering (`land: CHANGELOG.md is current — N releases, nothing to render` on a second run). A landing is not
finished while the tip reads red: that reading is the landing's own failure to fix, not a follow-up row's job.

The render is **incremental**, and that is what makes the step runnable at all. A section costs one
`git log <previous-tag>..<tag>`, so a 400-release history took minutes of wall clock — past the 600 second cap a
landing command runs under — and the post-merge render could never complete: `CHANGELOG.md` topped at v1.53.6 while
main was 1.57.0. `npm run land` therefore renders only what the file does not already carry: the sections it has were
rendered from the same history, so they are kept byte for byte (and their counts feed the header), and only the
releases above them are listed. A section naming a commit the base does not carry — a branch render whose commits a
rebase merge re-created — is rendered again, which is the defect this step exists to repair. `--full` rebuilds every
release from the first tag for a file damaged past what a forward render can fix.

A branch that carries a bump reads red under `npm run changelog:check` until the merge — the section it would add
names the bump commit's pre-merge sha. That red is expected, and rendering on the branch to clear it is the defect
this section exists to stop.

A render that is the whole PR — a housekeeping commit that catches the file up — spends no number and creates no
tag: it lands at the base's own version.

The working proof is one ancestry test per sha the newest section links:

    git merge-base --is-ancestor <sha> origin/main

## Where the number is enforced: the landing, not the push

A push to a work branch is not gated on the version. `.githooks/pre-push` runs `node tools/version.mjs check
--advise` for any push that does not touch `main` or `master`: it prints the branch version, the base ref, the base
version, the commits the branch adds and the level it would suggest - and it passes. The reason is in the hook's own
header: demanding an edit to the same line of `package.json` on every branch made that line a conflict magnet (three
PRs collided on it in one night: 1472, 1473, 1477), and the same judgement was being made twice, at push time and
again at merge time.

The enforcement point is `npm run land:pr` (`tools/land-pr.mjs`), which reads the branch's number against
`origin/main`'s immediately before the merge:

- **carry**: the branch is already above the base. The number travels with the PR, its tag anchors the commit the
  merge re-creates, and the landing writes nothing.
- **move**: the base has caught up with, or passed, the branch's number. The landing computes the next free number
  above the base from `inferLevel` and the remote's `v*` tags, writes it into the branch's `package.json` as its own
  commit, and pushes that commit to the PR head - `moveBranchBump`, before the merge - so the merge carries a bump
  like any other and the release tag names the commit that first declared the number. Row 1377's landing spent
  3.43.29 that way without the branch ever touching the version line.

A branch carrying no bump therefore lands at the level the landing infers, and two equal numbers infer a **patch**. A
worker who judges the change a minor or a major must still say so by bumping it on the branch
(`node tools/version.mjs apply minor`), or the landing lands it as a patch: `landingBump` reads the two numbers and
the remote's tags, never the PR body.

**The one path this does not protect** is a hand `gh pr merge --rebase --admin` that does not go through
`npm run land:pr`. It bypasses both halves - no number is written and no changelog is rendered - so `main` can carry
a stale number and a stale `CHANGELOG.md` until the next landing or `npm run land`. That is a recovery path, not a
gate: `landingBump` moves a stale number at the next landing and `npm run land` renders the file, but nothing
refuses the hand merge itself.

A push to the base keeps every refusal it had: `node tools/version.mjs check` refuses a `main` push whose number is
not above `origin/main`'s current tip (being behind is itself a refusal), and `node tools/land.mjs --check` refuses a
`main` push whose `CHANGELOG.md` is stale.

## The bump is a judgement, made by the agent landing the change

A version number answers one question: *who outside this PR can this break, and how much?* That is a question
about the diff, and the only reader who has the diff is the agent landing it. So:

- **the level is the landing agent's call**, not the tool's and not the hook's. `node tools/version.mjs suggest`
  reads the commits and prints an advice; that advice is a floor to argue with, not an answer.
- **the bump goes in the same PR as the change it describes.** One branch is one revertable unit, landed as one
  commit on main, so the version that names the change has to travel with it. A bump landed separately cannot be
  reverted with the thing it was describing.
- **the same level, and the reason for it, go in the PR body and in the commit the change lands with** — the
  squash merge composes main's commit body out of this branch's own subjects, so a bump with no reason behind it
  becomes a version number in main's history that nobody can account for.

## The three levels

### major — a contract someone outside the PR depends on breaks

Someone else's file, habit or code stops working. In this panel that means, for example:

- **a store the panel reads back changes shape** — the job store it reloads on restart, the description record
  and its own `DESCRIPTIONS_VERSION` (`lib/descriptions.js`), `assistant.json`, the charter file. An old file
  that no longer loads, or loads as something else, is a broken contract.
- **an action line's grammar changes** — the lines a model is told to write and the panel is told to carry out
  (`lib/assistant/actions.js`). Every line a model already wrote stops meaning what it said.
- **a route's payload changes** — a route the page is built around (`/api/settings`' `settings` object, the SSE
  snapshot) losing a field or changing a shape, for anyone with a client, a bookmark or a script of their own.
- **a config key goes away** — `config.json` is the reader's file. Removing or renaming a key makes their file
  stop meaning what it says.
- **a gesture is swapped** — the shape of `Swap the reply box's gestures: Ctrl+Enter steers, Enter holds the
  reply`: muscle memory is a contract too, and everyone who learned the old one is broken by it.

No merge on main has been landed as a major yet: `0.2.0` was declared wholesale, not derived
(`Bump version to 0.2.0`), so the first major is the first real break.

### minor — a new capability that breaks nothing

Something the panel could not do before, added without moving what already exists:

- **a new section or strip** — `Add a Charter tab beside Scratchpad that reads and edits the file`.
- **a new source of rows** — `Monitor Claude Code sessions alongside Hermes`.
- **a new reader-facing affordance** — `Collapse a big paste into one inline chip the reader can quote, unfold
  and delete`.
- **a new route, or a new field on one** — additive, and the old shape still answers.
- **a new harness that enforces something** — a check that can now fail a landing (`Put the chart's age collapse
  under a browser proof`) is a capability the repo did not have. This is the one place the scale needs care: a
  *new* gate is a minor, while *changing an existing test* (below) is a patch.

### patch — a fix, a doc, a refactor, or a test-only change

Nothing new for a user and nothing broken for anyone:

- **a fix** — `Stop offering an approval the gateway has already decided`.
- **a doc** — anything under `docs/`, this file included.
- **a behaviour-preserving refactor** — `Lift the event-to-console translator into its own module`: the code
  moved, the panel behaves the same, and the module count is not a capability.
- **a test-only change** — adjusting, extending or repairing a harness, `A verify script's scratch store goes
  with its run`.

## What the tools do, and what they do not

| | |
|---|---|
| `node tools/version.mjs suggest` | reads the branch's commits (and its PR's title and body, when `gh` has them) against the base and prints the level it reads from the conventional-commit prefixes, with a reason per commit. It says so when a prefix is missing instead of guessing. **Advice — it writes nothing.** |
| `node tools/version.mjs check` | the gate's two policies, chosen by the caller. **Strict** (no flag): compares the number the branch would push (HEAD's `package.json`) with the number at the base ref's **current tip** (`origin/main`'s tree - never the merge-base, never this checkout's own file) and exits non-zero unless the branch is strictly above it. Two states are refused: the number unchanged while the branch carries commits to land, and the number **behind** a base that has moved (a branch cut before main bumped carries main's old number, and that is not a bump). **Advisory** (`--advise`): the same comparison, the same commit list and the same level advice, and a pass - the number is decided at the landing, so a work-branch push carries no bump; it still refuses when it cannot compare the two numbers at all. It prints what it compared on **both** outcomes, so silence is never a pass, and it never writes. The pre-push hook picks the policy from the refs it is given: strict for a base push, `--advise` for every other. |
| `node tools/version.mjs apply <patch\|minor\|major>` | writes the new version to `package.json` — the one place it lives — and prints old and new. Run by the landing agent, deliberately; never by `check` and never by a hook. |
| `node tools/verify-version-tags.mjs` | the anchor's gate: walks `git log -p --follow -- package.json` and fails when a version that first appeared at a commit has no annotated `v<version>` tag there, when the tag points at another commit, when it is lightweight, when it names a version `package.json` never held, or when a commit's patch replaces a higher version with a lower one. A finding pinned as class: allowed in `tools/version-tags-pins.json` is still printed with its reason and does not fail; a class: repair entry fails with its tag, its commit and its command, and so does a pin that names no finding or whose tag now resolves on main. `npm run verify:version-tags`. It exits 2, never a vacuous pass, when the walk comes back empty or the pin file does not parse. |
| `node tools/changelog.mjs` | renders `CHANGELOG.md` from the commits between consecutive tags, newest first, grouped by the conventional-commit prefix. The render is **incremental**: the sections the file already carries are kept byte for byte and only the releases above them are rendered, because a render of every tag in this history runs past the 600 second command cap a landing runs under. `--full` rebuilds every release from the first tag; `--since v<version>` prints only what came after the build a tab is running; `--check` fails when the file is stale. `npm run changelog`, `npm run changelog:check`. |
| `node tools/land.mjs` | **the landing's last step**, run on the base branch after the merge: re-renders the changelog from the base's own history (the shas the merge made) — forward from the sections the file already carries, so the step finishes — commits only `CHANGELOG.md` as a docs commit, moves the release's tag onto the commit the base's history first declares the number at, pushes the base and the tag, and proves itself by re-rendering. `--check` renders in memory and exits 1 when the base is stale or a section names a sha the base lacks (writes nothing, no tag moved); `--render` writes the file only, for a branch preview; `--full` rebuilds every release. Refuses on a branch, a dirty tree, or a base that moved. Idempotent: a second run commits nothing, moves no tag, and leaves the tree clean. `npm run land`, `npm run land:check`. |
| `node tools/release-tag.mjs` | the anchor's **move**, as a step the landing runs: reads the version from the ref's tree, asks the same walk `verify-version-tags` judges which commit first declared it, and creates or moves the annotated tag there and pushes it (`--force` only when origin already carries the ref). Judged against `origin`'s tags, parsed by the gate's own parser; a tag already right is left alone, so a second run is a no-op. `--no-push` anchors in the checkout only; `--dry-run` writes nothing. Called by `tools/land.mjs` and `tools/land-pr.mjs` after a rebase merge, so the tag a re-created commit orphaned is moved without a hand step. |
| `.githooks/pre-push` | splits by the ref it is given: a push to the base runs `check` and keeps every refusal (a number not above the base's, a base that is behind, a stale `CHANGELOG.md`); a push to any other branch runs `check --advise`, prints the comparison and the level advice, and passes. The number is enforced at the landing - see "Where the number is enforced" above. |
| the merge prompt (`lib/merge-prompt.js`) | tells the landing agent to decide the level from the diff, run `apply`, and state the level and the reason in the PR body and the commit. It makes the render PHASE 4, at the merged tip after the merge, so a landing cannot finish with a stale changelog and a remembered second step is not part of the pipeline. |

The prefixes `suggest` reads are the ordinary ones: `feat:` → minor, `fix:`/`docs:`/`test:`/`chore:` → patch,
`!` after the type (or a `BREAKING CHANGE:` line in the body) → major. A commit with no prefix it can read is
reported as unclassified and the level it prints becomes a floor rather than an answer.
