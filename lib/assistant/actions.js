// The vocabulary the assistant acts with: the action-line grammar, written once.
//
// These prefixes are a contract with the model. It is told exactly which lines it may write at the end of a
// reply, and the panel reads them back here - so if the prompt is told a shape the parser does not accept,
// the action is silently dropped: no job, no alert, no journal line. That failure mode is why the prose and
// the parser live in one file and are edited together.
//
// A SPAWN line is the one kind where that silence cost real work (2026-11-28: two long SPAWN lines parsed to
// nothing the reader could see, and a third started a worker in a weeks-old dirty tree). So a SPAWN-looking
// line that this parser cannot read is returned in `unparsed`, with the line, its LENGTH and the reason, and
// `lib/assistant.js` journals it unconditionally - the command audit's knob does not gate it, because it
// defaults to off and a dropped command must not depend on a watchdog being switched on.
//
// `parseActions` is pure, and `actionGrammar` returns the prompt's own statement of the same shapes rather
// than a hand-written copy of it.

import { clip } from "./read.js";
import { NOTE_TEXT_CAP } from "./config.js";
import { parseTodoLines } from "../todos.js";
import { phraseRefusal } from "../tree-slug.js";
import { budgetRefusal, budgetSeconds } from "../run-budget.js";

// A SPAWN line may LEAD with the id of the queue row it is carrying out: `SPAWN #12 <project> | …`,
// `SPAWN IN #12 <directory> | …` (and `SPAWN #12 IN <directory> | …`, which reads the same way). The id is what
// lets the panel write that row at the moment it cuts the job instead of by a follow-up edit the assistant has to
// remember. Bare `12` is accepted beside `#12` for the same reason a hold accepts both: a model writes it either
// way, and an id that parses is an id that can be linked.
//
// THE QUALIFIED SPELLING IS ACCEPTED TOO - `task <assistant>#<id>` - because that is the name the panel itself
// writes everywhere a row id is quoted: the campaign key a cut files under (lib/project-turnover.js
// `turnoverRowKey`), the note beside a remedy, and the sentence that tells an author the id exists in two queues.
// Until the grammar read it, a line copying that spelling back was read as a PROJECT named
// `ROW assistant-3#1052 demo` and refused as `unknown project`, so two queues numbering independently could
// refuse a legal line. The assistant named in the id is carried on the parse (`taskAssistant`/`rowAssistant`) and
// resolved by the row check: the same queue answers normally, and another queue is refused by name - an id still
// names a row in the queue of the assistant carrying the line out, which is the reader's rule and is not loosened
// here, only made reachable from the spelling the panel prints.
const SPAWN_TASK_REF = /^(?:task\s+)?(?:(?!IN\b|FROM\b|ROW\b|KIND\b|AS\b|BUDGET\b|EPHEMERAL\b)([A-Za-z][A-Za-z0-9._-]*)\s*#\s*)?#?(\d+)(?=\s|$)/;

// `ROW <id>` names the queue row this line ANSWERS, without using the id as the campaign key (queue row 891). A
// keyless cut has no id, so a row whose work the line is doing stayed queued with no thread while its run was
// live; the token links that row at the cut - the same write an id-carrying SPAWN makes - and leaves the cut
// keyless, because `task <assistant>#<id>` may already be a campaign another project files (measured 2026-12-03: rows
// 880, 886 and 887 were each cut keyless for exactly that reason and each had to be linked by hand).
//
// The id is READ against the asking assistant's queue only, exactly like the leading id form, and a line naming
// both (`SPAWN #12 ROW 34`) is two rows - the cut refuses it by name rather than choosing one. The qualified
// spelling (`ROW task assistant-3#12`, `ROW assistant-3#12`) is read here as well, for the reason above.
const SPAWN_ROW_REF = /^ROW\s+(?:task\s+)?(?:([A-Za-z][A-Za-z0-9._-]*)\s*#\s*)?#?(\d+)(?=\s|$)\s*/i;

// The three separators a model writes after RULE (and CHARTER). They are stripped by CODE rather than by the
// pattern, because `(?:[separator]\s*)?(.+)$` backtracks: `RULE:` then takes the colon as the text. Written as
// escapes so the file itself carries no long dash.
const RULE_SEPARATOR = /^[:\u2013\u2014-]\s*/;
// A body that is nothing but separator characters names no text either (`RULE: :`).
const RULE_SEPARATOR_ONLY = /^[:\u2013\u2014-]+$/;

// A SPAWN line carries a BRIEF, and the brief is the worker's whole job: clipping it at 2,000 characters silently
// threw away the acceptance half of every long line the reader wrote (measured: the 2,987-character #396 line came
// back as a 2,000-character prompt ending in an ellipsis). The cap stays as a guard against a runaway line, but it is
// high enough that a real brief fits, and a line that does hit it says so on the action (`promptClipped`) instead of
// losing its tail without a word.
export const SPAWN_PROMPT_CAP = 20_000;

// A line that MEANT to be a SPAWN: the vocabulary's own word, whatever follows it. Every one of these leaves a
// record now, parsed or not (see `parseActions`' `unparsed` and lib/assistant.js `journalSpawnIntake`), because the
// failure that started this was a SPAWN line with no job, no refusal and no journal line.
const SPAWN_ATTEMPT = /^\s*SPAWN\b/i;

// Why a SPAWN-looking line could not be read, in the line's own terms. The grammar needs both sides of ONE pipe, so
// these four are the whole set.
function spawnLineReason(text) {
  const body = String(text ?? "").replace(/^\s*SPAWN\b\s*/i, "");
  const shape = "the shape is `SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [BUDGET <seconds>] [<task id>] [ROW <row id>] [FROM <ref>] <project> | <what the worker should do>`";
  if (!body) return `the line names nothing: ${shape}`;
  if (!body.includes("|")) return `the line has no pipe: ${shape}`;
  const cut = body.indexOf("|");
  if (!body.slice(0, cut).trim()) return "the line names no project or tree before the pipe";
  if (!body.slice(cut + 1).trim()) return "the line carries no brief after the pipe";
  return "the line did not match the SPAWN grammar";
}

// Split the part of a SPAWN line before its pipe into the target and, when it leads, the task id. The id may lead
// the whole target (`SPAWN #12 IN <dir>`) or follow the marker (`SPAWN IN #12 <dir>`): both say "this line is the
// row", and a parser that accepted one and silently kept the other as part of the directory would cut a tree in a
// path named "#12". A quote pair around the target is stripped exactly where it always was.
//
// `FROM <ref>` is the parent the new tree is cut from (`SPAWN FROM wtgui/roll-up <project>`, and the id may lead it
// either way). The ref is ONE token: git branch names carry `/` but never a space, so the field break is the first
// space after it and the rest is the project as before. `AS <phrase>` may sit on either side of the ref - the grammar
// offers it before `FROM`, and a model writing it after means the same cut. `FROM` and `IN` are opposites - one cuts a
// tree, the other starts in one that stands - so a line carrying both is left for the resolver to refuse by name
// rather than half-read here.
// `EPHEMERAL` is the smallest marker the grammar has for a run that leaves nothing behind (queue row 783): a short
// landing run, whose record is the branch, the PR and the card, not the session. ONE bare word directly after SPAWN
// and before everything else - `SPAWN EPHEMERAL <project> | …`, `SPAWN EPHEMERAL #12 <project> | …` - so a target
// that starts with a path or a project name parses exactly as it always did.
const SPAWN_EPHEMERAL = /^EPHEMERAL\b\s*/i;

// WHAT ENDS AN `IN` TREE PATH. The tree is one path; the markers that follow it are the LINE's, not part of the
// directory. On 2.17.2 `SPAWN IN <path> KIND turnover` parsed to a target of `<path> KIND turnover`, because the IN
// branch took the whole remainder as the directory - 11 of the 58 measured refusals were this one shape. The path
// ends at the first whitespace followed by a marker word or a row id, and the tail is read by the same marker loop
// as every other position. A QUOTED path is taken whole, so a directory with a space in it still parses.
const SPAWN_IN_TARGET_STOP = /\s+(?=(?:KIND|BUDGET|ROW|AS|FROM|EPHEMERAL)\b|#?\d+(?=\s|$))/i;


// `AS <phrase>` names the tree, and it is the ONE part of a name a person decides: one camelCase token, lower-case
// first letter, letters and digits only, at most 40 characters (lib/tree-slug.js `phraseRefusal` is the rule and the
// sentence). The marker is read in the two places a model writes it - directly after SPAWN/EPHEMERAL, and directly
// after a leading task id (`SPAWN #12 AS <phrase> <project> | …`) - because a line whose phrase was read as part of
// the project name would cut a tree in a directory nobody can spell. A MALFORMED phrase refuses the whole line by
// name: a phrase silently dropped is a tree named after a brief again, which is the defect this marker exists for.
const SPAWN_AS = /^AS\s+(\S+)\s*/i;

// `KIND research|implementation|turnover` is the one fact the cut no longer derives: the word is STATED on the line,
// wherever the model puts it among the markers (`SPAWN KIND turnover AS x demo | …`, `SPAWN FROM main KIND research
// demo | …`). The token is READ here and VALIDATED by the spawner (lib/branch-kind.js `kindMissingRefusal` /
// `kindUnknownRefusal`), so a line that names no KIND still parses as a SPAWN and is refused by name on the card
// instead of disappearing into the unparsed count. An unknown word is carried through raw for the same reason: the
// refusal has to quote what the line said.
const SPAWN_KIND = /^KIND\s+(\S+)\s*/i;

// `BUDGET <seconds>` is the run's wall-clock budget, stated on the line (queue row 915): the same field a queue row
// carries, so a brief written for a long build says so instead of dying at the panel's 1800 s default. The token is
// read wherever a marker may sit, carried raw for a refusal that has to quote what the line said, and validated by
// lib/run-budget.js - the ONE rule the row's own edit door uses.
const SPAWN_BUDGET = /^BUDGET\s+(\S+)\s*/i;

// THE TOKEN ORDER, AS DATA. The preamble has to teach the exact order of the slots on a SPAWN line, and it must be
// the order this parser reads - a grammar recalled from memory is a grammar applied from memory (queue row 933: a
// night of lines refused for KIND, BUDGET and ROW in the wrong place). So the slots are ONE table and the prompt's
// shape line is BUILT from it (`spawnShapeLine`), never typed a second time: the sentence the model is told and the
// loop below that consumes the tokens cannot drift, because they are the same list.
//
// `token` is what the preamble prints, in brackets. `read` names the helper that consumes it, so a slot added to the
// table without a reader is visible on the same line rather than in a refused SPAWN a week later.
export const SPAWN_TOKEN_ORDER = Object.freeze([
  { token: "EPHEMERAL", read: "SPAWN_EPHEMERAL", what: "one bare word directly after SPAWN; the run leaves no session behind" },
  { token: "AS <phrase>", read: "SPAWN_AS", what: "one camelCase token that names the tree" },
  { token: "KIND <kind>", read: "SPAWN_KIND", what: "required: research, implementation or turnover" },
  { token: "BUDGET <seconds>", read: "SPAWN_BUDGET", what: "the run's wall-clock budget in whole seconds" },
  { token: "<task id>", read: "SPAWN_TASK_REF", what: "the queue row this line carries, with or without a leading #" },
  { token: "ROW <row id>", read: "SPAWN_ROW_REF", what: "the queue row this line LINKS without filing the cut under it; `ROW <assistant>#<id>` says which queue the number belongs to" },
]);

// The prompt's own statement of the slot order: the slots from the table above, then the target and the pipe. The
// FROM and IN forms are said on the same line, because they go where the project name goes rather than after it.
export function spawnShapeLine() {
  const slots = SPAWN_TOKEN_ORDER.map((t) => `[${t.token}]`).join(" ");
  return (
    `SPAWN ${slots} <project name> | <what the worker should do>     ` +
    "(FROM <parent ref> goes where the project name goes, to cut the new tree from that ref; IN <tree> goes there to start in a tree that already stands; the slots stay in this order on either form)"
  );
}

function readSpawnTarget(raw) {
  let rest = String(raw ?? "").trim().replace(/^["']|["']$/g, "");
  let ephemeral = false;
  const eph = SPAWN_EPHEMERAL.exec(rest);
  if (eph) {
    ephemeral = true;
    rest = rest.slice(eph[0].length).trim();
  }
  let phrase = null;
  let phraseError = "";
  let kind = null;
  let kindRaw = "";
  let budget = null;
  let budgetRaw = "";
  let budgetError = "";
  let rowId = null;
  // The assistant a QUALIFIED id names (`task assistant-3#12`, `ROW assistant-3#12`), lower-cased, or null when
  // the line wrote a bare id. It is the line's own claim about WHICH queue the number belongs to; the row check
  // answers it (the same queue is the row, another queue is refused by name).
  let rowAssistant = null;
  let taskAssistant = null;
  // The token is consumed even when it is a word the cut does not know: the line is going to be refused anyway, and
  // re-reading around it would turn `KIND impl` into a project named `impl`.
  const readKind = () => {
    const m = SPAWN_KIND.exec(rest);
    if (!m) return false;
    kindRaw = m[1].replace(/^["']|["']$/g, "");
    kind = kindRaw.toLowerCase();
    rest = rest.slice(m[0].length).trim();
    return true;
  };
  // The token is consumed even when it is refused: the line is going to be refused anyway, and re-reading around it
  // would turn `AS bad-phrase` into a project named `bad-phrase`.
  const readAs = () => {
    const m = SPAWN_AS.exec(rest);
    if (!m) return false;
    const token = m[1].replace(/^["']|["']$/g, "");
    const why = phraseRefusal(token);
    if (why) phraseError = why;
    else phrase = token;
    rest = rest.slice(m[0].length).trim();
    return true;
  };
  // `BUDGET <seconds>` is a marker like KIND, AS and ROW (queue row 915): read wherever the model puts it, because a
  // line that nests its markers in a different order is still the line the model meant. The token is consumed even
  // when the number is refused, for the same reason KIND's is: re-reading around `BUDGET 0` would turn `0` into a
  // project named `0`. The first token wins, and the raw word rides along so the refusal quotes what the line said.
  const readBudget = () => {
    const m = SPAWN_BUDGET.exec(rest);
    if (!m) return false;
    if (!budgetRaw) {
      budgetRaw = m[1].replace(/^["']|["']$/g, "");
      budget = budgetSeconds(budgetRaw);
      if (budget === null) budgetError = budgetRefusal(budgetRaw);
    }
    rest = rest.slice(m[0].length).trim();
    return true;
  };
  // `ROW <id>` is a marker like KIND and AS, so it is read wherever a model puts it: before the id, after it, on
  // either side of a FROM ref, and after IN. The id it names is the ROW, never the campaign key (the caller keeps
  // the two apart). A second ROW in one line keeps the first: the line is contradictory and the cut refuses it.
  const readRow = () => {
    const m = SPAWN_ROW_REF.exec(rest);
    if (!m) return false;
    if (rowId === null) {
      rowId = Number(m[2]);
      rowAssistant = m[1] ? String(m[1]).toLowerCase() : null;
    }
    rest = rest.slice(m[0].length).trim();
    return true;
  };
  // The markers may interleave (`KIND research AS x ROW 891`, `ROW 891 KIND research`), so one loop reads them in
  // whatever order the line wrote them. Each helper returns false when its token is not next, so the loop ends.
  //
  // `AS <phrase> KIND <kind>` is the order the grammar PRINTS, and it is the one that used to fail: the parser read
  // KIND once at the head of the line and again only inside the task-id branch, so the phrase was consumed, the word
  // after it was never looked for, and a line that stated its kind was refused as stating none (measured on the live
  // panel at 1.216.1, queue row 894: `SPAWN AS spawnRowTokenR2 KIND turnover FROM origin/main #891 ...`). The loop is
  // what reads KIND after any marker has been consumed; a rewrite that goes back to named calls per position brings
  // that refusal back, which is why test/spawn-kind.test.js pins the exact refused shape.
  const readMarkers = () => {
    for (let moved = true; moved; ) {
      moved = readKind() || readAs() || readBudget() || readRow();
    }
  };
  readMarkers();
  let taskId = null;
  const lead = SPAWN_TASK_REF.exec(rest);
  if (lead) {
    taskId = Number(lead[2]);
    taskAssistant = lead[1] ? String(lead[1]).toLowerCase() : null;
    rest = rest.slice(lead[0].length).trim();
    readMarkers();
  }
  let existing = false;
  let from = null;
  let inTarget = null;
  const fromMatch = /^FROM\s+(\S+)\s+(.+)$/i.exec(rest);
  if (fromMatch && !/^IN\b/i.test(fromMatch[2])) {
    from = fromMatch[1].trim().replace(/^["']|["']$/g, "");
    rest = fromMatch[2].trim();
    // `AS <phrase>` may also FOLLOW the ref (`SPAWN FROM <ref> AS <phrase> #12 <project>`), which is how a model
    // writes it if it thinks of the parent first. Left in `rest`, the phrase is not a stray word - it becomes part of
    // the PROJECT's name and the line is refused as `unknown project: AS <phrase> #12 <project>` AFTER the parser has
    // counted it as a line that read. Read it here too before the id, the same order the grammar allows.
    readMarkers();
    if (taskId === null) {
      const after = SPAWN_TASK_REF.exec(rest);
      if (after) {
        taskId = Number(after[2]);
        taskAssistant = after[1] ? String(after[1]).toLowerCase() : null;
        rest = rest.slice(after[0].length).trim();
        readMarkers();
      }
    }
  }
  const inside = /^IN\s+(.+)$/i.exec(rest);
  if (inside) {
    existing = true;
    from = null;
    rest = inside[1].trim();
    // `IN EPHEMERAL <path>` is the same shape-written-wrong the EPHEMERAL marker has always had: read the word and
    // set the flag rather than letting it become the directory's first segment.
    const ephIn = SPAWN_EPHEMERAL.exec(rest);
    if (ephIn) {
      ephemeral = true;
      rest = rest.slice(ephIn[0].length).trim();
    }
    // THE TREE PATH IS THE PATH, AND THE MARKERS ARE THE LINE'S (queue row 1051). On 2.17.2 the whole remainder was
    // taken as the directory, so `SPAWN IN <path> KIND turnover` answered `existing: true` with a target of
    // `<path> KIND turnover` and the cut failed a beat later as a missing tree - 11 of 58 measured refusals. The
    // markers are read on BOTH sides of the path now, because a model writes `IN KIND turnover <path>` as readily as
    // `IN <path> KIND turnover`, and the id may lead the remainder as it always could.
    readMarkers();
    if (taskId === null) {
      const after = SPAWN_TASK_REF.exec(rest);
      if (after) {
        taskId = Number(after[2]);
        taskAssistant = after[1] ? String(after[1]).toLowerCase() : null;
        rest = rest.slice(after[0].length).trim();
        readMarkers();
      }
    }
    const quoted = /^(["'])(.+?)\1(?=\s|$)/.exec(rest);
    if (quoted) {
      inTarget = quoted[2];
      rest = rest.slice(quoted[0].length).trim();
    } else {
      const stop = rest.search(SPAWN_IN_TARGET_STOP);
      if (stop > 0) {
        inTarget = rest.slice(0, stop).trim().replace(/^["']|["']$/g, "");
        rest = rest.slice(stop).trim();
      } else {
        inTarget = rest.replace(/^["']|["']$/g, "");
        rest = "";
      }
    }
    // The tail: a second id is the line's mistake and the row rule refuses it; the markers are read as everywhere.
    if (taskId === null) {
      const after = SPAWN_TASK_REF.exec(rest);
      if (after) {
        taskId = Number(after[2]);
        taskAssistant = after[1] ? String(after[1]).toLowerCase() : null;
        rest = rest.slice(after[0].length).trim();
      }
    }
    readMarkers();
    // `IN <path> FROM <ref>` is the contradiction the cut refuses by name (`from-in`): read it here rather than
    // dropping it into the tail, so a dry run and the cut still answer the same sentence.
    const trailingFrom = /^FROM\s+(\S+)/i.exec(rest);
    if (trailingFrom) from = trailingFrom[1].trim().replace(/^["']|["']$/g, "");
    if (/^EPHEMERAL\b/i.test(rest) || /\sEPHEMERAL\b/i.test(String(inside[1]))) ephemeral = true;
  }
  return { target: inTarget !== null ? inTarget : rest, existing, taskId, taskAssistant, rowId, rowAssistant, from, ephemeral, phrase, phraseError, kind, kindRaw, budget, budgetRaw, budgetError };
}

// THE QUEUE ROWS A RUN'S PROMPT NAMES AS ITS OWN (queue row 926). A prompt is prose, and prose is not an identity: a
// sweep turn that lists forty rows names forty ids and claims none of them (queue row 866). A SPAWN LINE is different -
// it is the grammar's own claim about the future, and a line that names a row is a cut for that row - so a reader that
// has a live run's prompt and no other linkage can ask this and match only what a SPAWN line carried out. Both forms
// count, because both are the same claim: the leading task id (`SPAWN #12 ...`) and the ROW token (`SPAWN ROW 12 ...`).
// Pure: text in, ids out.
export function spawnLineRowIds(text) {
  const out = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    const sp = /^\s*SPAWN\s+(.+?)\s*\|\s*(.+)$/i.exec(line);
    if (!sp) continue;
    const target = readSpawnTarget(sp[1]);
    const id = Number(target.rowId) > 0 ? Number(target.rowId) : Number(target.taskId) > 0 ? Number(target.taskId) : null;
    if (id) out.add(id);
  }
  return [...out];
}

// THE SPEC A PARSED SPAWN BECOMES, written once. `parseActions` produces the action; the harvest turns it into the
// spec `startSpawn` cuts from, and the dry run (POST /api/assistant/spawn-check {line}) must check the SAME spec or it
// could answer ok for a field the cut reads differently. Explicit fields rather than a spread, because a spread is
// exactly how a new action field would reach the cut without reaching the dry run.
export function spawnSpecFromAction(action = {}) {
  return {
    target: action.target,
    existing: action.existing === true,
    prompt: action.prompt,
    promptClipped: action.promptClipped === true,
    lineLength: action.lineLength,
    taskId: action.taskId,
    // The assistant a QUALIFIED id named (`task assistant-3#12`): carried to the row check, which answers the
    // same queue normally and another queue by name. Null for a bare id, which is resolved against the author's.
    taskAssistant: action.taskAssistant || null,
    rowId: action.rowId,
    rowAssistant: action.rowAssistant || null,
    from: action.from,
    ephemeral: action.ephemeral === true,
    phrase: action.phrase,
    kind: action.kind,
    kindRaw: action.kindRaw,
    budget: action.budget,
    budgetRaw: action.budgetRaw,
    budgetError: action.budgetError,
  };
}

// Lines the assistant writes at the end of its reply are how it acts on the board. It has no tool for
// this: the panel reads these prefixes and does the rest, so what it can do is exactly what is
// written down here.
export function parseActions(text) {
  const out = { to: [], steer: [], watch: [], note: [], initiativeNote: [], spawn: [], rule: [], charter: [], restart: [], todo: [], queue: [], message: [], answer: [], unparsed: [] };
  // The worktree a TODO line belongs to when it does not name one itself: the tree of the SPAWN line ABOVE it, which
  // is how the assistant seeds a card's acceptance items ("SPAWN IN <tree> | <brief>" then one TODO per item). Read
  // in line order, because that is the only order the reply has.
  let lastSpawn = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const to = /^\s*TO\s+([A-Za-z0-9._:-]+)\s*:\s*(.+)$/.exec(line);
    if (to) {
      out.to.push({ thread: to[1], text: clip(to[2], 2000) });
      continue;
    }
    // STEER <thread>: <the correction for the run that thread is carrying> (queue row 1332). Read HERE, directly
    // after TO, because the two are the same sentence with different addressees: a TO is a NEW turn on a thread, and a
    // STEER is the turn already in flight. Its thread field is resolved to a LIVE job and then to that job's runId
    // (lib/assistant/steer.js), so the line cannot reach a door that starts a second run - which is the whole defect
    // this marker exists to close. It is refused by name when the thread has no live run, and the refusal names the
    // remedy on the line itself.
    const steer = /^\s*STEER\s+([A-Za-z0-9._:-]+)\s*:\s*(.+)$/.exec(line);
    if (steer) {
      out.steer.push({ thread: steer[1], text: clip(steer[2], 2000) });
      continue;
    }
    // QUEUE <assistant> | <a row to file in that assistant's queue> — the Assistant Director's first power. The
    // assistant may be named by id (`assistant-2`), by number (`#2` or `2`) or by its record name; the resolver is
    // `Assistant.assistantRef`, and an id it cannot place is a refusal rather than a guess. The pipe is the field
    // break for the same reason SPAWN uses one: the text may contain anything, including a colon.
    const q = /^\s*QUEUE\s+(.+?)\s*\|\s*(.+)$/i.exec(line);
    if (q) {
      out.queue.push({ assistant: clip(q[1].trim(), 80), text: clip(q[2], 2000) });
      continue;
    }
    // MESSAGE <assistant> | <what that assistant needs to know> — the Director's second power: a turn on that
    // assistant's own thread. `TO` names a WORKER thread and is delivered to it; a TO aimed at an assistant's own
    // thread is carried through the same say door rather than refused (lib/assistant/apply.js), so the two can name
    // one thread.
    const msg = /^\s*MESSAGE\s+(.+?)\s*\|\s*(.+)$/i.exec(line);
    if (msg) {
      out.message.push({ assistant: clip(msg[1].trim(), 80), text: clip(msg[2], 2000) });
      continue;
    }
    // ANSWER <card id> | <one offered label as written, or your own words> - the owner's answer to a clarify card the
    // reader handed it. The card id is the panel's own job id, and the carrying loop refuses a card the turn's
    // assistant was not handed (lib/assistant/apply.js), so the line cannot answer a question that was never asked of
    // it. One pipe, because the answer may be a sentence with a colon in it.
    const ans = /^\s*ANSWER\s+([A-Za-z0-9._:-]+)\s*\|\s*(.+)$/i.exec(line);
    if (ans) {
      out.answer.push({ card: clip(ans[1].trim(), 80), text: clip(ans[2].trim(), 2000) });
      continue;
    }
    // SPAWN <project> | <prompt>   or   SPAWN IN <directory> | <prompt>, each optionally led by a task id
    // (`SPAWN #12 <project> | …`, `SPAWN IN #12 <directory> | …`).
    // The pipe is the separator on purpose: a project may be a Windows path (`C:/…`), so a colon there
    // cannot also be the field break.
    const sp = /^\s*SPAWN\s+(.+?)\s*\|\s*(.+)$/i.exec(line);
    if (sp) {
      const target = readSpawnTarget(sp[1]);
      const brief = String(sp[2] ?? "");
      // A phrase that is not one REFUSES the line, by name and with the reason: the marker was written on purpose,
      // and a tree cut without it would be named after the brief again - the very thing `AS` exists to stop.
      if (target.phraseError) {
        const raw = String(line).trim();
        out.unparsed.push({ kind: "spawn", line: clip(raw, 300), length: raw.length, reason: `the phrase after AS is refused: ${target.phraseError}` });
        continue;
      }
      out.spawn.push({
        target: target.target,
        existing: target.existing,
        // THE LINE ITSELF, as the author wrote it. The refusal record quotes it and the REMEDY is this line
        // rewritten (lib/assistant/spawn-remedy.js), which it cannot build from the parsed fields alone. Not copied
        // into the spec: the cut reads fields, never prose.
        raw: String(line).trim(),
        prompt: clip(brief, SPAWN_PROMPT_CAP),
        // A brief that HIT the cap is said on the action rather than discovered by the worker at the ellipsis.
        promptClipped: brief.replace(/\s+/g, " ").trim().length > SPAWN_PROMPT_CAP,
        // The whole line's length, which is what the journal line for this SPAWN names: the reader asked for a
        // dropped line to be identifiable, and the length plus the turn id is how a long line is told from a short one.
        lineLength: String(line).trim().length,
        taskId: target.taskId,
        // THE ASSISTANT A QUALIFIED ID NAMES, when the line wrote `task assistant-3#12`. Kept beside the id rather
        // than folded into it: the id is a number in one queue, and this is the queue the line says it means.
        taskAssistant: target.taskAssistant || null,
        // THE ROW TOKEN (queue row 891): the queue row this line links at the cut without filing under it. Kept
        // apart from `taskId` on purpose - the id here is never the campaign key, and a cut that carries one must
        // not resolve a turnover branch or refuse a campaign owner because of it.
        rowId: Number(target.rowId) > 0 ? Number(target.rowId) : null,
        rowAssistant: target.rowAssistant || null,
        from: target.from ? clip(target.from, 200) : null,
        // The EPHEMERAL marker, carried on the action so the cut can record it on the job: `true` only when the line
        // said it, never a default (lib/assistant/apply.js spreads the action into the spawn spec).
        ephemeral: target.ephemeral === true,
        // The phrase the tree is named with, when the line named one. Absent stays null: the cut then falls back to
        // the queue row's own title and then to the prompt's title, and only the cut knows which was available.
        phrase: target.phrase || null,
        // THE KIND the line stated, lowercased, and the raw word for a refusal that has to quote it. Absent stays
        // null - the spawner refuses a line with no KIND by name (lib/branch-kind.js `kindMissingRefusal`), because
        // the kind is STATED and never derived.
        kind: target.kind || null,
        kindRaw: target.kindRaw || "",
        // THE RUN'S BUDGET the line stated (queue row 915), in whole seconds, or null when it named none. `budgetRaw`
        // is the word the line wrote and `budgetError` the refusal it earns, so the cut can refuse a bad number by
        // name with the value quoted instead of letting it become the panel default in silence.
        budget: target.budget === null ? null : target.budget,
        budgetRaw: target.budgetRaw || "",
        budgetError: target.budgetError || "",
      });
      lastSpawn = out.spawn.length - 1;
      continue;
    }
    // TODO … — the worktree's own list (lib/todos.js holds the grammar and the store; this only carries it into the
    // assistant's vocabulary). `spawn` is the SPAWN line above it, so a seed lands in the tree that spawn names; a
    // line with its own `IN <tree>` carries that instead.
    if (/^\s*TODO\b/i.test(line)) {
      for (const entry of parseTodoLines(line)) out.todo.push({ ...entry, spawn: entry.target ? null : lastSpawn });
      continue;
    }
    const w = /^\s*WATCH\s+([A-Za-z0-9._:-]+)\s*:\s*([^|]+?)\s*(?:\|\s*(\d+)\s*(?:m|min|minutes?)?\s*)?$/i.exec(line);
    if (w) {
      out.watch.push({ thread: w[1], title: clip(w[2], 140), minutes: w[3] ? Number(w[3]) : null });
      continue;
    }
    const n = /^\s*NOTE\s*:\s*(.+)$/i.exec(line);
    if (n) {
      // The pad clips this to `NOTE_LINE_CAP` and marks the line with the journal entry that holds the whole
      // text, so the parser passes it through up to `NOTE_TEXT_CAP` instead of collapsing it to 500 characters
      // the journal could never recover. It is one line already; the cap is the journal's, not a second pad.
      const body = n[1].trim();
      out.note.push(body.length > NOTE_TEXT_CAP ? body.slice(0, NOTE_TEXT_CAP) : body);
      continue;
    }
    // INITIATIVE NOTE <initiative id or title> | <what to remember> - one note appended to an initiative's log
    // (lib/initiatives.js `addNote`), attributed to the assistant whose turn wrote the line. `NOTE:` above is the
    // assistant's OWN pad, one file per assistant; this one is the shared memory of a piece of work, which is why it
    // names a record instead of a file. The pipe is the field break, so a title carrying a colon parses. The text is
    // passed through at up to 2,000 characters on purpose: the store's cap is 1,000 and it REFUSES an over-long note
    // by name, which is a refusal the ledger records - clipping it here would file a note nobody wrote.
    const inote = /^\s*INITIATIVE\s+NOTE\s+(.+?)\s*\|\s*(.+)$/i.exec(line);
    if (inote) {
      out.initiativeNote.push({ initiative: clip(inote[1].trim(), 200), text: clip(inote[2].trim(), 2000) });
      continue;
    }
    // RULE: <text> - a standing rule the assistant may add for itself. Three separators, because a model
    // writes this line three ways: "RULE: x", "RULE - x", "RULE x". \b keeps "RULES ..." from matching.
    //
    // THE SEPARATOR IS STRIPPED IN CODE, NOT BY THE PATTERN. The pattern used to be
    // `RULE\b\s*(?:[:separator]\s*)?(.+)$`, and it backtracks: a line reading `RULE:` has no text, so the optional
    // group matched nothing and the colon itself was taken as the rule - the store gained a rule whose whole text
    // was ":". A line that names no text is a MALFORMED line, and it is recorded as one (the same `unparsed`
    // record a SPAWN line gets), so the harvest can refuse it by name instead of dropping it.
    const ru = /^\s*RULE\b\s*(.*)$/i.exec(line);
    if (ru) {
      const body = String(ru[1]).replace(RULE_SEPARATOR, "");
      const bare = body.trim();
      if (!bare || RULE_SEPARATOR_ONLY.test(bare)) {
        const raw = String(line).trim();
        out.unparsed.push({ kind: "rule", line: clip(raw, 300), length: raw.length, reason: "names no rule text" });
      } else {
        out.rule.push(clip(body, 400));
      }
      continue;
    }
    // CHARTER: <what changed> — a dated entry for the continuity file. The panel appends it and prunes the
    // oldest entries over the cap; the reasoning behind a rule has nowhere else to live.
    const ch = /^\s*CHARTER\b\s*(?:[:–—-]\s*)?(.+)$/i.exec(line);
    if (ch) out.charter.push(clip(ch[1], 500));
    // RESTART gateway | RESTART panel - the one line that acts on this panel's own process. It maps
    // to POST /api/restart: the panel QUEUES it and runs it only once this turn has ended, because
    // the turn asking for the restart is itself a run inside the gateway. Anything after the word is
    // the reason, kept for the journal.
    //
    // FORCE is the one word the grammar owns between the target and the pipe: `RESTART panel force | <why>` asks
    // for the bounce even when the checkout's package.json names the version this panel already serves, which is
    // the one bounce a plain line can never get past the version guard for. The flag is read only when the word
    // stands alone before the pipe (or ends the line), never out of the reason's prose: a plain line whose reason
    // begins with "force ..." keeps its words and is still refused by the version guard. It travels to
    // restart.request as `force: true`, and the reason is required either way - a forced line with no reason is
    // refused by the controller.
    const rs = /^\s*RESTART\s+(?:the\s+)?(gateway|panel)\b\s*(.*)$/i.exec(line);
    if (rs) {
      // The pipe is the grammar's separator, not the reason's first character. It used to be handed over with the
      // reason, which is how `RESTART panel | serve 0.67.0 …` queued a reason beginning with "|" - after the panel
      // already served that version. A doubled pipe still begins with one and the controller refuses it by name.
      const rest = String(rs[2] || "");
      const force = /^force\s*(?:\||$)/i.test(rest);
      const why = (force ? rest.replace(/^force\s*/i, "") : rest).replace(/^\s*\|\s*/, "");
      out.restart.push({ target: rs[1].toLowerCase(), reason: clip(why, 200), ...(force ? { force: true } : {}) });
      continue;
    }
    // `RESTART | <why>` names no gateway/panel target. It is still a command attempt, and the controller refuses it
    // with the required shape instead of the line vanishing into the unparsed count.
    const rsNoTarget = /^\s*RESTART\s*\|\s*(.*)$/i.exec(line);
    if (rsNoTarget) {
      out.restart.push({ target: "", reason: clip(rsNoTarget[1], 200) });
      continue;
    }
    // A line that began with the SPAWN word and matched nothing above is a DROPPED command, and dropping it is what
    // this record exists to make impossible. The line, its length and the reason travel with the parse, so the
    // harvest can journal it whether or not the command audit is switched on (it defaults to off).
    if (SPAWN_ATTEMPT.test(line)) {
      const raw = String(line).trim();
      out.unparsed.push({ kind: "spawn", line: clip(raw, 300), length: raw.length, reason: spawnLineReason(raw) });
    }
  }
  return out;
}

// The prompt's statement of the grammar above. It returns LINES, so `preamble()` spreads it into the turn's
// input exactly where the grammar belongs, and it takes the settings because one shape is conditional: with
// `spawn: "off"` the model may not propose a worktree at all, and the prompt has to stop offering it. `director`
// is the second conditional: the Assistant Director's two powers (QUEUE / MESSAGE) are listed for that role and no
// other, and the worker-facing TO and SPAWN shapes are withheld from it — a power the model is not offered is a
// power the parser will not have to refuse.
export function actionGrammar(settings = {}, { director = false, consolidate = false, assistantId = "", panelBase = "" } = {}) {
  const s = settings;
  // The consolidation line is OFFERED only when the reader has granted it: a power the model is not offered is a
  // power the route will refuse, and the grant is read from the record rather than assumed from the prompt.
  const self = String(assistantId || "").trim();
  // WHERE THE PANEL IS. Every other line in this grammar is a marker the panel reads out of the reply, so no address
  // was ever needed. Handing a file over is the one action that needs a route (there is no DELIVER marker in this
  // vocabulary), so the turn is told the panel's own base URL - the same loopback address the state read uses, which
  // `authorised` never challenges for a token. Absent, the line is said with a placeholder rather than a guessed port.
  const base = String(panelBase || "").trim().replace(/\/+$/, "") || "http://127.0.0.1:<the panel's port>";
  return [
    "To act, end your reply with plain lines in exactly these shapes — the panel reads them and does the rest:",
    ...(director
      ? []
      : [
          "TO <thread>: <the reply text to that worker>",
          "STEER <thread>: <a correction for the run that thread is ALREADY carrying>     (addresses the live run, not the thread, so it cannot start a second run: the panel posts the text to that run's own steer door and reports BACK which answer the gateway gave - DELIVERED, the run takes it at its next tool boundary, or PENDING, the run ended first and the text did NOT reach the worker. A thread with no live run is refused by name, and a refused steer is never retried as a TO or a new run: write the correction into the run's queue row, or send a TO for a new turn.)",
          "A message to another assistant's own thread is not a TO: it goes through `POST /api/assistant/say` with `{ assistantId, text }`, because only that door starts the turn with that assistant's preamble, board digest and scratchpad - TO is for worker threads.",
        ]),
    ...(director
      ? [
          "QUEUE <assistant> | <a row to file in that assistant's queue — what it should do, in one sentence>",
          "MESSAGE <assistant> | <what that assistant needs to know>     (starts a turn on its own thread)",
          "`<assistant>` is `assistant-2`, `#2`, `2`, or that assistant's name. Every QUEUE and MESSAGE line is preceded by a sentence saying which assistant you chose and why.",
        ]
      : []),
    "WATCH <thread>: <what to watch for> | <minutes, optional>",
    "ANSWER <card id> | <one offered label as written, or your own words>     (only for a clarify card the reader handed to YOU with Ask owner: it answers that parked card, and it is refused after the card's stated cap)",
    // THE ONE FILE DOOR. An assistant turn has no DELIVER marker and no settle of its own to speak at, so a report it
    // wrote reached the reader's disk and nothing else - he could not find it in the Deliverables tab, and no purple
    // marker could point at a card. This is the sanctioned way to hand one over, and it writes the SAME record a
    // worker's DELIVER line writes. The address is the panel's own loopback base (the state read beside it uses the
    // same one), so a turn needs no port discovery and no token.
    //
    // IT DOES NOT OPEN WITH THE WORD DELIVER, deliberately: every other line in this grammar is a MARKER the panel
    // parses, so a line beginning `DELIVER` would invite the worker's `DELIVER file <path> | <title>` shape, which this
    // vocabulary has no parser for - and a hand-over the model believes it made is worse than none. The sentence names
    // the route instead, which is the thing it has to call.
    `TO HAND A FILE OVER so the reader can find it again (the Deliverables tab): \`POST ${base}/api/deliverables\` with \`{"path":"<an absolute path to the file>","text":"<what it is, in a few words>"}\`. The row it writes is the one a worker's DELIVER line writes, with its age and an Open that works; a path must be a real file under this panel's data directory or under the tree of the run you name by \`jobId\` or \`thread\`, and anything else is refused by name with nothing stored.`,
    `Add \`"clarify":"<the card's key>"\` when a card you asked presented that same file: the row then carries the purple marker whose press opens that card. A file you name in a clarify question is already recorded against it, so this is for a report you wrote that NO card shows.`,
    "NOTE: <something to remember in your notes>",
    "INITIATIVE NOTE <initiative id or title> | <what to remember about that initiative>     (a ticket id, a PR, a version, a decision - and a line that is only a URL becomes a link on it, deduped by url)",
    "An initiative's notes are where work that OUTLIVES a tree is remembered - the ticket id, the PR, the version, the decision - so log the line as the turn settles, while the reference is in front of you, instead of leaving it in a transcript that the next tree never reads.",
    "CHARTER: <a dated entry for the charter — write one when a standing answer changes or a long task closes>",
    "RULE: <a standing answer you are sure of — it is saved as a rule you and the reader both use>",
    ...(s.spawn === "off" || director
      ? []
      : [
          // ONE line for the shape, built from `SPAWN_TOKEN_ORDER` rather than typed here: the order the preamble
          // teaches is the order the parser reads, because both are the same table. The three hand-written copies this
          // replaces had already drifted (BUDGET sat between KIND and FROM in one and not the other).
          spawnShapeLine(),
        ]),
    "`KIND` is required on every SPAWN, and it is the one word that says what tree to cut: `KIND research` (answer a question - local only, never merges), `KIND implementation` (change code - merges into the branch it was cut from) or `KIND turnover` (the feature container itself, cut from the project's base and landed by pull request - a lone turnover is this same tree, and it may gain children at any time). A line with no KIND is refused by name, with those three words as the fix. An IMPLEMENTATION may not stand at the repository root: cut the container with `KIND turnover`, or name its turnover branch with `SPAWN FROM <turnover branch> KIND implementation`. A research or implementation line under ANY parent is legal and is never re-pointed.",
    "`AS <phrase>` names the tree: one camelCase token, a lower-case first letter, then letters and digits only, at most 40 characters - `SPAWN AS menuSsoToggle agent-worktree-gui | …` cuts the directory `menuSsoToggle-3f9a10` on the branch `wtgui/menuSsoToggle-3f9a10`. Write it whenever you know what the work is called: without it the panel names the tree from the queue row's own title, and a line with no row and no phrase cuts a tree named `agent`. A phrase that is not one refuses the line by name and cuts nothing.",
    "The phrase also names the turnover branch a landing tree rolls up into (`20261130_0912_menuSsoToggle`, or `20261130_0912_DMR-39015_menuSsoToggle` for a ticket key), so a tree and its container read as one family - and a tree cut FROM a turnover branch inherits that branch's phrase instead of inventing another.",
    "`EPHEMERAL` is one word directly after SPAWN, and it says the run should leave nothing behind: when it settles the panel deletes its gateway session, so that transcript is gone for good. Write it only for a short landing run whose record is the branch, the pull request and this card; leave it out for anything whose conversation someone may read again.",
    "A SPAWN led by a task id — `SPAWN #12 <project> | …`, `SPAWN IN #12 <tree> | …`, `SPAWN FROM feature/roll-up #12 <project> | …` — is carrying out that row of your own queue: the panel marks it running and ties it to the worker's thread and tree at the cut, so write the id whenever a SPAWN answers a task. With no id the line cuts a tree and links no row.",
    "`ROW <id>` is the other way to say which row a line answers: `SPAWN KIND implementation ROW 891 <project> | …` links row #891 of YOUR queue to the tree the line cuts - the same write the leading id makes, at the same moment - and files the cut under NO campaign key. Write it when the row is the work but `task <assistant>#<id>` is already a campaign another project files, so the id cannot be the campaign key: the cut stays keyless and the row still gets its thread, tree and running state. The id is read against the asking assistant's queue only, and it refuses by name when the row is done, parked, in another assistant's queue, or already carried by a live run. The panel writes a row id as `task <assistant>#<id>` in its own notes and refusals, and the grammar reads that qualified spelling on the line too (`ROW task <assistant>#<id>`, or `ROW <assistant>#<id>`): it names YOUR queue when the assistant is the one carrying the line out, and another assistant's queue is refused by name rather than silently taking a same-numbered row of yours. Never guess a row from the brief's words: a row is linked only when the line writes `ROW <id>`. A line that names both (`SPAWN #12 ROW 34`) is refused: name one row.",
    // THE CONTINUATION RULE. A worker's question, a follow-up on work a worker just did, a line a reviewer
    // named: all of them continue a session that already holds the context the answer is about, and a fresh
    // session re-derives it. Measured on this board: a fresh session in the same tree spent 393k input
    // re-deriving a one-line comment the asking thread still had. So the default is TO that thread, and
    // `SPAWN IN` is the gear change - which is also why the second escape names a LARGE context: every turn
    // re-sends the thread's transcript, so reuse stops paying once that transcript is big.
    "Answer a worker's question and continue its work with `TO <its thread>`, not `SPAWN IN` its tree: the asking thread already holds the context the answer is about (the ticket, the file, the drafted text), and a new session in the same tree re-derives all of it. Start a NEW session with `SPAWN IN` only when the work changes gear - a different task, a different tree, a different repo - or when that thread's context is already large, where re-sending its transcript costs more than a fresh read.",
    "`SPAWN FROM` names where the new tree starts: a branch that exists in the project's repo (`SPAWN FROM feature/roll-up agent-worktree-gui | …`), a tag, or a commit a branch carries. The branch becomes the tree's parent, so the board hangs the tree under it and the worker's landing paragraph rolls the work back into it - the checkout's own branch is not consulted. A commit is resolved to the branch git says carries it, and THAT branch is recorded as the parent; a commit no branch carries refuses the line, because a tree pinned to a bare commit has no parent to roll up into. It always cuts a NEW tree, so it is never combined with `IN`. A ref that resolves to nothing in that repo refuses the line and cuts nothing, so name one you have seen in `git branch -a` rather than one you expect to exist.",
    "TODO <what has to happen>          (adds it to the TODO list of the worktree the SPAWN above names; `TODO IN <directory> | <text>` names the tree itself)",
    "Put each TODO directly after the SPAWN it belongs to, with its short category in brackets - `TODO [<category>] <what has to happen>` - because that is how the panel draws it: one bullet under that SPAWN's card, reading `<category> - <what has to happen>`, with the card's head counting them.",
    "TODO DONE <id> / TODO DROP <id> / TODO DOING <id> / TODO REOPEN <id>     (the id the list is shown with - the leading integer; a reason after it is ignored; `IN <tree> | <id>` for another worktree, at the head of the line or straight after the op word - `TODO IN <tree> | DROP 7` and `TODO DROP IN <tree> | 7` are the same line)",
    "RESTART gateway | <why>        (restart the Hermes gateway - queued until your turn has ended; the reason is required)",
    "RESTART panel | <why>          (restart this panel - queued until your turn has ended; the reason is required)",
    "RESTART panel force | <why>     (the same bounce asked for on purpose, even when the checkout names the version this panel already serves - write `force` between the target and the pipe only for a deliberate same-version bounce; the reason is still required)",
    "A standing rule is how you answer a worker without guessing. Write one when a decision will come up again (for example: deploy to QA, never PROD), not to record something you noticed once - that is what NOTE is for. You may add rules; merging, dropping, moving a rule into the charter and setting the role prompt are the consolidation pass's work, and that pass runs only when the reader has granted it.",
    ...(consolidate
      ? [
          `Consolidation is GRANTED for you${self ? ` (${self})` : ""}: you may POST one plan to /api/assistant/consolidate as {"dryRun":true,"plan":{"ops":[...]}} and read the report, then the same call with dryRun:false. Ops are keep, rewrite, merge, drop, charter and prompt, and every rule id in your list must appear in exactly one op. A plan that drops the reader's rule, merges or moves a safety-pinned rule, or overwrites a role prompt the reader wrote is refused by name; a real pass writes a snapshot of the before state first, so a dry run before every apply is the cheap habit.`,
        ]
      : []),
    "The TODO list is the worktree's, not the thread's: every agent in that tree is handed it (with its ids) and told to keep it current, and the reader sees the OLDEST item still open on the row. Seed it when you start work in a tree — one TODO line per acceptance item, under the SPAWN line — and keep it honest afterwards: mark an item done only when something actually closed it, and an id that does not exist is refused out loud rather than ignored.",
    "RESTART is an operator action, not a repair: the panel queues it until your turn has ended, refuses it when the gateway's .env holds no provider key, and refuses a line with no reason - always say what the restart is for, on the same line. Say that a restart was queued - never that the gateway is already back. A plain `RESTART panel` is also refused when the checkout's package.json names the version this panel already serves, because that bounce would put the same build back; write `RESTART panel force | <why>` when that same-version bounce is exactly what you want, and say why it is worth the bounce.",
  ];
}
