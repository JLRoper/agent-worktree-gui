// THE PRESS ITSELF, DRIVEN: the shipped clearSentDraft, restoreSentDraft, replyBoundTo, pressBoxFor and sendReply,
// sliced out of the replies module and run on test/fixtures/mini-dom.js with only their free variables supplied.
//
// Nothing here re-implements the press, the clear or the restore. What this fixture owns is the PAGE they run against:
// the draft map, the paste-chip mirror, the POST (a real promise the test can hold open, refuse or answer), the warn
// line beside the box, and the repaint's own restore from public/app.js.
import { sliceBetween } from "../../tools/panel-testkit.mjs";
import { createDom } from "./mini-dom.js";
import { readRepliesSource } from "../replies-source.js";

const MODULE = readRepliesSource();
// The draft stores and the one press resolver: clearSentDraft, replyBoundTo, pressBoxFor and restoreSentDraft, which
// sit together under the file's own header for the draft a send consumed.
export const DRAFTS = sliceBetween(MODULE, "function clearSentDraft(thread", "// WHAT ONE BOX COMES BACK AS");
// The two things the box's own buttons do. `pressed` opens steerTurn, and every line of it is shipped.
export const SEND = sliceBetween(MODULE, "async function sendReply(thread", "// `pressed` is the element the press came from");

export const CSS = { escape: (s) => String(s).replace(/["\\\]]/g, (c) => `\\${c}`) };

// A reply box as the renderer draws it: the class the querySelector looks for, and its own bound thread.
export function boxOf(dom, thread, text) {
  const el = dom.document.createElement("div");
  el.className = "reply-box chipbox";
  el.dataset.reply = thread;
  el.dataset.chipbox = `reply:${thread}`;
  if (text) el.replaceChildren(dom.document.createTextNode(text));
  dom.document.body.appendChild(el);
  return el;
}

// The warning line the card draws beside its box ([data-reply-warn]).
export function warnOf(dom, thread) {
  const el = dom.document.createElement("div");
  el.className = "warnline";
  el.dataset.replyWarn = thread;
  el.textContent = "";
  dom.document.body.appendChild(el);
  return el;
}

// One page the press can run against. `route` is what the POST answers, and it is read at CALL time:
//   { status, body }        answered at once
//   { hold: true, ... }     a promise the test releases itself, which is the whole point of the in-flight cases
//   { throw: "offline" }    the request never reached the panel
export function sendPage(dom) {
  const state = { replyDrafts: {}, replyNav: new Map(), justSent: new Map() };
  const posts = [];
  const mirror = new Map();
  const page = { state, posts, mirror, route: { status: 200, body: { job: { id: "job-1" } } }, cleared: [] };
  const apiFetch = (path, opts) => {
    const post = { path, body: JSON.parse(opts.body), answered: false, released: false };
    posts.push(post);
    const answer = () => ({ ok: page.route.status < 400, status: page.route.status, json: async () => page.route.body });
    if (page.route.throw) return Promise.reject(new Error(page.route.throw));
    if (page.route.hold) {
      return new Promise((resolve) => {
        post.release = () => {
          post.answered = true;
          post.released = true;
          resolve(answer());
        };
      });
    }
    post.answered = true;
    return Promise.resolve(answer());
  };
  const build = new Function(
    "state",
    "document",
    "CSS",
    "readBox",
    "writeBox",
    "restoreBoxDraft",
    "forgetReplyDraft",
    "attachmentsFor",
    "attachmentBlockFor",
    "clearAttachments",
    "acceptHeldReply",
    "assistantSessionFor",
    "apiFetch",
    "rememberReply",
    "followTailSubmit",
    "wtTurnOwnSend",
    "ownSendFocus",
    "focusReplyBox",
    "updateJob",
    "applyAssistant",
    `${DRAFTS}\n${SEND}\nreturn { clearSentDraft, restoreSentDraft, replyBoundTo, pressBoxFor, sendReply };`,
  );
  const api = build(
    state,
    dom.document,
    CSS,
    // The plain half of the module's contract: a box's text is its content.
    (box) => (box ? String(box.textContent || "") : ""),
    (box, text) => box.replaceChildren(...(text ? [dom.document.createTextNode(String(text))] : [])),
    () => false, // restoreBoxDraft: no chip model in this fixture
    (thread, text) => {
      // forgetReplyDraft(thread, text): only a model that IS the sent text goes.
      if (!mirror.has(thread)) return false;
      if (text != null && mirror.get(thread) !== String(text).trim()) return false;
      mirror.delete(thread);
      page.cleared.push(thread);
      return true;
    },
    () => [], // attachmentsFor: nothing staged
    () => "", // attachmentBlockFor: no block to append
    () => {}, // clearAttachments
    async () => ({ ok: false, gone: false, state: "", why: "not a held record" }), // acceptHeldReply
    () => null, // assistantSessionFor: a plain agent thread, so the reply route
    apiFetch,
    () => {}, // rememberReply: the Up-arrow history, not the draft map
    () => {}, // followTailSubmit
    { SEND: "send", isOwnSend: () => false },
    () => {}, // ownSendFocus
    () => false, // focusReplyBox
    () => {}, // updateJob
    () => {}, // applyAssistant
  );
  page.release = () => {
    for (const post of posts) if (post.release) post.release();
  };
  // The api's names go ON the page object, never into a copy of it: `page.route` is read by the POST at call time, and
  // a test that sets `p.route = { hold: true }` has to reach the one object the stub reads.
  return Object.assign(page, api);
}

export { createDom };
