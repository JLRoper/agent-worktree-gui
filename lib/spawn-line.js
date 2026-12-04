// ONE RAW SPAWN LINE, READ THE WAY THE HARVEST READS IT.
//
// The panel answers a SPAWN only after it is written: the line is parsed out of an assistant's reply
// (lib/assistant/actions.js `parseActions`), and a line the grammar cannot read is journalled as `unparsed` and
// dropped. A writer therefore cannot test the thing it is about to write, and every grammar slip is discovered after
// the fact (queue row 933: a night of lines refused for KIND, BUDGET, ROW and a KIND-less SPAWN IN).
//
// This module is the READ half of the dry run: it calls the harvest's own parser on the raw line and answers either
// the parsed action (handed to `spawnSpecFromAction`, the same mapping the harvest uses) or the refusal the harvest
// would record. It does not re-spell the grammar: `parseActions` is the only reader, so a shape added there is
// accepted here the same day, and a shape it rejects is rejected here with its own sentence.
//
// Read only and pure: a string in, an object out. Nothing here starts, writes or cuts anything.
import { parseActions, spawnShapeLine, spawnSpecFromAction } from "./assistant/actions.js";

/** The shape sentence a refused line is answered with - the parser's own table, via the preamble's builder. */
export const SPAWN_LINE_SHAPE = spawnShapeLine();

/** The remedy for a line the parser could not read: the shape, which is what a writer has to fix. */
export const SPAWN_LINE_REMEDY = `write the line in the grammar's order: ${SPAWN_LINE_SHAPE}`;

const clip = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * Read one raw SPAWN line exactly as the harvest would.
 *
 * @param {string} line the reply line, `SPAWN ... | ...` and nothing else
 * @returns {{ok:true, spec:object, action:object, line:object, others:number}
 *          |{ok:false, code:string, check:string, reason:string, remedy:string, line:object}}
 */
export function readSpawnLine(line) {
  const raw = String(line ?? "").trim();
  if (!raw) {
    return {
      ok: false,
      code: "line-empty",
      check: "line",
      reason: "the request carries no line: pass a SPAWN line in `line` and the dry run reads it as the harvest would",
      remedy: SPAWN_LINE_REMEDY,
      line: { raw: "", length: 0 },
    };
  }
  const parsed = parseActions(raw);
  if (parsed.spawn.length) {
    const action = parsed.spawn[0];
    return {
      ok: true,
      action,
      spec: spawnSpecFromAction(action),
      // The fields a writer reads back to see WHAT was understood - the target, the kind, the budget - without
      // parsing a sentence. The action is the harvest's own object; this is only the summary.
      line: {
        raw: clip(raw, 400),
        length: raw.length,
        form: action.existing ? "SPAWN IN" : action.from ? "SPAWN FROM" : "SPAWN",
        target: action.target,
        from: action.from || null,
        ephemeral: action.ephemeral === true,
        phrase: action.phrase || null,
        kind: action.kind || null,
        kindRaw: action.kindRaw || "",
        taskId: Number(action.taskId) > 0 ? Number(action.taskId) : null,
        rowId: Number(action.rowId) > 0 ? Number(action.rowId) : null,
        budget: Number(action.budget) > 0 ? Number(action.budget) : null,
        budgetRaw: action.budgetRaw || "",
        promptChars: String(action.prompt || "").length,
      },
      // A raw line is one line. Several SPAWN lines in the same text are read as several lines by the harvest, and
      // the dry run answers the first; the count is carried so a caller can say so rather than imply it checked all.
      others: parsed.spawn.length - 1,
    };
  }
  const unread = parsed.unparsed.find((u) => u.kind === "spawn") || null;
  if (unread) {
    return {
      ok: false,
      code: "spawn-unparsed",
      check: "line",
      // THE HARVEST'S OWN SENTENCE: `unparsed[].reason` is what the journal records for this line, so the dry run
      // and the journal cannot describe one refused line two ways.
      reason: unread.reason,
      remedy: SPAWN_LINE_REMEDY,
      line: { raw: clip(raw, 400), length: raw.length || unread.length },
    };
  }
  return {
    ok: false,
    code: "line-not-spawn",
    check: "line",
    reason: `this line is not a SPAWN line: \`${clip(raw, 120)}\` does not begin with the word SPAWN, so the harvest would not read it as one`,
    remedy: SPAWN_LINE_REMEDY,
    line: { raw: clip(raw, 400), length: raw.length },
  };
}
