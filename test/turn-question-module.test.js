// THE LOAD CONTRACT for public/turn-question.js: the question card's renderers are a classic script, so the page is
// ONE global scope and load order is the only thing that can make the move work or break it.
//
// public/board/conversation.js calls questionPrompt and questionEnded by bare name (the askFor line, the away-copy
// line and the store card), so the module's tag must come before that file's. public/app.js still reads
// RECOMMENDED_RE and WINDOW_OVER_NOTE by bare name from the bodies that stayed behind (questionHead, the page's
// countdown tick), so the module must come before app.js too. And the module itself must DECLARE ONLY: a top-level
// statement that reads an app.js binding while the module loads would be a temporal-dead-zone error the moment the
// order it needs is the order the page uses.
//
// These are read from the shipped page and the shipped files, not a fixture: a tag moved in public/index.html is what
// this test exists to catch.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (rel) => readFile(new URL(`../public/${rel}`, import.meta.url), "utf8").then((s) => s.replace(/\r\n/g, "\n"));

const tagIndex = (html, src) => html.indexOf(`<script src="${src}"></script>`);

const NINE = [
  "RECOMMENDED_RE",
  "QUESTION_LONG_CHARS",
  "WINDOW_OVER_NOTE",
  "fmtCount",
  "questionCutNote",
  "questionEnded",
  "questionPrompt",
  "questionAnswered",
  "fmtClock",
];

const declares = (text, name) => new RegExp(`^(?:function ${name}\\(|const ${name} =)`, "m").test(text);

test("the page loads turn-question.js before the file that calls it by bare name", async () => {
  const html = await read("index.html");
  const module = tagIndex(html, "/turn-question.js");
  const conversation = tagIndex(html, "/board/conversation.js");
  const app = tagIndex(html, "/app.js");
  assert.ok(module >= 0, "public/index.html never loads /turn-question.js");
  assert.ok(conversation >= 0, "public/index.html never loads /board/conversation.js");
  assert.ok(app >= 0, "public/index.html never loads /app.js");
  assert.ok(module < conversation, "turn-question.js must be loaded before /board/conversation.js");
  assert.ok(module < app, "turn-question.js must be loaded before /app.js");
});

test("the module is loaded once, and its tag sits above the conversation tag", async () => {
  const html = await read("index.html");
  const tags = html.split("\n").filter((l) => l.includes('src="/turn-question.js"'));
  assert.equal(tags.length, 1, "the page must load /turn-question.js exactly once");
  const module = tagIndex(html, "/turn-question.js");
  const ownComment = html.lastIndexOf("<!--", module);
  assert.ok(ownComment >= 0 && html.slice(ownComment, module).includes("questionPrompt"), "the tag keeps the comment that says why it is here");
});

test("board/conversation.js does reach those names by bare name, which is why the order is pinned", async () => {
  const conversation = await read("board/conversation.js");
  assert.match(conversation, /[^.\w]questionPrompt\(/, "the card no longer calls questionPrompt by bare name");
  assert.match(conversation, /[^.\w]questionEnded\(/, "the store card no longer calls questionEnded by bare name");
});

test("the module declares all nine names and app.js declares none of them", async () => {
  const module = await read("turn-question.js");
  const page = await read("app.js");
  for (const name of NINE) {
    assert.ok(declares(module, name), `public/turn-question.js does not declare ${name}`);
    assert.ok(!declares(page, name), `public/app.js still declares ${name}, so the page holds two bindings for it`);
  }
});

test("the module declares only: no top-level statement runs while it loads", async () => {
  const module = await read("turn-question.js");
  const offenders = module
    .split("\n")
    .map((text, i) => ({ text, n: i + 1 }))
    .filter(({ text }) => !/^\s/.test(text) && !/^(?:\/\/|$|\})/.test(text) && !/^(?:const |function )/.test(text));
  assert.deepEqual(
    offenders.map(({ text, n }) => `${n}: ${text}`),
    [],
    "an unindented line that is not a comment, a const or a function would run at load time",
  );
});

test("the header says where the five went and why, at the cut in app.js", async () => {
  // The note that records the renderers' move travelled with the band into public/board/question.js (cut 3, row
  // 1361), and app.js reads the band's own note at the cut that names the module it went to.
  const page = await read("app.js");
  const band = await read("board/question.js");
  assert.ok(page.includes("public/board/question.js"), "app.js carries no comment naming the module at the cut");
  const cut = band.indexOf("// THE QUESTION RENDERERS MOVED OUT OF THIS FILE.");
  assert.ok(cut >= 0, "the band carries no comment at the cut");
  const block = band.slice(cut, cut + 1400);
  assert.match(block, /public\/turn-question\.js/, "the cut comment must name the file they went to");
  assert.match(block, /split-proof\.mjs/, "the cut comment must name the proof that the move is a move");
  assert.doesNotMatch(block, /[\u2013\u2014]/, "no en or em dash in the comment");
});
