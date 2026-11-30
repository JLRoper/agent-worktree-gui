// What a tree is called in the half-minute before anything has happened in it.
//
// A tree is cut before there is any work to name it after, so the panel has only the task in hand: it took the
// prompt, folded it to a slug and cut at 24 characters. That lands mid-word, and the rename that follows cut at
// 40 and landed mid-word too, so one job could be spelled twice and neither spelling joined to the other.
// Measured on this board: `convert-all-seven-built-efe600` was the cut, `convert-built-in-ladder-pipelines-to-pdl-f76189`
// the rename, and they were two trees for one job that read as two unrelated jobs in the one list that shows them.
//
// The rule here is the one a reader uses: name the tree after the TASK TITLE (the first sentence of what was
// asked, which is the line a person would write on a card), and cut it on word boundaries instead of inside a
// word. A name may be longer than 24 characters - it is a directory name, not a chip - but it stays short enough
// to read and every word in it is whole.
//
// ASCII only: a branch name is compared, matched and spelled by git, by the page and by the worker's own report,
// so nothing here may depend on a character that another reader normalises differently.
export const TREE_SLUG_MAX = 40;

// ---- THE PHRASE: the one name a reader gives a tree -------------------------------------------------------------
//
// A tree's name used to be derived from whatever prose the cut was handed, so every tree cut from a brief that
// opened "Row #785 - read its full detail" was named `row-785-read-its-full-detail`, and its turnover branch read
// `20261129_2152_TASK-785_row-785-read-its-full-de` - a name that says nothing about the work to anyone outside
// one assistant's queue. The reader's decision of 2026-11-30: the cut supplies a PHRASE (`SPAWN AS <phrase>`),
// and everything that names that tree - the directory, the branch, the turnover container, the children of the
// turnover - carries it.
//
// THE SHAPE IS ONE CAMELCASE TOKEN: a lower-case first letter, then letters and digits only, at most 40 characters.
// It is deliberately narrower than a slug: no separators to argue about, no case to normalise, nothing a Windows
// path, a git branch and a `grep -E` can disagree about. PHRASE_SOURCE is the shape as a PORTABLE ERE, because the
// branch-name gate compiles it (lib/push-permissions.js) AND the pre-push hook greps it, and a second copy of the
// shape is how those two halves come to disagree about which branch is named well enough to publish.
export const PHRASE_MAX = 40;
export const PHRASE_SOURCE = `[a-z][A-Za-z0-9]{0,${PHRASE_MAX - 1}}`;
const PHRASE_RE = new RegExp(`^${PHRASE_SOURCE}$`);

/** The shape in the reader's words, for every refusal that has to say what a phrase is. */
export const PHRASE_SHAPE = `a phrase is one camelCase token - a lower-case first letter, then letters and digits only, at most ${PHRASE_MAX} characters`;

/** True when `value` is a phrase: one camelCase token, lower first letter, letters and digits, <= 40 characters. */
export function isPhrase(value) {
  return PHRASE_RE.test(String(value ?? ""));
}

/** Why `value` is not a phrase, or "" when it is. Named so a refused SPAWN line quotes the same sentence. */
export function phraseRefusal(value) {
  const text = String(value ?? "").trim();
  if (!text) return `the phrase is empty - ${PHRASE_SHAPE}`;
  if (text.length > PHRASE_MAX) return `the phrase \`${text}\` is ${text.length} characters - ${PHRASE_SHAPE}`;
  if (!/^[a-z]/.test(text)) return `the phrase \`${text}\` does not start with a lower-case letter - ${PHRASE_SHAPE}`;
  const bad = /[^A-Za-z0-9]/.exec(text);
  if (bad) return `the phrase \`${text}\` carries \`${bad[0]}\` - ${PHRASE_SHAPE}`;
  return "";
}

// The words of a title that carry no meaning of their own, dropped before a title becomes a phrase: a name keeps
// what the work is about, not the grammar that introduced it.
const PHRASE_STOP = new Set(
  "a an the of and or nor to for from in into on at by with as is are was were be been its it this that these those".split(" "),
);

// One word, cased for its position. A word already carrying its own capitals keeps them (`menuOAuth2Gateway`);
// one that is all capitals is folded, so `SPAWN` becomes `Spawn` rather than shouting inside a name.
function phraseWord(word, first) {
  if (!word) return "";
  if (/^[A-Z0-9]+$/.test(word)) {
    const low = word.toLowerCase();
    return first ? low : low.charAt(0).toUpperCase() + low.slice(1);
  }
  return first ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * A human title as a phrase: its significant words, camelCased and capped. This is the FALLBACK when a SPAWN
 * carries no `AS` - the queue row's own title, so a tree cut for row 796 reads `row796ReadFullDetail` instead of
 * the first line of a brief. "" when the text holds no usable word, which lets a caller fall through to the next
 * source rather than inventing a name.
 */
export function camelPhrase(raw, { max = PHRASE_MAX } = {}) {
  const words = String(raw ?? "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .filter((w) => !PHRASE_STOP.has(w.toLowerCase()));
  if (!words.length) return "";
  const out = [];
  let len = 0;
  for (let i = 0; i < words.length; i += 1) {
    const w = phraseWord(words[i], out.length === 0);
    if (!w) continue;
    const next = len + w.length;
    if (next > max) break;
    out.push(w);
    len = next;
  }
  if (!out.length) {
    // Not one whole word fits: the first word is cut, which is still a name where nothing would be.
    const w = phraseWord(words[0], true).slice(0, max);
    return isPhrase(w) ? w : "";
  }
  const phrase = out.join("");
  return isPhrase(phrase) ? phrase : "";
}

/**
 * The phrase a turnover branch was named with, or "". It is how a CHILD of a turnover inherits its family's name
 * instead of inventing one: `20261129_1430_DMR-39015_menuOAuth2Gateway` answers `menuOAuth2Gateway`, and
 * `20261129_1430_menuOAuth2Gateway` answers the same. A legacy branch whose tail is not a phrase answers "",
 * so a legacy tree keeps the naming it had.
 */
export function phraseOfBranch(ref) {
  const branch = String(ref ?? "")
    .trim()
    .replace(/^refs\/heads\//, "")
    .replace(/^origin\//, "");
  const stamped = /^[0-9]{8}_[0-9]{4}_(.+)$/.exec(branch);
  if (!stamped) return "";
  const tail = stamped[1].replace(/^[A-Z][A-Z0-9]*-[0-9]+_/, "");
  return isPhrase(tail) ? tail : "";
}

// The task's title: its first sentence, or its first line when there is no sentence ending. A prompt is often a
// paragraph (a landing brief, a quoted ticket), and the title is the part a reader would put on the card; taking
// the whole prompt would name the tree after whichever boilerplate happened to come first.
//
// The cut is at an end-of-sentence mark that is followed by whitespace or the end of the text, so a dotted token
// ("notes.txt", "lib/jobs.js") is never split in half.
export function taskTitle(raw, { max = 120 } = {}) {
  const text = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return "";
  const line = text.split("\n").find((l) => l.trim()) || "";
  const flat = line
    .replace(/^[\s#>*+\-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = /^(.*?[.!?])(?=\s|$)/.exec(flat);
  const title = (sentence ? sentence[1] : flat).replace(/[.!?,;:]+$/, "").trim();
  return title.slice(0, max).trim();
}

// A readable slug: lower-case words joined by single hyphens, cut BETWEEN words at the budget. The first word is
// never dropped - a name with nothing left would say less than the old mid-word cut did - so a single word longer
// than the budget is the one case that is cut inside itself.
export function treeSlug(raw, { max = TREE_SLUG_MAX } = {}) {
  const words = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean);
  if (!words.length) return "agent";
  const kept = [];
  let len = 0;
  for (const word of words) {
    const next = kept.length ? len + 1 + word.length : word.length;
    if (next > max) break;
    kept.push(word);
    len = next;
  }
  if (!kept.length) return words[0].slice(0, Math.max(1, max)).replace(/-+$/, "") || "agent";
  return kept.join("-");
}
