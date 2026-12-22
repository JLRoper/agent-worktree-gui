// tools/measure-turnover-bar.mjs - how many characters a project's turnover bar PRINTS, before and after the gone
// branches moved into a folded table (queue row 1383).
//
//   node tools/measure-turnover-bar.mjs --state <state.json> --read <project-turnover.json> --project <name>
//   node tools/measure-turnover-bar.mjs ... --source <board-scaffold.js> --gone sweep
//
// WHY IT IS A TOOL AND NOT A PICTURE. The defect was 63,059 characters in one bar, 29,088 of them 100 sentences that
// each named the same gone branch twice. A screenshot shows the bar is long; it does not show WHICH text grows with
// the number of gone branches. This renders the bar's own markup (the section is sliced out of the page file and run
// with stubs, the same way test/cleanup-chip.test.js runs the cleanup chip), strips the tags, and counts the text a
// reader would read. `--gone sweep` repeats that at several counts, which is the invariant: the FOLDED bar's text is
// the same at 100 gone as at 400, and the OPEN table costs exactly one row per branch.
//
// The numbers are only comparable against the same data: pass the same --state/--read files to both sources. The
// "before" side is `git show <base>:public/board-scaffold.js > old.js`, never a hand-written copy.
import { readFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback = "") => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const ROOT = path.resolve(import.meta.dirname, "..");
const source = path.resolve(arg("source", path.join(ROOT, "public", "board-scaffold.js")));
const project = arg("project", "agent-worktree-gui");
const stateFile = arg("state", path.join(ROOT, "data", "state.json"));
const readFile = arg("read", "");
const goneArg = arg("gone", "live");

// ---- the page's own section, sliced the way every board test slices it --------------------------------------------
const src = readFileSync(source, "utf8");
function sliceTurnover(sourceText) {
  const beginAt = sourceText.indexOf("// ---- a project's turnover branch:");
  if (beginAt < 0) throw new Error("missing the turnover region in " + source);
  const bodyStart = sourceText.indexOf("\n", beginAt) + 1;
  // An end marker when the file has one (this release adds it); the next section's marker when it does not.
  const endMark = sourceText.indexOf("// ---- end a project's turnover branch", bodyStart);
  const nextMark = sourceText.indexOf("\n// ---- the gate chip", bodyStart);
  const end = endMark >= 0 ? endMark : nextMark;
  if (end < 0) throw new Error("missing the end of the turnover region in " + source);
  return sourceText.slice(bodyStart, end);
}

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The stubs are the page the section runs in: the project map, the bar stack, and nothing that writes.
function harness() {
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    sliceTurnover(src) +
      "\nreturn { turnoverBarHtml, turnoverLine, turnoverListing, turnoverAbsentList, turnoverEntries, turnoverGoneHtml: typeof turnoverGoneTableHtml === 'function' ? turnoverGoneTableHtml : null, turnoverGone: typeof turnoverGoneProjects === 'object' ? turnoverGoneProjects : null };",
  );
  const api = factory(
    state,
    esc,
    { querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
    { escape: (s) => String(s ?? "") },
    async () => ({ ok: true, status: 200, json: async () => ({}) }),
    (name) => state.bars.get(name) || [],
    (name, kind) => {
      const list = state.bars.get(name) || [];
      state.bars.set(name, [...list.filter((k) => k !== kind), kind]);
    },
    () => {},
    () => {},
    () => {},
    () => null,
    () => {},
  );
  return { state, ...api };
}

// THE TEXT A READER READS: the tags gone, the entities decoded, the way `node.textContent` answers.
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };
function textOf(html) {
  return String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m] || m)
    .replace(/\s+/g, " ")
    .trim();
}

const stateData = JSON.parse(readFileSync(stateFile, "utf8"));
const projectRow = (stateData.projects || []).find((p) => p.name === project);
if (!projectRow) throw new Error(`no project ${project} in ${stateFile}`);
const raw = readFile
  ? (JSON.parse(readFileSync(readFile, "utf8")).turnoverBranches || [])
  : (projectRow.turnoverBranches || []).map((e) => ({ ...e }));

// A GONE BRANCH'S FACTS for the sweep: equal-length names so a row's cost is exactly one row, and one of each verdict
// so the words a row spends are the words the table really spends.
const VERDICTS = ["dropped", "no-tip", "carried", "shared"];
function syntheticAbsent(n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const verdict = VERDICTS[i % VERDICTS.length];
    out.push({
      branch: `gone-${String(i).padStart(4, "0")}`,
      key: null,
      sha: verdict === "no-tip" ? null : "abcdef1" + String(i).padStart(4, "0") + "0".repeat(29),
      at: "2026-12-18T04:11:45.563Z",
      verdict,
      ...(verdict === "carried" ? { carrier: "keep-0000" } : {}),
      ...(verdict === "shared" ? { carriers: ["keep-0000", "keep-0001"] } : {}),
    });
  }
  return out;
}

// One render: the project's offered branches, the absent rows asked for, and the bar's raw list (the editor's rows).
function measure(absent, { open }) {
  const h = harness();
  const offered = (projectRow.turnoverBranches || []).filter((e) => e.state !== "absent");
  h.state.projects.set(project, { ...projectRow, turnoverBranches: offered, turnoverAbsent: absent });
  h.state.bars.set(project, ["turnover"]);
  if (h.turnoverGone) {
    h.turnoverGone.clear();
    if (open) h.turnoverGone.add(project);
  }
  h.state.turnoverBar = {
    project,
    busy: false,
    error: false,
    line: h.turnoverLine(project),
    entries: [...offered, ...absent.map((row) => ({ branch: row.branch, key: row.key }))],
  };
  const html = h.turnoverBarHtml(project);
  return { html, text: textOf(html) };
}

const liveAbsent = Array.isArray(projectRow.turnoverAbsent) ? projectRow.turnoverAbsent : [];
const canFold = typeof harness().turnoverGoneHtml === "function";

function row(label, absent) {
  const folded = measure(absent, { open: false });
  const open = canFold ? measure(absent, { open: true }) : folded;
  return {
    label,
    gone: absent.length,
    folded: folded.text.length,
    open: open.text.length,
    perGone: absent.length ? Number(((open.text.length - folded.text.length) / absent.length).toFixed(2)) : 0,
    html: folded.html.length,
  };
}

if (goneArg === "sweep") {
  const out = [10, 25, 50, 100, 200, 400].map((n) => row(`synthetic ${n} gone`, syntheticAbsent(n)));
  console.log(JSON.stringify({ source, project, canFold, rows: out }, null, 2));
} else {
  const out = [row(`live ${liveAbsent.length} gone`, liveAbsent)];
  if (canFold) {
    out.push(row(`live ${liveAbsent.length} gone, first 50 only`, liveAbsent.slice(0, 50)));
    out.push(row("live, 0 gone", []));
  }
  console.log(JSON.stringify({ source, project, canFold, rows: out }, null, 2));
  if (has("text")) {
    console.log("\n---- folded ----\n" + measure(liveAbsent, { open: false }).text);
    if (canFold) console.log("\n---- open ----\n" + measure(liveAbsent, { open: true }).text);
  }
}
