// WHOSE CHARTER A SAVE REPLACES - row 1209.
//
// The defect this file is the contract for: `PUT /api/assistant/charter` took `text` and IGNORED `assistantId`, so
// it wrote Assistant #1's copy whatever the caller named. On 2026-12-18 a save meant for Assistant #3 landed on
// #1's charter and cost a restore. The writer that already knew how to aim (`Assistant.setCharterFor`) had the same
// wound from the other end: it resolved ids through `assistantRecord`, which falls back to #1, so even a typo was
// written to the primary instead of being refused.
//
// Four claims, each driven through the real route on a booted panel:
//
//   1. a PUT naming an assistant writes THAT file, says whose copy it wrote, and leaves every other assistant's
//      charter byte-identical;
//   2. a PUT naming an id the roster does not hold is a 404 that names the id, and writes nothing anywhere;
//   3. a PUT that names nobody is refused, listing the assistants, once there is more than one to choose between
//      (and still means #1 on a panel that holds only #1, so a legacy caller keeps working);
//   4. the pad route beside it answers the same way, because the two routes write the same kind of per-assistant
//      file.
//
// EVERY CASE RUNS ON A SANDBOX. `boot()` points the panel's job store at a throwaway directory and every other state
// file is derived from it (lib/paths.js `statePaths`), so the fixture assistants live under the sandbox's own state
// directory. No real assistant's charter is written, and the sandbox - fixture assistants included - is removed at
// the end of the file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { boot, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const slash = (p) => String(p || "").replace(/\\/g, "/");

/** sha256 of a file's bytes: the claim is about which bytes moved, not about which request answered 200. */
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Assistant #1's pad is the `notes` string in assistant.json, not a file of its own (lib/assistant.js). */
const padOfOne = (assistantFile) => {
  try {
    return String(JSON.parse(readFileSync(assistantFile, "utf8")).notes || "");
  } catch {
    return ""; // a store the panel has not written yet holds no pad at all
  }
};

/** The panel's store is written on its own clock, so a file read waits for the write instead of racing it. */
async function padLands(assistantFile, expected, ms = 4000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (padOfOne(assistantFile) === expected) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function putJson(base, route, body, token = null) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["x-panel-token"] = token;
  const r = await fetch(`${base}${route}`, { method: "PUT", headers, body: JSON.stringify(body ?? {}) });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON: the caller reads `text` */
  }
  return { status: r.status, json, text };
}

/**
 * A booted sandbox holding Assistant #1 and two fixture assistants made through the route the panel itself uses.
 * `state` is that sandbox's state directory; every path below it is a file this file may write.
 */
async function sandbox() {
  const panel = await boot({});
  const made = [];
  for (let i = 0; i < 2; i += 1) {
    const created = await post(panel.base, "/api/assistant/assistants", { body: { roleId: "assistant-agent-manager" } });
    assert.equal(created.status, 201, created.text.slice(0, 300));
    made.push(created.json.created.id);
  }
  const state = path.join(panel.dir, "logs");
  const charterOf = (id) => (id === PRIMARY_ASSISTANT ? path.join(state, "assistant-charter.md") : path.join(state, "assistants", id, "charter.md"));
  const padOf = (id) => (id === PRIMARY_ASSISTANT ? path.join(state, "assistant.json") : path.join(state, "assistants", id, "notes.md"));
  return { panel, state, ids: made, charterOf, padOf, assistantFile: path.join(state, "assistant.json") };
}

test("a PUT naming an assistant writes THAT copy, and every other charter is byte-identical", async (t) => {
  const { panel, ids, charterOf } = await sandbox();
  t.after(() => panel.stop());
  const [two, three] = ids;
  const target = charterOf(three);
  const oneBefore = sha(charterOf(PRIMARY_ASSISTANT));
  const twoBefore = sha(charterOf(two));

  const text = "# Assistant #3 only\n\nTHIRD-ONLY-TEXT\n";
  const saved = await putJson(panel.base, "/api/assistant/charter", { assistantId: three, text });
  assert.equal(saved.status, 200, saved.text.slice(0, 300));
  assert.equal(saved.json.charter.assistantId, three, "the answer says whose copy it wrote");
  assert.equal(slash(saved.json.charter.path), slash(target), "and names that assistant's own file");
  assert.equal(readFileSync(target, "utf8"), text, "the file on disk is exactly what the route was given");

  // The evidence the row asks for: two OTHER assistants' files, hashed before and after. The save above is the only
  // thing that happened between them.
  const oneAfter = sha(charterOf(PRIMARY_ASSISTANT));
  const twoAfter = sha(charterOf(two));
  console.log(`row-1209 assistant-1 charter before=${oneBefore} after=${oneAfter} path=${slash(charterOf(PRIMARY_ASSISTANT))}`);
  console.log(`row-1209 assistant-2 charter before=${twoBefore} after=${twoAfter} path=${slash(charterOf(two))}`);
  console.log(`row-1209 ${three} charter written=${sha(target)} path=${slash(target)}`);
  assert.equal(oneAfter, oneBefore, "Assistant #1's charter is byte-identical after a save aimed at another assistant");
  assert.equal(twoAfter, twoBefore, "and so is the other fixture assistant's");

  // A second save, for #2 this time, moves #2's file and still leaves #1's alone.
  const secondText = "# Assistant #2 only\n";
  const again = await putJson(panel.base, "/api/assistant/charter", { assistantId: two, text: secondText });
  assert.equal(again.status, 200, again.text.slice(0, 300));
  assert.equal(readFileSync(charterOf(two), "utf8"), secondText);
  assert.equal(sha(charterOf(PRIMARY_ASSISTANT)), oneBefore, "the primary is still untouched after the second save");
});

test("a save naming an assistant this panel does not hold is refused by name, and writes nothing", async (t) => {
  const { panel, ids, charterOf } = await sandbox();
  t.after(() => panel.stop());
  const oneBefore = sha(charterOf(PRIMARY_ASSISTANT));
  const twoBefore = sha(charterOf(ids[0]));

  const refused = await putJson(panel.base, "/api/assistant/charter", { assistantId: "assistant-9", text: "# ghost\n" });
  assert.equal(refused.status, 404, refused.text.slice(0, 300));
  assert.match(refused.json.error, /no such assistant: assistant-9/, "the refusal names the id it was given");
  assert.equal(sha(charterOf(PRIMARY_ASSISTANT)), oneBefore, "Assistant #1 was NOT written as a fallback");
  assert.equal(sha(charterOf(ids[0])), twoBefore, "and neither was the fixture assistant");

  // The writer itself answers the same way: this is the half that used to resolve through `assistantRecord`.
  const helper = await inProcess(t);
  const oneText = helper.assistant.charterPayloadFor(PRIMARY_ASSISTANT).text;
  assert.throws(
    () => helper.assistant.setCharterFor("assistant-9", "# ghost\n"),
    (e) => e.code === "assistant-unknown" && /no such assistant: assistant-9/.test(e.message),
    "setCharterFor refuses an unknown id with assistant-unknown",
  );
  assert.equal(helper.assistant.charterPayloadFor(PRIMARY_ASSISTANT).text, oneText, "and #1's copy is byte-identical");
});

test("a save that names nobody is refused once there is more than one assistant, and still means #1 alone", async (t) => {
  const { panel, ids, charterOf } = await sandbox();
  t.after(() => panel.stop());
  const oneBefore = sha(charterOf(PRIMARY_ASSISTANT));

  const refused = await putJson(panel.base, "/api/assistant/charter", { text: "# whose?\n" });
  assert.equal(refused.status, 400, refused.text.slice(0, 300));
  assert.match(refused.json.error, /must name whose copy it replaces/i, "the refusal says what the save has to do");
  assert.match(refused.json.error, new RegExp(PRIMARY_ASSISTANT), "and lists the assistants it could have meant");
  assert.match(refused.json.error, new RegExp(ids[0]), "every one of them");
  assert.equal(sha(charterOf(PRIMARY_ASSISTANT)), oneBefore, "nothing was written to the primary");

  // A panel holding only #1 keeps the old caller's meaning: no id is Assistant #1.
  const lone = await boot({});
  t.after(() => lone.stop());
  const loneState = path.join(lone.dir, "logs");
  const alone = await putJson(lone.base, "/api/assistant/charter", { text: "# only #1\n" });
  assert.equal(alone.status, 200, alone.text.slice(0, 300));
  assert.equal(alone.json.charter.assistantId, PRIMARY_ASSISTANT, "the answer names #1");
  assert.equal(readFileSync(path.join(loneState, "assistant-charter.md"), "utf8"), "# only #1\n", "and #1's file is what moved");
});

test("the pad route beside it aims at the named assistant exactly the same way", async (t) => {
  const { panel, ids, padOf, assistantFile } = await sandbox();
  t.after(() => panel.stop());
  const [two] = ids;
  // Give #1 a pad first, so the claim is about text that exists rather than about an empty field.
  const seeded = await post(panel.base, "/api/assistant/notes", { body: { assistantId: PRIMARY_ASSISTANT, text: "PRIMARY PAD" } });
  assert.equal(seeded.status, 200, seeded.text.slice(0, 300));
  assert.equal(await padLands(assistantFile, "PRIMARY PAD"), true, "the panel wrote #1's pad to its store");
  const onePadBefore = padOfOne(assistantFile);

  const saved = await post(panel.base, "/api/assistant/notes", { body: { assistantId: two, text: "PAD FOR #2" } });
  assert.equal(saved.status, 200, saved.text.slice(0, 300));
  assert.equal(saved.json.assistantId, two, "the answer says whose pad it wrote");
  assert.equal(readFileSync(padOf(two), "utf8"), "PAD FOR #2", "#2's own notes.md is the file that moved");
  assert.equal(padOfOne(assistantFile), onePadBefore, "Assistant #1's pad in assistant.json is unchanged");

  const ghost = await post(panel.base, "/api/assistant/notes", { body: { assistantId: "assistant-9", text: "ghost pad" } });
  assert.equal(ghost.status, 404, ghost.text.slice(0, 300));
  assert.match(ghost.json.error, /no such assistant: assistant-9/, "an unknown id is refused by name");
  assert.equal(padOfOne(assistantFile), onePadBefore, "and nothing was written to #1's pad");

  const unnamed = await post(panel.base, "/api/assistant/notes", { body: { text: "whose pad?" } });
  assert.equal(unnamed.status, 400, unnamed.text.slice(0, 300));
  assert.match(unnamed.json.error, /must name whose notes it replaces/i, "an id-less save names what it needs");
  assert.equal(padOfOne(assistantFile), onePadBefore, "still nothing written to #1's pad");
});

test("the fixture assistants live under the sandbox and leave nothing behind", async (t) => {
  const { panel, state, ids, charterOf, padOf } = await sandbox();
  for (const id of ids) {
    assert.ok(slash(charterOf(id)).startsWith(`${slash(state)}/`), `${id}'s charter is inside the sandbox state directory`);
    assert.ok(slash(padOf(id)).startsWith(`${slash(state)}/`), `${id}'s pad is inside the sandbox state directory`);
  }
  await panel.stop();
  for (const id of ids) {
    assert.equal(existsSync(charterOf(id)), false, `${id}'s charter went with the sandbox`);
    assert.equal(existsSync(path.dirname(padOf(id))), false, `${id}'s state directory went with the sandbox`);
  }
  assert.equal(existsSync(state), false, "the whole sandbox state directory is gone, so no fixture is left behind");
});

/** One Assistant over a temp directory, for the two refusals that live in the writer rather than the route. */
async function inProcess(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-charter-target-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }), stop: async () => ({ ok: true }) },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  t.after(() => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
  });
  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  return { assistant, dir };
}
