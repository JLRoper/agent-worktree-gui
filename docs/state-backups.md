# State backups: a short stamp under `backups/`

A backup of a panel state file goes in a `backups/` subdirectory of the directory the live file belongs to, named
`<file>.<YYYYMMDD-HHMM>`:

```
~/.wag/state/assistants/assistant-2/queue.json                    the live file
~/.wag/state/assistants/assistant-2/backups/queue.json.20261202-0815    its backup
```

The stamp is UTC to the minute, so the name sorts as text and does not change meaning with the machine's timezone. A
second backup in the same minute takes `-2`, `-3`, and so on: one or two digits, never a run.

## Why the name is the rule

The habit this replaces was `cp queue.json queue.json.bak-<epoch milliseconds>`. Measured on this machine on
2026-12-02, `~/.wag/state/assistants/assistant-2/` held seventeen of those names beside the live files, so a plain
`ls` printed seventeen thirteen digit numerals. The provider's PII filter reads a run of eleven or more digits as a
number it must redact, and the next request in that thread was refused with a content-filter 403. One whole thread
and two of the reader's own turns died on that refusal.

The defect is a naming convention, not one call site: no writer of the epoch name exists in this repository. The
convention lived in assistants' own shell commands, which is why it is written here and carried in the brief every
worker reads (see "Where an assistant reads it" below).

A thirteen digit numeral in a file name is not a timestamp a reader can use: it sorts by number, but nobody can read
a date out of it and a listing of twenty of them is the shape the filter refuses. The short stamp is readable,
sortable, and short enough that no filter sees a number.

## The two tools

| command | what it does |
| --- | --- |
| `node tools/state-backup.mjs <file> [<file>...]` | copies each file into `backups/` beside it, with the current UTC minute as the stamp, and prints the directory listing afterwards |
| `node tools/state-backup.mjs <file> --stamp 20261202-0815` | writes that stamp instead of the current minute (a replay, a test) |
| `node tools/state-backup.mjs <file> --dry-run` | prints the destination and copies nothing |
| `node tools/state-backup-migrate.mjs` | a dry run over the state directory: the plan, nothing written |
| `node tools/state-backup-migrate.mjs --apply` | renames every `*.bak-<13 digits>` file under the state directory to the safe shape |
| `node tools/state-backup-migrate.mjs --state-dir <dir>` | another directory, for a sandbox or a test |

Both tools are also npm scripts: `npm run backup -- <file>` and `npm run backup:migrate -- --apply`.

The backup tool:

- refuses a source whose own name already carries a run of eleven or more digits, because a backup cannot be given a
  safe name by appending a stamp to a dirty one; use the migration first, or rename the source;
- never overwrites an existing backup (`COPYFILE_EXCL`), so a second backup in the same minute takes `-2`;
- compares the copy's sha256 with the source's before it reports success, and removes only its own failed copy;
- carries the source's mtime onto the backup;
- never modifies or moves the live file.

## The migration

It matches exactly `*.bak-<13 digits>`, anywhere under `~/.wag/state` (or the directory `WAG_HOME` / `config.json`
resolve). Nothing else. That means the live `queue.json`, `charter.md` and `notes.md` are not candidates, and a
human-named backup such as `queue.json.bak-rung4` is left exactly where it is.

Each match becomes `backups/<file>.<YYYYMMDD-HHMM>`, with the stamp taken from the epoch the old name carried and
the timezone fixed at UTC. A rename is the move: the same bytes under a new name, not a read and a rewrite. Before a
move is counted, the destination's sha256 is compared with the source's; a mismatch puts the file back and the run
exits 1. Nothing is deleted.

The listing is part of the proof. After an apply, every touched directory is printed with the platform's own plain
`ls`, so a reader sees the live files and one `backups` entry. A dry run prints the listing the directory would
show, labelled as projected, plus the contents the new `backups/` directory would hold.

A second apply after a successful one finds no matching name and changes nothing. The migration is idempotent by
construction: the names it looks for are gone.

## What a listing looks like afterwards

```
$ ls ~/.wag/state/assistants/assistant-2
backups
charter.before-policy-split.md
charter.md
digest.jsonl
handles-abc.json
notes.md
poc-breaking-drive.json
queue.json
queue-archive.json
reports
roundtrip.json
roundtrip-rows.json
settings.json
```

The long digit run is gone from the directory; the seventeen old backups are under `backups/` with readable stamps.

## Where an assistant reads it

`STATE_BACKUP_BRIEF` in `lib/jobs.js` is the paragraph every tree run carries, beside `GIT_BRIEF` and
`TERMINAL_BRIEF`. It states the name, the `backups/` directory, the reason, and the command to run. It is a brief
paragraph rather than a project rule because a project rule is only a store today: no code path passes a project's
rules into a brief, prompt or run body (`docs/worker-brief-git-remotes.md`). The paragraph is unconditional for a
tree run, so it reaches every project's workers without a rules save or a config edit. `stateBackupBrief` on the
`Jobs` instance is the override, the same shape as `gitBrief`.

The paragraph is conditional about the tool, not about the name: the panel starts workers in projects that do not
carry `tools/state-backup.mjs`. Those workers still follow the naming rule, with a hand copy into `backups/`; a tree
that carries the tool is told to use it.

`test/state-backup-brief.test.js` reads the body a stub Runs API received and asserts that a tree run carries the
paragraph exactly once, with the `backups/` directory, the stamp shape and the tool, and that the assistant's own
turn (`anchorCwd: false`) carries neither the heading nor the text.

## Proof

`test/state-backup.test.js` proves the two claims against the filesystem:

1. after a backup, a plain listing of the state directory holds no run of thirteen digits, the copy is byte for byte
   the live file, and the live file is where it was;
2. the migration renames every epoch name, keeps every byte, leaves the live `queue.json`, `charter.md` and
   `notes.md` untouched, prints a listing with no long run, and a second apply changes nothing (a snapshot of every
   path and every byte is equal before and after).

The tools mask a long digit run in their own reports (`<digits>`), so the migration cannot reprint the shape it
exists to remove.
