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
