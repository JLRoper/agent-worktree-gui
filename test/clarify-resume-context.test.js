// What a LATE clarify answer carries (queue row 927): the card records the asking turn's context at ask time, and
// an answer that arrives after the run ended starts a turn that reads a bounded digest instead of a bare question.
//
// These are the pure tests. The delivery against a real Jobs store and a stub Runs API lives beside the reply path
// it proves (test/clarify-answer-reuse.test.js), where the ended card, the closed prompt and the new turn are real.
import assert from "node:assert/strict";
import test from "node:test";
import {
  RESUME_DIGEST_CAP,
  lateAnswerTurnText,
  normalizeResumeContext,
  resumeContextFor,
  resumeDigest,
  resumeEndingFor,
} from "../lib/clarify-answer.js";

const ASKING = {
  id: "a1b2c3d4",
  thread: "wtgui-late-answer-resumes",
  turn: 3,
  queueRow: 927,
  title: "A late clarify answer resumes the asking turn",
  prompt: "LANDING: land the explainer page\nsecond line of the brief",
  lines: [
    { kind: "tool", text: "clarify" },
    { kind: "text", text: "I will draft the page once you pick a direction." },
  ],
};

test("the context is captured from the live job at ask time", () => {
  const at = "2026-12-04T18:00:00.000Z";
  const ctx = resumeContextFor(ASKING, { at });
  assert.equal(ctx.thread, ASKING.thread);
  assert.equal(ctx.turnId, ASKING.id, "the asking turn's id is the fact a resume cannot be written without");
  assert.equal(ctx.turn, 3);
  assert.deepEqual(ctx.tasks, [{ id: 927, title: ASKING.title }], "the task row travels by id and title");
  assert.equal(ctx.brief, "LANDING: land the explainer page", "the row's brief line is the prompt's first line");
  assert.equal(ctx.intent, "I will draft the page once you pick a direction.", "the run's own last statement");
  assert.equal(ctx.askedAt, at);
  assert.equal(ctx.ended, null, "nothing has ended at ask time");

  // A job with no id cannot be resumed, and the capture says so rather than inventing a turn.
  assert.equal(resumeContextFor({ thread: "x", prompt: "y" }), null);
});

test("the digest carries the thread, the turn, the task row, the brief and the intent", () => {
  const ctx = resumeContextFor(ASKING, { at: "2026-12-04T18:00:00.000Z" });
  const d = resumeDigest(ctx);
  assert.equal(d.empty, false);
  assert.match(d.text, /thread: wtgui-late-answer-resumes/);
  assert.match(d.text, new RegExp(`asking turn: ${ASKING.id} \\(turn 3 of that thread\\)`));
  assert.match(d.text, /task: #927 A late clarify answer resumes the asking turn/);
  assert.match(d.text, /brief: LANDING: land the explainer page/);
  assert.match(d.text, /it was about to: I will draft the page once you pick a direction/);
  assert.equal(d.chars, d.text.length);
  assert.ok(d.chars <= RESUME_DIGEST_CAP);
  assert.deepEqual(d.dropped, [], "a short context loses nothing");
});

test("the ending is written at the close, with the reason and the run's last word", () => {
  const ended = resumeEndingFor(
    { status: "done", finalMessage: "I stopped before posting anything.", error: "" },
    { why: "timed out", at: "2026-12-04T18:05:00.000Z" },
  );
  assert.equal(ended.status, "done");
  assert.equal(ended.why, "timed out");
  assert.equal(ended.finalMessage, "I stopped before posting anything.");
  assert.equal(ended.at, "2026-12-04T18:05:00.000Z");

  const d = resumeDigest({ ...resumeContextFor(ASKING), ended });
  assert.match(d.text, /it ended: done, timed out/);
  assert.match(d.text, /final message: I stopped before posting anything/);
});

test("a digest over the cap is trimmed, and the tail names what it dropped", () => {
  // A realistic worst case after the per-field caps: five task rows with long titles, a long brief, a long intent
  // and a long final message. Normalized first, exactly as the card stores it.
  const ctx = normalizeResumeContext({
    thread: `wtgui-${"t".repeat(150)}`,
    turnId: `id-${"i".repeat(70)}`,
    turn: 9,
    tasks: Array.from({ length: 5 }, (_, i) => ({ id: 900 + i, title: `task ${i} ${"w".repeat(150)}` })),
    brief: `LANDING: ${"b".repeat(290)}`,
    intent: `it will ${"x".repeat(390)}`,
    askedAt: "2026-12-04T18:00:00.000Z",
    ended: {
      at: "2026-12-04T18:05:00.000Z",
      status: "done",
      why: "timed out",
      finalMessage: `the run said ${"f".repeat(3000)}`,
      error: null,
    },
  });
  const full = [ctx.thread, ctx.turnId, ctx.tasks, ctx.brief, ctx.intent, ctx.ended.finalMessage]
    .map((x) => (Array.isArray(x) ? x.map((t) => t.title).join("") : String(x || "")))
    .join("").length;
  assert.ok(full > RESUME_DIGEST_CAP, "the fixture is genuinely over the cap");

  const d = resumeDigest(ctx);
  assert.equal(d.empty, false);
  assert.ok(d.text.length <= RESUME_DIGEST_CAP, `the digest is capped: ${d.text.length} <= ${RESUME_DIGEST_CAP}`);
  assert.equal(d.chars, d.text.length);
  assert.ok(d.dropped.length > 0, "the cap dropped a section");
  assert.match(d.text, new RegExp(`digest trimmed to ${RESUME_DIGEST_CAP} characters: dropped `));
  assert.ok(
    d.dropped.some((x) => x.what === "the run's final message"),
    "the note names the long final message it dropped",
  );
  // The identity of the work is what survives longest, so the new turn can still find the thread and the task.
  assert.match(d.text, /thread: /);
  assert.match(d.text, /asking turn: /);
  assert.match(d.text, /task: #900/);
});

test("the late-answer prompt is the digest, then the question, then the answer", () => {
  const ctx = resumeContextFor(ASKING);
  const text = lateAnswerTurnText({ questionDone: { question: "Which direction?" } }, "the explainer page", ctx);
  const at = (needle) => text.indexOf(needle);
  assert.ok(at("resumes work an earlier run started") >= 0, "it says plainly that it is a resume");
  assert.ok(at("thread: ") < at("asking turn: "), "the thread comes before the turn");
  assert.ok(at("asking turn: ") < at("task: #927"), "the task follows the turn");
  assert.ok(at("task: #927") < at("question: Which direction?"), "the digest comes before the question");
  assert.ok(at("question: Which direction?") < at("answer: the explainer page"), "the question comes before the answer");
  assert.match(text, /Do not re-derive/);
  assert.ok(!/[\u2013\u2014]/.test(text), "no en or em dash in a prompt another agent reads");
});

test("a card whose context was never captured says so instead of implying a resume", () => {
  const text = lateAnswerTurnText({ questionDone: { question: "Post the comment?" } }, "yes", null);
  assert.match(text, /resumes work an earlier run started/);
  assert.match(text, /could not capture what that run was\s+working on/);
  assert.match(text, /not as a full\s+resume/);
  assert.ok(!/asking turn:/.test(text), "it does not invent a turn id");
  assert.match(text, /question: Post the comment\?/);
  assert.match(text, /answer: yes/);
});

test("normalizeResumeContext bounds every field it reads back from disk", () => {
  const ctx = normalizeResumeContext({
    thread: "t".repeat(500),
    turnId: "i".repeat(500),
    turn: "4",
    tasks: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, title: "w".repeat(500) })),
    brief: "b".repeat(500),
    intent: "x".repeat(500),
    askedAt: "not a date",
    ended: { status: "done", why: "timed out", finalMessage: "f".repeat(5000), error: "e".repeat(500) },
  });
  assert.ok(ctx.thread.length <= 160);
  assert.ok(ctx.turnId.length <= 80);
  assert.equal(ctx.turn, 4);
  assert.equal(ctx.tasks.length, 5, "the task list is bounded");
  assert.ok(ctx.tasks.every((t) => t.title.length <= 160));
  assert.ok(ctx.brief.length <= 300);
  assert.ok(ctx.intent.length <= 400);
  assert.equal(ctx.askedAt, null, "an unreadable date is null, never invented");
  assert.ok(ctx.ended.finalMessage.length <= 800);
  assert.ok(ctx.ended.error.length <= 300);
});
