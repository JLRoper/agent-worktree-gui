// THE REPLIES MODULE AS THE PAGE LOADS IT, read one way so a test can slice a function without knowing which file the
// split put it in.
//
// public/board/replies.js is the barrel the shell loads (public/index.html), and the behaviour lives in the pieces
// under public/board/replies/, loaded before it: drafts, queue, render, send. A test that slices
// `function clearSentDraft(thread` out of the module reads all of them, joined in page order, and finds it wherever it
// moved. On a tree with no pieces the same call reads the one file, so this is the same source on both sides of the
// split and a test never has to be edited to follow a move.
import { readFileSync, readdirSync } from "node:fs";

const BARE = new URL("../public/board/replies.js", import.meta.url);
const DIR = new URL("../public/board/replies/", import.meta.url);
// The page order public/index.html loads the pieces in. A file a later split adds goes after these, by name, and is
// still read: the order only decides where a marker sitting in two files would resolve.
const ORDER = ["drafts.js", "queue.js", "render.js", "send.js"];

export function replySourceFiles() {
  let names = [];
  try {
    names = readdirSync(DIR).filter((n) => n.endsWith(".js"));
  } catch {
    names = []; // no split on this tree: the module is the one file
  }
  if (!names.length) return [BARE];
  const known = ORDER.filter((n) => names.includes(n));
  const rest = names.filter((n) => !ORDER.includes(n)).sort();
  return [...known, ...rest].map((n) => new URL(n, DIR));
}

// One string, LF only, in page order. The sheets' reader (test/style-sheets.js) does the same thing for a stylesheet.
export function readRepliesSource() {
  return replySourceFiles()
    .map((file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n"))
    .join("\n");
}
