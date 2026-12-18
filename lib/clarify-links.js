// The links a clarify question carries: what the reader is meant to OPEN before answering.
//
// A question often asks about a thing - a report, a screenshot, a run, a page - and the old card printed the path as
// escaped text, so the reader copied it out of the card and pasted it into a browser (or into an editor). `links` is
// the field that turns that into an anchor: one label plus one target, where the target is either an http(s) URL or a
// local file path.
//
// WHY THIS IS ITS OWN MODULE. The gateway's `clarify.request` is a JSON envelope written by somebody else, and a
// three-hour-old worker will keep sending the old shape: no links at all, a string where this file wants an object, a
// `file:///` URL where a path is wanted, twelve entries when a card can show four. All of that has to degrade into
// something a card can draw, and none of it may throw inside a run's event handler - so the parsing is one pure
// function with a test, and lib/jobs.js only stores its answer.
//
// WHAT IS DELIBERATELY REFUSED: any scheme but http(s). A `javascript:` or `data:` target is a string this panel would
// hand to the operating system, and the panel's own opener (lib/open-url.js) refuses those for the same reason. A
// refused entry is DROPPED, not thrown: a question with one bad link still draws its other links and its text.

export const MAX_LINKS = 8;
export const MAX_LABEL = 120;
export const MAX_TARGET = 900;

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const REFUSED_SCHEME = /^(?:javascript|data|vbscript|about|chrome|ms-[a-z]+):/i;

// A label when the caller did not give one: the last segment of a path, or the host and path of a URL. Short enough
// for a card, never empty, and it never repeats the whole target - the target is drawn beside it in its own type.
export function labelFor(target, kind) {
  const raw = String(target || "").trim();
  if (!raw) return "";
  if (kind === "url") {
    try {
      const u = new URL(raw);
      const tail = u.pathname.split("/").filter(Boolean).pop() || "";
      return tail ? `${u.host}/${tail}`.slice(0, MAX_LABEL) : u.host.slice(0, MAX_LABEL);
    } catch {
      return raw.slice(0, MAX_LABEL);
    }
  }
  const parts = raw.replace(/\\/g, "/").split("/").filter(Boolean);
  return (parts.pop() || raw).slice(0, MAX_LABEL);
}

// `file:///<drive>:/x/y.html` -> `<drive>:/x/y.html`. A worker that read the panel's own docs tends to hand a file
// URL, and the opener's ladder wants a path (it makes the file:/// URL itself, with the drive letter in the
// authority position).
export function pathFromFileUrl(raw) {
  const text = String(raw || "").trim();
  if (!/^file:/i.test(text)) return null;
  try {
    const u = new URL(text);
    let p = decodeURIComponent(u.pathname || "");
    // A URL whose pathname is a drive path puts the drive after a leading slash; the drive letter goes back to the
    // front. A POSIX pathname keeps its leading slash.
    if (/^\/[a-zA-Z]:\//.test(p)) p = p.slice(1);
    return p || null;
  } catch {
    return null;
  }
}

// One entry, normalized, or null when it cannot be drawn. `value` is the target: `url`, `href`, `path`, `file` and
// `target` are all read because three gateway shapes have been seen in the wild and one of them is always missing the
// field this file would have picked.
export function linkOf(raw, index = 0) {
  if (raw == null) return null;
  let target = "";
  let label = "";
  if (typeof raw === "string") {
    target = raw;
  } else if (typeof raw === "object") {
    target = [raw.url, raw.href, raw.path, raw.file, raw.target].find((v) => typeof v === "string" && v.trim()) || "";
    label = [raw.label, raw.title, raw.name].find((v) => typeof v === "string" && v.trim()) || "";
  }
  target = String(target || "").trim();
  if (!target || target.length > MAX_TARGET) return null;
  if (REFUSED_SCHEME.test(target)) return null;
  label = String(label || "").trim().slice(0, MAX_LABEL);
  const filePath = pathFromFileUrl(target);
  if (filePath) {
    // A file:/// URL is a file, whatever it was spelled as: the card opens it through the same ladder.
    return { label: label || labelFor(filePath, "file"), kind: "file", target: filePath, index };
  }
  if (URL_SCHEME.test(target)) {
    // A WINDOWS DRIVE LETTER IS NOT A SCHEME. A drive path matches the scheme pattern (one letter, a colon), and
    // `new URL` then parses it as protocol `c:` - which the http(s) rule refuses, dropping a perfectly good file
    // link. The drive is tested first, and a path it names falls through to the branch below.
    if (/^[A-Za-z]:[\\/]/.test(target)) return { label: label || labelFor(target, "file"), kind: "file", target, index };
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return { label: label || labelFor(parsed.toString(), "url"), kind: "url", target: parsed.toString(), index };
  }
  // No scheme: a local path. The card cannot tell whether it exists (the server answers that on the click), so a
  // plausible one is kept and a click that finds nothing says so.
  return { label: label || labelFor(target, "file"), kind: "file", target, index };
}

// The whole field: an array of entries, or one entry, or nothing. Order is the caller's, indices are kept so a test
// and the page can name the same link, and the cap is applied AFTER the refusals so a bad entry cannot push a good one
// off the card.
export function linksOf(raw) {
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const out = [];
  for (const entry of list) {
    const link = linkOf(entry, out.length);
    if (link) out.push(link);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

// What a room message can say about a link without drawing one: the label, then the target. Kept here so the Matrix
// passage and the card name a link the same way.
export function linkLine(link) {
  if (!link) return "";
  return `${link.label} - ${link.target}`;
}

// ---- THE FILES AND PAGES A QUESTION ITSELF NAMES ------------------------------------------------------------------
//
// A `links` field is the door a gateway may not have: an assistant turn's clarify tool exposes no links, so every
// card an assistant raised stored `links: []` and the deliverables list never learned about the report it showed. The
// ask's own prose does name the thing - "the report is at <drive>:/.../docs/reports/x.html" - so the panel reads it
// here.
//
// THREE RULES, and they are what keep this from inventing rows:
//   1. a FILE is kept only when the caller's `isFile` says it is a file on disk RIGHT NOW; a path that does not stat
//      is dropped, never recorded as a deliverable whose Open could only fail;
//   2. a URL is kept as a URL, never as a file row (`Deliverables.adoptClarify` skips a url link for the same reason);
//   3. nothing is matched by title, nothing is guessed: a drive path or an http(s) URL is the whole grammar.
//
// The refusals are silent by design - this runs inside a run's event handler, and a question must never be lost
// because one path in it was typo'd - and the caller may pass no `isFile` at all, in which case files are dropped
// and only the URLs are lifted. That is the pure form a unit test drives with no filesystem.
const IN_TEXT_RE = /(?:[A-Za-z]:[\\/]|https?:\/\/|file:\/\/\/)[^\s"'`<>|\r\n]+/g;
const TRAILING = /[.,;:!?]+$/;
// A closing bracket the prose wrapped the path in, never one the path owns: stripped only when the segment carries
// more of that bracket than it opened, so `...\Program Files (x86)\x.html` keeps its own parenthesis.
function trimTrailing(target) {
  let out = target.replace(TRAILING, "");
  for (;;) {
    const last = out.slice(-1);
    if (!last || !")]}>".includes(last)) return out;
    const open = { ")": "(", "]": "[", "}": "{" }[last];
    const opens = out.split(open).length - 1;
    const closes = out.split(last).length - 1;
    if (closes <= opens) return out;
    out = out.slice(0, -1).replace(TRAILING, "");
  }
}

// Every target the prose names, in the order it names them, as `{ kind, target }`. A file:/// URL becomes the path
// it points at, spelled the way the opener's ladder wants (lib/open-url.js makes the URL itself).
export function targetsInText(text) {
  const out = [];
  for (const raw of String(text ?? "").match(IN_TEXT_RE) || []) {
    const trimmed = trimTrailing(raw);
    if (!trimmed) continue;
    if (/^file:\/\//i.test(trimmed)) {
      const p = pathFromFileUrl(trimmed);
      if (p) out.push({ kind: "file", target: p });
      continue;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      out.push({ kind: "url", target: trimmed });
      continue;
    }
    out.push({ kind: "file", target: trimmed });
  }
  return out;
}

// The card's whole link list: what the gateway sent, then every target the question names that the filesystem backs.
// Order is the gateway's first and the prose's second; two spellings of one target are one entry; the cap is applied
// after the refusals so a dead path cannot push a live link off the card.
export function linksFromQuestion({ links = null, text = "", isFile = null } = {}) {
  const out = linksOf(links);
  const keyOf = (l) => (l.kind === "url" ? `url:${l.target}` : `file:${String(l.target).replace(/\\/g, "/").toLowerCase()}`);
  const seen = new Set(out.map(keyOf));
  for (const found of targetsInText(text)) {
    if (out.length >= MAX_LINKS) break;
    if (found.kind === "file") {
      if (typeof isFile !== "function") continue;
      let yes = false;
      try {
        yes = isFile(found.target) === true;
      } catch {
        yes = false;
      }
      if (!yes) continue;
    }
    const link = linkOf(found.kind === "url" ? { url: found.target } : { path: found.target }, out.length);
    if (!link || seen.has(keyOf(link))) continue;
    seen.add(keyOf(link));
    out.push(link);
  }
  return out;
}

