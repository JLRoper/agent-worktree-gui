// tools/version-number.mjs - the one arithmetic of the repository's version number.
//
// WHY: two tools now ask the same two questions about a number - "is this one above that one" and "what is the
// next one at this level" - and a second copy of the answer would drift from the first the moment one of them was
// edited. tools/version.mjs writes and gates the bump; tools/land-pr.mjs reads the branch's number against the
// base's at landing time and has to move it when the two have become the same number. That is the one scale, read
// twice, so the arithmetic lives here and both import it.
//
// The level is NOT decided here. Which of patch, minor and major a change earns is the landing agent's judgement
// (docs/versioning.md); this module only does what a stated level means to three numbers.

export const LEVELS = ["patch", "minor", "major"];

// Versions as numbers, so "behind" is a comparison rather than an inequality: the old check treated every value
// that was not equal as a bump, which is how 0.84.0 passed against main's 0.87.0.
export function semver(v) {
  const m = String(v == null ? "" : v).trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// 1 when a is above b, -1 when it is below, 0 when they are the same number, null when either cannot be read.
export function compareVersions(a, b) {
  const x = semver(a);
  const y = semver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

export function nextVersion(current, level) {
  const m = String(current || "").match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!m) return null;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (level === "major") return `${major + 1}.0.0`;
  if (level === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// The level a jump made was, read off its shape: a different major is a major, a different minor is a minor, and
// anything else is a patch. Used when a lost claim or a landing has to re-bump at the same level the branch
// already chose.
export function inferLevel(version, baseVersion) {
  const a = semver(version);
  const b = semver(baseVersion);
  if (!a || !b) return "patch";
  if (a[0] !== b[0]) return "major";
  if (a[1] !== b[1]) return "minor";
  return "patch";
}

// A number another release already holds is refused, and the refusal has to say which one - the number AND the tag
// that holds it - or the reader cannot tell a race from a typo. `tag` is the v-tag naming the number (or null),
// `baseTag` the v-tag naming the base's number (or null).
export function takenNumber({ version, baseVersion, tag, baseTag }) {
  if (!version) return { taken: false };
  const order = baseVersion == null ? null : compareVersions(version, baseVersion);
  if (order !== null && order <= 0) return { taken: true, version, baseVersion, tag: tag || baseTag || null };
  if (tag) return { taken: true, version, baseVersion, tag };
  return { taken: false };
}

// The sentence, in the plain terms a reader can act on. A tag naming the number itself is said first ("v1.210.2
// already names ..."), because that is the claim that stops the write; when only the base's tag is involved the base
// is said first, and the tag that anchors it follows.
export function takenSentence(facts, { baseRef = "origin/main", remote = "origin" } = {}) {
  const tag = facts.tag;
  const tagBit = tag ? `${tag.name} already names ${String(tag.commit || "").slice(0, 10)} on ${remote}` : "no tag names it yet";
  const baseBit = facts.baseVersion != null ? `${baseRef} carries ${facts.baseVersion}` : `${baseRef} could not be read`;
  if (tag && tag.name === `v${facts.version}`) return `${facts.version} is taken: ${tagBit}, and ${baseBit}`;
  return `${facts.version} is taken: ${baseBit}, and ${tagBit}`;
}
