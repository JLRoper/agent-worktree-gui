// The DELIVERABLES surface AS THE PAGE LOADS IT, for the tests that read its code.
//
// Row 643 cut the badge, the rows, the keydown and the openers out of public/deliverables.js into
// public/board/deliver-rows.js, and row 521 had already cut the frame into public/board/deliver-frame.js. A test
// that pinned a function by reading one file would follow the file the code happened to live in rather than the
// code itself, so the deliver tests read this instead: the entry point, then the rows cut, in the order
// public/index.html loads them. `deliverBlock()` is the entry point's own region plus the whole rows file, which is
// the text a test wants when it asks "the list" rather than "the file".
import { readFileSync } from "node:fs";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const read = (rel) => readFileSync(new URL(`../public/${rel}`, import.meta.url), "utf8");

export const deliverEntry = read("deliverables.js");
export const deliverRows = read("board/deliver-rows.js");
export const deliverSource = `${deliverEntry}\n${deliverRows}`;
export const deliverBlock = () => `${sliceRegion(deliverEntry, "deliverables")}\n${deliverRows}`;
