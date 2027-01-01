// The Element room: every wait on a person, carried by the ONE bridge already running.
//
// Cut out of lib/assistant.js on 2026-11-28, the first of the four cuts entry 4 of
// docs/reports/module-separation-plan-2026-11-28.html names for that file. It is a PURE MOVE: every line below the
// imports is lib/assistant.js's lines 9,174-10,086 at 995b78f1, byte for byte, so the room's record shape, its
// two file channels and its filing door are unchanged. The only text this cut adds is this header and the import
// list; nothing in the room was reworded, re-ordered or retyped.
//
// What lives here, and nothing else:
//
//   · waitText - the text of ONE wait, built from the record alone: every option with its letter, the
//     destructive warning, and the outcome once it has one.
//   · createBridgeChannel - the bridge's two file channels (outbox.txt out, the bridge's log in) as one object,
//     injected so a test can point them at a scratch directory with no Matrix credentials and no Python.
//   · ElementChannel - the store of sent waits: one record per wait keyed by the wait's own key, edited in place
//     when it resolves, plus the inbound read, the inbox and the room's filing door.
//
// The parent file keeps re-exporting the three names, which is what makes the cut move no import site: server.js
// builds the channel and the room from ./lib/assistant.js, and test/element-assist.test.js drives all three from
// the same path it has always used.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { mkdir, open, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
// The first assistant's id and the number a record's id carries: the room names a filing target in words, and
// the words come from these two, not from a second reading of the records.
import { PRIMARY_ASSISTANT, assistantNumber } from "../assistants.js";
// The approval's own labels and letters, and the one test that says whether an option harms: the same three the
// parent imports for the room's approval card.
import { APPROVAL_CHOICE_LABEL, WAIT_LETTERS, isDestructiveAsk } from "../jobs.js";
// The room id and the bridge's script path, resolved by the module that owns the matrix block's shape.
import { matrixConfig } from "../matrix-bridge.js";
// Where the panel's state lives: the room's own file sits beside the assistant file.
import { statePaths } from "../paths.js";

// =====================================================================================================
// The Element room: every wait on a person, carried by the ONE bridge already running
// =====================================================================================================
//
// The Matrix bridge is a separate Python program and it already owns the protocol: the login, the E2EE room,
// the sync loop, the Hermes worker behind it. Nothing here speaks Matrix, starts a second client or writes a
// second pid file — the panel reuses the process it already supervises, through the two file-shaped channels
// that program exposes:
//
//   outbox.txt   the bridge polls it every few seconds, sends its whole text as ONE message and renames it to
//                outbox.sent. Writing that file IS sending; that is the entire outbound protocol.
//   its stdout   the panel spawned the bridge with `<logsDir>/matrix-bridge.log` as its stdout, and the
//                bridge prints every message it receives as `[HH:MM:SS] <- <room>: <body>`. Reading the new
//                lines of that log IS receiving.
//
// What travels is ONLY a wait a person can answer — a clarify card, a run's approval, the panel's own
// permission box — carrying its lettered options, plus an answer to a question the room asked. No stream, no
// status, no journal line: a room that narrates is a room nobody reads.
//
// The COUNT is the other half of the design. One message per wait, keyed by the wait's own key, so a repaint
// or a restart cannot send a second copy; when the wait resolves the same record is edited in place — its
// `text` gains the outcome — and nothing is re-sent. A send that fails becomes a record the Gateway block
// draws, never a swallowed error, and Retry re-sends THAT record rather than making another one.

const ELEMENT_MESSAGE_CAP = 80;
const ELEMENT_FAIL_CAP = 20;
// What the Bridge tab may show of the room. The panel keeps the last few INBOUND lines it read from the bridge
// log and nothing more: a room transcript is not this panel's record to keep, and "never a full transcript" is a
// property of the store, not a rule the page is trusted to follow. Outbound records already have their own cap.
const ELEMENT_INBOUND_CAP = 20;
const ELEMENT_INBOUND_TEXT = 280;
// How long the bridge gets to drain its outbox, and how long a new message waits for the previous one to go.
// A bridge mid-turn can be slow; the message says so rather than pretending it was delivered.
const ELEMENT_DRAIN_MS = 25_000;
const ELEMENT_OUTBOX_MS = 30_000;
const ELEMENT_POLL_MS = 150;

const elementIso = (ms) => new Date(Number.isFinite(Number(ms)) ? Number(ms) : Date.now()).toISOString();

// The text of one wait, built from the record alone. Two properties are this function's whole job: every
// option the card offers appears WITH its letter, and a destructive option says so in the message — because
// nothing else is sent for this wait, a second warning could only be a second copy.
export function waitText(msg = {}) {
  const out = [];
  const kind = msg.kind === "approval" ? "approval" : msg.kind === "permission" ? "permission" : "question";
  out.push(`⧉ WTGUI ${kind}${msg.n ? ` · wait ${msg.n}` : ""}${msg.title ? ` · ${msg.title}` : ""}`);
  if (msg.where) out.push(String(msg.where));
  // A re-ask is the panel asking again about THIS prompt, never a second question: the count rides in
  // the one message and nothing else is sent for it.
  if (Number(msg.reasks) > 0) out.push(`↻ asked again ${Number(msg.reasks)}× — still unanswered`);
  out.push("");
  if (msg.prompt) out.push(kind === "approval" ? `$ ${msg.prompt}` : String(msg.prompt));
  else out.push("(no prompt text)");
  const choices = Array.isArray(msg.choices) ? msg.choices : [];
  if (choices.length) {
    out.push("");
    for (const c of choices) out.push(`  ${c.letter}. ${c.label}${c.destructive ? "   ⚠ destructive" : ""}`);
    out.push("");
    out.push(`Reply with one letter — ${choices.map((c) => c.letter).join(" or ")}. The panel presses that option.`);
    if (choices.some((c) => c.destructive)) {
      out.push("A destructive option needs a second word: reply its letter, then reply go. Nothing runs on the letter alone.");
    }
    if (Number(msg.n) > 0) out.push(`More than one wait can be open at once — prefix its number to be exact (${msg.n}${choices[0].letter}).`);
  } else {
    out.push("");
    out.push("Reply with your answer — the panel types it into the question.");
  }
  out.push("");
  out.push(`one message per ${kind} — the panel sends nothing else about this one.`);
  if (msg.status === "awaiting-go" && msg.pending) {
    out.push("");
    out.push(`⏳ ${msg.pending.letter}. ${msg.pending.label} chosen — reply go to run it, or cancel.`);
  }
  if (["answered", "closed", "resolved"].includes(msg.status)) {
    out.push("");
    out.push(`${msg.status === "answered" ? "✓" : "✕"} ${msg.resolution || "resolved"}`);
  }
  if (msg.send && msg.send.error) {
    out.push("");
    out.push(`⚠ NOT DELIVERED: ${msg.send.error}`);
  }
  if (msg.applyError) {
    out.push("");
    out.push(`⚠ the panel could not apply the answer: ${msg.applyError}`);
  }
  // A pick that arrived after this wait closed. The room was told once, at the time (`latePick`); the record keeps
  // the same fact so the panel's Bridge view cannot tell a reader their late answer simply vanished.
  for (const late of Array.isArray(msg.latePicks) ? msg.latePicks : []) {
    out.push("");
    out.push(`↩ ${late.letter} arrived after this wait closed and was not applied - acknowledged in the room`);
  }
  return out.join("\n");
}

// The bridge's two file channels, as one object. Injected so a test can point them at a scratch directory
// and run the whole loop with no Matrix credentials and no Python at all.
export function createBridgeChannel({ config = {}, outboxPath = null, logPath = null, status = null, clock = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let matrix = { scriptPath: "", roomId: "" };
  try {
    matrix = matrixConfig(config.matrix);
  } catch {
    /* an unreadable config is a channel with no paths; every send then says so */
  }
  let defaults = { matrixLogFile: "" };
  try {
    defaults = statePaths(config);
  } catch {
    /* the same: the caller may have named both paths itself */
  }
  const outbox = String(outboxPath || process.env.BRIDGE_OUTBOX || (matrix.scriptPath ? path.join(path.dirname(matrix.scriptPath), "outbox.txt") : "")).trim();
  const log = String(logPath || defaults.matrixLogFile || "").trim();
  const now = () => Number(clock()) || Date.now();
  const stateOf = () => {
    try {
      return typeof status === "function" ? status() : null;
    } catch {
      return null;
    }
  };
  const sentFile = () => (/\.txt$/i.test(outbox) ? outbox.replace(/\.txt$/i, ".sent") : `${outbox}.sent`);

  return {
    paths: () => ({ outbox: outbox || null, log: log || null }),
    status: () => ({ ...(stateOf() || {}), outbox: outbox || null, log: log || null }),

    // One message per call, and the call does not return until the bridge has taken it: `outbox.txt` existing
    // after a write means the previous text has not gone yet, and writing over it would merge two waits into
    // one message. A timeout is a failure the block draws, not a retry that might duplicate it.
    async send(text) {
      const body = String(text == null ? "" : text).trim();
      if (!body) return { ok: false, error: "an empty message is not sent" };
      if (!outbox) return { ok: false, error: "no outbox path — matrix.scriptPath is empty, so the bridge's outbox cannot be found" };
      const s = stateOf();
      if (s && s.running === false) {
        return {
          ok: false,
          error: `the Matrix bridge is not running${s.stalePid ? ` (a stale pid file names ${s.stalePid})` : ""} — nothing was written, because a file written now would go out whenever it next starts`,
        };
      }
      const untilClear = now() + ELEMENT_OUTBOX_MS;
      while (existsSync(outbox) && now() < untilClear) await sleep(ELEMENT_POLL_MS);
      if (existsSync(outbox)) {
        return { ok: false, error: `the bridge has not drained ${outbox} within ${Math.round(ELEMENT_OUTBOX_MS / 1000)}s — this message was NOT written, so two waits cannot become one message` };
      }
      try {
        mkdirSync(path.dirname(outbox), { recursive: true });
        const tmp = `${outbox}.${process.pid}.${now()}.tmp`;
        writeFileSync(tmp, body, "utf8");
        renameSync(tmp, outbox);
      } catch (e) {
        return { ok: false, error: `could not write ${outbox}: ${String((e && e.message) || e)}` };
      }
      const until = now() + ELEMENT_DRAIN_MS;
      while (now() < until) {
        if (!existsSync(outbox)) return { ok: true, at: elementIso(now()) };
        let sent = "";
        try {
          sent = readFileSync(sentFile(), "utf8");
        } catch {
          sent = "";
        }
        if (sent.trim() === body) return { ok: true, at: elementIso(now()), note: "delivered (read from outbox.sent)" };
        await sleep(ELEMENT_POLL_MS);
      }
      return { ok: false, error: `the bridge did not pick the message up within ${Math.round(ELEMENT_DRAIN_MS / 1000)}s — it is in ${outbox}, undelivered` };
    },

    // Every `<- ` line after `offset`, and the offset a next read should start from. Only WHOLE lines are
    // consumed, and a log that shrank (the bridge truncates its own at 5 MB) restarts from the top rather
    // than waiting for a byte position that no longer exists.
    read(offset = 0) {
      if (!log) return { offset: Number(offset) || 0, entries: [] };
      let start = Number(offset) || 0;
      if (start < 0) start = 0;
      let size = 0;
      try {
        size = statSync(log).size;
      } catch {
        return { offset: Number(offset) || 0, entries: [] };
      }
      if (size === start) return { offset: start, entries: [] };
      if (size < start) start = 0;
      if (size === 0) return { offset: 0, entries: [] };
      const delta = size - start;
      const buf = Buffer.allocUnsafe(delta);
      let pos = 0;
      let fd = null;
      try {
        fd = openSync(log, "r");
        while (pos < delta) {
          const n = readSync(fd, buf, pos, delta - pos, start + pos);
          if (n <= 0) break;
          pos += n;
        }
      } catch {
        return { offset: Number(offset) || 0, entries: [] };
      } finally {
        if (fd !== null) {
          try {
            closeSync(fd);
          } catch {
            /* closing a failed fd is harmless */
          }
        }
      }
      return parseInboundSlice(buf.subarray(0, pos), start);
    },

    async readAsync(offset = 0) {
      if (!log) return { offset: Number(offset) || 0, entries: [] };
      let start = Number(offset) || 0;
      if (start < 0) start = 0;
      let size = 0;
      try {
        size = (await stat(log)).size;
      } catch {
        return { offset: Number(offset) || 0, entries: [] };
      }
      if (size === start) return { offset: start, entries: [] };
      if (size < start) start = 0;
      if (size === 0) return { offset: 0, entries: [] };
      const delta = size - start;
      const buf = Buffer.allocUnsafe(delta);
      let pos = 0;
      let fh = null;
      try {
        fh = await open(log, "r");
        while (pos < delta) {
          const { bytesRead } = await fh.read(buf, pos, delta - pos, start + pos);
          if (bytesRead <= 0) break;
          pos += bytesRead;
        }
      } catch {
        return { offset: Number(offset) || 0, entries: [] };
      } finally {
        if (fh !== null) {
          try {
            await fh.close();
          } catch {
            /* closing a failed handle is harmless */
          }
        }
      }
      return parseInboundSlice(buf.subarray(0, pos), start);
    },
  };
}

function parseInboundSlice(buf, start) {
  const slice = buf.toString("utf8");
  const cut = slice.lastIndexOf("\n");
  if (cut < 0) return { offset: start, entries: [] };
  const whole = slice.slice(0, cut + 1);
  const entries = [];
  let cur = null;
  for (const raw of whole.split("\n")) {
    const line = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
    const m = /^\[(\d{1,2}:\d{2}:\d{2})\]\s*<-\s*(.+?):\s?(.*)$/.exec(line);
    if (m) {
      cur = { at: m[1], room: m[2], text: m[3] };
      entries.push(cur);
      continue;
    }
    if (/^\[/.test(line)) {
      cur = null; // any other log line ends the message it followed
      continue;
    }
    if (cur && line.trim()) cur.text += `\n${line}`; // a multi-line message continues under its own head
  }
  return { offset: start + Buffer.byteLength(whole, "utf8"), entries };
}

export class ElementChannel {
  constructor({ config = {}, jobs = null, approvals = null, assistant = null, bridge = null, getProjects = () => [], getRows = () => [], onLog = () => {}, onEvent = () => {}, clock = () => Date.now(), stateFile = null } = {}) {
    this.config = config;
    this.jobs = jobs;
    // The panel's own permission box (lib/approvals.js): an approval waiting on a human that did not come from
    // a run's gateway. Same letters, same `once/deny` vocabulary, different control call.
    this.approvals = approvals;
    // The Assistant itself, for the two queue doors (`queueView` / `queueMutate`) — filing work goes through the
    // panel's OWN add semantics, never a second writer of queue.json.
    this.assistant = assistant;
    this.getProjects = getProjects;
    this.getRows = getRows;
    this.onLog = onLog;
    this.onEvent = typeof onEvent === "function" ? onEvent : () => {};
    this.clock = clock;
    const own = statePaths(config);
    this.file = stateFile || path.join(path.dirname(own.assistantFile), "element.json");
    this.bridge = bridge || createBridgeChannel({ config, clock });
    this.messages = [];
    this.failures = [];
    // The last few lines the panel HEARD, not a transcript: text clipped, count capped. `inbox` below is the
    // log cursor (offset, entries, last text); this is the small list the Bridge tab's Messages section draws.
    this.inbound = [];
    this.inbox = { offset: 0, at: null, entries: 0, lastText: null };
    this.seq = 0;
    this.busy = null;
    this._saving = null;
    this._dirty = false;
    // One send at a time, in order: the bridge's outbox holds one message, so two waits discovered in the same
    // pass must go out as two messages, never as one merged text.
    this.queue = Promise.resolve();
    this.load();
  }

  // The room the bridge talks in, as the panel's config names it. Empty means nothing can be sent — a message
  // written into the outbox with no room would go out whenever somebody configured one.
  roomId() {
    try {
      return String(matrixConfig(this.config.matrix).roomId || "").trim();
    } catch {
      return "";
    }
  }

  // ---- storage ---------------------------------------------------------------------------------------

  load() {
    try {
      const doc = JSON.parse(readFileSync(this.file, "utf8"));
      this.messages = Array.isArray(doc.messages) ? doc.messages.filter((m) => m && m.id) : [];
      this.failures = Array.isArray(doc.failures) ? doc.failures.slice(-ELEMENT_FAIL_CAP) : [];
      this.inbound = Array.isArray(doc.inbound)
        ? doc.inbound.filter((m) => m && typeof m.text === "string").slice(-ELEMENT_INBOUND_CAP)
        : [];
      const box = doc.inbox && typeof doc.inbox === "object" ? doc.inbox : {};
      this.inbox = { offset: Number(box.offset) || 0, at: box.at || null, entries: Number(box.entries) || 0, lastText: box.lastText || null };
      this.seq = Number(doc.seq) || this.messages.reduce((n, m) => Math.max(n, Number(m.n) || 0), 0);
      // Nothing is re-sent on load: a record whose send failed is `unsent`, and only the block's Retry (or a new
      // wait, which is a different key) moves it. A restart is not a second copy.
    } catch {
      /* no file yet: an empty record, and the first pass decides what goes out */
    }
  }

  serialize() {
    return `${JSON.stringify({ version: 1, seq: this.seq, messages: this.messages, failures: this.failures, inbound: this.inbound, inbox: this.inbox }, null, 2)}\n`;
  }

  saveSync() {
    try {
      this._dirty = false;
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, this.serialize(), "utf8");
      renameSync(tmp, this.file);
    } catch (e) {
      this.onLog(`element: could not write ${this.file}: ${String((e && e.message) || e)}`);
    }
  }

  saveAsync() {
    this._dirty = true;
    if (this._saving) return this._saving;
    this._saving = (async () => {
      try {
        while (this._dirty) {
          this._dirty = false;
          const payload = this.serialize();
          await mkdir(path.dirname(this.file), { recursive: true });
          const tmp = `${this.file}.${process.pid}.tmp`;
          await writeFile(tmp, payload, "utf8");
          await rename(tmp, this.file);
        }
      } catch (e) {
        this.onLog(`element: could not write ${this.file}: ${String((e && e.message) || e)}`);
      } finally {
        this._saving = null;
      }
    })();
    return this._saving;
  }

  save({ sync = false } = {}) {
    return sync ? this.saveSync() : this.saveAsync();
  }

  // ---- the pass --------------------------------------------------------------------------------------

  // Serialised: the server's clock may fire while a previous pass is still waiting for the bridge to drain,
  // and two passes over one wait would be two messages.
  sweep() {
    if (this.busy) return this.busy;
    this.busy = this.pass().finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  async pass() {
    const waits = this.waits();
    const waitByKey = new Map();
    for (const w of waits) {
      if (!waitByKey.has(w.key)) waitByKey.set(w.key, w);
    }
    const seenIds = new Set();
    for (const m of this.messages) seenIds.add(m.id);
    let moved = false;
    // 1. every wait nobody has seen yet goes out, exactly once.
    for (const w of waits) {
      if (seenIds.has(w.key)) continue;
      const msg = this.messageFor(w);
      this.messages.push(msg);
      seenIds.add(msg.id);
      this.trim();
      moved = true;
      await this.deliver(msg);
    }
    // 2. a wait the panel no longer holds is closed IN PLACE: one record, its text edited, nothing sent.
    //    A wait it STILL holds keeps its record too — a re-ask (a question asked again, an hour later)
    //    moves the count on that one record, never a second message. See `Jobs.reaskQuestion`.
    for (const m of this.messages) {
      if (!["open", "awaiting-go", "unsent", "held"].includes(m.status)) continue;
      const w = waitByKey.get(m.id);
      if (!w) {
        this.close(m);
        moved = true;
        continue;
      }
      const n = Number(w.reasks) || 0;
      if (n !== Number(m.reasks || 0)) {
        m.reasks = n;
        moved = true;
      }
    }
    const heard = await this.listen();
    if (moved || heard) {
      await this.save();
      this.onEvent({ type: "element", element: this.state() });
    }
    return this.state();
  }

  // Every wait on a person this panel is holding, from the two places it can hold one.
  waits() {
    const out = [];
    if (this.jobs && typeof this.jobs.waitingOnPerson === "function") {
      try {
        out.push(...(this.jobs.waitingOnPerson() || []));
      } catch (e) {
        this.onLog(`element: could not read the board's waits: ${String((e && e.message) || e)}`);
      }
    }
    if (this.approvals && typeof this.approvals.list === "function") {
      let list = [];
      try {
        list = this.approvals.list() || [];
      } catch {
        list = [];
      }
      for (const r of list) {
        if (!r || !r.id) continue;
        const harms = isDestructiveAsk(r.command);
        out.push({
          key: `permission:${r.id}`,
          kind: "permission",
          jobId: String(r.id),
          thread: r.thread || null,
          requestId: String(r.id),
          title: String(r.description || r.command || "the panel's permission box").slice(0, 160),
          where: String(r.surface || ""),
          prompt: String(r.command || r.description || ""),
          multiSelect: false,
          at: r.receivedAt || null,
          deadline: Number(r.deadline) || null,
          choices: (Array.isArray(r.allowed) ? r.allowed : ["once", "deny"]).map((value, i) => ({
            letter: WAIT_LETTERS[i] || "",
            value,
            label: APPROVAL_CHOICE_LABEL[value] || value,
            destructive: harms && value !== "deny",
          })),
        });
      }
    }
    return out;
  }

  messageFor(w) {
    this.seq += 1;
    return {
      id: w.key,
      n: this.seq,
      kind: w.kind,
      jobId: w.jobId,
      thread: w.thread || null,
      requestId: w.requestId || null,
      title: w.title || "",
      where: w.where || "",
      prompt: w.prompt || "",
      choices: (w.choices || []).map((c) => ({ ...c })),
      multiSelect: Boolean(w.multiSelect),
      // Carried so a Retry after a failed send tells the truth about how often this question has been
      // asked; the send itself happens once, at reasks=0. See `waitText`.
      reasks: Number(w.reasks) || 0,
      at: w.at || elementIso(this.clock()),
      editedAt: null,
      status: "open",
      resolution: null,
      pending: null,
      send: null,
      sentAt: null,
      applyError: null,
    };
  }

  trim() {
    if (this.messages.length <= ELEMENT_MESSAGE_CAP) return;
    const keep = new Set(["open", "awaiting-go", "unsent", "held"]);
    let over = this.messages.length - ELEMENT_MESSAGE_CAP;
    this.messages = this.messages.filter((m) => {
      if (over <= 0 || keep.has(m.status)) return true;
      over -= 1;
      return false;
    });
  }

  // ---- out ------------------------------------------------------------------------------------------

  sendText(text) {
    const run = async () => {
      try {
        return await this.bridge.send(text);
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  async deliver(msg) {
    if (!this.roomId()) {
      msg.status = "held";
      msg.send = { ok: null, at: elementIso(this.clock()), error: null, note: "no room is configured (matrix.roomId is empty) — nothing was sent" };
      return msg;
    }
    const out = await this.sendText(waitText(msg));
    msg.sentAt = elementIso(this.clock());
    msg.send = { ok: Boolean(out && out.ok), at: msg.sentAt, error: out && out.ok ? null : String((out && out.error) || "the bridge refused the message") };
    if (msg.send.ok) {
      msg.status = "open";
      this.onLog(`element: wait ${msg.n} sent (${msg.kind}) — ${String(msg.title || "").slice(0, 80)}`);
    } else {
      msg.status = "unsent";
      this.fail(msg, msg.send.error, "send");
    }
    return msg;
  }

  fail(msg, error, kind) {
    const text = String(error || "failed");
    this.failures.push({ at: elementIso(this.clock()), kind, id: (msg && msg.id) || null, n: (msg && msg.n) || null, title: (msg && msg.title) || "", error: text });
    if (this.failures.length > ELEMENT_FAIL_CAP) this.failures.splice(0, this.failures.length - ELEMENT_FAIL_CAP);
    this.onLog(`element: ${kind} FAILED${msg && msg.n ? ` for wait ${msg.n}` : ""}: ${text}`);
  }

  // The wait ended without this channel: answered on the card, withdrawn, timed out, or answered somewhere else.
  // The record is CLOSED, not deleted, and its text gains the outcome — the panel's half of "edited in place".
  close(m) {
    const job = this.jobFor(m.jobId);
    let resolution = "";
    if (m.kind === "approval") {
      const done = job && job.approvalDone;
      if (done && done.choice) resolution = `${done.choice === "deny" ? "denied" : `allowed (${done.choice})`}${done.command ? `: ${String(done.command).slice(0, 140)}` : ""}`;
    } else if (m.kind === "clarify") {
      const done = job && job.questionDone;
      if (done && done.answer) resolution = `answered on the board: ${String(done.answer).slice(0, 200)}`;
      else if (done && done.closed) resolution = "closed — answered elsewhere, withdrawn, or timed out";
    } else if (m.kind === "permission" && this.approvals && typeof this.approvals.status === "function") {
      try {
        const st = this.approvals.status(m.jobId);
        if (st && st.status === "answered") resolution = `answered on the board: ${st.choice}`;
      } catch {
        /* no record is the same as no sentence */
      }
    }
    m.status = "closed";
    m.resolution = resolution || "closed — the panel no longer holds this request";
    m.pending = null;
    // When the wait STOPPED, kept apart from the last edit: a late pick rewrites the record, and a second late
    // pick must still measure how long the wait was open rather than how long ago the first one was answered.
    m.closedAt = elementIso(this.clock());
    m.editedAt = m.closedAt;
  }

  jobFor(id) {
    if (!this.jobs) return null;
    try {
      if (typeof this.jobs.get === "function") {
        const one = this.jobs.get(String(id || ""));
        if (one) return one;
      }
      if (typeof this.jobs.list === "function") return (this.jobs.list() || []).find((j) => String(j.id) === String(id)) || null;
    } catch {
      /* a store that cannot answer is no sentence, not a crash */
    }
    return null;
  }

  // ---- in -------------------------------------------------------------------------------------------

  async listen() {
    if (!this.bridge || (typeof this.bridge.readAsync !== "function" && typeof this.bridge.read !== "function")) return false;
    const out = typeof this.bridge.readAsync === "function"
      ? await this.bridge.readAsync(this.inbox.offset)
      : this.bridge.read(this.inbox.offset);
    if (!out) return false;
    const before = this.inbox.offset;
    this.inbox.offset = Number(out.offset) || 0;
    const entries = Array.isArray(out.entries) ? out.entries : [];
    for (const e of entries) {
      this.inbox.entries += 1;
      this.inbox.at = e.at || this.inbox.at;
      this.inbox.lastText = String((e && e.text) || "").slice(0, 200);
      // The panel's own receipt time, the bridge's time-of-day beside it, and at most 280 characters —
      // this list is a recent-events view, not the room's transcript.
      const heard = String((e && e.text) || "");
      this.inbound.push({
        at: elementIso(this.clock()),
        bridgeAt: (e && e.at) || null,
        room: String((e && e.room) || "").slice(0, 80),
        text: heard.slice(0, ELEMENT_INBOUND_TEXT),
        clipped: heard.length > ELEMENT_INBOUND_TEXT,
      });
      if (this.inbound.length > ELEMENT_INBOUND_CAP) this.inbound.splice(0, this.inbound.length - ELEMENT_INBOUND_CAP);
      try {
        await this.hear(e);
      } catch (err) {
        this.onLog(`element: could not handle a room message: ${String((err && err.message) || err)}`);
      }
    }
    return entries.length > 0 || before !== this.inbox.offset;
  }

  // One message from the room. The order is the whole policy: the destructive confirmation first, then a
  // letter, then an answer to an open question, then the two queue doors, then silence. Nothing here sends a
  // message the room did not ask for.
  async hear(entry) {
    const text = String((entry && entry.text) || "").trim();
    if (!text) return false;
    this.onLog(`element: room -> ${text.slice(0, 120)}`);
    const armed = this.messages.filter((m) => m.status === "awaiting-go" && m.pending);
    if (/^go[.!]?$/i.test(text)) {
      if (!armed.length) return false;
      await this.applyChoice(armed[armed.length - 1], { ...armed[armed.length - 1].pending, destructive: true });
      return true;
    }
    if (/^(cancel|stop|never ?mind|abort|no)[.!]?$/i.test(text)) {
      if (!armed.length) return false;
      for (const m of armed) {
        m.pending = null;
        m.status = "open";
        m.editedAt = elementIso(this.clock());
      }
      await this.save();
      this.onEvent({ type: "element", element: this.state() });
      this.onLog("element: the armed choice was cancelled");
      return true;
    }
    // A letter, optionally prefixed with the wait number ("3B") so two open waits are never ambiguous. A
    // NUMBERED pick may also carry the reader's own words after it ("530B. use javaorcl_two instead"): people
    // type the choice and the caveat in one message, and a bare-letter parser dropped exactly those. The number
    // is what makes it safe — an unnumbered one-letter opening ("I think ...") stays prose, never a choice.
    const pick = /^(?:#?(\d+)[\s.:-]*)?([a-z])[.)]?$/i.exec(text);
    const noted = pick ? null : /^#?(\d+)[\s.:-]*([a-z])[.)]?[\s:—–-]+(\S[\s\S]*)$/i.exec(text);
    const hit = pick || noted;
    if (hit) {
      const n = hit[1] ? Number(hit[1]) : null;
      const letter = hit[2].toUpperCase();
      const note = noted ? String(noted[3]).trim() : "";
      const open = this.messages.filter((m) => m.status === "open" && (n == null || Number(m.n) === n));
      const msg = [...open].reverse().find((m) => (m.choices || []).some((c) => c.letter === letter)) || null;
      if (msg) return this.choose(msg, letter, note);
      // A pick that NAMES a wait this channel has already closed is an answer that arrived too late - the
      // gateway stopped waiting and the tool returned its timeout, so the letter can never be delivered. It
      // must still be ANSWERED: silence was the old behaviour, and the reader who typed "635A" 78 s after the
      // card closed had no way to tell a lost message from a busy panel. Only a NUMBERED pick gets this, because
      // the number is what names a wait; an unnumbered letter with nothing open stays prose.
      if (n != null && (await this.latePick(n, letter, note))) return true;
      return false;
    }
    // An open-ended question on the board: the text IS the answer the card's typed box would post.
    const open = this.messages.filter((m) => m.status === "open" && m.kind === "clarify" && !(m.choices || []).length);
    if (open.length) {
      await this.applyChoice(open[open.length - 1], { letter: "", value: text, label: text.slice(0, 80), destructive: false });
      return true;
    }
    if (await this.fileTask(text)) return true;
    if (await this.answerQueue(text)) return true;
    return false;
  }

  async choose(msg, letter, note = "") {
    const choice = (msg.choices || []).find((c) => c.letter === letter);
    if (!choice) return false;
    // The reader's own words after the letter travel WITH the option's value, so the run gets the choice it was
    // offered plus the qualification — one answer, not a choice and a lost sentence. A COPY: the record's own
    // choice list stays the card's words, so a reask still offers the option as it was written.
    const picked = note ? { ...choice, value: `${choice.value} — ${note}` } : choice;
    if (picked.destructive) {
      // The letter is REMEMBERED, not acted on: a destructive option runs only after `go`, and the arming is
      // written into the same record — a second message asking for confirmation would be a second copy.
      msg.pending = { letter: picked.letter, value: picked.value, label: picked.label };
      msg.status = "awaiting-go";
      msg.editedAt = elementIso(this.clock());
      await this.save();
      this.onEvent({ type: "element", element: this.state() });
      this.onLog(`element: wait ${msg.n} armed ${picked.letter}. ${picked.label} — nothing runs until "go"`);
      return true;
    }
    await this.applyChoice(msg, picked);
    return true;
  }

  // An answer to a wait that is no longer open. The gateway gave up on it (its clarify timeout, a stop, or an
  // answer on another surface), so the choice cannot be delivered - but the reader must not be left guessing.
  // One message goes back to the room naming the wait: its number, what it asked, how long ago it closed and what
  // the record says closed it, and that the pick changed nothing.
  //
  // Deliberately narrow: the number must name a wait THIS channel sent, its status must be closed or answered, and
  // the letter must be one it actually offered. Anything else is not a late pick and still gets silence, so a
  // stray "A" line cannot produce a message about a wait the reader never saw.
  async latePick(n, letter, note = "") {
    const msg = this.messages.find((m) => Number(m.n) === Number(n)) || null;
    if (!msg || !["closed", "answered", "resolved"].includes(msg.status)) return false;
    const offered = (msg.choices || []).find((c) => c.letter === letter);
    if (!offered) return false;
    const seen = Array.isArray(msg.latePicks) ? msg.latePicks : [];
    const same = seen[seen.length - 1];
    if (same && same.letter === letter && String(same.note || "") === String(note || "")) {
      this.onLog(`element: wait ${n}${letter} already acknowledged - no second message`);
      return true;
    }
    const closedAt = Date.parse(msg.closedAt || msg.editedAt || "") || null;
    const askedAt = Date.parse(msg.at || "") || null;
    const held = closedAt && askedAt && closedAt >= askedAt ? Math.round((closedAt - askedAt) / 1000) : null;
    const out = [
      `⧉ WTGUI wait ${msg.n} · ${msg.title || "(no title)"}`,
      `✕ ${msg.n}${letter}. ${offered.label} arrived after this wait closed - NOTHING was applied`,
      "",
      `It was open for ${held === null ? "a window this panel cannot measure" : `${held} s`}, and its record says: ${msg.resolution || "closed, no reason recorded"}.`,
      note ? `Your words after the letter ("${note.slice(0, 160)}") were not sent either.` : null,
      `An answer to a wait the gateway has stopped waiting for cannot be delivered. Ask again if ${msg.n}${letter} still matters.`,
    ].filter((line) => line !== null);
    const sent = await this.reply(out.join("\n"));
    if (!sent || !sent.ok) return false;
    msg.latePicks = [...seen, { letter, note: String(note || ""), at: elementIso(this.clock()) }];
    msg.editedAt = elementIso(this.clock());
    this.onLog(`element: wait ${n}${letter} arrived late - acknowledged in the room, nothing applied`);
    await this.save();
    this.onEvent({ type: "element", element: this.state() });
    return true;
  }

  // The one door from a letter to the panel's own control call: the same method the card's button posts, with
  // the same request id, so a reply cannot answer anything a press could not.
  async applyChoice(msg, choice) {
    let out;
    try {
      if (msg.kind === "permission" && this.approvals) out = this.approvals.answer(msg.jobId, choice.value, "element");
      else if (msg.kind === "approval" && this.jobs) out = await this.jobs.approve(msg.jobId, choice.value, msg.requestId);
      else if (msg.kind === "clarify" && this.jobs) out = await this.jobs.answerQuestion(msg.jobId, msg.multiSelect ? [choice.value] : choice.value, msg.requestId);
      else out = { ok: false, error: `nothing on this panel answers a ${msg.kind} wait` };
    } catch (e) {
      out = { ok: false, error: String((e && e.message) || e) };
    }
    if (out && out.ok) {
      msg.status = "answered";
      msg.pending = null;
      msg.applyError = null;
      msg.resolution = `${choice.letter ? `${choice.letter}. ` : ""}${choice.label} — applied as the card's own press`;
      msg.closedAt = elementIso(this.clock());
      msg.editedAt = msg.closedAt;
      this.onLog(`element: wait ${msg.n} answered from the room — ${msg.resolution}`);
    } else {
      const error = String((out && out.error) || "the panel refused the answer");
      msg.applyError = error;
      msg.editedAt = elementIso(this.clock());
      this.fail(msg, error, "apply");
    }
    await this.save();
    this.onEvent({ type: "element", element: this.state() });
    return out;
  }

  // ---- the two queue doors ---------------------------------------------------------------------------

  // Which assistant the line names: "assistant 2", "Assistant #2", its own name, or a bare "#2" after a
  // preposition. Null when it names none — filing into "the queue" without saying whose is not a filing.
  queueTarget(text) {
    const list = Array.isArray(this.assistant && this.assistant.assistants) ? this.assistant.assistants : [];
    const byNumber = /\bassistant\s*#?\s*(\d+)\b/i.exec(text) || /\b(?:for|to|into)\s+#\s*(\d+)\b/i.exec(text);
    if (byNumber) {
      const rec = list.find((a) => assistantNumber(a.id) === byNumber[1]);
      if (rec) return rec;
    }
    const lower = String(text || "").toLowerCase();
    for (const rec of list) {
      const name = String(rec.name || "").toLowerCase();
      if (name && lower.includes(name)) return rec;
    }
    return null;
  }

  // A filename is REAL only when it is on disk under one of this board's project roots (or one of its
  // worktrees). That is what keeps the queue's lane derivation honest: a lane is named by a file two rows
  // share, and a made-up path would invent one nobody can open.
  realFiles(text) {
    const roots = [];
    for (const p of (typeof this.getProjects === "function" ? this.getProjects() || [] : [])) {
      const dir = String((p && (p.path || p.root)) || "").trim();
      if (dir) roots.push(dir);
    }
    for (const r of (typeof this.getRows === "function" ? this.getRows() || [] : [])) {
      const dir = String((r && r.path) || "").trim();
      if (dir) roots.push(dir);
    }
    const out = [];
    const re = /([A-Za-z0-9_.-]+(?:[\\/][A-Za-z0-9_.-]+)*\.[A-Za-z0-9]{1,6})\b/g;
    for (const m of String(text || "").matchAll(re)) {
      const token = m[1].replace(/\\/g, "/").replace(/^\.\//, "");
      if (out.some((f) => f.file.toLowerCase() === token.toLowerCase())) continue;
      for (const root of roots) {
        let isFile = false;
        try {
          isFile = statSync(path.isAbsolute(token) ? token : path.join(root, token)).isFile();
        } catch {
          isFile = false;
        }
        if (!isFile) continue;
        out.push({ file: token, project: path.basename(root.replace(/[\\/]+$/, "")) || null });
        break;
      }
    }
    return out.slice(0, 8);
  }

  // "file <title> in lib/x.js into assistant 2" / "add <title> to #2's queue" / "assistant 2: <title>".
  // The panel's OWN add semantics do the writing (`queueMutate("add")`), so the id, the journal line, the
  // validation and the lane rules are the ones the Queue tab gets.
  async fileTask(text) {
    if (!this.assistant || typeof this.assistant.queueMutate !== "function") return false;
    const target = this.queueTarget(text);
    if (!target) return false;
    const colon = /^\s*(?:file\s+|add\s+|queue\s+)?assistant\s*#?\s*(\d+)\s*(?:'s\s+queue\s*)?:\s*(.+)$/i.exec(text);
    const lead = /^\s*(?:file|add|queue)\b(.*)$/i.exec(text);
    if (!colon && !lead) return false;
    let body = colon ? colon[2] : lead[1];
    body = String(body || "")
      .replace(/\s+(?:in|into|to|on|for)\s+(?:assistant\s*#?\s*\d+(?:'s)?(?:\s+queue)?|#\s*\d+(?:'s)?(?:\s+queue)?|(?:the\s+)?queue\s+of\s+assistant\s*#?\s*\d+)\b.*$/i, "")
      .replace(/^\s*(?:that|this)\s+/i, "")
      .trim();
    const files = this.realFiles(text);
    let title = body;
    for (const f of files) title = title.split(f.file).join(" ");
    // "…in lib/x.js" leaves a preposition dangling once the path is taken out: it belongs to the file, not the title.
    title = title
      .replace(/\s+(?:in|at|from|under|for|of|on|to|inside)\s*$/i, "")
      .replace(/\s+/g, " ")
      .replace(/[\s,;:.·-]+$/, "")
      .trim();
    if (!title) {
      await this.reply(`Not filed: a task needs a title — say it as \`file <what> into assistant ${assistantNumber(target.id)}\`.`);
      return true;
    }
    let out;
    try {
      out = this.assistant.queueMutate(
        target.id,
        "add",
        { title, files: files.map((f) => f.file), project: files[0] ? files[0].project : null, detail: `filed from the room: ${String(text).slice(0, 300)}` },
        { by: "element" },
      );
    } catch (e) {
      this.fail(null, String((e && e.message) || e), "queue");
      await this.reply(`Not filed: ${String((e && e.message) || e)}`);
      return true;
    }
    if (!out || !out.ok) {
      await this.reply(`Not filed: ${(out && out.error) || "the queue refused it"}`);
      return true;
    }
    const lane = out.task && out.task.files && out.task.files.length ? ` · lane ${out.task.files[0]}` : " · no file claimed, so no lane";
    await this.reply(`Filed #${out.task.id} in ${target.name}'s queue — ${String(out.task.title).slice(0, 100)}${lane}`);
    return true;
  }

  // An open-ended question about a queue. Answered only when the line is a question about one, and only with
  // what the panel already holds — the same `queueView` the Queue tab draws.
  async answerQueue(text) {
    if (!this.assistant || typeof this.assistant.queueView !== "function") return false;
    if (!/\b(queue|backlog|task list|to-?do)\b/i.test(text)) return false;
    const asking = /\?/.test(text) || /\b(what|what's|whats|show|list|how many|anything|status|read|tell me|anything)\b/i.test(text);
    if (!asking) return false;
    const rec = this.queueTarget(text) || this.targetById(PRIMARY_ASSISTANT);
    if (!rec) return false;
    let view;
    try {
      view = this.assistant.queueView(rec.id);
    } catch (e) {
      await this.reply(`I could not read ${rec.name}'s queue: ${String((e && e.message) || e)}`);
      return true;
    }
    await this.reply(this.queueText(view));
    return true;
  }

  targetById(id) {
    const list = Array.isArray(this.assistant && this.assistant.assistants) ? this.assistant.assistants : [];
    return list.find((a) => String(a.id) === String(id)) || null;
  }

  queueText(view) {
    const tasks = Array.isArray(view.tasks) ? view.tasks : [];
    const open = tasks.filter((t) => t.state !== "done");
    const lines = [`${view.name || "Assistant"}'s queue — ${open.length} open, ${tasks.length} row${tasks.length === 1 ? "" : "s"}`];
    if (!open.length) lines.push("· nothing open");
    for (const t of open.slice(0, 10)) {
      const bits = [`#${t.id} ${t.state}`, String(t.title || "").slice(0, 80)];
      if (Array.isArray(t.files) && t.files.length) bits.push(t.files.join(", "));
      // The WAIT first: a row that shares a file with a live peer waits even when its id is the lowest in its lane, and
      // "lane head" over that is the false order the lane exists to stop.
      if (t.waitingOn) bits.push(`waiting on #${t.waitingOn.id}${t.waitingOn.file ? ` on ${t.waitingOn.file}` : ""}`);
      else if (t.laneHead) bits.push("lane head");
      else if (t.lane) bits.push(`lane ${t.lane} after #${t.laneHeadId}`);
      if (t.stale) bits.push("stale");
      lines.push(`· ${bits.join(" · ")}`);
    }
    if (open.length > 10) lines.push(`· …and ${open.length - 10} more`);
    return lines.join("\n");
  }

  async reply(text) {
    const out = await this.sendText(text);
    if (!out || !out.ok) this.fail(null, (out && out.error) || "the reply was not sent", "reply");
    else this.onLog(`element: -> ${String(text).slice(0, 120)}`);
    return out;
  }

  // ---- the panel's read ------------------------------------------------------------------------------

  // The block's answer: what is open, what was answered, and every send that failed. `text` is the record's
  // CURRENT body — the one that was sent, with the outcome edited into it.
  state() {
    const paths = (this.bridge && typeof this.bridge.paths === "function" && this.bridge.paths()) || {};
    let status = null;
    try {
      status = this.bridge && typeof this.bridge.status === "function" ? this.bridge.status() : null;
    } catch {
      status = null;
    }
    const open = this.messages.filter((m) => ["open", "awaiting-go", "unsent", "held"].includes(m.status));
    // The last message that actually left, and the last line that actually arrived. "Successful" is the
    // record's own `send.ok`, never the status word: a held message was never sent, and a closed one may have
    // failed before it was closed. The timestamps are what the Bridge tab's Connection section draws.
    const sentOk = this.messages
      .filter((m) => m && m.send && m.send.ok === true && m.sentAt)
      .sort((a, b) => String(a.sentAt).localeCompare(String(b.sentAt)));
    const lastSent = sentOk.length ? sentOk[sentOk.length - 1] : null;
    const lastHeard = this.inbound.length ? this.inbound[this.inbound.length - 1] : null;
    return {
      at: elementIso(this.clock()),
      room: this.roomId(),
      file: this.file,
      bridge: { ...(status || {}), outbox: paths.outbox || null, log: paths.log || null },
      counts: {
        open: open.length,
        answered: this.messages.filter((m) => m.status === "answered").length,
        closed: this.messages.filter((m) => m.status === "closed").length,
        failed: this.failures.length,
        inbound: this.inbox.entries,
        inboundKept: this.inbound.length,
      },
      // The last few lines heard, newest first. Capped in the STORE (ELEMENT_INBOUND_CAP and
      // ELEMENT_INBOUND_TEXT), so a page that asked for more still could not receive a transcript.
      inbound: this.inbound.slice(-10).reverse(),
      activity: {
        lastSentAt: lastSent ? lastSent.sentAt : null,
        lastSentId: lastSent ? lastSent.id : null,
        lastSentN: lastSent ? lastSent.n : null,
        lastReceivedAt: lastHeard ? lastHeard.at : null,
        lastReceivedBridgeAt: lastHeard ? lastHeard.bridgeAt : null,
      },
      messages: this.messages
        .slice(-10)
        .reverse()
        .map((m) => ({
          id: m.id,
          n: m.n,
          kind: m.kind,
          status: m.status,
          title: m.title,
          where: m.where,
          prompt: m.prompt,
          choices: m.choices,
          multiSelect: m.multiSelect,
          at: m.at,
          editedAt: m.editedAt,
          closedAt: m.closedAt || null,
          resolution: m.resolution,
          send: m.send,
          applyError: m.applyError,
          latePicks: Array.isArray(m.latePicks) ? m.latePicks : [],
          text: waitText(m),
        })),
      failures: this.failures.slice(-10).reverse(),
      inbox: { ...this.inbox },
    };
  }

  // Re-send the record that failed — the same one, so a press here can never become a second copy in the room.
  async retry(id = null) {
    const targets = this.messages.filter((m) => (id ? m.id === id : ["unsent", "held"].includes(m.status)));
    for (const m of targets) await this.deliver(m);
    if (targets.length) {
      await this.save();
      this.onEvent({ type: "element", element: this.state() });
    }
    return { retried: targets.length, element: this.state() };
  }
}
