// public/board/approvals.js is a classic script the shell loads BEFORE app.js, which owns the `state` binding.
// A tick that fires while the page is still coming up must no-op, not throw "state is not defined": this is the
// client error that reached client.log once on 2026-12-02.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/board/approvals.js", import.meta.url), "utf8");

test("the approvals clock no-ops when the app's state binding is not there yet", () => {
  const context = vm.createContext({
    console,
    document: { querySelector: () => null },
    CSS: { escape: (value) => value },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    window: {},
    localStorage: { getItem: () => null, setItem: () => {} },
  });
  vm.runInContext(source, context, { filename: "approvals.js" });
  assert.equal(typeof context.tickApprovals, "function");
  assert.doesNotThrow(() => context.tickApprovals());
});
