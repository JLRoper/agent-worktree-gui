// THE REPLIES MODULE AS THE PAGE LOADS IT, read one way so a test can slice a function without knowing which file the
// split put it in.
//
// public/board/replies.js is the barrel the shell loads (public/index.html), and the behaviour lives in the pieces
// under public/board/replies/, loaded before it: drafts, queue, render, send. A test that slices
// `function clearSentDraft(thread` out of the module reads all of them, joined in page order, and finds it wherever it
// moved. On a tree with no pieces the same call reads the one file, so this is the same source on both sides of the
// split and a test never has to be edited to follow a move.
//
// The read itself lives in tools/panel-testkit.mjs, so the tests and the verify tools read the page ONE way, exactly as
// test/style-sheets.js does for the stylesheets.
import { readRepliesModule } from "../tools/panel-testkit.mjs";

export function readRepliesSource() {
  return readRepliesModule();
}
