// The reader's CHECKLIST for a project (`config.json`'s `projects[].rules`) used to reach the board and nothing
// else: `rulesFrom` appeared only in the store, its route and its tests, so a list the reader wrote sat on the rules
// bar unread by every agent that worked in that project. This file pins the carry into a worker's brief - the
// bounded PROJECT RULES block (lib/project-rules.js `projectRulesBlock`, emitted by lib/jobs.js after the landing
// rules paragraph) - and the two halves of the answer for the places that must NOT carry the list: a project with no
// rules gets no heading at all, and the board assistant's preamble gets a count and a pointer instead.
//
// Four cases, because each one is a way the carry could silently stop:
//
//   1. rules AND landingRules: both paragraphs ride, the checklist AFTER the landing rules, numbered in the reader's
//      order, and it says in its own sentence that it is subordinate to the landing rules and to the standing rules;
//   2. rules only: the checklist rides alone, and no LANDING RULES heading is invented for it;
//   3. neither: no PROJECT RULES heading anywhere - the same absence the landing rules keep;
//   4. the caps: a 40-rule project is cut to the list cap and to the total character cap, the block says how many
//      rules it left out and where the list lives, and each cap is proved on its own.
//
// …plus the AGENTS.md line (a worker is told the repository may carry its own conventions, and only a tree that has
// the file is told) and the preamble's count-and-pointer, which is proved through the assistant's own standing text.
//
// The brief is read off a stub Runs API that records what was actually POSTed: "what the worker reads" is the claim.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { Jobs } from "../lib/jobs.js";
import { ParentBook } from "../lib/parents.js";
import { projectRulesPreambleLines } from "../lib/project-landing-rules.js";
import { BRIEF_RULES_CHARS, BRIEF_RULES_MAX, projectRulesBlock } from "../lib/project-rules.js";
import { configureRepo, git as runGit } from "../tools/panel-testkit.mjs";

// Off this box's own Hermes install: a run body is what is under test, and the developer's real session store is
// none of this suite's business. Set before any Jobs is constructed.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-brief-rules-home-"));
process.env.API_SERVER_KEY = "";

const SEFL_RULES =
  "One turnover branch per feature, cut from master. Worker branches are cut from it and rolled back into it locally, never pushed. Only the turnover branch goes to the remote, and its pull request goes to master.";

const RULES = [
  "Run the focused set before every push, never the full suite.",
  "Never touch another assistant's queue.",
  "Quote the failing assertion when you report a red.",
];

// 40 rules of exactly 200 characters: the store's own ceiling in both directions, so the block's caps are the only
// thing that can shorten it.
const LONG_RULES = Array.from({ length: 40 }, (_, i) => `L${String(i + 1).padStart(2, "0")}${"y".repeat(197)}`);

const git = (dir, args) => runGit(dir, args);

// A cutting fixture states its KIND (lib/branch-kind.js); `research` is the kind that may stand at the repository root.
const KIND = "research";

function makeRepo(tag = "repo", { agents = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), `wtgui-brief-rules-${tag}-`));
  git(dir, ["init", "-q", "-b", "main"]);
  configureRepo(dir);
  writeFileSync(path.join(dir, "README.md"), `# ${tag}\n`);
  if (agents) writeFileSync(path.join(dir, "AGENTS.md"), "# AGENTS.md\n\nRun the focused set.\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "first"]);
  return dir;
}

const sweep = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a background git handle on Windows; OS temp is throwaway */
    }
  }
};

// The smallest gateway that accepts a run and records its body (the shape test/project-landing-rules.test.js uses).
async function stubGateway() {
  const submitted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true } }));
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          submitted.push(JSON.parse(raw || "{}"));
        } catch {
          submitted.push({});
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: `stub-run-${submitted.length}`, status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-0", status: "completed" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    submitted,
    last: () => String(submitted[submitted.length - 1]?.input || ""),
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

function makeJobs(dir, url, projects = []) {
  const jobs = new Jobs({
    config: { apiServer: { url }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 3600, projects },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.parents = new ParentBook({ file: path.join(dir, "logs", "parents.json") });
  jobs.dispose = () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearTimeout(j.persistTimer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

const numbered = (block) => block.split("\n").filter((line) => /^\d+\. /.test(line));

// One job fixture file, so the four cases share the stub and the reaping and still cut their own trees.
async function withBrief(t, projects, cwd, run = {}) {
  const stub = await stubGateway();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-brief-rules-jobs-"));
  const jobs = makeJobs(dir, stub.url, projects);
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir, cwd);
  });
  const job = await jobs.create({ prompt: "do the work", cwd, existing: false, project: projects[0].name, kind: KIND, ...run });
  assert.notEqual(job.status, "failed", `the run was accepted: ${job.error || ""}`);
  return stub.last();
}

// ---- 1. rules AND landingRules --------------------------------------------------------------------------------

test("a brief for a project with rules and landing rules carries both, the checklist after the landing rules", async (t) => {
  const repo = makeRepo("both");
  const project = { name: "sefl-fixture", path: repo.replace(/\\/g, "/"), landingRules: SEFL_RULES, rules: RULES };
  const body = await withBrief(t, [project], repo);

  assert.ok(body.includes("LANDING RULES FOR sefl-fixture"), `the landing rules paragraph is there:\n${body}`);
  assert.ok(body.includes("PROJECT RULES FOR sefl-fixture"), `the checklist block is there:\n${body}`);
  assert.ok(
    body.indexOf("LANDING RULES FOR sefl-fixture") < body.indexOf("PROJECT RULES FOR sefl-fixture"),
    "the checklist comes AFTER the landing rules paragraph",
  );
  assert.ok(body.indexOf("PROJECT RULES FOR sefl-fixture") < body.indexOf("Work in "), "and inside the lead block, ahead of the work sentence");

  const lines = numbered(projectRulesBlock(project));
  assert.equal(lines.length, 3, "all three rules are listed, one numbered line each");
  for (const [i, rule] of RULES.entries()) {
    assert.ok(body.includes(`${i + 1}. ${rule}`), `rule ${i + 1} keeps the reader's order and its words`);
  }
  assert.ok(
    body.includes("subordinate to the landing rules above and to the reader's standing rules"),
    "the block says where it sits: under the landing rules and the standing rules",
  );
});

// ---- 2. rules only ---------------------------------------------------------------------------------------------

test("a brief for a project with rules and no landing rules carries the checklist alone", async (t) => {
  const repo = makeRepo("rules-only");
  const project = { name: "rules-only", path: repo.replace(/\\/g, "/"), rules: RULES.slice(0, 2) };
  const body = await withBrief(t, [project], repo);

  assert.ok(body.includes("PROJECT RULES FOR rules-only"), `the checklist block is there:\n${body}`);
  assert.ok(body.includes(`1. ${RULES[0]}`), "the first rule is numbered");
  assert.ok(body.includes(`2. ${RULES[1]}`), "and the second");
  assert.equal(numbered(projectRulesBlock(project)).length, 2, "two rules, two numbered lines");
  assert.doesNotMatch(body, /LANDING RULES/, "no landing rules heading is invented for a project that carries none");
  assert.doesNotMatch(body, /more rules on the board/, "nothing was clipped, so the block makes no omission claim");
});

// ---- 3. neither ------------------------------------------------------------------------------------------------

test("a brief for a project with neither carries no heading at all", async (t) => {
  const repo = makeRepo("neither");
  const project = { name: "plain-fixture", path: repo.replace(/\\/g, "/") };
  const body = await withBrief(t, [project], repo);

  assert.doesNotMatch(body, /PROJECT RULES/, `no checklist heading, not even an empty one:\n${body}`);
  assert.doesNotMatch(body, /LANDING RULES/, "and no landing rules paragraph either");
  assert.ok(body.includes("Work in "), "the rest of the brief is unchanged");
});

// ---- 4. the caps -----------------------------------------------------------------------------------------------

test("the caps clip a long list both ways, and the block says how many rules it left out", async (t) => {
  const repo = makeRepo("long-list");
  const project = { name: "long-list", path: repo.replace(/\\/g, "/"), rules: LONG_RULES };
  const body = await withBrief(t, [project], repo);

  const block = projectRulesBlock(project);
  assert.ok(body.includes(block), "the brief carries the block exactly");

  const lines = numbered(block);
  const spent = lines.join("\n").length;
  assert.ok(lines.length < LONG_RULES.length, `the list cap clipped the list: ${lines.length} of ${LONG_RULES.length} listed`);
  assert.ok(lines.length <= BRIEF_RULES_MAX, `${lines.length} numbered lines is within the list cap of ${BRIEF_RULES_MAX}`);
  assert.ok(spent <= BRIEF_RULES_CHARS, `the numbered lines spend ${spent} characters, within the cap of ${BRIEF_RULES_CHARS}`);

  const left = LONG_RULES.length - lines.length;
  assert.ok(
    block.includes(`(${left} more rules on the board - list them with GET /api/project-rules?project=long-list)`),
    `the block names the ${left} rules it left out and where they are`,
  );

  // EACH CAP ON ITS OWN, so neither number is carried by the other.
  const byCount = projectRulesBlock({ name: "count-cap", rules: LONG_RULES }, { max: 3, chars: 100000 });
  assert.equal(numbered(byCount).length, 3, "the list cap alone stops at three");
  assert.ok(byCount.includes(`(${LONG_RULES.length - 3} more rules on the board`), "and counts the rest");

  const byChars = projectRulesBlock({ name: "chars-cap", rules: LONG_RULES }, { max: LONG_RULES.length, chars: 500 });
  const charsLines = numbered(byChars);
  assert.ok(charsLines.length < LONG_RULES.length, `the character cap alone clipped the list: ${charsLines.length} lines`);
  assert.ok(charsLines.join("\n").length <= 500, "and it spends no more than its own budget");

  // A rule that cannot fit the budget whole is OMITTED rather than clipped: a numbered fragment is a rule the worker
  // cannot obey, and counting it as listed would understate what the block left out.
  const one = projectRulesBlock({ name: "one-rule", rules: ["z".repeat(200)] }, { chars: 60 });
  assert.equal(numbered(one).length, 0, "a rule too long for the whole budget is not listed as a fragment");
  assert.ok(
    one.includes("(1 more rule on the board - list them with GET /api/project-rules?project=one-rule)"),
    "and it is counted as omitted, not as shown",
  );
});

// ---- the AGENTS.md line ----------------------------------------------------------------------------------------

test("a tree that carries AGENTS.md is told to read it, and one that does not hears nothing about it", async (t) => {
  const withAgents = makeRepo("with-agents", { agents: true });
  const project = { name: "agents-fixture", path: withAgents.replace(/\\/g, "/") };
  const body = await withBrief(t, [project], withAgents);
  assert.ok(body.includes("read `AGENTS.md` at the base of this tree when one exists"), `the line is there:\n${body}`);
  assert.ok(body.includes("follow it for repo conventions"), "and says to follow it");

  const withoutAgents = makeRepo("without-agents");
  const plain = { name: "plain-agents-fixture", path: withoutAgents.replace(/\\/g, "/") };
  const bare = await withBrief(t, [plain], withoutAgents);
  assert.doesNotMatch(bare, /AGENTS\.md/, "a tree with no AGENTS.md is not told to read one");
});

// ---- the assistant's preamble: a count and a pointer, never the list -------------------------------------------

test("the assistant preamble carries a count and a pointer for a project's rules, never the list", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-brief-rules-preamble-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(
    assistantFile,
    JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  let projects = [
    { name: "sefl-fixture", path: "/repos/sefl-fixture", landingRules: SEFL_RULES, rules: RULES },
    { name: "rules-only", path: "/repos/rules-only", rules: RULES.slice(0, 2) },
    { name: "plain-repo", path: "/repos/plain-repo" },
  ];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, charterFile: path.join(dir, "charter.md") },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => projects,
    getRows: () => [],
    onLog: () => {},
  });
  t.after(() => sweep(dir));

  // The landing rules moved to the turn half of the briefing when the dynamic sections left the cached system prefix
  // (lib/assistant/briefing.js `dynamicSectionsFor`): the claim this test makes is about the PREAMBLE's shape, so it
  // reads the whole briefing. Nothing else about the claim moves.
  const text = assistant.preamble(PRIMARY_ASSISTANT);
  assert.match(text, /- sefl-fixture: One turnover branch per feature/, "the landing pattern is still carried");
  assert.match(
    text,
    /\+3 board rules for this project - list them with GET \/api\/project-rules\?project=sefl-fixture/,
    "with a count and the route that lists them",
  );
  assert.match(
    text,
    /- rules-only: no landing rules on file \(\+2 board rules for this project/,
    "a project with rules and no landing rules keeps its count",
  );
  assert.doesNotMatch(text, /- plain-repo: /, "a project with neither has no line");
  for (const rule of RULES) assert.ok(!text.includes(rule), "the LIST never rides the preamble");

  // The clip is unchanged: a long landing text is still cut at its own 400 characters, and the pointer survives it.
  const longText = "r".repeat(900);
  const [line] = projectRulesPreambleLines([{ name: "long", landingRules: longText, rules: RULES }]);
  assert.ok(line.includes("…"), "a long landing text is still clipped");
  assert.ok(!line.includes(longText), "the clip is the preamble's own, not the field's 2000");
  assert.match(line, /\+3 board rules for this project/, "and the count still rides after the clipped text");
});
