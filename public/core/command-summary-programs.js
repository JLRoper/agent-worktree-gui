// core/command-summary-programs.js - the non-git half of the permission card's reading: what a program other than
// git is about, and the effects a reader is actually deciding about.
//
// CUT 2 of public/core/command-summary.js (row 524, Wave A rank 22 of
// docs/reports/module-separation-2026-11-28.html, whose card names the range 632-870: the programs outside git and
// the effects). Moved verbatim from that file at f6d210da, lines 412-647: cut 1 (row 523) had already lifted the git
// reading out, and the 220-line offset from the card's 632 is that cut's removal, so this is the card's own text.
//
// THREE DECLARATIONS TRAVELLED WITH IT, the rule cut 1 used for pathsOf and countOf. SUBJECT_MAX (line 58), clip
// (64-67) and isDevNull (69) sit above the card's range and both halves read them: nonGitStep clips a subject and
// the parent clips its lead line, outsideRepo drops /dev/null through isDevNull and the parent's split reads the
// same helper for a redirect's target. A helper shared across a seam cannot stay on one side of it, so six lines
// came along and the entry point reads clip and isDevNull back off this object.
//
// WHAT IT PUBLISHES. One object, `wtCommandSummaryPrograms`, on globalThis: the non-git step reader, the tables the
// effect reading sorts and judges with, and the line readers the parent's summarize still calls. It carries countOf
// and pathsOf in from public/core/command-summary-git.js, which has to be evaluated first, and it is loaded BEFORE
// public/core/command-summary.js, which destructures what it needs the moment it runs. `wtCommandSummary` itself is
// still published by the entry point alone, with exactly its four names (MAX_CONSEQUENTIAL, html, splitSteps,
// summarize) for public/board/approvals.js and test/approval-command-summary.test.js.

(function (root) {
  "use strict";

  // THE GIT READING is public/core/command-summary-git.js (cut 1, row 523), loaded before this script in
  // public/index.html: the non-git steps count paths with the same two helpers the git step does.
  const { countOf, pathsOf } = root.wtCommandSummaryGit;

  const SUBJECT_MAX = 72;

  const clip = (s, n = SUBJECT_MAX) => {
    const t = String(s ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, Math.max(0, n - 3))}...` : t;
  };

  const isDevNull = (p) => /^\/(dev\/)?null$/i.test(String(p || "")) || /^nul$/i.test(String(p || ""));

  // ---------- programs outside git ----------
  const READS = new Set([
    "cat", "bat", "head", "tail", "less", "more", "wc", "ls", "dir", "pwd", "echo", "printf", "true", "false",
    "date", "which", "whereis", "grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "jq", "sort", "uniq", "cut",
    "tr", "diff", "cmp", "file", "stat", "du", "df", "tree", "sleep", "test", "printenv", "whoami", "hostname",
    "nslookup", "dig", "ping", "traceroute", "uname", "id", "groups", "ps", "top", "history", "cd", "set",
    "export", "unset", "true",
  ]);
  const HTTP_READS = new Set(["curl", "wget", "http", "httpie"]);
  const HTTP_WRITE_METHODS = /^(POST|PUT|PATCH|DELETE)$/i;

  function hostOf(token) {
    const m = /^(?:https?|ftp):\/\/([^/\s]+)/i.exec(token) || /^([a-z0-9_.-]+\.[a-z]{2,})(?::\d+)?/i.exec(token);
    return m ? m[1].replace(/^.*@/, "") : "";
  }

  function nonGitStep(program, args, display) {
    const paths = pathsOf(args);
    const first = paths[0] || "";
    switch (program) {
      case "rm":
      case "rmdir":
      case "unlink":
      case "del":
      case "erase":
        return { text: `${program}: ${countOf(paths) || "nothing named here"}`, writes: true, kinds: [["delete", "deletes files or directories"]] };
      case "mv":
        return { text: `mv: ${paths.length > 1 ? "this path, to a new name" : "nothing named here"}`, writes: true, kinds: [] };
      case "cp":
        return {
          text: `cp: ${paths.length > 1 ? "this path, to that one" : paths.length ? "this path, to a copy" : "nothing named here"}`,
          writes: true,
          kinds: [],
        };
      case "mkdir":
        return { text: `mkdir: ${countOf(paths, "directory") || "nothing named here"}`, writes: true, kinds: [] };
      case "touch":
      case "chmod":
      case "chown":
      case "ln":
        return { text: `${program}: ${countOf(paths) || "nothing named here"}`, writes: true, kinds: [] };
      case "sed": {
        const inPlace = args.some((a) => /^-[a-z]*i/.test(a) || a === "--in-place" || a.startsWith("--in-place="));
        return {
          text: inPlace ? `sed -i: rewrites ${countOf(paths) || "this file"} in place` : "sed: rewrites these lines on their way through",
          writes: inPlace,
          kinds: [],
        };
      }
      case "grep":
      case "rg":
      case "ag":
      case "ack": {
        const pattern = args.find((a) => !a.startsWith("-"));
        return {
          text: `${program}: a search${pattern ? ` for "${clip(pattern, 40)}"` : ""}${paths.length > 1 ? ` in ${paths.length - (pattern ? 1 : 0)} paths` : ""}`,
          writes: false,
          kinds: [],
        };
      }
      case "find": {
        const del = args.some((a) => a === "-delete");
        return {
          text: `find: walks ${first || "this tree"}${del ? ", deleting what it matches" : ""}`,
          writes: del,
          kinds: del ? [["delete", "deletes what it matches"]] : [],
        };
      }
      case "curl":
      case "wget":
      case "http":
      case "httpie": {
        const url = args.find((a) => /^(?:https?|ftp):\/\//i.test(a)) || first;
        const host = hostOf(url);
        const methodFlag = args.find((a) => a === "-X" || a === "--request");
        const methodAt = methodFlag ? args[args.indexOf(methodFlag) + 1] || "" : "";
        const body = args.some((a) => a === "-d" || a === "--data" || a.startsWith("--data") || a === "-F" || a === "--form");
        const writes = HTTP_WRITE_METHODS.test(methodAt) || body;
        const what = writes ? "sends a change to" : "a request to";
        return {
          text: `${program}: ${what} ${host || "a URL"}`,
          writes,
          kinds: writes ? [["server", `sends a change to ${host || "the server"}`]] : [],
          host,
          port: portOf(url),
        };
      }
      case "ssh":
      case "scp":
      case "sftp":
      case "rsync": {
        const host = hostOf(first) || first;
        return {
          text: `${program}: ${program === "ssh" ? "a shell on" : "copies to"} ${host || "a host"}`,
          writes: program !== "ssh",
          kinds: program === "ssh" ? [] : [["outside", `writes on ${host || "another machine"}`]],
          host,
          port: portOf(first),
        };
      }
      case "kubectl": {
        const verb = first;
        const name = paths[1] || "";
        return {
          text: `kubectl: ${verb || "reads"}${name ? ` ${name}` : ""} on this cluster`,
          writes: !/^(get|describe|logs|top|explain|version|api-resources|config)$/i.test(verb),
          kinds: [],
        };
      }
      case "docker":
      case "podman": {
        const verb = first;
        return {
          text: `${program}: ${verb || "no subcommand"}${paths[1] ? ` ${paths[1]}` : ""}`,
          writes: !/^(ps|images|logs|inspect|version|top|stats)$/i.test(verb),
          kinds: [],
        };
      }
      case "npm":
      case "pnpm":
      case "yarn":
      case "npx": {
        const verb = first;
        const script = paths[1] || "";
        return {
          text: `${program}${verb ? ` ${verb}` : ""}: ${script || "this tree's scripts"}`,
          writes: true,
          kinds: [],
        };
      }
      case "node":
      case "python":
      case "python3":
      case "ruby":
      case "perl":
      case "bash":
      case "sh":
      case "zsh":
      case "powershell":
      case "pwsh": {
        const script = paths[0] || "";
        return {
          text: `${program}: ${script ? `runs ${clip(script, 50)}` : "runs a script inline"}`,
          writes: true,
          kinds: [],
        };
      }
      case "psql":
      case "sqlplus":
      case "mysql":
      case "sqlcmd":
        return { text: `${program}: a query on ${first || "a database"}`, writes: true, kinds: [] };
      case "systemctl":
      case "service":
        return { text: `${program}: ${first || "a unit"}`, writes: true, kinds: [] };
      case "kill":
      case "taskkill":
      case "pkill":
        return { text: `${program}: stops a process`, writes: true, kinds: [] };
      case "cd":
        return { text: `cd: into ${first || "this directory"}`, writes: false, kinds: [] };
      default:
        break;
    }
    const reads = READS.has(program) || HTTP_READS.has(program);
    // A step whose first word is a file (./tools/verify.mjs, ../scripts/x.sh) is a script being run, not a program
    // with a subject: naming the file is the plain reading of it.
    if (/\.(mjs|cjs|js|ts|sh|bash|py|rb|pl|ps1)$/i.test(display)) {
      return { text: `${display}: runs this script`, writes: true, kinds: [] };
    }
    const subject = first ? clip(first, 48) : args.length ? clip(args[0], 48) : "no argument";
    return { text: `${display}: ${subject}`, writes: !reads, kinds: [] };
  }

  // ---------- the effects ----------
  const KIND_TEXT = {
    delete: "deletes files",
    rewrite: "rewrites history",
    push: "pushes to a remote",
    outside: "writes outside the repo",
    root: "runs as root (sudo)",
    server: "sends a change to a server",
  };
  const KIND_ORDER = ["delete", "rewrite", "push", "prod", "port", "outside", "root", "server"];
  const DANGER = new Set(["delete", "rewrite", "push", "prod", "outside", "root"]);

  // WHAT EARNS A ROW OF ITS OWN. The brief's seven: a delete, a history rewrite, a push, a write outside the repo, a
  // PROD or live-port action, a network fetch, a package install - and root, because a step that runs as sudo can
  // change anything the reader owns and folding it into `harmless` would be a lie. Everything else folds.
  const CONSEQUENTIAL = new Set(["delete", "rewrite", "push", "prod", "port", "outside", "root", "server"]);
  const NETWORK = new Set(["curl", "wget", "http", "httpie", "ssh", "scp", "sftp", "rsync", "nc", "telnet", "gh"]);
  const NETWORK_GIT = new Set(["fetch", "pull", "clone", "ls-remote", "push", "submodule"]);
  const PACKAGE_MANAGERS = new Set([
    "npm", "pnpm", "yarn", "bun", "pip", "pip3", "pipx", "apt", "apt-get", "brew", "choco", "winget", "gem", "cargo",
    "go", "dotnet", "nuget", "composer", "poetry", "conda", "mvn", "gradle",
  ]);
  const INSTALL_VERB = /^(install|i|ci|add|sync|update|upgrade|restore|get|fetch)$/i;

  function portOf(token) {
    const t = String(token || "");
    const url = /^[a-z]+:\/\/[^\s/:]+:(\d{2,5})\b/i.exec(t);
    if (url) return url[1];
    const hostPort = /(?:^|[/@])(?:[a-z0-9_.-]+|\[[0-9a-f:]+\]):(\d{2,5})\b/i.exec(t);
    return hostPort ? hostPort[1] : "";
  }

  // The port a step names: an explicit `--port 8642`, or a host:port in any of its words. `-p` is left alone here
  // because half the programs in a shell take it for something else; the whole-line search still reads it.
  function stepPortOf(text) {
    const flag = /--port[= ](\d{2,5})\b/.exec(String(text || ""));
    if (flag) return flag[1];
    for (const token of String(text || "").split(/\s+/)) {
      const p = portOf(token);
      if (p) return p;
    }
    return "";
  }

  function prodToken(text) {
    const m = /\b(prod(?:uction)?(?:[-_.]?[a-z0-9]+)*)\b/i.exec(String(text || ""));
    return m ? m[1] : "";
  }

  function normalizePath(p) {
    return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
  }

  function outsideRepo(path, rootDir) {
    const p = normalizePath(path);
    if (!p) return false;
    if (isDevNull(p)) return false;
    if (!p.startsWith("/") && !/^[a-z]:\//i.test(p)) return false;
    const root = normalizePath(rootDir);
    if (!root) return true;
    return !(p.toLowerCase() === root.toLowerCase() || p.toLowerCase().startsWith(`${root.toLowerCase()}/`));
  }

  root.wtCommandSummaryPrograms = {
    CONSEQUENTIAL, DANGER, INSTALL_VERB, KIND_ORDER, KIND_TEXT, NETWORK, NETWORK_GIT, PACKAGE_MANAGERS,
    clip, isDevNull, nonGitStep, normalizePath, outsideRepo, portOf, prodToken, stepPortOf,
  };
})(typeof window !== "undefined" ? window : globalThis);
