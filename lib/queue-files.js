// The file claims a queue row makes, compared the one way the whole panel compares them.
//
// Why this is its own module: TWO readers now decide whether a file is claimed - the queue's digest (lib/assistant/
// queue.js) and the SPAWN checks (lib/spawn-check.js) - and lib/assistant/queue.js imports the checks, so the checks
// cannot import the queue back. A copied boundary matcher would be a second opinion about what "the same file" means,
// and the one thing this whole change exists to stop is two readers answering that differently. Everything here is
// pure string work; nothing reads a file or a store.

export const normQueueFile = (f) =>
  String(f ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "")
    .toLowerCase();

// Two claimed paths intersect when they name the same file or one names a directory the other lives in. Exact
// equality alone would let `lib/assistant.js` and `lib/assistant` pass as disjoint when they are the same file and its
// directory; substring matching would call `lib/a.js` and `lib/ab.js` a clash. A boundary match is the honest middle.
export function filesIntersect(a, b) {
  const x = normQueueFile(a);
  const y = normQueueFile(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

export function intersectingFiles(filesA, filesB) {
  const out = [];
  for (const a of Array.isArray(filesA) ? filesA : []) {
    for (const b of Array.isArray(filesB) ? filesB : []) {
      if (filesIntersect(a, b) && !out.some((f) => normQueueFile(f) === normQueueFile(a))) out.push(a);
    }
  }
  return out;
}

// A CLAIM IS A PATH IN ONE PROJECT, never a path alone (queue row 1306).
//
// Two checkouts both carry `docs/`, `test/` and `package.json`, so a path compared without its project makes one
// repository's directory look like another's file: row 1293 (agent-worktree-gui, claiming `docs`) was refused against
// a live run writing `docs/audit/assets/*.png` in ruleset-multi, three directories away from anything it would touch.
// The project is part of the key, the same way the path is: `docs` in project A and `docs` in project B are two
// different directories, and no worker can collide across them.
//
// A project is named either by the panel's short name (`agent-worktree-gui`, what a queue row carries) or by its
// checkout path (what a scanned row carries). One ends at the other's boundary, so both spellings name the same
// project; anything else is a different one.
//
// ONE SIDE SAYING NOTHING IS NOT EVIDENCE OF A DIFFERENT PROJECT: a queue row written before the field existed has no
// project, and answering "different" there would let the real collision through. That case keeps the old path-only
// answer, which is the conservative one.
export const normQueueProject = (p) =>
  String(p ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

export function sameProjectKey(a, b) {
  const x = normQueueProject(a);
  const y = normQueueProject(b);
  if (!x || !y) return true;
  if (x === y) return true;
  return x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}
