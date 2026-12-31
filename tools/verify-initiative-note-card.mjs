// An INITIATIVE NOTE's card in the agent's transcript, beside the prose the same line drew before it.
// HARNESS: LIVE GATE - a seeded fixture, so it runs anywhere Playwright is installed.
//
//   node tools/verify-initiative-note-card.mjs                        # this checkout, the card
//   node tools/verify-initiative-note-card.mjs --shots <dir>          # where the captures go
//   node tools/verify-initiative-note-card.mjs --expect prose --root <a git archive of the base>
//   node tools/verify-initiative-note-card.mjs --json <file>          # keep the raw ledger
//
// THE CHANGE. `INITIATIVE NOTE <initiative id or title> | <what to remember>` is parsed by the executing grammar
// (lib/assistant/actions.js) but the display module did not list the kind, so the line fell through to grey prose in
// every transcript. It now draws the same card every other readable line draws: the initiative before the pipe is the
// head, the remembered text is the body folded to two rows exactly as a NOTE is, and the whole card opens on a press.
// DISPLAY ONLY: the executing grammar is untouched, so the same harness run against the base (`--expect prose`) must
// find the line drawn as the prose row it always was.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board assistant
// OFF, so no gateway is called at all; a job store seeded with THREE settled turns in ONE thread, the newest drawn
// OPEN. Its final message carries one prose sentence, the INITIATIVE NOTE line, and a malformed INITIATIVE NOTE with no
// pipe - the prose twin of the line the card replaced.
//
// WHAT IT ASSERTS, off the painted transcript at 1440x900:
//   card mode
//   (1) the well-formed line is ONE card whose head is the kind's glyph and the initiative before the pipe;
//   (2) its body is the remembered text, folded to two rows, and there is more of it under the clamp;
//   (3) a real press on its head opens the WHOLE text - aria-expanded true, the body on the page, height equals its
//       scroll height;
//   (4) the malformed line beside it (no pipe) is still the prose row it was, and the prose around both is prose;
//   (5) no press raised a page error, and the store the page read is byte-for-byte what it was;
//   prose mode (a base archive)
//   (6) the same well-formed line draws NO card at all and stays the prose row it was, which is what makes the after
//       picture the same line through the same transcript renderer.
//
// Captures: `<shots>/initiative-note-<mode>-1440.png` (the viewport), `<shots>/initiative-note-<mode>-tight.png` (the
// three rows tight), and in card mode `<shots>/initiative-note-card-open.png` (the same rows with the card opened).
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(path.resolve(HERE, ".."));
const ROOT = path.resolve(opt("--root", TREE));
const EXPECT = opt("--expect", "card");
const SHOTS = path.resolve(opt("--shots", captureDir("initiative-note-card", "docs/assets/initiative-note-card")));
const JSON_OUT = opt("--json", "");
const THREAD = "panel-assistant";

// The reader's own line: an initiative id before the pipe, then a remembered sentence long enough to wrap past the two
// rows a folded card shows. The malformed twin is the same head with no pipe, so the picture shows the prose the card
// replaced directly under it.
const INITIATIVE = "init xgqh5z10 zmqql";
const REMEMBERED =
  "Playwright probe report suite-front-door-probe-2026-12-17.html is being landed with its two medium fixes in tree suiteFrontDoorProbe76e974; the DEV roll follows as its own row, and the report keeps the measured decimals beside every claim";
const LINE = `INITIATIVE NOTE ${INITIATIVE} | ${REMEMBERED}`;
const BAD = `INITIATIVE NOTE ${INITIATIVE} no pipe on this line`;
const PROSE = "here is the note for the initiative, and what it must carry.";
const REPLY = [PROSE, LINE, BAD].join("\n");

let checks = 0;
let failures = 0;
const out = { tree: TREE, root: ROOT, expect: EXPECT, steps: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture -------------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-initiative-note-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
// The tree the fixture's turns are filed under is derived from the checkout being served, never a literal path.
const seedPath = path.join(ROOT, ".worktrees", "initiative-note-fixture-0001").replace(/\\/g, "/");
const texts = ["the first reply, nothing to do.", "the second reply, still nothing.", REPLY];
const jobs = texts.map((text, i) => {
  const at = now - (texts.length - i) * 600_000;
  return {
    id: `initnote${i + 1}`,
    thread: THREAD,
    turn: i + 1,
    prompt: `fixture turn ${i + 1}`,
    status: "done",
    exitCode: 0,
    startedAt: new Date(at).toISOString(),
    endedAt: new Date(at + 30_000).toISOString(),
    durationMs: 30_000,
    finalMessage: text,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "initiative-note-fixture-0001",
    // ONE console line carrying the whole message, newlines and all - the shape lib/jobs.js pushes for a final
    // message, so the transcript proof drives the physical-line expansion the console draws it through.
    lines: [{ kind: "text", text, lid: i + 1, at: at + 1000 }],
  };
});
const jobsFile = path.join(dir, "logs", "jobs.json");
writeFileSync(jobsFile, JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));
const storeHash = () => createHash("sha256").update(readFileSync(jobsFile)).digest("hex");
const storeBefore = storeHash();

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("the INITIATIVE NOTE card in a transcript", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  root: ROOT,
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

let shots = {};
try {
  console.log(`INITIATIVE NOTE card gate on ${ROOT} (${EXPECT})`);
  console.log(`  sandbox: ${panel.base} - ${jobs.length} seeded turns in ${THREAD} - no gateway - shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors }) => {
      // The rail is the panel's remembered state, not a press: after a load it is already open.
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "1");
        } catch {
          /* a browser with storage off still draws the rail on its own default */
        }
      });
      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(`#assistant .job[data-thread="${THREAD}"] .turn`, { timeout: 45_000 });
      await page.waitForTimeout(900);
      const storeAtLoad = storeHash();

      // The newest turn's transcript, read off the painted page: every command card, its head, its fold state, and the
      // prose rows around it. The same read works on the base archive, where the line has no card.
      const readTranscript = ({ id, thread }) => {
        const turn = document.querySelector(`#assistant .job[data-thread="${thread}"] .turn[data-turn="${id}"]`);
        const pre = turn ? turn.querySelector("pre.job-out") : null;
        if (!pre) return null;
        const cards = [...pre.querySelectorAll(".code-box.is-cmd")].map((box) => {
          const head = box.querySelector(".code-head");
          const bodyEl = box.querySelector(".code-body");
          return {
            ltext: box.getAttribute("data-ltext"),
            what: head && head.querySelector(".code-what") ? String(head.querySelector(".code-what").textContent || "").trim() : "",
            count: head && head.querySelector(".code-n") ? String(head.querySelector(".code-n").textContent || "").trim() : "",
            aria: head ? head.getAttribute("aria-expanded") : null,
            clamp: box.getAttribute("data-code-clamp"),
            clamped: box.classList.contains("is-clamped"),
            open: box.classList.contains("is-open"),
            bodyHidden: bodyEl ? bodyEl.hidden : null,
            bodyText: bodyEl ? String(bodyEl.textContent || "").trim() : "",
            bodyH: bodyEl ? Math.round(bodyEl.getBoundingClientRect().height) : null,
            bodyScroll: bodyEl ? Math.round(bodyEl.scrollHeight) : null,
            lineH: bodyEl ? Math.round(parseFloat(getComputedStyle(bodyEl).lineHeight) || 0) : null,
          };
        });
        return {
          cards,
          prose: [...pre.querySelectorAll(".md-para .jl")].map((row) => String(row.textContent || "").trim()),
          rows: [...pre.querySelectorAll(".jl[data-ltext]")].map((row) => {
            const r = row.getBoundingClientRect();
            return { ltext: row.getAttribute("data-ltext"), y: Math.round(r.y), bottom: Math.round(r.bottom), x: Math.round(r.x), right: Math.round(r.right) };
          }),
        };
      };

      let transcript = await page.evaluate(readTranscript, { id: jobs[2].id, thread: THREAD });
      if (!transcript) {
        out.errors.push("the open turn's console body was not on the page");
        console.log("NOT MEASURED  the open turn's console body was not on the page");
        return;
      }
      out.steps.push({ step: "transcript", ...transcript });
      const card = transcript.cards.find((c) => c.ltext === LINE);
      const badRow = transcript.rows.find((r) => r.ltext === BAD);
      const proseRow = transcript.rows.find((r) => r.ltext === PROSE);

      // A tight clip: the prose above, the line, and the prose twin below, all in one picture.
      const clipRows = () => {
        if (!proseRow || !badRow) return null;
        const x = Math.max(0, Math.min(proseRow.x, badRow.x) - 12);
        const y = Math.max(0, proseRow.y - 12);
        return { x, y, width: Math.max(proseRow.right, badRow.right) - x + 12, height: badRow.bottom - y + 12 };
      };
      const files = {};
      files.viewport = path.join(SHOTS, `initiative-note-${EXPECT}-1440.png`);
      await page.screenshot({ path: files.viewport });
      note(`screenshot ${files.viewport}`);
      const tight = clipRows();
      files.tight = path.join(SHOTS, `initiative-note-${EXPECT}-tight.png`);
      await page.screenshot(tight ? { path: files.tight, clip: tight } : { path: files.tight });
      note(`screenshot ${files.tight}`);
      shots = files;

      if (EXPECT === "prose") {
        // ---- the base: the same line, the same renderer, no card -----------------------------------------------
        check(Boolean(badRow), "the malformed line is a prose row on the base too");
        check(!card, "the well-formed line draws NO card on the base - it is the prose row this change replaced");
        check(
          transcript.prose.some((row) => row.includes(INITIATIVE) && row.includes("Playwright probe report")),
          "the line's own text is the prose on the page, whole",
          JSON.stringify(transcript.prose.map((r) => r.slice(0, 40))),
        );
        check(transcript.cards.length === 0, "the base transcript carries no command card at all", `${transcript.cards.length} cards`);
      } else {
        // ---- (1) one card, its head on the initiative ----------------------------------------------------------
        check(Boolean(card), "the well-formed line is drawn as a card in the transcript");
        check(transcript.cards.length === 1, "and it is the only card in the transcript", `${transcript.cards.length} cards`);
        check(Boolean(card) && card.what === `\u{1F4CC} ${INITIATIVE}`, "its head is the kind's glyph and the initiative before the pipe", card ? card.what : "(no card)");
        check(
          Boolean(card) && card.bodyText.startsWith(`Prompt: ${REMEMBERED.slice(0, 40)}`),
          "and the remembered text starts its body, under the one Prompt: label",
          card ? JSON.stringify(card.bodyText.slice(0, 60)) : "(no card)",
        );
        // ---- (2) folded to two rows, with more under the clamp -------------------------------------------------
        check(Boolean(card) && card.clamp === "2" && card.clamped === true, "folded to the two rows a NOTE card has always had", card ? `clamp ${card.clamp} - clamped ${card.clamped}` : "(no card)");
        check(Boolean(card) && card.aria === "false" && card.bodyHidden === false, "the folded body is on the page, not a hidden one", card ? `aria ${card.aria} - hidden ${card.bodyHidden}` : "(no card)");
        check(
          Boolean(card) && card.bodyH >= card.lineH * 2 - 2 && card.bodyH <= card.lineH * 2 + 4,
          "its drawn height is exactly two rows of its own text",
          card ? `${card.bodyH}px at a ${card.lineH}px line` : "(no card)",
        );
        check(
          Boolean(card) && card.bodyText.length < REMEMBERED.length && card.bodyText.endsWith("..."),
          "and the rows end in the three ASCII dots, so there is more of the note under the clamp",
          card ? `${card.bodyText.length} chars shown` : "(no card)",
        );
        // ---- (4) the malformed twin and the prose around it ----------------------------------------------------
        check(Boolean(badRow), "the malformed line with no pipe is still a prose row", badRow ? "row present" : "(missing)");
        check(!transcript.cards.some((c) => c.ltext === BAD), "and it is not a card");
        check(transcript.prose.includes(PROSE), "the prose above the card is still prose", JSON.stringify(transcript.prose));

        // ---- (3) one press opens the whole note ----------------------------------------------------------------
        await page.locator(`#assistant .job[data-thread="${THREAD}"] .turn[data-turn="${jobs[2].id}"] .code-box.is-cmd .code-head`).first().click();
        await page.waitForTimeout(300);
        transcript = await page.evaluate(readTranscript, { id: jobs[2].id, thread: THREAD });
        const opened = transcript.cards.find((c) => c.ltext === LINE);
        out.steps.push({ step: "opened", ...(opened || {}) });
        check(Boolean(opened) && opened.aria === "true" && opened.open === true && opened.bodyHidden === false, "a press opens it: aria-expanded true and the body on the page", opened ? `aria ${opened.aria} - hidden ${opened.bodyHidden}` : "(no card)");
        check(Boolean(opened) && opened.bodyText.includes(REMEMBERED), "the whole remembered text is on the page - nothing cut", opened ? `${opened.bodyText.length} chars` : "(no card)");
        check(Boolean(opened) && opened.bodyH >= opened.bodyScroll - 2, "and its height is its scroll height", opened ? `${opened.bodyH}px vs ${opened.bodyScroll}px` : "(no card)");
        check(Boolean(opened) && opened.bodyH > opened.lineH * 2 + 2, "and it is more than the two rows it folded to", opened ? `${opened.bodyH}px at a ${opened.lineH}px line` : "(no card)");
        files.open = path.join(SHOTS, "initiative-note-card-open.png");
        const tightOpen = clipRows();
        await page.screenshot(tightOpen ? { path: files.open, clip: tightOpen } : { path: files.open });
        note(`screenshot ${files.open}`);
        shots = files;
      }

      // ---- display only: the store the page read did not move, and no page error --------------------------------
      check(storeAtLoad === storeHash(), "the store the page read is byte-for-byte what it was", `${storeAtLoad.slice(0, 16)} -> ${storeHash().slice(0, 16)}`);
      check(pageErrors.length === 0, "no press raised a page error", pageErrors.slice(0, 3).join(" | "));
      out.errors = pageErrors;
      out.store = { seeded: storeBefore, atLoad: storeAtLoad, after: storeHash() };
      out.shots = shots;
    },
    // The reader's own width: the transcript rail at 1440x900, the width every card capture here uses.
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  );
} finally {
  await panel.stop().catch(() => {});
}

out.checks = checks;
out.failures = failures;
console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks (${EXPECT})`);
if (JSON_OUT) writeFileSync(path.resolve(JSON_OUT), JSON.stringify(out, null, 1));
process.exitCode = failures ? 1 : 0;
