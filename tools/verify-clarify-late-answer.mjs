// The Clarify popup answers a card whose turn has SETTLED, and still answers a live one.
// HARNESS: LIVE GATE. `npm run verify:clarify-late-answer`.
//
//   node tools/verify-clarify-late-answer.mjs              # this checkout
//   node tools/verify-clarify-late-answer.mjs --keep       # leave the sandbox on disk
//   node tools/verify-clarify-late-answer.mjs --out <dir>  # where the screenshots go
//
// THE BRIEF, and the section that proves each line:
//
//   1. THE READ. A card whose turn has settled is listed as ANSWERABLE LATE - open, with the reason its wait stopped
//      ("timed out after 5m", "the turn ended") - while a card whose run the READER stopped stays closed. The header's
//      count (the number of runs actually parked) counts neither of them, only the live card.
//   2. THE ROWS. The settled row is drawn with the same choices a live card draws (the offered labels, then the
//      no-preference answer last), the "it ended" mark, and its re-ask; the stopped row draws its reason and the
//      re-ask only, no answer control.
//   3. THE PRESS. A choice on the settled row posts the card's own turn, answer and prompt id to POST
//      /api/jobs/answer and is delivered as a REPLY on the asking thread: a NEW turn on that thread, its prompt
//      starting with the resume digest, origin.by "clarify-answer"; the store row becomes answered with via "reply";
//      the row becomes its receipt in place ("answered in a reply"), with the time.
//   4. A REFUSAL KEEPS THE CARD. While that reply turn is live, the second settled card on the same thread refuses
//      with the panel's own thread_busy sentence, the row keeps its choices, and nothing is removed.
//   5. A LIVE CARD STILL RESUMES. The live card answers through the same route and the parked run takes it (the
//      store row reads answered by the reader, not in a reply), which is the behaviour row 932 landed.
//   6. NOTHING THREW. The page's own errors are collected and must be empty.
//
// WHAT IS REAL HERE. The server is this checkout's server.js on its own port and its own state folder; the page is the
// one it serves; the store is the same `clarify-history.json` the panel writes in life, read through
// /api/clarify/history. The Runs API is a stub that holds ONE parked run and answers the clarify route for it; the
// settled turns' runs are gone from it (404), which is the state a reader answers late from. Nothing fabricates page
// state: the clicks and the reads are the page's own.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { ROOT, freePort, startPanel, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const outDir = argOf("out", captureDir("clarify-late", "docs/assets/clarify-late"));
const dir = argOf("dir", path.join(os.tmpdir(), "wag-clarify-late-sandbox"));
mkdirSync(outDir, { recursive: true });
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

let checks = 0;
let failures = 0;
const ok = (label, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${label}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
};
const is = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
const note = (t) => console.log(`      ${t}`);
const section = (t) => console.log(`\n-- ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
  });
const repos = path.join(dir, "repos");
const project = path.join(repos, "demo");
const liveTree = path.join(project, ".worktrees", "wt-live");
const settledTree = path.join(project, ".worktrees", "wt-settled");
mkdirSync(repos, { recursive: true });
mkdirSync(project, { recursive: true });
git(project, "init", "-q", "-b", "main");
writeFileSync(path.join(project, "README.md"), "the gate's project\n", "utf8");
git(project, "add", "-A");
git(project, "commit", "-q", "-m", "fixture: one commit");
git(project, "worktree", "add", "-q", "-b", "wt/live", liveTree);
git(project, "worktree", "add", "-q", "-b", "wt/settled", settledTree);

const now = Date.now();
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const LIVE_THREAD = "wt-live-thread";
// ONE QUESTION PER CARD: the popup collapses rows whose question words and agent match (lib/clarify-history.js
// `collapseKey`), and a fixture that asked one question four times would draw one row of four attempts.
const LIVE_QUESTION = "Which way should the live card land?";
const LEFTOVER_QUESTION = "Which way should the leftover card land?";
const TIMED_OUT_QUESTION = "Which way should the timed-out card land?";
const STOPPED_QUESTION = "Which way should the stopped card land?";
const SETTLED_THREAD = "wt-settled-thread";
const liveCard = (turn, n, question = "Which way should this land?") => ({
  key: `clarify:${turn}:p${n}`,
  requestId: `p${n}`,
  question,
  choices: ["the first way", "the second way"],
  links: [],
  multiSelect: false,
  base: "",
  timeoutSeconds: 300,
  deadline: now + 40 * MIN,
  at: iso(now - 20 * MIN),
  reasks: 0,
  lastAskedAt: null,
  context: { thread: LIVE_THREAD, turnId: turn, askedAt: iso(now - 20 * MIN), brief: "the row's brief line" },
});
const doneCard = (turn, n, why, at, question) => ({
  ...liveCard(turn, n, question),
  closed: true,
  why,
  deadline: null,
  askedAt: iso(at),
  key: `clarify:${turn}:p${n}`,
  at: iso(at),
  context: { thread: SETTLED_THREAD, turnId: turn, askedAt: iso(at), brief: "the row's brief line" },
});
const base = {
  origin: "worker",
  lines: [],
};
const liveTurn = {
  ...base,
  id: "t1",
  thread: LIVE_THREAD,
  turn: 1,
  status: "running",
  runId: "run-gate",
  startedAt: iso(now - 20 * MIN),
  endedAt: null,
  lastActiveAt: iso(now - 1 * MIN),
  prompt: "the live turn",
  cwd: liveTree,
  ownerPath: liveTree,
  worktreePath: liveTree,
  worktree: "wt-live",
  branch: "wt/live",
  title: "the live agent",
  question: liveCard("t1", 1, LIVE_QUESTION),
};
const settledTurn = (id, turn, n, why, minsAgo, question) => ({
  ...base,
  id,
  thread: SETTLED_THREAD,
  turn,
  status: "done",
  runId: `run-${id}`,
  startedAt: iso(now - minsAgo * MIN),
  endedAt: iso(now - (minsAgo - 2) * MIN),
  lastActiveAt: iso(now - (minsAgo - 2) * MIN),
  prompt: `turn ${turn}: work in the settled tree`,
  finalMessage: "the turn finished",
  cwd: settledTree,
  ownerPath: settledTree,
  worktreePath: settledTree,
  worktree: "wt-settled",
  branch: "wt/settled",
  title: "the settled agent",
  questionDone: doneCard(id, n, why, now - minsAgo * MIN, question),
});
const stoppedTurn = {
  ...base,
  id: "t4",
  thread: SETTLED_THREAD,
  turn: 4,
  status: "cancelled",
  runId: "run-t4",
  startedAt: iso(now - 200 * MIN),
  endedAt: iso(now - 198 * MIN),
  lastActiveAt: iso(now - 198 * MIN),
  prompt: "turn 4: the reader stopped it",
  finalMessage: "stopped",
  cwd: settledTree,
  ownerPath: settledTree,
  worktreePath: settledTree,
  worktree: "wt-settled",
  branch: "wt/settled",
  title: "the stopped agent",
  questionDone: doneCard("t4", 4, "cancelled", now - 200 * MIN, STOPPED_QUESTION),
};
const jobsStore = {
  version: 3,
  savedAt: iso(now),
  jobs: [
    liveTurn,
    settledTurn("t2", 2, 2, "timed out", 90, LEFTOVER_QUESTION),
    settledTurn("t3", 3, 3, "timed out", 140, TIMED_OUT_QUESTION),
    stoppedTurn,
  ],
};

const entry = (n, over) => ({
  seq: n,
  key: `clarify:seed:${n}`,
  requestId: `seed-${n}`,
  jobId: "t2",
  thread: SETTLED_THREAD,
  agent: "the settled agent",
  tree: "wt-settled",
  treePath: settledTree.replace(/\\/g, "/"),
  project: "demo",
  assistantId: "assistant-1",
  assistantName: "Assistant #1",
  question: "Which way should this land?",
  choices: ["the first way", "the second way"],
  multiSelect: false,
  links: [],
  base: "",
  askedAt: iso(now - 2 * 60 * MIN - n * MIN),
  deadline: null,
  timeoutSeconds: null,
  reasks: 0,
  status: "answered",
  answer: "the first way",
  answeredBy: "reader",
  answeredAt: iso(now - 2 * 60 * MIN - n * MIN + 3 * MIN),
  closedWhy: "",
  closedAt: null,
  ...over,
});
const history = {
  version: 1,
  seq: 40,
  entries: [
    // The live card: parked on a run the stub still holds.
    entry(40, { key: "clarify:t1:p1", requestId: "p1", jobId: "t1", question: LIVE_QUESTION, thread: LIVE_THREAD, agent: "the live agent", tree: "wt-live", treePath: liveTree.replace(/\\/g, "/"), askedAt: iso(now - 20 * MIN), status: "open", answer: "", answeredBy: "", answeredAt: null }),
    // The settled card whose store row is STILL OPEN (the settle never closed it): a leftover that is answerable late.
    entry(39, { key: "clarify:t2:p2", requestId: "p2", jobId: "t2", question: LEFTOVER_QUESTION, askedAt: iso(now - 90 * MIN), status: "open", answer: "", answeredBy: "", answeredAt: null }),
    // The settled card whose close DID write the row: "timed out", answerable late too.
    entry(38, { key: "clarify:t3:p3", requestId: "p3", jobId: "t3", question: TIMED_OUT_QUESTION, askedAt: iso(now - 140 * MIN), status: "closed", answer: "", answeredBy: "", answeredAt: null, closedWhy: "timed out", closedAt: iso(now - 135 * MIN) }),
    // The card the READER stopped: never answerable, whatever else is true.
    entry(37, { key: "clarify:t4:p4", requestId: "p4", jobId: "t4", question: STOPPED_QUESTION, agent: "the stopped agent", askedAt: iso(now - 200 * MIN), status: "closed", answer: "", answeredBy: "", answeredAt: null, closedWhy: "cancelled", closedAt: iso(now - 198 * MIN) }),
  ],
};
const logs = path.join(dir, "logs");
mkdirSync(logs, { recursive: true });
writeFileSync(path.join(logs, "jobs.json"), JSON.stringify(jobsStore, null, 1), "utf8");
writeFileSync(path.join(logs, "clarify-history.json"), JSON.stringify(history, null, 1), "utf8");
writeFileSync(path.join(logs, "assistants.json"), JSON.stringify({ version: 1, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", rules: [] }] }, null, 1), "utf8");
note(`fixture: 4 turns (one live, two settled, one stopped) and 4 history rows on ${SETTLED_THREAD} / ${LIVE_THREAD}`);

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

// A stub Runs API: ONE parked run (run-gate) and nothing else, so a settled card's answer meets the 404 a reader's
// late answer really meets. POST /v1/runs starts the reply turn and POST /v1/runs/run-gate/clarify takes the live
// card's answer.
const posts = [];
const stubPort = await freePort();
const stub = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const json = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname.endsWith("/events")) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": attached\n\n");
    const hold = setInterval(() => {
      try {
        res.write(": hold\n\n");
      } catch {
        clearInterval(hold);
      }
    }, 1000);
    req.on("close", () => clearInterval(hold));
    return;
  }
  if (url.pathname === "/v1/capabilities") {
    return json(200, { version: "late-gate", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true } });
  }
  if (req.method === "POST" && url.pathname === "/v1/runs") {
    posts.push({ path: url.pathname });
    return json(200, { run_id: "run-reply", status: "running" });
  }
  const clarify = /^\/v1\/runs\/([^/]+)\/clarify$/.exec(url.pathname);
  if (req.method === "POST" && clarify) {
    const runId = decodeURIComponent(clarify[1]);
    posts.push({ path: url.pathname, runId });
    if (runId === "run-gate") return json(200, { status: "resolved" });
    return json(404, { error: { code: "run_not_found", message: `Run not found: ${runId}` } });
  }
  const m = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (id === "run-gate") return json(200, { run_id: "run-gate", status: "running", pending_controls: [{ kind: "clarify", prompt_id: "p1", question: "Which way should this land?" }] });
    if (id === "run-reply") return json(200, { run_id: "run-reply", status: "running" });
    return json(404, { error: { code: "run_not_found", message: `Run not found: ${id}` } });
  }
  return json(404, { error: { message: "the gate's stub has nothing at that path" } });
});
await new Promise((r) => stub.listen(stubPort, "127.0.0.1", r));

let panel = await startPanel({ dir, keep: true, config: { apiServer: { url: `http://127.0.0.1:${stubPort}`, key: "gate-key" } } });
try {
  await waitForState(
    panel.base,
    (s) => (s.projects || []).some((p) => (p.worktrees || []).some((w) => String(w.path || "").replace(/\\/g, "/").toLowerCase().endsWith("/wt-settled"))),
    "the fixture worktree row",
    { timeout: 60_000 },
  );

  const read = async () => (await fetch(`${panel.base}/api/clarify/history`)).json();
  const rowOf = async (seq) => {
    const body = await read();
    return { body, row: (body.entries || []).find((e) => Number(e.seq) === seq) || null, item: (body.items || []).find((e) => Number(e.seq) === seq) || null };
  };

  section("1. the read: a settled card is answerable, a stopped one is not");
  const first = await read();
  const itemOf = (key) => (first.items || []).find((i) => String(i.key) === key) || {};
  const liveItem = itemOf("clarify:t1:p1");
  const leftoverItem = itemOf("clarify:t2:p2");
  const timedOutItem = itemOf("clarify:t3:p3");
  const stoppedItem = itemOf("clarify:t4:p4");
  is("the live card reads open and answerable, not late", [liveItem.state, liveItem.answerable, Boolean(liveItem.late)], ["open", true, false]);
  is("the settled card whose row stayed open reads answerable LATE", [leftoverItem.state, leftoverItem.answerable, leftoverItem.late], ["open", true, true]);
  is("the settled card closed as timed out reads answerable LATE too", [timedOutItem.state, timedOutItem.answerable, timedOutItem.late], ["open", true, true]);
  is("the card the reader STOPPED stays closed", [stoppedItem.state, Boolean(stoppedItem.late)], ["closed", false]);
  is("the header count is the run that is actually parked, and only it", first.outstanding, 1, `open list: ${JSON.stringify((first.open || []).map((i) => i.key))}`);
  note(`late rows say: ${JSON.stringify((first.items || []).filter((i) => i.late).map((i) => `${i.key} · ${i.closedWhy}`))}`);

  await withBrowser(async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
    page.on("console", (m) => {
      if (m.type() === "error" && /clarify/i.test(m.text())) pageErrors.push(m.text());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 60_000 });
    await page.waitForSelector('.project-head[data-toggle-project="demo"]', { timeout: 60_000 });
    await page.evaluate(() => {
      if (!state.expandedProjects.has("demo")) document.querySelector('.project-head[data-toggle-project="demo"]')?.click();
      if (state.collapsedFixed.has("agents")) document.querySelector('[data-toggle-fixed="agents"]')?.click();
    });
    await page.waitForSelector("tr.row", { timeout: 60_000 });

    section("2. the rows: choices on the settled card, reasons on both, no answer on the stopped one");
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 15_000 });
    const row = async (seq) =>
      page.evaluate((s) => {
        const r = document.querySelector(`#clarify-pop .ch-row[data-seq="${s}"]`);
        if (!r) return null;
        return {
          cls: r.className,
          // THE BAND'S WORD (public/clarify-history.js chBandHtml, row 1705): the state as a word in the card's
          // band, `.ch-band .ch-mark.ch-state`. The old mark was a sentence ("-> its turn ended - an answer continues
          // it") drawn where the band now draws "late", and this tool read the sentence.
          // `textContent`, not `innerText`: the band's mark is UPPERCASED by its own CSS rule, and the word this tool
          // compares is the one the builder wrote, not the case a stylesheet happened to apply to it.
          band: (r.querySelector(".ch-band .ch-mark.ch-state")?.textContent || "").trim(),
          when: (r.querySelector(".ch-when")?.innerText || "").trim(),
          choices: [...r.querySelectorAll("button.ch-choice[data-chanswer]")].map((b) => b.dataset.chvalue),
          reask: Boolean(r.querySelector(".ch-reask")),
          text: (r.innerText || "").replace(/\s+/g, " ").slice(0, 200),
        };
      }, seq);
    const settledRow = await row(39);
    // THE RECORD UNDER THE CARD, from the route that answered the page: `late` is the read's own verdict that this
    // card's turn ended and an answer still continues it, and the band is compared with it - never with a phrase
    // typed into the gate.
    const settledRec = await rowOf(39);
    const recLate = settledRec.item || settledRec.row || {};
    ok("the settled row is drawn as a LATE row, not as closed", /is-late/.test(String(settledRow?.cls)) && !/is-closed/.test(String(settledRow?.cls)), JSON.stringify(settledRow?.cls));
    is("it offers the same choices a live card does, the no-preference answer last", settledRow?.choices, ["the first way", "the second way", "Doesn't matter"]);
    is("its band's word is the card's own word for a leftover card, 'late'", settledRow?.band, "late");
    ok("…and the record under it IS the late record, not an open or a closed one", recLate.late === true && String(recLate.state) === "open", JSON.stringify({ state: recLate.state, late: recLate.late }));
    ok("it says why the wait stopped, in the record's own words", /its turn ended|timed out/i.test(settledRow?.when || "") && /turn ended|timed out/i.test(String(recLate.closedWhy || "")), `${settledRow?.when} / record ${recLate.closedWhy}`);

    // THE NEGATIVE CONTROL. A band assertion is only a check if the word can be wrong: the band is rewritten to a
    // state its record does not hold, the SAME comparison this section makes is read against that pair, and the
    // popup's own repaint draws the record's word back. Quoted from the running page, not inferred.
    const forged = await page.evaluate(() => {
      const r = document.querySelector('#clarify-pop .ch-row[data-seq="39"]');
      const el = r?.querySelector(".ch-band .ch-mark.ch-state");
      if (!el) return null;
      const drawn = el.textContent.trim();
      el.textContent = "answered";
      const asForged = el.textContent.trim();
      paintClarifyHistory();
      const back = document.querySelector('#clarify-pop .ch-row[data-seq="39"] .ch-band .ch-mark.ch-state')?.textContent.trim() || "";
      return { drawn, asForged, back };
    });
    ok("NEGATIVE CONTROL: the band can be made to say a state its record does not hold", forged?.drawn === "late" && forged?.asForged === "answered", JSON.stringify(forged));
    ok("…and this section's comparison is RED on that pair, never green", String(forged?.asForged) !== String(settledRow?.band), `${forged?.asForged} vs the record's ${settledRow?.band}`);
    is("…and the popup's own repaint draws the record's word again", forged?.back, "late");
    ok("it keeps the re-ask beside the answer", settledRow?.reask === true);
    const timedOutRow = await row(38);
    is("the closed-as-timed-out card is answerable too", timedOutRow?.choices, ["the first way", "the second way", "Doesn't matter"]);
    ok("and says its own reason", /timed out/.test(timedOutRow?.when || ""), timedOutRow?.when);
    const stoppedRow = await row(37);
    ok("the stopped card is still the closed row it was", /is-closed/.test(String(stoppedRow?.cls || "")), JSON.stringify(stoppedRow?.cls));
    is("with no answer control at all", stoppedRow?.choices, []);
    ok("only its re-ask", stoppedRow?.reask === true);
    ok("the page threw nothing while the rows were read", pageErrors.length === 0, JSON.stringify(pageErrors));
    await page.screenshot({ path: path.join(outDir, "01-late-row.png"), clip: await page.evaluate(() => {
      const r = document.querySelector("#clarify-pop")?.getBoundingClientRect();
      return r ? { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: r.width + 16, height: Math.min(r.height + 16, 900) } : { x: 0, y: 0, width: 800, height: 600 };
    }) });

    section("3. the press: the settled card answers as a REPLY on the asking thread");
    const before = await read();
    const replyTurnsBefore = new Set(((await (await fetch(`${panel.base}/api/state`)).json()).jobs || []).filter((j) => j.thread === SETTLED_THREAD).map((j) => String(j.id)));
    const pressed = await page.evaluate(() => {
      const r = document.querySelector('#clarify-pop .ch-row[data-seq="39"]');
      const b = r?.querySelector('button.ch-choice[data-chvalue="the second way"]');
      if (!b) return false;
      b.click();
      return true;
    });
    ok("the settled card's choice is a real press", pressed === true);
    let settledNow = null;
    for (let i = 0; i < 40; i += 1) {
      const { row: r } = await rowOf(39);
      if (r && String(r.status) === "answered") {
        settledNow = r;
        break;
      }
      await sleep(1000);
    }
    ok("the store records the answer it took", settledNow?.status === "answered", JSON.stringify(settledNow && { status: settledNow.status, answer: settledNow.answer }));
    is("with the value the reader pressed", settledNow?.answer, "the second way");
    is("as an answer delivered in a reply", settledNow?.via, "reply", `via=${settledNow?.via}`);
    const snap = await (await fetch(`${panel.base}/api/state`)).json();
    const replyTurn = (snap.jobs || []).find((j) => j.thread === SETTLED_THREAD && !replyTurnsBefore.has(String(j.id)));
    ok("a NEW turn was started on the thread that asked", Boolean(replyTurn), JSON.stringify(replyTurn && { id: replyTurn.id, thread: replyTurn.thread }));
    is("its origin says the clarify answer wrote it", replyTurn?.origin?.by, "clarify-answer");
    ok("its prompt is the resume digest, not a bare answer", /^\[resume\]/.test(String(replyTurn?.prompt || "")), String(replyTurn?.prompt || "").slice(0, 80));
    ok("it names the asking turn", String(replyTurn?.prompt || "").includes("t2"), String(replyTurn?.prompt || "").slice(0, 220));
    ok("the panel started it through the Runs API", posts.some((p) => p.path === "/v1/runs"), JSON.stringify(posts));
    const answeredRow = await row(39);
    ok("the row became its receipt in place", /is-answered/.test(String(answeredRow?.cls || "")), JSON.stringify(answeredRow?.cls));
    is("with no live answer control left on it", answeredRow?.choices, []);
    ok("saying it was answered in a reply, with the time", /answered in a reply/.test(answeredRow?.text || "") && /\d\d:\d\d/.test(answeredRow?.text || ""), answeredRow?.text);
    const afterOne = await read();
    is("the count did not move: nothing was parked", afterOne.outstanding, before.outstanding);
    await page.screenshot({ path: path.join(outDir, "02-receipt.png"), clip: await page.evaluate(() => {
      const r = document.querySelector("#clarify-pop")?.getBoundingClientRect();
      return r ? { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: r.width + 16, height: Math.min(r.height + 16, 900) } : { x: 0, y: 0, width: 800, height: 600 };
    }) });

    section("4. a refusal keeps the card: the same thread is now live");
    const second = await page.evaluate(() => {
      const r = document.querySelector('#clarify-pop .ch-row[data-seq="38"]');
      const b = r?.querySelector('button.ch-choice[data-chvalue="the first way"]');
      if (!b) return { pressed: false };
      b.click();
      return { pressed: true };
    });
    ok("the second settled card's choice is a press too", second.pressed === true);
    let refusal = "";
    for (let i = 0; i < 20; i += 1) {
      refusal = await page.evaluate(() => (document.querySelector('#clarify-pop .ch-row[data-seq="38"] .ch-refusal')?.innerText || "").trim());
      if (refusal) break;
      await sleep(500);
    }
    ok("the panel's own thread_busy sentence is drawn in the row", /already has a live run|live run/i.test(refusal), refusal.slice(0, 200));
    const refusedRow = await row(38);
    is("the card stays answerable", refusedRow?.choices, ["the first way", "the second way", "Doesn't matter"]);
    ok("and is still drawn as a late row, not removed", /is-late/.test(String(refusedRow?.cls || "")), JSON.stringify(refusedRow?.cls));
    const afterRefusal = await rowOf(38);
    is("the store still says that question is unanswered", afterRefusal.row?.status, "closed", JSON.stringify(afterRefusal.row && { status: afterRefusal.row.status, answer: afterRefusal.row.answer }));

    section("5. a live card still resumes the parked run");
    const livePressed = await page.evaluate(() => {
      const r = document.querySelector('#clarify-pop .ch-row[data-seq="40"]');
      const b = r?.querySelector('button.ch-choice[data-chvalue="the first way"]');
      if (!b) return false;
      b.click();
      return true;
    });
    ok("the live card's choice is a press", livePressed === true);
    let liveNow = null;
    for (let i = 0; i < 30; i += 1) {
      const { row: r } = await rowOf(40);
      if (r && String(r.status) === "answered") {
        liveNow = r;
        break;
      }
      await sleep(1000);
    }
    ok("the live card's answer is in the store", liveNow?.status === "answered", JSON.stringify(liveNow && { status: liveNow.status, answer: liveNow.answer }));
    is("delivered to the parked run, not as a reply", liveNow?.via || "", "");
    ok("through the run's own clarify route", posts.some((p) => p.runId === "run-gate"), JSON.stringify(posts.map((p) => p.path)));
    const finalRead = await read();
    is("nothing is waiting any more", finalRead.outstanding, 0, `open: ${JSON.stringify((finalRead.open || []).map((i) => i.key))}`);
    ok("the page threw nothing across the whole run", pageErrors.length === 0, JSON.stringify(pageErrors));
  });

  console.log(`\n${checks - failures}/${checks} checks passed`);
  console.log(`screenshots: ${outDir}`);
  if (failures) process.exitCode = 1;
} finally {
  try {
    await panel.stop();
  } catch {
    /* the gate's own exit is the verdict */
  }
  stub.close();
}
