// CANDIDATE WAVES FOR A ROW THAT CARRIES NONE: the ranking behind the no wave chip and the file time offer.
//
// The queue knows a row is loose (its `waveId` is absent) and the wave store knows which waves are open; nothing
// joined them, so a row that plainly belongs in a wave was filed into no wave and stayed there. This module is that
// join, and it is a READ in the strict sense: it ranks candidates and writes nothing. A suggestion is offered, never
// applied - the add door stores exactly the `waveId` the caller sent, and the only write that moves a row onto a
// wave is the queue's own edit door, pressed by a person or sent by an assistant.
//
// THREE FACTS RANK A CANDIDATE, in this order of weight:
//
//   the PROJECT   the row's project name against the projects the wave already touches - the trees its initiative
//                 holds, and the projects of its member rows. A known, different project EXCLUDES the wave: the offer
//                 is "the candidate waves for that project", and a wave in another repository is not one.
//   the FILES     the row's claimed paths against the wave's own paths: the files its members claim, and the
//                 artefacts its `file-exists` gates name (lib/waves.js `waveFileExistsPaths`).
//   the TITLE     the words the row's title and the wave's title (and its initiative's title) share. Stopwords and
//                 two-letter words are dropped, because "the" matching every wave is not a match.
//
// RECENCY breaks ties, never an argument: a wave authored this week outranks one from last quarter at the same
// score, because the reader's attention is where the work started.
//
// NOTHING MATCHING IS AN ANSWER, not an empty list to puzzle over: `said` carries the sentence that says so, naming
// what was looked at, and the row files exactly as it was. A panel with no wave store says that instead of claiming
// no wave matches.
//
// WHERE IT IS READ: lib/assistant/queue-ops.js, from the add door's answer (the offer at file time) and from the
// queue's suggest route (the no wave chip). Both hand in the same stores the panel reads everywhere else, so the
// offer and the chip cannot rank a row two different ways.
import { deriveWaveState, waveFileExistsPaths } from "./waves.js";

// How many waves one offer carries. A picker is read at a glance, and a ranked list of five is enough to recognise
// the right one; the Initiatives tab is the whole map for anything past it.
export const SUGGEST_LIMIT = 5;

// The words that carry no subject in a title. Deliberately small: a stopword list that grew into a language model
// would start dropping the nouns a reader actually filed the row by.
const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "into", "onto", "that", "this", "these", "those", "then", "than", "when",
  "where", "which", "while", "what", "who", "why", "how", "its", "it's", "all", "any", "each", "every", "one", "two",
  "not", "but", "are", "was", "were", "been", "being", "have", "has", "had", "does", "did", "doing", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "our", "your", "their", "his", "her", "they", "them",
  "you", "she", "him", "use", "using", "via", "per", "new", "now", "out", "off", "own", "same", "so", "too", "very",
  "just", "only", "also", "more", "most", "some", "such", "there", "here", "about", "over", "under", "after", "before",
]);

// The two weights that are arguments rather than taste: a project is why a wave is a candidate at all, and one shared
// file is worth more than two shared title words (a file is a claim, a word is a hint).
const W_PROJECT = 40;
const W_FILE = 25;
const W_FILE_EXTRA = 5;
const W_FILE_MAX = 40;
const W_WORD = 10;
const W_WORD_MAX = 30;
const W_INIT_WORD = 4;
const W_INIT_WORD_MAX = 12;
const W_TIE = 4;

const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const clipText = (v, n) => {
  const s = text(v);
  return s.length > n ? `${s.slice(0, Math.max(0, n - 1))}…` : s;
};
const normPath = (p) => String(p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");

/** The directory name a tree path belongs to: everything before `/.worktrees/`, else the path's own leaf. */
export function projectNameOfPath(raw) {
  const tree = normPath(raw);
  if (!tree) return "";
  const leaf = (v) => v.split("/").filter(Boolean).pop() || "";
  const at = tree.toLowerCase().indexOf("/.worktrees/");
  if (at > 0) return leaf(tree.slice(0, at));
  return leaf(tree);
}

/** The project a row is about: its own name, else the tree it names, else the trees its agents ran in. */
export function projectOfTask(task) {
  const own = projectNameOfPath(task?.project);
  if (own) return own;
  const fromTree = projectNameOfPath(task?.worktree);
  if (fromTree) return fromTree;
  const trees = task?.threadTrees && typeof task.threadTrees === "object" && !Array.isArray(task.threadTrees) ? task.threadTrees : {};
  for (const rec of Object.values(trees)) {
    const found = projectNameOfPath(rec && typeof rec === "object" ? rec.path : rec);
    if (found) return found;
  }
  return "";
}

/** The words a title is matched by: lowercased, split on anything that is not a letter or digit, stopwords dropped. */
export function titleWords(raw) {
  const out = [];
  const seen = new Set();
  for (const word of String(raw ?? "").toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length < 3 || STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out;
}

// One path equals another when they are the same path, or when one is the other with a leading directory on it. The
// second half is what makes `lib/waves.js` on a card match `lib/waves.js` in a gate, and `waves.js` match both.
function sameFile(a, b) {
  const x = normPath(a).toLowerCase();
  const y = normPath(b).toLowerCase();
  if (!x || !y) return false;
  if (x === y) return true;
  return x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

const filesOf = (task) => (Array.isArray(task?.files) ? task.files.map(normPath).filter(Boolean) : []);

function fileHits(want, have) {
  const hits = new Set();
  for (const mine of want) for (const theirs of have) if (sameFile(mine, theirs)) hits.add(mine.toLowerCase());
  return hits.size;
}

function recencyOf(at, now) {
  const ms = Date.parse(String(at || ""));
  if (!Number.isFinite(ms)) return 0;
  const days = Math.max(0, (now - ms) / 86_400_000);
  if (days <= 7) return W_TIE;
  if (days <= 30) return 3;
  if (days <= 90) return 1;
  return 0;
}

// A wave's own paths: what its members claim, and the artefacts its gates read. Both are the wave's record of the
// files it is about, so a row that touches one is about the same work.
function waveFiles(wave, members) {
  const out = [];
  for (const member of members) out.push(...filesOf(member));
  for (const p of waveFileExistsPaths([wave])) out.push(normPath(p));
  return out.filter(Boolean);
}

function waveProjects(initiativeTrees = [], members = []) {
  const out = new Set();
  for (const rec of initiativeTrees) {
    const name = projectNameOfPath(rec && typeof rec === "object" ? rec.path : rec);
    if (name) out.add(name);
  }
  for (const member of members) {
    const name = projectOfTask(member);
    if (name) out.add(name);
  }
  return out;
}

/**
 * Rank the open waves (and the initiatives behind them) a row could join.
 *
 * `waves` is the wave store (lib/waves.js `Waves`, or a stub with `wavesFor`), `initiatives` the map (lib/initiatives.js
 * `Initiatives`, or a stub with `initiativeList` and `treesFor`), and `tasks` every queue row the panel can see - the
 * wave's members are those rows whose own `waveId` names it, exactly as the wave lane reads them.
 */
export function suggestWaves({ task = null, waves = null, initiatives = null, tasks = [], limit = SUGGEST_LIMIT, now = Date.now() } = {}) {
  const row = task && typeof task === "object" ? task : {};
  const allTasks = Array.isArray(tasks) ? tasks : [];
  const membersByWave = new Map();
  for (const t of allTasks) {
    const id = text(t?.waveId);
    if (!id) continue;
    if (!membersByWave.has(id)) membersByWave.set(id, []);
    membersByWave.get(id).push(t);
  }
  const wantProject = projectOfTask(row);
  const wantFiles = filesOf(row);
  const wantWords = titleWords(row?.title);
  const waveList = waves && typeof waves.wavesFor === "function" ? waves : null;
  const initList = initiatives && typeof initiatives.initiativeList === "function" ? initiatives.initiativeList() : [];
  const candidates = [];
  const emptyInitiatives = [];
  const said = [];

  if (!waveList) {
    return {
      ok: true,
      task: { id: row.id ?? null, title: text(row.title), project: wantProject, files: wantFiles },
      waves: [],
      initiatives: [],
      said: "this panel has no wave store wired in, so no candidate wave can be read - the row files exactly as it is",
    };
  }
  if (!initList.length) {
    return {
      ok: true,
      task: { id: row.id ?? null, title: text(row.title), project: wantProject, files: wantFiles },
      waves: [],
      initiatives: [],
      said: "the board holds no initiative, so there is no wave to offer - the row files exactly as it is, and a wave is authored in the Initiatives tab",
    };
  }

  for (const init of initList) {
    const initiativeId = text(init?.id);
    if (!initiativeId) continue;
    const initiativeTitle = text(init?.title);
    const trees = typeof initiatives.treesFor === "function" ? initiatives.treesFor(initiativeId) : [];
    const records = waveList.wavesFor(initiativeId) || [];
    for (const wave of Array.isArray(records) ? records : []) {
      const waveId = text(wave?.id);
      if (!waveId) continue;
      const members = membersByWave.get(waveId) || [];
      // ONLY AN OPEN WAVE IS A CANDIDATE. The state is folded from the members alone (no live evidence read): a wave
      // whose every member is done, or whose exit gate a person abandoned, is work that has closed, and offering it
      // would be offering to file new work into a finished plan.
      const state = deriveWaveState({ wave, members }).state;
      if (state === "done" || state === "abandoned") continue;
      const projects = waveProjects(trees, members);
      const waveTitle = text(wave?.title);
      const words = new Set(titleWords(waveTitle));
      const initWords = new Set(titleWords(initiativeTitle));
      const shared = wantWords.filter((w) => words.has(w));
      const sharedInit = wantWords.filter((w) => !words.has(w) && initWords.has(w));
      const hits = fileHits(wantFiles, waveFiles(wave, members));
      const projectMatch = Boolean(wantProject) && projects.has(wantProject);
      // A KNOWN, DIFFERENT PROJECT IS A NO, not a low rank: the offer is the waves for THIS row's project, and a wave
      // that only ever touched another repository is a different piece of work. A wave that names no project at all
      // stays (a fresh wave whose initiative has no tree yet), because there the panel cannot tell.
      if (wantProject && projects.size && !projectMatch) continue;
      const why = [];
      let score = 0;
      if (projectMatch) {
        score += W_PROJECT;
        why.push(`same project (${wantProject})`);
      }
      if (hits) {
        score += Math.min(W_FILE_MAX, W_FILE + (hits - 1) * W_FILE_EXTRA);
        why.push(`${hits} shared file${hits === 1 ? "" : "s"}`);
      }
      if (shared.length) {
        score += Math.min(W_WORD_MAX, shared.length * W_WORD);
        why.push(`title words: ${shared.join(", ")}`);
      }
      if (sharedInit.length) {
        score += Math.min(W_INIT_WORD_MAX, sharedInit.length * W_INIT_WORD);
        why.push(`initiative title words: ${sharedInit.join(", ")}`);
      }
      // A wave in the row's project is a candidate even when nothing else matches: the project IS the match.
      if (score <= 0) continue;
      score += recencyOf(wave?.at, now);
      candidates.push({
        waveId,
        initiativeId,
        initiativeTitle,
        title: waveTitle,
        position: Number(wave?.position) > 0 ? Number(wave.position) : null,
        state,
        score,
        why: why.length ? why.join("; ") : "a recent wave",
      });
    }
    // AN INITIATIVE THAT HOLDS THE PROJECT AND HAS NO OPEN WAVE is still an answer: it is where a wave for this work
    // would be authored, and naming it saves the reader opening the tab to find out. It rides the answer's
    // `initiatives` list (ranked under every initiative that has a wave) and the plain sentence when nothing else
    // matched - it is never a wave, and nothing here creates one.
    if (wantProject && trees.some((rec) => projectNameOfPath(rec && typeof rec === "object" ? rec.path : rec) === wantProject)) {
      const open = candidates.filter((c) => c.initiativeId === initiativeId);
      if (!open.length) {
        said.push(`${initiativeTitle || initiativeId} holds ${wantProject} but has no open wave`);
        emptyInitiatives.push({
          id: initiativeId,
          title: initiativeTitle,
          score: 1,
          waves: 0,
          why: `holds ${wantProject} and has no open wave - a new wave would be authored there`,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || (a.position ?? 999) - (b.position ?? 999) || a.title.localeCompare(b.title));
  const top = candidates.slice(0, Math.max(1, Math.min(20, Number(limit) || SUGGEST_LIMIT)));
  const byInitiative = new Map();
  for (const c of candidates) {
    const prev = byInitiative.get(c.initiativeId);
    if (!prev || c.score > prev.score) byInitiative.set(c.initiativeId, c);
  }
  const initiativesOut = [
    ...[...byInitiative.values()].map((c) => ({
      id: c.initiativeId,
      title: c.initiativeTitle,
      score: c.score,
      waves: candidates.filter((x) => x.initiativeId === c.initiativeId).length,
      why: c.why,
    })),
    ...emptyInitiatives,
  ]
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, Math.max(1, Math.min(20, Number(limit) || SUGGEST_LIMIT)));
  const sentence = top.length
    ? null
    : [
        `no open wave matches this row${wantProject ? ` in ${wantProject}` : ""}`,
        `matched on its project (${wantProject || "none named"}), ${wantFiles.length ? `its files (${wantFiles.slice(0, 3).join(", ")})` : "its files (none named)"} and its title words (${wantWords.slice(0, 5).join(", ") || "none"})`,
        said.length ? said.join("; ") : "",
        "the row files exactly as it is, and a wave is authored in the Initiatives tab",
      ]
        .filter(Boolean)
        .join(" - ")
        .replace(/ - the row files/, ", and the row files");

  return {
    ok: true,
    task: { id: row.id ?? null, title: clipText(row.title, 90), project: wantProject, files: wantFiles },
    waves: top,
    initiatives: initiativesOut,
    said: sentence,
  };
}
