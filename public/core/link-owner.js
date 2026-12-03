// link-owner.js - the words a Links tab row says about the assistant that owns the task its text names, and the
// sentence the M badge puts in that assistant's composer.
//
// WHY THIS IS A MODULE. Two things here must read the same at every repaint and in a test: WHO the link's task belongs
// to, and WHAT the press asks. The owner's NAME is never stored on the link - the link carries the qualified key
// (`{ assistant, id }`) and the panel reads the name from that assistant's record at read time - so this file is
// handed the resolved owner and writes the honest sentence for the state it is in:
//
//   `owns`      the task is in the owner's queue: "<name> owns #708"
//   `gone`      the assistant is on the board but the row is not in its queue any more: "the task is no longer in
//               <name>'s queue" - and NO claim of ownership, because there is nothing left to own
//   `derived`   the key was parsed out of the row's own text rather than recorded when the link was filed: the row
//               says so beside the name, so a best-effort answer is never presented as a fact
//
// THE SENTENCE is the reader's own: "We have a question about <name> (<url>), related to task #<id>." It names the
// link AND the task, because the assistant being asked has neither in front of it. A link with no url (not a state the
// store keeps) still yields a sentence rather than a hole.
//
// Published on globalThis as `wtLinkOwner`; loaded as a classic script by public/index.html before assistant.js (the
// same load contract public/core/link-kind.js has) and imported by test/link-owner.test.js.
(function (root) {
  "use strict";

  const oneLine = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const taskIdOf = (task) => {
    const id = Number(task?.id ?? task?.taskId);
    return Number.isInteger(id) && id > 0 ? String(id) : "";
  };

  // The assistant's own name, as the roster spells it. A link whose owner has left the board resolves to no owner and
  // this is "" - the row then keeps the id and claims nobody.
  function ownerName(owner) {
    return oneLine(owner?.name) || oneLine(owner?.assistantName);
  }

  // Does the row have a task to talk about at all? A key with no id is not one, and the row draws nothing for it.
  function taskId(task) {
    return taskIdOf(task);
  }

  /**
   * The one line under the row. `state` is for a test or a renderer that wants to branch without re-deriving it:
   *   { kind: "owned" | "gone" | "unknown", text }
   * `unknown` is the case where the link carries a key but its assistant is no longer on the board: there is no name
   * to print, so the row may draw the id alone and no owner sentence.
   */
  function ownerLine(owner, task) {
    const id = taskIdOf(task);
    if (!id) return { kind: "unknown", text: "" };
    const name = ownerName(owner);
    if (!name) return { kind: "unknown", text: "" };
    if (owner?.found === false) {
      return { kind: "gone", text: `the task is no longer in ${name}'s queue` };
    }
    return { kind: "owned", text: `${name} owns #${id}` };
  }

  // Where the key came from, when it was parsed rather than recorded. The caller draws it beside the name; a recorded
  // key says nothing at all.
  function derivedLine(task) {
    return task && task.derived === true ? "derived from the row's text" : "";
  }

  /**
   * The sentence the M badge puts in the owner's composer, as the reader wrote it:
   *   We have a question about <link name> (<url>), related to task #<id>.
   * A name that is blank falls back to "this link" rather than leaving "about  (, related to"; a missing task id is
   * never a question about nothing, and the caller does not press the badge without one.
   */
  function questionLine({ name = "", url = "", taskId: id = "" } = {}) {
    const taskNumber = String(id == null ? "" : id).replace(/^#/, "").trim();
    const linkName = oneLine(name) || "this link";
    const href = String(url == null ? "" : url).trim();
    const about = href ? `${linkName} (${href})` : linkName;
    return `We have a question about ${about}, related to task #${taskNumber}.`;
  }

  // The badge's own words: the tag is drawn by the board's `ownerTagOf`, so this is the tooltip and the accessible
  // name - who it is, what the press does, and whether the task is still there.
  function badgeWords(owner, task) {
    const id = taskIdOf(task);
    const name = ownerName(owner);
    const tag = oneLine(owner?.tag);
    const who = name ? `${name}${tag ? ` (${tag})` : ""}` : "an assistant";
    const chat = name ? `${name}'s` : "its";
    if (!id) return `task owner - press to open ${chat} chat`;
    if (owner?.found === false) {
      return `${who} held task #${id}, which is no longer in its queue - press to open ${chat} chat about this link`;
    }
    return `${who} owns task #${id} - press to open ${chat} chat about this link, with the question already typed`;
  }

  root.wtLinkOwner = { taskId, ownerName, ownerLine, derivedLine, questionLine, badgeWords };
})(globalThis);
