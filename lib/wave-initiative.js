// A TASK'S INITIATIVE, DERIVED FROM THE WAVE IT NAMES.
//
// A wave record already names the initiative it belongs to (`initiativeId` on every wave in lib/waves.js), and a task's
// wave membership is its own `waveId`. That makes the task's initiative one hop away, and this module is that hop:
// given a task and the wave store, answer the initiative id, or null.
//
// WHY IT IS A DERIVATION AND NOT A SECOND FIELD THE READER SETS. Row 992 found a row filed under Wave 0 of an
// initiative whose chip was missing: the row carried `waveId` and no `initiativeId`, so the queue chip had nothing to
// draw. Asking the reader to name the initiative a second time on the same row would be one fact stored twice, and the
// two copies would drift the first time a card moved. The write doors (lib/assistant/queue-ops.js `queueMutate`) store
// the answer on the task so a later read without the wave store still has it; the read (lib/initiative-task.js)
// derives it again when a row written before this existed carries only `waveId`, and a row whose wave is gone answers
// null rather than a broken chip.
//
// THREE ANSWERS, and each one is deliberate:
//   * a wave the store holds with an initiative -> that id, trimmed, as the store wrote it;
//   * a wave the store does not hold (renamed, deleted, or written by another panel) -> null, because a chip cannot
//     name an initiative whose wave nobody can read;
//   * no wave store wired in, or a store that throws -> null, because this is a read and a queue must still answer.
// The stored `initiativeId` WINS when it is there: it is what the write door resolved against the wave store at the
// time of the write, and a read that ignored it would quietly disagree with the row's own record.
export function waveInitiativeId(waveId, waves) {
  const wanted = String(waveId ?? "").trim();
  if (!wanted) return null;
  if (!waves || typeof waves.waveById !== "function") return null;
  let wave = null;
  try {
    wave = waves.waveById(wanted);
  } catch {
    return null;
  }
  const id = String(wave?.initiativeId ?? "").trim();
  return id || null;
}

// One task's initiative: what the write door stored, else what its wave names now. Never throws.
export function taskInitiativeId(task, waves) {
  const stored = String(task?.initiativeId ?? "").trim();
  if (stored) return stored;
  return waveInitiativeId(task?.waveId, waves);
}
