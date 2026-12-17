// focus-window.js - bring the browser window that ALREADY shows a delivered file to the front.
//
// WHY THIS FILE EXISTS. A delivered report opened from the panel inside the last five minutes used to answer `reused`
// and start nothing: the row said "already open ... not opened again, this click started nothing". The reader's click
// was asking to READ that page, and the panel answered with a sentence about its own book mark. A page cannot focus
// another tab - there is no API for it, and `window.focus` across tabs is not a thing - but this process runs on the
// reader's own Windows host, so it can do what a page cannot:
//
//   1. list the running browser processes and keep the ones that own a top-level window (Edge and Chrome give each
//      window its own browser process, so a process's `MainWindowTitle` is a window's title);
//   2. match the window whose title carries the document's own `<title>` (or, when the file has none, its name);
//   3. restore it and select the tab whose UI Automation name is that title, then activate the window through the
//      shell (WScript.Shell's AppActivate) and report what the shell answered.
//
// WHAT IT DOES NOT DO, and why that is stated rather than hidden:
//   * there is no debug port to ask a tab its URL - that is what a scratch `--user-data-dir` is for, and launching a
//     second browser to hold one is the defect this fix is for;
//   * a title search can raise a window that merely shares the words. The browser PROCESS name, the document's own
//     `<title>` as the primary needle and the file's name only as the second keep that small; the answer names the
//     window that was raised, and the fallback (a fresh tab) is never worse than the silent no-op it replaces;
//   * Firefox's chrome is a different tree (UI Automation does not expose its tabs as TabItems), so a Firefox reader
//     gets the fallback: the URL is launched again and the browser raises its own window.
//
// WHY A COMPILED P/Invoke IS NOT HERE. The row that asked for this named user32's SetForegroundWindow through Add-Type,
// and that shape was built and measured first: on this host the Add-Type compile alone cost 4 to 6 s per click (each
// click is a fresh process, and the compiler's output is re-scanned every time), which is longer than the click can be
// allowed to wait - the focus attempt would time out and fall back to a second tab more often than it worked. The
// shell's own activation (WScript.Shell AppActivate, the same user32 activation behind a COM object) plus UI
// Automation for the restore and the tab select costs no compile at all, and is what runs below.
//
// WINDOWS-ONLY, NO HARD DEPENDENCY. The platform, the shell and the runner are parameters, so the decision is provable
// off Windows: `focusExistingWindow` answers `{ focus: "none", why }` on any other platform and the caller falls back.
// The runner is injected, so a test drives it without a desktop, and the real one is a bounded `execFile` of
// PowerShell with an -EncodedCommand: no shell, no quoting, and the title rides an environment variable so a title
// carrying quotes, newlines or a semicolon cannot become script.
//
// THE CLICK IS NEVER LEFT WAITING ON A DESKTOP THAT DOES NOT ANSWER. The spawn carries `timeout` (FOCUS_TIMEOUT_MS);
// a script still running then is killed and answers "timed out", which is the reopen fallback's path. Measured on this
// host 2026-12-17, a live Edge window from a node parent: 1.5 to 3.4 s under PowerShell 7 with this script - and 6.1 s
// once while the browser gate was running, which is why the ceiling is 12 s rather than the 6 s the first build used:
// a raise that is cut short becomes a second tab, so the bound has to clear the loaded case, not the idle one. Windows
// PowerShell 5.1 started 1.2 to 4.8 s on an idle call alone, so PowerShell 7 is resolved first when it is installed.
import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import path from "node:path";

export const FOCUS_TIMEOUT_MS = 12000;
export const FOCUS_TITLES_ENV = "WAG_FOCUS_TITLES";
export const FOCUS_TAB_ENV = "WAG_FOCUS_TAB";
// The browser processes a delivered file can be showing in. Edge and Chrome give each top-level window its own browser
// process, which is what makes a per-process main window a per-window candidate.
export const BROWSER_PROCESSES = ["msedge", "chrome"];
// A title shorter than this is a coincidence waiting to happen ("a", "ok", "test"), so it is not searched for.
export const MIN_TITLE_LENGTH = 3;
const MAX_TITLE_LENGTH = 200;
const TITLE_READ_BYTES = 128 * 1024;

// ---- the document's own title ----------------------------------------------------------------------------------
/** The text of the first `<title>` element, collapsed to one line. "" when the document has none. */
export function titleFromHtml(text) {
  const m = String(text == null ? "" : text).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return "";
  return String(m[1])
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
}

// The head of a file, not the file: a delivered report can be tens of megabytes and this read happens on every reuse.
function readHead(file, maxBytes = TITLE_READ_BYTES) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** The `<title>` of a file on disk, or "" when it cannot be read or has none. `read` is injected by the tests. */
export function titleOfFile(file, { read = readHead } = {}) {
  try {
    return titleFromHtml(read(file));
  } catch {
    return "";
  }
}

/**
 * What a window title is searched FOR, most specific first: the document's own title, then the file's name. A title
 * under MIN_TITLE_LENGTH is dropped rather than searched - a one-word window match is a coincidence, not an identity.
 */
export function focusCandidates(title, target) {
  const out = [];
  const seen = new Set();
  const push = (value) => {
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    if (text.length < MIN_TITLE_LENGTH) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(text.slice(0, MAX_TITLE_LENGTH));
  };
  push(title);
  push(path.basename(String(target || "").replace(/[\\/]+$/, "")));
  return out;
}

// ---- the shell --------------------------------------------------------------------------------------------------
// PowerShell 7 starts in under a second where Windows PowerShell 5.1 takes one to five on this host, and both load UI
// Automation. The candidates are checked as files (PowerShell 7's install root is a choice this machine made);
// "powershell.exe" is named bare because %SystemRoot%\System32 is on every PATH.
export function resolvePowerShell({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (platform !== "win32") return null;
  const candidates = [];
  if (env.PWSH_PATH) candidates.push(env.PWSH_PATH);
  if (env.ProgramFiles) candidates.push(path.join(env.ProgramFiles, "PowerShell", "7", "pwsh.exe"));
  if (env["ProgramFiles(x86)"]) candidates.push(path.join(env["ProgramFiles(x86)"], "PowerShell", "7", "pwsh.exe"));
  for (const bin of candidates) {
    try {
      if (bin && exists(bin)) return bin;
    } catch {
      /* an unreadable candidate is not a found one */
    }
  }
  return "powershell.exe";
}

// ---- the script -------------------------------------------------------------------------------------------------
// ONE constant: nothing from a request is ever interpolated into it. The titles and the tab's name ride environment
// variables, and the whole script is handed to the shell as an -EncodedCommand (base64 UTF-16LE), so a window title
// carrying a quote, a newline or a semicolon is a string in the environment rather than code.
//
// Every .NET call below is an ASSEMBLY LOAD or a COM object, never a compile: that is the difference between 1.5 s and
// 6 s on this host (see the header).
const POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
$answer = [ordered]@{ attempted = $true; matched = 0; raised = $false; selected = $false; active = $false; window = ''; why = '' }
$titles = @()
if ($env:WAG_FOCUS_TITLES) { $titles = @($env:WAG_FOCUS_TITLES -split "` + "`n" + String.raw`" | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -ge 3 }) }
$tab = [string]$env:WAG_FOCUS_TAB
try {
  if ($titles.Count -eq 0) {
    $answer.why = 'no title to match a window by'
  } else {
    $hit = $null
    foreach ($proc in @(Get-Process -Name msedge,chrome -ErrorAction SilentlyContinue)) {
      if (-not $proc.MainWindowTitle) { continue }
      foreach ($needle in $titles) {
        if ($proc.MainWindowTitle.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $hit = $proc; break }
      }
      if ($hit) { break }
    }
    if (-not $hit) {
      $answer.why = 'no browser window carried that title'
    } else {
      $answer.matched = 1
      $answer.window = [string]$hit.MainWindowTitle
      try {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($hit.MainWindowHandle)
        # RESTORE FIRST: a minimized window is still activated by the shell but stays minimized, and the reader asked
        # to READ the page. WindowPattern's Normal state is the restore, and it needs no compiled P/Invoke.
        try {
          $windowPattern = $root.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
          $windowPattern.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
        } catch {
          # A window that exposes no WindowPattern is already restored; this is not a failure to raise it.
        }
        if ($tab) {
          # The window's own title BEGINS with the page that is in front (Edge writes "<page> and N more pages - ..."),
          # so when that is the page asked for the tab is already selected and the search is skipped.
          if ($answer.window.StartsWith($tab, [System.StringComparison]::OrdinalIgnoreCase)) {
            $answer.active = $true
          } else {
            $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
            $tabs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
            foreach ($item in $tabs) {
              # Edge appends state to a tab's name (" - Memory usage - 464 MB"), so the tab is the one whose name
              # STARTS WITH the document's title; an exact match is tried first because it is the cheaper test.
              $name = [string]$item.Current.Name
              if ($name -and ($name.Equals($tab, [System.StringComparison]::OrdinalIgnoreCase) -or $name.StartsWith($tab, [System.StringComparison]::OrdinalIgnoreCase))) {
                $selection = $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
                $selection.Select()
                $answer.selected = $true
                break
              }
            }
          }
        }
      } catch {
        if (-not $answer.why) { $answer.why = 'the window could not be prepared: ' + $_.Exception.Message }
      }
      # THE ACTIVATION. WScript.Shell's AppActivate is the shell's own "bring this window forward" (a COM object over
      # the same user32 activation), and its answer is the one this route reports.
      try {
        $shell = New-Object -ComObject WScript.Shell
        $answer.raised = [bool]$shell.AppActivate([int]$hit.Id)
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
      } catch {
        if (-not $answer.why) { $answer.why = 'the window could not be activated: ' + $_.Exception.Message }
      }
      if (-not $answer.raised -and -not $answer.why) { $answer.why = 'the shell refused to activate the window' }
    }
  }
} catch {
  $answer.why = [string]$_.Exception.Message
}
$answer | ConvertTo-Json -Compress
`;

/** The one script, for a test or a reader to read. Nothing here is request-derived. */
export function focusScript() {
  return POWERSHELL;
}

/** The argv the shell is given for this script: no shell, no quoting, the script in one base64 argument. */
export function encodedCommand(script = POWERSHELL) {
  return ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
}

// The real runner: one bounded child process. It resolves to stdout; a nonzero exit or a timeout rejects, which is the
// caller's "could not focus" path rather than an exception in the route.
export function runPowerShell(script, { bin = resolvePowerShell(), env = process.env, timeoutMs = FOCUS_TIMEOUT_MS, exec = execFile } = {}) {
  return new Promise((resolve, reject) => {
    if (!bin) {
      reject(new Error("no PowerShell on this platform"));
      return;
    }
    exec(
      bin,
      encodedCommand(script),
      { timeout: timeoutMs, windowsHide: true, encoding: "utf8", maxBuffer: 256 * 1024, env: { ...env } },
      (error, stdout) => {
        if (error) {
          // execFile reports a timeout as an error with `killed` set; that sentence is the caller's `why`.
          reject(new Error(error.killed ? `the window search timed out after ${timeoutMs} ms` : String(error.message || error)));
          return;
        }
        resolve(String(stdout || ""));
      },
    );
  });
}

function parseAnswer(stdout) {
  const text = String(stdout || "").trim();
  if (!text) return null;
  // The script prints ONE line of JSON. PowerShell can write a warning before it, so the LAST line that starts with
  // `{` is taken rather than the whole buffer.
  const lines = text.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith("{")) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* a line that looks like JSON and is not: keep looking */
    }
  }
  return null;
}

/**
 * Try to raise the window that already shows this file.
 *
 * Answers `{ attempted, focus, why, window, selected, active, matched }`:
 *   focus: "raised"  the window was brought to the front (and the tab selected, when it was not already in front);
 *   focus: "none"    nothing was raised, and `why` says which half failed - no title, no window, a refusal, a timeout.
 * `run` is the child-process runner (injected by the tests); `title` skips the file read when the caller already has
 * the document's title.
 */
export async function focusExistingWindow(target, { platform = process.platform, title = null, run = runPowerShell, timeoutMs = FOCUS_TIMEOUT_MS, env = process.env, log = () => {} } = {}) {
  if (platform !== "win32") {
    return { attempted: false, focus: "none", why: "focus is a Windows-only path", window: "", selected: false, active: false, matched: 0 };
  }
  const docTitle = title == null ? titleOfFile(target) : String(title);
  const titles = focusCandidates(docTitle, target);
  if (!titles.length) {
    return {
      attempted: false,
      focus: "none",
      why: "the file has no title and no name worth searching a window by",
      window: "",
      selected: false,
      active: false,
      matched: 0,
    };
  }
  const childEnv = { ...env, [FOCUS_TITLES_ENV]: titles.join(String.fromCharCode(10)), [FOCUS_TAB_ENV]: docTitle.slice(0, MAX_TITLE_LENGTH) };
  try {
    const stdout = await run(POWERSHELL, { env: childEnv, timeoutMs });
    const answer = parseAnswer(stdout);
    if (!answer) {
      log(`focus ${target}: powershell answered nothing it could read`);
      return { attempted: true, focus: "none", why: "the window search answered nothing readable", window: "", selected: false, active: false, matched: 0 };
    }
    return {
      attempted: Boolean(answer.attempted),
      focus: answer.raised === true ? "raised" : "none",
      why: String(answer.why || ""),
      window: String(answer.window || ""),
      selected: answer.selected === true,
      active: answer.active === true,
      matched: Number(answer.matched) || 0,
    };
  } catch (e) {
    const why = String((e && e.message) || e);
    log(`focus ${target}: ${why}`);
    return { attempted: true, focus: "none", why, window: "", selected: false, active: false, matched: 0 };
  }
}
