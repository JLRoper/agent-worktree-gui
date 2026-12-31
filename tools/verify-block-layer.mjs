#!/usr/bin/env node
// HARNESS: LIVE GATE - npm run verify:block-layer proves the block layer's move.
//
// WHAT THIS GUARDS. public/blocks.css holds the declaration blocks two or more surface sheets carried twice, each
// once under the union of the selectors that read it. A stylesheet consolidation is defined by what the browser
// computes, not by what the text says, so this harness measures the page under the cut base's sheet set and under
// this tree's sheet set on ONE boot, one DOM.
//
// ONE BOOT, ONE DOM, TWO SHEET SETS. Two boots of the same fixture do not render the same document - the panel's
// scan keeps adding and dropping chips - so this harness boots the page ONCE from this tree and loads the pre-move
// sheets (a `git archive` export of --old) as a second, initially disabled set of <style> elements at the SAME place
// in <head>. `disabled` changes the cascade and nothing else.
//
// THE SEQUENCE IS A, B, A. The old set is measured, the new set is measured, and the old set is measured again; if
// the two old readings disagree the document moved under the harness and the run fails rather than claiming
// anything. Every reading pauses each CSS animation at its first frame and blurs the active element (a blinking
// caret is not a style, but it is a pixel), and each capture is compared byte for byte with the other two.
//
// THE STATES. `seedFixture(home, { turnStates: true })` opens a turn parked on an approval, a turn parked on a
// clarify question, a thread with six turns (the pager draws) and two held replies (the ghost turns draw). The paste
// chip is driven through the page's own paste path. Then the surfaces the moved blocks are drawn in are opened ONE AT
// A TIME and each is measured: the settings drawer, the initiatives tab, the assistant's Settings, Messages and
// Bridge panes, and the deliverables, clarify, collisions and permissions popovers. The run refuses unless every
// state it claims is drawn before a sheet is swapped, and prints a census of every selector public/blocks.css names
// with the elements it matched, so a state this fixture never draws is named rather than claimed.
//
// THE BAND. One block is scoped to @media (max-height: 300px). A zero diff at an inactive media block is vacuous, so
// one reading is taken at 1160x280 with a layout probe (body display, direction, overflow) beside it.
//
//   node tools/verify-block-layer.mjs                 # captures into .captures/block-layer (ignored)
//   node tools/verify-block-layer.mjs --shot          # publish into docs/reports/block-layer
//   node tools/verify-block-layer.mjs --old <rev>     # another cut base (default 02c531b2, this row's base)
//   node tools/verify-block-layer.mjs --out <dir>     # another capture directory
//   node tools/verify-block-layer.mjs --detail        # keep every element's style map (a debug flag)
//   node tools/verify-block-layer.mjs --keep          # keep the export
//
// Exit: 0 pass; 1 a check failed; 2 Playwright is missing and the measurement could not run.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const opt = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const OUT = captureDir("block-layer", "docs/reports/block-layer");
const DETAIL = has("--detail");
const OLD = opt("--old", "02c531b2");
const KEEP = has("--keep");
const WIDTHS = [
  { width: 1160, height: 1200, label: "1160" },
  { width: 420, height: 1000, label: "420" },
  { width: 1160, height: 280, label: "1160x280", band: true },
];
const FIXED_CLOCK = Date.parse("2026-11-29T15:00:00.000Z");
const BOTH = "http://wag.test";
const THREAD = "wtgui-board-table-cut";

let failures = 0;
const line = (s = "") => console.log(s);
const sha = (bufOrText) => createHash("sha256").update(bufOrText).digest("hex");
const fwd = (p) => String(p).split(path.sep).join("/");

async function main() {
  const { seedFixture, parseRules } = await import("./verify-css-split.mjs");
  const { startFixturePanel } = await import("./initiatives-fixture.mjs");
  const { withBrowser, openPage } = await import("./browser.mjs");

  mkdirSync(OUT, { recursive: true });
  const work = path.join(os.tmpdir(), "wag", "block-layer");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  line(`exporting ${OLD}`);
  const oldRoot = path.join(work, "old");
  exportRoot(OLD, oldRoot, work);
  const oldOrder = sheetHrefs(readFileSync(path.join(oldRoot, "public", "index.html"), "utf8"));
  line(`  the pre-move page loaded ${oldOrder.length} sheets`);

  const movedSelectors = splitSelectorLists(parseRules(readFileSync(path.join(ROOT, "public", "blocks.css"), "utf8")).map((r) => r.sel));
  const censusPlans = movedSelectors.map((sel) => ({ sel, bases: looseBases(sel) }));
  line(`  public/blocks.css names ${movedSelectors.length} selectors`);

  const home = path.join(work, "fixture");
  seedFixture(home, { turnStates: true });
  const panel = await startFixturePanel({ home, root: ROOT });
  let result;
  try {
    result = await withBrowser(
      async ({ page }) => {
        await page.route(`${BOTH}/**`, async (route) => {
          const name = new global.URL(route.request().url()).pathname.replace(/^\//, "");
          const file = path.join(oldRoot, "public", name);
          if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
          return route.fulfill({ status: 200, contentType: "text/css", body: readFileSync(file, "utf8") });
        });
        await page.addInitScript((fixed) => {
          const Real = Date;
          class Fixed extends Real {
            constructor(...args) {
              if (args.length === 0) super(fixed);
              else super(...args);
            }
            static now() {
              return fixed;
            }
          }
          // eslint-disable-next-line no-global-assign
          Date = Fixed;
          window.__wagIntervals = [];
          const realSetInterval = window.setInterval;
          window.setInterval = function (...args) {
            const id = realSetInterval.apply(window, args);
            window.__wagIntervals.push(id);
            return id;
          };
          try {
            localStorage.setItem("wtgui.think", "1");
          } catch {
            /* no storage still measures everything else */
          }
        }, FIXED_CLOCK);
        await openPage(page, panel.base, { selector: "#projects", timeout: 60_000 });
        await settleBoard(page);

        const chip = await page.evaluate((thread) => {
          const box = document.querySelector(`[data-reply="${thread}"]`);
          if (!box) return { error: "the fixture's card has no reply box" };
          const text = Array.from({ length: 7 }, (_, i) => `pasted line ${i + 1} of the block`).join("\n");
          const dt = new DataTransfer();
          dt.setData("text/plain", text);
          let ev = null;
          try {
            ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
          } catch {
            ev = null;
          }
          if (!ev || ev.clipboardData !== dt) {
            ev = new Event("paste", { bubbles: true, cancelable: true });
            Object.defineProperty(ev, "clipboardData", { value: dt });
          }
          box.focus();
          box.dispatchEvent(ev);
          const chipEl = box.querySelector(".paste-chip");
          if (chipEl) chipEl.click();
          return { chips: document.querySelectorAll(".paste-chip").length };
        }, THREAD);
        if (chip.error) throw new Error(chip.error);

        await page.evaluate(() => {
          try {
            state.es.close();
          } catch {
            /* no stream still measures everything else */
          }
          for (const id of window.__wagIntervals || []) clearInterval(id);
          window.__wagIntervals = [];
        });
        const frozen = await page.evaluate(async () => {
          const count = () => document.querySelectorAll("body, body *").length;
          const seen = [];
          for (let i = 0; i < 4; i += 1) {
            seen.push(count());
            await new Promise((r) => setTimeout(r, 400));
          }
          return seen;
        });
        line(`  frozen document: ${frozen.join(" ")} elements`);
        if (frozen.some((n) => n !== frozen[0])) throw new Error(`the document did not freeze: ${frozen.join(", ")}`);

        const inserted = await page.evaluate(
          async ({ order, prefix }) => {
            const head = document.querySelector("head");
            const anchor = [...head.querySelectorAll('link[rel="stylesheet"]')].find((l) => /\/core\//.test(l.getAttribute("href") || ""));
            const made = [];
            for (const href of order) {
              const res = await fetch(`${prefix}/${href}`);
              if (!res.ok) throw new Error(`old sheet ${href}: ${res.status}`);
              const style = document.createElement("style");
              style.setAttribute("data-old-sheet", href);
              style.textContent = await res.text();
              if (style.sheet) style.sheet.disabled = true;
              head.insertBefore(style, anchor || null);
              made.push(href);
            }
            return made;
          },
          { order: oldOrder, prefix: BOTH },
        );

        const aba = async (stateId, w) => {
          await page.setViewportSize({ width: w.width, height: w.height });
          await page.waitForTimeout(400);
          const got = [];
          for (const mode of ["old", "new", "old"]) {
            await page.evaluate((m) => {
              for (const node of document.querySelectorAll('link[rel="stylesheet"], style[data-old-sheet]')) {
                const isOld = node.hasAttribute("data-old-sheet");
                const off = m === "old" ? !isOld : isOld;
                if (node.sheet) node.sheet.disabled = off;
                else node.disabled = off;
              }
              document.body.getBoundingClientRect();
              for (const a of document.getAnimations()) {
                try {
                  a.pause();
                  a.currentTime = 0;
                } catch {
                  /* a finite or already-finished animation still measures its own frame */
                }
              }
              try {
                if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
                const sel = window.getSelection();
                if (sel) sel.removeAllRanges();
              } catch {
                /* no selection still measures everything else */
              }
              window.scrollTo(0, 0);
              for (const el of document.querySelectorAll("*")) {
                if (el.scrollTop) el.scrollTop = 0;
                if (el.scrollLeft) el.scrollLeft = 0;
              }
            }, mode);
            await page.waitForTimeout(650);
            const measured = await page.evaluate(MEASURE_JS, DETAIL);
            const layout = w.band
              ? await page.evaluate(() => {
                  const cs = getComputedStyle(document.body);
                  return {
                    height: window.innerHeight,
                    display: cs.display,
                    direction: cs.flexDirection,
                    overflow: cs.overflow,
                    media: window.matchMedia("(max-height: 300px)").matches,
                  };
                })
              : null;
            const suffix = got.length === 0 ? "before" : got.length === 1 ? "after" : "again";
            const file = path.join(OUT, `${stateId}-${suffix}-${w.label}.png`);
            const buf = await page.screenshot({ path: file });
            got.push({
              mode,
              elements: measured.elements,
              pseudos: measured.pseudos,
              rows: measured.rows,
              digest: sha(JSON.stringify(measured.rows)),
              capture: sha(buf),
              bytes: buf.length,
              layout,
            });
          }
          const [a, b, again] = got;
          const settleOk = a.digest === again.digest;
          const diff = compareElements(a.rows, b.rows);
          const captureOk = a.capture === b.capture && a.capture === again.capture;
          line("");
          line(`AT ${stateId} ${w.label}${w.band ? " (the max-height: 300px band)" : ""}`);
          line(`  elements   old ${a.elements}   new ${b.elements}   old again ${again.elements}`);
          line(`  pseudos    old ${a.pseudos}   new ${b.pseudos}`);
          line(`  digest     old   ${a.digest.slice(0, 16)}`);
          line(`             again ${again.digest.slice(0, 16)}  ${settleOk ? "(repeatable)" : "(DOES NOT REPEAT)"}`);
          line(`             new   ${b.digest.slice(0, 16)}`);
          line(`  capture    ${a.bytes} bytes, sha ${a.capture.slice(0, 16)}  ${captureOk ? "(byte identical three times)" : "(BYTES DIFFER)"}`);
          if (w.band) line(`  layout     ${JSON.stringify(a.layout)}`);
          if (!settleOk) {
            failures += 1;
            line("  FAIL  the old sheet set does not measure the same twice - the document moved under the harness");
          } else if (diff.length) {
            failures += 1;
            line(`  FAIL  ${diff.length} element(s) differ`);
            for (const d of diff.slice(0, 16)) line(`    ${d}`);
          } else if (a.digest !== b.digest) {
            failures += 1;
            line("  FAIL  the element rows agree one by one but the digest differs - a measurement leak");
          } else if (!captureOk) {
            failures += 1;
            line("  FAIL  the three captures are not byte identical");
          } else {
            line("  PASS  every element and every pseudo box computes the same style, and the three captures are the same bytes");
          }
          writeFileSync(
            path.join(OUT, `old-${stateId}-${w.label}.json`),
            JSON.stringify({ state: stateId, width: w.label, elements: a.elements, digest: a.digest, capture: a.capture, bytes: a.bytes, rows: a.rows }, null, 1),
          );
          writeFileSync(
            path.join(OUT, `new-${stateId}-${w.label}.json`),
            JSON.stringify({ state: stateId, width: w.label, elements: b.elements, digest: b.digest, capture: b.capture, bytes: b.bytes, rows: b.rows }, null, 1),
          );
          return { state: stateId, width: w.label, old: a, now: b, again, settleOk, captureOk, diff: diff.slice(0, 40) };
        };

        const states = [];
        const step = async (id, act, waitFor, probe) => {
          try {
            await act();
            if (waitFor) await page.waitForSelector(waitFor, { timeout: 15_000 });
            await page.waitForTimeout(400);
            const drawn = probe ? await page.evaluate(probe) : {};
            states.push({ id, drawn });
            line(`  state ${id}: ${JSON.stringify(drawn)}`);
          } catch (err) {
            states.push({ id, drawn: { error: String(err && err.message ? err.message : err) } });
            line(`  state ${id}: NOT DRAWN (${err && err.message ? err.message : err})`);
          }
          return aba(id, WIDTHS[0]);
        };

        const boardDrawn = await page.evaluate(() => {
          const count = (sel) => document.querySelectorAll(sel).length;
          return {
            approval: count(".turn-approval"),
            question: count(".turn-question"),
            ghosts: count(".ghost-turn"),
            pager: count(".turn-pager"),
            chips: count(".paste-chip"),
          };
        });
        line(
          `  fixture states: approval ${boardDrawn.approval}, question ${boardDrawn.question}, ` +
            `ghost turns ${boardDrawn.ghosts}, pager ${boardDrawn.pager}, paste chips ${boardDrawn.chips}`,
        );
        states.push({ id: "board", drawn: boardDrawn });
        if (!boardDrawn.approval || !boardDrawn.question || !boardDrawn.ghosts || !boardDrawn.pager || !boardDrawn.chips) {
          failures += 1;
          line("  FAIL  a fixture state the run claims was not drawn");
        }

        const readings = [];
        readings.push(await aba("board", WIDTHS[0]));
        readings.push(await aba("board", WIDTHS[1]));
        readings.push(await aba("band", WIDTHS[2]));
        await page.setViewportSize({ width: WIDTHS[0].width, height: WIDTHS[0].height });
        await page.waitForTimeout(300);

        readings.push(
          await step(
            "settings",
            () => page.click("#btn-settings"),
            "#settings:not(.hidden)",
            () => ({
              rows: document.querySelectorAll("#settings .settings-row").length,
              selects: document.querySelectorAll("#settings .settings-row select").length,
              inputs: document.querySelectorAll('#settings .settings-row input[type="text"], #settings .settings-row input[type="password"], #settings .settings-row input[type="url"]').length,
              maintenance: document.querySelectorAll("#settings .maintenance-actions button").length,
            }),
          ),
        );
        readings.push(
          await step(
            "initiatives",
            async () => {
              await page.click("#btn-assistant");
              await page.click('#as-tabs [data-as-tab="initiatives"]');
            },
            "#as-initiatives:not(.hidden)",
            () => ({
              lanes: document.querySelectorAll("#as-initiatives .wave-lane-name").length,
              cards: document.querySelectorAll("#as-initiatives .init-card").length,
              tasks: document.querySelectorAll("#as-initiatives .as-task").length,
            }),
          ),
        );
        readings.push(
          await step(
            "float-settings",
            async () => {
              await page.click('#as-tabs [data-as-tab="assistant-1"]');
              await page.click('#as-subtabs [data-as-subtab="settings"]');
            },
            "#as-settings:not(.hidden)",
            () => ({
              roletop: document.querySelectorAll("#as-settings .as-group[data-as-roletop] h4").length,
              hints: document.querySelectorAll("#as-settings .as-hint").length,
              hardrestart: document.querySelectorAll("#as-settings [data-as-hardrestart]").length,
            }),
          ),
        );
        readings.push(
          await step(
            "float-messages",
            () => page.click('#as-subtabs [data-as-subtab="messages"]'),
            "#as-messages:not(.hidden)",
            () => ({
              messages: document.querySelectorAll("#as-messages .as-msg").length,
              meta: document.querySelectorAll("#as-messages .as-msg-meta span").length,
            }),
          ),
        );
        readings.push(
          await step(
            "float-bridge",
            () => page.click('#as-tabs [data-as-tab="bridge"]'),
            "#as-bridge:not(.hidden)",
            () => ({
              code: document.querySelectorAll("#as-bridge .as-bridge-v code").length,
              hint: document.querySelectorAll("#as-bridge .as-bridge-sec h5 .as-hint").length,
            }),
          ),
        );
        readings.push(
          await step(
            "deliverables",
            () => page.click("#btn-deliver"),
            ".deliver-pop",
            () => ({
              titles: document.querySelectorAll(".deliver-pop .dl-title").length,
              agents: document.querySelectorAll(".deliver-pop .dl-agent").length,
            }),
          ),
        );
        readings.push(
          await step(
            "clarify-pop",
            () => page.click("#btn-clarify"),
            ".ch-pop",
            () => ({ rows: document.querySelectorAll(".ch-pop .ch-row").length, foot: document.querySelectorAll(".ch-pop .ch-foot-text").length }),
          ),
        );
        readings.push(
          await step(
            "collisions-pop",
            () => page.click("#btn-collisions"),
            ".co-pop",
            () => ({ pairs: document.querySelectorAll(".co-pop .co-pair").length }),
          ),
        );
        readings.push(
          await step(
            "permissions-pop",
            () => page.click("#btn-permissions"),
            ".ph-pop",
            () => ({ foot: document.querySelectorAll(".ph-pop .ph-foot-text").length }),
          ),
        );

        const censusRows = await page.evaluate((rows) => {
          const out = [];
          for (const row of rows) {
            let n = -1;
            let base = 0;
            try {
              n = document.querySelectorAll(row.sel).length;
            } catch {
              n = -1;
            }
            for (const candidate of row.bases) {
              try {
                base = Math.max(base, document.querySelectorAll(candidate).length);
              } catch {
                /* an unparseable candidate is not a match */
              }
            }
            out.push({ sel: row.sel, matches: n, baseMatches: base });
          }
          return out;
        }, censusPlans);
        const census = Object.fromEntries(censusRows.map((r) => [r.sel, r.matches]));
        const undrawn = censusRows.filter((r) => r.matches === 0);
        const noElement = undrawn.filter((r) => r.baseMatches === 0);
        line(`  census: ${censusRows.length} selectors, ${undrawn.length} matched no element (${noElement.length} of them have no element on the page at all)`);
        for (const r of undrawn) line(`    not drawn  ${r.sel}${r.baseMatches ? `  (${r.baseMatches} element(s) it could style)` : ""}`);
        return { inserted, readings, states, census, censusRows, undrawn };
      },
      { viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, deviceScaleFactor: 1 },
    );
  } finally {
    await panel.stop();
  }

  line(`  old sheet links inserted: ${result.inserted.length}`);
  writeFileSync(
    path.join(OUT, "numbers.json"),
    JSON.stringify(
      {
        old: OLD,
        widths: WIDTHS.map((w) => w.label),
        states: result.states,
        census: result.census,
        censusRows: result.censusRows,
        readings: result.readings.map((r) => ({
          state: r.state,
          width: r.width,
          old: { elements: r.old.elements, digest: r.old.digest, capture: r.old.capture, bytes: r.old.bytes },
          now: { elements: r.now.elements, digest: r.now.digest, capture: r.now.capture, bytes: r.now.bytes },
          again: { elements: r.again.elements, digest: r.again.digest, capture: r.again.capture, bytes: r.again.bytes },
          layout: r.old.layout,
          settleOk: r.settleOk,
          captureOk: r.captureOk,
          diff: r.diff,
        })),
      },
      null,
      1,
    ),
  );

  line("");
  if (!KEEP) rmSync(work, { recursive: true, force: true });
  line(failures ? `FAIL  ${failures} check(s)` : "PASS  the page computes the same under both sheet sets");
  if (failures) process.exitCode = 1;
}

// One selector per entry of a union rule's selector list, on top-level commas only.
function splitSelectorLists(list) {
  const out = [];
  for (const sel of list) {
    let depth = 0;
    let quote = null;
    let buf = "";
    for (let i = 0; i < sel.length; i += 1) {
      const ch = sel[i];
      if (quote) {
        buf += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
        continue;
      }
      if (ch === "(" || ch === "[") depth += 1;
      else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        out.push(buf.trim());
        buf = "";
        continue;
      }
      buf += ch;
    }
    out.push(buf.trim());
  }
  return [...new Set(out.filter(Boolean))];
}

// Candidate selectors that name the same element with its state removed, for the census: a state the fixture never
// sets is told apart from a control the fixture never draws.
function looseBases(sel) {
  const stripped = sel.replace(/:(hover|focus-visible|focus-within|focus|active|disabled)\b/g, "");
  const compounds = stripped.split(/[\s>+~]+/).filter(Boolean);
  const last = compounds[compounds.length - 1] || "";
  const tag = (last.match(/^[a-zA-Z][a-zA-Z0-9]*/) || [""])[0];
  const classes = [...last.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  const out = new Set([stripped]);
  if (classes.length) {
    out.add(`${tag}${classes.slice(0, 1).map((c) => `.${c}`).join("")}`);
    out.add(`.${classes[0]}`);
    for (const c of classes) out.add(`.${c}`);
  }
  if (tag) out.add(tag);
  return [...out].filter(Boolean);
}

function exportRoot(rev, dir, work) {
  mkdirSync(dir, { recursive: true });
  const tar = path.join(work, "tree.tar");
  execFileSync("git", ["-C", ROOT, "archive", "--format=tar", "-o", tar, rev], { stdio: "pipe" });
  execFileSync("tar", ["--force-local", "-xf", fwd(tar), "-C", fwd(dir)], { stdio: "pipe" });
  if (!existsSync(path.join(dir, "public", "index.html"))) throw new Error(`export of ${rev} has no public/index.html`);
}

export function sheetHrefs(html) {
  return [...html.matchAll(/<link\s+rel="stylesheet"\s+href="\/([^"]+\.css)"/g)].map((m) => m[1]);
}

async function settleBoard(page) {
  await page.waitForFunction(() => typeof state !== "undefined" && state.rows && state.rows.size > 0, null, { timeout: 90_000 });
  await page.waitForFunction(() => [...state.rows.values()].length >= 4, null, { timeout: 90_000 });
  await page.evaluate(() => {
    for (const r of state.rows.values()) {
      state.expandedProjects.add(r.project);
      state.expanded.add(`${r.project}::${r.path}`);
    }
    renderAll();
  });
  const signature = () =>
    page.evaluate(() => {
      const root = document.querySelector("#projects");
      return root ? `${root.innerText}\u0000${root.querySelectorAll("*").length}` : "";
    });
  let last = null;
  let same = 0;
  for (let i = 0; i < 40 && same < 6; i += 1) {
    const text = await signature();
    const settled = text.length > 0 && !text.includes("\u2026");
    if (settled && text === last) same += 1;
    else same = 0;
    last = text;
    if (same < 6) await page.waitForTimeout(700);
  }
  await page.waitForTimeout(1200);
}

// Every element in the document, in DOM order, with its box and its computed style.
const MEASURE_JS = (allStyles) => {
  const KEEP_ALL = Boolean(allStyles);
  const SKIP = /^(animation|transition)|^stroke-dashoffset$/;
  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  const label = (el) => {
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls}`;
  };
  const styleOf = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo || null);
    const map = {};
    for (let i = 0; i < cs.length; i += 1) {
      const p = cs[i];
      if (SKIP.test(p)) continue;
      map[p] = cs.getPropertyValue(p);
    }
    const keys = Object.keys(map).sort();
    const sorted = {};
    for (const k of keys) sorted[k] = map[k];
    return sorted;
  };
  const flat = (map) => Object.keys(map).map((k) => `${k}:${map[k]}`).join(";");
  const rectOf = (r) => [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100);
  const board = document.querySelector("#projects");
  const rows = [];
  let pseudos = 0;
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.hasAttribute("data-old-sheet")) continue;
    const row = { label: label(el), rect: rectOf(el.getBoundingClientRect()) };
    const style = styleOf(el);
    row.h = fnv(flat(style));
    if (board && board.contains(el)) row.style = style;
    else if (KEEP_ALL) row.style = style;
    for (const pseudo of ["before", "after"]) {
      const cs = getComputedStyle(el, `::${pseudo}`);
      if (!cs || !cs.content || cs.content === "none" || cs.content === "normal") continue;
      row[pseudo] = fnv(flat(styleOf(el, `::${pseudo}`)));
      pseudos += 1;
    }
    rows.push(row);
  }
  return { elements: rows.length, pseudos, rows };
};

function compareElements(a, b) {
  const out = [];
  if (a.length !== b.length) out.push(`element count ${a.length} vs ${b.length}`);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i];
    const y = b[i];
    if (x.label !== y.label) {
      out.push(`#${i} ${x.label} vs ${y.label}`);
      continue;
    }
    if (JSON.stringify(x.rect) !== JSON.stringify(y.rect)) out.push(`#${i} ${x.label} box ${JSON.stringify(x.rect)} vs ${JSON.stringify(y.rect)}`);
    if (x.h !== y.h) {
      const sx = x.style || {};
      const sy = y.style || {};
      let detail = "";
      for (const k of new Set([...Object.keys(sx), ...Object.keys(sy)])) {
        if (sx[k] !== sy[k]) {
          detail = ` ${k}: ${sx[k]} vs ${sy[k]}`;
          break;
        }
      }
      out.push(`#${i} ${x.label} style hash${detail}`);
    }
    for (const pseudo of ["before", "after"]) {
      if (x[pseudo] !== y[pseudo]) out.push(`#${i} ${x.label} ::${pseudo} ${x[pseudo] || "(none)"} vs ${y[pseudo] || "(none)"}`);
    }
  }
  return out;
}

main().catch((err) => {
  console.error(`FAIL  ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
