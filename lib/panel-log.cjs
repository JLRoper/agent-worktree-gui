"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");

const MAX_BYTES = 20 * 1024 * 1024;
const SEGMENT_BYTES = 2 * 1024 * 1024;
const HOUR = 60 * 60 * 1000;
const ARCHIVE = /^server\.(?:out|err)\.log\.\d{8}T\d{9}Z-[0-9a-f]{8}$/;

function regular(file, missing = true) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1) throw new Error(`unsafe log file: ${file}`);
    return st;
  } catch (e) {
    if (missing && e.code === "ENOENT") return null;
    throw e;
  }
}

// Never truncate on open. Check the opened inode before writing, including on Windows where O_NOFOLLOW is absent.
function openSafe(file, flags, allowCreate = true) {
  const before = regular(file);
  if (!before && !allowCreate) throw Object.assign(new Error(`missing log file: ${file}`), { code: "ENOENT" });
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  const create = before ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL;
  const fd = fs.openSync(file, flags | noFollow | create, 0o600);
  try {
    const actual = fs.fstatSync(fd);
    const after = regular(file, false);
    if (!actual.isFile() || actual.nlink > 1 || actual.dev !== after.dev || actual.ino !== after.ino ||
        (before && (before.dev !== actual.dev || before.ino !== actual.ino))) throw new Error(`unsafe log file: ${file}`);
    return fd;
  } catch (e) { fs.closeSync(fd); throw e; }
}

function writePid(file, pid) {
  const fd = openSafe(file, fs.constants.O_WRONLY);
  try { fs.ftruncateSync(fd, 0); fs.writeFileSync(fd, String(pid)); } finally { fs.closeSync(fd); }
}

function readPid(file) {
  if (!regular(file)) return null;
  const fd = openSafe(file, fs.constants.O_RDONLY, false);
  try {
    if (fs.fstatSync(fd).size > 32) throw new Error(`invalid panel pid file: ${file}`);
    const text = fs.readFileSync(fd, "utf8").trim();
    if (!text) return null;
    if (!/^[1-9]\d{0,9}$/.test(text) || Number(text) > 0x7fffffff) throw new Error(`invalid panel pid file: ${file}`);
    return Number(text);
  } finally { fs.closeSync(fd); }
}

// ---- the owner record: pid, the moment that pid started, and one token per acquisition (row 1645) ---------
//
// A RESTART HANDS THIS LOCK FROM ONE SUPERVISOR TO THE NEXT, and the old record could only ever say "another
// process": the successor of a supervisor that was still alive waited the whole timeout out and was then refused
// with a PATH, so a stalled bounce left an operator nothing to look at and no pid to check. The record is JSON now:
//
//   pid        the owner process, so a refusal NAMES it;
//   startedAt  when that process started (Date.now() - uptime, no subprocess and no OS read), so a pid the
//              machine has since reused is at least visible in the record a reader is handed;
//   token      one random 8-hex name for ONE acquisition. The release only removes a lock whose token is its own,
//              so an outgoing owner that wakes after its successor took over cannot delete the successor's lock -
//              the second owner the old unlink-then-rmdir release could create.
//
// A bare pid - what every writer before this change wrote - still reads, so a lock left behind by an older
// supervisor is taken over by the same dead-owner rule instead of being refused.
const OWNER_MAX_BYTES = 128;
const PID_TEXT = /^[1-9]\d{0,9}$/;
const TOKEN_TEXT = /^[0-9a-f]{8,32}$/;

function ownerText(pid, token, startedAt) {
  return JSON.stringify({ pid, token, startedAt });
}

// The process start instant of THIS process, from the clock Node already keeps. It is written into the record so
// a refusal can say how old the owner is; nothing here can read another pid's start time without a subprocess.
function ownStart() {
  return new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString();
}

// Is the pid a live process? ESRCH is the OS saying it is not; EPERM is a live process this user may not signal.
function alive(pid) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (e) {
    if (e.code === "ESRCH") return false;
    if (e.code === "EPERM") return true;
    throw e;
  }
}

// The owner record, or null when the file is absent or carries nothing readable. An unreadable record is NOT a
// live owner and NOT a dead one - the caller decides by the lock's age, the rule the missing file already had.
function readOwnerFile(file) {
  if (!regular(file)) return null;
  const fd = openSafe(file, fs.constants.O_RDONLY, false);
  try {
    if (fs.fstatSync(fd).size > OWNER_MAX_BYTES) throw new Error(`invalid log lock owner: ${file}`);
    const text = fs.readFileSync(fd, "utf8").trim();
    if (!text) return null;
    if (PID_TEXT.test(text)) {
      const pid = Number(text);
      return pid > 0 && pid <= 0x7fffffff ? { pid, token: null, startedAt: null } : null;
    }
    let rec;
    try {
      rec = JSON.parse(text);
    } catch {
      return null;
    }
    if (!rec || typeof rec !== "object") return null;
    const pid = Number(rec.pid);
    if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) return null;
    return {
      pid,
      token: typeof rec.token === "string" && TOKEN_TEXT.test(rec.token) ? rec.token : null,
      startedAt: typeof rec.startedAt === "string" ? rec.startedAt : null,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// What an owner record reads as, in one line: the pid and, when it has one, the instant that pid started.
function ownerLine(owner, fallback = "an owner that never wrote its pid") {
  if (!owner) return fallback;
  return `pid ${owner.pid}${owner.startedAt ? ` (started ${owner.startedAt})` : ""}`;
}

// ONE CHUNK, APPENDED BY A PROCESS THAT DOES NOT HOLD THE LOCK (row 1645). The successor of a restart wants its
// first line in the file while it WAITS, and the outgoing supervisor still has a child writing into the same file
// for a moment after it hands the lock on. Neither may roll, prune or truncate - those are the owner's - so the
// only write either is allowed is a whole chunk with O_APPEND, behind the same symlink and hard-link refusal as
// every other write here. Two appenders can interleave chunks; neither can lose or corrupt the other's bytes.
function appendChunk(dir, kind, data) {
  if (kind !== "out" && kind !== "err") throw new Error("invalid panel log stream");
  const file = path.join(dir, `server.${kind}.log`);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  if (!bytes.length) return;
  const fd = openSafe(file, fs.constants.O_WRONLY | fs.constants.O_APPEND);
  try {
    fs.writeFileSync(fd, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

function validatePaths(pidFile, outLog, errLog) {
  const dir = path.dirname(path.resolve(pidFile));
  for (const [file, name] of [[pidFile, "server.pid"], [outLog, "server.out.log"], [errLog, "server.err.log"]]) {
    if (!file || path.resolve(file) !== path.join(dir, name)) throw new Error(`invalid panel log path: ${file}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const dirStat = fs.lstatSync(dir);
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw new Error(`unsafe log directory: ${dir}`);
  for (const file of [pidFile, outLog, errLog]) regular(file);
  return dir;
}

// One owner serializes startup, pruning and rolling. A dead owner can be recovered; an unknown owner fails closed
// - but it fails CLOSED BY NAME (row 1645): the refusal carries the owner's pid (and its start instant when the
// record has one) and the lock path, because "still owned by another process: <path>" left a stalled bounce with
// nothing to look at. `onWait` is called once, the first time the lock is found held, so a successor can say in
// its own log that it is waiting and who holds it - before it has any right to write there as an owner.
async function acquire(dir, timeoutMs = 15000, { onWait = null, label = "panel log" } = {}) {
  const lock = path.join(dir, ".server-log-lock");
  const ownerFile = path.join(lock, "owner");
  const token = randomBytes(4).toString("hex");
  const startedAt = ownStart();
  const until = Date.now() + timeoutMs;
  let announced = false;
  let owner = null;
  let tookOver = null;
  while (true) {
    try {
      fs.mkdirSync(lock);
      // The mkdir IS the claim. Whatever sits in the directory now was left by a creator that died between its
      // mkdir and its owner write - no other process may be inside a directory this call has just made.
      try {
        fs.writeFileSync(ownerFile, ownerText(process.pid, token, startedAt), { flag: "w", mode: 0o600 });
      } catch (e) {
        try { fs.rmdirSync(lock); } catch { /* the failed write is the error worth reporting */ }
        throw e;
      }
      // The release removes a lock only while this acquisition still owns it. An outgoing owner that releases
      // late - after its successor has taken the directory - must not delete the successor's lock.
      const release = () => {
        let now = null;
        try { now = readOwnerFile(ownerFile); } catch { now = null; }
        if (now && now.token !== null && now.token !== token) return false;
        if (now && now.token === null && now.pid !== process.pid) return false;
        try { fs.unlinkSync(ownerFile); } catch (e) { if (e.code !== "ENOENT") throw e; }
        try { fs.rmdirSync(lock); } catch (e) { if (e.code !== "ENOENT" && e.code !== "ENOTEMPTY") throw e; }
        return true;
      };
      release.lock = lock;
      release.token = token;
      release.owner = { pid: process.pid, token, startedAt };
      release.tookOver = tookOver;
      return release;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    let st;
    try { st = fs.lstatSync(lock); } catch (e) { if (e.code === "ENOENT") continue; throw e; }
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error(`unsafe log lock: ${lock}`);
    let dead = false;
    let seen = null;
    try {
      seen = readOwnerFile(ownerFile);
      if (!seen) throw Object.assign(new Error(`missing log lock owner: ${lock}`), { code: "ENOENT" });
      if (!alive(seen.pid)) dead = true;
    } catch (e) {
      // Allow an owner time to create its metadata, or a crashed creator to become stale.
      if (e.code !== "ENOENT") throw e;
      dead = Date.now() - st.mtimeMs > 30000;
    }
    if (seen) owner = seen;
    if (!announced && typeof onWait === "function") {
      announced = true;
      try { onWait(owner, lock); } catch { /* a reader that throws is not a lock decision */ }
    }
    if (dead) {
      // Serialize reclaimers and recheck: another starter may already have replaced the dead owner.
      const recovery = path.join(dir, ".server-log-recovery");
      let fd;
      try { fd = fs.openSync(recovery, "wx"); } catch (e) { if (e.code !== "EEXIST") throw e; }
      if (fd !== undefined) {
        try {
          let stillDead = false;
          try {
            const current = fs.lstatSync(lock);
            if (!current.isDirectory() || current.isSymbolicLink()) throw new Error(`unsafe log lock: ${lock}`);
            try {
              const now = readOwnerFile(ownerFile);
              if (!now) throw Object.assign(new Error(`missing log lock owner: ${lock}`), { code: "ENOENT" });
              if (!alive(now.pid)) {
                stillDead = true;
                tookOver = now;
              }
            } catch (e) { if (e.code !== "ENOENT") throw e; stillDead = Date.now() - current.mtimeMs > 30000; }
            if (stillDead) {
              try { fs.unlinkSync(ownerFile); } catch (e) { if (e.code !== "ENOENT") throw e; }
              fs.rmdirSync(lock);
            }
          } catch (e) { if (e.code !== "ENOENT") throw e; }
        } finally { fs.closeSync(fd); fs.unlinkSync(recovery); }
        continue;
      }
    }
    if (Date.now() >= until) {
      throw new Error(`${label} is still owned by ${ownerLine(owner)} at ${lock} after ${Math.round(timeoutMs / 1000)}s`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

class RotatingPanelLog {
  constructor(dir, { maxBytes = MAX_BYTES, segmentBytes = SEGMENT_BYTES, now = () => Date.now(), roll = true } = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(segmentBytes) || segmentBytes < 1 || segmentBytes > maxBytes) throw new Error("invalid panel log limits");
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.segmentBytes = segmentBytes;
    this.now = now;
    this.hour = Math.floor(now() / HOUR);
    // A HANDOVER DOES NOT MOVE THE FILE ITS PREDECESSOR IS STILL WRITING TO (row 1645). A fresh start preserves the
    // previous run as an archive, and that is all this roll is for. The successor of a restart is not a fresh
    // start: the restart helper holds its own handle on the err log (lib/restart-controller.js opens it), so a roll
    // here moves the inode out from under it and the helper's last line - the one that says why a replacement died -
    // lands in an archive while the active file a reader tails says nothing. `roll: false` keeps one file for the
    // bounce; the size cap still prunes it and the hourly tick still rolls it.
    if (roll) this.roll(); // Preserve a previous run, even if it was within the same hour.
    this.prune(0);
  }

  active(kind) { return path.join(this.dir, `server.${kind}.log`); }

  files() {
    return fs.readdirSync(this.dir).filter((name) => name === "server.out.log" || name === "server.err.log" || ARCHIVE.test(name)).map((name) => {
      const file = path.join(this.dir, name);
      const st = regular(file, false);
      return { name, file, size: st.size, mtime: st.mtimeMs };
    });
  }

  roll() {
    const suffix = `${new Date(this.now()).toISOString().replace(/[-:.]/g, "")}-${randomBytes(4).toString("hex")}`;
    for (const kind of ["out", "err"]) {
      const file = this.active(kind);
      const st = regular(file);
      if (st && st.size) {
        const dest = `${file}.${suffix}`;
        if (regular(dest)) throw new Error(`panel log archive already exists: ${dest}`);
        fs.renameSync(file, dest);
      }
    }
    this.hour = Math.floor(this.now() / HOUR);
  }

  // Discard oldest archives first. Oversized legacy files keep only their newest bytes.
  prune(reserve) {
    const active = new Set(["server.out.log", "server.err.log"]);
    const files = this.files().sort((a, b) => (active.has(b.name) - active.has(a.name)) || b.mtime - a.mtime || b.name.localeCompare(a.name));
    let left = this.maxBytes - reserve;
    for (const f of files) {
      if (f.size <= left) { left -= f.size; continue; }
      if (left <= 0) { fs.unlinkSync(f.file); continue; }
      const fd = openSafe(f.file, fs.constants.O_RDWR);
      const tail = Buffer.alloc(left);
      try {
        let read = 0;
        while (read < left) {
          const n = fs.readSync(fd, tail, read, left - read, f.size - left + read);
          if (!n) throw new Error(`short read from panel log: ${f.file}`);
          read += n;
        }
        fs.ftruncateSync(fd, 0);
        fs.writeFileSync(fd, tail);
      } finally { fs.closeSync(fd); }
      left = 0;
    }
  }

  tick() {
    if (Math.floor(this.now() / HOUR) !== this.hour) this.roll();
  }

  write(kind, data) {
    if (kind !== "out" && kind !== "err") throw new Error("invalid panel log stream");
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    let offset = 0;
    while (offset < bytes.length) {
      this.tick();
      const size = ["out", "err"].reduce((sum, k) => sum + (regular(this.active(k))?.size || 0), 0);
      if (size >= this.segmentBytes) { this.roll(); continue; }
      if (bytes.length - offset <= this.segmentBytes && bytes.length - offset > this.segmentBytes - size) { this.roll(); continue; }
      const take = Math.min(bytes.length - offset, this.segmentBytes - size);
      this.prune(take);
      const file = this.active(kind);
      const fd = openSafe(file, fs.constants.O_WRONLY | fs.constants.O_APPEND);
      try { fs.writeFileSync(fd, bytes.subarray(offset, offset + take)); } finally { fs.closeSync(fd); }
      offset += take;
    }
  }
}

// The supervisor the replacement runs under. `options.port` and `options.restartId` travel with it because the
// supervisor has to PROVE a handover: the port is the question it asks, and the restart's id is the name the
// handover record is written under. Both are optional - a caller that passes neither (the older call shape, and
// start-background.mjs) gets a supervisor that supervises exactly as it always has.
//
// ONE LISTENER, INSTALLED AT SPAWN (row 1424). The supervisor's first message is the pid it started; every
// later one is an exit it has to report, because the exit code is the one fact a pid that is gone cannot tell.
// `once("message")` resolved the launch and then left a window - until the caller registered its own listener -
// in which an exit notice was emitted with nobody listening and dropped: the dies-before-it-binds record lost its
// exit code in about one run in eight at the suite's concurrency. The caller's `onExit` is called from this one
// listener instead, so no notice can land between the resolve and the handler that wants it.
function launchSupervisor(serverPath, pidFile, outLog, errLog, { port = 0, restartId = null, onExit = null } = {}) {
  return new Promise((resolve, reject) => {
    const extra = [];
    if (port) extra.push(String(port));
    else if (restartId) extra.push("");
    if (restartId) extra.push(String(restartId));
    const child = spawn(process.execPath, [path.join(__dirname, "panel-log-supervisor.cjs"), serverPath, pidFile, outLog, errLog, ...extra], {
      cwd: path.dirname(path.resolve(serverPath)), detached: true, windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ...process.env, ...(restartId ? { PANEL_RESTART_ID: String(restartId) } : {}) },
    });
    let ready = false;
    const timer = setTimeout(() => { child.kill(); reject(new Error("panel log supervisor did not start")); }, 20000);
    child.once("error", (e) => { clearTimeout(timer); reject(e); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`panel log supervisor exited before launch (${code})`)); });
    child.on("message", (msg) => {
      if (!ready) {
        ready = true;
        clearTimeout(timer);
        if (!msg || !msg.pid) { child.disconnect(); reject(new Error(msg?.error || "panel log supervisor failed")); return; }
        child.unref();
        resolve({ supervisor: child, pid: msg.pid });
        return;
      }
      if (msg && msg.exit && typeof onExit === "function") onExit(msg.exit);
    });
  });
}

module.exports = {
  RotatingPanelLog, acquire, appendChunk, ownerLine, launchSupervisor, readOwnerFile, validatePaths, readPid, writePid, MAX_BYTES, SEGMENT_BYTES,
};
