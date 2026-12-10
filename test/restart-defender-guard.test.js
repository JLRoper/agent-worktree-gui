// The two guards a queued gateway bounce passes before anything is stopped.
//
//   node --test test/restart-defender-guard.test.js
//
// THE INCIDENT (2026-12-10). Windows Defender's Behavioral Threat Protection rule `masqueraded_process`
// (status c0400067, Task Scheduler return 0xC0400065) killed the gateway tree launched through
// `Hermes_Gateway.vbs`. The identical command line ran unblocked four minutes later: a false positive, and the
// keepalive task recovers it in about five minutes without racing anything. A bounce during that window is the
// wrong answer, so the controller now refuses it by name and hands the reader the evidence and the recovery
// checks.
//
// THE LOOP. A second gateway bounce inside ten minutes is the restart storm. It is allowed only when the
// gateway's own port has no listener, because that is the one fact that says the gateway is still down.
//
// WHAT IS DRIVEN: the real RestartController, a fake Defender reader, a fake port probe and a gateway rig whose
// pid moves on its own, so no test runs PowerShell, touches this host's Defender, opens :8642 or bounces a real
// gateway. The gateway rig is a pair of functions, never a command: `runGatewayRestart` is the injected COMMAND,
// and the pid guard, the stop-and-start refusal and the proof turn are the controller's own code.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFENDER_SCRIPT, DEFENDER_WINDOW_MS, GATEWAY_LOOP_WINDOW_MS, RestartController, checkDefenderGuard, checkGatewayLoop,
  parseDefenderHistory, readDefenderHistory,
} from "../lib/restart.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-defender-guard-"));
const home = path.join(dir, "hermes");
mkdirSync(home, { recursive: true });
writeFileSync(path.join(home, ".env"), "OPENROUTER_API_KEY=test-key\n", "utf8");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

const noDefender = async () => ({ known: true, blocks: [], sources: { detections: true, events: true } });

// A block shaped like the incident's: named, timed, with the rule, the status and the command line the reader
// needs. `msAgo` is what decides fresh against old.
const blockAt = (msAgo, over = {}) => ({
  at: new Date(Date.now() - msAgo).toISOString(),
  rule: "masqueraded_process",
  status: "c0400067",
  taskStatus: "0xC0400065",
  command: "wscript.exe //B //Nologo C:\\Users\\roper\\AppData\\Local\\hermes\\gateway-service\\Hermes_Gateway.vbs //B",
  source: "Get-MpThreatDetection",
  ...over,
});

// A gateway that is a pair of functions. The pid moves when the injected COMMAND runs, so the controller's own
// pid guard still decides the verdict; nothing here is a real process.
const gatewayRig = (startPid = 4100) => {
  let pid = startPid;
  let restarts = 0;
  return {
    identity: () => ({ pid, startTime: `start-${pid}`, state: "running" }),
    runGatewayRestart: async () => {
      restarts += 1;
      pid += 1;
      return { command: "stub hermes gateway restart", pid, at: new Date().toISOString() };
    },
    proveGateway: async () => ({ ok: true, stage: "turn", runId: "run-proof", status: "completed", output: "PANEL-RESTART-OK", ms: 9, reason: null }),
    count: () => restarts,
    pid: () => pid,
  };
};

const makeController = (over = {}) => {
  const id = ++seq;
  const logPath = path.join(dir, `gateway-restart-${id}.log`);
  const controller = new RestartController({
    config: { restartFile: path.join(dir, `restart-${id}.json`), gatewayRestartLog: logPath, pythonBin: "node" },
    jobs: { list: () => [], runningJobs: () => [] },
    assistant: null,
    home,
    log: () => {},
    credentials: () => ({ url: "http://127.0.0.1:1", key: "k" }),
    pollMs: 10,
    ...over,
  });
  return { controller, logPath };
};

// `request()` answers with a SNAPSHOT of the entry (so the turn that asked can return), and the queue holds the
// live one. Watch the live entry, and `last` once the entry has left the queue.
const settle = async (controller, id, want, ms = 4_000) => {
  const until = Date.now() + ms;
  for (;;) {
    const queued = controller.queue.find((e) => e.id === id);
    const state = queued ? queued.state : controller.last && controller.last.id === id ? controller.last.state : null;
    if (state === want) return;
    if (Date.now() >= until) throw new Error(`entry ${id} is ${state}, not ${want}`);
    await sleep(10);
  }
};

const journalText = (controller) => controller.journal.map((j) => j.text).join("\n");

test("a fresh behavioral block refuses the gateway bounce by name, with the evidence and the recovery checks", async () => {
  const rig = gatewayRig();
  const { controller, logPath } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: async () => ({ known: true, blocks: [blockAt(2 * 60_000)], sources: { detections: true, events: true } }),
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "gateway", reason: "pick up the new config" });
  await settle(controller, entry.id, "refused");
  const refusal = String(controller.last.error);

  // The evidence, by name: time, rule, status, Task Scheduler code and the command line that was blocked.
  assert.match(refusal, /gateway restart refused/);
  assert.match(refusal, /masqueraded_process/);
  assert.match(refusal, /c0400067/);
  assert.match(refusal, /0xC0400065/);
  assert.match(refusal, /Hermes_Gateway\.vbs/);
  assert.match(refusal, /wscript\.exe/);
  // The recovery instruction, in the order the incident needs it.
  assert.match(refusal, /self-heals in about 5 minutes/);
  assert.match(refusal, /port 8642 is LISTEN/);
  assert.match(refusal, /fresh heartbeat in gateway_state\.json/);
  assert.match(refusal, /Reply with exactly: OK/);
  assert.match(refusal, /about 7 minutes/);
  assert.match(refusal, /hermes gateway restart --detach -y/);
  assert.match(refusal, /reader's decisions/);

  // Nothing was restarted, nothing was consumed, and the queue does not still hold it.
  assert.equal(rig.count(), 0);
  assert.deepEqual(controller.state().queued, []);
  assert.equal(controller.consumed.length, 0);
  assert.equal(controller.state().guards.defender.fresh, true);
  // The restart log a reader goes to carries the same refusal.
  assert.match(readFileSync(logPath, "utf8"), /masqueraded_process/);
});

test("a forced request is refused too: force skips the same-version check and nothing else", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: async () => ({ known: true, blocks: [blockAt(60_000)] }),
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "gateway", reason: "the same-version bounce", force: true });
  await settle(controller, entry.id, "refused");
  assert.equal(rig.count(), 0);
  assert.match(String(controller.last.error), /Windows Defender recorded a behavioral block/);
});

test("an old block is allowed through: eleven minutes is outside the window", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: async () => ({ known: true, blocks: [blockAt(DEFENDER_WINDOW_MS + 60_000)] }),
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "gateway", reason: "pick up the new config" });
  await settle(controller, entry.id, "done");
  assert.equal(rig.count(), 1);
  assert.equal(controller.state().guards.defender.fresh, false);
});

test("an unknown Defender reader says unknown, and never claims there was no block", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: async () => ({ known: false, reason: "Get-MpThreatDetection is not available on this host" }),
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "gateway", reason: "pick up the new config" });
  await settle(controller, entry.id, "done");

  const text = journalText(controller);
  assert.match(text, /protection history is UNKNOWN/);
  assert.match(text, /Get-MpThreatDetection is not available on this host/);
  assert.doesNotMatch(text, /no behavioral Defender block/);
  assert.equal(controller.state().guards.defender.known, false);
  assert.equal(controller.state().guards.defender.fresh, false);
  assert.match(String(controller.state().guards.defender.reason), /not available/);
});

test("a reader that throws is unknown as well", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: async () => {
      throw new Error("powershell.exe is not on PATH");
    },
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "gateway", reason: "pick up the new config" });
  await settle(controller, entry.id, "done");
  assert.match(journalText(controller), /the Defender reader threw: powershell\.exe is not on PATH/);
});

test("a second gateway bounce inside ten minutes is refused while the gateway port answers", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: noDefender,
    gatewayPortProbe: async () => true,
  });
  const first = controller.request({ target: "gateway", reason: "the first bounce" });
  await settle(controller, first.id, "done");
  assert.equal(rig.count(), 1);

  const second = controller.request({ target: "gateway", reason: "the same bounce again" });
  await settle(controller, second.id, "refused");
  assert.equal(rig.count(), 1, "the second bounce must never reach the gateway");
  const refusal = String(controller.last.error);
  assert.match(refusal, /gateway restart refused/);
  assert.match(refusal, /is LISTENING/);
  assert.match(refusal, /restart storm/);
  assert.match(refusal, /a gateway restart ran/);
  assert.equal(controller.state().guards.loop.checked, true);
  assert.equal(controller.state().guards.loop.listening, true);
  // The refused entry is not a bounce, so the ledger did not consume it.
  assert.equal(controller.consumed.filter((e) => e.id === second.id).length, 0);
});

test("a second gateway bounce is allowed when the port proves the gateway is still down", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: noDefender,
    gatewayPortProbe: async () => false,
  });
  const first = controller.request({ target: "gateway", reason: "the first bounce" });
  await settle(controller, first.id, "done");
  const second = controller.request({ target: "gateway", reason: "the gateway is still down" });
  await settle(controller, second.id, "done");
  assert.equal(rig.count(), 2);
  assert.equal(controller.state().guards.loop.listening, false);
  assert.match(journalText(controller), /has no listener, so the gateway is still down/);
});

test("a port that cannot be read proves nothing, so the second bounce is refused and says so", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: noDefender,
    gatewayPortProbe: async () => {
      throw new Error("net is unavailable");
    },
  });
  const first = controller.request({ target: "gateway", reason: "the first bounce" });
  await settle(controller, first.id, "done");
  const second = controller.request({ target: "gateway", reason: "try again" });
  await settle(controller, second.id, "refused");
  assert.equal(rig.count(), 1);
  assert.match(String(controller.last.error), /could not be read, so nothing proves the gateway is still down/);
  assert.equal(controller.state().guards.loop.listening, null);
});

test("a bounce older than the loop window is not a storm", async () => {
  const rig = gatewayRig();
  const { controller } = makeController({
    identity: rig.identity,
    runGatewayRestart: rig.runGatewayRestart,
    proveGateway: rig.proveGateway,
    defenderReader: noDefender,
    gatewayPortProbe: async () => true,
  });
  // A bounce the ledger recorded eleven minutes ago, as a boot finds it after a panel death.
  controller.consumed = [{ id: "old00001", target: "gateway", reason: "an old bounce", resumedAt: new Date(Date.now() - (GATEWAY_LOOP_WINDOW_MS + 60_000)).toISOString() }];
  const entry = controller.request({ target: "gateway", reason: "the config moved on" });
  await settle(controller, entry.id, "done");
  assert.equal(rig.count(), 1);
  assert.equal(controller.state().guards.loop.checked, false);
});

test("the pid guard still owns the verdict: a bounce that never changes the pid is a FAILED restart", async () => {
  const { controller } = makeController({
    identity: () => ({ pid: 4100, startTime: "start-4100", state: "running" }),
    runGatewayRestart: async () => ({ command: "stub hermes gateway restart", pid: 4100, at: new Date().toISOString() }),
    proveGateway: async () => {
      throw new Error("a gateway that was never restarted must not be asked to prove one");
    },
    gatewayState: () => null,
    stopProcess: async () => {
      throw new Error("the fallback must not stop a process it has no argv for");
    },
    defenderReader: noDefender,
    gatewayPortProbe: async () => false,
    identityWaitMs: 60,
  });
  const entry = controller.request({ target: "gateway", reason: "a bounce that does nothing" });
  await settle(controller, entry.id, "failed");
  assert.equal(controller.last.error, "the gateway process never changed");
  assert.equal(controller.state().guards.defender.known, true);
});

test("a panel restart is not the gateway path and is not refused for a Defender block", async () => {
  const { controller } = makeController({
    spawnPanel: () => ({ command: "stub panel replacement", pid: 5150, at: new Date().toISOString() }),
    shutdown: () => {},
    defenderReader: async () => ({ known: true, blocks: [blockAt(60_000)] }),
    gatewayPortProbe: async () => true,
  });
  const entry = controller.request({ target: "panel", reason: "serve the next build", waitFor: null });
  await settle(controller, entry.id, "restarting");
  assert.equal(controller.state().guards.defender, null, "the panel path never reads the Defender history");
});

test("checkDefenderGuard filters by window, name and behavioral shape", async () => {
  const now = Date.now();
  const reader = async () => ({
    known: true,
    blocks: [
      blockAt(60_000), // fresh, named, behavioral
      blockAt(60_000, { rule: "Trojan:Win32/Example", status: null, taskStatus: null, command: "C:\\Tools\\thing.exe" }), // names nothing
      blockAt(60_000, { rule: "masqueraded_process", command: "C:\\Windows\\System32\\notepad.exe" }), // not the gateway
      blockAt(DEFENDER_WINDOW_MS + 1_000), // old
      blockAt(60_000, { at: undefined, rule: "masqueraded_process", command: "wscript.exe Hermes_Gateway.vbs" }), // no time
    ],
  });
  const result = await checkDefenderGuard({ reader, now });
  assert.equal(result.known, true);
  assert.equal(result.fresh, true);
  assert.equal(result.blocks.length, 1);
  assert.match(result.blocks[0].command, /Hermes_Gateway\.vbs/);
});

test("checkGatewayLoop answers from the port, and waits for the window", async () => {
  const now = Date.now();
  const last = { id: "abc12345", at: new Date(now - 60_000).toISOString(), atMs: now - 60_000 };
  const up = await checkGatewayLoop({ last, probe: async () => true, now });
  assert.equal(up.allowed, false);
  assert.match(up.reason, /LISTENING/);
  const down = await checkGatewayLoop({ last, probe: async () => false, now });
  assert.equal(down.allowed, true);
  const unknown = await checkGatewayLoop({ last, probe: null, now });
  assert.equal(unknown.allowed, false);
  assert.match(unknown.reason, /could not be read/);
  const stale = await checkGatewayLoop({ last: { ...last, atMs: now - GATEWAY_LOOP_WINDOW_MS - 1 }, probe: async () => true, now });
  assert.equal(stale.allowed, true);
  const none = await checkGatewayLoop({ last: null, probe: async () => true, now });
  assert.equal(none.allowed, true);
});

test("the protection history parses both sources, including the event log's fallback", () => {
  const out = parseDefenderHistory(
    JSON.stringify({
      detectionsAvailable: true,
      logAvailable: true,
      detections: [{ at: "2026-12-10T16:22:38.0000000-05:00", rule: "Behavioral:Win32/MasqueradedProcess", status: "c0400067", command: "wscript.exe //B Hermes_Gateway.vbs" }],
      events: [
        {
          at: "2026-12-10T16:22:39.0000000-05:00",
          id: 1116,
          message: "Windows Defender has taken action to protect this machine. Rule: masqueraded_process. Status code 0xc0400067. Task Scheduler 0xC0400065.\r\nCommand Line: wscript.exe //B //Nologo C:\\hermes\\gateway-service\\Hermes_Gateway.vbs",
        },
      ],
    }),
  );
  assert.equal(out.known, true);
  assert.equal(out.blocks.length, 2);
  assert.match(out.blocks[0].rule, /Masqueraded/i);
  assert.equal(out.blocks[1].rule, "masqueraded_process");
  assert.equal(out.blocks[1].status, "c0400067");
  assert.equal(out.blocks[1].taskStatus, "0xC0400065");
  assert.match(out.blocks[1].command, /wscript\.exe/);
  assert.equal(out.blocks[1].source, "Defender/Operational");
});

test("a history that cannot be read is unknown, never an empty clean bill", async () => {
  assert.equal(parseDefenderHistory("").known, false);
  assert.equal(parseDefenderHistory("not json").known, false);
  assert.equal(parseDefenderHistory(JSON.stringify({ detectionsAvailable: false, logAvailable: false, detections: [], events: [] })).known, false);
  // A cmdlet that exists but REJECTS the read is not a clean history either.
  const refused = parseDefenderHistory(JSON.stringify({ detectionsAvailable: true, detectionsError: "Access is denied", logAvailable: false, detections: [], events: [] }));
  assert.equal(refused.known, false);
  assert.match(refused.reason, /Access is denied/);
  // ...and a source that did answer is still a clean history, with the other source's failure named as a note.
  const half = parseDefenderHistory(JSON.stringify({ detectionsAvailable: false, logAvailable: true, events: [], detections: [] }));
  assert.equal(half.known, true);
  const other = await readDefenderHistory({ platform: "linux" });
  assert.equal(other.known, false);
  assert.match(other.reason, /only readable on Windows/);
  const crashed = await readDefenderHistory({ platform: "win32", run: async () => { throw new Error("Access is denied"); } });
  assert.equal(crashed.known, false);
  assert.match(crashed.reason, /Access is denied/);
});

test("the reader only reads: no preference, exclusion, quarantine or launcher command", () => {
  assert.match(DEFENDER_SCRIPT, /Get-MpThreatDetection/);
  assert.match(DEFENDER_SCRIPT, /Get-WinEvent/);
  for (const banned of ["Set-MpPreference", "Add-MpPreference", "Remove-MpPreference", "-ExclusionPath", "DisableRealtimeMonitoring", "MpCmdRun", "Remove-Item", "schtasks", "Start-Process"]) {
    assert.equal(DEFENDER_SCRIPT.includes(banned), false, `${banned} must never appear in the Defender read`);
  }
  const sources = ["../lib/restart.js", "../lib/restart-checks.js", "../lib/restart-controller.js"]
    .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
    .join("\n");
  for (const banned of ["Set-MpPreference", "Add-MpPreference", "Remove-MpPreference", "-ExclusionPath", "DisableRealtimeMonitoring", "MpCmdRun"]) {
    assert.equal(sources.includes(banned), false, `${banned} must never appear in the restart modules`);
  }
});
