// THE BUDGET AND THE BOOT PROOF, on their own.
//
// The stream-end cases in test/gateway-restart-card.test.js prove what happens to a card; these prove the two facts
// they depend on, without a gateway or a card:
//
//   * the bounded re-read is SIX reads over about thirty seconds - the waits total 15.5s, each read is capped at
//     2s, so the worst case is 27.5s and a card can never sit on a single miss longer than that;
//   * a run is only `gone` on TWO 404s (or a last 404 after the budget), never on one - a gateway being replaced
//     refuses for a moment and then answers with the run still in hand;
//   * a read that is refused every time is `unreachable`, which is a fact about the question, not the run;
//   * the boot proof quotes what the gateway answered with, and says nothing rather than inventing a clock when the
//     fingerprint is a Linux boot-tick count.
//
// The schedule is driven on a virtual clock (`now`/`wait` are injectable), so "six reads over about half a minute"
// is asserted as arithmetic rather than as a test that spends the half minute.
import assert from "node:assert/strict";
import test from "node:test";
import {
  RUN_STATUS_ATTEMPTS,
  RUN_STATUS_DELAYS_MS,
  RUN_STATUS_RETRY,
  RUN_STATUS_TIMEOUT_MS,
  answersText,
  normaliseRunStatusRetry,
  readRunStatusBounded,
  runStatusRetryBudget,
} from "../lib/run-status-retry.js";
import { bootOfBody, bootOfIdentity, gatewayStartMs, proofText, restartProof, uptimeText } from "../lib/gateway-boot.js";

// A clock the test owns: `wait(ms)` advances it instead of sleeping, so the sequence is exact and costs nothing.
function virtualClock(start = 1_760_000_000_000) {
  let t = start;
  return {
    now: () => t,
    wait: async (ms) => {
      t += ms;
    },
    at: () => t,
  };
}

test("the production budget is six reads over about thirty seconds", () => {
  const b = runStatusRetryBudget(RUN_STATUS_RETRY);
  assert.equal(RUN_STATUS_ATTEMPTS, 6);
  assert.equal(b.attempts, 6);
  assert.equal(b.timeoutMs, RUN_STATUS_TIMEOUT_MS);
  assert.deepEqual(b.delaysMs, [...RUN_STATUS_DELAYS_MS]);
  assert.equal(b.waitMs, 15_500, "the five waits between six reads total 15.5s");
  assert.ok(b.worstMs <= 30_000, `the worst case stays inside thirty seconds (measured ${b.worstMs}ms)`);
  assert.ok(b.worstMs > 20_000, `and it is a real wait, not a token one (measured ${b.worstMs}ms)`);
});

test("a read refused every time spends exactly the budget and calls the gateway unreachable", async () => {
  const clock = virtualClock();
  let probes = 0;
  const verdict = await readRunStatusBounded({
    now: clock.now,
    wait: clock.wait,
    probe: async () => {
      probes += 1;
      return { known: null, reachable: false, error: "fetch failed" };
    },
  });
  assert.equal(probes, 6, "six reads, no more");
  assert.equal(verdict.verdict, "unreachable");
  assert.equal(verdict.attempts, 6);
  assert.equal(verdict.elapsedMs, 15_500, "the whole schedule was spent, and no longer");
  assert.ok(!verdict.run, "nothing was learned about a run, so nothing is claimed");
});

test("one 404 is not a verdict: the next read that has the run wins", async () => {
  const clock = virtualClock();
  const answers = [
    { known: false, reachable: true, status: 404 },
    { known: true, reachable: true, status: 200, run: { status: "running" } },
  ];
  let n = 0;
  const verdict = await readRunStatusBounded({ now: clock.now, wait: clock.wait, probe: async () => answers[n++] });
  assert.equal(verdict.verdict, "answered", "the run is still there, so the card keeps running");
  assert.equal(verdict.attempts, 2);
  assert.equal(verdict.run.status, "running");
});

test("two 404s in a row are the gateway saying it has no record of the run", async () => {
  const clock = virtualClock();
  const boot = { bootId: "7f3a9c", uptimeSeconds: 12, pid: 40212, bootedAt: null };
  let n = 0;
  const verdict = await readRunStatusBounded({
    now: clock.now,
    wait: clock.wait,
    // The boot is only carried by the LAST answer: the change of process is what the first 404 was about.
    probe: async () => ({ known: false, reachable: true, status: 404, boot: ++n === 2 ? boot : null }),
  });
  assert.equal(verdict.verdict, "gone");
  assert.equal(verdict.attempts, 2, "the second 404 settles it, without spending the rest of the budget");
  assert.deepEqual(verdict.boot, boot, "and the boot that answered it is carried for the card to quote");
});

test("a last read of 404 after transport failures is still the gateway's word about the run", async () => {
  const clock = virtualClock();
  let n = 0;
  const verdict = await readRunStatusBounded({
    now: clock.now,
    wait: clock.wait,
    probe: async () => {
      n += 1;
      return n === 6 ? { known: false, reachable: true, status: 404, boot: { bootId: "last" } } : { known: null, reachable: false, error: "ECONNREFUSED" };
    },
  });
  assert.equal(verdict.verdict, "gone");
  assert.equal(verdict.attempts, 6);
  assert.deepEqual(verdict.boot, { bootId: "last" });
});

test("a profile prefix that refused stops the read at once: nothing was learned about the run", async () => {
  const clock = virtualClock();
  const verdict = await readRunStatusBounded({
    now: clock.now,
    wait: clock.wait,
    probe: async () => ({ known: null, reachable: true, status: 404, profileUnserved: { code: "profile_unknown", profile: "work" } }),
  });
  assert.equal(verdict.verdict, "held");
  assert.equal(verdict.attempts, 1, "asking again cannot make a prefix serve a profile");
  assert.equal(verdict.profileUnserved.profile, "work");
});

test("the answers are kept as a journal clause, with the time of each", async () => {
  const clock = virtualClock();
  const verdict = await readRunStatusBounded({
    now: clock.now,
    wait: clock.wait,
    probe: async () => ({ known: null, reachable: false, error: "fetch failed" }),
  });
  const text = answersText(verdict.answers);
  assert.equal(verdict.answers.length, 6);
  assert.match(text, /fetch failed at \d{4}-\d{2}-\d{2}T/);
});

test("a retry override is normalised, and the production default is untouched", () => {
  const fast = normaliseRunStatusRetry({ attempts: 3, delaysMs: [1, 2], timeoutMs: 5 });
  assert.deepEqual(fast, { attempts: 3, delaysMs: [1, 2], timeoutMs: 5 });
  const base = normaliseRunStatusRetry({});
  assert.equal(base.attempts, RUN_STATUS_ATTEMPTS);
  assert.deepEqual(base.delaysMs, [...RUN_STATUS_DELAYS_MS]);
});

test("the boot a 404 names is read off the answer, however the build spells it", () => {
  assert.deepEqual(bootOfBody({ boot_id: "abc", uptime_seconds: 12 }), {
    bootId: "abc",
    bootedAt: null,
    uptimeSeconds: 12,
    pid: null,
    source: "the gateway's answer",
  });
  assert.equal(bootOfBody({ error: { code: "run_unknown" } }), null, "an answer that names no boot claims none");
  assert.equal(bootOfBody(null), null);
  // A prefix that nests the gateway's own record under `gateway` is read the same way.
  assert.equal(bootOfBody({ gateway: { boot_id: "nested", pid: 7 } }).bootId, "nested");
  assert.equal(bootOfBody({ gateway: { boot_id: "nested", pid: 7 } }).pid, 7);
});

test("the state file's pid and start time become an uptime; a Linux boot-tick count becomes nothing", () => {
  const now = Date.parse("2026-12-14T14:04:00.000Z");
  // Windows records centiseconds since the epoch: 09:03:06 local is 14:03:06Z here, 54s before `now`.
  const startMs = Date.parse("2026-12-14T14:03:06.000Z");
  const identity = { pid: 40212, startTime: Math.round(startMs / 10) };
  const boot = bootOfIdentity(identity, { now });
  assert.equal(boot.pid, 40212);
  assert.equal(boot.uptimeSeconds, 54, "the uptime is measured, not reported");
  assert.match(proofText(boot), /pid 40212/);
  assert.match(proofText(boot), /up 54s/);
  // A Linux tick count is not a clock: the panel says "unknown" rather than inventing a date.
  assert.equal(gatewayStartMs({ startTime: 123456 }), null);
  assert.deepEqual(bootOfIdentity({ pid: 12, startTime: 123456 }, { now }), bootOfIdentity({ pid: 12 }, { now }));
});

test("a boot id beats the state file, and a proof with nothing in it is null", () => {
  const now = Date.parse("2026-12-14T14:04:00.000Z");
  const proof = restartProof({ body: { boot_id: "fresh", uptime_seconds: 3 }, identity: { pid: 1, startTime: 1 }, now });
  assert.equal(proof.bootId, "fresh", "the answer that proved the run gone is the freshest evidence");
  assert.equal(restartProof({ body: {}, identity: null, now }), null);
  assert.equal(proofText(null), null);
  assert.equal(uptimeText(12), "12s");
  assert.equal(uptimeText(126), "2m06s");
  assert.equal(uptimeText(3840), "1h04m");
});
