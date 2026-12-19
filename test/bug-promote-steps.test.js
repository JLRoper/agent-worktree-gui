// THE PROMOTE PATH KEEPS A BUG'S REPRO AS SEPARATE STEPS (queue row 1286).
//
// The page pre-fills the queue's add form from an entry, the reader presses File the row, and the queue's own add route
// mints the row. The repro is a STEP LIST - `lib/bugs.js` keeps its lines verbatim - and it used to be flattened into
// one line twice: the pre-fill joined the steps with " ; " because the form's detail was a one-line input, and the
// card's detail span collapsed whatever line breaks survived. So this file walks the whole path and pins the lines:
//
//   1. the pre-fill (public/board/bugs.js `bugPrefill`) writes the body on one line, then a `repro:` block with one
//      step per line, each step's own indentation kept;
//   2. the body the page posts (`bugPromoteBody`) is what the queue's own add route receives, and the row the route
//      writes back to the queue FILE carries those same lines, byte for byte;
//   3. the task card's detail is drawn with `white-space: pre-line` (public/queue.css), so the lines survive the render
//      rather than collapsing into one sentence.
//
// The page half is driven by slicing the same region test/bugs-ui.test.js uses, so the two files cannot disagree about
// what a pre-fill is.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { sliceRegions } from "../tools/panel-testkit.mjs";

const pageSource = readFileSync(new URL("../public/board/bugs.js", import.meta.url), "utf8");
const region = sliceRegions(pageSource, "the bugs section");
const css = readFileSync(new URL("../public/queue.css", import.meta.url), "utf8");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function page() {
  const state = { projects: new Map([["demo-repo", { name: "demo-repo" }]]), bugs: undefined };
  return new Function(
    "esc",
    "relTime",
    "state",
    "barsOf",
    `${region}
return { bugPrefill, bugPromoteBody };`,
  )(esc, () => "3h", state, () => []);
}

const ENTRY = {
  id: 7,
  project: "demo-repo",
  title: "the save button answers 404 on the second press",
  body: "first press saves; the second answers 404",
  repro: "1. open /settings\n2. press save\n3. press save again\n   -> 404",
  severity: "blocker",
  status: "open",
  found_by: { assistant: "assistant-2" },
  links: [],
  notes: [],
};

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-promote-steps-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const sent = [];
  const routes = createQueueRoutes({
    assistant,
    config: { token: "queue-token" },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async (req) => JSON.parse(req.bodyText ?? "{}"),
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
  });
  const add = async (body) => {
    const url = new URL("http://127.0.0.1/api/assistant/queue");
    const req = { method: "POST", url: url.pathname, headers: { "x-panel-token": "queue-token" }, bodyText: JSON.stringify(body) };
    assert.equal(await routes(req, {}, "/api/assistant/queue", url), true);
    return sent.at(-1);
  };
  const file = () => readFile(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8").then((text) => JSON.parse(text));
  return { add, file };
}

test("the pre-fill keeps the body on one line and every repro step on its own", () => {
  const { bugPrefill } = page();
  const fields = bugPrefill(ENTRY);
  const lines = fields.detail.split("\n");
  assert.equal(lines[0], "first press saves; the second answers 404", "the body is one line");
  assert.equal(lines[1], "repro:", "the repro has its own heading");
  assert.deepEqual(lines.slice(2), ["1. open /settings", "2. press save", "3. press save again", "   -> 404"], "and every step keeps its own line and indentation");
  assert.ok(!fields.detail.includes(" ; "), "no step is joined to the next with a separator");
});

test("the queue's add route writes those lines back to the queue file, byte for byte", async (t) => {
  const { bugPrefill, bugPromoteBody } = page();
  const { add, file } = await panel(t);
  const fields = bugPrefill(ENTRY);
  const body = bugPromoteBody("demo-repo", ENTRY, { ...fields, assistant: "assistant-1", files: "" });
  const answer = await add(body);
  assert.equal(answer.status, 200, "the queue's own add route accepted the promote body");
  const written = (await file()).tasks.find((task) => Number(task.id) === Number(answer.payload.task.id));
  assert.ok(written, "the row is in the queue file");
  assert.equal(written.detail, fields.detail, "the detail the route stored is the detail the form carried, line for line");
  assert.equal(written.detail.split("\n").length, 6, "six lines: the body, the repro heading and its four steps");
});

test("the task card draws the detail with its lines kept", () => {
  const rule = /\.as-qpane \.as-task-more-body \.as-task-detail \{([^}]*)\}/.exec(css);
  assert.ok(rule, "the card's detail has its own rule");
  assert.match(rule[1], /white-space:\s*pre-line/, "and it keeps the detail's line breaks");
});
