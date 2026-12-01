// Running a stage's SELF-CHECK - the one command a definition says proves the output that stage just wrote.
//
// WHY THIS IS A MODULE AND NOT A LINE IN A STAGE WORKER. The reader's ruling on the definition split is that the panel
// is the RUNTIME home of a pipeline definition and the authoring repository is not read at run time. The check is part
// of the definition (a role's `self_check`), so it arrives with the import (lib/pipeline-bundle.js carries it), and
// the runner executes the string the RUNTIME copy holds. Nothing here opens the authoring repository, resolves an
// artifact, or re-words a command: the string is run exactly as the document wrote it, in the tree the stage ran in.
//
// Four rules decide the shape:
//
//   1. The command is run VERBATIM, through a POSIX shell, in the stage's own tree. The documents are shell lines
//      (`jq -se ... out/Q1/records.jsonl`, `test -s out/report.html`), so a shell is the only honest executor; a split
//      into argv would execute something the document does not say.
//   2. It is BOUNDED. A check that hangs must not hold a run, so the child has a timeout and is killed with its tree
//      (lib/child-tree.js owns that discipline for every other child this panel starts).
//   3. A result is a RECORD, never a throw: `{command, reports, tree, at, ran, exitCode, ...}`. A check that could not
//      be started says `ran: false` and why, which is a different fact from a check that ran and failed.
//   4. The record carries what the document says the check REPORTS (`reports`: command, exit_code, stdout_sha256 in
//      every document seen so far), plus the few readings a reader needs to judge it: the stdout's first line (a
//      check like `jq -r '.kind' ... | sort -u | wc -l` passes whatever it prints, so the NUMBER is the answer), the
//      byte count, and the stderr's first line. A hash alone cannot be read by a person.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

import { childExec } from "./child-tree.js";

// A check is a proof step, not the stage's work: a minute is generous for the jq/test/grep commands the documents
// carry, and a check still running after it is a check that will never answer.
export const SELF_CHECK_TIMEOUT_MS = 60_000;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The stage's check, as the loader carries it: `{command, reports}` or null. Exported so a caller that only wants to
// know WHETHER a stage declares one (a card, a start request) does not reach into the stage object's shape.
export function selfCheckOf(stage) {
  const raw = isObject(stage) && isObject(stage.selfCheck) ? stage.selfCheck : null;
  const command = text(raw && raw.command);
  if (!command) return null;
  return {
    command,
    reports: Array.isArray(raw.reports) ? raw.reports.map(text).filter(Boolean) : [],
  };
}

// The shells to try, in order. On this host a panel started from a shortcut or Explorer has no MSYS `bash` on PATH -
// only the Git for Windows `cmd` folder is there, which holds git.exe and not bash - so an executor that trusts `bash`
// alone fails on the host that runs the panel. An env override wins, then PATH, then the standard Git-for-Windows
// locations, then the POSIX path.
function shellCandidates() {
  const named = text(process.env.WTGUI_SELF_CHECK_SHELL);
  const out = named ? [named] : [];
  out.push("bash");
  if (process.platform === "win32") {
    for (const root of [process.env.ProgramFiles, process.env.ProgramW6432, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]) {
      if (!root) continue;
      out.push(path.join(root, "Git", "bin", "bash.exe"));
      out.push(path.join(root, "Git", "usr", "bin", "bash.exe"));
    }
  } else {
    out.push("/bin/bash", "/usr/bin/bash", "sh");
  }
  return [...new Set(out.filter(Boolean))];
}

// One shell, one command. `childExec` is the panel's tracked exec: it bounds the child AND kills the tree it started,
// which is what keeps a check from outliving its run.
async function runInShell(command, { tree, timeoutMs }) {
  const tried = [];
  for (const shell of shellCandidates()) {
    try {
      const result = await childExec(shell, ["-c", command], { cwd: tree, timeout: timeoutMs });
      return { shell, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? ""), exitCode: 0, timedOut: false, tried };
    } catch (error) {
      const code = error && error.code;
      // A shell that is not on this host is the ONE case that tries the next candidate: a command that ran and exited
      // 127 is a check whose own words were wrong, and re-running it through a second shell would just fail twice.
      if (code === "ENOENT") {
        tried.push(shell);
        continue;
      }
      return {
        shell,
        stdout: String((error && error.stdout) ?? ""),
        // `execFile` does not always carry `stderr` on the rejection even though the child wrote one (measured on this
        // host: `error.stderr` empty, the text sitting after the first line of `error.message`), so the message is the
        // fallback. A failed check with no readable reason is the one record a reader cannot act on.
        stderr:
          String((error && error.stderr) ?? "") ||
          String((error && error.message) || "")
            .split("\n")
            .slice(1)
            .join("\n")
            .trim(),
        // `childExec` rejects a timeout with its own error (`killed` plus a sentence naming the tree); execFile's own
        // rejection carries `killed` when a signal took the child.
        exitCode: typeof code === "number" ? code : null,
        timedOut: Boolean(error && (error.timedOut || error.killed)),
        tried,
      };
    }
  }
  return { shell: null, missing: true, tried };
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// First line, clipped: a check that prints a number or `true` is readable in one line, and a stack trace is not what a
// record should grow to hold.
function firstLine(value, limit = 200) {
  const line = String(value ?? "").replace(/\r/g, "").split("\n").map((part) => part.trim()).find(Boolean) || "";
  return line.length > limit ? `${line.slice(0, limit)}...` : line;
}

// The record. `stage` is the loaded stage (its `selfCheck` is the command), `tree` the directory the stage ran in.
//
// `ran` is false only when the command never started: no check declared, no tree, or no shell on this host. A command
// that started and exited non-zero is `ran: true` with `exitCode` set - the check answered, and its answer was no.
export async function runStageSelfCheck(stage, { tree = null, timeoutMs = SELF_CHECK_TIMEOUT_MS, at = new Date() } = {}) {
  const check = selfCheckOf(stage);
  const where = text(tree);
  const stamp = at instanceof Date ? at.toISOString() : String(at ?? "");
  const base = {
    stage: text(isObject(stage) && stage.id) || null,
    tree: where || null,
    at: stamp,
    command: check ? check.command : null,
    reports: check ? check.reports : [],
  };
  if (!check) return { ...base, ran: false, exitCode: null, reason: "the stage declares no self-check" };
  if (!where) return { ...base, ran: false, exitCode: null, reason: "no tree was named for the check to run in" };
  if (!existsSync(where)) return { ...base, ran: false, exitCode: null, reason: `${where} is not there, so the check was not run` };

  const run = await runInShell(check.command, { tree: where, timeoutMs });
  if (run.missing) {
    return { ...base, ran: false, exitCode: null, reason: `no usable shell was found (tried ${run.tried.join(", ") || "none"})` };
  }
  return {
    ...base,
    ran: true,
    shell: run.shell,
    exitCode: run.exitCode,
    timedOut: Boolean(run.timedOut),
    stdoutSha256: sha256(run.stdout),
    stdoutBytes: Buffer.byteLength(run.stdout, "utf8"),
    stdoutLine: firstLine(run.stdout),
    stderrLine: firstLine(run.stderr),
  };
}
