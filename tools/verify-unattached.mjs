// THE UNATTACHED CARD STOPS HOARDING RELEASED AGENTS (queue row 1620) - the browser half.
//
// The reader's report was a screenshot of the card "Unattached agents - agents with no worktree of their own" holding
// two rows: one NOT-RUNNING, stranded by a panel restart, and one COMPLETE from a worktree that had been RELEASED. A
// released tree claims nothing, and nothing swept the list, so finished agents piled up beside the live ones.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board assistant
// OFF, and a job store seeded with FOUR settled agents, each a different shape of the same question:
//
//   unatt-archived   finished, its cut tree gone, last turn ended 3 days ago   -> ARCHIVED, out of the list
//   unatt-released   finished, its cut tree gone, last turn ended 1 day ago    -> the collapsed `released` group
//   unatt-stranded   INTERRUPTED 40 days ago (no endedAt at all)               -> the open group, never archived
//   unatt-claimed    finished 40 days ago, but its cut tree STILL EXISTS       -> the open group, never archived
//
// The seeded trees are real directories under the sandbox for the claimed one and absent for the other three, so the
// store's own `stat` (lib/jobs.js sweepUnattachedArchive) is what decides - not a flag this tool set.
//
// WHAT IT ASSERTS, off the painted card:
//   (1) the archived card is NOT in the list; the other three are, and the two open ones draw as cards exactly as before
//   (2) the released card is inside ONE COLLAPSED group whose line carries its count
//   (3) the count line matches the rows drawn: "N unattached" = the open cards, "N released" = the group's cards,
//       "N archived" = the archived cards while they are shown
//   (4) the head carries "Show archived (1)" and pressing it draws the archived card again, with its transcript DRAWN
//       (the fixture's turn is the reader's own - no `origin` - so the fold book opens it, and the marker line is on
//       the card), its turn head CLOSING and REOPENING that console, and the same press working on a released and an
//       open card; and /api/turn/<jobId>:<lid> reads the archived turn back, line for line, while the archive stands
//   (5) pressing the head's control again puts the archived card away, and the record is still in /api/jobs all along
//   (6) the stranded agent is in the open group at every step, and no page error was raised
//   (7) a screenshot of the card before and after the archived list is shown
//
// THE ONE READING THIS TOOL GOT WRONG (queue row 1627). Its first version asserted that "the archived card's newest turn
// is folded on a settled card" and pressed the head to unfold it. It is not folded: a turn with no `origin` is the
// reader's own send, and public/core/turn-fold.js opens exactly that turn, so the press SHUT it and the check then asked
// a closed turn for its console - 32 checks, 1 failure, the card drawing `outs: 1` with the marker already on screen.
// The page was never broken; the assertion was. Both directions are pinned below instead, and the archived record is
// read back through the route an assistant actually uses.
//
//   node tools/verify-unattached.mjs                       # this checkout
//   node tools/verify-unattached.mjs --shots <dir>          # where the screenshots go (default: a temp dir)
//   node tools/verify-unattached.mjs --json <file>          # keep the raw ledger
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no card).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-unattached-shots")));
const JSON_OUT = opt("--json");

const DAY = 24 * 60 * 60_000;
const ARCHIVED = "unatt-archived";
const RELEASED = "unatt-released";
const STRANDED = "unatt-stranded";
const CLAIMED = "unatt-claimed";
const MARKER = "the transcript this archive must never drop";

let checks = 0;
let failures = 0;
const steps = [];
const check = (ok, what, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
  return ok;
};

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-unattached-"));
const now = Date.now();

// The one tree that is still THERE: a real directory whose last segment is a `.worktrees` tree, which is what makes it
// a cut tree to the store rather than a plain folder.
const keepTree = path.join(sandbox, "keep", ".worktrees", "claimed-40d");
mkdirSync(keepTree, { recursive: true });
// The three that are gone: the paths are named, and deliberately never created.
const goneTree = (name) => path.join(sandbox, "gone", ".worktrees", name);

const seed = ({ id, tree, endedDaysAgo, status = "done", line }) => {
  const started = now - endedDaysAgo * DAY - 20 * 60_000;
  const ended = status === "interrupted" ? null : now - endedDaysAgo * DAY;
  return {
    id,
    thread: id,
    turn: 1,
    reply: false,
    existing: false,
    prompt: `${id} fixture`,
    status,
    startedAt: new Date(started).toISOString(),
    endedAt: ended === null ? null : new Date(ended).toISOString(),
    durationMs: ended === null ? null : 20 * 60_000,
    finalMessage: line,
    cwd: tree,
    worktreePath: tree,
    ownerPath: null,
    branch: `wtgui/${id}`,
    model: "fixture-model",
    lines: [
      { lid: 1, kind: "text", text: `${line} ${MARKER}`, at: started + 1000 },
      { lid: 2, kind: "text", text: `${line} and the answer it ended on`, at: started + 2000 },
    ],
  };
};

const jobs = [
  seed({ id: ARCHIVED, tree: goneTree("archive-3d"), endedDaysAgo: 3, line: "archived line" }),
  seed({ id: RELEASED, tree: goneTree("released-1d"), endedDaysAgo: 1, line: "released line" }),
  seed({ id: STRANDED, tree: goneTree("stranded-40d"), endedDaysAgo: 40, status: "interrupted", line: "stranded line" }),
  seed({ id: CLAIMED, tree: keepTree, endedDaysAgo: 40, line: "claimed line" }),
];
mkdirSync(path.join(sandbox, "logs"), { recursive: true });
writeFileSync(path.join(sandbox, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1), "utf8");

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const port = await freePort();
let panel = null;
try {
  panel = await startPanel({
    dir: sandbox,
    port,
    root: TREE,
    config: {
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: -1,
      discoverSeconds: 3600,
      // No gateway: the URL is a dead port and the assistant's own rules are off, so nothing here can start a run.
      assistant: { enabled: false },
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    },
  });

  // ---- what the STORE says, before any page is opened -------------------------------------------------------
  const listed = await (await fetch(`${panel.base}/api/jobs`)).json();
  const rows = Array.isArray(listed) ? listed : listed.jobs || [];
  const byId = (id) => rows.find((j) => String(j.thread || j.id) === id) || null;
  const archivedRow = byId(ARCHIVED);
  const releasedRow = byId(RELEASED);
  const strandedRow = byId(STRANDED);
  const claimedRow = byId(CLAIMED);
  console.log(`unattached archive gate on ${TREE}`);
  console.log(`  sandbox ${panel.base}  shots ${SHOTS}`);
  check(Boolean(archivedRow && releasedRow && strandedRow && claimedRow), "the seeded store reached the panel", `${rows.length} job(s)`);
  check(Boolean(archivedRow?.archivedAt), "the 3-day-old released agent is STAMPED archived", archivedRow?.archivedAt || "none");
  check(archivedRow?.releasedAt === archivedRow?.endedAt, "and released at the instant its last turn ended", `${archivedRow?.releasedAt}`);
  check(Boolean(releasedRow?.releasedAt) && !releasedRow?.archivedAt, "yesterday's released agent is released, not archived", `releasedAt ${releasedRow?.releasedAt}`);
  check(!strandedRow?.releasedAt && !strandedRow?.archivedAt, "the interrupted agent carries neither stamp, whatever its age", "40 days old");
  check(!claimedRow?.releasedAt && !claimedRow?.archivedAt, "the agent whose tree still exists carries neither stamp", keepTree);
  check((archivedRow?.lines || []).some((l) => String(l.text || "").includes(MARKER)), "the archived RECORD still carries its transcript", `${(archivedRow?.lines || []).length} line(s)`);

  const playwright = loadPlaywright({ root: TREE });
  if (!playwright) {
    console.log(notRun("the unattached card", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
    process.exitCode = 2;
  } else {
    mkdirSync(SHOTS, { recursive: true });
    const IDS = { ARCHIVED, RELEASED, STRANDED, CLAIMED };
    const held = await withBrowser(async ({ page, pageErrors }) => {
      // What the card says, read off the painted DOM: the group each card is in, whether that group is folded, and the
      // count line beside it. Self-contained, because page.evaluate serializes this function alone.
      // The ids travel as an argument: page.evaluate serializes this function alone, so a closure over the module's own
      // constants would arrive in the page as a ReferenceError.
      const readCard = (ids) => {
        const host = document.querySelector("#agents #jobs");
        if (!host) return null;
        const card = (thread) => {
          const el = host.querySelector(`.job[data-thread="${thread}"]`);
          if (!el) return null;
          const group = el.closest(".job-group");
          const box = el.getBoundingClientRect();
          return {
            thread,
            group: group ? group.dataset.group : "open",
            folded: Boolean(group && group.dataset.folded === "1"),
            height: Math.round(box.height),
            drawn: getComputedStyle(el).display !== "none",
          };
        };
        const group = (name) => {
          const el = host.querySelector(`[data-group="${name}"]`);
          if (!el) return null;
          const line = el.querySelector(".job-group-head");
          return {
            cards: el.querySelectorAll(".job").length,
            folded: el.dataset.folded === "1",
            head: line ? line.textContent.replace(/\s+/g, " ").trim() : "",
            height: Math.round(el.getBoundingClientRect().height),
          };
        };
        return {
          cards: [...host.querySelectorAll(".job[data-thread]")].map((el) => el.dataset.thread),
          open: [...host.querySelectorAll(":scope > .job[data-thread]")].map((el) => el.dataset.thread),
          archived: card(ids.ARCHIVED),
          released: card(ids.RELEASED),
          stranded: card(ids.STRANDED),
          claimed: card(ids.CLAIMED),
          releasedGroup: group("released"),
          archivedGroup: group("archived"),
          chips: [...document.querySelectorAll("#agents-chips .chip")].map((c) => c.textContent.replace(/\s+/g, " ").trim()),
          toggle: (() => {
            const b = document.querySelector('#agents .project-head [data-archived-toggle]');
            return b ? b.textContent.replace(/\s+/g, " ").trim() : null;
          })(),
        };
      };
      // The console the archived card's own transcript is drawn in, once its turn head is pressed.
      const readConsole = (thread) => {
        const card = document.querySelector(`#agents #jobs .job[data-thread="${thread}"]`);
        if (!card) return null;
        const out = card.querySelector("pre.job-out");
        return out ? out.textContent.replace(/\s+/g, " ").trim() : null;
      };
      const settle = async (fn, arg) => {
        await page.waitForFunction(fn, arg, { timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(400);
        return page.evaluate(readCard, IDS);
      };
      const shot = async (name, selector) => {
        const file = path.join(SHOTS, `${name}.png`);
        const el = await page.$(selector);
        if (el) await el.screenshot({ path: file });
        else await page.screenshot({ path: file });
        console.log(`      screenshot ${file}`);
        return file;
      };

      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      // The card ships folded (row 993), so its list is in the DOM but hidden: wait for the NODE, then press the card's
      // own head, which is the one gesture that opens it.
      await page.waitForSelector(`#agents #jobs .job[data-thread="${RELEASED}"]`, { state: "attached", timeout: 45_000 });
      await page.click("#agents .project-head h2");
      await page.waitForFunction(() => !document.querySelector("#agents.fixed-collapsed"), null, { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(500);

      // ---- (1) three cards, and the archived one is NOT among them ---------------------------------------------
      let card = await settle((want) => Boolean(document.querySelector(`#agents #jobs .job[data-thread="${want}"]`) && document.querySelector("#agents.fixed-collapsed") === null), RELEASED);
      if (!card) {
        console.log(notRun("the unattached card", "the card never painted #jobs"));
        return false;
      }
      steps.push({ step: "initial", card });
      check(!card.cards.includes(ARCHIVED), "the 3-day-old released agent has LEFT the list", card.cards.join(","));
      check(card.cards.includes(RELEASED) && card.cards.includes(STRANDED) && card.cards.includes(CLAIMED), "the other three are drawn", card.cards.join(","));
      check(card.open.length === 2 && !card.open.includes(RELEASED), "the open group holds exactly the stranded and the tree-claimed agents, as cards", card.open.join(","));
      check(card.stranded?.group === "open" && card.claimed?.group === "open", "an interrupted agent of any age, and one whose tree exists, both stay in the open group", `${card.stranded?.group}/${card.claimed?.group}`);
      check(card.stranded?.drawn === true, "the stranded agent is on screen, not hidden behind a fold", `height ${card.stranded?.height}`);

      // ---- (2) the released card is ONE COLLAPSED GROUP with its count -------------------------------------------
      check(card.released?.group === "released", "yesterday's released agent sits in the released group", `${card.released?.group}`);
      check(card.releasedGroup?.folded === true, "and that group is COLLAPSED", `folded ${card.releasedGroup?.folded}`);
      check(/1 released/.test(card.releasedGroup?.head || ""), "its line carries the count and what the group is", card.releasedGroup?.head);

      // ---- (3) the count line matches the rows drawn -------------------------------------------------------------
      check(card.chips.includes("2 unattached"), "\"2 unattached\" counts the two open cards", card.chips.join(" | "));
      check(card.chips.includes("1 released"), "\"1 released\" counts the group's card", card.chips.join(" | "));
      check(!card.chips.some((c) => /archived/.test(c)), "no archived chip while the archived list is hidden", card.chips.join(" | "));
      check(card.toggle === "Show archived (1)", "the head offers \"Show archived (1)\"", card.toggle);
      const firstShot = await shot("01-unattached-card", "#agents");

      // ---- (4) the fold opens, and the card behind it is really drawn -------------------------------------------
      await page.click('#agents #jobs [data-fold-group="released"]');
      card = await settle((want) => {
        const g = document.querySelector('#agents #jobs [data-group="released"]');
        const el = document.querySelector(`#agents #jobs .job[data-thread="${want}"]`);
        return Boolean(g && g.dataset.folded !== "1" && el && el.getBoundingClientRect().height > 0);
      }, RELEASED);
      check(card.releasedGroup?.folded === false, "pressing the line unfolds the group", `folded ${card.releasedGroup?.folded}`);
      check((card.released?.height || 0) > 0 && card.released?.drawn === true, "and its card is drawn at a real height", `${card.released?.height}px`);

      // ---- (5) show archived: the card comes back, and its transcript still opens -------------------------------
      await page.click("#agents .project-head [data-archived-toggle]");
      card = await settle((want) => {
        const g = document.querySelector('#agents #jobs [data-group="archived"]');
        const el = document.querySelector(`#agents #jobs .job[data-thread="${want}"]`);
        return Boolean(g && el && el.getBoundingClientRect().height > 0);
      }, ARCHIVED);
      check(card.archivedGroup?.cards === 1, "the archived card is drawn again, in its own group", `${card.archivedGroup?.cards} card(s)`);
      check(card.archived?.group === "archived", "and it is the archived agent", `${card.archived?.group}`);
      check(card.chips.includes("1 archived"), "\"1 archived\" joins the count line", card.chips.join(" | "));
      check(card.toggle === "Hide archived (1)", "the head now offers \"Hide archived (1)\"", card.toggle);
      check(card.chips.includes("2 unattached"), "the open group's count did not move", card.chips.join(" | "));
      check(card.stranded?.group === "open", "the stranded agent is still in the open group", `${card.stranded?.group}`);

      // THE TRANSCRIPT, IN BOTH DIRECTIONS. A settled card's newest turn is not folded when the reader sent it: no
      // `origin` on the fixture's turn is his own send, and public/core/turn-fold.js opens that turn by default. So the
      // first reading is the DRAWING (the marker is on the card with no press at all), the press SHUTS it, and a second
      // press opens it again. Asking a closed turn for its console - which is what this check did until row 1627 - was
      // an assertion about the wrong default, not a page defect.
      const pressHead = async (thread) => {
        await page.click(`#agents #jobs .job[data-thread="${thread}"] .turn-head`);
        await page.waitForTimeout(700);
        return page.evaluate(readConsole, thread);
      };
      const consoleText = await page.evaluate(readConsole, ARCHIVED);
      check(
        Boolean(consoleText) && consoleText.includes(MARKER),
        "the archived card's transcript is DRAWN after the archive fired, with no press",
        `${(consoleText || "no console").slice(0, 60)}`,
      );
      const shut = await pressHead(ARCHIVED);
      check(shut === null, "pressing its turn head CLOSES the transcript", shut === null ? "no console" : String(shut).slice(0, 50));
      const reopened = await pressHead(ARCHIVED);
      check(
        Boolean(reopened) && reopened.includes(MARKER),
        "and pressing it again OPENS it, printing the record's own line",
        `${(reopened || "no console").slice(0, 60)}`,
      );

      // THE READ THE ARCHIVE MUST NOT BREAK. /api/turn/<jobId>:<lid> is the route an assistant resolves a turn handle
      // through (routes/turn-read.js), and an archived card's turn is the one a reader is most likely to point at later -
      // it is off the list until he presses "show archived". The archive stamps a time; it must not touch the record or
      // the read. The answer's own text is printed, so the run quotes what came back rather than summarising it.
      const archivedLines = archivedRow?.lines || [];
      const markerLine = archivedLines.find((l) => String(l.text || "").includes(MARKER)) || archivedLines[0] || {};
      const turnPath = `/api/turn/${encodeURIComponent(String(archivedRow?.id || ARCHIVED))}:${markerLine.lid}`;
      const turnRes = await fetch(`${panel.base}${turnPath}`);
      const turnBody = await turnRes.json().catch(() => ({}));
      const readBack = (turnBody.lines || []).map((l) => String(l.text || ""));
      const recordLine = String(markerLine.text || "");
      check(turnRes.status === 200 && turnBody.ok === true, "the archived turn READS BACK through /api/turn/<jobId>:<lid>", `${turnRes.status} ${turnPath}`);
      check(
        String(turnBody.jobId || "") === String(archivedRow?.id || "") && String(turnBody.lid) === String(markerLine.lid),
        "and the answer names the scoped handle it was asked for",
        `${turnBody.jobId}:${turnBody.lid}`,
      );
      check(readBack.includes(recordLine), "the read's own line is the record's, byte for byte", JSON.stringify(readBack).slice(0, 220));
      check(
        turnBody.turn?.status === archivedRow?.status && turnBody.turn?.endedAt === archivedRow?.endedAt,
        "the answer still describes the turn as the store holds it - the archive rewrote nothing",
        `${turnBody.turn?.status} ${turnBody.turn?.endedAt || "no end"}`,
      );
      console.log(`      ${turnPath} answered ${JSON.stringify({ handle: turnBody.handle, status: turnBody.turn?.status, archivedAt: archivedRow?.archivedAt, lines: readBack })}`);

      // THE SAME PRESS ON THE OTHER TWO CARDS, so the archived card's behaviour is the shared one and not a path of its
      // own: yesterday's released card and the open stranded card each draw their transcript, close on the press, and
      // open again on it.
      for (const [thread, label] of [
        [RELEASED, "released"],
        [STRANDED, "open"],
      ]) {
        const shown = await page.evaluate(readConsole, thread);
        const closed = await pressHead(thread);
        const again = await pressHead(thread);
        check(
          Boolean(shown) && shown.includes(MARKER) && closed === null && Boolean(again) && again.includes(MARKER),
          `the ${label} card's turn head opens and closes the same transcript`,
          `drawn ${Boolean(shown)} | closed ${closed === null} | reopened ${Boolean(again)}`,
        );
      }
      const archivedShot = await shot("02-archived-open", "#agents");

      // ---- (6) hiding them puts the card away again, and the record is still served ---------------------------
      await page.click("#agents .project-head [data-archived-toggle]");
      card = await settle((want) => !document.querySelector(`#agents #jobs .job[data-thread="${want}"]`), ARCHIVED);
      check(!card.cards.includes(ARCHIVED), "pressing it again puts the archived card away", card.cards.join(","));
      const after = await (await fetch(`${panel.base}/api/jobs`)).json();
      const afterRows = Array.isArray(after) ? after : after.jobs || [];
      const stillThere = afterRows.find((j) => String(j.thread || j.id) === ARCHIVED);
      check(Boolean(stillThere) && Boolean(stillThere.archivedAt), "the RECORD is still in /api/jobs, with its archived time", stillThere?.archivedAt || "gone");
      check((stillThere?.lines || []).length === 2, "and its transcript, line for line", `${(stillThere?.lines || []).length} line(s)`);

      // ---- (7) nothing raised a page error --------------------------------------------------------------------
      check(pageErrors.length === 0, "no page error was raised", pageErrors.slice(0, 2).join(" | "));

      steps.push({ step: "final", card, consoleText, shots: [firstShot, archivedShot] });
      return failures === 0;
    });
    if (!held) failures = Math.max(failures, 1);
  }
} catch (e) {
  console.error(`the gate could not run: ${String((e && e.message) || e)}`);
  failures = Math.max(failures, 1);
} finally {
  if (panel && typeof panel.stop === "function") {
    try {
      await panel.stop();
    } catch {
      /* the sandbox's own teardown logs its refusal; it does not change the verdict */
    }
  }
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ checks, failures, steps }, null, 1), "utf8");
  try {
    rmSync(sandbox, { recursive: true, force: true });
  } catch {
    /* a sandbox the panel still holds is the next run's problem, not this verdict's */
  }
}

console.log(`\n${checks} check(s), ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
