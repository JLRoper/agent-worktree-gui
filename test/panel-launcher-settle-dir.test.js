// Whose handover does the launcher settle? Only its own instance's (queue row 1553).
//
//   node --test test/panel-launcher-settle-dir.test.js
//
// MEASURED DEFECT. tools/start-background.mjs took the checkout's legacy logs/ folder as its pid-file
// candidate whenever the instance's own log directory had no server.pid yet, and then settled
// `dirname(candidate)`. The primary checkout HAS a logs/ folder (it is the pre-data-directory home of the
// panel's files); a fresh worktree does not. So the same commit, run against the same sandbox, settled the
// sandbox's stalled handover in a worktree and a stranger's handover in the primary checkout - and printed
// the stranger's id. Row 1553 is that A/B; the four shapes below are it plus the two the row asked for.
//
// The three cases, each a real launcher against a real tree:
//   * a checkout-shaped tree, sandbox holding a stalled record: the SANDBOX record fails and the checkout's
//     legacy record is byte for byte unchanged;
//   * a checkout-shaped tree, sandbox holding nothing: nothing is written anywhere, and ONE line says which
//     folder was left alone and where this panel's record lives;
//   * the proved path (row 1548), sandbox holding a pid file and a stalled record: unchanged, the record is
//     settled failed and the failure line still prints.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import handover from "../lib/panel-handover.cjs";
import { stopSandboxPanelProcesses } from "../tools/panel-testkit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MINUTE = 60_000;

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const port = srv.address().port; srv.close(() => resolve(port)); });
});

const gonePid = () => new Promise((resolve) => {
  const child = spawn(process.execPath, ["-e", ""], { windowsHide: true, stdio: "ignore" });
  child.once("exit", () => resolve(child.pid));
});

const plantStall = (dir, { id, pid, port, ageMs = 5 * MINUTE }) => handover.writeHandover(dir, {
  id,
  state: "requested",
  by: "panel",
  pid,
  helper: pid,
  port,
  host: "127.0.0.1",
  reason: `a panel restart (${id}) was queued and its replacement launched`,
  at: new Date(Date.now() - ageMs).toISOString(),
});

// A real launcher, in a tree of a real shape: the code under test is the file that ships, not a copy of its
// logic. `logs` at the tree's root is the legacy folder the primary checkout has and a fresh worktree does not.
const treeOfShape = (dir, { logs = false, pid = null, record = null } = {}) => {
  mkdirSync(path.join(dir, "tools"), { recursive: true });
  cpSync(path.join(ROOT, "lib"), path.join(dir, "lib"), { recursive: true });
  cpSync(path.join(ROOT, "tools", "start-background.mjs"), path.join(dir, "tools", "start-background.mjs"));
  if (!logs) return dir;
  const legacy = path.join(dir, "logs");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(path.join(legacy, "server.pid"), String(pid || 56064), "utf8");
  if (record) plantStall(legacy, { id: record, pid: pid || 56064, port: 7331, ageMs: 60 * MINUTE });
  return dir;
};

// One instance of its own: a config file (PANEL_CONFIG) whose data directory is this sandbox, a free port, and
// the record and pid file the case asks for. Nothing here can reach the live board's logs.
const sandboxOf = async (dir, { record = null, withPid = false } = {}) => {
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  mkdirSync(path.join(dir, "repos"), { recursive: true });
  const port = await freePort();
  const config = path.join(dir, "config.json");
  writeFileSync(config, JSON.stringify({ dataDir: dir, port, host: "127.0.0.1", scanRoots: [path.join(dir, "repos")], projects: [] }), "utf8");
  // A pid that really is gone: a launcher that read a live one would refuse the start and prove nothing.
  const dead = withPid ? await gonePid() : null;
  if (record) plantStall(logs, { id: record, pid: dead, port });
  if (dead) writeFileSync(path.join(logs, "server.pid"), String(dead), "utf8");
  return { dir, logs, config, port };
};

const launch = (tree, box) => new Promise((resolve, reject) => {
  const env = {
    ...process.env,
    PANEL_CONFIG: box.config,
    HERMES_HOME: path.join(box.dir, "hermes"),
    CLAUDE_CONFIG_DIR: path.join(box.dir, "claude"),
    API_SERVER_KEY: "",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
  };
  delete env.PANEL_PARENT_WATCH_STDIN;
  delete env.PANEL_TOKEN;
  const child = spawn(process.execPath, [path.join(tree, "tools", "start-background.mjs")], {
    cwd: tree, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (s) => { out += s; });
  child.stderr.on("data", (s) => { out += s; });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, out }));
});

const scratch = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-launcher-dir-"));
  t.after(async () => {
    await stopSandboxPanelProcesses(dir);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the OS temp sweep is the net */ }
  });
  return dir;
};

test("a checkout's legacy record is never settled, and the panel's own stalled one is", async (t) => {
  const dir = scratch(t);
  const tree = treeOfShape(path.join(dir, "checkout"), { logs: true, record: "f0e1d2c3" });
  const foreign = path.join(tree, "logs", handover.HANDOVER_NAME);
  const before = readFileSync(foreign, "utf8");
  const box = await sandboxOf(path.join(dir, "sandbox"), { record: "de4dbeef" });

  const { code, out } = await launch(tree, box);
  assert.equal(code, 0, out);

  assert.equal(handover.readHandover(box.logs).state, "failed", "the panel's own stalled handover is what fails here");
  assert.match(out, /handover de4dbeef: failed - the handover de4dbeef was still requested 5 min after it was written/,
    "the failure line names the record this instance owns");
  assert.equal(out.includes("f0e1d2c3"), false, "and never the checkout's record, which is not this panel's");
  assert.equal(readFileSync(foreign, "utf8"), before, "the legacy record is byte for byte untouched");
});

test("with nothing of its own to settle, a legacy folder is left alone and named in one line", async (t) => {
  const dir = scratch(t);
  const tree = treeOfShape(path.join(dir, "checkout"), { logs: true, record: "f0e1d2c3" });
  const foreign = path.join(tree, "logs", handover.HANDOVER_NAME);
  const before = readFileSync(foreign, "utf8");
  const box = await sandboxOf(path.join(dir, "sandbox"));

  const { code, out } = await launch(tree, box);
  assert.equal(code, 0, out);

  const said = out.split(/\r?\n/).filter((line) => line.startsWith("handover"));
  assert.equal(said.length, 1, `one line about the handover, not silence and not a paragraph: ${out}`);
  assert.equal(said[0], `handover: settled nothing in ${path.join(tree, "logs")} - that is the checkout's legacy log folder, not this panel's (${box.logs})`,
    "the line names the folder left alone and the folder this panel's record lives in");
  assert.equal(existsSync(path.join(box.logs, handover.HANDOVER_NAME)), false, "nothing was written for this instance");
  assert.equal(readFileSync(foreign, "utf8"), before, "and the legacy record is untouched");
});

test("the proved path is unchanged: a pid file present settles that record and still prints the failure", async (t) => {
  const dir = scratch(t);
  const tree = treeOfShape(path.join(dir, "worktree"));
  const box = await sandboxOf(path.join(dir, "sandbox"), { record: "de4dbeef", withPid: true });

  const { code, out } = await launch(tree, box);
  assert.equal(code, 0, out);

  const rec = handover.readHandover(box.logs);
  assert.equal(rec.state, "failed", "a stalled handover is still failed out loud when the pid file is there");
  assert.equal(rec.id, "de4dbeef");
  assert.match(out, /handover de4dbeef: failed - the handover de4dbeef was still requested 5 min after it was written/,
    "row 1548 depends on this line");
  const failed = rec.history.filter((h) => h.state === "failed");
  assert.equal(failed.length, 1, "one failure line for one request");
  assert.equal(failed[0].by, "launcher");
});
