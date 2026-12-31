// THE BUG ANCHOR, AND THE ONE PRESS THAT RE-READS IT.
//
// WHY IT EXISTS. A bug list that says "this was true three weeks ago" is an archive, not an inbox. The reader's rule
// (row 1249, decision 1) is STALENESS BY ANCHOR, NOT BY AGE: every entry carries the file, the quoted snippet and the
// commit it was found on, and one press re-reads the project's working tree and answers one of three facts -
//
//   present   the quoted snippet is still in the file the entry names;
//   moved     it is not in that file any more, but the working tree still contains it somewhere else;
//   gone      the working tree does not contain it at all.
//
// There is no N-day timer and no age badge. An entry is as fresh as its last check says it is, and the check's own
// text is the evidence stored beside the answer (lib/bugs.js `check`).
//
// WHAT "THE WORKING TREE" MEANS. The project's primary checkout - the path the panel discovered the project at, not a
// worktree of it. The file read is a direct read of that path; the search for a moved snippet is `git grep` in that
// checkout, which reads TRACKED files of the working tree, skips what .gitignore hides (node_modules, build output)
// and skips binaries. A snippet in an untracked file therefore reads as gone, which is the honest answer for a code
// anchor: the file the reader would be looking at is the tracked one.
//
// THE MATCH IS ON TRIMMED LINES. The finder pastes a snippet with its indentation; a later reindent is not the code
// going away. So a line matches when its trimmed text is equal, and a multi-line snippet matches when its lines are a
// consecutive run of the file's trimmed lines. The needle `git grep` is handed is the same first trimmed line, with
// `-F` so a quote or a bracket is a character and never a pattern.
//
// THE THREE ANSWERS ARE NEVER GUESSED. A git that fails for a reason other than "no match" (exit 1) makes the check
// UNANSWERED - the entry keeps its state and the evidence says the search could not run. Reporting "gone" because git
// was missing would delete a finding that is still there. Since queue row 1734 that sentence is enforced by the record
// rather than by care: `gitEnd` gives a command three ends - passed, failed with a NUMBER exit code, or COULD NOT RUN
// with the spawn error and no code at all - so a missing binary can no longer arrive as grep's own exit 1.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
// The three ends a command can have, and the line that says which, are lib/worktree-prune.js's (queue row 1706).
// Imported rather than restated (queue row 1734): this file's whole answer turns on "no match" being exit 1 and NOT
// being a missing git, so the wording has one home.
import { RUN_STATE, runLine } from "./worktree-prune.js";

/** The longest anchor file path stored on an entry. */
export const BUG_ANCHOR_FILE_MAX = 400;
/** The longest quoted snippet stored on an entry. A quote, not the file. */
export const BUG_ANCHOR_SNIPPET_MAX = 1600;
/** The longest commit id stored on an entry. */
export const BUG_ANCHOR_COMMIT_MAX = 80;
/** The three answers a re-check can give, in the order the page explains them. */
export const BUG_CHECK_STATES = ["present", "moved", "gone"];
/** The evidence block's cap: the check's own output, kept whole unless a huge grep answer has to be cut. */
export const BUG_CHECK_OUTPUT_MAX = 4000;
/** How long one search may take before the check answers that it could not look. */
export const BUG_GREP_TIMEOUT_MS = 15_000;
/** The largest file the present/moved read will look inside; a bigger one is reported as too big, not read. */
export const BUG_ANCHOR_READ_MAX_BYTES = 4 * 1024 * 1024;
/** How many places a moved snippet is named with. The count is still the whole truth. */
export const BUG_CHECK_HITS_MAX = 5;

const str = (v, n) => {
  const t = String(v ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "").trim();
  return t ? t.slice(0, n) : null;
};

/**
 * One anchor, read through the rules every write applies: a file, the snippet quoted from it, and the commit it was
 * found on. A record with no file or no snippet is not an anchor - a check needs both to answer anything, and half an
 * anchor would only produce a check that says nothing. The commit is optional (an older entry may not know one).
 */
export function pickAnchor(raw) {
  if (!raw || typeof raw !== "object") return null;
  const file = str(raw.file ?? raw.path, BUG_ANCHOR_FILE_MAX);
  const snippet = str(raw.snippet ?? raw.quote ?? raw.text, BUG_ANCHOR_SNIPPET_MAX);
  if (!file || !snippet) return null;
  return { file, snippet, commit: str(raw.commit ?? raw.sha, BUG_ANCHOR_COMMIT_MAX) };
}

/** The snippet as the match compares it: LF line endings, trailing whitespace gone, blank edges dropped. */
export function anchorSnippetKey(snippet) {
  const lines = String(snippet ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join("\n");
}

/** The lines the match compares, trimmed: a reindent is not the code going away. */
export function anchorSnippetLines(snippet) {
  return anchorSnippetKey(snippet)
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => line.trim());
}

/**
 * The one line `git grep` is handed. The first non-blank line of the snippet is the most specific thing a finder
 * quotes; when it is too short to mean anything on its own (a closing brace, `}));`) the longest line is used
 * instead, and a snippet whose every line is that short falls back to the whole joined block. Empty is "no needle",
 * which is a refusal rather than a search for everything.
 */
export function anchorNeedle(snippet) {
  const lines = anchorSnippetLines(snippet);
  if (!lines.length) return "";
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
  if (longest.length < 6) return lines.join(" ").slice(0, BUG_ANCHOR_SNIPPET_MAX);
  return lines[0].length >= 6 ? lines[0] : longest;
}

/**
 * Where a snippet sits in a file's text, as a 1-based line number, or 0 when it is not there. The comparison runs
 * over the NON-BLANK lines of both sides, carrying each file line's own number: a snippet quoted with a blank line
 * between two paragraphs still matches the file, and the number returned is the real line in the file.
 */
export function snippetLineIn(text, snippet) {
  const want = anchorSnippetLines(snippet);
  if (!want.length) return 0;
  const rows = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "")
    .split("\n")
    .map((line, i) => ({ text: line.trim(), n: i + 1 }))
    .filter((row) => row.text);
  let run = 0;
  let at = 0;
  for (const row of rows) {
    if (row.text === want[run]) {
      if (run === 0) at = row.n;
      run += 1;
      if (run === want.length) return at;
    } else if (run > 0) {
      // The run broke on this line; it may be the first line of a new run.
      run = row.text === want[0] ? 1 : 0;
      if (run === 1) at = row.n;
    }
  }
  return 0;
}

/** The path an anchor names, resolved inside the project and refused when it climbs out of it. */
export function anchorPathIn(repo, file) {
  const root = path.resolve(String(repo || ""));
  const named = String(file ?? "").replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!named) return { ok: false, error: "the anchor names no file" };
  if (path.isAbsolute(named) || /^[A-Za-z]:\//.test(named)) {
    return { ok: false, error: `the anchor names an absolute path (${named}); it must be a path inside the project` };
  }
  const full = path.resolve(root, named);
  const rel = path.relative(root, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, error: `the anchor's path (${named}) climbs out of the project, so nothing was read` };
  }
  return { ok: true, path: full, rel: rel.replace(/\\/g, "/") };
}

/**
 * One git call's end, from `execFile`'s own callback arguments. Split out so the discriminator is testable without a
 * machine that is missing git: `error.code` is a NUMBER only when a process exited, and a STRING (`ENOENT`, `EACCES`)
 * when nothing started. Reading that string as 1 was the defect (queue row 1734): exit 1 is git grep's "no match",
 * so a missing binary answered "the snippet is gone".
 */
export function gitEnd({ error = null, stdout = "", stderr = "", args = [] } = {}) {
  const exited = error ? (typeof error.code === "number" ? error.code : null) : 0;
  const state = !error ? RUN_STATE.PASSED : exited === null ? RUN_STATE.COULD_NOT_RUN : RUN_STATE.FAILED;
  return {
    ok: state === RUN_STATE.PASSED,
    code: exited,
    out: String(stdout ?? "").replace(/\r\n/g, "\n"),
    err: String(stderr || (error && error.message) || "").trim(),
    state,
    spawnError: state === RUN_STATE.COULD_NOT_RUN && typeof error.code === "string" ? error.code : null,
    signal: error && typeof error.signal === "string" ? error.signal : null,
    label: `git ${args.join(" ")}`,
  };
}

/** `git -C <repo> <args>` as a promise of its exit code, stdout and stderr. Never throws for a non-zero exit.
 *
 *  THE THREE ENDS (queue row 1734) come from `gitEnd`: `state` is `passed`, `failed` or `could-not-run`; `code` is a
 *  NUMBER only when a process exited; `spawnError` carries the spawn failure's own code when nothing started, and
 *  `signal` names a child that was killed and so has no exit code either. This function used to resolve `code: 1`
 *  for any error that was not a number, which made a git that NEVER STARTED answer "exit 1" - and exit 1 is git
 *  grep's own "no match". A missing binary therefore reported the snippet GONE, the one answer this file's header
 *  promises never to guess: "Reporting `gone` because git was missing would delete a finding that is still there."
 */
export function gitInRepo(repo, args, { timeout = BUG_GREP_TIMEOUT_MS, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", String(repo), ...args],
      { timeout, maxBuffer, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } },
      (err, stdout, stderr) => resolve(gitEnd({ error: err, stdout, stderr, args })),
    );
  });
}

/** The grep hits a `git grep -n` answer carries: `{file, line}`, in git's own order, deduped by place. */
export function grepHits(out, max = BUG_CHECK_HITS_MAX) {
  const hits = [];
  const seen = new Set();
  for (const raw of String(out ?? "").split("\n")) {
    const m = /^(.*?):(\d+):/.exec(raw);
    if (!m) continue;
    const key = `${m[1]}:${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ file: m[1], line: Number(m[2]) });
    if (hits.length >= max) break;
  }
  return hits;
}

const oneLine = (s, n = 160) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Re-read one anchor against a project's working tree and answer present, moved or gone with the output that says
 * why. `runGit` is injectable so a test can prove the refusal path without a broken git on the machine.
 */
export async function recheckAnchor({ repo, anchor, project = "", by = "reader", now = Date.now(), runGit = gitInRepo } = {}) {
  const at = new Date(now).toISOString();
  const noted = pickAnchor(anchor);
  if (!noted) {
    return { ok: false, status: 409, error: "this entry carries no anchor (a file and the snippet quoted from it), so there is nothing to re-read" };
  }
  const root = path.resolve(String(repo || ""));
  if (!repo || !existsSync(root)) {
    return { ok: false, status: 409, error: `the project's working tree is not there: ${root || "(no path)"} - this panel does not scan that project` };
  }
  const inside = anchorPathIn(root, noted.file);
  if (!inside.ok) return { ok: false, status: 400, error: inside.error };

  const lines = [];
  lines.push(`rechecked ${at} by ${by}`);
  lines.push(`project ${project || path.basename(root)} at ${root.replace(/\\/g, "/")}`);
  lines.push(`anchor ${inside.rel} on ${noted.commit ? `commit ${noted.commit}` : "no recorded commit"}`);

  // The working tree's own head is the other half of "on which commit": the anchor says where it was found, this says
  // where the tree stands now. Best effort - a repo with no commits still gets a file read.
  let head = null;
  const rev = await runGit(root, ["rev-parse", "--short", "HEAD"]);
  if (rev.state === RUN_STATE.PASSED && rev.out.trim()) head = rev.out.trim();
  lines.push(`working tree at ${head ? `commit ${head}` : "no commit it could name"}`);

  // ---- the anchored file's own read ---------------------------------------------------------------
  let fileLines = 0;
  let fileState = "missing";
  if (existsSync(inside.path)) {
    let size = 0;
    try {
      size = statSync(inside.path).size;
    } catch {
      size = 0;
    }
    if (size > BUG_ANCHOR_READ_MAX_BYTES) {
      fileState = "too big";
      lines.push(`read ${inside.rel}: ${size} bytes is larger than the ${BUG_ANCHOR_READ_MAX_BYTES}-byte cap, so the snippet was not looked for in it`);
    } else {
      let text = "";
      try {
        text = readFileSync(inside.path, "utf8");
      } catch (err) {
        fileState = "unreadable";
        lines.push(`read ${inside.rel}: could not be read (${oneLine((err && err.message) || err)})`);
      }
      if (fileState !== "unreadable") {
        fileLines = text.replace(/\r\n/g, "\n").split("\n").length;
        const atLine = snippetLineIn(text, noted.snippet);
        lines.push(`snippet ${JSON.stringify(oneLine(anchorSnippetKey(noted.snippet), 200))}`);
        if (atLine) {
          fileState = "found";
          lines.push(`read ${inside.rel} (${fileLines} lines): the snippet is at line ${atLine}`);
          lines.push("answer: present");
          return {
            ok: true,
            at,
            by,
            state: "present",
            file: inside.rel,
            line: atLine,
            foundIn: [{ file: inside.rel, line: atLine }],
            files: 1,
            head,
            needle: anchorNeedle(noted.snippet),
            output: lines.join("\n").slice(0, BUG_CHECK_OUTPUT_MAX),
          };
        }
        fileState = "not found";
        lines.push(`read ${inside.rel} (${fileLines} lines): the snippet is not in it`);
      }
    }
  } else {
    lines.push(`read ${inside.rel}: the file is not in the working tree`);
  }

  // ---- the search for it somewhere else -----------------------------------------------------------
  const needle = anchorNeedle(noted.snippet);
  if (!needle) {
    lines.push("search: the snippet has no line long enough to search for, so the check cannot answer moved or gone");
    lines.push("answer: unanswered");
    return { ok: false, status: 409, error: "the anchor's snippet is too short to search the working tree for", output: lines.join("\n").slice(0, BUG_CHECK_OUTPUT_MAX) };
  }
  lines.push(`search: git grep -F -n -I -- ${JSON.stringify(oneLine(needle, 200))}`);
  const grep = await runGit(root, ["grep", "-F", "-n", "-I", "--", needle]);
  const grepLabel = { label: "git grep -F -n -I" };
  if (grep.state === RUN_STATE.PASSED) {
    const hits = grepHits(grep.out);
    const total = grep.out.split("\n").filter((l) => /^(.*?):(\d+):/.test(l)).length;
    lines.push(`found in ${total} place${total === 1 ? "" : "s"}${hits.length < total ? ` (first ${hits.length} named)` : ""}: ${hits.map((h) => `${h.file}:${h.line}`).join(", ")}`);
    const first = hits[0] || null;
    lines.push(`answer: moved${first ? ` (now ${first.file}:${first.line})` : ""}`);
    return {
      ok: true,
      at,
      by,
      state: "moved",
      file: inside.rel,
      line: first ? first.line : 0,
      foundIn: hits,
      files: total,
      head,
      needle,
      output: lines.join("\n").slice(0, BUG_CHECK_OUTPUT_MAX),
    };
  }
  // Exit 1 is git grep's own "no match", and it is the ONLY answer that means gone. A command that never started
  // used to arrive here as a fabricated 1 and answered "gone" for a snippet that was still in the file, which is the
  // one reading this module's header refuses: "Reporting `gone` because git was missing would delete a finding that
  // is still there."
  if (grep.state === RUN_STATE.FAILED && grep.code === 1) {
    lines.push("search: no match in the working tree (git grep exit 1)");
    lines.push("answer: gone");
    return {
      ok: true,
      at,
      by,
      state: "gone",
      file: inside.rel,
      line: 0,
      foundIn: [],
      files: 0,
      head,
      needle,
      output: lines.join("\n").slice(0, BUG_CHECK_OUTPUT_MAX),
    };
  }
  const unanswered = runLine(grep, grepLabel);
  lines.push(`search: ${unanswered}`);
  lines.push("answer: unanswered");
  return {
    ok: false,
    status: 503,
    error: `the working tree could not be searched (${unanswered})${grep.err ? `: ${oneLine(grep.err, 200)}` : ""}`,
    output: lines.join("\n").slice(0, BUG_CHECK_OUTPUT_MAX),
  };
}
