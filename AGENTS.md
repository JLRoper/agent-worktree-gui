# AGENTS.md

A repo AGENTS.md reaches a worker only when its brief names it. The per-run cwd patch that
would load it is unapplied, and native injection is unproven, so do not assume any worker
has read it.

## The eight rules

1. An initiative has two lists: attached TREES are subject membership and drive the row
   label, WAVES are plans whose members are exactly the tasks carrying that waveId - no
   wave record lists its members. Read both with GET /api/initiatives.

2. Row ids are PER-ASSISTANT: never join on a bare id, carry owner plus tree path, which is
   why member keys read 574@c:.... GET /api/jobs names each card's assistantId.

3. Filing a card: POST /api/assistant/queue {action:"edit", id, wave} and null or empty to
   remove.

4. Attaching a tree: POST /api/initiatives/move {tree, initiative, action:"add"|"remove"}.

5. Wave assignment: the creator decides, default the initiative latest wave, prefer the wave
   whose task made the new row necessary. POST /api/assistant/queue {action:"edit", id, wave}.

6. Two module-separation initiatives exist (public/ and lib/): pick by the file being split,
   never by name similarity. GET /api/initiatives, then POST /api/initiatives/move.

7. Attachments accrete: a closed wave never prunes its trees, so removing a landed tree is
   cleanup, not a decision. POST /api/initiatives/move {tree, initiative, action:"remove"}.

8. Never write into another assistant queue: a row belongs to its creator; a done row can
   still be carded after the fact. Name your own assistantId on POST /api/assistant/queue,
   never another's.

## Calls

| call | what it changes |
|---|---|
| GET /api/initiatives | both lists: attached trees and waves |
| GET /api/jobs | the run cards, each with its assistantId |
| POST /api/assistant/queue | a card: edit, and wave to join or leave |
| POST /api/initiatives/move | a tree: action add or remove |

The batched gate: `npm run test:batches` runs the suite as four bounded `node --test --test-force-exit` batches from `tools/test-batches.mjs`, and `npm run test:batch1` through `test:batch4` run one batch each. The gate is `npm run test:changed` plus the row's `verify:<surface>`; `npm run test:batch<N>` when the row names a batch; never `npm test` unless the row asks for the full suite, and then `npm run test:full` (`npm test` refuses and exits 1).

## Long version

The two-list diagram, the per-assistant id hazard, the member key and a worked example:
[docs/initiatives-and-waves.md](docs/initiatives-and-waves.md).

State backups, the short stamp under `backups/`, and the migration that repairs epoch names:
[docs/state-backups.md](docs/state-backups.md).
