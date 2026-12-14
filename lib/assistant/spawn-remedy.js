// THE REMEDY A REFUSED SPAWN LINE CARRIES: the line ITSELF, rewritten to what the cut would accept, from the same
// stores the cut reads.
//
// WHY THIS MODULE EXISTS (queue row 1051). A SPAWN line that the panel refuses used to leave its author two things:
// a journal line and a board card. The author reads neither on its next turn - it reads its PREAMBLE - so the lesson
// sat on a list the author never opened, and the same line shape came back a day later. The harvest now returns, per
// action line, either the accepted spec or a refusal record whose `remedyLine` is the line the author should have
// written, and the preamble prints it.
//
// THE LINE IS REBUILT FROM THE PARSED SPEC, NEVER BY STRING SURGERY ON THE ORIGINAL. The spec is what the cut reads
// (`spawnSpecFromAction`), so a line built back out of it is the grammar's own order by construction and cannot keep
// a misspelt marker the edit was meant to remove. The BRIEF IS COPIED BYTE FOR BYTE from the original line: a remedy
// that rewords the work is not a remedy, it is a second brief nobody asked for.
//
// WHAT CANNOT BE REWRITTEN IS SAID, NOT INVENTED. A cap, a lane held by a live tree, a landed container: the obstacle
// is the board's state, not the line, so `line` is null and `why` is the cut's own remedy sentence. Inventing a line
// there would promise a cut that would refuse again.
//
// Pure: every store read is handed in by the caller (lib/assistant.js `spawnRefusalRecord`), so the rules below are
// testable without a panel and a future reader can see exactly which facts a rewrite is allowed to use.

// A line as its machine half and its brief: the FIRST pipe is the grammar's field break, and the brief is everything
// after it (which may itself contain pipes, colons and anything else a person writes).
export function splitSpawnLine(raw) {
  const text = String(raw ?? "").trim();
  const pipe = text.indexOf("|");
  if (pipe < 0) return null;
  return { head: text.slice(0, pipe).trim(), brief: text.slice(pipe + 1) };
}

// One token of a head: a marker plus its value (`KIND turnover`), or a standalone word (`SPAWN`, `IN`, `#12`, a path).
export function spawnHeadTokens(head) {
  const words = String(head ?? "").trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i += 1) {
    const up = words[i].toUpperCase();
    if (/^(AS|KIND|BUDGET|ROW|FROM)$/.test(up) && i + 1 < words.length) {
      out.push({ raw: `${words[i]} ${words[i + 1]}`, key: up.toLowerCase(), value: words[i + 1] });
      i += 1;
    } else {
      out.push({ raw: words[i], key: null, value: null });
    }
  }
  return out;
}

// The tokens a head would have for a spec, in the grammar's order. `EPHEMERAL` first, then the phrase, the kind, the
// budget, the two row forms, the parent and the target - the order `spawnShapeLine` teaches and `readSpawnTarget`
// reads. A target carrying whitespace is quoted, because it is one path and the parser takes a quoted path whole.
export function spawnLineFromSpec(spec = {}, brief = "") {
  const out = ["SPAWN"];
  if (spec.ephemeral === true) out.push("EPHEMERAL");
  if (spec.phrase) out.push(`AS ${spec.phrase}`);
  if (spec.kind) out.push(`KIND ${spec.kind}`);
  if (Number(spec.budget) > 0) out.push(`BUDGET ${Number(spec.budget)}`);
  if (Number(spec.taskId) > 0) out.push(`#${Number(spec.taskId)}`);
  if (Number(spec.rowId) > 0) out.push(`ROW ${Number(spec.rowId)}`);
  if (spec.from && spec.existing !== true) out.push(`FROM ${spec.from}`);
  if (spec.existing === true) {
    const target = String(spec.target ?? "").trim();
    out.push(/\s/.test(target) ? `"${target}"` : target);
  } else {
    out.push(String(spec.target || spec.project || "").trim());
  }
  return `${out.filter((t) => String(t).trim()).join(" ")} |${brief ? ` ${brief.replace(/^\s+/, "")}` : ""}`;
}

// THE SENTENCE A REFUSAL CARRIES, from the record rather than from the caller's guess: the ONE wording the board
// card, the preamble and the repair wake print (queue row 1085 wires the third surface). Three surfaces composing
// the same sentence three ways is how a refusal came to read as a loss on one of them.
//
//   a LINE class refusal   the rewritten line, so the author can paste it back
//   a STATE class refusal  the cut's own remedy sentence, because no line works until the board moves
//   neither                the refusal's own reason, never an invented fix
export function spawnRemedySentence(record = null, refusal = {}) {
  const why = String(record?.why || refusal.remedy || refusal.reason || "the panel refused the line").trim();
  const line = String(record?.line || "").trim();
  const note = String(record?.note || "").trim();
  if (!line) return why;
  return `${why} - write instead: ${line}${note ? ` (${note})` : ""}`;
}

// The row kind a line should state, from the queue row it names. The panel never guesses a kind for a row that
// states none; it offers the word that is legal under every parent.
const safeKind = (row = null) => {
  const stated = String(row?.kind ?? "").trim().toLowerCase();
  return ["research", "implementation", "turnover"].includes(stated) ? stated : "research";
};

// THE REWRITE. One entry per refusal code, and the codes fall into two classes on purpose:
//
//   a LINE class   the line itself was wrong, so a rewritten line exists and the author can paste it back.
//   a STATE class  the board is in the way (a cap, a live run, a landed container), so no line works today and the
//                  remedy is the cut's own sentence saying what has to move first.
//
// @returns {{line:string|null, why:string, state:boolean, note:string}}
export function spawnRemedyFor({ rawLine = "", spec = {}, refusal = {}, row = null, project = null, stores = {} } = {}) {
  const code = String(refusal.code || "").trim();
  const parts = splitSpawnLine(rawLine || spec.raw || "");
  const brief = parts?.brief ?? "";
  const target = String(spec.target || spec.project || "").trim();
  const line = {
    ephemeral: spec.ephemeral === true,
    phrase: spec.phrase || null,
    kind: spec.kind || null,
    budget: Number(spec.budget) > 0 ? Number(spec.budget) : null,
    taskId: Number(spec.taskId) > 0 ? Number(spec.taskId) : null,
    rowId: Number(spec.rowId) > 0 ? Number(spec.rowId) : null,
    from: spec.from || null,
    target,
    existing: spec.existing === true,
  };
  const done = (why, note = "") => ({ line: spawnLineFromSpec(line, brief), why, state: false, note });
  const stuck = (why, note = "") => ({ line: null, why, state: true, note });
  const rowKind = row?.kind ? safeKind(row) : null;
  const turnoverBranch = String(stores.turnoverBranch || "").trim();

  switch (code) {
    case "kind-missing": {
      line.kind = rowKind || "research";
      return done(
        rowKind
          ? `KIND ${line.kind} - the word the row it answers is filed as`
          : `KIND ${line.kind} - every cutting line states one, and research is legal under any parent (write KIND turnover for the feature container)`,
      );
    }
    case "kind-unknown": {
      const said = String(spec.kindRaw || spec.kind || "").trim();
      line.kind = rowKind || "research";
      return done(`KIND ${line.kind} - the word that replaces ${said ? `\`${said}\`` : "the one that is not a kind"}`);
    }
    case "kind-mismatch":
    case "kind-unknown-row": {
      line.kind = rowKind || safeKind(row);
      return done(`KIND ${line.kind} - the kind the row it answers is filed as (the line and the row must state the same word)`);
    }
    case "kind-tree": {
      line.kind = String(stores.recordedKind || "").trim() || line.kind;
      return done(`KIND ${line.kind} - the kind the standing tree was cut with, which a SPAWN IN cannot change`);
    }
    case "implementation-at-root": {
      if (turnoverBranch) {
        line.from = turnoverBranch;
        return done(`SPAWN FROM ${turnoverBranch} KIND implementation - the container branch an implementation tree is cut from`);
      }
      line.kind = "turnover";
      return done("KIND turnover - a lone turnover container does the work and lands by pull request");
    }
    case "row-two-ids": {
      // One row: the LEADING id is the one that also files the campaign key, so it is the one kept. Said in the note,
      // because the author may have meant the ROW token instead.
      line.rowId = null;
      return done(`one row: the leading #${line.taskId}${storeNote(stores, line.taskId)}`, "drop the ROW token, or keep it and drop the leading id");
    }
    case "phrase-refused": {
      line.phrase = null;
      return done("drop `AS <phrase>` - the tree is then named from the row's own title (a phrase is one camelCase token, at most 40 characters)");
    }
    case "budget-not-positive": {
      line.budget = null;
      return done("drop `BUDGET <seconds>` - the row's budget, or the panel's default, then applies");
    }
    case "from-commit":
    case "from-missing": {
      const named = String(stores.branchContaining || "").trim();
      if (named) {
        line.from = named;
        return done(`SPAWN FROM ${named} - the branch the sha belongs to`);
      }
      if (turnoverBranch && line.kind === "implementation") {
        line.from = turnoverBranch;
        return done(`SPAWN FROM ${turnoverBranch} KIND implementation - the container branch a tree may be cut from`);
      }
      line.from = null;
      if (line.kind === "implementation" && line.existing !== true) {
        // Without a parent an implementation is refused at the root, so the line that works is the container's own.
        line.kind = "turnover";
        return done("drop `FROM` and write KIND turnover - a lone container does the work and lands by pull request");
      }
      return done("drop `FROM` - the cut then starts from the project's own base");
    }
    case "campaign-owned-row": {
      // The id files the cut under `task <assistant>#<id>`, and another project already owns that campaign. The ROW
      // token exists for exactly this: link the row and file under no campaign key.
      line.rowId = line.taskId;
      line.taskId = null;
      return done(`ROW ${line.rowId} in place of the leading id - it links the row and files the cut under no campaign key`);
    }
    case "task-foreign":
    case "row-other-assistant":
    case "task-foreign-assistant": {
      const ids = rowIds(stores);
      line.taskId = null;
      line.rowId = null;
      return done(
        "drop the row id - a row is read against the asking assistant's queue, so this line goes keyless and the row is linked by hand",
        ids.length ? `the id exists in more than one queue: ${ids.join(", ")}` : "",
      );
    }
    default:
      // A STATE refusal, or a code this build does not rewrite: the cut's own remedy sentence is the whole answer.
      return stuck(String(refusal.remedy || "").trim() || String(refusal.reason || "").trim() || "the panel refused the line");
  }
}

// Every qualified name a row id has on this board (`task <assistant>#<id>`), for the note a rewrite carries: an id
// that exists in two queues is never quoted bare, because the same number is two different rows.
function rowIds(stores = {}) {
  const list = Array.isArray(stores.rowQueues) ? stores.rowQueues : [];
  return list.map((entry) => `task ${entry.assistantId}#${entry.id}`).filter(Boolean);
}

function storeNote(stores = {}, id) {
  const qualified = rowIds(stores);
  return qualified.length > 1 && Number(id) > 0 ? ` (${qualified.join(", ")})` : "";
}
