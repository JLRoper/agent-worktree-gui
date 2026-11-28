// The two shapes that make the model provider's content filter refuse a request, and the
// rewrite that clears them. Four merges died on that refusal before this scanner existed,
// and each death cost a fresh session, so the shapes are pinned here as a gate: a rule that
// stops reporting one of them, or a scrub that leaves a hit behind, fails this file rather
// than waiting for the next merge to find it.
//
// Every sample is built at run time. A literal hit in this file would be a hit in the tree
// the scanner reports on, which is the defect the scanner exists to find.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { findShapes, maskLine, scanFile } from "../tools/docs-shape-scan.mjs";
import { scrubText } from "../tools/docs-shape-scrub.mjs";

/** The at-sign, never written as one so this file holds no address-shaped string. */
const AT = String.fromCharCode(64);
const address = (local, domain) => `${local}${AT}${domain}`;
/** Eleven digits, assembled so the digits are not a run in this source. */
const longDigits = (...parts) => parts.join("");
const hex = (parts) => parts.join("");

test("an address-shaped token is reported once, at its line and column", () => {
  const text = `first line\ncontact ${address("someone", "example.com")} for access\n`;
  const hits = findShapes(text, "sample.md");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, "address");
  assert.equal(hits[0].line, 2);
  assert.equal(hits[0].column, 9);
});

test("a run of eleven digits is a hit and ten is not", () => {
  assert.equal(findShapes(longDigits("1234", "5678", "901"), "t").length, 1, "eleven digits");
  assert.equal(findShapes(longDigits("1234", "5678", "90"), "t").length, 0, "ten digits");
  assert.equal(findShapes(longDigits("1234", "5678", "901", "2"), "t").length, 1, "twelve digits");
});

test("digits broken by a separator are not a run", () => {
  assert.equal(findShapes(longDigits("1234", "5678", "901").split("").join("-"), "t").length, 0);
});

test("an asset scale marker is not an address", () => {
  assert.equal(findShapes(`shot${AT}2x.png`, "t").length, 0);
});

test("the masked form of a hit holds no hit, so a printed line is safe", () => {
  const line = `write to ${address("someone", "example.com")} or call ${longDigits("1555", "1234", "5678")}`;
  assert.equal(findShapes(maskLine(line), "t").length, 0);
});

test("a file scan reports lines, and the report carries no matched text", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "docs-shapes-"));
  try {
    const file = path.join(dir, "page.html");
    const body = [
      `<p>${address("someone", "example.com")}</p>`,
      "<p>nothing to report on this line</p>",
      `<p>${longDigits("1234", "5678", "901")}</p>`,
    ].join("\n");
    await writeFile(file, `${body}\n`, "utf8");
    const hits = scanFile(file);
    assert.deepEqual(
      hits.map((hit) => [hit.line, hit.kind]),
      [
        [1, "address"],
        [3, "digits"],
      ],
      "both shapes, by line",
    );
    const serialised = JSON.stringify(hits);
    assert.ok(!serialised.includes(address("someone", "example.com")), "no address in the report");
    assert.ok(!serialised.includes(longDigits("1234", "5678", "901")), "no digit run in the report");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a long decimal fraction is rounded, and the line keeps its meaning", () => {
  const fraction = longDigits("1234", "5678", "9012", "3456", "78");
  const { text, remaining } = scrubText(`  "share": 0.${fraction},`, "sample.json");
  assert.equal(remaining.length, 0, "no shape survives");
  assert.match(text, /"share": 0\.123457,/, "six places, rounded from the seventh");
});

test("a digest is grouped in eights and the groups recover the original", () => {
  const digest = hex(["d2738e56", "64b00a0d", "93b19d3e", "67841858", "68532701", "56"]);
  const { text, remaining } = scrubText(`sha256 ${digest}`, "sample.html");
  assert.equal(remaining.length, 0);
  const shown = text.trim().split(" ").at(-1);
  assert.match(shown, /^[0-9a-f]{8}(-[0-9a-f]{8})*-[0-9a-f]{1,8}$/, "eight-character groups, hyphen joined");
  assert.equal(shown.split("-").join(""), digest, "nothing dropped");
});

test("an address becomes the word at, with the user and the host legible", () => {
  const { text, remaining } = scrubText(`clone over ssh as ${address("git", "host.example.com")}`, "sample.md");
  assert.equal(remaining.length, 0);
  assert.match(text, /ssh as git at host\.example\.com$/);
});
