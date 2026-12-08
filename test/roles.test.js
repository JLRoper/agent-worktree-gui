// A role is {id, name, description, charter}, and an assistant is a thread plus the role it runs.
//
// What this file is the contract for:
//
//   1. the seed — the panel's own `state/assistant-charter.md` copied verbatim to `data/roles/assistant-agent-manager.md`, so
//      seeding the Agent Manager role loses NOTHING of a charter a reader already wrote. Asserted by bytes: the
//      seeded charter is strictly equal to the file, and both sha256s are the same string;
//   2. the remit — the manager's one-line description names the end state it drives to (its landing: a commit on
//      the project's turnover branch when one is configured, or an approved PR when it has none) and each of the
//      five wakes it exists for (a settle, an EXITED run, a loop, a quiet agent, leftover work), because that line
//      is what the preamble carries on every turn;
//   3. the seam — each assistant's preamble is built from ITS OWN charter and ITS OWN rules. The item that asked
//      for roles says it plainly: Assistant #2's edit must not change one byte of what Assistant #1 is told;
//   4. the copies — an assistant made from a role gets the role's bytes as its own file, a fresh thread number, and
//      an empty rule list; editing one copy leaves the other alone;
//   5. the cap and #1's route — 20,000 characters on every copy, and the first assistant still writes the file and
//      answers `charterPayload()` the way it did before roles existed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { CHARTER_MAX_CHARS } from "../lib/charter.js";
import { ASSISTANT_AGENT_MANAGER_DESCRIPTION, RETIRED_AGENT_MANAGER_ID, ROLE_CHARTER_MAX_CHARS, assistantAgentManagerRole, roleMeta, writeRoleCharter } from "../lib/roles.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";

const SEED_URL = new URL("../data/roles/assistant-agent-manager.md", import.meta.url);
const sha = (text) => createHash("sha256").update(text).digest("hex");

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-roles-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const created = [];
  const logs = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      create: async (body) => {
        created.push(body);
        return { id: `job-${created.length}`, ...body };
      },
    },
    onLog: (m) => logs.push(m),
  });
  // THE TIMERS BEFORE THE DIRECTORY: a pending 400 ms persist recreates assistant.json mid-removal and Windows answers
  // ENOTEMPTY (measured 2026-12-08, two tests in one gate run).
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return {
    assistant,
    created,
    logs,
    dir,
    charter: path.join(dir, "assistant-charter.md"),
    rolesFile: path.join(dir, "roles.json"),
    assistantsFile: path.join(dir, "assistants.json"),
  };
}

test("the Agent Manager role is the panel's own charter, byte for byte", async (t) => {
  const { assistant, rolesFile } = await panel(t);
  const seed = await readFile(SEED_URL, "utf8");
  assert.equal(assistant.roles.length, 2, "both built-in roles are seeded");
  const [role] = assistant.roles;
  assert.equal(role.id, "assistant-agent-manager", "the id carries the assistant- prefix");
  assert.ok(
    !assistant.roles.some((r) => r.id === RETIRED_AGENT_MANAGER_ID),
    "the retired id is not seeded: the library a fresh panel starts with is the two built-ins, and nothing else",
  );
  assert.equal(role.name, "Agent Manager");
  assert.equal(role.charter, seed, "the seeded charter IS the repo's copy of the live file");
  assert.equal(sha(role.charter), sha(seed), "…and its sha256 is the same string");
  assert.ok(role.charter.includes("## Role and remit"), "the reader's own headings survive");
  assert.ok(role.charter.includes("## How to update this file"), "including the one that says how to edit it");
  assert.ok(role.charter.length <= ROLE_CHARTER_MAX_CHARS, `it fits the cap (${role.charter.length}/${ROLE_CHARTER_MAX_CHARS})`);
  // Seeded once on disk, and read back rather than regenerated: a second boot keeps whatever the reader wrote.
  const stored = JSON.parse(await readFile(rolesFile, "utf8"));
  assert.equal(stored.roles.length, 2);
  assert.equal(stored.roles[0].charter, seed);
  assert.ok(await stat(rolesFile));
});

test("the remit says what the manager drives to and what it wakes on", () => {
  assert.match(ASSISTANT_AGENT_MANAGER_DESCRIPTION, /drives every agent it starts to its landing/i, "the end state is the agent's landing, not a PR by definition");
  assert.match(ASSISTANT_AGENT_MANAGER_DESCRIPTION, /commit on the project's turnover branch when one is configured/i, "…a commit on the turnover branch when the project names one");
  assert.match(ASSISTANT_AGENT_MANAGER_DESCRIPTION, /approved PR when it has none/i, "…and an approved PR when it does not");
  for (const w of ["settle", "EXITED", "loop", "quiet", "leftover"]) {
    assert.ok(ASSISTANT_AGENT_MANAGER_DESCRIPTION.includes(w), `…and it names the ${w} wake`);
  }
  const meta = roleMeta(assistantAgentManagerRole({ charter: "x" }));
  assert.deepEqual(
    Object.keys(meta).sort(),
    ["cap", "chars", "description", "id", "name", "over", "updatedAt"],
    "the tab's view of a role never carries the text",
  );
  assert.equal(meta.chars, 1);
  assert.equal(meta.over, false);
});

test("a role's charter has the same cap and the same stale-save refusal as the file it came from", async (t) => {
  const { assistant, rolesFile } = await panel(t);
  const over = "x".repeat(ROLE_CHARTER_MAX_CHARS + 1);
  let code = null;
  try {
    // Through the same writer the route uses: lib/roles.js's `writeRoleCharter`.
    writeRoleCharter(rolesFile, assistant.roles, "assistant-agent-manager", over);
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "charter-too-long", "over the cap is refused with its own code");
  const stored = JSON.parse(await readFile(rolesFile, "utf8"));
  assert.equal(stored.roles[0].charter.length, (await readFile(SEED_URL, "utf8")).length, "and the file is untouched");

  const before = new Date(assistant.roles[0].updatedAt || 0).getTime();
  await new Promise((r) => setTimeout(r, 25));
  writeRoleCharter(rolesFile, assistant.roles, "assistant-agent-manager", "# rewritten\n");
  code = null;
  try {
    writeRoleCharter(rolesFile, assistant.roles, "assistant-agent-manager", "# stale\n", { expectMtime: before });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "charter-stale", "a save that read the older role is refused");
  assert.equal(JSON.parse(await readFile(rolesFile, "utf8")).roles[0].charter, "# rewritten\n", "and the newer text stands");
});

test("Assistant #1 keeps its thread, its file and its route; #2 gets a copy of its own", async (t) => {
  const { assistant, charter } = await panel(t);
  const seed = await readFile(SEED_URL, "utf8");
  assert.equal(assistant.assistants.length, 1);
  assert.equal(assistant.assistants[0].id, PRIMARY_ASSISTANT);
  assert.equal(assistant.threadOf(PRIMARY_ASSISTANT), ASSISTANT_THREAD, "#1's thread is the id the panel always used");
  assert.equal(assistant.charterPathOf(assistant.assistantRecord()), charter, "#1's charter is the panel's own file");

  // #1's route, unchanged: the same file, the same payload shape, the same cap.
  const payload = assistant.setCharter("# mine\n");
  assert.equal(await readFile(charter, "utf8"), "# mine\n");
  assert.equal(payload.chars, 7);
  assert.equal(payload.cap, CHARTER_MAX_CHARS);
  assert.equal(typeof payload.mtime, "number");

  const out = assistant.createAssistant({ roleId: "assistant-agent-manager" });
  assert.equal(out.created.id, "assistant-2");
  assert.equal(out.created.threadId, threadFor("assistant-2"));
  assert.equal(out.created.threadId, "panel-assistant-2");
  assert.notEqual(out.created.threadId, ASSISTANT_THREAD, "its own thread, not the first one's");
  assert.deepEqual(out.created.rules, [], "its own rules start empty");
  const copy = assistant.charterPathOf(assistant.assistantRecord("assistant-2"));
  assert.equal(await readFile(copy, "utf8"), seed, "its charter is the role's bytes");
  assert.notEqual(copy, charter, "in a file of its own");
  assert.equal(await readFile(charter, "utf8"), "# mine\n", "and #1's file was not touched by creating it");
});

test("each assistant's preamble carries only its own charter, so #2 cannot inherit #1's text", async (t) => {
  const { assistant } = await panel(t);
  assistant.setCharter("# #1\n\nFIRST-ONLY-TEXT\n");
  assistant.createAssistant({ roleId: "assistant-agent-manager" });

  const first = assistant.preamble(PRIMARY_ASSISTANT);
  assert.ok(first.includes("FIRST-ONLY-TEXT"), "#1's preamble carries its own text");
  assert.match(first, /Your role: Agent Manager — /, "and it names the role it runs");
  assert.match(first, /Charter — the long tier, read in full this turn \(role Agent Manager; /, "the briefing is labelled with the role");
  assert.ok(!assistant.preamble("assistant-2").includes("FIRST-ONLY-TEXT"), "#2 does not start with #1's memory");

  // The edit that the item is really about.
  assistant.setCharterFor("assistant-2", "SECOND-ONLY-TEXT\n");
  assert.ok(assistant.preamble("assistant-2").includes("SECOND-ONLY-TEXT"), "#2 sees its own edit");
  // #1's own bytes did not move, so its next turn is a MARKER — and the sha on it is #1's file, not #2's. That is the
  // ownership claim now: a withheld turn still names which copy is being withheld.
  const withheld = assistant.preamble(PRIMARY_ASSISTANT);
  assert.ok(!withheld.includes("SECOND-ONLY-TEXT"), "#1 does not");
  assert.match(withheld, /unchanged and withheld this turn/, "its unchanged charter is withheld, not re-sent");
  assert.ok(withheld.includes(`sha256:${sha("# #1\n\nFIRST-ONLY-TEXT\n").slice(0, 12)}`), "and the marker's sha is #1's own bytes");
  // A restarted session reads the copy whole again — which is where "it is still #1's text" is proved.
  assistant.charterSends.clear();
  assert.ok(assistant.preamble(PRIMARY_ASSISTANT).includes("FIRST-ONLY-TEXT"), "and a fresh session still reads its own");
  assert.match(assistant.preamble("assistant-2"), /You are Assistant #2,/, "a preamble says which assistant it is for");
});

test("a turn for #2 is created on #2's thread with #2's preamble", async (t) => {
  const { assistant, created } = await panel(t);
  assistant.setCharter("# #1\n\nFIRST-ONLY-TEXT\n");
  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  await assistant.say("what is going on?", { assistantId: "assistant-2" });
  await assistant.say("and for you?");
  assert.equal(created.length, 2);
  assert.equal(created[0].thread, "panel-assistant-2", "#2's turn runs on #2's thread");
  // The briefing is split in two: the constant standing half is the run's SYSTEM text, and the charter (which moves
  // on its resend) rides the turn's input. The claim this test makes is about WHOSE briefing it is, so it reads the
  // half each block is in.
  assert.ok(created[0].system.includes("You are Assistant #2,"), "with #2's briefing");
  assert.ok(!created[0].system.includes("FIRST-ONLY-TEXT"), "and not #1's charter");
  assert.ok(!created[0].preamble.includes("FIRST-ONLY-TEXT"), "nor in #2's turn text");
  assert.equal(created[0].assistant, true, "still marked as an assistant turn, so no rule judges it a worker");
  assert.equal(created[1].thread, ASSISTANT_THREAD, "the default is still Assistant #1");
  assert.ok(created[1].preamble.includes("FIRST-ONLY-TEXT"));
  assert.ok(assistant.isAssistantThread("panel-assistant-2") && assistant.isAssistantThread(ASSISTANT_THREAD));
  assert.ok(assistant.isOwnRun({ thread: "panel-assistant-2" }), "#2's run is the assistant's own, not a worker's");
  const digest = assistant.digest();
  assert.doesNotMatch(digest, /panel-assistant-2/, "and neither assistant's thread is listed as a worker");
});

test("rules belong to one assistant, and adopting a role replaces only that assistant's copy", async (t) => {
  const { assistant } = await panel(t);
  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  assistant.addRuleFor("assistant-2", "ask before writing");
  assert.equal(assistant.assistantRecord("assistant-2").rules.length, 1);
  assert.equal(assistant.rules.length, 0, "#1's rules were not touched");
  assert.ok(assistant.preamble("assistant-2").includes("ask before writing"));
  assert.ok(!assistant.preamble(PRIMARY_ASSISTANT).includes("ask before writing"));

  assistant.createRole({ name: "Reviewer", description: "reads PRs and says no", from: "assistant-agent-manager" });
  assert.equal(assistant.roles.length, 3);
  const picked = assistant.pickRole("assistant-2", "reviewer", { adopt: true });
  assert.equal(picked.role.id, "reviewer");
  assert.equal(picked.sameAsRole, true, "its charter is the role's text again");
  assert.match(picked.role.description, /reads PRs/);
  assert.ok(assistant.preamble("assistant-2").includes("Your role: Reviewer"), "#2's preamble follows the pick");
  assert.match(assistant.preamble(PRIMARY_ASSISTANT), /Your role: Agent Manager/, "#1 still runs the manager role");

  // A pick without `adopt` changes the title and leaves the text where the reader put it.
  assistant.setCharterFor("assistant-2", "# mine again\n");
  const again = assistant.pickRole("assistant-2", "assistant-agent-manager");
  assert.equal(again.role.id, "assistant-agent-manager");
  assert.equal(again.charter.text, "# mine again\n", "picking a role is not an overwrite");
});

test("the picker's charter read is the ROLE's own text, and never the assistant's copy", async (t) => {
  // The Role tab's box follows the picker now: picking a role loads THAT role's charter. The read is one role by
  // id, so two roles' 20 KB texts never ride in the pane's state, and reading one changes no assistant's copy —
  // Save is still the press that writes the copy.
  const { assistant } = await panel(t);
  assistant.setCharter("# assistant one\n");
  assistant.createRole({ name: "Reviewer", description: "reads PRs and says no", charter: "# reviewer charter\n\nREAD-IT\n" });
  const own = assistant.roleCharterPayload("reviewer");
  assert.equal(own.text, "# reviewer charter\n\nREAD-IT\n", "the role's own text, whole");
  assert.deepEqual([own.role.id, own.role.name, own.role.description], ["reviewer", "Reviewer", "reads PRs and says no"]);
  assert.equal(own.role.chars, own.text.length);
  assert.equal(own.cap, ROLE_CHARTER_MAX_CHARS, "the same cap every copy is judged by");
  assert.equal(assistant.charterPayloadFor(PRIMARY_ASSISTANT).text, "# assistant one\n", "the assistant's copy is untouched");
  assert.equal(assistant.rolePayload(PRIMARY_ASSISTANT).sameAsRole, false, "reading a role is not adopting it");

  // A role can hold a text an ASSISTANT's save would refuse (the store is written by the picker's copy too), and
  // the payload has to say so rather than leaving the tab to discover it at Save.
  assistant.createRole({ name: "Overlong", description: "past the line", charter: "x".repeat(CHARTER_MAX_CHARS + 1) });
  const over = assistant.roleCharterPayload("overlong");
  assert.equal(over.text.length, CHARTER_MAX_CHARS + 1, "the role's text is returned as it is stored");
  assert.equal(over.role.over, true, "…and its meta says it is over the cap");

  let code = null;
  try {
    assistant.roleCharterPayload("no-such-role");
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "role-unknown", "an unknown id is the route's 404, not an empty box");
});

test("the Role tab saves a role's own four fields in one write, and the two refusals are the role's own", async (t) => {
  // The missing half of the role library: a role could be read (GET /api/assistant/role/charter), created and
  // copied, but its OWN charter had no writer — Save wrote an assistant's copy. The tab is a role editor now, and
  // this is the store contract behind its one press: name, description, prompt and charter land together.
  const { assistant, rolesFile } = await panel(t);
  const first = assistant.roles.find((r) => r.id === "assistant-agent-manager");
  const readAt = new Date(first.updatedAt).getTime();
  const saved = assistant.saveRole({
    roleId: "assistant-agent-manager",
    name: "Manager Prime",
    description: "drives the board, and nothing else",
    prompt: "Be brief, and never approve your own work.",
    text: "# rewritten\n\nSAVED-ON-THE-ROLE\n",
    expectMtime: readAt,
  });
  assert.deepEqual([saved.role.id, saved.role.name, saved.role.description], ["assistant-agent-manager", "Manager Prime", "drives the board, and nothing else"]);
  assert.equal(saved.text, "# rewritten\n\nSAVED-ON-THE-ROLE\n", "the answer carries the role's own text");
  assert.equal(saved.prompt, "Be brief, and never approve your own work.");
  assert.equal(saved.cap, ROLE_CHARTER_MAX_CHARS);
  assert.equal(typeof saved.mtime, "number", "the answer carries the stamp the next save sends back");
  // ONE write: every field is in the same stored record, and the library's list follows the rename in the same answer.
  const stored = JSON.parse(await readFile(rolesFile, "utf8")).roles.find((r) => r.id === "assistant-agent-manager");
  assert.deepEqual(
    [stored.name, stored.description, stored.prompt, stored.charter],
    ["Manager Prime", "drives the board, and nothing else", "Be brief, and never approve your own work.", "# rewritten\n\nSAVED-ON-THE-ROLE\n"],
  );
  assert.equal(saved.roles.find((r) => r.id === "assistant-agent-manager").name, "Manager Prime", "the picker's label moves with the save");

  // A role needs a name: the pane refuses it before the request and the store refuses it behind that.
  let code = null;
  try {
    assistant.saveRole({ roleId: "assistant-agent-manager", name: "   ", text: "# x\n" });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "role-invalid");
  assert.equal(JSON.parse(await readFile(rolesFile, "utf8")).roles[0].name, "Manager Prime", "and nothing was written");

  // Over the cap is the SAME charter cap every copy has, refused whole.
  code = null;
  try {
    assistant.saveRole({ roleId: "assistant-agent-manager", name: "Manager Prime", text: "x".repeat(ROLE_CHARTER_MAX_CHARS + 1) });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "charter-too-long", "over the cap is the route's 413");
  assert.equal(JSON.parse(await readFile(rolesFile, "utf8")).roles[0].charter, "# rewritten\n\nSAVED-ON-THE-ROLE\n", "and the stored text stands");

  // A role that moved under the reader is refused rather than silently overwritten.
  code = null;
  try {
    assistant.saveRole({ roleId: "assistant-agent-manager", name: "Manager Prime", text: "# stale\n", expectMtime: readAt });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "charter-stale", "a save that read the older role is the route's 409");
  assert.equal(JSON.parse(await readFile(rolesFile, "utf8")).roles[0].charter, "# rewritten\n\nSAVED-ON-THE-ROLE\n", "and the newer text stands");

  code = null;
  try {
    assistant.saveRole({ roleId: "no-such-role", name: "x", text: "" });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "role-unknown", "an unknown id is the route's 404");
});

test("a role's prompt is what its turns begin with, and an assistant's own prompt wins over it", async (t) => {
  // The prompt moved onto the ROLE: the Role tab edits it for every assistant that runs the role, and the store
  // reads it when the assistant has no prompt of its own. An assistant's own file still wins — that is the
  // per-assistant override the profile route has always written.
  const { assistant } = await panel(t);
  assistant.createRole({ name: "Reviewer", description: "reads a diff", prompt: "Read the diff before you answer.", charter: "# reviewer\n" });
  assistant.pickRole(PRIMARY_ASSISTANT, "reviewer", { adopt: true });
  const briefing = assistant.preamble(PRIMARY_ASSISTANT);
  assert.match(briefing, /Your role's prompt \(saved with the Reviewer role/, "the role's prompt is announced as the role's");
  assert.ok(briefing.includes("Read the diff before you answer."), "and it rides in full");

  assistant.saveProfile(PRIMARY_ASSISTANT, { prompt: "MINE-ONLY" });
  const own = assistant.preamble(PRIMARY_ASSISTANT);
  assert.match(own, /Your default role prompt/, "the assistant's own prompt is still the default label");
  assert.ok(own.includes("MINE-ONLY"), "and it is what the turn runs on");
  assert.ok(!own.includes("Read the diff before you answer."), "the role's prompt is not repeated under it");

  // Clearing the role's prompt takes it out of the turn; a prompt-only save is a role save like any other.
  assistant.saveRole({ roleId: "reviewer", name: "Reviewer", description: "reads a diff", prompt: "", text: "# reviewer\n" });
  assistant.saveProfile(PRIMARY_ASSISTANT, { prompt: "" });
  assert.ok(!assistant.preamble(PRIMARY_ASSISTANT).includes("Your role's prompt"), "an empty role prompt adds nothing to the turn");
});

test("both built-in roles carry a ten-to-twenty-line operating contract inside the tier-1 seat", async (t) => {
  // The tier-1 seat is the every-turn contract: a fresh panel's role prompt must not be empty, because a contract
  // that only lives in the charter is withheld on nineteen turns out of twenty. The cap is the seat the design
  // budgets (section 3.2): a longer contract is a charter with a worse cadence.
  const { assistant } = await panel(t);
  for (const id of ["assistant-agent-manager", "assistant-director"]) {
    const role = assistant.roles.find((r) => r.id === id);
    assert.ok(role, `the ${id} role is seeded`);
    const lines = role.prompt.split("\n");
    assert.ok(lines.length >= 10 && lines.length <= 20, `${id} carries ten to twenty lines (${lines.length})`);
    assert.ok(role.prompt.length <= 1472, `${id} fits the 1,472-character tier-1 seat (${role.prompt.length})`);
    assert.doesNotMatch(role.prompt, /[\u2013\u2014]/, `${id} uses ASCII hyphens only`);
  }
  assert.ok(
    assistant.roles.find((r) => r.id === "assistant-director").prompt.includes("QUEUE <assistant> | "),
    "the Director's contract carries the two action lines it alone may use",
  );
  // #1 runs the manager role and has no prompt of its own, so the role's contract is what its turns begin with.
  const briefing = assistant.preamble(PRIMARY_ASSISTANT);
  assert.match(briefing, /Your role's prompt \(saved with the Agent Manager role/);
  assert.ok(briefing.includes("A reader-written rule is rewritten or merged, never dropped."));
});

test("both copies refuse a save over the 20,000-character cap", async (t) => {
  const { assistant } = await panel(t);
  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  for (const id of [PRIMARY_ASSISTANT, "assistant-2"]) {
    let code = null;
    try {
      assistant.setCharterFor(id, "x".repeat(CHARTER_MAX_CHARS + 1));
    } catch (e) {
      code = e.code;
    }
    assert.equal(code, "charter-too-long", `${id}: over the cap is a 413`);
    assert.ok(assistant.charterPayloadFor(id).chars < CHARTER_MAX_CHARS, `${id}: and nothing was written`);
  }
  assert.equal(assistant.setCharterFor("assistant-2", "y".repeat(CHARTER_MAX_CHARS)).chars, CHARTER_MAX_CHARS, "exactly the cap is allowed");
});

test("an assistant's charter meta names ITS file, so #2's row is not #1's", async (t) => {
  // The name this method shares with the helper it calls (`charterMetaFor` in charter-file.js) is exactly how a
  // per-assistant read turns into Assistant #1's row everywhere the float lists the assistants. Pinned here so the
  // collision cannot come back as a state payload whose #2 entry points at #1's path, size and age.
  const { assistant, charter } = await panel(t);
  assistant.setCharter("# #1\n");
  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  const copy2 = assistant.charterPathOf(assistant.assistantRecord("assistant-2"));
  const text2 = "# #2 only\n\nSECOND-ONLY-TEXT\n";
  assistant.setCharterFor("assistant-2", text2);

  const m1 = assistant.charterMetaFor("assistant-1");
  const m2 = assistant.charterMetaFor("assistant-2");
  const slash = (p) => p.replace(/\\/g, "/");
  assert.equal(m1.path, slash(charter));
  assert.equal(m2.path, slash(copy2), "the meta names #2's own file");
  assert.notEqual(m2.path, m1.path);
  assert.equal(m2.chars, (await readFile(copy2, "utf8")).length, "and sizes #2's own bytes");
  assert.notEqual(m2.chars, m1.chars, "#1's 5 chars are not #2's count");
  assert.equal(Object.hasOwn(m2, "text"), false, "the meta never carries the 20 KB body");

  const list = assistant.assistantList();
  assert.deepEqual(
    list.map((a) => a.charter.path),
    [slash(charter), slash(copy2)],
    "every row in the float's list points at its own charter",
  );
  assert.deepEqual(list.map((a) => a.charter.chars), [m1.chars, m2.chars]);
  assert.equal(assistant.charterPayloadFor("assistant-2").text, text2, "and the payload is #2's text");
});

test("Assistant #1's preamble carries its charter whole, and #2's edit does not touch its bytes", async (t) => {
  // Item 11 of this feature: the injected charter of the assistant the reader already has stays byte-identical to
  // `state/assistant-charter.md`. The file here is the repo's own seed (19,956 chars, under the 20,000 cap), which is
  // what a panel boots with; the point is that it arrives WHOLE and that a second assistant's save moves none of it.
  const { assistant, charter } = await panel(t);
  const seed = await readFile(SEED_URL, "utf8");
  const payload = assistant.setCharter(seed);
  assert.equal(payload.chars, seed.length, "#1's file holds the seed exactly");
  const before = sha(await readFile(charter, "utf8"));

  assistant.createAssistant({ roleId: "assistant-agent-manager" });
  const first = assistant.preamble(PRIMARY_ASSISTANT);
  assert.ok(first.includes(seed.trim()), `the whole file rides in the preamble (${seed.length} chars, unclipped)`);
  assert.match(first, /Charter — the long tier, read in full this turn \(role Agent Manager; /, "labelled with the role and the file");
  assert.ok(first.includes(seed.slice(0, 80)), "…from its first line");

  assistant.setCharterFor("assistant-2", "# only #2\n\nSECOND-ONLY-TEXT\n");
  assert.equal(sha(await readFile(charter, "utf8")), before, "#1's charter file is byte for byte what it was");
  // Turn 2 for #1 is a marker (its bytes did not move), and the sha it carries is the seed's: the same file, named,
  // without the 19,956 characters. A restarted session reads it whole again.
  const withheld = assistant.preamble(PRIMARY_ASSISTANT);
  assert.ok(withheld.includes(`sha256:${sha(seed).slice(0, 12)}`), "and #1 is still told the same file, by sha");
  assert.ok(!withheld.includes("SECOND-ONLY-TEXT"), "the second assistant's edit never reaches it");
  assert.ok(!withheld.includes(seed.trim()), "and the unchanged file is not repeated on the next turn");
  assistant.charterSends.clear();
  assert.ok(assistant.preamble(PRIMARY_ASSISTANT).includes(seed.trim()), "a fresh session is handed it whole again");
});
