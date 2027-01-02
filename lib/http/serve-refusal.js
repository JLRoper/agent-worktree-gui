// ---- WHY a file request was refused, in one sentence, in one place ------------------------------------------
//
// THE FAULT THIS REPLACES (queue row 1753). The panel's own file route answered two bare words: `forbidden` for a
// path that climbed out of the root it named, and `not found` for everything else that did not end in a file. Two of
// the three refusals wrote nothing to the log at all, so a page that arrived blank, a docs page a reader could not
// open, and a request that was refused on purpose all read the same from both ends: nothing to act on.
//
// WHAT A REFUSAL NOW CARRIES, because those are the three facts a repair needs:
//
//   the CHECK      which test in the route said no - containment, stat, or read.
//   the PATH       the file the check was about, spelled out, so a reader does not have to reconstruct it from the
//                  request URL and the root it happened to map to.
//   the FAULT      the exception's own code and class when there was an exception (`ENOENT (Error)`, `EACCES
//                  (Error)`), or what the answer was when nothing threw (`isFile() false`).
//
// WHAT IT DOES NOT CARRY: a stack, a trace, or anything the caller can use as a map of the machine beyond the one
// path it asked about. The status codes are the ones the route already used - 403 for a climb out of the root, 404
// for a path that is not a file, 500 only for a file this panel owns that could not be read - so a caller matching
// on the code is untouched. Only the words moved.
//
// THE CLASSIFICATION IS HERE AND NOWHERE ELSE. `serveRefusal` is pure: the route hands it the check, the paths and
// the exception it caught, and it answers the status and the sentence. That is what lets every fault class be pinned
// with a fabricated exception, including the ones a healthy Windows checkout cannot be made to produce on demand.
export const SERVE_REFUSAL_CODES = Object.freeze({
  outside: "path-outside-root",
  noFile: "not-a-file",
  missing: "no-such-file",
  directory: "path-is-a-directory",
  notDirectory: "path-not-a-directory",
  unreadable: "unreadable",
});

// The two wordings of one fact: the exception's code and class, or the class alone when it carries no code. A value
// that is not an Error at all (a route can throw a string) is named as what it is rather than dressed in a class name.
function faultOf(error) {
  if (!error) return "no exception";
  if (!(error instanceof Error)) return `a non-Error (${typeof error})`;
  const cls = String((error.constructor && error.constructor.name) || "Error");
  const code = String(error.code || "").trim();
  return code ? `${code} (${cls})` : cls;
}

// ENOENT/EISDIR/ENOTDIR are the three ways a path is simply not a file that can be served. Anything else that stat
// throws (EACCES, EPERM, EMFILE, ENAMETOOLONG) is the server's own problem and is answered as one: the 400-era panel
// answered a 404 for those too, which is how a page it could not read looked exactly like a page that was never there.
const NOT_A_FILE = new Set(["ENOENT", "EISDIR", "ENOTDIR"]);

/**
 * The status, the code and the sentence for a refused file request.
 *
 * @param {object}  what
 * @param {string}  what.route      the request path as it arrived (used by the containment sentence)
 * @param {string}  what.rootDir    the root that path was mapped onto
 * @param {string}  what.filePath   the file the check was about
 * @param {string}  what.check      "containment" | "stat" | "read"
 * @param {object} [what.error]     the exception the route caught, when one was thrown
 * @param {boolean}[what.isFile]    what stat answered, for the case where nothing threw
 * @returns {{status: number, code: string, text: string}}
 */
export function serveRefusal({ route, rootDir, filePath, check, error = null, isFile = null } = {}) {
  const path_ = String(filePath || "");
  if (check === "containment") {
    return {
      status: 403,
      code: SERVE_REFUSAL_CODES.outside,
      text: `refused 403: the request for "${String(route || "")}" leaves the root it named (${String(rootDir || "")}) - the containment check failed for ${path_}, so nothing was read and nothing beside the root was opened`,
    };
  }
  const code = String((error && error.code) || "");
  if (check === "stat" && !error) {
    return {
      status: 404,
      code: SERVE_REFUSAL_CODES.noFile,
      text: `refused 404: ${path_} is not a file - the stat check answered isFile() ${isFile === true ? "true" : isFile === false ? "false" : "nothing"}, so nothing was read`,
    };
  }
  if (check === "stat" && NOT_A_FILE.has(code)) {
    const why =
      code === "ENOENT"
        ? "there is no such path"
        : code === "EISDIR"
          ? "the path is a directory"
          : "a part of the path is not a directory";
    return {
      status: 404,
      code: code === "ENOENT" ? SERVE_REFUSAL_CODES.missing : code === "EISDIR" ? SERVE_REFUSAL_CODES.directory : SERVE_REFUSAL_CODES.notDirectory,
      text: `refused 404: ${path_} cannot be served - the stat check answered ${faultOf(error)}, so ${why}, and nothing was read`,
    };
  }
  // A stat that failed for a reason that is not "there is no file", or any later step that threw: the panel owns this
  // file and could not use it. The status is the one the route already used for it.
  const step = check === "stat" || check === "read" ? check : "serve";
  return {
    status: 500,
    code: SERVE_REFUSAL_CODES.unreadable,
    text: `refused 500: ${path_} could not be read - the ${step} check answered ${faultOf(error)}, which is this panel's own file and not the caller's mistake (the stack is in the panel's log)`,
  };
}
