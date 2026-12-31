#!/usr/bin/env node
// The parked card's three presses, proved in a real browser against a real panel (queue row 1791).
//
//   node tools/verify-parked-card-press.mjs
//
// WHAT THIS PROVES, and each line is a reading rather than a claim:
//
//   (a) the three answers are RENDERED BESIDE THE CARD with their labels read out of the DOM, in the card's own
//       order and with the card's own labels - it is a button surface, so a source read would prove nothing;
//   (b) a press of `unpark` moves the parked row to queued, and both the CARD and the QUEUE say so: the card's own
//       text is quoted before and after, and the row's state is read back over HTTP from the queue's own route;
//   (c) a press of `leave parked` writes NOTHING - the posted request count does not move - and says so;
//   (d) a SECOND identical press of `unpark` posts nothing and answers that the row already reads queued, so nothing
//       is doubled: the queue still holds exactly one row with that id;
//   (e) the no-ping match is EMPTY over the whole posted payload and over the rendered card, for @, mail, jira,
//       github, comment and mention - printed as `null` for each.
//
// THE PANEL IS A SANDBOX, booted by tools/panel-testkit.mjs on its own port with its own store; the live panel on 7331
// is never touched. The card is filed through the real route (POST /api/assistant/parked-card) from a real offer
// (lib/idle-queue.js `offerOf` and `parkedCard`), and the row it lists is created and parked through the real queue
// route - so nothing here is a fixture of the card's own shape.
//
// The browser half needs a Playwright install; without one this script says BROWSER-HALF-NOT-RUN and exits 2 rather
// than passing on a half that never ran.
import { loadPlaywright } from "./browser.mjs";
import { offerOf, parkedCard } from "../lib/idle-queue.js";
import { post, startPanel } from "./panel-testkit.mjs";

const ROW_TITLE = "publish the branch and report the head";
const PARK_REASON = "parked on a person: the reader has to say whether this goes out today";
const NO_PING = /@|mail|jira|github|comment|mention/i;

let checks = 0;
let failures = 0;
const check = (name, got, want) => {
  checks += 1;
  const same = JSON.stringify(got) === JSON.stringify(want);
  if (!same) failures += 1;
  console.log(`${same ? "PASS" : "FAIL"}  ${name}${same ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const note = (text) => console.log(`      ${text}`);

// One row's own state, read from the queue's own route. This is the "read back" every claim below is judged by.
async function rowState(base, id) {
  const r = await fetch(`${base}/api/assistant/queue?assistantId=assistant-1&row=${encodeURIComponent(id)}`);
  if (r.status === 404) return { gone: true };
  const d = await r.json().catch(() => ({}));
  const row = ((d && d.queue && d.queue.tasks) || [])[0] || null;
  return row ? { state: row.state, id: row.id } : { gone: true };
}
async function rowsWithId(base, id) {
  const d = await (await fetch(`${base}/api/assistant/queue?assistantId=assistant-1`)).json();
  return ((d && d.queue && d.queue.tasks) || []).filter((t) => Number(t.id) === Number(id)).length;
}

async function seed(base) {
  const added = await post(base, "/api/assistant/queue", { body: { assistantId: "assistant-1", action: "add", title: ROW_TITLE } });
  if (added.status !== 200) throw new Error(`the row was not filed: ${added.status} ${added.text.slice(0, 200)}`);
  const id = added.json.task.id;
  const parked = await post(base, "/api/assistant/queue", {
    body: { assistantId: "assistant-1", action: "state", id, state: "parked", reason: PARK_REASON, hold: { kind: "manual", value: "the reader" } },
  });
  if (parked.status !== 200) throw new Error(`the row was not parked: ${parked.status} ${parked.text.slice(0, 200)}`);
  const read = await (await fetch(`${base}/api/assistant/queue?assistantId=assistant-1&row=${id}`)).json();
  const row = (read.queue.tasks || [])[0];
  if (!row) throw new Error(`the parked row #${id} was not read back`);
  // The watchdog's own two steps: the offer from the row, and the card from the offer.
  const card = parkedCard({ offers: [offerOf(row, { assistantId: "assistant-1" })] });
  const filed = await post(base, "/api/assistant/parked-card", { body: { card } });
  if (filed.status !== 201 && filed.status !== 200) throw new Error(`the card was not filed: ${filed.status} ${filed.text.slice(0, 300)}`);
  return { id, card, record: filed.json.card };
}

async function main() {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN  no Playwright install was found (PANEL_PLAYWRIGHT_ROOT, the repo, the cwd or the global npm prefix)");
    process.exit(2);
  }

  let panel = null;
  let browser = null;
  const pageErrors = [];
  try {
    panel = await startPanel();
    const base = panel.base;
    const seeded = await seed(base);
    note(`row #${seeded.id} parked on a person; the card filed as alert ${seeded.record.id} (${seeded.record.key})`);
    check("(0) the card the reader is handed carries the three answers the queue row was filed with", seeded.record.choices.map((c) => c.value), ["leave parked", "unpark", "drop"]);
    check("(0) ...and the rows they are about, with the queue each one belongs to", seeded.record.rows.map((r) => [r.id, r.assistantId]), [[seeded.id, "assistant-1"]]);
    const before = await rowState(base, seeded.id);
    check("(0) the row reads parked in the queue before any press", before.state, "parked");

    browser = await pw.chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.addInitScript(() => {
      try {
        localStorage.setItem("wm.assistantOpen", "1");
        localStorage.setItem("wm.assistantTab", "alerts");
      } catch {
        /* storage off: the tab press below opens it */
      }
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

    // Every write the PAGE makes, as the browser sent it. The card's own filing is done before this listener is armed.
    const posted = [];
    page.on("request", (req) => {
      if (req.method() !== "POST") return;
      const url = String(req.url());
      if (!/\/api\/assistant\/(queue|alert|parked-card)$/.test(url)) return;
      posted.push({ url, body: req.postData() || "" });
    });

    await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
    const cardSel = `#as-alerts .as-alert[data-alert="${seeded.record.id}"]`;
    await page.waitForSelector(cardSel, { timeout: 20_000 });
    if (await page.$eval("#as-alerts", (el) => el.classList.contains("hidden"))) await page.click('#as-subtabs [data-as-subtab="alerts"]');
    await page.waitForSelector(cardSel, { timeout: 10_000 });

    // ---- (a) the three answers, out of the DOM --------------------------------------------------------------
    const buttons = await page.$$eval(`${cardSel} [data-as-parkedact]`, (els) =>
      els.map((el) => ({ value: el.dataset.asParkedact, label: el.textContent.trim(), title: el.getAttribute("title") || "", destructive: el.dataset.destructive === "true" })),
    );
    check("(a) the three answers are drawn beside the card, with the card's own labels", buttons.map((b) => b.label), seeded.record.choices.map((c) => c.label));
    check("(a) ...in the card's own order", buttons.map((b) => b.value), ["leave parked", "unpark", "drop"]);
    check("(a) ...with drop last and the only one marked destructive", buttons.map((b) => b.destructive), [false, false, true]);
    ok("(a) ...and no fourth answer exists on this surface", buttons.length === 3, `${buttons.length} buttons`);
    ok("(a) ...and the card's own row is drawn beside them", /#\d+ \(assistant-1\)/.test(await page.$eval(cardSel, (el) => el.innerText)), "");

    const textBefore = (await page.$eval(cardSel, (el) => el.innerText)).replace(/\s+/g, " ").trim();
    note(`card before the presses: ${JSON.stringify(textBefore.slice(0, 240))}`);

    // The card's OWN answer block, which is where a press reports what it did: read from the DOM, never from a
    // variable this script kept.
    const saidSel = `${cardSel} [data-as-offer-said]`;
    const saidNow = async () => (await page.$eval(saidSel, (el) => el.innerText)).replace(/\s+/g, " ").trim();

    // ---- (b) unpark: the row moves, the card and the queue both say so --------------------------------------
    const postsBeforeUnpark = posted.length;
    await page.click(`${cardSel} [data-as-parkedact="unpark"]`);
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        return Boolean(el && /queue now reads queued/.test(el.innerText));
      },
      cardSel,
      { timeout: 15_000 },
    );
    const unparkPosts = posted.slice(postsBeforeUnpark);
    check("(b) the press posted exactly one write, to the queue's own route", unparkPosts.map((p) => new URL(p.url).pathname), ["/api/assistant/queue"]);
    const body = JSON.parse(unparkPosts[0].body || "{}");
    check("(b) ...and it is the write the card filed with `unpark`", { action: body.action, state: body.state, id: body.id, assistantId: body.assistantId }, { action: "state", state: "queued", id: seeded.id, assistantId: "assistant-1" });
    const afterUnpark = await rowState(base, seeded.id);
    check("(b) the queue's own state reads queued after the press", afterUnpark.state, "queued");
    const textAfter = (await page.$eval(cardSel, (el) => el.innerText)).replace(/\s+/g, " ").trim();
    const saidUnpark = await saidNow();
    ok("(b) ...and the card's own text carries the queue's answer", /was parked and the queue now reads queued/.test(textAfter), saidUnpark);
    ok("(b) ...which it did not say before the press", !/queue now reads queued/.test(textBefore), `before: ${JSON.stringify(textBefore.match(/parked on a person for [^ ]+ [^ ]+/)?.[0] || "")}`);

    // ---- (c) leave parked writes nothing --------------------------------------------------------------------
    const postsBeforeLeave = posted.length;
    await page.click(`${cardSel} [data-as-parkedact="leave parked"]`);
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        return Boolean(el && /nothing was written/.test(el.innerText));
      },
      cardSel,
      { timeout: 10_000 },
    );
    check("(c) a press of leave parked posts nothing at all", posted.length, postsBeforeLeave);
    const saidLeave = await saidNow();
    ok("(c) ...and says it wrote nothing", /leave parked: nothing was written/.test(saidLeave), saidLeave);
    check("(c) ...and the row is exactly where it was", (await rowState(base, seeded.id)).state, "queued");

    // ---- (d) a second identical press does not double ------------------------------------------------------
    // The row was queued by (b), so this is the same press on the same card, after the state it asked for landed.
    const postsBeforeSecond = posted.length;
    await page.click(`${cardSel} [data-as-parkedact="unpark"]`);
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        return Boolean(el && /already reads queued/.test(el.innerText));
      },
      cardSel,
      { timeout: 10_000 },
    );
    check("(d) the second press of unpark posted nothing", posted.length, postsBeforeSecond);
    const saidSecond = await saidNow();
    ok("(d) ...and answers that the row already reads queued", /nothing was written: #\d+ \(assistant-1\) already reads queued/.test(saidSecond), saidSecond);
    ok("(d) ...so nothing was doubled: the queue still holds one row with that id", (await rowsWithId(base, seeded.id)) === 1, "");
    check("(d) ...and its state is unchanged", (await rowState(base, seeded.id)).state, "queued");

    // ---- (e) the no-ping match, over the payload and the rendering -----------------------------------------
    const payload = JSON.stringify(posted.map((p) => ({ url: new URL(p.url).pathname, body: JSON.parse(p.body || "{}") })));
    const rendering = (await page.$eval(cardSel, (el) => el.innerText)).replace(/\s+/g, " ").trim();
    const html = await page.$eval(cardSel, (el) => el.innerHTML);
    const hits = { payload: NO_PING.exec(payload), rendering: NO_PING.exec(rendering), html: NO_PING.exec(html) };
    check("(e) the no-ping match is empty over the whole posted payload", hits.payload, null);
    check("(e) ...over the rendered card", hits.rendering, null);
    check("(e) ...and over its markup", hits.html, null);
    ok("(e) ...while the card still says who owns the decision, as a class", /parked on a person or a permission/.test(rendering), "");
    ok("(e) ...and the one sentence the press wrote into the queue names the class, not a person", /it had been parked on a person/.test(payload), "");

    check("(z) the page threw nothing while the presses ran", pageErrors, []);
  } catch (err) {
    failures += 1;
    console.log(`FAIL  the browser half ran: ${String((err && err.stack) || err).split("\n").slice(0, 6).join("\n        ")}`);
  } finally {
    try {
      if (browser) await browser.close();
    } catch {
      /* the report below is what matters */
    }
    if (panel) {
      try {
        await panel.stop();
      } catch {
        /* stop() names what survived it */
      }
    }
  }

  console.log(`\n${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
  process.exit(failures ? 1 : 0);
}

await main();
