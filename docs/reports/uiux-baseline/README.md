# The UI/UX comparison baseline

Frozen on 2026-12-05, from the v2.6.3 audit, for the UI/UX remediation initiative (wave 0). The final
audit of that initiative compares a new build against the numbers held here, and a comparison is only
worth something when both sides were measured the same way. `tools/measure-uiux.mjs` is that way, written
down.

## What is here

| file | what it is |
|---|---|
| `../uiux-audit-2026-12-05.html` | The audit itself, frozen: the good parts, the 20 findings and the Measurements section. 27 distinct screenshots are embedded as data URLs (31 image tags, four of them reused), 4,882,678 bytes of image data in a 6,564,484 byte page. Do not edit it: a later build is a new report, never an edit to this one. |
| `measurements.json` | The Measurements section as data, with the state stamp the audit printed, the viewports, the method in one paragraph, and a manifest of the 27 screenshots (alt text, bytes, first 16 hex of the sha256). |
| `shots/` | The reference board shots the baseline run saved: 1440, 1100 and 900 float closed, and the assistant float open at 1440 and 900. These are this build's renders. The 2.6.3 renders are inside the audit, one per finding. |
| `parity.json` | The run record of `tools/measure-uiux.mjs` on the build this folder landed with: every measured value, its baseline, its verdict, the state stamp, the pinned queue row and the shot paths. |

## How to repeat the method

```
node tools/measure-uiux.mjs --shots --out docs/reports/uiux-baseline/shots --json docs/reports/uiux-baseline/parity.json
```

That starts a scratch panel on a free port (never 7331), over a COPY of the panel's data directory under
the OS temp folder, with the assistant loop switched off, and drives it with Playwright at 1440 x 950,
1100 x 900 and 900 x 800. The live panel is never opened, restarted or written to. Every run also hashes
the frozen audit page and reports whether its bytes still match `measurements.json`'s `reportSha256`; a
mismatch means the numbers on this side are being compared with a page nobody froze.

Flags that matter:

- `--state <dir>` measures a prepared data directory (one carrying `state/` and `logs/`) instead of a fresh
  copy. A comparison audit should use the same prepared directory on both sides when it can.
- `--root <dir>` serves another checkout, so a `git archive` of an older ref can be measured with the same
  file. This is how the harness was proved against v2.6.3 (`git archive v2.6.3`).
- `--assert` exits 1 unless the audit's measurements reproduce: a PINNED value moved, a state directory or
  a Playwright install missing, a page error, or an audit page whose bytes are no longer the frozen ones all
  fail it. The run also prints the audit's 28 Measurement rows section by section: 17 are asserted on every
  run and 11 are reported as population. It is not wired into package.json's `verify:*` scripts: a comparison
  harness that goes red when the interface improves is not a gate.

## Pinned and population values

The harness prints both, and marks which is which.

A PINNED value is a property of the stylesheet or of a case the audit named and this folder freezes: the
eight contrast pairs, the queue row 971 title and thread widths, the three clipped header labels, the board
row height, the float and board widths, the settings window, and the document width against the viewport.
A change in one of these is a finding.

A POPULATION value moves with how much the board holds: the type census, the branch cell and verdict badge
(the widest branch and the badge text are content), the queue row height (its fact and note lines), and the
header height at each width (the chips wrap when the counts grow). The audit's own stamp was 124 projects,
432 worktrees, 290 unmerged and 60 dirty. The parity run on this build read 125, 409, 400 and 2. Every run
prints its stamp so a reader can see whether the two boards are comparable before trusting a population
delta; the scratch copy's rows are still filling as its scan runs, so the stamp is a capture-time count and
not the served board's.

A population case with no content in the state prints `absent` and is named in the audit summary: a board
whose measured table carries no UNMERGED row has no verdict badge to measure, which is a fact about the
state, not a case the harness skipped. A case with no row at all prints `missing` and fails `--assert` when
it is one of the pinned values.

## The measured queue row

The audit's headline truncation case is queue row 971: a 106 character title, measured while the row was
QUEUED, 120px visible of 575px of content. A closed row renders its title at weight 400 (`public/queue.css:58`)
and measures 18px narrower, so the harness sets row 971 back to `queued` in its state copy, by id, and says
so in its output. If the row is gone from the queue entirely it is inserted with the audit's exact title and
thread id (`wtgui-read-queue-row-971-in-your-q-927cba`). That is the only edit the harness makes to the state.

## Limits a reader should know

- The audit's own state copy was not kept. Population counts therefore cannot be compared exactly; they are
  reported, with the stamp, and never asserted.
- The queue thread id's VISIBLE width (119px in the audit) follows the fact pills a row carries, which is
  state. Its content width (330px) is the string, so that is what the harness compares.
- The audit's geometry table prints 950px for the header at 1440. 950 is the viewport height, so the value
  is carried as 95px, and the run prints both its measurement and the baseline beside it.
- The audit's eight contrast pairs include one (the merged chip) that only exists on the board when some
  project has a merged tree. When none does, the harness measures that pair on a probe element the page's
  own `chip good` class paints, and marks the row `(rendered probe)`.
