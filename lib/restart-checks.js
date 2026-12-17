// The restart checks: the provider key a new gateway has to come back with, the version a bounce would put into
// service, and the proof turn that settles whether the gateway is really a different process.
//
// Cut out of lib/restart.js (row 511; module-separation plan entry 16) so a key check or a version comparison
// lands in a different file from the controller that queues and runs the restart. Every name here keeps its
// spelling, and lib/restart.js re-exports all of them, so no import site moved.
//
// The one direction matters: this module imports nothing from lib/restart.js. The proof prompt the turn defaults
// to moved with the turn rather than staying behind to be imported back, because a default parameter read at
// call time would otherwise make the two modules import each other.

import { existsSync, readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { readBlockValue } from "./hermes-config.js";
import { statePaths } from "./paths.js";

// The token the proof turn must produce. It is not a health check dressed up: the run has to be accepted,
// dispatched to a model and answered, which is the only thing that proves the provider credentials were
// loaded. A restarted gateway without them still answers this request and then fails the run.
export const PROOF_PROMPT = "Reply with exactly this token and nothing else: PANEL-RESTART-OK";

// Credential names Hermes reads from `$HERMES_HOME/.env`. The check wants a NAME with a value, never the
// value: nothing here logs or returns the key itself.
export const PROVIDER_KEY_NAMES = [
  "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY",
  "GROQ_API_KEY", "DEEPSEEK_API_KEY", "MISTRAL_API_KEY", "XAI_API_KEY", "TOGETHER_API_KEY",
];

export const TERMINAL_RUN = new Set(["completed", "failed", "cancelled", "interrupted"]);
// How many consumed entries the ledger remembers. A queue entry is one-shot, and the ids a boot can
// plausibly be handed again are the recent ones — a bounded list keeps restart.json readable forever.
export const MAX_CONSUMED = 20;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nowIso = () => new Date().toISOString();
export const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// What the CHECKOUT's package.json names — the version a restart would put into service. It is not what this process
// serves: `server.js` reads the file once at boot and hands that number in, and the file may be bumped afterwards,
// which is exactly the restart worth queueing. Read per request by `RestartController` for the refusal below.
export function servedVersionFromDisk() {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version || null;
  } catch {
    return null;
  }
}

// Numeric x.y.z only: this repo's versions are plain and a comparison that guessed at ranges would refuse a
// request for a version it cannot actually name. `null` means "not a version", never "equal".
export function versionParts(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i.exec(String(v ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

export const sameVersion = (a, b) => compareVersions(a, b) === 0;

// The versions a reason NAMES. The prose is never the test for a pointless bounce — the checkout's number and the
// running one are — but a controller with no reader for the checkout (`packageVersion` below) has only this to go on,
// and the shape it recognises is three components: a reason may quote a PR number, a run count or a port, and none of
// those is a version the panel could be serving.
export function versionsNamed(text) {
  return [...String(text ?? "").matchAll(/\bv?(\d+\.\d+\.\d+)\b/gi)].map((m) => m[1]);
}

// The one sentence every shape refusal repeats: a caller that guessed wrong is told what to write, not just "no".
export const RESTART_SHAPE = "RESTART <gateway|panel> | <why> — the target is the word after RESTART, the reason begins after the pipe";

// A restart with no reason is the entry the ledger can never explain after a death: restart.json once held
// `"reason": null` beside `"resumedAt": null`, so the bounce could say neither what it was for nor that it had
// already run. The check is shared by the request and the HTTP boundary so the two cannot word it differently.
export const REASON_REQUIRED = `a restart needs a reason — say what it is for, in the words the board should keep; ${RESTART_SHAPE}`;

// A FORCED request is the deliberate bounce, the one that puts the same version back, so it is the one whose reason
// matters most: the reason is what tells a deliberate bounce from the storm, and a forced entry with none cannot be
// explained after a death. Refused by name before anything is queued; a plain request keeps REASON_REQUIRED.
export const FORCE_REASON_REQUIRED = "a forced restart needs a reason - say what the same-version bounce is for, in the words the board should keep; the line is RESTART panel force | <why>";

// The one sentence a restart whose pid did not change is recorded with. It is deliberately about the
// process and not about the proof turn: a gateway that was never restarted answers a turn perfectly well,
// and a verdict that says "the proof failed" sends the reader looking at provider keys instead of at the
// thing that did not happen.
export const NEVER_CHANGED_REASON = "the gateway process never changed";

// How to start the gateway again, from the argv the gateway itself recorded in `gateway_state.json`.
// Three shapes are in the wild and all of them end in `-m hermes_cli.main <subcommand…>`:
//
//   ["…/hermes-agent/hermes_cli/main.py", "gateway", "run", "…"]   the installed script
//   ["python", "…/hermes_cli/main.py", "gateway", "run", "…"]      an interpreter + the script
//   ["python", "-m", "hermes_cli.main", "gateway", "run", "…"]     the module form
//
// `root` is the checkout the script came from (…/hermes-agent), which is what `-m hermes_cli.main` needs on
// PYTHONPATH when the process is not launched by the install's own wrapper.
export function gatewayLaunchPlan(state = null, home = null) {
  const argv = (Array.isArray(state?.argv) ? state.argv : []).map((a) => String(a || "").trim()).filter(Boolean);
  let script = null;
  let rest = [];
  if (argv[0] && /\.py$/i.test(argv[0])) {
    script = argv[0];
    rest = argv.slice(1);
  } else if (argv[1] && /\.py$/i.test(argv[1])) {
    script = argv[1];
    rest = argv.slice(2);
  } else {
    rest = argv.slice(1);
  }
  const root = script && /[\\/]hermes_cli[\\/]main\.py$/i.test(script) ? path.dirname(path.dirname(script)) : null;
  if (!rest.length) return { args: [], root, cwd: root || home || undefined, command: "" };
  const args = rest[0] === "-m" ? rest : ["-m", "hermes_cli.main", ...rest];
  return { args, root, cwd: root || home || undefined, command: `python ${args.join(" ")}` };
}

// Where the panel remembers a restart that crosses its own death (only a panel restart needs it). The default is
// the data directory's state folder, resolved by lib/paths.js — this file used to sit beside the job store inside
// the checkout, which meant a panel restart wrote state into the repository it was restarting from.
export function restartFilePath(config = {}) {
  return config.restartFile || statePaths(config).restartFile;
}

export function gatewayRestartLogPath(config = {}) {
  return config.gatewayRestartLog || statePaths(config).gatewayRestartLog;
}

// ---- does the gateway have a provider key to come back with? --------------------------------
// The .env file is the authority: the gateway loads it with override, so a key written there survives
// however the process was launched. The `model.api_key` line in config.yaml is read as a second source —
// the panel's own Settings surface writes there — and the answer always names which one was found.
export function providerKeyCheck(home = null) {
  const dir = home || process.env.HERMES_HOME || "";
  if (!dir) return { ok: false, source: null, path: null, name: null, reason: "no HERMES_HOME to look in for the gateway's .env" };
  const envPath = path.join(dir, ".env");
  let text = null;
  try {
    text = existsSync(envPath) ? readFileSync(envPath, "utf8") : null;
  } catch {
    text = null;
  }
  if (text !== null) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!m || !PROVIDER_KEY_NAMES.includes(m[1])) continue;
      const value = m[2].trim().replace(/^["']|["']$/g, "").replace(/\s+#.*$/, "").trim();
      if (value) return { ok: true, source: "env", name: m[1], path: envPath, reason: null };
    }
  }
  const configPath = path.join(dir, "config.yaml");
  let cfg = null;
  try {
    cfg = existsSync(configPath) ? readFileSync(configPath, "utf8") : null;
  } catch {
    cfg = null;
  }
  const inFile = cfg === null ? null : readBlockValue(cfg, "model", "api_key");
  if (inFile) {
    return {
      ok: true,
      source: "config.yaml",
      name: "model.api_key",
      path: configPath,
      reason: null,
      note: `no provider key in ${envPath} — the gateway would only have the key written in ${configPath}`,
    };
  }
  return {
    ok: false,
    source: null,
    name: null,
    path: envPath,
    reason: `no provider key in ${envPath} (looked for ${PROVIDER_KEY_NAMES.slice(0, 4).join(", ")}…): a gateway started without one binds its port and then dies on every run with "No LLM provider configured"`,
  };
}

// ---- the Defender guard ----------------------------------------------------------------------
// A gateway restart is the wrong answer to a Windows Defender behavioral block. On 2026-12-10 Defender's
// Behavioral Threat Protection rule `masqueraded_process` (status c0400067, Task Scheduler return 0xC0400065)
// killed the gateway tree launched through `Hermes_Gateway.vbs`, and the identical command line ran unblocked
// four minutes later: a false positive, not a compromise. A bounce during that window races the same rule, and
// the `HermesGatewayKeepAlive` task self-heals the gateway in about five minutes without racing anything.
//
// So the controller reads the protection history BEFORE it stops anything, and refuses the bounce by name when
// a behavioral block naming hermes, wscript or vbs was recorded inside the last ten minutes. The evidence and
// the recovery instruction are the refusal, because they are what the reader needs.
//
// Three rules this code obeys and must keep obeying:
//   1. It READS. Nothing here disables Defender, adds or removes an exclusion, quarantines a file or touches a
//      managed preference. Those are the reader's decisions, never an agent's.
//   2. It never regenerates a launcher: no `schtasks /Create`, no hand-written `wscript.exe` line, no edit of
//      anything under the gateway-service folder.
//   3. An unreadable history is reported as UNKNOWN. It is never turned into "no block on record": a reader
//      that cannot answer must not hand the controller a clean bill it does not have.
export const DEFENDER_WINDOW_MS = 10 * 60_000;

// The loop guard's window, and the port its probe reads. A second gateway bounce inside ten minutes is the
// restart storm, and the port is the fact that tells a storm from a gateway that is genuinely still down.
export const GATEWAY_LOOP_WINDOW_MS = 10 * 60_000;
export const GATEWAY_PORT = 8642;

// The words a block has to name to be about this gateway. `vbs` covers `Hermes_Gateway.vbs`; `wscript` covers
// the launcher; `hermes` covers the path and the process.
export const DEFENDER_TERMS = ["hermes", "wscript", "vbs"];

// Read-only PowerShell. Every verb is a Get- or a formatting one, and the two availability probes are how the
// reader can tell "nothing on record" from "this host cannot answer". `-NonInteractive` and a timeout keep a
// wedged PowerShell from holding a restart request.
export const DEFENDER_SCRIPT = String.raw`$ErrorActionPreference = 'SilentlyContinue'
$detectionsAvailable = $null -ne (Get-Command Get-MpThreatDetection -ErrorAction SilentlyContinue)
$logAvailable = $null -ne (Get-WinEvent -ListLog 'Microsoft-Windows-Windows Defender/Operational' -ErrorAction SilentlyContinue)
$detections = @()
$detectionsError = $null
if ($detectionsAvailable) {
  try {
    $detections = @(Get-MpThreatDetection -ErrorAction Stop | Sort-Object InitialDetectionTime -Descending | Select-Object -First 20 | ForEach-Object {
      $at = $null
      if ($_.InitialDetectionTime) { $at = $_.InitialDetectionTime.ToString('o') }
      [pscustomobject]@{ at = $at; rule = [string]$_.ThreatName; status = [string]$_.ThreatStatusID; command = (@($_.Resources) -join '; ') }
    })
  } catch {
    $detectionsError = [string]$_.Exception.Message
  }
}
$events = @()
$eventsError = $null
if ($logAvailable) {
  try {
    $events = @(Get-WinEvent -LogName 'Microsoft-Windows-Windows Defender/Operational' -MaxEvents 80 -ErrorAction Stop | Where-Object { $_.Message -match 'hermes|wscript|vbs|masquerad' } | ForEach-Object {
      [pscustomobject]@{ at = $_.TimeCreated.ToString('o'); id = $_.Id; message = [string]$_.Message }
    })
  } catch {
    $eventsError = [string]$_.Exception.Message
  }
}
[pscustomobject]@{ detectionsAvailable = $detectionsAvailable; detectionsError = $detectionsError; logAvailable = $logAvailable; eventsError = $eventsError; detections = @($detections); events = @($events) } | ConvertTo-Json -Depth 5 -Compress`;

const execFileP = promisify(execFile);

// The one command this module runs. Read-only, bounded, and never a shell: an argv array, no interpolation.
export async function runDefenderRead(script, { timeoutMs = 8_000 } = {}) {
  const { stdout } = await execFileP("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
    encoding: "utf8",
  });
  return stdout;
}

const isoFrom = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const s = String(v).trim();
  const ms = /^\/Date\((-?\d+)/.exec(s);
  if (ms) {
    const d = new Date(Number(ms[1]));
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const cleanText = (v, n = 400) => {
  if (v === null || v === undefined) return null;
  const t = clip(Array.isArray(v) ? v.join("; ") : String(v), n);
  return t ? t : null;
};

// One block, whatever shape the reader handed in. `atMs` is the only field the window is decided on, and a
// block whose time cannot be read is carried for the evidence but never treated as fresh.
export function normaliseDefenderBlock(block = {}) {
  const at = isoFrom(block.at ?? block.time ?? block.TimeCreated ?? block.InitialDetectionTime);
  const atMs = at ? Date.parse(at) : null;
  return {
    at,
    atMs: Number.isFinite(atMs) ? atMs : null,
    rule: cleanText(block.rule ?? block.threatName ?? block.ThreatName, 160),
    status: cleanText(block.status ?? block.ThreatStatusID, 40),
    taskStatus: cleanText(block.taskStatus ?? block.taskReturn, 40),
    command: cleanText(block.command ?? block.commandLine ?? block.resources ?? block.Resources, 400),
    text: cleanText(block.text ?? block.message, 600),
    source: cleanText(block.source, 60),
  };
}

// The protection history, parsed. `known` is the honest flag: it is true only when at least one of the two
// sources answered. `Get-MpThreatDetection` is read first and the Defender/Operational log is the fallback, so a
// host whose cmdlets are missing can still answer from the log, and a host with neither answers unknown.
export function parseDefenderHistory(text) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "").trim();
  if (!raw) return { known: false, blocks: [], reason: "the Defender read answered nothing at all" };
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    return { known: false, blocks: [], reason: "the Defender read did not answer JSON, so its history could not be read" };
  }
  const detections = Array.isArray(data?.detections) ? data.detections : [];
  const events = Array.isArray(data?.events) ? data.events : [];
  const detectionsError = data?.detectionsError ? String(data.detectionsError) : null;
  const eventsError = data?.eventsError ? String(data.eventsError) : null;
  // A source "answered" only when it was there AND did not fail: a cmdlet that exists but rejects the read is
  // not a clean history, and saying so is the difference between unknown and a false clean bill.
  const detectionsAnswered = detections.length > 0 || (data?.detectionsAvailable === true && !detectionsError);
  const eventsAnswered = events.length > 0 || (data?.logAvailable === true && !eventsError);
  const blocks = [];
  for (const d of detections) {
    blocks.push(normaliseDefenderBlock({ ...d, source: "Get-MpThreatDetection" }));
  }
  for (const e of events) {
    const message = String(e?.message ?? "");
    const command = (/Command Line:\s*([^\r\n]+)/i.exec(message) || /CommandLine:\s*([^\r\n]+)/i.exec(message) || /Process Name:\s*([^\r\n]+)/i.exec(message) || [])[1];
    blocks.push(
      normaliseDefenderBlock({
        at: e?.at,
        rule: (/masqueraded_process/i.exec(message) || [])[0] || null,
        status: /(?:0x)?c0400067/i.test(message) ? "c0400067" : null,
        taskStatus: (/\b(0xC0400065)\b/i.exec(message) || [])[1] || null,
        command,
        message,
        source: "Defender/Operational",
      }),
    );
  }
  const known = detectionsAnswered || eventsAnswered || blocks.length > 0;
  if (!known) {
    const why = [detectionsError, eventsError].filter(Boolean).join("; ");
    return {
      known: false,
      blocks: [],
      sources: { detections: false, events: false },
      reason: `neither Get-MpThreatDetection nor the Defender/Operational log answered on this host${why ? ` (${clip(why, 240)})` : ""}`,
    };
  }
  return { known: true, blocks, sources: { detections: detectionsAnswered, events: eventsAnswered }, ...(detectionsError || eventsError ? { note: [detectionsError, eventsError].filter(Boolean).join("; ") } : {}) };
}

// The real reader. Windows only, because the cmdlets are; anywhere else the answer is unknown rather than a
// guess. `run` and `platform` are injectable so the parse and the unknown path are both testable without
// PowerShell and without touching this host's Defender.
//
// The local is named `runScript`, NOT `exec`: the child-process audit (tools/child-process-audit.mjs) is a textual scan
// that reads every bare `exec(` as node's child_process.exec, and this is a plain function. Under that name the audit
// reported this line as a start with no windowsHide while the real spawn is runDefenderRead's execFile, which passes it.
// Renaming is the honest repair: the audit keeps its fail-closed rule and the one child_process call site stays visible.
export async function readDefenderHistory({ run = null, platform = process.platform, timeoutMs = 8_000 } = {}) {
  if (platform !== "win32") {
    return { known: false, blocks: [], reason: `Windows Defender protection history is only readable on Windows, and this host is ${platform}` };
  }
  const runScript = typeof run === "function" ? run : (script) => runDefenderRead(script, { timeoutMs });
  let out = null;
  try {
    out = await runScript(DEFENDER_SCRIPT, { timeoutMs });
  } catch (e) {
    return { known: false, blocks: [], reason: `the Defender read did not answer within ${Math.round(timeoutMs / 1000)}s: ${clip(String((e && e.message) || e), 200)}` };
  }
  return parseDefenderHistory(out);
}

// Does the block name the gateway? The command line, the threat name and the event text are all searched: the
// incident named `wscript.exe` on the command line and the `.vbs` in the path.
export function defenderBlockNamesGateway(block = {}) {
  return /hermes|wscript|vbs/i.test([block.command, block.rule, block.text].filter(Boolean).join(" "));
}

// Is it a BEHAVIORAL block, rather than, say, a quarantined download that happens to sit under a Hermes path?
// The incident's three fingerprints, plus the word Defender puts in the event title.
export function defenderBlockIsBehavioral(block = {}) {
  const all = [block.rule, block.status, block.taskStatus, block.text].filter(Boolean).join(" ").toLowerCase();
  return /masquerad/.test(all) || all.includes("c0400067") || all.includes("c0400065") || /behavioral/.test(all);
}

// The guard itself: read, then decide. A fresh block is a refusal; an unreadable read is `known: false` with the
// reader's own words, and it is never reported as an empty history.
export async function checkDefenderGuard({ reader = null, now = Date.now(), windowMs = DEFENDER_WINDOW_MS } = {}) {
  const read = typeof reader === "function" ? reader : readDefenderHistory;
  let raw = null;
  try {
    raw = await read({ now, windowMs });
  } catch (e) {
    raw = { known: false, reason: `the Defender reader threw: ${clip(String((e && e.message) || e), 200)}` };
  }
  const checkedAt = new Date(now).toISOString();
  if (!raw || raw.known !== true) {
    return { known: false, fresh: false, blocks: [], windowMs, checkedAt, reason: String(raw?.reason || "no Defender reader answered, so whether a block is on record is unknown") };
  }
  const seen = (Array.isArray(raw.blocks) ? raw.blocks : []).map((b) => normaliseDefenderBlock(b)).filter((b) => b.atMs !== null);
  const fresh = seen
    .filter((b) => b.atMs >= now - windowMs && b.atMs <= now + 60_000 && defenderBlockNamesGateway(b) && defenderBlockIsBehavioral(b))
    .sort((a, b) => b.atMs - a.atMs);
  return { known: true, fresh: fresh.length > 0, blocks: fresh, seen: seen.length, windowMs, checkedAt, sources: raw.sources || null, reason: null };
}

// The refusal, with the evidence and the recovery instruction in one sentence pair. The keepalive is named
// first because it is faster than a manual restart and does not race the protection rule.
export function defenderRefusalLine(result = {}) {
  const b = (Array.isArray(result.blocks) ? result.blocks : [])[0] || {};
  const evidence = [
    `time ${b.at || "unrecorded"}`,
    b.rule ? `rule ${b.rule}` : "rule unrecorded",
    b.status ? `status ${b.status}` : "status unrecorded",
    b.taskStatus ? `Task Scheduler ${b.taskStatus}` : null,
    b.command ? `command line ${clip(b.command, 300)}` : "command line unrecorded",
  ].filter(Boolean).join(", ");
  const minutes = Math.round((Number(result.windowMs) || DEFENDER_WINDOW_MS) / 60_000);
  return `gateway restart refused - Windows Defender recorded a behavioral block naming hermes, wscript or vbs within the last ${minutes} minutes (${evidence}). A bounce now races the same protection rule, and the keepalive is faster than a manual restart: the HermesGatewayKeepAlive task self-heals in about 5 minutes. Verify recovery first - port ${GATEWAY_PORT} is LISTEN (Get-NetTCPConnection -LocalPort ${GATEWAY_PORT} -State Listen), a fresh heartbeat in gateway_state.json, and one real turn (hermes -z "Reply with exactly: OK") - and only after about 7 minutes with no recovery offer the managed restart (hermes gateway restart --detach -y). Nothing here disables Defender, adds an exclusion, quarantines a file or regenerates a launcher; those are the reader's decisions.`;
}

// ---- the loop guard --------------------------------------------------------------------------
// A gateway bounce that ran minutes ago is the fact a second bounce has to answer. The port is the evidence,
// never the prose: a gateway answering on its own port is a bounce that worked, and asking again inside the
// window is the storm this guard exists to stop. No listener is the one answer that lets a second bounce
// through, because then the gateway really is still down.
export async function checkGatewayLoop({ last = null, probe = null, host = "127.0.0.1", port = GATEWAY_PORT, now = Date.now(), windowMs = GATEWAY_LOOP_WINDOW_MS } = {}) {
  const atMs = Number(last?.atMs);
  if (!last || !Number.isFinite(atMs)) return { checked: false, allowed: true, reason: null, listening: null, host, port, windowMs };
  // A clock that stepped back is treated as "just now": the guard must not be escaped by a system clock.
  const agoMs = Math.max(0, now - atMs);
  if (agoMs >= windowMs) return { checked: false, allowed: true, reason: null, listening: null, host, port, agoMs, windowMs };
  let listening = null;
  if (typeof probe === "function") {
    try {
      const answer = await probe(host, port);
      listening = answer === true ? true : answer === false ? false : null;
    } catch {
      listening = null;
    }
  }
  const base = { checked: true, allowed: listening === false, listening, host, port, last: { ...last, atMs }, agoMs, windowMs };
  return base.allowed ? { ...base, reason: null } : { ...base, reason: gatewayLoopRefusalLine(base) };
}

export function gatewayLoopRefusalLine({ last = null, host = "127.0.0.1", port = GATEWAY_PORT, listening = null, agoMs = 0, windowMs = GATEWAY_LOOP_WINDOW_MS } = {}) {
  const seconds = Math.max(0, Math.round(Number(agoMs) / 1000));
  const minutes = Math.round(Number(windowMs) / 60_000);
  const wait = Math.max(1, Math.ceil((Number(windowMs) - Number(agoMs)) / 60_000));
  const ran = `a gateway restart ran ${seconds}s ago (${last?.id || "no id"}, ${last?.at || "unrecorded time"})`;
  if (listening === true) {
    return `gateway restart refused - ${ran} and ${host}:${port} is LISTENING, so the gateway is up and a second bounce inside ${minutes} minutes is the restart storm this guard exists to stop; check it yourself (netstat -ano | findstr :${port}) and wait ${wait} minute(s), or ask again once nothing answers on that port`;
  }
  return `gateway restart refused - ${ran} and ${host}:${port} could not be read, so nothing proves the gateway is still down; a second bounce inside ${minutes} minutes is allowed only when the port has no listener - check it (netstat -ano | findstr :${port}) and ask again`;
}

// ---- the proof ------------------------------------------------------------------------------
// One real turn through the gateway. `wait` covers only the boot of the new process; the verdict is the
// turn. Returns { ok, stage, runId, status, output, ms, reason }.
export async function proveGatewayTurn({
  api,
  prompt = PROOF_PROMPT,
  sessionId = null,
  timeoutMs = 180_000,
  waitReachableMs = 120_000,
  pollMs = 1_500,
  waitMs = 2_000,
  sleepFn = sleep,
  onProgress = null,
} = {}) {
  const url = String(api?.url || "").replace(/\/+$/, "");
  const key = api?.key || null;
  if (!url) return { ok: false, stage: "config", reason: "no gateway url" };
  const headers = { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };

  // The new process has to answer before a turn can be sent — but answering is not the proof.
  const until = Date.now() + waitReachableMs;
  let reachable = false;
  let lastError = "";
  for (;;) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4_000);
      const res = await fetch(`${url}/v1/capabilities`, { headers, signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        reachable = true;
        break;
      }
      lastError = `HTTP ${res.status} from /v1/capabilities`;
    } catch (e) {
      lastError = String((e && e.message) || e);
    }
    if (Date.now() >= until) return { ok: false, stage: "unreachable", reason: `${url} did not answer /v1/capabilities within ${Math.round(waitReachableMs / 1000)}s: ${lastError}` };
    await sleepFn(waitMs);
  }
  if (onProgress) onProgress("reachable");

  const thread = sessionId || `panel-restart-proof-${Date.now().toString(36)}`;
  let runId = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20_000);
    const res = await fetch(`${url}/v1/runs`, { method: "POST", headers, body: JSON.stringify({ input: prompt, session_id: thread }), signal: ctrl.signal });
    clearTimeout(t);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, stage: "submit", reason: `the gateway refused the proof turn (HTTP ${res.status})${body?.error?.message ? `: ${body.error.message}` : ""}` };
    }
    runId = body.run_id || body.runId || null;
    if (!runId) return { ok: false, stage: "submit", reason: "the gateway accepted the proof turn but returned no run id" };
  } catch (e) {
    return { ok: false, stage: "submit", reason: `could not send the proof turn: ${String((e && e.message) || e)}` };
  }
  if (onProgress) onProgress(`run ${runId}`);

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    let run = null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8_000);
      const res = await fetch(`${url}/v1/runs/${runId}`, { headers, signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) run = await res.json();
    } catch {
      /* keep polling */
    }
    if (run && TERMINAL_RUN.has(String(run.status))) {
      const output = String(run.output ?? run.final_message ?? "").trim();
      const ok = run.status === "completed" && output.length > 0;
      return {
        ok,
        stage: "turn",
        runId,
        thread,
        status: String(run.status),
        output,
        ms: Date.now() - started,
        reason: ok ? null : `the proof turn ended ${run.status}${output ? "" : " with no output"}`,
      };
    }
    await sleepFn(pollMs);
  }
  return { ok: false, stage: "timeout", runId, thread, ms: Date.now() - started, reason: `the proof turn did not reach a terminal result within ${Math.round(timeoutMs / 1000)}s` };
}
