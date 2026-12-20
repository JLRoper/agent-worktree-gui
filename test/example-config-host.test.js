// The shipped example config is the copy every fresh checkout starts from, and one line in it picks the panel's
// bind address.
//
// WHY THIS FILE EXISTS (queue row 1317). The panel serves reads with no token: /api/state, /api/stream and the
// static board answer anyone who can reach the port, and the board carries job prompts, filesystem paths, costs
// and the queue. So `host` is the difference between a board on this machine and the whole board on the network,
// and `0.0.0.0` is the second one. Row 1310 made this machine's own config.json loopback and proved the refusal,
// but that file is untracked, so the fix lasted exactly until the next clone: config.example.json still said
// `0.0.0.0`. This pins the TEMPLATE, by name, so putting the old value back is a red test rather than a quiet
// reopen. A reader who wants remote access sets `host` deliberately and adds PANEL_TOKEN (README's `host` row).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

test("config.example.json ships host 127.0.0.1, so a fresh checkout does not answer on every interface", () => {
  const raw = read("config.example.json");
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    assert.fail(`config.example.json is not parseable JSON: ${(e && e.message) || e}`);
  }
  const line = raw.split("\n").findIndex((l) => /"host"\s*:/.test(l)) + 1;
  assert.equal(
    cfg.host,
    "127.0.0.1",
    `config.example.json:${line} ships host ${JSON.stringify(cfg.host)}, not "127.0.0.1": a fresh checkout would ` +
      "answer on every interface it can reach, and the panel serves reads with no token, so the whole board (job " +
      "prompts, paths, costs, queues) would be open to whoever can reach the port. Set it back to \"127.0.0.1\"; " +
      "remote access is a deliberate host plus PANEL_TOKEN."
  );
});

test("README's host row says why loopback is the default: the board is served with no token", () => {
  const row = read("README.md").split("\n").find((l) => /^\| `host` \|/.test(l));
  assert.ok(row, "README's config table has no `host` row to read");
  assert.match(row, /no token/, "the host row names the unauthenticated reads");
  assert.match(row, /exposes the whole board/, "the host row states what a non-loopback bind exposes");
  assert.match(row, /PANEL_TOKEN/, "the host row says a remote bind needs PANEL_TOKEN");
  assert.match(row, /test\/example-config-host\.test\.js/, "the host row names the test that pins the shipped value");
});
