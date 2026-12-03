#!/usr/bin/env node
// The reasoning row must not fold, unfold or re-cut itself while a turn streams. Only the reader's press moves it.
//
//   node tools/verify-think-fold-stable.mjs                     # this checkout, label "run"
//   node tools/verify-think-fold-stable.mjs --label before      # name the capture (before | after | anything)
//   node tools/verify-think-fold-stable.mjs --root <dir>        # a `git archive` of another build
//   node tools/verify-think-fold-stable.mjs --out <dir>         # where results.json and the samples go
//
// WHY THIS EXISTS (queue row #912). The reader reported that the reasoning row in the agent console folds too
// much and jumps open and closed while a turn streams, usually on the latest turn. The live board carried no
// reasoning row when the row was measured, so the reproduction has to drive the console itself.
//
// WHAT IS DRIVEN. A sandbox panel of its own on a spare port (tools/panel-testkit.mjs: own PANEL_CONFIG,
// HERMES_HOME, jobs.json and projects cache, so the reader's store is never touched), and a stub Runs API that
// plays a streaming turn over REAL SSE. The turn's reasoning grows one delta every 250 ms, and the first delta
// is already longer than the four line lid, so the folded row has a measured cut from its first sample.
//
// WHAT IS SAMPLED. Every 250 ms for ten seconds per phase, on the real console's own row:
//   * whether the row is present at all;
//   * the visible text length (what .think-text holds, which is what the reader sees);
//   * the row's height and the box's height and scrollHeight;
//   * the is-open class and aria-expanded;
//   * how many reader presses had happened when the sample was taken.
// One read is ALSO taken every animation frame, because the 250 ms sample cannot see a fold that is applied in a
// later task than the paint: a row that shows its source section for one frame and is re-cut on the next is
// invisible at 4 Hz. The frame record carries the same fields, and a frame whose box scrollHeight is over the
// box's own max-height is a row holding more of the thought than its lid - the flash the reader reported.
// A MutationObserver on the console records the finer class and text writes with their time, so a flip that
// lives less than a frame is still named in the results file.
//
// THE PHASES
//   A. folded, no press: ten seconds of deltas plus two forced card rebuilds. Visible text, height and is-open
//      must not change at all. The row was never pressed, so any change is a flip.
//   B. the reader presses the row open: ten seconds of deltas plus two rebuilds. It must stay open, and its text
//      must only grow.
//   C. the reader presses it closed again: ten seconds of deltas plus two rebuilds. It must stay folded and its
//      cut must not move.
//   D. a row drawn with no layout (a hidden card, the shape of a closed dock): the card is rebuilt, hidden, then
//      patched by live deltas while it has no layout, so the phase is proved to have no layout before it is shown.
//      The sweep must finish the row and put it inside its lid, and no frame from the first paint on may hold more
//      of the thought than the lid.
//
// The result carries the exact sampled flips, phase by phase, before and after the fix. Exit codes: 0 every
// assertion held; 1 one failed; 2 the run could not measure what it claims (no Playwright).
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const LABEL = String(opt("--label", "run"));
const OUT = opt("--out", path.join(os.tmpdir(), "wag", `think-fold-${LABEL}`));

// The first delta is longer than four console lines at any sane width, so the folded row has a real cut from the
// first sample instead of growing into one.
const HEAD = [
  "The reader says this row folds too much and moves while the turn is still writing it.",
  "So the first thing on screen has to be a thought that is already longer than the lid.",
  "Six lines of it, because four of them will be shown and two of them stay hidden.",
  "The dots have to sit on the last visible line and not one line lower.",
  "A press is the only thing allowed to show the rest of this thought.",
  "Nothing else may change the words, the height or the open state of the row.",
].join("\n");
const FILLER = [
  "This sentence arrives while the row is being watched, and the cut must not move for it.",
  "Another frame of the same thought, one quarter of a second after the one above it.",
  "The words keep coming, and the row keeps the same four lines and the same dots.",
  "If the row snaps open or closed here, this sentence is the one that saw it happen.",
];
const THOUGHT_LINE = (n) => `${FILLER[n % FILLER.length]} (frame ${n + 1})`;
const ANSWER = "The reproduction drove the console and read the row.";

// ---- the scripted turn over real SSE --------------------------------------------------------------------
// One reasoning delta every 250 ms. It never completes during the check, because the defect is about a LIVE row;
// the harness closes the sandbox when it has its samples. Each delta is one short sentence, so every sample has
// new words arriving behind it.
function makeGateway() {
  const runs = new Map();
  let posts = 0;
  const timers = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, {
        version: "think-fold-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true },
      });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        posts += 1;
        const id = `run_fold_${posts}`;
        runs.set(id, { id, step: 0 });
        json(200, { run_id: id, status: "running" });
      });
      return;
    }
    const one = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === "GET") {
      const rec = runs.get(one[1]);
      if (!rec) return json(404, { error: { message: "Run not found", code: "run_not_found" } });
      return json(200, { run_id: rec.id, status: "running", output: "", usage: { total_tokens: 100, input_tokens: 80, output_tokens: 20 } });
    }
    const ev = /^\/v1\/runs\/([^/]+)\/events$/.exec(url.pathname);
    if (ev && req.method === "GET") {
      const rec = runs.get(ev[1]);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      if (!rec) return res.end();
      let seq = 0;
      const timer = setInterval(() => {
        const delta = rec.step === 0 ? HEAD : `\n${THOUGHT_LINE(rec.step - 1)}`;
        rec.step += 1;
        res.write(`id: ${seq}\ndata: ${JSON.stringify({ event: "reasoning.delta", delta, run_id: rec.id, seq: seq++, timestamp: Date.now() / 1000 })}\n\n`);
      }, 250);
      timers.add(timer);
      req.on("close", () => {
        clearInterval(timer);
        timers.delete(timer);
      });
      return;
    }
    json(404, {});
  });
  return {
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () =>
      new Promise((r) => {
        for (const h of timers) clearInterval(h);
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

// ---- helpers ---------------------------------------------------------------------------------------------
const norm = (s) => String(s || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const git = (args, cwd) =>
  execFileSync("git", ["-c", "user.name=probe", "-c", "user.email=probe@localhost", ...args], { cwd, stdio: "pipe", encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  - ${detail}` : ""}`);
  return Boolean(ok);
};

// ---- the run ---------------------------------------------------------------------------------------------
const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wtgui-think-fold-"));
  const roots = [path.join(work, "rootA")];
  const repo = path.join(roots[0], "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  const out = { tree: TREE, label: LABEL, checks: results, phases: {}, flips: {}, errors: [] };
  try {
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    git(["init", "-q", "-b", "main"], repo);
    writeFileSync(path.join(repo, "docs", "a.md"), "# Title\n\nbody line\n");
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "first"], repo);

    gw = makeGateway();
    const gwPort = await gw.listen();
    sandbox = await startPanel({
      dir: work,
      root: TREE,
      config: {
        scanRoots: roots,
        projects: [],
        refreshSeconds: 30,
        worktreeSeconds: 60,
        midSeconds: 60,
        dormantSeconds: 60,
        slowSeconds: 300,
        fetchSeconds: -1,
        assistant: { enabled: false },
        remoteBranchPolicy: "local-only",
        defaultCwd: repo,
        apiServer: { url: `http://127.0.0.1:${gwPort}`, key: "probe" },
      },
      env: { API_SERVER_KEY: "" },
    });
    console.log(`panel ${sandbox.base} (${TREE})`);

    const thread = "think-fold";
    const spawn = async () => {
      const r = await fetch(`${sandbox.base}/api/agents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "probe: the reasoning row must hold still", cwd: repo, existing: true, thread }),
      }).then((x) => x.json());
      if (!r || !r.job) throw new Error(`spawn failed: ${JSON.stringify(r).slice(0, 300)}`);
      return r.job.id;
    };

    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });

    // The instrument. One sample every 250 ms, taken in the page so the cadence does not depend on the harness.
    await ctx.addInitScript(
      ({ thread }) => {
        const F = (window.__fold = { samples: [], marks: [], presses: 0, sampling: false, phaseMark: "", thread });
        F.rows = () => {
          const card = document.querySelector(`.job[data-thread="${CSS.escape(F.thread)}"]`);
          if (!card) return null;
          const outs = [...card.querySelectorAll("pre.job-out")];
          const out = outs.find((o) => o.offsetParent !== null) || outs[0] || null;
          if (!out) return null;
          return { card, out, rows: [...out.querySelectorAll(".jl-think[data-think-row]")] };
        };
        F.read = () => {
          const found = F.rows();
          const row = found && found.rows.length ? found.rows[found.rows.length - 1] : null;
          const box = row ? row.querySelector(":scope > .think-text") : null;
          return {
            t: Math.round(performance.now()),
            phase: F.phaseMark,
            presses: F.presses,
            present: Boolean(row),
            lid: row ? row.dataset.lid || "" : "",
            open: Boolean(row && row.classList.contains("is-open")),
            aria: row ? row.getAttribute("aria-expanded") : null,
            chars: box ? box.textContent.length : null,
            h: row ? row.clientHeight : null,
            bh: box ? box.clientHeight : null,
            sh: box ? box.scrollHeight : null,
            dots: Boolean(box && box.textContent.endsWith("....")),
            source: row ? String(row.dataset.ltext || "").length : null,
            maxh: box ? getComputedStyle(box).maxHeight : null,
            rects: box ? box.getClientRects().length : 0,
          };
        };
        F.start = () => {
          F.samples = [];
          F.frames = [];
          F.marks = [];
          F.sampling = true;
          F.startAt = performance.now();
          const tick = () => {
            if (!F.sampling) return;
            F.samples.push(F.read());
          };
          // The 250 ms sample cannot see a fold that lands in a later task than the paint: the row shows the
          // source section for that one frame and is re-cut before the next sample. One read per animation frame
          // is the instrument for exactly that, and it records the same fields the sample does.
          const frame = () => {
            if (!F.sampling) return;
            const s = F.read();
            F.frames.push({
              t: s.t,
              phase: s.phase,
              presses: s.presses,
              present: s.present,
              chars: s.chars,
              h: s.h,
              sh: s.sh,
              open: s.open,
              maxh: s.maxh,
              dots: s.dots,
            });
            F.raf = requestAnimationFrame(frame);
          };
          tick();
          F.timer = setInterval(tick, 250);
          F.raf = requestAnimationFrame(frame);
        };
        F.stop = () => {
          F.sampling = false;
          clearInterval(F.timer);
          F.timer = null;
          if (F.raf) cancelAnimationFrame(F.raf);
          F.raf = null;
          return { samples: F.samples.slice(), marks: F.marks.slice(), frames: F.frames.slice() };
        };
        F.phase = (name) => {
          F.phaseMark = name;
        };
        F.watch = () => {
          const found = F.rows();
          if (!found || !found.out || F.observed === found.out) return;
          F.observer?.disconnect();
          F.observed = found.out;
          F.observer = new MutationObserver((records) => {
            for (const r of records) {
              const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
              const row = (r.target.closest && r.target.closest(".jl-think[data-think-row]")) || (el && el.closest ? el.closest(".jl-think[data-think-row]") : null);
              if (!row) continue;
              const box = row.querySelector(":scope > .think-text");
              F.marks.push({
                t: Math.round(performance.now()),
                phase: F.phaseMark,
                presses: F.presses,
                type: r.type,
                attr: r.attributeName || "",
                open: row.classList.contains("is-open"),
                chars: box ? box.textContent.length : null,
              });
            }
          });
          F.observer.observe(found.out, { attributes: true, attributeFilter: ["class", "aria-expanded"], childList: true, subtree: true, characterData: true });
        };
        document.addEventListener(
          "click",
          (e) => {
            if (e.target && e.target.closest && e.target.closest(".jl-think[data-think-row]")) F.presses += 1;
          },
          true,
        );
      },
      { thread },
    );

    const page = await ctx.newPage();
    page.on("pageerror", (e) => out.errors.push(String((e && e.message) || e).slice(0, 240)));
    await page.goto(sandbox.base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });

    const reveal = async () =>
      page.evaluate((p) => {
        const n2 = (s) => String(s || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        const row = [...state.rows.values()].find((r) => n2(r.path) === p);
        if (!row) return false;
        state.expandedProjects.add(row.project);
        state.expanded.add(`${row.project}::${row.path}`);
        renderAll();
        return true;
      }, norm(repo));

    await page.evaluate((t) => localStorage.setItem(`wtgui.think.${t}`, "1"), thread);
    await reveal();
    const jobId = await spawn();
    out.jobId = jobId;
    await reveal();
    await page.waitForSelector(`.job[data-thread="${thread}"] pre.job-out`, { timeout: 60_000 });

    // Wait for the row's cut to exist: the first delta is longer than the lid, so the first fitted frame carries
    // the dots and a finite visible text.
    const startAt = Date.now();
    let first = null;
    while (Date.now() - startAt < 30_000) {
      first = await page.evaluate(() => {
        const F = window.__fold;
        F.watch();
        const s = F.read();
        return s && s.present && s.dots && s.chars ? s : null;
      });
      if (first) break;
      await sleep(120);
    }
    out.phases.first = first;
    check("the live reasoning row reached its measured cut", Boolean(first), JSON.stringify(first));

    await page.evaluate(() => {
      window.__fold.phase("A");
      window.__fold.start();
    });

    const rebuild = async (why) => {
      await page.evaluate(
        ({ thread, why }) => {
          const el = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
          if (el) delete el.dataset.sig;
          renderConversation(thread);
          window.__fold.marks.push({ t: Math.round(performance.now()), phase: window.__fold.phaseMark, presses: window.__fold.presses, type: "rebuild", why });
        },
        { thread, why },
      );
    };

    // ---- phase A: folded, no press -------------------------------------------------------------------
    await sleep(2000);
    await rebuild("A first repaint");
    await sleep(4000);
    await rebuild("A second repaint");
    await sleep(4000);
    const a = await page.evaluate(() => window.__fold.stop());
    out.phases.A = { samples: a.samples, marks: a.marks.length, frames: a.frames };

    // ---- phase B: the reader opens it ----------------------------------------------------------------
    await page.click(`.job[data-thread="${thread}"] .jl-think .think-text`);
    await page.evaluate(() => {
      window.__fold.phase("B");
      window.__fold.start();
    });
    await sleep(3000);
    await rebuild("B first repaint");
    await sleep(4000);
    await rebuild("B second repaint");
    await sleep(3000);
    const b = await page.evaluate(() => window.__fold.stop());
    out.phases.B = { samples: b.samples, marks: b.marks.length, frames: b.frames };

    // ---- phase C: the reader closes it again ---------------------------------------------------------
    await page.click(`.job[data-thread="${thread}"] .jl-think .think-text`);
    await page.evaluate(() => {
      window.__fold.phase("C");
      window.__fold.start();
    });
    await sleep(3000);
    await rebuild("C first repaint");
    await sleep(4000);
    await rebuild("C second repaint");
    await sleep(3000);
    const c = await page.evaluate(() => window.__fold.stop());
    out.phases.C = { samples: c.samples, marks: c.marks.length, frames: c.frames };

    // ---- phase D: a row rebuilt with no layout is finished by the sweep --------------------------------
    // The rebuild REPLACES the card node, so a display:none put on the old node is gone the moment it is drawn.
    // The card is therefore rebuilt first and hidden after it: the live deltas then patch a row that has no
    // layout, which is the shape of a card drawn while its dock is shut, and the hidden read proves the phase
    // actually had no layout before the card is shown again.
    await rebuild("D rebuild of the card");
    await page.evaluate((thread) => {
      const el = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
      if (el) el.style.display = "none";
    }, thread);
    await sleep(900);
    const hiddenRead = await page.evaluate(() => window.__fold.read());
    out.phases.DHidden = hiddenRead;
    await page.evaluate(() => {
      const el = document.querySelector(`.job[data-thread="${CSS.escape(window.__fold.thread)}"]`);
      if (el) el.style.display = "";
      window.__fold.phase("D");
      window.__fold.start();
    });
    await sleep(2500);
    const d = await page.evaluate(() => window.__fold.stop());
    out.phases.D = { samples: d.samples, marks: d.marks.length, frames: d.frames };

    await page.screenshot({ path: path.join(OUT, `think-fold-${LABEL}.png`), clip: { x: 0, y: 0, width: 1400, height: 700 } }).catch(() => {});

    // ---- the analysis ---------------------------------------------------------------------------------
    // A sampled flip is a field that differs from the sample before it in the same phase. The fields are the
    // three the reader can see (the visible words, the height) and the one that says what the row thinks it is
    // doing (is-open). A row that is not present at a sample is a flip too: the words went away.
    const FIELDS = ["present", "chars", "h", "open"];
    const flipsOf = (samples) => {
      const list = [];
      let prev = null;
      for (const s of samples) {
        if (prev) {
          for (const f of FIELDS) {
            if (s[f] !== prev[f]) list.push({ t: s.t, phase: s.phase, presses: s.presses, field: f, from: prev[f], to: s[f], lid: s.lid });
          }
        }
        prev = s;
      }
      return list;
    };
    const settleAt = (samples) => {
      // The baseline is the first sample that already carries a measured cut (dots and words), so the first
      // provisional paint of the row is not counted as a flip against it.
      const i = samples.findIndex((s) => s.present && s.dots && s.chars);
      return i < 0 ? null : samples.slice(i);
    };
    const A = settleAt(out.phases.A.samples) || [];
    const B = out.phases.B.samples;
    const C = settleAt(out.phases.C.samples) || [];
    const D = out.phases.D.samples;
    out.flips.A = flipsOf(A);
    out.flips.B = flipsOf(B);
    out.flips.C = flipsOf(C);
    out.flips.D = flipsOf(D);
    // The frame record is the instrument for a fold that lands in a later task than the paint. A frame that
    // shows more than the lid is a box holding more text than its own max-height: the row's height is clipped
    // by that box, so its scrollHeight is the honest measure of what the row is holding.
    const lidOf = (v) => (v && v !== "none" && Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
    const settleFrames = (frames) => {
      const i = frames.findIndex((f) => f.present && f.dots && f.chars);
      return i < 0 ? [] : frames.slice(i);
    };
    const overLid = (frames) => frames.filter((f) => f.present && !f.open && lidOf(f.maxh) && f.sh > lidOf(f.maxh) + 1);
    const frameFlips = (frames) => {
      const list = [];
      let prev = null;
      for (const f of frames) {
        if (prev && f.presses === prev.presses && (f.chars !== prev.chars || f.open !== prev.open)) {
          list.push({ t: f.t, chars: f.chars, fromChars: prev.chars, open: f.open, fromOpen: prev.open });
        }
        prev = f;
      }
      return list;
    };
    const AF = settleFrames(out.phases.A.frames);
    const CF = settleFrames(out.phases.C.frames);
    out.frames = { A: out.phases.A.frames.length, B: out.phases.B.frames.length, C: out.phases.C.frames.length, D: out.phases.D.frames.length };
    out.overLid = { A: overLid(out.phases.A.frames), B: overLid(out.phases.B.frames), C: overLid(out.phases.C.frames), D: overLid(out.phases.D.frames) };
    out.frameFlips = { A: frameFlips(AF), C: frameFlips(CF) };
    out.cut = C.length ? { chars: C[0].chars, h: C[0].h, lid: C[0].lid } : null;
    out.openGrowth = B.length ? { first: B[0].chars, last: B[B.length - 1].chars, peak: Math.max(...B.map((s) => s.chars || 0)) } : null;
    const span = (samples) => (samples.length ? samples[samples.length - 1].t - samples[0].t : 0);
    out.coverage = { A: { n: A.length, ms: span(A) }, B: { n: B.length, ms: span(B) }, C: { n: C.length, ms: span(C) }, D: { n: D.length, ms: span(D) } };

    console.log(`\nSAMPLED FLIPS (${LABEL})`);
    for (const [phase, list] of Object.entries(out.flips)) {
      const head = list.slice(0, 8).map((f) => `t+${(f.t / 1000).toFixed(2)}s ${f.field} ${JSON.stringify(f.from)} -> ${JSON.stringify(f.to)}${f.presses ? ` after press ${f.presses}` : ""}`);
      console.log(`  ${phase}: ${list.length}${head.length ? ` | ${head.join(" ; ")}` : ""}`);
    }
    console.log(`  cut: ${JSON.stringify(out.cut)}  open growth: ${JSON.stringify(out.openGrowth)}`);
    console.log(`  coverage: ${JSON.stringify(out.coverage)}`);
    console.log(`  frames: ${JSON.stringify(out.frames)}  over the lid: ${Object.entries(out.overLid).map(([p, l]) => `${p} ${l.length}`).join(", ")}`);
    for (const [phase, list] of Object.entries(out.overLid)) {
      const head = list.slice(0, 4).map((f) => `t+${(f.t / 1000).toFixed(2)}s chars ${f.chars} sh ${f.sh} lid ${f.maxh}`);
      if (list.length) console.log(`  ${phase}: ${list.length} frames over the lid${head.length ? ` | ${head.join(" ; ")}` : ""}`);
    }
    console.log(`  frame flips: ${Object.entries(out.frameFlips).map(([p, l]) => `${p} ${l.length}`).join(", ")}\n`);

    // ---- the assertions -------------------------------------------------------------------------------
    check("phase A sampled at least 36 times across ten seconds", out.coverage.A.n >= 36 && out.coverage.A.ms >= 9500, JSON.stringify(out.coverage.A));
    check(
      "a folded row never changes its words, height or open state without a press",
      A.length > 0 && out.flips.A.length === 0 && AF.length > 0 && out.frameFlips.A.length === 0 && out.overLid.A.length === 0,
      out.flips.A.length || out.frameFlips.A.length || out.overLid.A.length
        ? `${out.flips.A.length} sampled, ${out.frameFlips.A.length} frame flips, ${out.overLid.A.length} frames over the lid, first ${JSON.stringify((out.frameFlips.A[0] || out.overLid.A[0] || out.flips.A[0]))}`
        : `${A.length} stable samples, ${AF.length} stable frames`,
    );
    check("phase B sampled at least 36 times across ten seconds", out.coverage.B.n >= 36 && out.coverage.B.ms >= 9500, JSON.stringify(out.coverage.B));
    check(
      "a row the reader opened stays open while the thought grows",
      B.length > 0 && B.every((s) => s.present && s.open && s.aria === "true") && out.openGrowth.last > out.openGrowth.first,
      JSON.stringify(out.openGrowth),
    );
    check(
      "the open row's text only grows (no collapse and retype)",
      B.length > 1 && B.every((s, i) => i === 0 || s.chars >= B[i - 1].chars),
      B.length ? `${B.length} samples, first ${B[0].chars}, last ${B[B.length - 1].chars}` : "no samples",
    );
    check("phase C sampled at least 36 times across ten seconds", out.coverage.C.n >= 36 && out.coverage.C.ms >= 9500, JSON.stringify(out.coverage.C));
    check(
      "a row the reader closed stays folded and keeps its cut",
      C.length > 0 && out.flips.C.length === 0 && CF.length > 0 && out.frameFlips.C.length === 0 && out.overLid.C.length === 0,
      out.flips.C.length || out.frameFlips.C.length || out.overLid.C.length
        ? `${out.flips.C.length} sampled, ${out.frameFlips.C.length} frame flips, ${out.overLid.C.length} frames over the lid, first ${JSON.stringify((out.frameFlips.C[0] || out.overLid.C[0] || out.flips.C[0]))}`
        : `${C.length} stable samples, ${CF.length} stable frames`,
    );
    const lastD = D.length ? D[D.length - 1] : null;
    const dFrames = out.phases.D.frames;
    const hiddenOk = Boolean(hiddenRead && hiddenRead.present && hiddenRead.rects === 0);
    check(
      "the no-layout phase really had no layout",
      hiddenOk,
      JSON.stringify({ present: hiddenRead?.present, rects: hiddenRead?.rects, chars: hiddenRead?.chars, h: hiddenRead?.h }),
    );
    check(
      "a row drawn with no layout is finished by the sweep and never shows more than its lid for a frame",
      Boolean(lastD) &&
        lastD.present &&
        !lastD.open &&
        lastD.dots &&
        out.cut &&
        lastD.chars === out.cut.chars &&
        out.overLid.D.length === 0 &&
        dFrames.filter((f) => f.present).every((f) => !f.open && f.dots && f.chars === out.cut.chars && (!lidOf(f.maxh) || f.h <= lidOf(f.maxh) + 1)),
      JSON.stringify({ hidden: out.phases.DHidden, last: lastD, cut: out.cut, frames: dFrames.length, over: out.overLid.D.length, firstOver: out.overLid.D[0] || null }),
    );
    if (out.errors.length) check("the page threw nothing", false, out.errors.join(" | "));
    else check("the page threw nothing", true);
  } catch (e) {
    check(`the run completed: ${String((e && e.message) || e).slice(0, 240)}`, false);
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    try {
      await sandbox?.stop();
    } catch {
      /* ignore */
    }
    try {
      await gw?.close();
    } catch {
      /* ignore */
    }
    try {
      writeFileSync(path.join(OUT, "results.json"), JSON.stringify(out, null, 2));
    } catch {
      /* ignore */
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed - ${path.join(OUT, "results.json")}`);
  process.exit(failed ? 1 : 0);
};

main();
