// link-kind.js - ONE classifier for a URL's reference kind, and the words the four chips are drawn with.
//
// WHY THIS IS A MODULE AND NOT A GUESS IN THE FORM. The Links section asks the person to CONFIRM a kind before a link
// saves, and the pre-fill has to be the same answer every time: a url typed twice must not read `ticket` on one
// machine and `unknown` on the next, or a section of four links grows two vocabularies. So the detection is one pure
// function over the URL string - no DOM, no store, no clock - and test/link-kind.test.js pins it against a table of
// real urls (this repo's pull request, a Jira ticket, a Confluence page and a plain site).
//
// THE RULES, in the order they are applied. The more specific path wins over the host, because a `github.com` url that
// walks to `/pull/980` is a pull request rather than "a GitHub page":
//
//   1. A PULL REQUEST PATH: github.com/owner/repo/pull/980, a Bitbucket Server `/pull-requests/4/overview`, a GitLab
//      `/-/merge_requests/7`. The segment is the thing that names it, on any host that grew one.
//   2. A TICKET: a Jira host (`jira.prog.sefl.com`, `jira.company.net`) or a `/browse/` path, which is the shape every
//      Jira "go to issue" url has even when the host is not called jira.
//   3. DOCUMENTATION: a Confluence, wiki or docs host (`confluence.prog.sefl.com`, `wiki...`, `docs.google.com`) or a
//      `/wiki/`, `/docs/`, `/display/` path - the path half is what covers a self-hosted wiki whose host says nothing.
//   4. ANYTHING ELSE IS `unknown`. That is an honest answer and a prompt to fix the url, never a resting place: the
//      pane shows it as a chip the reader is expected to correct.
//
// A KIND IS NOT VALIDATED HERE. The four labels are this module's whole vocabulary, and the STORE is the guard that
// refuses a missing or foreign kind (lib/initiatives.js addLink): the pre-fill is a convenience and this file has no
// authority over what saves.
//
// Published on globalThis as `wtLinkKind`; loaded as a classic script by public/index.html before assistant.js (the
// same load contract public/core/initiative-fold.js has) and imported by test/link-kind.test.js.
(function (root) {
  "use strict";

  // The four kinds, in the order the pane draws its chips. `unknown` is last because it is the answer that asks the
  // reader to do something, not the one they are looking for.
  const KINDS = ["ticket", "documentation", "pull request", "unknown"];

  // The reader's vocabulary for each kind. "pull request" is stored with the space - the four values are what the
  // store validates, so the label is a display string and never the stored value.
  const LABELS = {
    ticket: "Ticket",
    documentation: "Documentation",
    "pull request": "Pull request",
    unknown: "Unknown",
  };

  // The path that names a pull request, on any host: GitHub's `/pull/980`, Bitbucket Server's `/pull-requests/4`, and
  // GitLab's `/-/merge_requests/7`. Requiring a number after the word keeps a prose path like `/pull-requests-guidance`
  // from reading as a request to merge.
  const PR_PATH = /\/(?:pull|pulls|pull-requests|pullrequest|merge_requests)\/\d+(?:[/?#]|$)/i;
  // Jira's issue path. The host half (`jira.`) is checked on the hostname, this on the path, and either one is enough.
  const TICKET_PATH = /\/browse\/[^/]/i;
  // A wiki or docs path. `/display/` is Confluence's own page shape; `/wiki/` and `/docs/` are the two names every other
  // documentation system uses.
  const DOC_PATH = /\/(?:wiki|docs|display)\//i;
  const DOC_HOST = /(?:^|\.)(?:confluence|wiki|docs)(?:\.|$)/i;
  const JIRA_HOST = /(?:^|\.)jira(?:\.|$)/i;

  // `kindOf` is the one pure function: a string in, one of the four out. A url that does not parse is `unknown` -
  // the store refuses it by name when it is saved (`a link has to be an http(s) url`), and this function is not the
  // place that decides whether a url is legal.
  function kindOf(url) {
    const raw = String(url == null ? "" : url).trim();
    if (!raw) return "unknown";
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return "unknown";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "unknown";
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname || "/";
    if (PR_PATH.test(path)) return "pull request";
    if (JIRA_HOST.test(host) || TICKET_PATH.test(path)) return "ticket";
    if (DOC_HOST.test(host) || DOC_PATH.test(path)) return "documentation";
    return "unknown";
  }

  // The label for a stored value, and the fallback the pane draws for a value it does not know: a stored `unknown` and
  // a foreign string both read "Unknown" rather than "undefined" beside a link.
  function labelOf(kind) {
    return LABELS[String(kind == null ? "" : kind)] || LABELS.unknown;
  }

  root.wtLinkKind = { KINDS, LABELS, kindOf, labelOf };
})(globalThis);
