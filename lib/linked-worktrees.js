// Does this project have any worktree at all beyond its own checkout? `git worktree list` answers with the main
// checkout plus the entries registered under the repository's `worktrees` admin directory, and `seedTreeName`
// refuses the tree that IS the project's own checkout — so a project whose admin directory holds no directory
// entry has nothing this sweep could write down, and its `git worktree list` can only answer with the checkout
// the panel already has. Measured 2026-11-27 on the live fleet: 160 of 190 projects are in exactly that state,
// and the boot sweep spent a spawn on each of them for zero records. `null` means the question cannot be
// answered from the filesystem (no `.git`, an unreadable admin directory, a linked checkout whose `.git` is a
// file): those keep their read, because only git can say what a repository that is not a plain checkout holds.
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

export function hasLinkedWorktrees(projectPath) {
  const dotGit = path.join(projectPath, ".git");
  try {
    if (!statSync(dotGit).isDirectory()) return null; // not a plain checkout: let git answer
  } catch {
    return null; // no `.git` to look into: let git answer (or fail, as it always did)
  }
  try {
    // A plain FILE in the admin directory is not a worktree to git, and an entry that is not a file (a
    // directory, a link, anything unusual) might be one: only an all-files answer is safely "no worktrees".
    return readdirSync(path.join(dotGit, "worktrees"), { withFileTypes: true }).some((e) => !e.isFile());
  } catch (e) {
    // An absent admin directory is git's own answer for "nothing registered"; any other failure keeps the read.
    return e && e.code === "ENOENT" ? false : null;
  }
}
