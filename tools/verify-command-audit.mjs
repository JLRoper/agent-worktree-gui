// tools/verify-command-audit.mjs - the command audit store, proved two ways.
//
//   node tools/verify-command-audit.mjs
//
// HALF 1 is the per-verb proof the row asks for: one case per verb where the route answers ok and drops the
// change, asserted as MISSING with the field that disagreed named. The cases drive `reconcileEntry` directly,
// which is the same function the harvest and the sentry call.
//
// HALF 2 is the live gate: a sandbox panel boots with one pending audit entry and a queue row that dropped a
// field. The boot reconcile turns it into a MISSING entry, the board alert and the preamble warning, and a real
// browser opens the Alerts pane and takes a screenshot of the warning line and the board alert. The live panel
// on :7331 and the live gateway are never touched.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, withBrowser, openPage } from "./browser.mjs";
import { freePort, startPanel, waitFor } from "./panel-testkit.mjs";
import { reconcileEntry, reconcileGuarded, warningLine, writeCommandAudit } from "../lib/assistant/command-audit.js";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = path.resolve(opt("--shots", captureDir("command-audit", "docs/reports/command-audit")));
mkdirSync(SHOT_DIR, { recursive: true });

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const base = (over = {}) => ({
  id: "seed",
  assistantId: "assistant-1",
  thread: "panel-assistant",
  runId: "run-seed",
  turn: "turn-seed-1",
  verb: "queue",
  raw: "QUEUE assistant-1 | re-land the docs",
  parsed: {},
  at: new Date(Date.now() - 5 * 60_000).toISOString(),
  lineIndex: 0,
  occurrence: 0,
  baseline: {},
  state: "pending",
  ...over,
});

// ---- half 1: every verb, a route that answers ok and writes nothing --------------------------------------------
console.log("\n1. every verb is MISSING when its store holds no change, with the disagreeing field named");
// A SPAWN-FAMILY LINE IS JUDGED ON THE CUT'S CLOCK (queue row 1177), and the five-minute default this list uses sits
// INSIDE the six-minute window: the two spawn cases below answered `unresolved` and this tool read 2 red on main
// before queue row 1803 touched it. A case that asks about the MISSING word has to be judged after the window has
// closed - the store has been read, and the cut has had its time.
const SPAWN_JUDGED_AT = "2026-12-14T21:59:28.000Z";
const SPAWN_JUDGED_NOW = Date.parse("2026-12-14T22:10:00.000Z");
const cases = [
  { verb: "spawn", parsed: { target: "demo", existing: false, phrase: "auditDemo", prompt: "write it" }, read: { jobs: () => [], alerts: () => [] }, field: "job.cwd", at: SPAWN_JUDGED_AT, now: SPAWN_JUDGED_NOW },
  { verb: "spawnIn", parsed: { target: "C:/trees/existing", existing: true, prompt: "tidy it" }, read: { jobs: () => [], alerts: () => [] }, field: "job.cwd", at: SPAWN_JUDGED_AT, now: SPAWN_JUDGED_NOW },
  { verb: "queue", parsed: { action: "edit", assistantId: "assistant-2", id: 7, fields: { thread: "wtgui/wanted" } }, read: { tasks: () => [{ id: 7, title: "row", thread: "wtgui/kept" }], journal: () => [] }, field: "thread" },
  { verb: "queue", parsed: { action: "state", assistantId: "assistant-2", id: 7, fields: { state: "done" } }, read: { tasks: () => [{ id: 7, title: "row", state: "queued" }], journal: () => [] }, field: "state" },
  { verb: "note", parsed: { text: "keep this" }, read: { journal: () => [] }, field: "journal.id" },
  { verb: "watch", parsed: { thread: "wtgui-worker", title: "the gate" }, read: { watches: () => [] }, field: "watch.thread" },
  { verb: "todo", parsed: { op: "add", text: "run the gate", target: "C:/trees/one" }, read: { todos: () => ({ key: "demo::C:/trees/one", items: [] }) }, field: "item.text" },
  { verb: "rule", parsed: { text: "a red gate is re-run once" }, read: { rules: () => [] }, field: "rule.id" },
  { verb: "answer", parsed: { card: "job-card-1", text: "the first option" }, read: { card: () => ({ id: "job-card-1", question: { ownerAsk: { state: "asked" } } }) }, field: "ownerAsk.state" },
  { verb: "restart", parsed: { target: "panel", reason: "the build moved" }, read: { restart: () => ({ queued: [], consumed: [] }) }, field: "restart.id" },
  { verb: "charter", parsed: { text: "the long answer" }, read: { charter: () => "unchanged text" }, field: "charter.sha", baseline: { charterSha: createHash("sha256").update("unchanged text").digest("hex") } },
  { verb: "to", parsed: { thread: "wtgui-worker", text: "keep going" }, read: { jobs: () => [], alerts: () => [] }, field: "job.thread" },
  { verb: "message", parsed: { assistantId: "assistant-2", thread: "panel-assistant-2", text: "read the queue" }, read: { jobs: () => [] }, field: "job.thread" },
];
for (const one of cases) {
  const entry = base({ verb: one.verb, parsed: one.parsed, baseline: one.baseline || {}, raw: `${one.verb.toUpperCase()} the line`, ...(one.at ? { at: one.at } : {}) });
  const out = reconcileEntry(entry, { ...one.read, ...(one.now ? { now: () => one.now } : {}) });
  eq(`${one.verb} is MISSING`, out.state, "MISSING");
  eq(`${one.verb} names ${one.field}`, out.field, one.field);
}

// ---- half 1b: the reader's own failure is its own state (queue row 1085) ---------------------------------------
console.log("\n1b. a reader that throws is UNVERIFIED, never MISSING, and the three states read apart");
const todoWithSpawnIndex = base({
  id: "todo-spawn-index",
  verb: "todo",
  raw: "TODO add: run the gate",
  // The shape that threw 178 times on the live panel: a TODO line linked to the SPAWN above it by index, with no
  // tree of its own.
  parsed: { op: "add", text: "run the gate", spawn: 0 },
  baseline: { todoIds: [] },
  at: new Date(Date.now() - 60_000).toISOString(),
});
const liveRead = {
  journal: () => [],
  jobs: () => [{ cwd: "demo/.worktrees/one", origin: { turnId: todoWithSpawnIndex.turn } }],
  todos: () => ({ key: "demo::demo/.worktrees/one", items: [{ id: 4, text: "run the gate", status: "open", at: new Date().toISOString() }] }),
};
const resolved = reconcileGuarded(todoWithSpawnIndex, liveRead);
eq("a TODO with a SPAWN index and no tree resolves the tree instead of throwing", resolved.state, "applied");

const threw = reconcileGuarded(todoWithSpawnIndex, {
  journal: () => [],
  jobs: liveRead.jobs,
  todos: () => {
    throw new ReferenceError("spawn is not defined");
  },
});
eq("a throwing reader records unverified", threw.state, "unverified");
ok("the error text is kept", /spawn is not defined/.test(String(threw.showed)), String(threw.showed));
ok("and it is never MISSING", threw.state !== "MISSING", String(threw.state));

const missingLine = warningLine({ ...todoWithSpawnIndex, state: "MISSING", field: "item.text", showed: "the list holds no such item" });
const refusedLineText = warningLine({ ...todoWithSpawnIndex, state: "refused", showed: "only the Director may file rows", remedyLine: "TODO add: run the gate" });
const unverifiedLineText = warningLine({ ...todoWithSpawnIndex, ...threw });
ok("MISSING asks for a re-issue", /re-issue it or correct it/.test(missingLine), missingLine);
ok("a refusal never says re-issue", !/re-issue/.test(refusedLineText), refusedLineText);
ok("a refusal carries the remedy", /write instead: TODO add: run the gate/.test(refusedLineText), refusedLineText);
ok("an unverified line says so, in its own words", /UNVERIFIED, not lost/.test(unverifiedLineText), unverifiedLineText);
ok("an unverified line never says re-issue", !/re-issue/.test(unverifiedLineText.replace(/nothing is re-issued/g, "")), unverifiedLineText);
ok("an unverified line promises the retry", /read again on the next reconcile/.test(unverifiedLineText), unverifiedLineText);

// ---- half 1c: the THREE ABSENCES, and the deliberate race (queue row 1803) -------------------------------------
console.log("\n1c. a cut in flight is not a dropped line, and the three absences keep three sentences");
const RACE_AT = "2026-12-31T16:13:10.101Z";
const RACE_READ = Date.parse("2026-12-31T16:13:26.083Z");
const raceLine = base({
  id: "race-line",
  verb: "spawn",
  raw: "SPAWN AS auditDemo ROW 22 demo | cut it",
  at: RACE_AT,
  parsed: { target: "demo", existing: false, phrase: "auditDemo", rowId: 22, prompt: "cut it" },
  baseline: { jobIds: [] },
});
// The shape measured on 2026-12-31: a spawn debt settled `parked` one second after the line, with the evidence-free
// reason "it names no tree at all", while it names the tree the cut stands in.
const raceDebt = {
  turnId: raceLine.turn,
  target: "demo",
  outcome: "parked",
  tree: "demo/.worktrees/one",
  branch: "demo/one",
  landedAt: "2026-12-31T16:13:11.100Z",
  landedWhy: "it names no tree at all",
};
const raceJob = {
  id: "race-job",
  status: "starting",
  thread: "demo-race",
  cwd: "demo/.worktrees/one",
  queueRow: 22,
  startedAt: "2026-12-31T16:13:50.000Z",
  origin: { turnId: "another-turn" },
};
const raceRead = (jobs, now = RACE_READ, store = { settling: false, why: null }) => ({
  jobs: () => jobs,
  alerts: () => [],
  journal: () => [],
  row: () => ({ id: 22, state: "queued" }),
  spawnDebt: () => raceDebt,
  jobsState: () => store,
  now: () => now,
});
const said = (label, out) => console.log(`   ${label}: ${out.state} - ${out.showed}`);

const raced = reconcileEntry(raceLine, raceRead([]));
said("the line, 16 s in, with the job store holding nothing", raced);
eq("a cut in flight is not a verdict: unresolved", raced.state, "unresolved");
ok(
  "and the sentence says a cut for this tree is in flight and has not recorded its job yet",
  /^a cut for this tree is in flight and has not recorded its job yet/.test(String(raced.showed)),
  String(raced.showed),
);
ok("never the sentence a genuine drop gets", !/no job exists/.test(String(raced.showed)), String(raced.showed));
ok("the read it was taken against is printed", /the job store was read at .* and re-read once at /.test(String(raced.showed)), String(raced.showed));
ok("and the store's own state", /and the store is (settled|settling)/.test(String(raced.showed)), String(raced.showed));

const appeared = reconcileEntry(raceLine, raceRead([raceJob], Date.parse("2026-12-31T16:13:52.000Z")));
said("the job that appears 40 s later", appeared);
eq("and the line is applied by name", appeared.state, "applied");
eq("naming the job that appeared", appeared.jobId, "race-job");

const never = reconcileEntry({ ...raceLine, id: "never-line" }, { ...raceRead([]), spawnDebt: () => null, now: () => Date.parse(RACE_AT) + 7 * 60_000 });
said("never existed", never);
eq("no job ever recorded is MISSING", never.state, "MISSING");
ok("in its own sentence", /no job for the tree AS auditDemo was ever recorded/.test(String(never.showed)), String(never.showed));

const endedJob = { id: "ended-job", status: "done", thread: "demo-ended", cwd: "demo/.worktrees/one", queueRow: 22, startedAt: "2026-12-31T15:30:00.000Z", endedAt: "2026-12-31T15:41:00.000Z", origin: { turnId: "a-turn-before" } };
const ended = reconcileEntry({ ...raceLine, id: "ended-line" }, { ...raceRead([endedJob], Date.parse(RACE_AT) + 7 * 60_000), spawnDebt: () => null });
said("existed and ended", ended);
ok("a job that existed and ended says so", /a job for the tree AS auditDemo existed and ended/.test(String(ended.showed)), String(ended.showed));
ok("and names the job and why it is not this line's cut", /job ended-job/.test(String(ended.showed)) && /it started before this line/.test(String(ended.showed)), String(ended.showed));

const unseen = reconcileEntry({ ...raceLine, id: "unseen-line" }, {
  ...raceRead([], RACE_READ, { settling: true, why: "a write is armed, inside its debounce window" }),
  spawnDebt: () => ({ ...raceDebt, outcome: null, tree: null, branch: null, landedAt: null, landedWhy: null }),
});
said("not yet visible", unseen);
ok("the third absence says the job is not yet visible", /is not yet visible/.test(String(unseen.showed)), String(unseen.showed));
ok("and that the store is settling", /the store is settling \(a write is armed/.test(String(unseen.showed)), String(unseen.showed));
ok(
  "three absences, three different sentences",
  new Set([never.showed, ended.showed, unseen.showed].map(String)).size === 3,
  [never, ended, unseen].map((o) => o.absence).join(","),
);

if (argv.includes("--half1")) {
  console.log(`\n${checks - failures}/${checks} checks passed (half 1 only)`);
  process.exit(failures ? 1 : 0);
}

// ---- half 2: a live panel and a real browser -------------------------------------------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-command-audit-"));
const repos = path.join(dir, "repos");
const repo = path.join(repos, "audit-repo");
mkdirSync(repo, { recursive: true });
const git = (args, cwd = repo) =>
  execFileSync("git", args, {
    cwd,
    stdio: "pipe",
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "gate", GIT_AUTHOR_EMAIL: "gate@local", GIT_COMMITTER_NAME: "gate", GIT_COMMITTER_EMAIL: "gate@local" },
  });
git(["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# command audit fixture\n");
git(["add", "-A"]);
git(["commit", "-qm", "fixture"]);

const logs = path.join(dir, "logs");
mkdirSync(path.join(logs, "assistants", "assistant-1"), { recursive: true });
// The row the line asked for, with the thread the store kept instead of the one the line asked for.
writeFileSync(
  path.join(logs, "assistants", "assistant-1", "queue.json"),
  `${JSON.stringify({ version: 1, nextId: 9, tasks: [{ id: 7, title: "re-land the docs", detail: "", state: "queued", createdBy: "assistant-1", createdAt: new Date().toISOString(), thread: "wtgui/kept" }] }, null, 1)}\n`,
);
const seed = base({
  id: "seed-queue-thread",
  parsed: { assistantId: "assistant-1", title: "re-land the docs", detail: "", thread: "wtgui/wanted", carriedKey: "turn-seed-1|queue|0" },
});
writeCommandAudit(path.join(logs, "command-audit.json"), [seed]);

let panel = null;
let shot = null;
try {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  panel = await startPanel({
    dir,
    port,
    config: {
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: 3600,
      scanMode: "all",
      threads: 1,
      assistant: { enabled: true, seconds: 60, autonomy: "draft" },
    },
  });
  console.log("\n2. the boot reconcile reads the stores back and raises the board alert");
  const state = await waitFor(
    async () => {
      const r = await fetch(`${url}/api/state`);
      const body = await r.json();
      const alert = (body.assistant?.alerts || []).find((a) => a.rule === "command-missing");
      return alert && body.assistant?.digest ? body : null;
    },
    { what: "the command-missing alert and the digest", timeoutMs: 45_000 },
  );
  ok("the sandbox answers", Boolean(state), panel?.port ? `port ${panel.port}` : "no panel");
  const alert = (state?.assistant?.alerts || []).find((a) => a.rule === "command-missing");
  eq("one board alert names the missing line", Boolean(alert), true);
  ok("the alert is bad severity", alert?.severity === "bad", String(alert?.severity));
  ok("the alert names the turn", String(alert?.title || "").includes("turn-seed-1"), String(alert?.title || ""));
  ok("the warning line quotes the store", /thread reads "wtgui\/kept"/.test(String(alert?.warning || "")), String(alert?.warning || ""));
  // The line's own verb is written ONCE: `QUEUE QUEUE assistant-1` is the defect this pins, because the alert
  // used to prefix the verb to a raw line that already carried it.
  ok("the warning names the verb once", !/wrote QUEUE QUEUE/.test(String(alert?.warning || "")) && /^your turn wrote QUEUE [^Q]/.test(String(alert?.warning || "")), String(alert?.warning || "").slice(0, 80));
  ok("the preamble carries the warning", /your turn wrote QUEUE .*thread reads "wtgui\/kept".* - re-issue it or correct it/.test(String(state?.assistant?.digest || "")), "digest");

  console.log("\n3. a real browser opens the Alerts pane and screenshots the warning and the alert");
  const playwright = loadPlaywright({ root: path.join(HERE, "..") });
  if (!playwright) {
    console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  } else {
    try {
      await withBrowser(
        async ({ page, pageErrors, consoleErrors }) => {
          await openPage(page, url, { selector: "#btn-assistant" });
          await page.waitForFunction(() => Boolean(document.getElementById("btn-assistant")), { timeout: 20_000 });
          await page.click("#btn-assistant");
          await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
          await page.click('#as-subtabs [data-as-subtab="alerts"]');
          await page.waitForSelector("#as-alerts [data-alert]", { timeout: 20_000 });
          const shown = await page.evaluate(() => {
            const pane = document.getElementById("as-alerts");
            return { text: pane?.innerText || "", alerts: pane?.querySelectorAll("[data-alert]").length || 0 };
          });
          ok("the Alerts pane drew the board alert", shown.alerts >= 1, `${shown.alerts} alert(s)`);
          ok("the pane shows the warning line", /your turn wrote QUEUE/.test(shown.text) && /re-issue it or correct it/.test(shown.text), shown.text.slice(0, 160).replace(/\s+/g, " "));
          shot = path.join(SHOT_DIR, "command-audit-warning.png");
          await page.screenshot({ path: shot, fullPage: false });
          ok("a screenshot of the warning and the alert was written", true, shot);
          eq("no page errors", pageErrors, []);
          eq("no console errors", consoleErrors, []);
        },
        { viewport: { width: 1440, height: 900 } },
      );
    } catch (err) {
      console.log(`      panel log:\n${String(panel?.log?.() || "").slice(-4000)}`);
      throw err;
    }
  }
} finally {
  if (panel?.stop) await panel.stop();
}

console.log(`\n${checks - failures}/${checks} checks passed${shot ? `; screenshot ${shot}` : ""}`);
if (failures) process.exit(1);
