// tools/verify-row-chips.mjs - the result card as a ONE-LINE chip, and the collision card behind the row's ONE diamond,
// driven in a real browser against a real panel at 1440x900.
//
//   node tools/verify-row-chips.mjs
//   node tools/verify-row-chips.mjs --shots <dir>
//
// WHAT THIS IS. Both cards used to be blocks in the row's detail: two paragraphs of height that only existed once the
// reader had opened the row they were deciding whether to open. They are controls in the row's existing strip now, and
// the cards are popups behind them. This gate boots a throwaway panel (tools/panel-testkit.mjs - the real server.js and
// the real public/) over a real git fixture with three worktrees, seeds BOTH surfaces through their real seams
// (`Jobs.harvestReview` -> lib/review-inbox.js, `Jobs.harvestCollisions` -> lib/collisions.js) and drives the page in
// headless Chromium.
//
// THE COLLISION SIDE IS ONE DIAMOND, NOT A CHIP. It used to be a violet mark per pair plus a "0 open . 1 resolved"
// pill; the pill spent the width the reader asked back, and the marks said the same thing twice. One real button per
// row now, filled while a pair is open and outlined once every one is resolved, and its accessible name and title say
// the state and the count in words.
//
// WHAT IS DRIVEN AND WHY EACH ONE MATTERS
//   1. ONE CONTROL PER CELL: the collision diamond rides the row's existing name line, the result chip sits in the
//      chart's own `reviewedExtra` column - and the counts chip is GONE from every row and from the sheet
//   2. ONE DIAMOND PER ROW, including the row that carries TWO pairs: a mark per pair and a chip per row is what the
//      reader asked to end, so the count of the control is asserted on all three rows
//   3. the diamond's state words: "2 collisions: 1 open, 1 resolved" / "1 collision, open" / "1 collision, resolved",
//      on BOTH the accessible name and the title, and a FILLED glyph while a pair is open against an OUTLINED one when
//      every pair is resolved - so the state never rests on colour alone
//   4. IT IS A REAL CONTROL: a 24x24 border box, keyboard reachable, Space and Enter both open the card, Escape closes
//      it and hands the caret back, and the focus ring is measured at 3:1 or better against the row
//   5. collapsed, the result chip reads the first clause of the summary, the age and (on a checked delivery)
//      "reviewed"; it carries NO chevron and NO absolute path
//   6. the row does not reflow: the 24x24 box is bought with a negative block margin, so the row is exactly as tall as
//      it was with the counts chip there and as tall as a row with no collision at all
//   7. pressing the diamond opens the card behind it - the whole paragraph, the report as a real anchor through the
//      panel's own open-file route with the TREE as its base, and the next steps the run named
//   8. pressing the diamond opens the pair card for EVERY pair on the worktree - both blocks, not the first pair - and
//      one card at a time
//   9. A REPAINT DOES NOT SLAM IT SHUT: the page's own `renderProjectRows` rebuilds every row and its controls, and the
//      open card is still there, still anchored to the row's NEW diamond, still `aria-expanded="true"`
//  10. Escape closes it, hands the caret back to the diamond, and forgets the expansion
//  11. a reviewed delivery says so in its chip - the check is in the collapsed text, not behind the expansion
//  12. the expansion is REMEMBERED: a card opened before a reload comes back open, on the row's own control
//  13. a row whose every pair is resolved wears the OUTLINED muted diamond, and a row with an open pair the filled,
//      accented one - and the diamond's box and the row's height are measured against each other in both states
//  14. screenshots at 1440x900: both collapsed, one expanded, the pair card, and the muted diamond
//  15. THE PROJECT HEADER'S CHIP GROUP ENDS WITH THE COLOURED BAR (row 1148): worktrees, panels, attention, then the
//      bar - read as DOM order and as geometry, at 1440 and at 768, with a later chip present and without one
//  16. A VERDICT STILL BEING COMPUTED IS THE BAR'S CLEAR PENDING SHARE (row 1159): no "N reclassifying" chip, a
//      pending segment drawn last and weighted by its count, a never-classified row in NO verdict count, the card's
//      own pixel inside that share, and an all-pending project as a hollow pill with a working hover - with BOTH
//      doors that can replace the board held for the section, the 30 s net and the stream's snapshot apply, because
//      a frame landing between the bar read and the hover read reds the denominator check on a bar that is right
//      (row 1772)
//  17. THE CHART'S FOLD IS THE TREE CAPSULE'S OWN SENTENCE (row 1388): with the page's own top-N setting holding rows
//      back, no "N more hidden" chip is drawn anywhere in the strip, the tree capsule's title ends with the number held
//      back and the rule, its accessible name is that same sentence on a role=img capsule, the capsule's own number
//      does not move with the fold, and the clause leaves that same capsule once every row is drawn
//  18. THE BRANCHES-WITH-NO-WORKTREE CHIP SAYS THE SWEEP'S NUMBER (row 1783): on a fixture with two treeless heads, one
//      of them a `cleanup/` name, the chip as RENDERED reads "N branches with no worktree" where N is what the sweep's
//      own cheap stage (`GET /api/sweep/branches?project=<name>&stage=heads`) answers and what git itself counts; its
//      title names the set it counted; the tree capsule still leads the strip and the sweep press sits beside it
//
// AND THE FIXTURE PROVES ITSELF BEFORE ANY OF IT (row 1363). Three trees cut from one commit stand on ONE head, rule
// `same-head` drops that pair before a relation is built, and the sweep then reports 0 pairs - at which point every
// check downstream counts nothing while the gate still prints a tally. Row 1320 gave each tree a commit of its own;
// this gate now PRINTS the three heads and ASSERTS the shape those checks depend on (three different tips, one commit
// each ahead of main), so a fixture that slips back to one head fails at the fixture, by name, instead of suppressing
// the comparison under test. The detected pair is likewise NAMED against the two dirty trees, not merely counted.
//
// NO SIDE EFFECT: nothing here presses a route that opens a file on the reader's desktop. The report anchor is
// asserted by its attributes, not by pressing it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { loadPlaywright, withBrowser, openPage } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";
import { headerInPage, settleRows, verdictCounts, verdictsInPage } from "./row-chips-read.mjs";
import { Jobs } from "../lib/jobs.js";
import { ReviewInbox } from "../lib/review-inbox.js";
import { CollisionBook, COLLISION_PASS_MS } from "../lib/collisions.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = opt("--shots", process.env.PANEL_SHOT_DIR || path.join(HERE, "..", ".shots"));

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const eq = (name, got, want) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), got === want ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const section = (name) => console.log(`\n-- ${name}`);
// WCAG relative luminance and contrast, so "a focus ring at 3:1" is a MEASUREMENT and not a claim in a comment. The
// ring is checked against the row's own paint (the first opaque background behind the control), which is the surface it
// is drawn on.
const parseRgb = (s) => (String(s).match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const relLum = ([r, g, b]) =>
  [r, g, b]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  if (a.length < 3 || b.length < 3) return 0;
  const [la, lb] = [relLum(a), relLum(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

// ---- one pixel, with no dependency -------------------------------------------------------------------------------
// Chromium writes an 8-bit, non-interlaced PNG. This reads pixels out of a small clip, so "the card shows through the
// pending share" is a MEASUREMENT of the rendered page and not a reading of its stylesheet: the share's own pixel is
// compared with the card's pixel beside the capsule. Filters are undone row by row because each one reads the row
// above it.
function openPng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let colourType = 0;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString("latin1", pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error("only 8-bit, non-interlaced PNGs are read here");
      colourType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : 0;
  if (!channels) throw new Error(`PNG colour type ${colourType}: unsupported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows = [];
  let prev = Buffer.alloc(stride);
  let off = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[off];
    off += 1;
    const line = Buffer.from(raw.subarray(off, off + stride));
    off += stride;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      const v = line[i];
      if (filter === 1) line[i] = (v + a) & 255;
      else if (filter === 2) line[i] = (v + b) & 255;
      else if (filter === 3) line[i] = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const pr = a + b - c;
        const pa = Math.abs(pr - a);
        const pb = Math.abs(pr - b);
        const pc = Math.abs(pr - c);
        line[i] = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error(`PNG filter ${filter}: unsupported`);
    }
    rows.push(line);
    prev = line;
  }
  return {
    width,
    height,
    pixel: (x, y) => {
      const row = rows[y];
      const i = x * channels;
      return [row[i], row[i + 1], row[i + 2]];
    },
  };
}
const near = (a, b, tolerance = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const rgb = (p) => `rgb(${p.join(", ")})`;

const playwright = loadPlaywright({ root: path.join(HERE, "..") });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// ---- the fixture: one project, three worktrees at three DIFFERENT heads, one shared file dirty in two of them ------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-rowchips-"));
const repos = path.join(dir, "repos");
const repo = path.join(repos, "chip-proj");
const git = (args, cwd = repo) =>
  execFileSync("git", args, {
    cwd,
    stdio: "pipe",
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "gate",
      GIT_AUTHOR_EMAIL: "gate@local",
      GIT_COMMITTER_NAME: "gate",
      GIT_COMMITTER_EMAIL: "gate@local",
    },
  });
mkdirSync(repo, { recursive: true });
git(["init", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# chips fixture\n");
// The linked trees live INSIDE the repo here, so the main checkout must ignore them: an untracked .worktrees/ would
// make that row dirty and muddy every count the project's bar draws.
writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
mkdirSync(path.join(repo, "lib"), { recursive: true });
writeFileSync(path.join(repo, "lib", "shared.js"), "export const shared = 1;\n");
git(["add", "-A"]);
git(["commit", "-m", "fixture"]);
const ONE = path.join(repo, ".worktrees", "chip-one-aaaa").replace(/\\/g, "/");
const TWO = path.join(repo, ".worktrees", "chip-two-bbbb").replace(/\\/g, "/");
const THREE = path.join(repo, ".worktrees", "chip-three-cccc").replace(/\\/g, "/");
git(["worktree", "add", "-b", "wtgui/chip-one", ONE]);
git(["worktree", "add", "-b", "wtgui/chip-two", TWO]);
git(["worktree", "add", "-b", "wtgui/chip-three", THREE]);
// TWO HEADS WITH NO WORKTREE (queue row 1783). The card's chip prints how many local heads no worktree stands on, and
// the defect this gate now covers was that the chip counted only the turnover CONTAINER rows the chart draws while the
// sweep counted every treeless head: a fixture whose branches all stand on trees cannot tell the two counters apart.
// One of the two is a `cleanup/` name, which is exactly the kind the old chip could not see, and neither stands on a
// tree, so the chip's number and the sweep's cheap stage must agree on them.
git(["branch", "cleanup/chip-gate-20261231-1200-abcd"]);
git(["branch", "fix/chip-gate"]);
// THREE GENUINELY DIFFERENT HEADS, one real unlanded commit on each tree (queue row 1320). Three worktrees cut from one
// commit stand on ONE head, and rule `same-head` drops every pair among them before any relation is built, so the sweep
// would report no pair at all and the reported note would be suppressed the same way - the checks below would then be
// measuring this fixture instead of the detector. All three commit the SAME file with different content, so no tip is
// an ancestor of another and each pair conflicts in both merge directions: the canary shape, the one that must still
// reach a person.
for (const [treePath, committed, message] of [
  [ONE, "export const shared = 'one committed';\n", "chip-one: the export is one"],
  [TWO, "export const shared = 'two committed';\n", "chip-two: the export is two"],
  [THREE, "export const shared = 'three committed';\n", "chip-three: the export is three"],
]) {
  writeFileSync(path.join(treePath, "lib", "shared.js"), committed);
  git(["commit", "-am", message], treePath);
}
// THE FIXTURE'S OWN PRECONDITION, PRINTED AND ASSERTED (queue row 1363). Three trees cut from one commit stand on ONE
// head, and rule `same-head` (lib/collision-detect.js:815) drops that pair before any relation is built - the sweep then
// reports 0 pairs and every check downstream of it counts nothing while the gate still prints a number. The commits
// above are the fix; this block is what makes the fix DURABLE, because a fixture that goes back to one head recreates
// the silent shape. The three heads are printed for the record, and the shape the checks below rely on is asserted
// before any check reads the board: three DIFFERENT tips (so same-head cannot drop the pair under test) and one commit
// of its own on each (so nothing-ahead cannot drop it either).
const fixtureTrees = [
  { name: "chip-one", path: ONE },
  { name: "chip-two", path: TWO },
  { name: "chip-three", path: THREE },
];
const fixtureHeads = fixtureTrees.map((t) => ({
  name: t.name,
  head: git(["rev-parse", "HEAD"], t.path).toString().trim(),
  ahead: Number(git(["rev-list", "--count", "main..HEAD"], t.path).toString().trim()),
  behind: Number(git(["rev-list", "--count", "HEAD..main"], t.path).toString().trim()),
}));
console.log(`      heads: ${fixtureHeads.map((h) => `${h.name} ${h.head.slice(0, 8)}`).join(" | ")}`);
ok(
  "the three fixture trees stand on three DIFFERENT heads, so `same-head` cannot drop the pair under test",
  new Set(fixtureHeads.map((h) => h.head)).size === 3 && fixtureHeads.every((h) => /^[0-9a-f]{40}$/.test(h.head)),
  fixtureHeads.map((h) => `${h.name} ${h.head.slice(0, 8)}`).join(" | "),
);
ok(
  "…and each carries exactly ONE commit of its own ahead of main, so `nothing-ahead` cannot drop it either",
  fixtureHeads.every((h) => h.ahead === 1 && h.behind === 0),
  JSON.stringify(fixtureHeads.map((h) => ({ name: h.name, ahead: h.ahead, behind: h.behind }))),
);
// The ordinary shared-file collision: the same file, uncommitted, in two trees. The scan proves this pair by itself.
// The third tree keeps its own committed copy and stays clean, so it is the other side of the reported pair below and
// no second detected pair is manufactured beside it.
writeFileSync(path.join(ONE, "lib", "shared.js"), "export const shared = 'one';\n");
writeFileSync(path.join(TWO, "lib", "shared.js"), "export const shared = 'two';\n");
// The report the first delivery names: a real file inside the worktree, so the anchor's route would find it.
mkdirSync(path.join(ONE, "docs", "reports"), { recursive: true });
writeFileSync(path.join(ONE, "docs", "reports", "row-chips.html"), "<!doctype html><h1>the row chips report</h1>\n");

// ---- a SECOND project whose one tree is MERGED and clean: the project tally bar in its quiet shape ---------------
// The header's bar is drawn from the rows' verdicts, so a bar with nothing but green needs a project that really has
// nothing else: one worktree, its commit on main, and a clean tree. Built here rather than faked in the page.
const cleanRepo = path.join(repos, "chip-clean");
mkdirSync(cleanRepo, { recursive: true });
git(["init", "-b", "main"], cleanRepo);
writeFileSync(path.join(cleanRepo, "README.md"), "# clean chips fixture\n");
writeFileSync(path.join(cleanRepo, ".gitignore"), ".worktrees/\n");
git(["add", "-A"], cleanRepo);
git(["commit", "-m", "clean fixture"], cleanRepo);
const CLEAN = path.join(cleanRepo, ".worktrees", "chip-done-dddd").replace(/\\/g, "/");
git(["worktree", "add", "-b", "wtgui/chip-done", CLEAN], cleanRepo);
writeFileSync(path.join(CLEAN, "done.txt"), "landed\n");
git(["add", "-A"], CLEAN);
git(["commit", "-m", "the one commit this tree carries"], CLEAN);
git(["merge", "--no-ff", "wtgui/chip-done", "-m", "merge the done tree"], cleanRepo);

// ---- the result side: two deliveries through the REAL settle seam ----------------------------------------------
const REVIEW_STORE = path.join(dir, "logs", "reviews.json");
const inbox = new ReviewInbox({ file: REVIEW_STORE, log: (m) => console.log(`      store: ${m}`) });
const jobs = Object.create(Jobs.prototype);
jobs.reviewInbox = inbox;
jobs.push = () => {};
const delivered = jobs.harvestReview(
  {
    id: "runchip001",
    thread: "chip-thread-one",
    project: "chip-proj",
    status: "done",
    endedAt: "2026-11-18T09:00:00.000Z",
    finalMessage: [
      "Both cards became one-line chips in the row's own strip. The tall blocks are gone and the detail is unchanged.",
      "",
      "The report is docs/reports/row-chips.html",
      "",
      "## Next steps",
      "- check the count on the collision chip",
      "- confirm a repaint leaves an open card open",
    ].join("\n"),
  },
  { path: ONE },
);
ok(
  "the settle seam recorded the first delivery with its report and its two next steps",
  delivered?.saved === true && delivered?.entry?.report === "docs/reports/row-chips.html" && delivered?.entry?.next?.length === 2,
  `report ${delivered?.entry?.report}, next ${delivered?.entry?.next?.length}`,
);
const second = jobs.harvestReview(
  {
    id: "runchip002",
    thread: "chip-thread-two",
    project: "chip-proj",
    status: "done",
    endedAt: "2026-11-18T10:00:00.000Z",
    // No report, no next steps: the summary is the whole deliverable, and this row is the one the reader will check.
    finalMessage: "Rebuilt the fixture and left the tree clean.",
  },
  { path: TWO },
);
ok("the second delivery recorded with no report and no next steps", second?.saved === true && second?.entry?.next?.length === 0);

// ---- the collision side: one detected pair, and one reported pair the reader rules on ---------------------------
const BOOK_FILE = path.join(dir, "logs", "collisions.json");
const book = new CollisionBook({ file: BOOK_FILE, log: (m) => console.log(`      book: ${m}`) });
const rowSkeleton = (p, branch, name) => ({ project: "chip-proj", path: p, branch, name, live: true });
const harvester = Object.create(Jobs.prototype);
harvester.collisions = book;
harvester.push = () => {};
harvester.getRows = () => [rowSkeleton(ONE, "wtgui/chip-one", "chip-one"), rowSkeleton(TWO, "wtgui/chip-two", "chip-two"), rowSkeleton(THREE, "wtgui/chip-three", "chip-three")];
const noted = harvester.harvestCollisions(
  {
    id: "runchip003",
    thread: "chip-thread-three",
    project: "chip-proj",
    status: "done",
    endedAt: "2026-11-18T11:00:00.000Z",
    finalMessage: ["The third tree is built.", "", "COLLISION chip-one | both of us are rewriting lib/shared.js - I only need the export name settled"].join("\n"),
  },
  { path: THREE, branch: "wtgui/chip-three" },
);
ok("a worker's COLLISION line was filed against its own tree", noted?.noted === 1 && noted?.broken === 0, `noted ${noted?.noted}, broken ${noted?.broken}`);
const reported = [...book.all()].find((rec) => rec.source === "reported");
ok("…and it resolved to the pair of the third tree and the first", Boolean(reported) && [reported?.a?.path, reported?.b?.path].sort().join("|") === [ONE, THREE].sort().join("|"), reported?.key);

const panel = await startPanel({ dir, keep: true, config: { collisionsFile: BOOK_FILE, reviewsFile: REVIEW_STORE, assistant: { enabled: false } } });
console.log(`      panel   ${panel.base}  (throwaway: ${panel.dir})`);
const shots = path.resolve(SHOT_DIR);
mkdirSync(shots, { recursive: true });

// The reader rules on the reported pair through the panel's OWN route, so the resolved count on the chip is a record
// this panel wrote and not a fixture field: after this press that pair is a ruling, and the other pair is still open.
const ruledRes = await fetch(`${panel.base}/api/collisions`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ op: "rule", key: reported?.key, pick: "a", note: "the third tree goes second" }),
});
const ruledBody = await ruledRes.json().catch(() => null);
ok("POST /api/collisions stored the ruling against the pair", ruledRes.status === 200 && ruledBody?.ok !== false, `${ruledRes.status} ${JSON.stringify(ruledBody)?.slice(0, 160)}`);

// The scan's own pair is DETECTED BY THE PANEL, not seeded: the sweep runs over the rows the scanner wrote, so it is
// driven from inside the page section below, once those rows exist. A sweep that runs before the boot scan has
// finished sees nothing, and a proof cannot assert on that race.

const result = await withBrowser(async ({ page, pageErrors }) => {
  await openPage(page, panel.base, { selector: "#btn-review" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // The scanner's own rows, before any sweep: the detector reads THESE, so a sweep asked for before they exist is the
  // race tools/verify-collisions.mjs documents rather than a finding about the chips.
  //
  // THE BOUND IS THE BOOT SCAN'S, AND IT WAS 60 s (row 1325). Measured on a loaded box - an 8-way test batch
  // beside this gate - the panel was up at 01:20:52 and the third tree was on the board 20 to 25 s later, and one
  // sweep after that cost 40 s of its own; a wait of 60 s is a 2.5x margin on a boot scan whose cost is the
  // host's, and it THROWS rather than failing a check, so a slow box read as a broken gate with no tally. 180 s
  // is the bound settleRows already gives the same scan; the wait is unchanged and still on the page's state.
  const openedAt = Date.now();
  await page.waitForFunction(
    () => {
      try {
        return state.rows.size >= 3;
      } catch {
        return false;
      }
    },
    null,
    { timeout: 180_000 },
  );
  const swept = async () => {
    const r = await fetch(`${panel.base}/api/collisions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "sweep" }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  // THE WAIT IS ON THE SCAN, NOT ON A COUNT OF SWEEPS (row 1325). A sweep is a pure read over the rows the boot scan
  // wrote, so a sweep that runs before that scan has landed sees nothing - and the loop here gave the scan a budget
  // of THIRTY TRIES, a clock rather than a state. Measured on a loaded box (2026-12-20, an 8-way test batch and this
  // page's own load together): the block from the panel's boot to the first detected pair took 62 s, already twice
  // that loop's whole bound, so a scan a little slower than this one reds the check below on a panel that is doing
  // nothing wrong. The bound is now the one settleRows gives the same scan (180 s), the wait is on the page holding
  // the three fixture trees, and the message says how many sweeps it took - so a slow box reads as a slow box.
  const treesOnBoard = () =>
    page.evaluate((paths) => {
      const got = new Set([...state.rows.values()].map((r) => String(r.path || "").toLowerCase()));
      return paths.filter((p) => got.has(String(p).toLowerCase())).length;
    }, [ONE, TWO, THREE]);
  const scanDeadline = Date.now() + 180_000;
  for (let seen = await treesOnBoard(); seen < 3 && Date.now() < scanDeadline; seen = await treesOnBoard()) {
    await page.waitForTimeout(500);
  }
  const boards = await treesOnBoard();
  console.log(`      scan    ${boards} of 3 trees on the board ${Math.round((Date.now() - openedAt) / 1000)}s after the page opened`);
  const sweepsAt = Date.now();
  let detected = null;
  let sweeps = 0;
  while (Date.now() < scanDeadline) {
    sweeps += 1;
    detected = await swept();
    if ((detected.body?.report?.pairs || 0) >= 1) break;
    await page.waitForTimeout(1000);
  }
  const sweptMs = Date.now() - sweepsAt;
  ok(
    "the sweep found the two dirty trees' pair, beside the worker's reported one",
    (detected.body?.report?.pairs || 0) >= 1,
    `pairs ${detected.body?.report?.pairs} after ${sweeps} sweep(s) in ${Math.round(sweptMs / 1000)}s, ${boards} of 3 trees on the board`,
  );
  // The panel's own pass hands a detected pair over on a LATER sweep, at least COLLISION_PASS_MS after the first -
  // the same two-tick rule tools/verify-collisions.mjs drives, so the pair is the reader's and not auto-settled.
  await page.waitForTimeout(COLLISION_PASS_MS + 600);
  const handed = await swept();
  ok("the second sweep handed the detected pair over", handed.status === 200 && (handed.body?.report?.pairs || 0) >= 1, JSON.stringify(handed.body?.report || handed.body)?.slice(0, 200));
  const known = await (await fetch(`${panel.base}/api/collisions`)).json();
  const pairs = known?.records || known?.pairs || [];
  const openPair = pairs.find((p) => !p.ruling && p.state !== "ruled") || null;
  const openPairKey = openPair?.key || null;
  const ruledPairKey = pairs.find((p) => Boolean(p.ruling))?.key || null;
  console.log(`      pairs after the sweeps: ${pairs.map((p) => `${p.key?.split("/").pop()}:${p.state}${p.ruling ? "(ruled)" : ""}`).join(" | ") || "(none)"}`);
  ok("the two dirty trees are one OPEN pair, and the ruled pair is still the ruled one", Boolean(openPairKey) && Boolean(ruledPairKey), `${pairs.length} pair(s)`);
  // THE PAIR IS THE ONE THE CHECK NAMES (queue row 1363): the check above COUNTS, this one NAMES. A sweep that found
  // some pair would satisfy a count and still be comparing something the fixture did not build, which is the shape row
  // 1320 removed and this row keeps removed - so the open pair's two sides are read out and held against the two trees
  // that were made dirty.
  const openSides = openPair
    ? [openPair.a?.path, openPair.b?.path].map((p) => String(p || "").replace(/\\/g, "/").toLowerCase()).sort()
    : [];
  const wantSides = [ONE, TWO].map((p) => p.toLowerCase()).sort();
  ok(
    "…and it is the two DIRTY trees themselves, not another comparison that happens to count",
    openSides.length === 2 && openSides.join("|") === wantSides.join("|"),
    openSides.join(" | ") || "(no open pair)",
  );

  // A reload makes the rows the chips draw carry both pairs: the snapshot attaches `collisions.forTree` to every row.
  await page.reload({ waitUntil: "domcontentloaded" });

  const reachProject = async () => {
    await page.waitForSelector('section.project[data-project="chip-proj"]', { state: "attached", timeout: 60_000 });
    const root = await page.evaluate(() => {
      const sec = document.querySelector('section.project[data-project="chip-proj"]');
      const group = sec?.closest("section.root-group");
      return group && group.classList.contains("collapsed") ? group.dataset.root : null;
    });
    if (root) await page.click(`[data-toggle-root="${root.replace(/"/g, '\\"')}"]`);
    // A project the page restored as open is opened already: pressing its head would FOLD it, and the rows would go.
    const folded = await page.evaluate(() => Boolean(document.querySelector('section.project[data-project="chip-proj"]')?.classList.contains("collapsed")));
    if (folded) await page.click('[data-toggle-project="chip-proj"]');
    await page.waitForFunction(() => document.querySelectorAll("tr.row[data-key]").length >= 4, null, { timeout: 45_000 });
  };
  await reachProject();

  // ---- the branches-with-no-worktree chip: its number, its label, and the route the sweep press uses --------------
  // THE FAULT THIS COVERS (queue row 1783). The chip read "41 turnover branches with no tree" while the sweep printed
  // "treeless 63", and both were right: the chip counted the turnover container rows and the sweep every local head.
  // So this section reads the chip AS RENDERED and reads the number back from the ROUTE THE PRESS ACTS ON, on a fixture
  // whose two treeless heads are the kinds the old chip could not see.
  section("the no-worktree chip: one number, its own label, and the route the sweep press uses");
  const headsAnswer = await page.evaluate(async () => {
    const res = await fetch("/api/sweep/branches?project=chip-proj&stage=heads");
    return res.ok ? await res.json() : { ok: false, error: `HTTP ${res.status}` };
  });
  ok(
    "the sweep's cheap stage answers the project's heads, worktrees and treeless count",
    headsAnswer?.ok === true && headsAnswer?.stage === "heads",
    JSON.stringify(headsAnswer).slice(0, 240),
  );
  // THE SAME COUNT FROM GIT, so the route is not grading itself: every local head, minus the branches the worktrees
  // stand on (a detached worktree stands on none).
  const gitHeads = git(["for-each-ref", "--format=%(refname:short)", "refs/heads"])
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const gitTrees = git(["worktree", "list", "--porcelain"])
    .toString()
    .split(/\r?\n/)
    .filter((line) => line.startsWith("branch "))
    .map((line) => line.slice("branch ".length).replace("refs/heads/", "").trim());
  const standingNow = new Set(gitTrees.map((b) => b.toLowerCase()));
  const treelessNow = gitHeads.filter((h) => !standingNow.has(h.toLowerCase())).length;
  ok(
    "…and its treeless count is git's own: every head no worktree stands on",
    headsAnswer?.treeless === treelessNow && treelessNow === 2,
    `route ${headsAnswer?.treeless}, git ${treelessNow} over ${gitHeads.length} heads (${gitHeads.join(", ")})`,
  );
  ok(
    "…counting a `cleanup/` name the old turnover-only chip could not see",
    gitHeads.includes("cleanup/chip-gate-20261231-1200-abcd") && gitHeads.includes("fix/chip-gate") && !standingNow.has("fix/chip-gate"),
    JSON.stringify(gitHeads.filter((h) => !standingNow.has(h.toLowerCase()))),
  );

  // THE CHIP, WAITED FOR AS A RENDERING: the panel's turnover pass stamps the split, and the strip draws it.
  await page
    .waitForFunction(
      () => {
        const strip = document.querySelector('section.project[data-project="chip-proj"] [data-chips]');
        return [...(strip?.children || [])].some((c) => /branches? with no worktree/.test(c.textContent || ""));
      },
      null,
      { timeout: 90_000 },
    )
    .catch(() => {});
  const noTreeChip = await page.evaluate(() => {
    const strip = document.querySelector('section.project[data-project="chip-proj"] [data-chips]');
    const cells = [...(strip?.children || [])];
    const i = cells.findIndex((c) => /branches? with no worktree/.test(c.textContent || ""));
    if (i < 0) return null;
    const cell = cells[i];
    const next = cells[i + 1] || null;
    return {
      text: (cell.textContent || "").replace(/\s+/g, " ").trim(),
      title: cell.getAttribute("title") || "",
      index: i,
      nextTag: next ? next.tagName : "",
      nextSweep: next ? next.getAttribute("data-sweep-project") || "" : "",
      trees: (cells[0]?.textContent || "").trim(),
    };
  });
  ok("the card draws a chip for the branches with no worktree", Boolean(noTreeChip), JSON.stringify(noTreeChip));
  ok(
    "…labelled with the SWEEP's number, not the turnover container count",
    noTreeChip?.text === `${headsAnswer?.treeless} branches with no worktree`,
    `chip "${noTreeChip?.text}" against the route's "${headsAnswer?.treeless} branches with no worktree"`,
  );
  ok(
    "…and it says what it counted, so the two sets are never left to be reconciled by hand",
    /every local head/.test(noTreeChip?.title || "") && /no worktree stands on/.test(noTreeChip?.title || "") && /cleanup\//.test(noTreeChip?.title || ""),
    noTreeChip?.title,
  );
  ok(
    "…the tree capsule still leads the strip, and the sweep press sits beside the count it answers",
    noTreeChip?.index === 1 && /^\d+ worktrees?$/.test(noTreeChip?.trees || "") && noTreeChip?.nextSweep === "chip-proj",
    JSON.stringify({ index: noTreeChip?.index, trees: noTreeChip?.trees, next: noTreeChip?.nextTag, sweep: noTreeChip?.nextSweep }),
  );

  const keyOfTree = (t) => `chip-proj::${t}`;
  const rowSel = (t) => `tr.row[data-key="${keyOfTree(t)}"]`;
  const chipSel = (t, kind) => `${rowSel(t)} [data-rowchip="${kind}"]`;
  const diamondSel = (t) => `${rowSel(t)} [data-collision-diamond]`;

  // ---- 1. one control per cell, and the counts chip is gone ---------------------------------------------------
  section("1. one control per cell: the result chip in its own column, ONE collision diamond in the name line");
  const present = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("tr.row[data-key]")];
    return rows.map((tr) => {
      const line = tr.querySelector("td.name .name-line");
      const extra = tr.querySelector("td.reviewed-extra");
      const chips = [...tr.querySelectorAll("[data-rowchip]")];
      const diamonds = [...tr.querySelectorAll("[data-collision-diamond]")];
      return {
        key: tr.dataset.key,
        chips: chips.map((c) => c.dataset.rowchip),
        inNameLine: line ? [...line.querySelectorAll("[data-rowchip]")].map((c) => c.dataset.rowchip) : [],
        inExtraCell: extra ? [...extra.querySelectorAll("[data-rowchip]")].map((c) => c.dataset.rowchip) : [],
        parents: chips.map((c) => (c.parentElement && c.parentElement.className) || ""),
        diamonds: diamonds.length,
        diamondTags: diamonds.map((d) => d.tagName),
        diamondText: diamonds.map((d) => (d.textContent || "").trim()),
        perPairMarks: tr.querySelectorAll('.collision-mark[role="img"]').length,
        oldChip: tr.querySelectorAll(".collision-chip").length,
        marks: line ? [...line.querySelectorAll(".review-mark, .collision-mark")].length : 0,
        tags: chips.map((c) => c.tagName),
        expanded: chips.map((c) => c.getAttribute("aria-expanded")),
      };
    });
  });
  const rowOne = present.find((r) => r.key === keyOfTree(ONE));
  const rowTwo = present.find((r) => r.key === keyOfTree(TWO));
  const rowThree = present.find((r) => r.key === keyOfTree(THREE));
  // Document order is the name cell first, then the column beside it - so the collision control is read first.
  ok("the row with a delivery and two pairs carries both controls", rowOne && JSON.stringify(rowOne.chips) === JSON.stringify(["collision", "result"]), JSON.stringify(rowOne && rowOne.chips));
  ok("the result chip is in the chart's reviewedExtra cell, OUTSIDE the name cell", rowOne && rowOne.inExtraCell.join(",") === "result", JSON.stringify(rowOne && rowOne.inExtraCell));
  ok("…so the name cell no longer carries it", rowOne && !rowOne.inNameLine.includes("result"), JSON.stringify(rowOne && rowOne.inNameLine));
  ok("the collision control rides the name line", rowOne && rowOne.inNameLine.join(",") === "collision", JSON.stringify(rowOne && rowOne.inNameLine));
  ok("one control per cell, both in the row's one line", rowOne && JSON.stringify(rowOne.parents) === JSON.stringify(["name-line", "reviewed-extra"]), JSON.stringify(rowOne && rowOne.parents));
  // ONE DIAMOND PER ROW - including the row that carries TWO pairs, which used to paint two marks and then a chip.
  ok("the row with TWO pairs paints exactly ONE diamond", rowOne && rowOne.diamonds === 1, `diamonds ${rowOne && rowOne.diamonds}`);
  ok("…and every other row with a collision paints one too", rowTwo?.diamonds === 1 && rowThree?.diamonds === 1, `two ${rowTwo?.diamonds}, three ${rowThree?.diamonds}`);
  ok("no row paints a passive per-pair mark any more", present.every((r) => r.perPairMarks === 0), JSON.stringify(present.map((r) => r.perPairMarks)));
  ok("no row draws the counts chip", present.every((r) => r.oldChip === 0), JSON.stringify(present.map((r) => r.oldChip)));
  ok("the diamond is a real BUTTON", rowOne && rowOne.diamondTags.join(",") === "BUTTON", JSON.stringify(rowOne && rowOne.diamondTags));
  ok("…and it draws no number: its text is the glyph alone", rowOne && rowOne.diamondText.every((t) => t === "\u25c6"), JSON.stringify(rowOne && rowOne.diamondText));
  ok("no 'N open . M resolved' string is left anywhere on the board", (await page.evaluate(() => ![...document.querySelectorAll("tr.row")].some((tr) => /\d+ open\s*\u00b7\s*\d+ resolved/.test(tr.innerText || "")))));
  ok("the row's other mark (the amber review one) is still beside it", rowOne && rowOne.marks >= 2, `marks ${rowOne && rowOne.marks}`);
  ok("each control is a real button, so Tab reaches it and Enter presses it", rowOne && rowOne.tags.every((t) => t === "BUTTON"), JSON.stringify(rowOne && rowOne.tags));
  ok("both start COLLAPSED", rowOne && rowOne.expanded.every((e) => e === "false"), JSON.stringify(rowOne && rowOne.expanded));
  ok("no card is in the document while neither control is pressed", (await page.evaluate(() => document.querySelectorAll(".rowchip-pop").length)) === 0);
  ok("no control on the board carries a chevron while collapsed", (await page.evaluate(() => document.querySelectorAll("[data-rowchip] .rowchip-chev").length)) === 0);

  // ---- 2. the result chip's words, and the diamond's ----------------------------------------------------------
  section("2. the result chip reads the clause and the age; the diamond says the state and the count in WORDS");
  // By CHIP KIND, not by position: a row with no delivery has no result chip, so the collision diamond is its first.
  const labels = await page.evaluate(
    () =>
      Object.fromEntries(
        [...document.querySelectorAll("tr.row[data-key]")].map((tr) => [
          tr.dataset.key,
          Object.fromEntries([...tr.querySelectorAll("[data-rowchip]")].map((c) => [c.dataset.rowchip, (c.querySelector(".rowchip-text")?.textContent || "").trim()])),
        ]),
      ),
  );
  const says = await page.evaluate(
    () =>
      Object.fromEntries(
        [...document.querySelectorAll("tr.row[data-key]")].map((tr) => {
          const d = tr.querySelector("[data-collision-diamond]");
          return [
            tr.dataset.key,
            d
              ? {
                  aria: (d.getAttribute("aria-label") || "").trim(),
                  title: (d.getAttribute("title") || "").trim(),
                  glyph: (d.querySelector(".collision-diamond-glyph")?.textContent || "").trim(),
                  cls: d.className,
                  box: (() => {
                    const r = d.getBoundingClientRect();
                    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
                  })(),
                }
              : null,
          ];
        }),
      ),
  );
  const oneLabels = labels[keyOfTree(ONE)] || {};
  ok("the result chip reads the FIRST CLAUSE of the run's summary", /^Both cards became one-line chips/.test(oneLabels.result || ""), oneLabels.result);
  ok("…then the run's age, as the page's own relative reader spelled it", /\d+[a-z]+ ago$/.test(oneLabels.result || ""), oneLabels.result);
  ok("…and no absolute path anywhere in it", !/[A-Za-z]:[\\/]/.test(Object.values(oneLabels).join(" ")) && !/\/worktrees\//.test(Object.values(oneLabels).join(" ")), Object.values(oneLabels).join(" | "));
  // THE DIAMOND'S SENTENCE: the state and BOTH numbers, in words, on the accessible name and on the title - the counts
  // chip's whole content, kept where a screen reader and a tooltip can read it.
  const oneSay = says[keyOfTree(ONE)];
  const twoSay = says[keyOfTree(TWO)];
  const threeSay = says[keyOfTree(THREE)];
  ok("the two-pair row's diamond says '2 collisions: 1 open, 1 resolved'", /^2 collisions: 1 open, 1 resolved on this worktree/.test(oneSay?.aria || ""), oneSay?.aria);
  ok("…and what the press does with every pair", /press to open every pair/.test(oneSay?.aria || ""), oneSay?.aria);
  ok("the open row's diamond says '1 collision, open'", /^1 collision, open on this worktree/.test(twoSay?.aria || ""), twoSay?.aria);
  ok("the resolved row's diamond says '1 collision, resolved'", /^1 collision, resolved on this worktree/.test(threeSay?.aria || ""), threeSay?.aria);
  ok("the title repeats the state and the count, so a pointer reader gets them too", twoSay?.title === twoSay?.aria && oneSay?.title === oneSay?.aria && threeSay?.title === threeSay?.aria, JSON.stringify([oneSay?.title, twoSay?.title, threeSay?.title]));
  // Never colour alone: the FILL is the open state and the OUTLINE is the resolved one, so the glyph itself says it.
  ok("an open pair paints the FILLED diamond", oneSay?.glyph === "\u25c6" && twoSay?.glyph === "\u25c6", JSON.stringify([oneSay?.glyph, twoSay?.glyph]));
  ok("every pair resolved paints the OUTLINED diamond", threeSay?.glyph === "\u25c7", threeSay?.glyph);
  ok("…and the resolved row's diamond wears the resolved state class", /is-resolved/.test(threeSay?.cls || "") && /is-(open|waiting)/.test(twoSay?.cls || ""), JSON.stringify([threeSay?.cls, twoSay?.cls]));
  // THE HIT TARGET: 24x24, on every row that carries one.
  ok("the diamond's box is at least 24x24", [oneSay, twoSay, threeSay].every((s) => s && s.box.w >= 24 && s.box.h >= 24), JSON.stringify([oneSay?.box, twoSay?.box, threeSay?.box]));

  // ---- 3. no added height, and the width the name got back -----------------------------------------------------
  section("3. the diamond adds no pixel to the row, and the row's name takes the width the chip spent");
  const height = await page.evaluate((key) => {
    const tr = document.querySelector(`tr.row[data-key="${key}"]`);
    if (!tr) return null;
    const line = tr.querySelector("td.name .name-line");
    const extra = tr.querySelector("td.reviewed-extra");
    const resultChip = extra ? extra.querySelector('[data-rowchip="result"]') : null;
    const diamond = tr.querySelector("[data-collision-diamond]");
    const nameEl = tr.querySelector("td.name .row-name");
    const withChips = tr.getBoundingClientRect().height;
    const lineBox = line.getBoundingClientRect().height;
    const nameCellBox = tr.querySelector("td.name").getBoundingClientRect().height;
    const extraCellBox = extra ? extra.getBoundingClientRect().height : 0;
    const nameWith = nameEl ? nameEl.getBoundingClientRect().width : 0;
    const nameVisible = nameEl ? nameEl.clientWidth : 0;
    const nameFull = nameEl ? nameEl.scrollWidth : 0;
    // The diamond's own OUTER size in the line's flow: the box it needs plus whatever margin it holds. This is what
    // would push the line (and the row) taller, not the visual box on its own.
    const dStyle = diamond ? getComputedStyle(diamond) : null;
    const diamondBox = diamond ? diamond.getBoundingClientRect().width : 0;
    const diamondLead = dStyle ? parseFloat(dStyle.marginLeft) : 0;
    const diamondOuter = diamond ? diamond.getBoundingClientRect().height + parseFloat(dStyle.marginTop) + parseFloat(dStyle.marginBottom) : 0;
    // With the diamond hidden, the row must not get SHORTER either: that would mean it was the diamond holding the row
    // open. The name's own width with the diamond gone is the width the chip used to spend.
    const held = diamond ? diamond.style.display : "";
    if (diamond) diamond.style.display = "none";
    const withoutDiamond = tr.getBoundingClientRect().height;
    const nameWithout = nameEl ? nameEl.getBoundingClientRect().width : 0;
    if (diamond) diamond.style.display = held;
    // Every control on the row, whichever cell it lives in, for the "no control adds height" read.
    const chips = [...tr.querySelectorAll("[data-rowchip]")];
    const heldChips = chips.map((c) => c.style.display);
    for (const c of chips) c.style.display = "none";
    const withoutChips = tr.getBoundingClientRect().height;
    const lineWithout = line.getBoundingClientRect().height;
    const lineScroll = line.scrollHeight;
    chips.forEach((c, i) => {
      c.style.display = heldChips[i];
    });
    const nameBox = tr.querySelector("td.name").getBoundingClientRect();
    const resultBox = resultChip ? resultChip.getBoundingClientRect() : null;
    // The row's OTHER mark must still be inside the cell: the name line clips rather than wraps, so a wider strip would
    // push the amber review mark past the cell's edge - present in the DOM and invisible on screen, which is exactly the
    // regression the 250px floor is there to prevent.
    const reviewMark = tr.querySelector("td.name .review-mark");
    const markBox = reviewMark ? reviewMark.getBoundingClientRect() : null;
    const markInside = Boolean(markBox) && markBox.left >= nameBox.left - 0.5 && markBox.right <= nameBox.right + 0.5 && markBox.width >= 6;
    return {
      withChips,
      withoutChips,
      withoutDiamond,
      diamondOuter,
      lineBox,
      lineWithout,
      lineScroll,
      nameCellBox,
      extraCellBox,
      nameWith,
      nameWithout,
      nameVisible,
      nameFull,
      diamondBox,
      diamondLead,
      markInside,
      nameCellWidth: nameBox.width,
      chipBesideName: Boolean(resultBox && nameBox && resultBox.top >= nameBox.top - 1 && resultBox.bottom <= nameBox.bottom + 1),
      nameOneLine: lineBox <= lineWithout + 0.5,
    };
  }, keyOfTree(ONE));
  ok("the row is exactly as tall with its controls as without them", height && Math.abs(height.withChips - height.withoutChips) <= 0.5, height ? `${height.withChips} vs ${height.withoutChips}` : "no row");
  ok("…and exactly as tall with the diamond hidden: it holds nothing open", height && Math.abs(height.withChips - height.withoutDiamond) <= 0.5, height ? `${height.withChips} vs ${height.withoutDiamond}` : "no row");
  ok("the 24px box does not grow the one line it sits in", height && height.diamondOuter <= height.lineBox + 0.5, height ? `diamond outer ${height.diamondOuter} vs line ${height.lineBox}` : "no row");
  ok("the name line is one line either way - the diamond rides it, nothing stacks", height && height.nameOneLine, height ? `line ${height.lineBox} / ${height.lineWithout}` : "no row");
  ok("the result cell is one line too: no taller than the name cell beside it", height && height.extraCellBox <= height.nameCellBox + 1, height ? `${height.extraCellBox} vs ${height.nameCellBox}` : "no row");
  ok("…and the result chip is drawn INSIDE that line's box, beside the name rather than under it", height && height.chipBesideName);
  ok("…so the strip did not overflow: no vertical scroll inside it", height && height.lineScroll <= Math.round(height.lineBox) + 1, height ? `scroll ${height.lineScroll} vs box ${height.lineBox}` : "no row");
  // THE WIDTH: the control's whole cost to the line is its 24px box plus its 2px lead - where the counts pill spent
  // ~133px on the same fact (the row's own result chip, same font and padding, is printed as that shape). And the name
  // must still SHOW: the 12ch floor is what stops the column collapsing to the buttons' width now the pill is gone.
  const diamondCost = height ? Math.round((height.diamondBox + height.diamondLead) * 10) / 10 : 0;
  console.log(`      the control spends ${diamondCost}px of the line; the name shows ${height?.nameVisible || 0}px of its ${height?.nameFull || 0}px in a ${Math.round(height?.nameCellWidth || 0)}px cell`);
  ok("the diamond spends its 24px box and a 2px lead, nothing else", height && diamondCost >= 24 && diamondCost <= 28, `${diamondCost}px`);
  // The name either fits whole or keeps a readable prefix: the bar is 60px of it, or all of it when the name is short.
  ok("…and the name behind it still shows itself, not a blank cell", height && height.nameVisible >= Math.min(60, height.nameFull), `${height?.nameVisible} of ${height?.nameFull}px`);
  ok("…in a name column that keeps the 320px floor the strip's own controls need", height && height.nameCellWidth >= 320, `${Math.round(height?.nameCellWidth || 0)}px`);
  ok("…and the amber review mark is still INSIDE that cell, not pushed past its edge", height && height.markInside, JSON.stringify({ inside: height?.markInside, cell: height?.nameCellWidth }));

  if (process.env.PANEL_SHOT_DIR || true) await page.screenshot({ path: path.join(shots, "row-chips-01-both-collapsed-1440x900.png") });

  // ---- 4. the result chip opens the card behind it -----------------------------------------------------------
  section("4. the result chip opens the existing card: the paragraph, the report anchor, the next steps");
  await page.click(chipSel(ONE, "result"));
  await page.waitForSelector(".rowchip-pop .review-block", { timeout: 15_000 });
  const card = await page.evaluate((key) => {
    const pop = document.querySelector(".rowchip-pop");
    const anchor = pop?.querySelector(".review-block a[data-open-file]");
    const summary = pop?.querySelector(".review-summary");
    const steps = [...(pop?.querySelectorAll(".review-chip") || [])];
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="result"]`);
    const rect = pop?.getBoundingClientRect();
    return {
      kind: pop?.dataset.rowchipPop,
      text: (pop?.textContent || "").replace(/\s+/g, " ").trim(),
      summary: (summary?.textContent || "").trim(),
      target: anchor?.getAttribute("data-open-file") || "",
      base: anchor?.getAttribute("data-open-file-base") || "",
      steps: steps.map((s) => s.textContent.trim()),
      expanded: chip?.getAttribute("aria-expanded"),
      chevron: Boolean(chip?.querySelector(".rowchip-chev")),
      inside: Boolean(rect) && rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth + 0.5 && rect.bottom <= window.innerHeight + 0.5,
      popRect: rect ? { l: Math.round(rect.left), t: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) } : null,
    };
  }, keyOfTree(ONE));
  eq("the popup is the RESULT card", card.kind, "result");
  ok("it carries the WHOLE summary, not the chip's clause", card.summary.startsWith("Both cards became one-line chips in the row's own strip."), card.summary.slice(0, 70));
  eq("the report is the panel's own open-file anchor, on the run's path", card.target, "docs/reports/row-chips.html");
  ok("…with the TREE as its base, so the relative path resolves in the worktree", /chip-one-aaaa$/.test(card.base.replace(/\\/g, "/")), card.base);
  eq("both next steps the run named are on the card", card.steps, ["check the count on the collision chip", "confirm a repaint leaves an open card open"]);
  eq("the chip it belongs to is expanded, and only now wears a chevron", [card.expanded, card.chevron], ["true", true]);
  ok("the card fits inside the 1440x900 window", card.inside, JSON.stringify(card.popRect));
  await page.screenshot({ path: path.join(shots, "row-chips-02-result-expanded-1440x900.png") });

  // ---- 5. one card at a time: the collision diamond opens the pair card -------------------------------------
  section("5. the collision diamond opens the pair card, for EVERY pair, and closes the result card");
  await page.click(diamondSel(ONE));
  await page.waitForSelector(".rowchip-pop .collision-block", { timeout: 15_000 });
  const pair = await page.evaluate(({ ruledKey, key }) => {
    const pops = [...document.querySelectorAll(".rowchip-pop")];
    const pop = pops.find((p) => p.dataset.rowchipPop === "collision");
    const tr = document.querySelector(`tr.row[data-key="${key}"]`);
    const diamond = tr?.querySelector("[data-collision-diamond]");
    const blocks = [...(pop?.querySelectorAll(".collision-block") || [])];
    // The card behind the diamond carries EVERY pair on the row; the ruled one is the block this section is about.
    const block = blocks.find((b) => b.dataset.collisionKey === ruledKey) || blocks[0];
    const text = (block?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      count: pops.length,
      kinds: pops.map((p) => p.dataset.rowchipPop),
      blocks: blocks.length,
      keys: blocks.map((b) => b.dataset.collisionKey),
      anchored: Boolean(pop) && pop._anchor === diamond,
      text,
      sides: [...(block?.querySelectorAll(".collision-side") || [])].map((s) => (s.textContent || "").replace(/\s+/g, " ").trim()),
      ruling: Boolean(block?.querySelector("[data-collision-pick], .collision-ruling, .collision-ruled")),
      resultExpanded: tr?.querySelector('[data-rowchip="result"]')?.getAttribute("aria-expanded"),
      collisionExpanded: diamond?.getAttribute("aria-expanded"),
      chevrons: diamond ? diamond.querySelectorAll(".rowchip-chev").length : -1,
    };
  }, { ruledKey: ruledPairKey, key: keyOfTree(ONE) });
  eq("exactly ONE card is open - the collision's", [pair.count, pair.kinds], [1, ["collision"]]);
  ok("…anchored to the row's diamond, the control the reader pressed", pair.anchored);
  eq("the result chip is collapsed again", pair.resultExpanded, "false");
  eq("the diamond is expanded", pair.collisionExpanded, "true");
  // EVERY pair on that worktree: this row carries two, and the card must list both - "the first pair" is the bug the
  // reader's brief names, so the count and the keys are both asserted.
  ok("the card lists BOTH of the row's pairs, not the first", pair.blocks === 2, `${pair.blocks} block(s)`);
  ok("…two DIFFERENT pair keys, so both are really there", new Set(pair.keys).size === 2 && pair.keys.every(Boolean), JSON.stringify(pair.keys));
  eq("the ruled pair's block names BOTH sides", pair.sides.length, 2);
  ok("…one of them this row, one of them chip-three", pair.sides.join(" ").includes("chip-one") && pair.sides.join(" ").includes("chip-three"), pair.sides.join(" || ").slice(0, 200));
  ok("…and it says the pair is already ruled", /ruled|goes first/i.test(pair.text), pair.text.slice(0, 160));
  eq("the diamond never wears the chips' chevron", pair.chevrons, 0);
  await page.screenshot({ path: path.join(shots, "row-chips-03-collision-expanded-1440x900.png") });

  // ---- 5b. it is a REAL control: keyboard reach, both activation keys, focus ring ---------------------------------
  section("5b. the diamond is keyboard complete: Tab, Space, Enter, Escape, and a focus ring at 3:1");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".rowchip-pop").length === 0, null, { timeout: 10_000 });
  // The walk starts where a keyboard reader's does: the control before it in the same line, then forward, so the caret
  // arrives by Tab and Chromium matches :focus-visible. A programmatic .focus() would not, which is the point.
  ok("the row's ▶ probe is where the walk starts", await page.evaluate((key) => {
    const lead = document.querySelector(`tr.row[data-key="${key}"] .btn-row-agent`);
    if (!lead) return false;
    lead.focus();
    return document.activeElement === lead;
  }, keyOfTree(ONE)));
  let reached = false;
  for (let i = 0; i < 10 && !reached; i += 1) {
    await page.keyboard.press("Tab");
    reached = await page.evaluate((key) => {
      const d = document.querySelector(`tr.row[data-key="${key}"] [data-collision-diamond]`);
      return Boolean(d) && document.activeElement === d;
    }, keyOfTree(ONE));
  }
  ok("Tab reaches the diamond, so it is in the row's tab order", reached);
  const ring = await page.evaluate((key) => {
    const d = document.querySelector(`tr.row[data-key="${key}"] [data-collision-diamond]`);
    if (!d) return null;
    const cs = getComputedStyle(d);
    // The row's own paint behind the ring: an outline at +2px sits OUTSIDE the control, so the walk starts at the
    // control's parent, not at the control's own background.
    let node = d.parentElement;
    let bg = "rgba(0, 0, 0, 0)";
    while (node && (bg === "rgba(0, 0, 0, 0)" || bg === "transparent")) {
      bg = getComputedStyle(node).backgroundColor;
      node = node.parentElement;
    }
    return { focusVisible: d.matches(":focus-visible"), width: parseFloat(cs.outlineWidth), style: cs.outlineStyle, colour: cs.outlineColor, offset: parseFloat(cs.outlineOffset), bg };
  }, keyOfTree(ONE));
  ok("the ring only draws for a keyboard focus", ring && ring.focusVisible, JSON.stringify(ring));
  ok("…and it is a real 2px outline, offset clear of the glyph", ring && ring.width >= 2 && ring.style !== "none" && ring.offset >= 2, JSON.stringify(ring));
  // 3:1 or better, measured, not asserted in a comment: the ring's own ink against the row's paint.
  const ringRatio = ring ? contrast(parseRgb(ring.colour), parseRgb(ring.bg)) : 0;
  console.log(`      focus ring ${ring?.colour} on ${ring?.bg}: ${ringRatio.toFixed(2)}:1`);
  ok("the focus ring clears 3:1 against the row", ringRatio >= 3, `${ringRatio.toFixed(2)}:1`);
  // SPACE: the first activation key. It opens the card, from the caret alone.
  await page.keyboard.press("Space");
  await page.waitForSelector('.rowchip-pop[data-rowchip-pop="collision"]', { timeout: 10_000 });
  ok("SPACE opens the pair card from the caret", (await page.evaluate(() => document.querySelectorAll('.rowchip-pop[data-rowchip-pop="collision"]').length)) === 1);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".rowchip-pop").length === 0, null, { timeout: 10_000 });
  ok("…and Escape hands the caret back to the diamond", (await page.evaluate((key) => document.activeElement === document.querySelector(`tr.row[data-key="${key}"] [data-collision-diamond]`), keyOfTree(ONE))));
  // ENTER: the second. A <button> gets both for free, which is why this is a button and not a decorated span.
  await page.keyboard.press("Enter");
  await page.waitForSelector('.rowchip-pop[data-rowchip-pop="collision"]', { timeout: 10_000 });
  ok("ENTER opens it too", (await page.evaluate(() => document.querySelectorAll('.rowchip-pop[data-rowchip-pop="collision"]').length)) === 1);
  // LEFT OPEN on purpose: the next section repaints the board under an open card, which is the whole point of it.

  // ---- 6. A REPAINT DOES NOT SLAM IT SHUT -------------------------------------------------------------------
  section("6. the page's own repaint leaves the open card open, on the row's NEW diamond");
  const before = await page.evaluate((key) => {
    const pop = document.querySelector(".rowchip-pop");
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="collision"]`);
    window.__chipNode = chip;
    // setAttribute answers undefined, so the MARK is read back rather than trusted to the call's return.
    if (chip) chip.setAttribute("data-gate-old", "1");
    return { chipMarked: chip ? chip.getAttribute("data-gate-old") : "", had: Boolean(pop) };
  }, keyOfTree(ONE));
  ok("the collision card is open before the repaint", before.had && before.chipMarked === "1", JSON.stringify(before));
  await page.evaluate(() => {
    // Exactly what a scan does: every row of the project is rebuilt, chip nodes and all.
    window.renderProjectRows("chip-proj");
  });
  await page.waitForFunction(() => !document.querySelector('[data-rowchip="collision"][data-gate-old]'), null, { timeout: 10_000 });
  const after = await page.evaluate((key) => {
    const pop = document.querySelector(".rowchip-pop");
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="collision"]`);
    return {
      open: Boolean(pop),
      kind: pop?.dataset.rowchipPop,
      anchorConnected: Boolean(pop?._anchor && pop._anchor.isConnected),
      anchorIsNewChip: pop?._anchor === chip,
      expanded: chip?.getAttribute("aria-expanded"),
      oldNodeGone: !document.querySelector("[data-gate-old]"),
      stored: localStorage.getItem("wm.openRowChips"),
      bodyHasPair: Boolean(pop?.querySelector(".collision-block")),
    };
  }, keyOfTree(ONE));
  ok("the repaint really replaced the chip node", after.oldNodeGone);
  ok("the card is STILL open after the repaint", after.open && after.kind === "collision", JSON.stringify(after));
  ok("…anchored to the row's NEW chip, with its body intact", after.anchorConnected && after.anchorIsNewChip && after.bodyHasPair, JSON.stringify({ connected: after.anchorConnected, isNew: after.anchorIsNewChip, body: after.bodyHasPair }));
  eq("…and the new chip is still marked expanded", after.expanded, "true");
  ok("…because the expansion is remembered per row and per card", /"collision\|chip-proj::.*chip-one-aaaa"/.test(after.stored || ""), after.stored);
  await page.screenshot({ path: path.join(shots, "row-chips-04-after-repaint-1440x900.png") });

  // ---- 7. Escape closes it and forgets it ------------------------------------------------------------------
  section("7. Escape closes the card, hands the caret back, and forgets the expansion");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".rowchip-pop").length === 0, null, { timeout: 10_000 });
  const closed = await page.evaluate((key) => ({
    pops: document.querySelectorAll(".rowchip-pop").length,
    expanded: document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="collision"]`)?.getAttribute("aria-expanded"),
    chevrons: document.querySelectorAll("[data-rowchip] .rowchip-chev").length,
    focused: document.activeElement?.getAttribute("data-rowchip") || document.activeElement?.tagName,
    stored: localStorage.getItem("wm.openRowChips"),
  }), keyOfTree(ONE));
  eq("the card is gone", closed.pops, 0);
  eq("its chip is collapsed, with no chevron", [closed.expanded, closed.chevrons], ["false", 0]);
  eq("the caret went back to the chip", closed.focused, "collision");
  ok("…and the remembered set no longer holds it", !/"collision\|/.test(closed.stored || ""), closed.stored);

  // ---- 8. a checked delivery says so in the collapsed chip ---------------------------------------------------
  section("8. a reviewed delivery reads 'reviewed' in the chip, not only in the card");
  const checked = await fetch(`${panel.base}/api/review`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "reviewed", path: TWO }) });
  const checkedBody = await checked.json().catch(() => null);
  ok("POST /api/review marked the second delivery reviewed", checked.status === 200 && checkedBody?.ok !== false, `${checked.status} ${JSON.stringify(checkedBody)}`);
  await page.reload({ waitUntil: "domcontentloaded" });
  await reachProject();
  await page.waitForFunction(
    (key) => {
      const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="result"]`);
      return Boolean(chip) && /reviewed/.test(chip.textContent || "");
    },
    keyOfTree(TWO),
    { timeout: 20_000 },
  );
  const reviewedChip = await page.evaluate((key) => {
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="result"]`);
    return { text: (chip?.textContent || "").replace(/\s+/g, " ").trim(), cls: chip?.className || "" };
  }, keyOfTree(TWO));
  ok("the checked row's chip says 'reviewed'", / reviewed$/.test(reviewedChip.text), reviewedChip.text);
  ok("…and wears the reviewed colour, not the awaiting one", /is-reviewed/.test(reviewedChip.cls) && !/is-awaiting/.test(reviewedChip.cls), reviewedChip.cls);
  ok("the unchecked row's chip still reads the clause and its age, with no 'reviewed'", !/reviewed/.test((labels[keyOfTree(ONE)] || {}).result || ""), (labels[keyOfTree(ONE)] || {}).result);

  // ---- 9. the expansion is remembered across a reload ---------------------------------------------------------
  section("9. a card the reader opened comes back open after a reload");
  await page.click(chipSel(ONE, "result"));
  await page.waitForSelector('.rowchip-pop[data-rowchip-pop="result"]', { timeout: 15_000 });
  const remembered = await page.evaluate((id) => {
    const stored = localStorage.getItem("wm.openRowChips") || "";
    return { stored, hasId: stored.includes(id) };
  }, `result|${keyOfTree(ONE)}`);
  ok("the press remembered the result card under its own row", remembered.hasId, remembered.stored);
  await page.reload({ waitUntil: "domcontentloaded" });
  await reachProject();
  await page.waitForSelector('.rowchip-pop[data-rowchip-pop="result"]', { timeout: 20_000 });
  const backOpen = await page.evaluate((key) => {
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="result"]`);
    const pop = document.querySelector('.rowchip-pop[data-rowchip-pop="result"]');
    return {
      expanded: chip?.getAttribute("aria-expanded"),
      chevron: Boolean(chip?.querySelector(".rowchip-chev")),
      open: Boolean(pop),
      anchored: Boolean(pop) && pop._anchor === chip,
      body: Boolean(pop?.querySelector(".review-block")),
      key: pop?.dataset.popKey || "",
    };
  }, keyOfTree(ONE));
  eq("…the chip is expanded again, with its chevron", [backOpen.expanded, backOpen.chevron], ["true", true]);
  ok("…and its card is back, on the row's own chip, with the paragraph in it", backOpen.open && backOpen.anchored && backOpen.body && backOpen.key === keyOfTree(ONE), JSON.stringify(backOpen));
  // The restored card is anchored to a chip with no caret in it - a repaint must not steal focus. Tab reaches the
  // chip, and Escape on the chip is its own dismissal, so that is the press a keyboard reader makes here.
  await page.evaluate((key) => {
    const chip = document.querySelector(`tr.row[data-key="${key}"] [data-rowchip="result"]`);
    if (chip) chip.focus();
  }, keyOfTree(ONE));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".rowchip-pop").length === 0, null, { timeout: 10_000 });

  // ---- 10. every pair resolved: the OUTLINED diamond, and the filled one on an open row -----------------------
  section("10. a row whose every pair is resolved wears the outlined diamond; an open row the filled accented one");
  const quietDiamond = await page.evaluate((key) => {
    const tr = document.querySelector(`tr.row[data-key="${key}"]`);
    const d = tr?.querySelector("[data-collision-diamond]");
    const box = d ? d.getBoundingClientRect() : null;
    return {
      text: (d?.textContent || "").trim(),
      aria: (d?.getAttribute("aria-label") || "").trim(),
      glyph: (d?.querySelector(".collision-diamond-glyph")?.textContent || "").trim(),
      cls: d?.className || "",
      colour: d ? getComputedStyle(d).color : "",
      border: d ? getComputedStyle(d).borderTopColor : "",
      diamonds: tr ? tr.querySelectorAll("[data-collision-diamond]").length : 0,
      box: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
      rowHeight: tr ? Math.round(tr.getBoundingClientRect().height * 10) / 10 : 0,
    };
  }, keyOfTree(THREE));
  ok("the fully resolved row draws ONE diamond, with no number in it", quietDiamond.diamonds === 1 && /^\u25c7$/.test(quietDiamond.text), JSON.stringify([quietDiamond.diamonds, quietDiamond.text]));
  ok("…its sentence still carries both numbers in words", /^1 collision, resolved/.test(quietDiamond.aria), quietDiamond.aria);
  ok("…in the QUIET state, never the open one", /is-resolved/.test(quietDiamond.cls) && !/is-open|is-waiting/.test(quietDiamond.cls), quietDiamond.cls);
  // Row 1170 moved the collision inks off violet onto the panel's danger reds: the resolved state keeps the quiet
  // warm grey #9a8f8c, the open pair #ff8f87 and a pair waiting on the reader #ffb4ae.
  eq("…drawn in the muted ink", quietDiamond.colour, "rgb(154, 143, 140)");
  ok("…so the state is in the SHAPE and the ink, not the ink alone", quietDiamond.glyph === "\u25c7" && quietDiamond.border === "rgb(44, 52, 55)", `${quietDiamond.glyph} ${quietDiamond.border}`);
  ok("…and it is still a 24x24 control", quietDiamond.box && quietDiamond.box.w >= 24 && quietDiamond.box.h >= 24, JSON.stringify(quietDiamond.box));
  const liveDiamond = await page.evaluate((key) => {
    const tr = document.querySelector(`tr.row[data-key="${key}"]`);
    const d = tr?.querySelector("[data-collision-diamond]");
    return {
      cls: d?.className || "",
      glyph: (d?.querySelector(".collision-diamond-glyph")?.textContent || "").trim(),
      colour: d ? getComputedStyle(d).color : "",
      rowHeight: tr ? Math.round(tr.getBoundingClientRect().height * 10) / 10 : 0,
    };
  }, keyOfTree(TWO));
  ok("a row with a pair still open keeps the FILLED diamond", /is-open|is-waiting/.test(liveDiamond.cls) && liveDiamond.glyph === "\u25c6", `${liveDiamond.cls} ${liveDiamond.glyph}`);
  // Two red inks, one meaning: the base red for a pair with the assistants, the brighter one for a pair waiting on the
  // reader. Both are the OPEN pair's; the muted #9a8f8c is the resolved one's alone.
  ok("…in a red ink, not the muted resolved one", ["rgb(255, 143, 135)", "rgb(255, 180, 174)"].includes(liveDiamond.colour), liveDiamond.colour);
  // NO REFLOW, both states: the two diamonds measure the same and neither row is taller than the other.
  ok("the two states are the SAME SIZE, so a state change does not shift the row", quietDiamond.box && Math.abs(quietDiamond.box.w - 24) <= 1 && Math.abs(quietDiamond.box.h - 24) <= 1, JSON.stringify(quietDiamond.box));
  ok("…and the resolved row is exactly as tall as the open one", Math.abs(quietDiamond.rowHeight - liveDiamond.rowHeight) <= 0.5, `${quietDiamond.rowHeight} vs ${liveDiamond.rowHeight}`);
  await page.screenshot({ path: path.join(shots, "row-chips-05-muted-diamond-1440x900.png") });

  // ---- 11. THE PROJECT HEADER: one proportional bar, and ONE attention chip ------------------------------------
  section("11. the project header: one proportional bar with the numbers in its hover, and ONE attention chip");
  const headerSel = (project) => `section.project[data-project="${project}"] [data-chips]`;
  // ONE PAGE TURN (row 1186): the strip as it is drawn and the rows it was drawn from come back together, and the
  // counts are computed in THIS process from those rows (tools/row-chips-read.mjs verdictCounts). A bar read in one turn
  // and a store read in the next are two different pages, and a check judging one against the other failed on a board
  // that had done nothing wrong.
  const header = async (project) => {
    const h = await page.evaluate(headerInPage, project);
    return { ...h, counts: verdictCounts(h.rows) };
  };

  // THE WAIT IS ON THE CLASSIFICATION, NOT ON A CLOCK (row 1264). A tree's verdict arrives in two steps: a fast read
  // that has not classified it (no verdict word, with `verdictStale` set) and the full read that does, and the full read
  // runs on the panel's own scan cadence, which a loaded machine stretches. This gate used to poll for a verdict STRING
  // for forty five seconds and then read the counts, so a tree still being classified was read as a settled one and
  // the count checks below were judged against a board that was still moving. The wait now asks the page for the state
  // those counts depend on - every row on the board, every row carrying a verdict, no row flagged stale - on the
  // browser's own animation frames; the timeout is only the bound at which the missing tree is named.
  //
  // AND THE FIXTURE ASKS FOR THE READ IT IS WAITING FOR (settleRows' nudge): a stale row's full read is due on the
  // scheduler's mid cadence, which on a loaded host can be minutes away. A measured run here had three of the four
  // fixture trees still reading "..." at this section while their reads landed at 14:04:08 and 14:04:21, about three
  // minutes after boot, so the fixture presses the panel's own per-row read (POST /api/refresh/row, what the reader's
  // Refresh does) for each tree still classifying and then keeps waiting on the page's state. The press starts the
  // read; it is not the answer, and a press that changes nothing still leaves the wait to run out and name the tree.
  const classifyPresses = [];
  const classified = await settleRows(page, {
    specs: [
      { name: "chip-proj", rows: 4 },
      { name: "chip-clean", rows: 2 },
    ],
    timeout: 180_000,
    nudge: async (rows) => {
      const said = [];
      for (const r of rows) {
        let status = "no answer";
        try {
          const res = await fetch(`${panel.base}/api/refresh/row`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ project: r.project, path: r.path }),
          });
          status = String(res.status);
        } catch (e) {
          status = `error ${String((e && e.message) || e).slice(0, 60)}`;
        }
        const line = `${r.project} ${path.basename(r.path)}: ${status}`;
        classifyPresses.push(line);
        said.push(line);
      }
      return said;
    },
  });
  const seen = await page.evaluate(verdictsInPage);
  console.log(`      verdicts: chip-proj ${JSON.stringify(seen.proj)} | chip-clean ${JSON.stringify(seen.clean)} | projects ${JSON.stringify(seen.projects)}`);
  if (classifyPresses.length) console.log(`      read presses: ${classifyPresses.join(", ")}`);
  ok("every fixture tree finished classifying before a count was read", classified.ok, `${classified.detail}${classifyPresses.length ? ` | read presses: ${classifyPresses.join(", ")}` : ""}`);
  const mixed = await header("chip-proj");
  ok("the header draws ONE tally bar, a role=img capsule, where four count capsules used to be", mixed.bar?.role === "img", JSON.stringify(mixed.bar?.box));
  ok("…and no 'N merged' / 'N no commits' / 'N unmerged' / 'N dirty' capsule is left on it", mixed.old.length === 0, JSON.stringify(mixed.old));
  ok("…nor a 'safe to remove' capsule: that count lives in the bar's sentence", !mixed.cells.some((c) => /safe to remove/i.test(c.text)), JSON.stringify(mixed.cells.map((c) => c.text)));
  // …AND NO "N RECLASSIFYING" CAPSULE (row 1159): the count is the bar's own pending share, so the word may not
  // appear on the strip at all - a chip that counts stale verdicts beside the bar is the defect this row removed.
  ok("…and no 'N reclassifying' capsule is left beside the bar", !mixed.cells.some((c) => /reclassifying|still classifying/i.test(c.text)), JSON.stringify(mixed.cells.map((c) => c.text)));
  ok("the tree count is still its own capsule, first in the strip", /^\d+ worktrees?$/.test(mixed.cells[0]?.text || ""), mixed.cells[0]?.text);
  // THE NUMBER IS A NUMBER OF WORKTREES (queue row 1457). It used to be `rows.length` - every row the chart draws - so
  // a turnover CONTAINER row (a branch with no worktree) and the orphan group were counted as trees: on ruleset-multi
  // the capsule read 24 where `git worktree list` named 14. The capsule's digits are now the page's own reading of its
  // own rows, and this reads BOTH in one turn: the capsule's text against wtWorktreeCount over state.rows.
  const countedRows = mixed.rows.filter((r) => !r.placeholder && !r.orphanGroup && !r.stale).length;
  ok(
    "…and its number is the project's worktree rows, never every row the chart draws",
    Boolean(mixed.trees) && mixed.cells[0]?.text === mixed.trees.label && mixed.trees.worktrees === countedRows,
    `capsule "${mixed.cells[0]?.text}" vs reading "${mixed.trees?.label}" over ${mixed.rows.length} rows, ${countedRows} of them worktrees`,
  );
  ok(
    "…and its title says what it counts, so a reader comparing it with the disk knows",
    /git worktree list reports for this project/.test(mixed.cells[0]?.title || ""),
    mixed.cells[0]?.title,
  );
  // THE CHART'S FOLD RIDES THAT CAPSULE'S SENTENCE, AND NOTHING ELSE SAYS IT (queue row 1388). A project whose chart
  // draws the top N used to grow a SECOND capsule reading "N more hidden" - the only chip in the strip that reported on
  // the CHART rather than on the project - and the reader asked for it to go. The strip is read with the fold actually
  // holding rows back (the page's own setting, put back the moment the strip is read), so "the chip is gone" and "the
  // fact is on the capsule that was already there" are both measured on a board where the fold is real.
  await page.evaluate(() => {
    state.settings = { ...(state.settings || {}), chartTopCount: 2 };
    refreshChips("chip-proj");
  });
  const folded = await header("chip-proj");
  const fold = folded.trees?.held ?? 0;
  ok("with its chart holding rows back, the project draws NO chip that reports on the chart", !folded.cells.some((c) => /more hidden/i.test(c.text)), JSON.stringify(folded.cells.map((c) => c.text)));
  ok("…and the fold under test is real: the chart is holding rows back", fold > 0, `${fold} held`);
  ok(
    "…the tree capsule's tooltip ends with that count and the rule, in the words the retired chip used",
    new RegExp(`; ${fold} worktrees? below the top 2 - newest activity first, then by name; the arrow at the bottom of the chart shows (it|them) in that same order$`).test(
      folded.cells[0]?.title || "",
    ),
    folded.cells[0]?.title,
  );
  ok(
    "…and its accessible name is that same sentence, on a role=img capsule, so a screen reader gets the count too",
    folded.cells[0]?.role === "img" && folded.cells[0]?.aria === folded.cells[0]?.title,
    JSON.stringify({ role: folded.cells[0]?.role, ariaIsTitle: folded.cells[0]?.aria === folded.cells[0]?.title }),
  );
  // A COLLAPSED PROJECT MAY NOT UNDER-REPORT ITS TREES, AND THE NUMBER ITSELF DOES NOT MOVE WITH THE FOLD: the capsule
  // still reads the project's worktree rows, so the 47-of-82 label the row left optional was declined and says so.
  ok("…the capsule's own number is unchanged by the fold", folded.cells[0]?.text === folded.trees?.label, `${folded.cells[0]?.text} vs ${folded.trees?.label}`);
  await page.locator(`${headerSel("chip-proj")}`).screenshot({ path: path.join(shots, "chips-14-fold-in-the-tree-capsule-1440.png") });
  await page.evaluate(() => {
    state.settings = { ...(state.settings || {}), chartTopCount: 10 };
    refreshChips("chip-proj");
  });
  const unfolded = await header("chip-proj");
  ok("…and asking the chart for everything takes the clause off the same capsule", !/below the top/.test(unfolded.cells[0]?.title || ""), unfolded.cells[0]?.title);
  // THE BAR CLOSES THE GROUP (row 1148): the reader asked for it all the way on the right, with the violet panels
  // chip to its left, so a chip to its right is the defect. Read as ORDER and as GEOMETRY, because a bar pushed
  // third passes every sentence/segment check below and still is not what was asked for.
  ok("the coloured bar is the strip's LAST element", mixed.barLast, JSON.stringify(mixed.order));
  ok("…and any violet panels chip draws to its LEFT, never past it", !mixed.order.includes("panels") || mixed.order.indexOf("panels") < mixed.order.length - 1, JSON.stringify(mixed.order));
  ok("…so no chip is drawn to its right", Boolean(mixed.bar) && mixed.bar.right >= mixed.beforeBarRight, JSON.stringify({ barRight: mixed.bar?.right, beforeBarRight: mixed.beforeBarRight }));
  // THE NUMBERS ARE THE PAGE'S OWN ROWS, read here from the same store the bar reads, IN THE SAME TURN as the bar (see
  // header()'s `counts`): the sentence is checked against the data rather than against itself, and a resync between two
  // reads cannot make it disagree with a bar that is right.
  const mixedCounts = mixed.counts;
  const mixedNumbers = `${mixedCounts.merged} merged, ${mixedCounts.noCommits} no commits, ${mixedCounts.unmerged} unmerged, ${mixedCounts.dirty} dirty, ${mixedCounts.pending} still classifying`;
  ok("the bar's accessible name carries the exact five counts, the pending share among them", mixed.bar?.aria.includes(mixedNumbers), `want "${mixedNumbers}" in "${mixed.bar?.aria}"`);
  ok("…and the safe-to-remove count, which used to be a capsule of its own", mixed.bar?.aria.includes(`${mixedCounts.removable} safe to remove`), mixed.bar?.aria);
  ok("the title repeats that sentence, so a pointer reader gets the numbers too", mixed.bar?.aria === mixed.bar?.title, JSON.stringify([mixed.bar?.title]));
  const nonZero = [["tal-merged", mixedCounts.merged], ["tal-nocommits", mixedCounts.noCommits], ["tal-unmerged", mixedCounts.unmerged], ["tal-dirty", mixedCounts.dirty], ["tal-pending", mixedCounts.pending]].filter(([, n]) => n > 0);
  eq("one segment per non-zero count, and none for a zero", mixed.bar?.segs.map((s) => s.cls.trim().split(/\s+/).pop()), nonZero.map(([cls]) => cls));
  ok("…each weighted by its count, so the widths are proportional", JSON.stringify(mixed.bar?.segs.map((s) => s.grow)) === JSON.stringify(nonZero.map(([, n]) => String(n))), JSON.stringify(mixed.bar?.segs.map((s) => s.grow)));
  ok("the widest count owns the widest segment", mixed.bar?.segs.every((s) => s.w >= 2), JSON.stringify(mixed.bar?.segs.map((s) => s.w)));
  // THE HOVER: a capsule cannot hold the sentence, so it hangs under the chip - and this is the capture of it.
  await page.hover(`${headerSel("chip-proj")} .chip.tally`);
  const barHover = await page.evaluate((sel) => {
    const bar = document.querySelector(`${sel} .chip.tally`);
    const h = bar?.querySelector(".chip-hover");
    const r = h?.getBoundingClientRect();
    return { display: h ? getComputedStyle(h).display : "", text: (h?.textContent || "").trim(), inside: Boolean(r) && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 };
  }, headerSel("chip-proj"));
  eq("the bar's hover opens its panel", [barHover.display, barHover.inside], ["block", true]);
  ok("…and the panel says how to read the bar, denominator and all", /each count's share of the \d+ counted rows?/.test(barHover.text) && /dirty tree is also counted under its verdict/.test(barHover.text), barHover.text);
  await page.screenshot({ path: path.join(shots, "chips-06-mixed-bar-hover-1440x900.png") });
  await page.mouse.move(4, 4);

  // A CLEAN BAR: the second fixture project is one merged, clean tree, so the bar has one green segment and nothing else.
  const clean = await header("chip-clean");
  ok("a project whose every tree is merged draws ONE green segment", clean.bar?.segs.length === 1 && /tal-merged/.test(clean.bar.segs[0].cls), JSON.stringify(clean.bar?.segs));
  ok("…with every exact number on its accessible name, zeros included", /^\d+ worktrees?: 1 merged, 0 no commits, 0 unmerged, 0 dirty, 0 still classifying - \d+ safe to remove$/.test(clean.bar?.aria || ""), clean.bar?.aria);
  ok("…and the segment fills its track, so a clean project reads green at a glance", clean.bar?.segs[0].w >= 55, `${clean.bar?.segs[0].w}px of a 64px track`);
  ok("…and it wears no attention chip at all: nothing there waits on a human", !clean.att, JSON.stringify(clean.att));
  // The capture is of the CLEAN row itself: chip-proj sits above it, so the pane is put on chip-clean first.
  await page.evaluate(() => {
    document.querySelector('section.project[data-project="chip-clean"]')?.scrollIntoView({ block: "center" });
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, "chips-07-clean-bar-1440x900.png") });
  await page.evaluate(() => {
    document.querySelector('section.project[data-project="chip-proj"]')?.scrollIntoView({ block: "start" });
  });
  await page.waitForTimeout(200);

  // THE ATTENTION CHIP: one button, only while a human is needed. The park is seeded on the page's own stores (a job
  // turn and the dock's approval record), which is where a real one arrives, and the chip is painted by the page's
  // own repaint path.
  await page.evaluate(() => {
    const row = [...state.rows.values()].find((r) => String(r.path || "").toLowerCase().endsWith("chip-one-aaaa"));
    const deadline = Date.now() + 600_000;
    state.jobs.set("gate-attn-turn", {
      id: "gate-attn-turn",
      thread: "gate-attn-thread",
      ownerPath: row.path,
      cwd: row.path,
      project: "chip-proj",
      status: "waiting_for_approval",
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      approval: { id: "ap-gate-1", requestId: "req-gate-1", command: "rm -rf build", deadline, choices: ["once", "deny"] },
    });
    state.approvals.set("ap-gate-1", { id: "ap-gate-1", thread: "gate-attn-thread", surface: "exec", command: "rm -rf build", deadline, choices: ["once", "deny"] });
    invalidatePanelMap();
    repaintAgentState();
  });
  await page.waitForSelector(`${headerSel("chip-proj")} .chip-attention`, { timeout: 10_000 }).catch(() => {});
  const waiting = await header("chip-proj");
  eq("a project with an agent parked on a permission request wears ONE attention button", waiting.att?.tag, "BUTTON");
  ok("…it says how many are waiting on you, and never '0'", (waiting.att?.text || "").startsWith("\u26a0 1 waiting on you"), waiting.att?.text);
  ok("…its accessible name names both counts and the surface its press opens", /^1 waiting on you in chip-proj: 1 agent parked on a permission request - press to open the approvals dock$/.test(waiting.att?.aria || ""), waiting.att?.aria);
  eq("the press is the page's data-jump pattern, carrying the project", waiting.att?.jump, "chip-proj");
  eq("…and the surface it will open, plus the card it will land on", [waiting.att?.surface, waiting.att?.approval], ["approvals", "ap-gate-1"]);
  await page.hover(`${headerSel("chip-proj")} .chip-attention`);
  const attHover = await page.evaluate((sel) => {
    const b = document.querySelector(`${sel} .chip-attention`);
    const h = b?.querySelector(".chip-hover");
    const r = h?.getBoundingClientRect();
    return { display: h ? getComputedStyle(h).display : "", text: (h?.textContent || "").trim(), inside: Boolean(r) && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 };
  }, headerSel("chip-proj"));
  eq("the waiting chip's hover opens too", [attHover.display, attHover.inside], ["block", true]);
  eq("…with the same sentence its accessible name carries", attHover.text, waiting.att?.aria);
  // A LATER CHIP PRESENT (row 1148): this is the row that used to draw the attention chip to the bar's right. It is
  // now panels, attention, then the bar - and the bar, which is the reader's landmark, still closes the strip.
  ok("with the attention chip present, the bar is STILL last - panels, attention, bar", waiting.barLast && waiting.order.slice(-3).join(",") === "panels,attention,bar", JSON.stringify(waiting.order));
  await page.screenshot({ path: path.join(shots, "chips-08-attention-hover-1440x900.png") });
  await page.locator(`${headerSel("chip-proj")}`).screenshot({ path: path.join(shots, "chips-11-bar-last-with-attention-1440.png") });

  // THE PRESS LANDS ON THE APPROVALS DOCK, unfolded, on the card it counted.
  await page.click(`${headerSel("chip-proj")} .chip-attention`);
  const landed = await page.evaluate(() => {
    const dock = document.getElementById("approvals");
    const card = document.querySelector('.approval[data-approval="ap-gate-1"]');
    const r = card?.getBoundingClientRect();
    return {
      dock: Boolean(dock),
      folded: dock ? dock.classList.contains("is-folded") : null,
      stored: localStorage.getItem("wtgui.approvalsFolded"),
      card: Boolean(card),
      askId: card?.dataset.askId || "",
      inView: Boolean(r) && r.top >= 0 && r.bottom <= window.innerHeight + 0.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5,
      foldedProjects: document.querySelectorAll('section.project[data-project="chip-proj"][class*="is-collapsed"]').length,
    };
  });
  ok("the press unfolds the approvals dock", landed.dock && landed.folded === false && landed.stored === "0", JSON.stringify(landed));
  ok("…and the card it counted is drawn and in view", landed.card && landed.inView, JSON.stringify({ card: landed.card, inView: landed.inView, askId: landed.askId }));
  ok("…without folding the project the chip sits in", landed.foldedProjects === 0, String(landed.foldedProjects));
  await page.screenshot({ path: path.join(shots, "chips-09-attention-lands-on-dock-1440x900.png") });

  // THE SAME ROW AT A NARROW PANE: the bar and the chip keep their place in the strip instead of collapsing to nothing.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.waitForTimeout(250);
  // The capture is of the ROW, so the row is put in the middle of the pane first: at 768 the New agent card fills the top.
  await page.evaluate(() => {
    document.querySelector('section.project[data-project="chip-proj"]')?.scrollIntoView({ block: "center" });
  });
  await page.waitForTimeout(250);
  const narrow = await header("chip-proj");
  ok("at 768 the tally bar is still drawn, at its own width", Boolean(narrow.bar) && narrow.bar.box.w >= 60 && narrow.bar.box.h >= 9, JSON.stringify(narrow.bar?.box));
  ok("…the attention chip is still there, and still a button", narrow.att?.tag === "BUTTON" && narrow.att.box.w >= 60, JSON.stringify(narrow.att?.box));
  ok("…both inside the pane, not clipped past its right edge", (narrow.bar?.box.l ?? 0) + (narrow.bar?.box.w ?? 0) <= 768 && (narrow.att?.box.l ?? 0) + (narrow.att?.box.w ?? 0) <= 768, JSON.stringify({ bar: narrow.bar?.box, att: narrow.att?.box }));
  ok("…and the strip still shows its first capsule whole", (narrow.cells[0]?.box.w ?? 0) >= 60, JSON.stringify(narrow.cells[0]?.box));
  // AT THE NARROW PANE the wrap is unchanged, and the bar is still the last element - the attention chip stays to its
  // left whatever line the strip wraps it onto (row 1148).
  ok("at 768 the bar is still the strip's LAST element, after the attention chip", narrow.barLast && narrow.order.slice(-3).join(",") === "panels,attention,bar", JSON.stringify(narrow.order));
  await page.screenshot({ path: path.join(shots, "chips-10-narrow-768x900.png") });
  await page.locator(`${headerSel("chip-proj")}`).screenshot({ path: path.join(shots, "chips-12-bar-last-narrow-768.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);

  // THE ROW THE READER DESCRIBED (row 1148): an agent card in the project (so the violet panels chip is drawn) with
  // nothing waiting on a human, so the strip ends worktrees, panels, BAR - panels immediately to the bar's left.
  await page.evaluate(() => {
    const turn = state.jobs.get("gate-attn-turn");
    if (turn) {
      turn.status = "running";
      delete turn.approval;
    }
    state.approvals.delete("ap-gate-1");
    invalidatePanelMap();
    repaintAgentState();
    renderApprovals();
  });
  await page.waitForTimeout(300);
  const settled = await header("chip-proj");
  ok("with the panels chip and nothing waiting, the bar is last with panels IMMEDIATELY to its left", settled.barLast && settled.order.slice(-2).join(",") === "panels,bar", JSON.stringify(settled.order));
  await page.locator(`${headerSel("chip-proj")}`).screenshot({ path: path.join(shots, "chips-13-bar-last-after-panels-1440.png") });

  // QUESTIONS ONLY: nothing is left of the approval, one open clarify card for the project, and the press lands on the
  // clarify history SCOPED to that project - the list is the very array the chip counted, not a text search that could
  // match a different project's question or miss a card whose words do not carry the name (row 1741: the number and
  // the list must never disagree). The search box is left EMPTY, because the filter here is the scope, not a query.
  await page.evaluate(() => {
    state.jobs.delete("gate-attn-turn");
    state.approvals.delete("ap-gate-1");
    invalidatePanelMap();
    clarifyHist.cards = {
      open: [{ requestId: "ch-gate-1", project: "chip-proj", thread: "gate-thread", question: "Which way does the export go?", state: "open" }],
      unplaced: [],
      at: Date.now(),
    };
    repaintAgentState();
    renderApprovals();
  });
  await page.waitForSelector(`${headerSel("chip-proj")} .chip-attention`, { timeout: 10_000 }).catch(() => {});
  const askOnly = await header("chip-proj");
  ok("a clarify question alone still earns the chip", (askOnly.att?.text || "").startsWith("\u26a0 1 waiting on you"), askOnly.att?.text);
  eq("…and the press is pointed at the other surface", askOnly.att?.surface, "clarify");
  ok("…which its sentence says, rather than promising a dock", /1 clarify question waiting for an answer - press to open the clarify history$/.test(askOnly.att?.aria || ""), askOnly.att?.aria);
  // THE CARD AND THE PRESS ARE ONE SYNCHRONOUS BLOCK. The page replaces `clarifyHist.cards` from the server whenever its
  // snapshot reads stale (public/core/liveness.js), so a fixture set one call earlier can be gone by the press - the
  // board's answer, not this section's, and the scope would then honestly draw zero. Setting the card, repainting and
  // pressing in one evaluate with no await between them leaves no turn for that read to land in, and the press is still
  // the chip's own click walking the page's delegated handler.
  const clarifyLanding = await page.evaluate((chipSel) => {
    state.jobs.delete("gate-attn-turn");
    state.approvals.delete("ap-gate-1");
    invalidatePanelMap();
    clarifyHist.cards = {
      open: [{ requestId: "ch-gate-1", project: "chip-proj", thread: "gate-thread", question: "Which way does the export go?", state: "open" }],
      late: [],
      unplaced: [],
      at: Date.now(),
    };
    repaintAgentState();
    renderApprovals();
    document.querySelector(chipSel)?.click();
    const btn = document.getElementById("btn-clarify");
    const box = document.querySelector("[data-ch-search]");
    const scopeLine = document.querySelector("[data-ch-scope]");
    const list = document.getElementById("ch-list");
    return {
      btnExpanded: btn?.getAttribute("aria-expanded") || "",
      // The popup's own element, whichever id the sheet gives it: the search box is inside it.
      popupUp: Boolean(box) && !box.closest("[hidden]"),
      search: box?.value ?? "",
      focused: document.activeElement === box,
      scope: clarifyHist.scope || "",
      scopeAttr: scopeLine?.getAttribute("data-ch-scope") || "",
      scopeRows: (clarifyHist.scopeRows || []).length,
      drained: (clarifyHist.scopeRows || []).filter((c) => String(c.project || "") !== "chip-proj").length,
      drawn: list ? list.querySelectorAll(".ch-card").length : -1,
      scopeLine: scopeLine?.textContent || "",
      counted: clarifyWaitingFor("chip-proj"),
    };
  }, `${headerSel("chip-proj")} .chip-attention`);
  ok("the press opens the clarify history", clarifyLanding.btnExpanded === "true" && clarifyLanding.popupUp, JSON.stringify(clarifyLanding));
  ok(
    "…scoped to the project, so the rows are the ones the chip counted",
    clarifyLanding.scope === "chip-proj" &&
      clarifyLanding.scopeAttr === "chip-proj" &&
      clarifyLanding.counted === 1 &&
      clarifyLanding.scopeRows === clarifyLanding.counted &&
      clarifyLanding.drained === 0,
    JSON.stringify({ scope: clarifyLanding.scope, attr: clarifyLanding.scopeAttr, counted: clarifyLanding.counted, rows: clarifyLanding.scopeRows, drained: clarifyLanding.drained }),
  );
  ok("…its list drawing that same array, one card for the one the chip counted", clarifyLanding.drawn === clarifyLanding.counted && clarifyLanding.drawn === 1, JSON.stringify({ drawn: clarifyLanding.drawn, counted: clarifyLanding.counted }));
  ok(
    "…and its line saying so, with the way back to the whole history",
    /chip-proj: 1 card waiting on you - exactly the set the header's chip counted/.test(clarifyLanding.scopeLine) && /show the whole history/.test(clarifyLanding.scopeLine),
    clarifyLanding.scopeLine,
  );
  eq("…and an EMPTY search box, because the filter is the scope and not a query over the store", clarifyLanding.search, "");
  ok("…and the caret in that box, where the reader's next word goes", clarifyLanding.focused, JSON.stringify(clarifyLanding));
  await page.evaluate(() => {
    if (typeof clarifyHistoryClose === "function") clarifyHistoryClose();
  });

  // ---- 16. A ROW STILL BEING CLASSIFIED IS THE BAR'S CLEAR SHARE, NOT A CHIP ------------------------------------
  section("16. a verdict still being computed is the bar's clear pending share, never an 'N reclassifying' chip");
  // THE PAGE'S OWN RESYNC IS HELD FOR THIS SECTION (row 1264, met on a loaded run), AND SO IS THE STREAM (row 1772).
  // The board can be replaced from the server by two doors, and only one of them asks anything. The 30 s anti-entropy
  // net asks `wtLive.shouldResync` (public/core/liveness.js, answered in public/board/second-hand.js tickAntiEntropy);
  // the stream does not - public/core/sse.js hands every frame straight to `applySnapshot` (public/settings.js), which
  // rebuilds `state.rows` from the server without consulting the net at all. This section mutates the page's rows to
  // draw a pending share and then reads the bar its repaint drew; a frame landing between the flip and a read puts the
  // tree back to MERGED and the bar this section built is gone. That is the shape the denominator check below failed
  // in (queue row 1772): measured on an idle box, a frame forced between the hollow pill's header read and its hover
  // read turned "…1 counted row, 1 still classifying" into "…1 counted row" - the denominator right, the bar right,
  // and the check red because it was judging one page turn against the next. Both doors are held here and handed back
  // after the section, and this check says the holds were really installed.
  const resyncHeld = await page.evaluate(() => {
    const live = globalThis.wtLive;
    if (!live || typeof live.shouldResync !== "function") return false;
    globalThis.__gateResync = live.shouldResync;
    live.shouldResync = () => false;
    globalThis.__gateApply = globalThis.applySnapshot;
    globalThis.applySnapshot = () => {};
    return live.shouldResync() === false && globalThis.applySnapshot !== globalThis.__gateApply;
  });
  ok("the page's background resync is held while this section draws its own pending share", resyncHeld);
  // THE DEFECT THIS ROW REMOVES, measured: a never-classified row used to fall through the unmerged predicate and paint
  // AMBER, and its count was a separate capsule beside the bar. The rows here are the page's OWN, given the two fields
  // lib/store.js writes together (`verdict: "\u2026"` and `verdictStale: true`) and repainted by the page's own
  // `repaintProjectChips`, so what is measured is the chip group the page really builds.
  // The flip and the rows its counts are drawn from are ONE page turn: a resync between a "before" read and the mutation
  // would judge the arithmetic against a page that had already changed underneath it. The rows come back as facts and
  // verdictCounts computes the counts, so the gate's own arithmetic is the one checked against the page.
  const flip = await page.evaluate(() => {
    const rows = [...state.rows.values()].filter((r) => r.project === "chip-proj");
    const before = rows.map((r) => ({
      path: r.path,
      verdict: String(r.verdict || ""),
      verdictStale: r.verdictStale === true,
      dirty: Boolean(r.dirty),
      untracked: Boolean(r.untracked),
      mergeable: Boolean(r.mergeable),
    }));
    const picked = rows.filter((r) => /chip-(one-aaaa|two-bbbb)$/i.test(String(r.path || "")));
    for (const r of picked) {
      r.verdict = "\u2026";
      r.verdictStale = true;
    }
    repaintProjectChips();
    return { flipped: picked.length, before, picked: picked.map((r) => String(r.path || "").toLowerCase()) };
  });
  const verdictCountsBefore = verdictCounts(flip.before);
  // HOW MUCH AMBER THE FLIP LEGITIMATELY TAKES WITH IT (queue row 1320). The fixture's trees carry their own unlanded
  // commits, so the two trees this section flips are THEMSELVES in the amber count before the flip - and a pending row
  // must be in no verdict count, which is what makes the bar's amber fall by exactly those rows and by nothing else.
  // The amount is read with the same verdictCounts the bar is judged with, over the rows the flip returned, so the
  // gate has one arithmetic rather than a hard-coded number that only fits one fixture shape.
  const pickedPaths = new Set(flip.picked || []);
  const flippedUnmerged = verdictCounts(flip.before.filter((r) => pickedPaths.has(String(r.path || "").toLowerCase()))).unmerged;
  const flipped = flip.flipped;
  eq("two of the project's trees were made pending, the way the store makes one", flipped, 2);
  // THE PRECONDITION THE ARITHMETIC RESTS ON, named (row 1264): a third tree still classifying at this instant moves the
  // counts by itself, so the two checks below would be judging a board that changed under them. The fixture waited for
  // every tree to be classified before this section, so this reads 0; if it does not, the failure says so here.
  ok("no tree of the project was still classifying when the two rows were flipped", verdictCountsBefore.pending === 0, JSON.stringify(verdictCountsBefore));
  const pendingHeader = await header("chip-proj");
  // The count comes from the SAME turn as the bar it is compared against (header()'s `counts`), so a page resync cannot
  // move the store out from under a sentence that is already drawn.
  const pendingCounts = pendingHeader.counts;
  const pendingNumbers = `${pendingCounts.merged} merged, ${pendingCounts.noCommits} no commits, ${pendingCounts.unmerged} unmerged, ${pendingCounts.dirty} dirty, ${pendingCounts.pending} still classifying`;
  // THE OLD BUG, named: both flipped rows read "\u2026", which matched NONE of the skip words, so `isUnmerged` swept them
  // into the amber count. They are in no verdict count now - the three fell by exactly the two rows - and unmerged does
  // not grow a single row for a tree nobody has classified.
  ok(
    "a never-classified row is in NO verdict count: the three counts fell by the two flipped rows",
    pendingCounts.merged + pendingCounts.noCommits + pendingCounts.unmerged === verdictCountsBefore.merged + verdictCountsBefore.noCommits + verdictCountsBefore.unmerged - 2 && pendingCounts.pending === 2,
    `${JSON.stringify(verdictCountsBefore)} -> ${JSON.stringify({ merged: pendingCounts.merged, noCommits: pendingCounts.noCommits, unmerged: pendingCounts.unmerged, pending: pendingCounts.pending })}`,
  );
  ok(
    "…so two trees reading \u2026 add nothing to the amber unmerged count",
    pendingCounts.unmerged === verdictCountsBefore.unmerged - flippedUnmerged,
    `unmerged ${verdictCountsBefore.unmerged} -> ${pendingCounts.unmerged} with ${pendingCounts.pending} pending, want ${verdictCountsBefore.unmerged - flippedUnmerged} (${flippedUnmerged} of the flipped rows read amber before the flip)`,
  );
  ok("the bar's accessible name carries the pending count where the removed chip's count used to be", pendingHeader.bar?.aria.includes(pendingNumbers), `want "${pendingNumbers}" in "${pendingHeader.bar?.aria}"`);
  ok("…and the title repeats it, so a pointer reader gets the count too", pendingHeader.bar?.aria === pendingHeader.bar?.title, pendingHeader.bar?.title);
  const pendingSegs = pendingHeader.bar?.segs || [];
  const lastSeg = pendingSegs[pendingSegs.length - 1];
  ok("the pending share is the bar's LAST segment, weighted by its count", /tal-pending/.test(lastSeg?.cls || "") && lastSeg?.grow === String(pendingCounts.pending), JSON.stringify(pendingSegs));
  ok("…and it is drawn at a real width, so a partly pending bar keeps its shape", Number(lastSeg?.w) >= 3, JSON.stringify(pendingSegs.map((s) => s.w)));

  // THE CARD SHOWS THROUGH THAT SHARE: nothing paints it, and the pixel inside it is the pixel beside the capsule.
  const clear = await page.evaluate((sel) => {
    const chip = document.querySelector(`${sel} .chip.tally`);
    const track = chip?.querySelector(".tally-track");
    const seg = track?.querySelector(".tal-pending");
    const t = track?.getBoundingClientRect();
    const s = seg?.getBoundingClientRect();
    const bg = (el) => (el ? getComputedStyle(el).backgroundColor : "");
    return { chipBg: bg(chip), trackBg: bg(track), segBg: bg(seg), track: t ? { x: t.x, y: t.y, w: t.width, h: t.height } : null, share: s ? { x: s.x, w: s.width } : null };
  }, headerSel("chip-proj"));
  eq("the pending share, its track and its chip paint nothing at all", [clear.chipBg, clear.trackBg, clear.segBg], ["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
  ok("…and the capsule still has its hairline outline, drawn over the bar", /inset/.test(pendingHeader.bar?.ring || "") && /1px/.test(pendingHeader.bar?.ring || ""), pendingHeader.bar?.ring);
  const clip = { x: Math.round(clear.track.x) - 4, y: Math.round(clear.track.y) - 2, width: Math.round(clear.track.w) + 8, height: Math.round(clear.track.h) + 4 };
  const shot = await page.screenshot({ clip });
  const png = openPng(shot);
  const sx = png.width / clip.width;
  const sy = png.height / clip.height;
  const px = (x, y) => png.pixel(Math.max(0, Math.min(png.width - 1, Math.round(x * sx))), Math.max(0, Math.min(png.height - 1, Math.round(y * sy))));
  const sharePixel = px(clear.share.x - clear.track.x + 4 + clear.share.w / 2, 2 + clear.track.h / 2);
  const besidePixel = px(1, 2 + clear.track.h / 2);
  ok("the pixel inside the pending share is the card's own pixel, so the card shows through it", near(sharePixel, besidePixel), `${rgb(sharePixel)} inside vs ${rgb(besidePixel)} beside`);
  ok("…and it is none of the inks the bar draws with, nor the dark trough it used to be", ![[63, 185, 80], [110, 118, 129], [210, 153, 34], [248, 81, 73], [27, 36, 48]].some((ink) => near(sharePixel, ink)), rgb(sharePixel));
  await page.screenshot({ path: path.join(shots, "chips-14-partly-pending-bar-1440x900.png") });

  // AN ALL-PENDING PROJECT IS A HOLLOW PILL: chip-clean's only counted tree is made pending, so the bar is one clear
  // share and no verdict ink at all - the shape that used to be no chip over the bar and nothing in it.
  const cleanFlipped = await page.evaluate(() => {
    const rows = [...state.rows.values()].filter((r) => r.project === "chip-clean");
    const picked = rows.filter((r) => /chip-done-dddd$/i.test(String(r.path || "")));
    for (const r of picked) {
      r.verdict = "\u2026";
      r.verdictStale = true;
    }
    repaintProjectChips();
    return picked.length;
  });
  eq("the clean project's counted tree was made pending", cleanFlipped, 1);
  // THE HOLD, MEASURED WITH A REAL FRAME (row 1772): the payload the panel itself serves is fed through the door the
  // stream uses, and the flipped row must still be the one this section made. A read-back of the assignment would say
  // only that the gate replaced a property; this says the replacement stops a frame, which is the frame that reds the
  // denominator check on a loaded box.
  const frameHeld = await page.evaluate(async () => {
    const pending = () => [...state.rows.values()].filter((r) => r.project === "chip-clean" && r.verdictStale === true).length;
    const before = pending();
    const res = await fetch("/api/state?shape=full");
    const snap = await res.json();
    globalThis.applySnapshot(snap && snap.data ? snap.data : snap);
    const after = pending();
    const done = [...state.rows.values()]
      .filter((r) => r.project === "chip-clean" && /chip-done-dddd$/i.test(String(r.path || "")))
      .map((r) => ({ verdict: String(r.verdict || ""), stale: r.verdictStale === true }));
    return { before, after, done, got: res.status };
  });
  ok(
    "…so a real snapshot frame cannot put the flipped rows back under the section",
    frameHeld.before === 1 && frameHeld.after === 1,
    JSON.stringify(frameHeld),
  );
  const hollow = await header("chip-clean");
  ok("an all-pending project draws ONE clear segment and no verdict ink", hollow.bar?.segs.length === 1 && /tal-pending/.test(hollow.bar.segs[0].cls), JSON.stringify(hollow.bar?.segs));
  ok("…weighted to fill the capsule, so the pill keeps its width", Number(hollow.bar?.segs[0]?.w) >= 55, `${hollow.bar?.segs[0]?.w}px`);
  ok("…its cut is still a capsule outline, not nothing", /inset/.test(hollow.bar?.ring || ""), hollow.bar?.ring);
  ok("…and its accessible name says the count the removed chip used to", /, 1 still classifying - /.test(hollow.bar?.aria || ""), hollow.bar?.aria);
  await page.hover(`${headerSel("chip-clean")} .chip.tally`);
  const hollowHover = await page.evaluate((sel) => {
    const bar = document.querySelector(`${sel} .chip.tally`);
    const h = bar?.querySelector(".chip-hover");
    const r = h?.getBoundingClientRect();
    return { display: h ? getComputedStyle(h).display : "", text: (h?.textContent || "").trim(), inside: Boolean(r) && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5 };
  }, headerSel("chip-clean"));
  eq("…its hover opens on a hollow pill", [hollowHover.display, hollowHover.inside], ["block", true]);
  ok("…and states the denominator with the pending count inside it", /each count's share of the 1 counted row, 1 still classifying/.test(hollowHover.text), hollowHover.text);
  ok("…where the removed chip's words went: a pending row is its own share, not a verdict", /pending row is its own share rather than any verdict/.test(hollowHover.text), hollowHover.text);
  await page.screenshot({ path: path.join(shots, "chips-15-hollow-pill-hover-1440x900.png") });
  await page.locator(`${headerSel("chip-clean")}`).screenshot({ path: path.join(shots, "chips-16-hollow-pill-1440.png") });
  await page.mouse.move(4, 4);

  // BOTH HOLDS ARE HANDED BACK, so the rest of the page's life (and a later section) keeps the page's own resync and
  // its own snapshot apply.
  const resyncBack = await page.evaluate(() => {
    const live = globalThis.wtLive;
    if (!live || typeof globalThis.__gateResync !== "function") return false;
    live.shouldResync = globalThis.__gateResync;
    delete globalThis.__gateResync;
    const applyBack = typeof globalThis.__gateApply === "function";
    if (applyBack) globalThis.applySnapshot = globalThis.__gateApply;
    delete globalThis.__gateApply;
    return typeof live.shouldResync === "function" && applyBack;
  });
  ok("…and the page's resync and its snapshot apply are back after the section", resyncBack);

  eq("no page error was raised while driving the board", pageErrors.length, 0, pageErrors.slice(0, 3).join(" | "));
  return { checks, failures, shots };
});

console.log(`\n-- ${result.checks} checks, ${result.failures} failed`);
console.log(`      screenshots: ${result.shots}`);
process.exit(result.failures === 0 ? 0 : 1);
