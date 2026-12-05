// HARNESS: LIVE GATE - a scratch panel, an isolated state dir, and one REAL assistant turn per case: a RULE line
// under the cap, a RULE line at the cap, a malformed RULE line, and a RULE line whose store write is forced to fail.
//
// WHY THIS IS A GATE AND NOT FROZEN EVIDENCE. The report below is history (2026-12-05 19:18Z), but the rule it
// asserts is live behaviour main still has to keep: every RULE line a finished assistant turn writes ends with ONE
// visible outcome - added with its id, added with the oldest assistant rule bumped and named, or refused with a
// reason and a remedy - and that sentence appears in the turn's own transcript and in the journal. A landed rule
// and a lost one must never read the same.
//
//   node tools/verify-rule-line.mjs
//   npm run verify:rule-line
//
// THE DEFECT IT PROVES THE FIX FOR. On the live panel a turn wrote a RULE line and a CHARTER line at 19:18:42Z. The
// CHARTER entry landed in the charter file and in the journal. The RULE line landed on Assistant #3's own record
// (assistants.json), while GET /api/state's `assistant.rules` - Assistant #1's list, the one the reader was
// reading - stayed at 40 and the sentence was absent from it. Nothing in the turn's reply said where the rule had
// gone, so the reader reported a control lost in silence. The write was real; the receipt was not.
//
// HOW IT IS DRIVEN. A real server.js on a port of its own, its state dir inside this sandbox, and a stub Runs API
// standing in for the gateway: POST /api/assistant/say starts a turn on the assistant's thread, the stub answers it
// with the paragraphs named here, and the panel's own harvest reads them. Nothing is injected into the panel and no
// function is called directly: every case is a turn the panel ran.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { freePort, git, startPanel, waitFor } from "./panel-testkit.mjs";

const slash = (p) => String(p || "").replace(/\\/g, "/");
const lower = (p) => slash(p).replace(/\/+$/, "").toLowerCase();

let checks = 0;
let failures = 0;
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
  return pass;
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? `: ${extra}` : ""}`);
  }
  return Boolean(cond);
};
const note = (text) => console.log(`      ${text}`);

// ---- the stub Runs API ---------------------------------------------------------------------------------------
// One answer per run, set by the case that drives it. A run whose input is a WATCHDOG WAKE is answered at once with
// a line that carries no actions, so a wake can never be mistaken for the turn under test.
function makeStub() {
  const answers = new Map();
  const seen = { submitted: [] };
  const timers = new Set();
  const json = (code, body, res) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(raw || "{}"));
        } catch {
          resolve({});
        }
      });
    });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(200, { version: "rule-line-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true } }, res);
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      const body = await readBody(req);
      const id = `stub-run-${seen.submitted.length + 1}`;
      seen.submitted.push({ ...body, id, at: Date.now() });
      const wake = /^(watch|settle|exited|queue)/i.test(String(body.input || "").trim());
      answers.set(id, wake ? { status: "completed", exit_code: 0, output: "Acknowledged; a wake, nothing to carry out." } : { status: "running" });
      return json(200, { run_id: id, status: "running" }, res);
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const sub = m[2] || "";
      if (sub === "/steer") {
        await readBody(req);
        return json(200, { accepted: true, run_id: id }, res);
      }
      if (sub === "/stop") return json(200, { ok: true }, res);
      if (sub === "/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": attached\n\n");
        const timer = setInterval(() => {
          const cur = answers.get(id) || { status: "running" };
          if (cur.status === "running") {
            res.write(": hold\n\n");
            return;
          }
          clearInterval(timer);
          timers.delete(timer);
          if (cur.output) res.write(`event: message.delta\ndata: ${JSON.stringify({ event: "message.delta", delta: cur.output })}\n\n`);
          res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: cur.output, usage: cur.usage, exit_code: cur.exit_code })}\n\n`);
          res.end();
        }, 40);
        timers.add(timer);
        req.on("close", () => {
          clearInterval(timer);
          timers.delete(timer);
        });
        return;
      }
      return json(200, { run_id: id, status: "running" }, res);
    }
    json(404, { error: { message: "not found" } }, res);
  });
  return {
    seen,
    server,
    set: (id, body) => answers.set(id, body),
    close: () =>
      new Promise((r) => {
        for (const t of timers) clearInterval(t);
        timers.clear();
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

async function api(base, route, { method = "GET", body = null } = {}) {
  const r = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, json: parsed, text };
}

// ---- the sandbox ---------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-rule-line-"));
const repo = path.join(dir, "repos", "sandbox-repo");
mkdirSync(repo, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# the rule-line sandbox\n", "utf8");
git(repo, ["add", "."]);
git(repo, ["commit", "-q", "-m", "first"]);

const stub = makeStub();
await new Promise((r) => stub.server.listen(0, "127.0.0.1", r));
const stubUrl = `http://127.0.0.1:${stub.server.address().port}`;
const port = await freePort();
let panel = null;
let failed = false;
try {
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
      threads: 1,
      defaultCwd: repo,
      apiServer: { url: stubUrl, key: "sandbox-key" },
      assistant: { enabled: true, autonomy: "draft", seconds: 3600, maxWakesPerHour: 20 },
    },
  });
  const base = panel.base;
  const storePath = path.join(dir, "logs", "assistant.json");
  const stateOf = async () => (await api(base, "/api/assistant")).json || {};
  const cards = async () => (await api(base, "/api/jobs")).json?.jobs || [];
  const cardOf = async (id) => (await cards()).find((j) => String(j.id) === String(id)) || null;
  const linesOf = (job) => (Array.isArray(job?.lines) ? job.lines : []).map((l) => String(l.text || ""));
  const live = (j) => ["running", "starting", "waiting"].includes(String(j?.status || ""));
  const journalOf = async (kind) => ((await stateOf()).journal || []).filter((e) => e.kind === kind).map((e) => String(e.text || ""));

  // One assistant turn, ended with the paragraphs given here. Waits for the job to settle AND for the panel's own
  // receipt line to reach the card, so an assertion never races the settle event or the transcript.
  const turn = async (reply, { expect = null } = {}) => {
    const said = await api(base, "/api/assistant/say", { method: "POST", body: { text: "rule-line harness turn" } });
    if (said.status !== 202) throw new Error(`the panel refused the turn: HTTP ${said.status} ${said.text}`);
    const job = said.json.job;
    // The run id is written when the panel SUBMITS the run, not when the turn is accepted: wait for it, then answer.
    const runId = await waitFor(async () => {
      const now = await cardOf(job.id);
      return now && now.runId ? now.runId : null;
    }, { what: `turn ${job.id} to submit its run`, timeoutMs: 30_000 });
    stub.set(runId, { status: "completed", exit_code: 0, output: reply, usage: { input_tokens: 10, output_tokens: 5 } });
    await waitFor(async () => {
      const now = await cardOf(job.id);
      return now && !live(now) ? now : null;
    }, { what: `turn ${job.id} to settle`, timeoutMs: 45_000 });
    if (expect) await waitFor(async () => (expect(await stateOf()) ? true : null), { what: "the harvest to write its receipt", timeoutMs: 30_000 });
    const receipt = await waitFor(async () => {
      const now = await cardOf(job.id);
      return linesOf(now).filter((l) => l.startsWith("panel:")).at(-1) || null;
    }, { what: `turn ${job.id}'s receipt line`, timeoutMs: 20_000 });
    return { job: await cardOf(job.id), receipt, lines: linesOf(await cardOf(job.id)) };
  };

  // ==============================================================================================================
  console.log("\n== 0. a scratch panel with an isolated state dir ==");
  note(`temp root ${dir}`);
  ok("the scratch panel is not the live board", port !== 7331, `port ${port}`);
  const cfg = JSON.parse(readFileSync(panel.configPath, "utf8"));
  for (const key of ["jobsFile", "assistantFile", "projectsCacheFile"]) {
    ok(`...${key} is inside the sandbox`, lower(cfg[key]).startsWith(lower(dir)), slash(cfg[key]));
  }
  ok("the panel answers on its own port", (await api(base, "/api/health")).status === 200, `HTTP 200 on ${port}`);
  const startRules = (await stateOf()).rules || [];
  check("the sandbox starts with no standing rules", startRules.length, 0);

  // ==============================================================================================================
  console.log("\n== 1. under the cap: the rule lands, and the turn says so with its id ==");
  const RULE_ONE = "A landing branch is cut from main, never from the lane it lands into.";
  const CHARTER_ONE = "2026-12-05: the reader asked for a receipt on every RULE line.";
  const t1 = await turn(`Landing the receipt.\nCHARTER: ${CHARTER_ONE}\nRULE: ${RULE_ONE}`, {
    expect: (s) => (s.rules || []).some((r) => r.text === RULE_ONE),
  });
  const state1 = await stateOf();
  const added = (state1.rules || []).find((r) => r.text === RULE_ONE) || null;
  ok("the rule is in the list after one real turn", Boolean(added), `${(state1.rules || []).length} rules`);
  ok("...and it carries an id", Boolean(added?.id), added?.id || "(none)");
  const readBack = (JSON.parse(readFileSync(storePath, "utf8")).rules || []).find((r) => r.id === added?.id) || null;
  ok("...and it reads back from the store BY ID", Boolean(readBack) && readBack.text === RULE_ONE, slash(storePath));
  ok("the CHARTER line of the same turn landed too", ((await stateOf()).charter?.chars || 0) > 0, "the comparison the reader made");
  const reply1 = t1.receipt || "";
  ok("the turn's transcript carries the panel's receipt", /RULE added as/.test(reply1), reply1.slice(0, 140));
  ok("...naming the rule's id", Boolean(added) && reply1.includes(added.id));
  ok("...and the list it went to", /own list/.test(reply1), reply1.slice(0, 90));
  const journal1 = (await journalOf("rule")).at(0) || "";
  ok("the journal carries the same outcome with the id", Boolean(added) && journal1.includes(added.id), journal1.slice(0, 140));
  ok("...and says the assistant wrote it", /assistant wrote/.test(journal1));

  // ==============================================================================================================
  console.log("\n== 2. at the cap: the oldest assistant rule is bumped, and both surfaces name it ==");
  // Fill the list to the cap with the reader's own rules. The assistant rule from case 1 is the OLDEST entry, so it
  // is the one the cap has to trade - and the reader's 39 are the ones it must not touch.
  for (let i = 0; i < 39; i += 1) {
    // A rename onto a file another process has just read can fail EPERM on this host for a moment; the seed is
    // fixture setup, not the thing under test, so a refused write is retried before it fails the case.
    let put = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      put = await api(base, "/api/assistant/rule", { method: "POST", body: { text: `reader rule ${i} for the cap case` } });
      if (put.status === 200 || put.status === 201) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    if (put.status !== 200 && put.status !== 201) throw new Error(`seeding rule ${i} was refused: HTTP ${put.status} ${put.text}`);
  }
  const atCap = await stateOf();
  check("the list is exactly at the cap before the turn", (atCap.rules || []).length, 40);
  check("the oldest entry is the assistant rule from case 1", (atCap.rules || [])[0]?.id, added.id);
  const RULE_TWO = "A dirty worktree with no live run is a resume, not a refusal.";
  const t2 = await turn(`Cap case.\nRULE: ${RULE_TWO}`, { expect: (s) => (s.rules || []).some((r) => r.text === RULE_TWO) });
  const state2 = await stateOf();
  check("the list is still exactly at the cap", (state2.rules || []).length, 40);
  const landed2 = (state2.rules || []).find((r) => r.text === RULE_TWO) || null;
  ok("the new rule landed, newest last", Boolean(landed2) && (state2.rules || []).at(-1)?.id === landed2.id, landed2?.id || "(none)");
  ok("the oldest assistant rule made room", !(state2.rules || []).some((r) => r.id === added.id), added.id);
  check("no reader rule was bumped", (state2.rules || []).filter((r) => r.by === "reader").length, 39);
  const reply2 = t2.receipt || "";
  ok("the transcript names the rule that landed", Boolean(landed2) && reply2.includes(landed2.id), reply2.slice(0, 160));
  ok("...and the one that made room, by id", reply2.includes(added.id));
  ok("...and by its text", reply2.includes(RULE_ONE), reply2.slice(0, 200));
  const journal2 = (await journalOf("rule")).at(0) || "";
  ok("the journal names both ids", Boolean(landed2) && journal2.includes(landed2.id) && journal2.includes(added.id), journal2.slice(0, 200));
  ok("the bumped rule is gone from the store, not only from memory", !(JSON.parse(readFileSync(storePath, "utf8")).rules || []).some((r) => r.id === added.id));

  // ==============================================================================================================
  console.log("\n== 3. a malformed RULE line: refused with a reason and the shape to write ==");
  const beforeMalformed = (await stateOf()).rules || [];
  const t3 = await turn("RULE:", { expect: (s) => (s.journal || []).some((e) => e.kind === "rule-unparsed") });
  const afterMalformed = (await stateOf()).rules || [];
  check("nothing was added, and not one rule moved", afterMalformed.map((r) => `${r.id}:${r.text}`), beforeMalformed.map((r) => `${r.id}:${r.text}`));
  const reply3 = t3.receipt || "";
  ok("the transcript refuses the line out loud", /RULE refused/.test(reply3), reply3.slice(0, 160));
  ok("...with the reason", /names no rule text/.test(reply3));
  ok("...and the shape to write instead", reply3.includes("RULE: <the standing answer>"), reply3.slice(0, 220));
  const journal3 = (await journalOf("rule-unparsed")).at(0) || "";
  ok("the journal carries the same refusal", /names no rule text/.test(journal3) && journal3.includes("RULE: <the standing answer>"), journal3.slice(0, 200));
  ok("...and the line the turn actually wrote", journal3.includes('"RULE:"'), journal3.slice(-60));

  // ==============================================================================================================
  console.log("\n== 4. a store write that fails: refused loudly, and nothing believed that the file did not get ==");
  const before = readFileSync(storePath, "utf8");
  const kept = (await stateOf()).rules || [];
  // The panel read the store at boot; a DIRECTORY at the file's path is a write that fails on every platform.
  rmSync(storePath, { force: true });
  mkdirSync(storePath);
  const RULE_FOUR = "a rule the store cannot take must not be believed";
  const t4 = await turn(`RULE: ${RULE_FOUR}`, { expect: (s) => (s.journal || []).some((e) => e.kind === "rule-refused") });
  const state4 = await stateOf();
  check("the list is unchanged: the rule was rolled back, not left in memory", (state4.rules || []).map((r) => r.id), kept.map((r) => r.id));
  ok("...and the unwritten sentence is in no list", !(state4.rules || []).some((r) => r.text === RULE_FOUR));
  const reply4 = t4.receipt || "";
  ok("the transcript refuses the line out loud", /RULE refused/.test(reply4), reply4.slice(0, 160));
  ok("...naming the file", reply4.includes("assistant.json"));
  ok("...and the remedy", /Remedy:/.test(reply4), reply4.slice(0, 240));
  const journal4 = (await journalOf("rule-refused")).at(0) || "";
  ok("the journal says the same thing", /could not be written/.test(journal4) && /Remedy:/.test(journal4), journal4.slice(0, 200));
  // Put the store back, so a later read of the sandbox is the store it started with.
  rmSync(storePath, { recursive: true, force: true });
  writeFileSync(storePath, before, "utf8");

  console.log(`\n${failures ? "FAILED" : "OK"}: ${checks - failures}/${checks} checks passed`);
} catch (err) {
  failed = true;
  failures += 1;
  console.log(`FAIL  the harness threw: ${String((err && err.stack) || err)}`);
} finally {
  await stub.close();
  if (panel) await panel.stop();
}
process.exit(failures || failed ? 1 : 0);
