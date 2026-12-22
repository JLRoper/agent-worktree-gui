// tools/row-chips-read.mjs - the two readings tools/verify-row-chips.mjs takes of the board's own rows, and the wait
// between them: the verdict counts a project header's bar is judged against, and the moment every one of that
// project's trees has FINISHED being classified.
//
// WHY THIS IS ITS OWN MODULE (row 1264). A tree's verdict arrives in two steps: a fast read that has not classified
// it, and the full read that does (lib/store.js putRow marks the row `verdictStale` until then). The gate used to
// poll for "a verdict string is present" on a 1 s clock and then read the counts, so a row that had inherited a
// verdict while still flagged stale - or one whose full read had not run yet when the clock ran out - was read as
// classified. The plain section then asserted the arithmetic of a board that was still moving, and two checks failed
// on runs that had done nothing wrong. The wait below is on the state the counts depend on: every row present, every
// row carrying a verdict, and NO row flagged `verdictStale`. A longer clock would only have hidden it longer.
//
// THE PREDICATE RETURNS A BOOLEAN, and it has to: page.waitForFunction resolves on a TRUTHY return, so a predicate
// that handed back its own report object would resolve on its first look and wait for nothing at all. The report is a
// second function, asked only once the wait has run out - which is what names the tree that never arrived.
//
// The page-side functions are written to be handed straight to page.evaluate / page.waitForFunction: each is
// self-contained and reads the page's own `state`. In this process the same functions run in the tests against a
// stand-in `state`, which is how the wait is proved instead of asserted in a comment.
import path from "node:path";
import { fileURLToPath } from "node:url";

// The verdict words that are not "work waiting to merge" and are not counted as one. Kept here rather than in the
// gate so the counts and the tests read the same list.
export const VERDICT_SKIP = ["ON MAIN", "ON BASE", "RELEASED", "STALE"];

/**
 * One project's five counts, computed from the rows the page holds. This is the gate's INDEPENDENT reading: the page's
 * own bar is built by public/core/project-tally.js, and a check that read the page's own answer back would agree with
 * itself whatever it said.
 */
export function verdictCounts(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object");
  const v = (r) => String(r.verdict || "");
  const skip = new Set(VERDICT_SKIP);
  const live = list.filter((r) => !r.verdictStale);
  return {
    rows: list.length,
    merged: live.filter((r) => v(r).startsWith("MERGED")).length,
    noCommits: live.filter((r) => v(r).startsWith("NO COMMITS") || v(r).startsWith("EMPTY REPO")).length,
    unmerged: live.filter((r) => !v(r).startsWith("MERGED") && !v(r).startsWith("NO COMMITS") && !skip.has(v(r))).length,
    dirty: list.filter((r) => r.dirty || r.untracked).length,
    pending: list.filter((r) => r.verdictStale).length,
    removable: list.filter((r) => r.mergeable).length,
  };
}

/** A row that has finished being classified: it has a verdict, and the store has stopped flagging it stale. */
export function rowSettled(row) {
  const v = String(row?.verdict || "");
  return Boolean(v) && v !== "\u2026" && row?.verdictStale !== true;
}

/** Every row of the list has finished being classified. An empty list is NOT settled: nothing has been read yet. */
export function rowsSettled(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === "object");
  return list.length > 0 && list.every(rowSettled);
}

// ---- the page side: the same questions, asked of the live page ------------------------------------------------

/**
 * THE WAIT'S PREDICATE, and it answers true or false, never a report: true when the project has at least the rows the
 * fixture put in it and every one of them has finished being classified. It MUST be a boolean - page.waitForFunction
 * resolves on a truthy return, so a predicate handing back its own report object would resolve on the first look.
 */
export function settledInPage(spec) {
  const name = String((spec && spec.name) || spec || "");
  const want = Number((spec && spec.rows) || 0) || 0;
  const all = [...state.rows.values()].filter((r) => r.project === name);
  if (all.length < want) return false;
  return all.every((r) => {
    const v = String(r.verdict || "");
    return Boolean(v) && v !== "\u2026" && r.verdictStale !== true;
  });
}

/**
 * WHAT IS STILL HOLDING THE WAIT UP, asked of the page once the wait has run out: the rows on the board that carry no
 * verdict, the rows still flagged stale, and whether the board is short of a row altogether. Each is named by path, so
 * a failure says WHICH tree never arrived instead of "the wait failed".
 */
export function settledDetailInPage(spec) {
  const name = String((spec && spec.name) || spec || "");
  const want = Number((spec && spec.rows) || 0) || 0;
  const all = [...state.rows.values()].filter((r) => r.project === name);
  const v = (r) => String(r.verdict || "");
  const blank = all.filter((r) => !v(r) || v(r) === "\u2026").map((r) => ({ path: r.path, verdict: v(r) }));
  const stale = all.filter((r) => r.verdictStale === true).map((r) => ({ path: r.path, verdict: v(r) }));
  return {
    name,
    settled: !(all.length < want) && !blank.length && !stale.length,
    rows: all.length,
    want,
    short: all.length < want,
    blank,
    stale,
    verdicts: all.map((r) => v(r)),
  };
}

/** The page's rows for one project, reduced to the facts a count is drawn from. */
export function rowFactsInPage(name) {
  const project = String(name || "");
  return [...state.rows.values()]
    .filter((r) => r.project === project)
    .map((r) => ({
      path: r.path,
      verdict: String(r.verdict || ""),
      verdictStale: r.verdictStale === true,
      dirty: Boolean(r.dirty),
      untracked: Boolean(r.untracked),
      mergeable: Boolean(r.mergeable),
    }));
}

/** What the page holds for the fixture's projects, for the gate's log and for a timeout's reason. */
export function verdictsInPage() {
  const rows = [...state.rows.values()];
  const of = (p) => rows.filter((r) => r.project === p).map((r) => String(r.verdict || ""));
  return { proj: of("chip-proj"), clean: of("chip-clean"), projects: [...state.projects.keys()].filter((n) => /^chip-/.test(n)) };
}

/**
 * ONE PAGE TURN: a project's header strip as it is drawn, and the rows those chips were drawn from. The two are read
 * together on purpose (row 1186): a bar read in one turn and a store read in the next are two different pages, so the
 * sentence gets judged against data it was not drawn from. The rows come back as facts rather than as counts so the
 * gate computes them with verdictCounts, in this process.
 */
export function headerInPage(name) {
  const project = String(name || "");
  const sec = document.querySelector(`section.project[data-project="${project}"]`);
  const strip = sec?.querySelector("[data-chips]");
  const bar = strip?.querySelector(".chip.tally");
  const att = strip?.querySelector(".chip-attention");
  const text = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
  const box = (el) => {
    const r = el?.getBoundingClientRect();
    return r ? { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, t: Math.round(r.top), l: Math.round(r.left) } : null;
  };
  return {
    cells: strip
      ? [...strip.children].map((c) => ({
          cls: c.className,
          text: text(c),
          title: c.getAttribute("title") || "",
          // THE ACCESSIBLE NAME AND THE ROLE, read where a chip's sentence reaches a screen reader rather than inferred
          // from an attribute nobody looked at (queue row 1388: the tree capsule's name carries the chart's fold).
          aria: c.getAttribute("aria-label") || "",
          role: c.getAttribute("role") || "",
          box: box(c),
        }))
      : [],
    // THE GROUP'S ORDER (row 1148): what each child IS, in the order it is emitted, and whether the coloured bar
    // closes the strip. A chip to the bar's right is the defect the reader reported, so it is read as order.
    order: strip
      ? [...strip.children].map((c) =>
          c.classList.contains("tally") ? "bar" : c.dataset && c.dataset.jumpPanel ? "panels" : c.classList.contains("chip-attention") ? "attention" : text(c),
        )
      : [],
    barLast: Boolean(strip && bar && strip.lastElementChild === bar),
    // Nothing draws to the bar's RIGHT: the furthest right edge among the chips that are not the bar, so the geometry
    // is compared against the bar's own right edge and not against a claim about the DOM.
    beforeBarRight: strip ? Math.round(Math.max(0, ...[...strip.children].filter((c) => c !== bar).map((c) => c.getBoundingClientRect().right))) : 0,
    bar: bar
      ? {
          role: bar.getAttribute("role"),
          aria: bar.getAttribute("aria-label") || "",
          title: bar.getAttribute("title") || "",
          box: box(bar),
          right: Math.round(bar.getBoundingClientRect().right),
          segs: [...bar.querySelectorAll(".tally-seg")].map((s) => ({ cls: s.className, grow: s.style.flexGrow, w: Math.round(s.getBoundingClientRect().width * 10) / 10 })),
          // The capsule outline is drawn by the track's own ::after, over whatever ink is inside it.
          ring: (() => {
            const t = bar.querySelector(".tally-track");
            return t ? getComputedStyle(t, "::after").boxShadow : "";
          })(),
        }
      : null,
    att: att
      ? {
          tag: att.tagName,
          text: text(att),
          aria: att.getAttribute("aria-label") || "",
          title: att.getAttribute("title") || "",
          surface: att.dataset.attentionSurface || "",
          approval: att.dataset.attentionApproval || "",
          jump: att.dataset.jumpAttention || "",
          box: box(att),
        }
      : null,
    // The capsules this row used to wear, read by their words: any of them still drawn fails the section.
    old: strip ? [...strip.children].filter((c) => /^(\d+ (merged|no commits|unmerged|dirty)|.*safe to remove)$/.test(text(c))).map((c) => text(c)) : [],
    // THE ROWS THE SENTENCE WAS DRAWN FROM, read in this same turn as the bar (row 1186). Facts, not counts: the counts
    // are verdictCounts' business, in the gate's own process.
    rows: [...state.rows.values()]
      .filter((r) => r.project === project)
      .map((r) => ({
        path: r.path,
        verdict: String(r.verdict || ""),
        verdictStale: r.verdictStale === true,
        dirty: Boolean(r.dirty),
        untracked: Boolean(r.untracked),
        mergeable: Boolean(r.mergeable),
        // The three row kinds that are drawn but are NOT worktrees (queue row 1457): a turnover container row, the
        // orphan group, and a row kept for an agent after git stopped listing its tree.
        placeholder: Boolean(r.placeholder),
        orphanGroup: Boolean(r.orphanGroup),
        stale: Boolean(r.stale),
      })),
    // WHAT THE TREE CAPSULE COUNTS, read by the page's own rule over the page's own rows (public/core/worktree-count.js)
    // in this same turn as the capsule: the gate compares the two numbers rather than trusting either alone.
    trees: (() => {
      const mine = [...state.rows.values()].filter((r) => r.project === project);
      const read = globalThis.wtWorktreeCount ? globalThis.wtWorktreeCount.read(mine) : null;
      // …AND THE FOLD, from the page's own split and in the same turn: the rows this project's chart is holding back
      // right now (0 once the reader has asked that chart for everything). Queue row 1388 moved that number into the
      // capsule's own sentence, so the gate compares the sentence with the page's number rather than with a literal.
      const held = typeof chartTopSplit === "function" && !state.showOldProjects.has(project) ? chartTopSplit(mine).held.length : 0;
      return read ? { worktrees: read.worktrees, containers: read.containers, stale: read.stale, label: read.label, held } : null;
    })(),
  };
}

/**
 * Wait until every project in `specs` has ALL of its rows on the board and every one of them classified.
 *
 * The wait itself is `page.waitForFunction`, which asks the predicate on the browser's own animation frames: there is
 * no clock of ours in the loop, and nothing is slept through. `timeout` is only the failure bound - how long a browser
 * may take before the gate calls the classification missing - and the answer on timeout names the trees still holding
 * it up rather than reporting a generic timeout.
 *
 * `specs` is [{ name, rows }]: the project, and how many rows the fixture put in it.
 */
export async function waitForSettled(page, specs, { timeout = 120_000 } = {}) {
  for (const spec of specs) {
    try {
      await page.waitForFunction(settledInPage, spec, { timeout });
    } catch {
      const probe = await page.evaluate(settledDetailInPage, spec);
      const stuck = [...probe.blank, ...probe.stale].map((r) => `${path.basename(String(r.path || ""))} (${r.verdict || "no verdict"})`);
      const why = probe.short
        ? `${probe.rows} of ${probe.want} rows on the board`
        : `${stuck.join(", ") || `${probe.rows} rows`} never finished classifying`;
      return { ok: false, detail: `${spec.name}: ${why} within ${timeout} ms`, probe };
    }
  }
  return { ok: true, detail: specs.map((s) => `${s.name}: ${s.rows} rows classified`).join("; ") };
}

/**
 * THE WAIT, AND THE READ IT IS WAITING FOR (row 1264, second half). A row becomes due for its full read on the
 * scheduler's mid cadence (lib/scheduler-lifecycle.js intervalFor, midSeconds), and that read can be minutes away on a
 * loaded machine: a run here had three of the four fixture trees still carrying "..." at section 11 while their reads
 * landed at 14:04:08 and 14:04:21, roughly three minutes after boot, and the 120 s wait gave up just before them. A
 * longer bound would pass that run and fail the next slower one, so the fixture ASKS for the read it needs instead.
 *
 * `nudge(rows)` presses the panel's own per-row read (`POST /api/refresh/row`, the control a reader's Refresh uses)
 * for every tree still classifying, then control returns to the SAME wait: the answer is still the page's state, not
 * a sleep, and a press that changes nothing leaves the wait to run out and name the tree. Each row is pressed at most
 * NUDGE_TRIES times, so a read that is genuinely stuck fails fast instead of being hammered.
 *
 * `round` is how long one stretch of waiting lasts before the fixture probes and presses; `timeout` is the whole
 * budget. Both only bound failure.
 */
export const NUDGE_TRIES = 3;

export async function settleRows(page, { specs, timeout = 180_000, round = 20_000, nudge = null } = {}) {
  const deadline = Date.now() + timeout;
  const presses = new Map();
  const nudged = [];
  const says = [];
  const detailOf = (probes) =>
    probes
      .filter((p) => !p.settled)
      .map((p) => {
        const stuck = [...p.blank, ...p.stale].map((r) => `${path.basename(String(r.path || ""))} (${r.verdict || "no verdict"})`);
        return `${p.name}: ${p.short ? `${p.rows} of ${p.want} rows on the board` : `${[...new Set(stuck)].join(", ") || `${p.rows} rows`} never finished classifying`}`;
      })
      .join("; ");
  for (;;) {
    const left = Math.max(1, deadline - Date.now());
    const waited = await waitForSettled(page, specs, { timeout: Math.min(round, left) });
    // EVERY spec is probed, not only the one the wait gave up on: the press has to reach each tree still classifying,
    // and waitForSettled answers at the first project it cannot settle.
    const probes = [];
    for (const spec of specs) probes.push(await page.evaluate(settledDetailInPage, spec));
    const unsettled = [];
    const seen = new Set();
    for (const probe of probes) {
      for (const row of [...probe.blank, ...probe.stale]) {
        const key = String(row.path || "");
        if (!key || seen.has(key)) continue;
        seen.add(key);
        unsettled.push({ project: probe.name, path: key });
      }
    }
    const missed = detailOf(probes);
    if (waited.ok && !missed) return { ok: true, detail: waited.detail, nudged, says };
    if (!nudge || !unsettled.length) return { ok: false, detail: missed || waited.detail, nudged, says, probes };
    if (Date.now() >= deadline) return { ok: false, detail: `${missed || waited.detail} within ${timeout} ms`, nudged, says, probes };
    const press = unsettled.filter((r) => (presses.get(r.path) || 0) < NUDGE_TRIES);
    if (!press.length) {
      // Every tree has been pressed the limit; wait out the rest of the budget on the state so a slow read still wins.
      await waitForSettled(page, specs, { timeout: Math.max(1, deadline - Date.now()) });
      const after = [];
      for (const spec of specs) after.push(await page.evaluate(settledDetailInPage, spec));
      const late = detailOf(after);
      return late ? { ok: false, detail: `${late} within ${timeout} ms`, nudged, says, probes: after } : { ok: true, detail: specs.map((s) => `${s.name}: ${s.rows} rows classified`).join("; "), nudged, says };
    }
    for (const r of press) presses.set(r.path, (presses.get(r.path) || 0) + 1);
    nudged.push(...press);
    const answered = await nudge(press);
    if (Array.isArray(answered)) says.push(...answered);
  }
}

// ---- the gate's header reading ---------------------------------------------------------------------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The path of the gate this module serves, so a test can read the gate's own wiring rather than a copy of it. */
export const GATE_PATH = path.join(HERE, "verify-row-chips.mjs");
