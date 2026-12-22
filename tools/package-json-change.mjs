// tools/package-json-change.mjs - was a changed package.json a change to anything a test can READ?
//
// WHY THIS FILE EXISTS (row 1377). `npm run test:changed` selects a test when the test's own text names a changed
// path, and 46 test files in this tree name `package.json`. Every landing carries a version bump, so every landing
// selects all 46 of them for a movement no test can observe: measured on this host, a four-file landing paid a gate
// of about 957 s, and three of tonight's landings paid it. The version line alone is not a change to what a reader of
// package.json sees - scripts, dependencies, devDependencies, engines, exports, files and bin are, and so is every
// key nobody has thought of yet.
//
// THE RULE. Two package.json bodies are the SAME CHANGE when they are equal once `version` is removed, key for key
// and value for value. That is deliberately a whole-object comparison rather than a list of fields: a field added to
// package.json tomorrow is a real change here by default, and the list of keys that "do not matter" is one line
// (`version`) rather than a table that drifts. A reordering inside a nested object reads as a change too, which is
// the conservative direction.
//
// THE CONSERVATIVE DEFAULT. Anything this file cannot interpret selects exactly as it does today - a false negative
// here is a hole in the gate. So the answer is "only the version moved" ONLY when every state the diff carries
// (HEAD, the index and the working tree) is present, parses, and equals the base once `version` is removed. An
// unparseable previous package.json, an absent base, a file missing from a state, a deleted file: each is a refusal
// to excuse, and the caller keeps the changed path in the set.
//
// WHAT IT IS NOT. It decides nothing on its own: tools/test-changed.mjs asks it about ONE path it already knows
// changed, and prints the sentence this file returns. `npm run test:module` never asks it, because that command
// names a file rather than a diff.
import { readFileSync } from "node:fs";
import path from "node:path";

export const PACKAGE_JSON = "package.json";
const VERSION = "version";

// The body without its version line, serialised with its keys sorted: one string to compare, and a comparison that
// cannot be fooled by a key's position. Nested objects keep the order they were written in, so a reshuffle inside
// `scripts` is a difference - the conservative reading.
function withoutVersion(parsed) {
  const kept = {};
  for (const key of Object.keys(parsed).sort()) {
    if (key === VERSION) continue;
    kept[key] = parsed[key];
  }
  return JSON.stringify(kept);
}

function parse(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { error: e && e.message ? e.message : "not JSON" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: `not a JSON object (${Array.isArray(value) ? "an array" : typeof value})` };
  }
  return { value };
}

// The top-level keys whose value differs between two parsed bodies, `version` excluded. Names only, for the printed
// sentence; the decision is the whole-object comparison above, never this list.
export function changedKeys(before, after) {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete(VERSION);
  const out = [];
  for (const key of [...keys].sort()) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) out.push(key);
  }
  return out;
}

// TWO TEXTS, ONE QUESTION: is the version line the only movement? `{ inert, reason }`, where `reason` is the
// sentence the command prints on either answer. Exported so the rule is asserted on strings, not only through git.
export function onlyTheVersionMoved(beforeText, afterText) {
  const before = parse(beforeText);
  if (before.error) return { inert: false, reason: `the previous package.json is unreadable (${before.error})` };
  const after = parse(afterText);
  if (after.error) return { inert: false, reason: `package.json is unreadable (${after.error})` };
  if (withoutVersion(before.value) === withoutVersion(after.value)) {
    const from = before.value[VERSION];
    const to = after.value[VERSION];
    const moved = from === to ? `"version" reads ${JSON.stringify(to)} on both sides` : `only "version" moved (${from} -> ${to})`;
    return { inert: true, reason: moved };
  }
  const keys = changedKeys(before.value, after.value);
  return {
    inert: false,
    reason: keys.length ? `${keys.join(", ")} changed` : "a value changed outside the top-level keys",
  };
}

// THE DIFF'S OWN QUESTION. `base` is the commit the gate compares against (the merge base), `git` is the command's
// own git runner (it answers "" when a read fails, and that is a refusal here), and `read` is the working-tree read.
// Every state the diff carries is compared: a committed change that the working tree reverted, or a staged change
// the working tree does not show, is still a change that would land, so all three must be the version alone.
export function versionOnlyPackageChange({ root, base, git, read = (file) => readFileSync(file, "utf8") }) {
  const refuse = (reason) => ({ inert: false, reason });
  if (!base) return refuse("there is no base commit to read the previous package.json from");
  const before = git("show", `${base}:${PACKAGE_JSON}`);
  if (!before) return refuse(`the base ${base} has no package.json to compare against`);
  const states = [
    ["the committed package.json", () => git("show", `HEAD:${PACKAGE_JSON}`)],
    ["the staged package.json", () => git("show", `:${PACKAGE_JSON}`)],
    ["the working-tree package.json", () => read(path.join(root, PACKAGE_JSON))],
  ];
  let reason = "";
  for (const [label, get] of states) {
    let text;
    try {
      text = get();
    } catch (e) {
      return refuse(`${label} cannot be read (${e && e.message ? e.message : "unknown error"})`);
    }
    if (!text) return refuse(`${label} cannot be read`);
    const answer = onlyTheVersionMoved(before, text);
    if (!answer.inert) return refuse(`${label}: ${answer.reason}`);
    reason = answer.reason;
  }
  return { inert: true, reason };
}
