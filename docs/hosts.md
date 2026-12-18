# Where a project's branches and pull requests live

The board draws two links on every row: the branch, and the pull request. Neither is a fact about this code — it is a
fact about the repository — so both come from a file the reader can edit, and a project nobody has mapped gets plain
text plus a sentence saying why, instead of a guessed URL that 404s.

| | |
|---|---|
| the file you edit | `logs/hosts.json` — created empty on first boot, gitignored |
| the defaults that ship | `hosts.seed.json` — committed, holds the two hosts this board has |
| the code | `lib/hosts.js` (templates, precedence, the file pair), `lib/project.js` (`prIndex`, `branchLink`), `lib/scheduler.js` (`decorate`), `lib/merge-prompt.js` (the landing doctrine) |
| the routes | `GET /api/hosts` (the whole mapping), `POST /api/hosts/propose` (read a remote, propose, write nothing), `POST /api/hosts/mapping` (write one project), `POST /api/clone` (the folder card's clone, from the chosen host's record) |
| the tests | `test/hosts.test.js` (templates, the seed, the doctrines, a fresh clone's own remote, one discovery pass), `test/clone-host.test.js` (clone routes for both hosts, a third as data, every refusal), `test/pr-cell.test.js` (the row the store keeps) |

`logs/hosts.json` is merged **over** the seed, per host id and per project. That is what lets a new host record ship in
the seed and reach an install whose live file already exists without anybody merging JSON by hand. Nothing but this
pair, and the project's own remote (below), is read: there is no fallback to `github.com`, and no URL is ever derived
from a host record that cannot resolve.

## A host record

```json
{
  "version": 1,
  "hosts": {
    "sefl-bitbucket": {
      "name": "SEFL Bitbucket",
      "kind": "bitbucket-server",
      "base": "https://git.sefl.com",
      "coordinates": { "projectKey": "IT" },
      "clone": { "ssh": "ssh://git at git.sefl.com:7999/{projectKeyLower}/{repoSlug}.git" },
      "dialIntervalMs": 6000,
      "links": {
        "repo":   "{base}/projects/{projectKey}/repos/{repoSlug}",
        "branch": "{base}/projects/{projectKey}/repos/{repoSlug}/browse?at=refs/heads/{branch}",
        "pull":   "{base}/projects/{projectKey}/repos/{repoSlug}/pull-requests/{pr}",
        "commit": "{base}/projects/{projectKey}/repos/{repoSlug}/commits/{sha}",
        "newPull": "{base}/projects/{projectKey}/repos/{repoSlug}/pull-requests?create&sourceBranch=refs%2Fheads%2F{branch}&targetBranch=refs%2Fheads%2F{main}"
      },
      "api": {
        "transport": "rest",
        "listOpenPrs":     "{base}/rest/api/1.0/projects/{projectKey}/repos/{repoSlug}/pull-requests?state=OPEN&limit=50",
        "listPullRequests": "{base}/rest/api/1.0/projects/{projectKey}/repos/{repoSlug}/pull-requests?state=ALL&limit=100",
        "tokenEnv": "BITBUCKET_SEFL_TOKEN"
      },
      "landing": "…the prose a landing agent is given…"
    }
  },
  "projects": {
    "email-multi": { "host": "sefl-bitbucket", "coordinates": { "repoSlug": "email-multi" } },
    "fleet-kafka": { "host": "sefl-bitbucket", "coordinates": { "projectKey": "SA", "repoSlug": "fleet-kafka" } }
  }
}
```

`kind` is `github` or `bitbucket-server`. `links.branch` and `links.pull` are **required** — they are the two cells — and
every link template must start from `{base}`. A record with a typo is dropped with a warning rather than taking the
board's links down with it: one bad host id is a project with plain text, not a panel that will not start. Warnings
travel to the page with `GET /api/hosts` and are logged at boot.

## How fast a host may be dialled

`dialIntervalMs` (optional, ms) is the smallest gap between two NEW SSH connections this panel opens to that host. It is
the same budget for every dial the panel makes on the host: the `git fetch` the fetch pass runs, the transient retry
behind it, and the `git ls-remote` a branch cell asks for on a PR-list refresh. A host that names no interval takes the
panel's fleet default, 400 ms (`fetchHostIntervalMs` in `config.json` overrides that default, and `fetchRetryMs` is the
fallback for an install that tuned the old retry pause before this gate existed). `0` turns the gate off for that host.

The seed ships `6000` for `sefl-bitbucket`, because git.sefl.com accepts about eighteen to twenty new connections a
minute and then resets the handshake at the banner; 400 ms is about 150 a minute, which is the burst that was being cut.
At six seconds a 131-project sweep is 786 s, and the fetch pass's own budget is sized from that cost (see
`fetchPassSeconds` in lib/scheduler.js), so the sweep fits inside the 1800 s fetch cycle.

The number belongs to the host, so a live `logs/hosts.json` record replaces the seed's record for that host whole: a
record that names a `dialIntervalMs` of its own is the one the panel reads (the file is re-read within 1.5 s, no restart).

## The tokens

| token | comes from | example |
|---|---|---|
| `{base}` | the host record's `base`, trailing slashes trimmed | `https://git.sefl.com` |
| `{owner}` `{repo}` | coordinates (github shape) | `JLRoper` / `agent-worktree-gui` |
| `{projectKey}` `{repoSlug}` | coordinates (Bitbucket shape) | `IT` / `email-multi` |
| `{projectKeyLower}` | `{projectKey}` lower-cased, for a clone path | `it` |
| `{branch}` | the row's branch as git reports it | `20261023_1724_DMR-44452_internalFrom` |
| `{sha}` | the row's tip | `d55e04d` |
| `{pr}` | the PR number a row matched | `10` |
| `{main}` | the project's base branch | `master` |

Anything else in a template is refused, at load time and at render time, instead of producing a URL with `{branch}` still
in it. A token is encoded **by where it sits**, because the same branch name wants two different answers: a path segment
keeps its slashes (GitHub's `tree/feature/foo`, one segment per branch segment), while a query value is encoded whole
(Bitbucket's `browse?at=refs/heads/feature/foo` becomes `refs%2Fheads%2Ffeature%2Ffoo`). `{base}` is never encoded.

## Which coordinates win

Most specific last:

1. the host record's own `coordinates` (github's `owner`, Bitbucket's `projectKey`) are the defaults;
2. a project's `coordinates` on the record the discovery sweep keeps;
3. `projects.<name>.coordinates` in `logs/hosts.json` — the reader's ruling, and the only one the scan never rewrites.

That is how one repo in `IT` and another in `SA` are told apart without a second host record: `fleet-kafka` above
overrides `projectKey` and inherits everything else.

## A project neither file names: its own remote

An agent clones a repo this board has never seen. The seed does not name it, `logs/hosts.json` has no entry, and nobody
has pressed the chip, yet its origin plainly says where it lives. The mapping is therefore derived at read time from
the project's own remote: discovery reads it with `git remote get-url` and keeps it on the project record as
`remoteUrl` (`lib/projects.js`), and `resolveMapping` reads that URL when neither file names the project
(`remoteMapping` in `lib/hosts.js`).

Precedence, most specific last:

1. a project entry in `hosts.seed.json` or `logs/hosts.json` - a written mapping is a ruling, and it wins over the
   remote even when the two disagree;
2. otherwise the project's own remote, matched against the host records by hostname and read for its last two path
   segments: `{projectKey}/{repoSlug}` for a `bitbucket-server` record, `{owner}/{repo}` otherwise. The remote's
   coordinates beat the host record's defaults, so a repo under `SA` maps to `SA` whatever the record defaults to;
3. otherwise no mapping, with the same sentence as before.

The derivation writes nothing: `logs/hosts.json` stays the reader's file, and pressing the chip still proposes the
mapping for the reader to confirm. It refuses rather than guesses. A project with no remote, a remote that is a local
path, a hostname no record has, a hostname TWO records share, and a URL that does not carry two path segments all leave
the project unmapped with the `no host mapping` sentence. The chip's tooltip says `read from this project's own remote`
when the mapping was derived, so a derived mapping is never mistaken for one the reader wrote.

## The api block, or: what the board fetches to know a PR

`transport` says how the panel reads the list: `gh` for a GitHub checkout with the CLI installed (`gh pr list --state all`
in one call), `rest` for a JSON API reached with a bearer token from the env var named by `tokenEnv`.

`listPullRequests` (all states) wins over `listOpenPrs` when both exist, because an OPEN-only list reads a merged branch
as "none" forever. A missing token, a host that refuses the request and a `gh` that is logged out all look identical from
the cell, so the failure is logged once per fetch — `PR list for email-multi (sefl-bitbucket) failed: …` — and never
silently.

A row finds its PR by three names, cheapest-to-be-wrong first: the branch as it is now, the remote ref its upstream
names, and the six-hex tag the panel's own rename keeps. The tag is an identity for the **tree**, not for the work, so a
tag match is only allowed while the tree still carries that PR's own commit.

## Cloning: the record is the route

The folder card's **+** row clones a repo into that folder, and the dropdown beside the name chooses WHICH host's ssh
route the clone comes from. The list is fed from this store (`state.hosts.hosts`), never from a second list written in
the page, and the URL is built by `lib/hosts.js` `cloneTarget` from the chosen record's `clone.ssh` over the same
tokens the links use.

| host | `clone.ssh` | a typed name | the URL it builds |
|---|---|---|---|
| GitHub | `git at github.com:{owner}/{repo}.git` | `JLRoper/agent-worktree-gui` | `git at github.com:JLRoper/agent-worktree-gui.git` |
| SEFL Bitbucket | `ssh://git at git.sefl.com:7999/{projectKeyLower}/{repoSlug}.git` | `citdev/java-ruleset` | `ssh://git at git.sefl.com:7999/citdev/java-ruleset.git` |

The Bitbucket shape is the PROJECT KEY and the repo slug, never `owner/repo`: the board records the key upper case
(`CITDEV`, `IT`) because that is what its pages and REST calls take, and the ssh path wants it lower case, which is what
`{projectKeyLower}` exists for. The repo slug keeps its own case (`Menu.git`).

A bare name is still accepted and takes the record's own default - github's `coordinates.owner`, Bitbucket's
`coordinates.projectKey` - so the owner is no longer a config key with one value for the whole board. A name that is a
URL, a path, or carries `..` is refused; so is a host id that is not in the file, and so is a record with no
`clone.ssh`. Every refusal names the host and says what it could not resolve, and no URL is guessed. `clone` is not a
`links` kind: every link must start from `{base}`, and an ssh route has no https base to start from.

`POST /api/clone` takes `{root, name, host}` and answers `{ok, host, hostName, url, dest, tookMs}`. A `dryRun: true`
builds the same URL from the same record and clones nothing, which is how the page and the tests prove which route a
choice would take.

A live `hosts.json` record replaces the seed's record for that id WHOLESALE, so an install that already carried its own
`github` record has to add `clone.ssh` to it (and, if it wants the dropdown label, `name`) for that host to stay
cloneable. A record without a clone template is still a valid host for every link; only the clone row refuses it, by
name.

## The landing doctrine

`landing` is prose, not a template that has to render into a URL: it keeps its tokens (`git push origin {branch}`) and
`lib/merge-prompt.js` fills them in with this project's coordinates and the branch being landed. It is the host's
doctrine, not the project's — what merging means on `git.sefl.com` (a pull request into `master` reviewed by
`code_review_java`, merged by a human) is not what it means on GitHub — and it is injected as a `LANDING` section that
says so: where it disagrees with the mechanical phases about the remote, the doctrine wins.

A project with no mapping gets a prompt that says no host is mapped, and that PHASE 4's push is not authorised.

## The release tag a landing writes

A version tag is a claim a reader of `main` can follow: `v<version>` must name the annotated commit that first declared
the number in `package.json`'s history, and that commit must be an ancestor of `main`. `npm run verify:version-tags`
reads origin's tags rather than this checkout's and refuses a tag whose commit `main` never carried as `off-main`,
naming the tag, its commit and the branch still holding it (`tools/verify-version-tags.mjs`, the `off-main` finding).

**A SQUASH landing makes a new commit, so the tag must name that commit.** The branch's bump commit is not on `main`:
GitHub writes one squash commit carrying the branch's tree, and a tag written before the merge names a sha no reader of
`main` can open. The landing moves the tag after the merge through `tools/release-tag.mjs` (`npm run land:pr` and
`npm run land` run it before the changelog render), and a landing done by hand runs `node tools/release-tag.mjs --ref
origin/main`; the move prints where it landed after reading `origin` back.

**A cancelled landing can push a tag and never push its branch.** The claim is the tag: `node tools/version.mjs apply`
pushes `refs/tags/v<version>` first, because that push is what makes the number unique across lanes, and the branch and
its pull request come after. A run killed between the two leaves an annotated tag on a commit that neither a branch nor
`main` carries. That is what put v1.201.14 on `4313a584`, the pre-squash head of PR #987, while `main` landed the squash
as `7ce140f8`: `git merge-base --is-ancestor 4313a584 origin/main` answered NO. The repair is one tag write and two
proofs:

    git tag -f -a v1.201.14 7ce140f8 -m "v1.201.14" && git push --force origin v1.201.14
    git merge-base --is-ancestor v1.201.14 origin/main && echo YES
    git describe --tags 7ce140f8

Deleting the tag is the other honest disposition, and only for a number `main` never carried; name the branch that held
it when you do. A tag main never carried and no branch holds is a fossil of a rewritten history, recorded as a note
rather than a failure.

## From the page

The project header carries a **host chip** — `host: sefl-bitbucket IT/email-multi`, or `no host` with the reason in its
tooltip. A project in neither hosts file whose remote discovery has read already carries its host, marked `read from
this project's own remote` in the tooltip, with no press at all. Pressing the chip opens the Discover strip:

- the server reads the project's own remote (`git remote get-url`), parses host `+` two path segments out of
  `ssh://git@host/it/repo.git`, `https://host/scm/IT/repo.git` and `git@host:owner/repo.git`, and matches the hostname
  against the host records it already has;
- it proposes a host id and coordinates, or says why it cannot (a local path, an unknown hostname, two records on one
  hostname, one path segment);
- nothing is written until **Use this mapping** is pressed, which writes only that one project into `logs/hosts.json`,
  leaving every host record and every other project exactly as it was.

A remote the panel cannot map is a proposal it refuses, not a host it invents.

## What a row carries, and what it means

`decorate()` puts these fields on every row, and they are what `/api/state` shows:

| field | meaning |
|---|---|
| `pr` | `{number, state, mergedAt, title, matched}`, or `null` when no PR owns the branch |
| `prUrl` | the PR's page from `links.pull`, or `null` |
| `prWhy` | the sentence saying why `prUrl` is `null` while `pr` exists |
| `branchUrl` / `branchWhy` / `branchLinkFrom` | the branch page, why there is none, and whether it came from `ls-remote` or the last fetch's refs. `branchWhy` quotes the project's `fetchNote` when the reason is a failed fetch |
| `branchChip` | the one word the branch cell draws, or `null`: `local` (the remote listed its heads and this branch was not among them), `unverified` (the panel could not get an answer — the sentence behind it quotes the project's `fetchNote`), or nothing at all for a linked branch |
| `branchLocalOnly` | `true` only for `branchChip === "local"` — the one state that word is allowed to describe. `unknown` (unreachable remote, row not read yet) and a project with no remote are `false` |

The chip is drawn from `branchChip`, not from `remoteBranch`: a row whose remote could not be reached wears
`unverified`, never `local`, because "cannot tell whether the remote has this branch yet" and "this branch exists only
on this box" are different claims and the cell must not show the stronger one — nor, as it once did, nothing at all,
which made an unverifiable branch look like one nobody had pushed.

All of them are computed from the ROW'S BRANCH, so a tree that switches branch (a follow-up cut in place, a `git
branch -m` rename the panel made) is decorated again on the read that sees the new name — see `scanOne` in
`lib/scheduler.js`. Otherwise the row wears the page and the PR of the branch it left.

A PR number with no page to open is still useful, so the cell keeps the number as plain text and puts the reason in its
tooltip. A guessed page is not: nothing here falls back to a host it cannot resolve.

## Verifying a mapping

```bash
# what the panel resolves for every project, and why not when it cannot
curl -s http://127.0.0.1:7473/api/hosts | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const d=JSON.parse(s);for(const [n,v] of Object.entries(d.projects))console.log(n,'->',v.host||'unmapped',JSON.stringify(v.coordinates||{}),v.why||'')})"

# the row as the board reads it: pr, prUrl, branchUrl
curl -s http://127.0.0.1:7473/api/state | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const d=JSON.parse(s);for(const p of d.projects)for(const w of p.worktrees)if(w.pr)console.log(p.name,String(w.branch),'#'+w.pr.number,w.pr.state,w.prUrl)})"
```

If a PR cell is empty while the branch is in the fetched list, read the panel's own log first: a `PR list … failed` line
means the fetch, a row with no `pr` at all means the row was never decorated — which is what a throw between `prFor` and
`putRow` looks like, and `test/pr-cell.test.js` is the test that fails when it happens.
