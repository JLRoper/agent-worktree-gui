// WHICH OF THE PATHS A RESEARCH ROW NAMES IS ITS NOTE.
//
// A research tree is cut to answer a question: it pushes nothing, opens no PR and merges nowhere, so the prose it
// writes is the whole of its work. The row names that prose twice over - the queue row's `files` claim it before the
// work starts (a reader filing "Research: how Replit ingests project guidance" lists `docs/research/x.md` and
// `docs/reports/x.html`), and `lib/assistant/landed.js` `localCommit` reads the files the branch's own commits change,
// which is the note the tree ACTUALLY wrote. Both readers have to agree on which path in a list is the note, or the
// settle would name a different file depending on which read it got, so the rule lives here once.
//
// A note is PROSE: markdown, a plain text outline, or the HTML report a research landing leaves under
// `docs/reports/`. Code is never a note - a research tree that only edited `lib/queue-read.js` answered no question
// with that edit, and naming it as the note would close the row on the wrong thing - so an extension outside the set
// below is ignored rather than guessed at. A directory, a glob, a path with `..` and an empty string are all no note:
// they are claims, not files.
//
// The preference order answers the common shape. A report row names the `.md` research note and the `.html` report
// side by side, and the report is the file a reader opens; a row naming only a research note still closes on it. The
// first path in the highest directory class wins, so the answer is deterministic and can be stated in a reason.
export const NOTE_EXTENSIONS = [".md", ".markdown", ".mdx", ".txt", ".rst", ".adoc", ".html", ".htm"];

// The directory classes, most specific first. A path is read with slashes around it, so `myreports/x.html` is not
// read as being under `reports/`.
const NOTE_DIRS = ["/reports/", "/research/", "/docs/"];

/** One comparable note path, or null when the value cannot be a file in the tree. Pure string work. */
export function normNotePath(value) {
  const said = String(value ?? "")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  if (!said) return null;
  // A glob, a scheme, an absolute drive path or a parent step is a claim about somewhere, never a note this tree
  // wrote. A research note is a path RELATIVE to the tree that holds it.
  if (/[*?]/.test(said)) return null;
  if (/^[a-z]+:\/\//i.test(said)) return null;
  if (/^[a-z]:\//i.test(said)) return null;
  if (said.split("/").includes("..")) return null;
  const lower = said.toLowerCase();
  if (!NOTE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return null;
  return said;
}

/** The note path among a row's claims or a commit's files: the report first, then the research note, then any doc. */
export function notePathOf(paths = []) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(paths) ? paths : []) {
    const note = normNotePath(raw);
    if (!note) continue;
    const key = note.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(note);
  }
  for (const dir of NOTE_DIRS) {
    const hit = list.find((note) => `/${note.toLowerCase()}/`.includes(dir));
    if (hit) return hit;
  }
  return list[0] || null;
}
