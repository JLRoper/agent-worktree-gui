// The panel's approval list: the CLI transport's queue AND the approvals a RUN is parked on, as one list.
//
// WHY THIS FILE EXISTS. `GET /api/approvals` answered with the transport's own queue (lib/approvals.js) and the
// board's dock read that same list out of the snapshot, so a live run parked on a gateway approval was missing from
// the one surface a reader looks at for a question. A run's approval never goes through the CLI transport
// (docs/hermes-approval-transport.md: the Runs API carries its own `approval.request` and answers it with
// `POST /v1/runs/{id}/approval`), so the measured shape was a job holding an answerable request with a 600 s window
// beside `GET /api/approvals` answering `{"pending":[]}`. The reader cannot answer what is not shown, and the run
// died of silence at the deny. This module is the merge and nothing else.
//
// THE ORDER IS THE ANSWER ROUTE'S. The transport's rows lead, because a request that reached both doors (an adopted
// park, registered live by `lib/jobs.js adoptParkedApproval`) carries the host's own text and surface; the run's
// rows follow. One row per request id: `requestId` is what both feeds name the same request by, and it is what the
// dock merges on (`public/board/approvals.js dockRequestId`). Answering is unchanged - the answer route asks the
// run's door first, so a row from here still goes to the gateway's own route, never to a local record.
//
// THE PANEL'S OWN QUESTIONS ARE THE THIRD SOURCE (queue row 1750). A cut that parks on a fresh-base or turnover
// question holds a queue row and a permission record (lib/remote-writes.js, raised by server.js `requestFreshBase` /
// `requestTurnoverBranch`), and that record used to reach the board's remote-write box and NOTHING ELSE: measured
// 2026-12-31 05:58, three rows held `rw_fresh_*` values for a quarter of an hour while this read answered
// `{"pending":[]}`. They come last, they are not a run's approval (`runApproval: false` - the answer goes to the
// panel's own store, and there is no run until the cut is answered), and they carry the SAME id the answer route
// already addresses for them: `/api/approvals/answer` falls through a run and a transport lookup to
// `remoteWrites.answer`. A question whose card was withdrawn while its row still waits arrives from the same reader
// as a defect notice, so the absence is said out loud instead of leaving a row that looks merely idle.
export function approvalFeed({ approvals = null, jobs = null, now = Date.now() } = {}) {
  const clock = Number(now) || Date.now();
  const rows = [];
  const seen = new Set();
  const add = (r, runApproval) => {
    if (!r || typeof r !== "object") return;
    const id = String(r.id || "").trim();
    const requestId = String(r.requestId || id).trim();
    if (!requestId || seen.has(requestId)) return;
    seen.add(requestId);
    const deadline = Number(r.deadline) || 0;
    rows.push({
      ...r,
      id: id || requestId,
      requestId,
      // A row a RUN is parked on says so: the dock tells the reader the answer goes to the run, and a reader of the
      // route's answer can see which door it belongs to without guessing from `surface`.
      runApproval: runApproval === true || r.asker === "run",
      // The one number that makes a countdown possible from the served record alone: how long is left at the instant
      // this list was built. The page still counts down from `deadline`, which is the gateway's own clock.
      remainingSeconds: deadline > 0 ? Math.max(0, Math.round((deadline - clock) / 1000)) : null,
    });
  };
  let transport = [];
  try {
    transport = approvals && typeof approvals.list === "function" ? approvals.list() : [];
  } catch {
    transport = [];
  }
  for (const r of Array.isArray(transport) ? transport : []) add(r, false);
  let mirrored = [];
  try {
    mirrored = jobs && typeof jobs.liveApprovals === "function" ? jobs.liveApprovals({ now: clock }) : [];
  } catch {
    mirrored = [];
  }
  for (const r of Array.isArray(mirrored) ? mirrored : []) add(r, true);
  // THE PANEL'S OWN QUESTIONS, last: a cut's fresh-base or turnover card (lib/jobs.js `cutAskCards`), and a notice
  // for one whose card is gone. `add(r, false)` is the honest flag here - these are not a run's approvals.
  let questions = [];
  try {
    questions = jobs && typeof jobs.cutAskCards === "function" ? jobs.cutAskCards({ now: clock }) : [];
  } catch {
    questions = [];
  }
  for (const r of Array.isArray(questions) ? questions : []) add(r, false);
  return rows;
}
