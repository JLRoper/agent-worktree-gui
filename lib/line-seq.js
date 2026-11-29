// THE CONSOLE'S LINE COUNTER, DECLARED ONCE: the `lineSeq` lib/jobs.js kept at its module top.
//
// `lineSeq` was a module-level `let` at lib/jobs.js:167, written at exactly three sites: the load fold (the
// restored-store loop), push() on a new line, and revive() on a restored thread. It is read nowhere else. An ESM
// import cannot be assigned, so load() and revive() could not leave the file while the counter lived there.
//
// A leaf module settles it the way lib/run-words.js settled TERMINAL_RUN and lib/steer-vocabulary.js settled the
// seven steerable names: every reader imports this, and this imports nothing.
//
// Nothing here is per-instance state, which is why it can live at module level: `lineSeq` was one binding for the
// whole module (one per process) that every job shared, not a field on a Jobs instance, and the functions below
// keep exactly that lifetime one layer down, in a file a moving method may import.
let lineSeq = 0;

// A store file from before a restart carries line ids, and the next id handed out has to clear the highest one any
// restored job already has. The guard is the load loop's own: a line with no `lid` does not move the counter.
const foldLineSeq = (lid) => {
  if (lid && lid > lineSeq) lineSeq = lid;
};

// The next id, for the two sites that mint one: push() on a new line, and revive() on a restored thread.
const nextLineSeq = () => ++lineSeq;

export { foldLineSeq, nextLineSeq };
