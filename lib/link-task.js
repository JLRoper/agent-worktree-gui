// link-task.js - the task a LINK names, read out of the link's own words as an ASSISTANT-QUALIFIED key.
//
// WHY THE KEY IS QUALIFIED. A queue numbers its rows per assistant: #708 in Assistant #2's queue and #708 in
// Assistant #3's queue are two different rows, and a link that stored the bare number would name whichever queue a
// later read happened to consult first. The stored key is therefore `{ assistant, id }` - the assistant id the panel
// hands out - and the OWNER'S NAME, TITLE AND STATE are read at read time from that assistant's queue, never copied
// onto the link where a rename or a finished row would leave it stale.
//
// DERIVATION IS BEST EFFORT, AND SAYS SO. A link written before the key existed carries its task id only inside its
// free text ("Review row #708 - opened ..."). `deriveTaskRef` reads that id and answers a key ONLY when exactly one
// assistant's queue holds it; two holders is not a guess, it is no answer. The key it returns is marked `derived`, so
// a surface can say where it came from rather than presenting a parse as a fact.
//
// Pure: no store, no queue, no DOM. The caller supplies `holdersOf(id)`, the ids of the assistants whose queue holds
// that row.
export const TASK_ID_MAX = 999999999;

// The 1-based row number a sentence names: `#708`, `row #708`, `task #708`. The character before the `#` may not be a
// word character, which keeps a colour (`#708090`) and an entity (`&#35;`) out of the answer; a url fragment is not a
// row either, and no rule here reads one. A number of zero is not a row.
export function taskIdIn(text) {
  const m = /(?:^|[^\w#&])#(\d{1,9})(?!\d)/.exec(String(text ?? ""));
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isInteger(id) && id > 0 && id <= TASK_ID_MAX ? id : null;
}

// EVERY row number a sentence names, each with the place it was named, or [].
//
// This is the PROSE half of the row grammar (queue row 1201): a brief that says "row #1201" or "#1201" names a queue
// row just as `ROW 1201` does, and a keyless cut may serve it. The rules are `taskIdIn`'s own - a colour, an entity,
// a url fragment and a number of zero are not rows - and a `/` before the `#` is refused too, so a wiki link or a
// path with a fragment cannot pass for a claim. A mention inside a NEGATION is still returned (the caller decides):
// this function reports what the words name, never what the line means.
const ROW_MENTION = /(?:^|[^\w#&/])(#)(\d{1,9})(?!\d)/g;
export function rowMentions(text) {
  const source = String(text ?? "");
  const out = [];
  for (const match of source.matchAll(ROW_MENTION)) {
    const id = Number(match[2]);
    if (!Number.isInteger(id) || id <= 0 || id > TASK_ID_MAX) continue;
    const at = (match.index ?? 0) + match[0].lastIndexOf("#");
    if (out.some((one) => one.id === id && one.at === at)) continue;
    out.push({ id, at });
  }
  return out;
}

// THE CLAUSE a mention sits in: a sentence, a line or a semicolon ends it. A brief names rows it does not serve -
// "row #1204 owns public/**", "do NOT touch #1203", "the work #1199 already landed" - and those mentions are not a
// claim. The words below are the narrow shapes a brief uses to say so, and a clause carrying one is refused rather
// than read as the line's own row. Anything else is a claim: a mention the panel cannot rule out is what a keyless
// cut links, and the row check still has the last word on whether it may be linked.
const NOT_A_CLAIM =
  /\b(?:do not|don't|does not|doesn't|never|not|avoid|outside|except|skip|other than|besides|owns|owned|belongs to|belongs in|isn't|was not|held by|owned by|already landed|already done)\b/i;
const CLAUSE_BREAK = /[.!?;\n]/;

function clauseAround(source, at) {
  let start = at;
  while (start > 0 && !CLAUSE_BREAK.test(source[start - 1])) start -= 1;
  let end = at;
  while (end < source.length && !CLAUSE_BREAK.test(source[end])) end += 1;
  return source.slice(start, end);
}

/**
 * The rows a brief CLAIMS: every `#<id>` it names, split into the ones it is about (`claimed`) and the ones a clause
 * refuses (`refused` - "not that row", "a row that owns this file"). The caller decides what to do with an ambiguous
 * answer; this only reports what the words say.
 * @returns {{ids:number[], claimed:number[], refused:number[]}}
 */
export function rowClaimIn(text) {
  const source = String(text ?? "");
  const mentions = rowMentions(source);
  const ids = [...new Set(mentions.map((one) => one.id))];
  const claimed = [];
  const refused = [];
  for (const mention of mentions) {
    if (NOT_A_CLAIM.test(clauseAround(source, mention.at))) {
      if (!refused.includes(mention.id)) refused.push(mention.id);
      continue;
    }
    if (!claimed.includes(mention.id)) claimed.push(mention.id);
  }
  // An id claimed in one clause and refused in another is refused: a brief that both asks for a row and warns about it
  // is not a claim the panel can act on without reading intent.
  return { ids, claimed: claimed.filter((id) => !refused.includes(id)), refused };
}

// One stored key, read through this so a hand-edited file cannot put a bare number or a strange id on a row. An
// assistant id is required: the whole point of the key is that the number alone is ambiguous.
export function normaliseTaskRef(raw) {
  if (!raw || typeof raw !== "object") return null;
  const assistant = String(raw.assistant ?? raw.assistantId ?? "").trim();
  const id = Number(raw.id ?? raw.taskId);
  if (!assistant || !Number.isInteger(id) || id <= 0 || id > TASK_ID_MAX) return null;
  return { assistant, id, derived: raw.derived === true };
}

// The key for one link, when its own words name a row and exactly ONE assistant's queue holds that number. A link that
// names no id, or one two queues hold, gets no key - the first is not a reference and the second would be a guess.
export function deriveTaskRef(link, holdersOf) {
  if (typeof holdersOf !== "function") return null;
  const text = `${link?.name ?? link?.title ?? ""} ${link?.description ?? ""}`;
  const id = taskIdIn(text);
  if (!id) return null;
  const holders = [...new Set((holdersOf(id) || []).map((one) => String(one ?? "").trim()).filter(Boolean))];
  if (holders.length !== 1) return null;
  return { assistant: holders[0], id, derived: true };
}
