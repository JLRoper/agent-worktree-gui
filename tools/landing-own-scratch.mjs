#!/usr/bin/env node
// tools/landing-own-scratch.mjs - THE PATHS A LANDING WRITES ITSELF, as one inventory a check can ask.
//
// THE DEFECT THIS CLOSES (queue row 1760). A landing is proved by running the touched tests in a THROWAWAY WORKTREE
// the lander cuts under the OS temp root, and by writing a receipt under the panel's state directory. Both are the
// lander's own instrument, and neither was named anywhere a check could see: a walker that read the tree - or a test
// that read the temp root, or a refusal that quoted the path a conflict was found in - had no way to tell "the work is
// wrong" from "the check is reading its own output". The reader's ruling is the rule here: a pre-flight that walks a
// tree must know which paths are the lander's own scratch and exclude them BY CONSTRUCTION, so the check never reads
// its own output as evidence about the work.
//
// THE THREE SHAPES, and each one has a phase:
//
//   temp tree    `<tmp>/wl/wag-verify-landing-XXXXXX/content`  the PRE-FLIGHT's throwaway rebase worktree: the tree
//                the touched tests actually run in, which is why a test that walks "the tree" is walking this.
//   temp tree    `<tmp>/wl/wag-landing-pr<N>-XXXXXX`           the POST-MERGE half: the landing's own clone, where the
//                changelog render and the version write run. Nothing a receipt compares lives here.
//   proving box  `wtgui-land-pr-*`, `wag-landing-cut-*`, `wag-landing-no-ask-*`, `wag-verify-landing-apply-*`
//                a test kit's own fixture repository, cut by the suite while a landing is being proved.
//   receipt      `<stateDir>/landing-receipts/pr-<n>-<owner>-<repo>.json`   what the previous landing recorded, read
//                back as a claim about this one.
//   record       `*.wag-landing.json`, `wag-landing-record.json`   the sidecars that travel with a box or a clone.
//
// WHY A SHARED MODULE AND NOT A REGEX IN EACH CALLER. The families were already written down in three places
// (`verify-landing.mjs`'s SANDBOX_FAMILY and PROVING_BOX_FAMILIES, `landing-scratch-owner.mjs`'s stamp, the sweep's
// own header), and a fourth copy is how one of them drifts. This module owns the list; the others read it.
//
// IT IS NOT A BLANKET IGNORE OF ANYTHING TEMP-NAMED, and that is the half a lazy fix gets wrong (the row says so:
// "the fix must not turn into a blanket ignore of anything temp-named"). A directory called `wag-landing-notes`, a
// file called `my-receipt.json`, or a repo path that merely sits under the temp root is NOT own scratch: the rule is
// the FAMILY NAME AS THE PATH'S OWN SEGMENT plus the shape the lander gives it, and a test asserts both directions.
//
// THE SHORT ROOT. Row 1760's second option, taken as a fixed-shape parent rather than as a length fix: the lander cuts
// every box in `<tmp>/wl/` instead of scattering them in the temp root, so this module and the sweep look in one bounded
// place on every host. The leaf still carries the family token, so nothing that finds boxes by name moves. It is NOT
// claimed as a length win - measured on this host the box moved from 66 to 70 characters, and the row's red could not
// be reproduced by path length at all (see docs/reports/own-temp-refusal-3.92.10-2026-12-31.html).

import os from "node:os";
import path from "node:path";

/** The two-letter directory the lander cuts its boxes in, under the OS temp root. */
export const SHORT_ROOT_NAME = "wl";

/** The lander's owns box family: the pre-flight's throwaway worktree (and the apply-check's box). */
export const VERIFY_BOX_FAMILY = "wag-verify-landing-";

/** The post-merge half's family: `wag-landing-pr<N>-XXXXXX`, a clone of the landing's own. */
export const LANDING_TREE_FAMILY = "wag-landing-";

/** A test kit's proving boxes. Cut by the suite, never by the lander, and still the lander's instrument. */
export const PROVING_BOX_FAMILIES = ["wtgui-land-pr-", "wag-landing-cut-", "wag-landing-no-ask-"];

/** The record sidecars: beside a box, and inside a clone's `.git`. */
export const RECORD_BESIDE_SUFFIX = ".wag-landing.json";
export const RECORD_INSIDE = "wag-landing-record.json";

/** The receipt directory's leaf under the panel's state directory. */
export const RECEIPT_DIR = "landing-receipts";

/** Every family whose name marks a box the lander or its suite cut. */
export const BOX_FAMILIES = [VERIFY_BOX_FAMILY, LANDING_TREE_FAMILY, ...PROVING_BOX_FAMILIES];

/**
 * THE LEAF SHAPES, which is a narrower rule than the family tokens and deliberately so. `wag-landing-` alone would make
 * `wag-landing-notes/` own scratch, and the row's own sentence forbids that blanket ("the fix must not turn into a
 * blanket ignore of anything temp-named"). Each shape is what the writer actually makes: `mkdtemp` appends six
 * characters, the lander puts the PR number in the post-merge clone's leaf, and the kits add their own middle segment.
 */
export const BOX_LEAF_SHAPES = [
  { family: VERIFY_BOX_FAMILY, phase: "pre-flight", re: /^wag-verify-landing-(?:apply-)?[A-Za-z0-9]{6}$/ },
  { family: LANDING_TREE_FAMILY, phase: "post-merge", re: /^wag-landing-pr\d+-[A-Za-z0-9]{6}$/ },
  { family: "wtgui-land-pr-", phase: "proving-box", re: /^wtgui-land-pr-[A-Za-z0-9._-]+$/ },
  { family: "wag-landing-cut-", phase: "proving-box", re: /^wag-landing-cut-[A-Za-z0-9._-]+$/ },
  { family: "wag-landing-no-ask-", phase: "proving-box", re: /^wag-landing-no-ask-[A-Za-z0-9._-]+$/ },
];

/** The shape a box leaf answers to, or null. Exported because a walker that skips a directory needs the same rule. */
export function boxLeafShape(name) {
  const leaf = String(name ?? "");
  return BOX_LEAF_SHAPES.find((shape) => shape.re.test(leaf)) || null;
}

/** Is this DIRECTORY NAME the leaf of a box? The walker's half of the rule, and the same shape as the predicate's. */
export const isOwnScratchName = (name) => boxLeafShape(name) !== null;

/** The temp root a box is cut under when a caller names none: the fixed-shape short one, never the raw temp root. */
export function shortRoot({ tmp = os.tmpdir() } = {}) {
  return path.join(tmp, SHORT_ROOT_NAME);
}

/** The roots a sweep has to look in: the short one the lander writes now, and the bare temp root older boxes sit in. */
export function boxRoots({ tmp = os.tmpdir() } = {}) {
  const out = [shortRoot({ tmp })];
  if (path.resolve(tmp) !== path.resolve(shortRoot({ tmp }))) out.push(path.resolve(tmp));
  return out;
}

/** The leaf name a box gets: the family token first, so a sweep by name still finds it. */
export function boxLeafPrefix(family, { pr = null } = {}) {
  return pr == null ? family : `${family}pr${String(pr)}-`;
}

const slash = (p) => String(p ?? "").replace(/\\/g, "/");

/**
 * Is `candidate` a path the landing writes itself? Answers an OBJECT rather than a boolean, because the sentence a
 * refusal prints has to say which instrument it was: "the pre-flight's throwaway worktree" is actionable, "a temp
 * path" is not. `root` is the temp root the boxes are cut under (default: this host's), and `stateDir` the panel's
 * state directory whose receipts are the previous landing's record.
 */
export function ownScratch(candidate, { tmp = os.tmpdir(), stateDir = null } = {}) {
  const raw = String(candidate ?? "").trim();
  if (!raw) return { own: false, family: null, phase: null, why: "no path was named" };
  const at = slash(path.resolve(raw));
  const roots = boxRoots({ tmp }).map((r) => slash(path.resolve(r)));
  const within = (base) => at === base || at.startsWith(`${base}/`);
  // 1. A RECORD SIDECAR. Named by its own suffix, wherever it sits: a sidecar whose box is gone is still the
  //    lander's own writing, and a check that reads it is reading a note about a landing, not about the work.
  const leaf = at.slice(at.lastIndexOf("/") + 1);
  if (leaf.endsWith(RECORD_BESIDE_SUFFIX) || leaf === RECORD_INSIDE) {
    return { own: true, family: null, phase: "record", why: "a landing's record sidecar, written by the lander beside its box" };
  }
  // 2. A BOX. The family token has to be the leaf's own first segment UNDER a root the lander cuts in - so a repo
  //    path that merely contains the word, or a directory named `wag-landing-notes`, is not own scratch.
  for (const root of roots) {
    if (!within(root)) continue;
    const rest = at.slice(root.length).replace(/^\//, "");
    const first = rest.split("/")[0];
    const shape = boxLeafShape(first);
    if (!shape) continue;
    const family = shape.family;
    const phase = shape.phase;
    return {
      own: true,
      family,
      phase,
      why:
        phase === "pre-flight"
          ? "the pre-flight's throwaway worktree (the tree the touched tests run in), under the lander's own short root"
          : phase === "post-merge"
            ? "the landing's own post-merge clone, under the lander's own short root"
            : "a proving box a test kit cut for the suite",
    };
  }
  // 3. A RECEIPT. Read back from the previous landing, so it is a claim about that landing and never content.
  if (stateDir) {
    const dir = slash(path.resolve(stateDir, RECEIPT_DIR));
    if (within(dir) && at.endsWith(".json")) {
      return { own: true, family: null, phase: "receipt", why: "a landing receipt: the previous landing's own record, read back" };
    }
  }
  return { own: false, family: null, phase: null, why: "not a path this landing writes" };
}

/** The boolean half, for the callers that only need the answer. */
export const isOwnScratch = (candidate, opts = null) => ownScratch(candidate, opts || {}).own;

/**
 * The inventory a child process is handed in `WAG_LANDING_SCRATCH`, as JSON. A test or a walker the pre-flight starts
 * reads this instead of guessing which absolute paths are its instrument's: the list is the answer, and it is exact.
 */
export function scratchInventory({ tmp = os.tmpdir(), stateDir = null, boxes = [], receipts = [] } = {}) {
  const roots = boxRoots({ tmp });
  return {
    version: 1,
    roots: roots.map((r) => slash(r)),
    families: [...BOX_FAMILIES],
    receiptsDir: stateDir ? slash(path.resolve(stateDir, RECEIPT_DIR)) : null,
    boxes: boxes.map((b) => slash(path.resolve(b))),
    receipts: receipts.map((r) => slash(path.resolve(r))),
  };
}

/** Parse what `scratchInventory` wrote, or null: a child that was handed nothing is not an error. */
export function readScratchInventory(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  try {
    const doc = JSON.parse(raw);
    return doc && typeof doc === "object" && Array.isArray(doc.roots) ? doc : null;
  } catch {
    return null;
  }
}

/**
 * A path listed in an inventory, exactly: the roots and the named boxes and receipts. This is the half a check uses
 * when it has been handed the inventory, because it is narrower than the family rule and cannot widen by accident.
 */
export function inInventory(candidate, doc) {
  if (!doc) return false;
  const at = slash(path.resolve(String(candidate ?? "")));
  const listed = [...(doc.boxes || []), ...(doc.receipts || [])].map((p) => slash(path.resolve(p)));
  if (listed.some((p) => at === p || at.startsWith(`${p}/`))) return true;
  if (doc.receiptsDir && (at === doc.receiptsDir || at.startsWith(`${doc.receiptsDir}/`))) return true;
  for (const root of doc.roots || []) {
    const base = slash(path.resolve(root));
    if (!(at === base || at.startsWith(`${base}/`))) continue;
    const first = at.slice(base.length).replace(/^\//, "").split("/")[0];
    if (boxLeafShape(first)) return true;
  }
  return false;
}

/** One line a receipt can print about a path it decided not to read as evidence. */
export function ownScratchLine(candidate, opts = null) {
  const got = ownScratch(candidate, opts || {});
  if (!got.own) return null;
  return `${slash(candidate)} is ${got.why}${got.phase ? ` (phase: ${got.phase})` : ""} - excluded by construction, so this landing is not refused for its own instrument`;
}
