# execviz DSL (`execviz/1`) — guide for scenario authors (agents)

A scenario is one JSON file. The machine-readable contract is
[`schema/execviz.schema.json`](schema/execviz.schema.json) (JSON Schema 2020-12, generated from `src/dsl.js`).
Everything is **closed**: unknown types, ops, fields, states of actors and references to entities that do
not exist (or were already destroyed) are errors. Check a file with `node tools/check.js path/to/file.json`.

The DSL contains only **types**. Every concrete name (node A, job j1, "mutex M", "ERR_TIMEOUT") lives in the scenario.

## Shape

```json
{
  "dsl": "execviz/1",
  "id": "TICKET-1",
  "title": "one line",
  "initial": "initial conditions in prose (optional)",
  "actors":  [{"id": "A", "type": "node", "name": "node A"}, {"id": "h", "type": "component", "name": "handler", "in": "A"}],
  "objects": [{"id": "tx0", "type": "transaction", "at": "A", "state": "active"}],
  "links":   [{"type": "holds", "from": "tx0", "to": "lk"}],
  "steps": [
    {"at": "t1", "text": "what happens, in the words of the scenario", "ops": [ {"op": "...", "...": "..."} ]},
    {"text": "result: ...", "result": true, "ops": [{"op": "violation", "at": ["lk"], "text": "what is broken"}]}
  ]
}
```

* The voice-over (`tools/voice.py`) reads **exactly the step `text`**, the same words as on screen. Write `text`
  as a narrator would say it, in the language of the voice, keeping technical terms, letters and digits in English
  (`heartbeat timeout`, `retry`, `FAILED`, `j1`); do not translate them. `tools/translit.py` turns them into
  Russian-accent Cyrillic for the voice by fixed rules (no LLM, no product word lists): words by their dictionary
  pronunciation (CMUdict), single letters and consonant runs by English letter names, numbers in Russian:

  | in `text` | the voice says |
  |---|---|
  | `computer`, `hello world` | комп+ютер, хел+оу у+орлд |
  | `guitar`, `cat`, `BANANA` | гит+ар, кэт, бан+эна |
  | `x1`, `v2`, node `B`, `XY+Z` | экс один, ви два, нода би, экс уай плюс зед |

  Check it without TTS: `python tools/voice.py ID --print`. When a word comes out wrong, fix only that word for the
  voice with the scenario-level `"pronounce": {"queue": "кью"}`; the screen keeps the original word.
* **Intro.** Before step 1 the viewer introduces every top-level actor: it rings the actor and says one short
  phrase about it (voiced like the steps). The phrase is deterministic: `"intro": {"A": "..."}` if given (`""` leaves
  that actor out); else the part of `initial` that starts with the actor id (`"initial": "A — leader; B — follower."`
  gives «Нода A — leader.»); else a phrase from the actor's type, name and what is on it at the start.
  So write `initial` as `<id> — <role>; <id> — <role>.` to get a good intro for free.
  In the player the intro items are steps `0.1`, `0.2`, … on the same timeline: in the step list, on the scrub bar,
  for prev/next and step mode.
* One scenario step = one DSL step. `at` is the moment label (`t1`, `t2`...), `text` is the step itself.
* The last step is the result and **must** contain a `violation` op (a scenario without one is rejected).
* Objects live **at** an actor or inside another object (`"at": "R1"` puts a record into replica R1).
  Child actors live **in** a node (`"in": "A"`). Layout is derived from this; never give coordinates.

## Types

| Actors (`actors[].type`) | meaning |
|---|---|
| `node` | process / host / server instance |
| `client` | external caller: user, application, driver |
| `service` | cluster-wide service or replicated group seen as one actor |
| `component` | logical subsystem inside a node (manager, handler, scheduler, monitor) |
| `thread` | thread, thread pool, worker |
| `timer` | scheduled task / periodic tick |
| `clock` | wall, monotonic or logical clock |
| `harness` | test, operator, tool driving the system |

Actor states (closed): `up` (default), `busy`, `blocked`, `paused`, `partitioned`, `restarting`, `down`, `stopped`.

| Objects (`objects[].type`, `create.type`) | meaning |
|---|---|
| `transaction` | unit of work with a lifecycle |
| `lock` | lock or lock queue on a resource |
| `record` | row / key / version / uncommitted write |
| `replica` | copy of a replicated group (shard, partition) on a node |
| `log` | log entry / index of a replicated log |
| `snapshot` | snapshot or checkpoint |
| `future` | future / promise / pending callback |
| `state` | in-memory or persisted metadata, context, cache |
| `config` | configuration / membership / ownership, incl. time-limited grants such as leases |
| `storage` | storage engine, data store, file |
| `counter` | quota, limit, resource counter, sequence number |
| `value` | plain value, timestamp, result |
| `error` | error / status returned to someone |

Object states are free text (`PENDING`, `held X`, `v1`...). The colour is derived from the words
(abort/fail/lost/expired → red, pending/waiting/in flight → amber, committed/applied/held → cyan);
override with `"tone": "ok" | "warn" | "bad" | "neutral"` only when the words mislead.
`"volatile": true` marks an object that is lost when its node crashes, stops or restarts.

Relations (`link.type`): `holds`, `waits`, `depends`, `replicates`, `member`, `subscribes`, `refers`.

## Ops

| op | fields (required **bold**) | effect |
|---|---|---|
| `create` | **id, type, at**, name, state, attrs, volatile, tone | a new object appears |
| `set` | **id**, state, attrs, name, tone | change state / badges |
| `move` | **id, to**, state | object moves to another owner (config, snapshot, replica) |
| `destroy` | **id**, lost, text | object disappears (`lost: true` = data loss, drawn red) |
| `send` | **from, to**, id, label, kind, arrive | message flies from → to. `arrive: false` keeps it in flight |
| `deliver` / `drop` | **id**, text | finish / lose an in-flight message |
| `link` / `unlink` | **type, from, to**, id, label | add / remove a relation |
| `acquire` / `release` | **by, lock**, mode | `holds` link + lock state |
| `wait` / `wake` | **by, on**, label | `waits` link (pulsing amber) |
| `complete` / `fail` / `timeout` | **id**, state, text | finish a future / transaction with a flash |
| `crash` / `stop` / `restart` | **id**, text | actor down; volatile objects inside are lost; in-flight messages to it are dropped |
| `pause` / `resume` | **id** | GC pause, stalled component |
| `partition` / `heal` | **id** | actor cut off from the others |
| `wipe` | **id**, keep, text | everything inside the actor/object is destroyed except `keep` |
| `clock` | **id, jump**, text | clock jump (e.g. `"-5s"`) |
| `note` | **text**, at | explanation pinned to the step |
| `violation` | **text**, at (id or list) | marks where and how it breaks; the entities stay red |

## Writing a scenario from a ticket

1. List actors: every node, client, test and every component/thread the steps name as doing something.
2. List objects that exist before step 1 (`objects`) — everything else is `create`d in the step it appears.
3. Translate each step into ops. Prefer the ops with meaning (`acquire`, `wait`, `timeout`, `crash`) over `set`.
4. Put `violation` on the entities that show the bug (the lock that stays held, the future that never completes).
5. Run `python tools/add.py file.json` (validates, saves, voices), or only check it: `node tools/check.js file.json`.

## Adding a scenario with one command

`tools/add.py` is the one entry point for an agent: send a JSON, get a JSON back. It validates the scenario with the
viewer's own compiler, writes `scenarios/<id>.json`, rebuilds `scenarios.bundle.js` and makes the voice-over
(on by default; speaker, effect and model come from `voice.ini`). Everything runs locally.

```
python tools/add.py scenario.json          # or: python tools/add.py - < scenario.json
```

Input: the scenario object itself, or an envelope with options (command-line flags `--no-voice`, `--speaker`,
`--effect`, `--overwrite` win over it):

```json
{"scenario": {"dsl": "execviz/1", "id": "BUG-1", "...": "..."}, "voice": true, "speaker": "kseniya", "effect": "none", "overwrite": false}
```

Output: exactly one JSON object on stdout (progress goes to stderr):

```json
{"ok": true, "id": "BUG-1", "file": "scenarios/BUG-1.json", "created": true, "steps": 5, "errors": [], "warnings": [],
 "voice": {"ok": true, "speaker": "kseniya", "effect": "none", "dir": "audio/BUG-1", "seconds": 61.2}}
```

| exit | meaning |
|---|---|
| 0 | saved (and voiced, unless `voice: false`) |
| 1 | invalid input or scenario: `errors` lists every problem, nothing is written |
| 2 | `scenarios/<id>.json` exists with other content: resend with `"overwrite": true` |
| 3 | saved, but the voice failed: `voice.error` says why (e.g. torch not installed) |

`id` is required for saving (letters, digits, `.`, `_`, `-`). Only validation: `node tools/validate.js < scenario.json`.

## Why these types

The taxonomy follows common classes of distributed-system failures. How they look:

| class | pattern | shown as |
|---|---|---|
| lost release / leaked ownership | the owner disappears before giving a resource back | lock stays held, red, waiters pile up |
| hang | a future is never completed | amber future, `waits` link pulses forever |
| deadlock / starvation | a cycle of `waits` | cycle of amber links, all marked red |
| race / lost update | two writers interleave and one update is lost | value overwritten, violation on the record |
| stale leader / stale read | a decision made on an old view is applied after the view changed | `move`d `config`, stale `config` state |
| data loss | the only copy is deleted | `wipe` / `destroy lost`, red cross |
| wrong error / outcome | the caller is told X, the system did Y | `error` object vs record state |
| leak | state that nothing removes | object stays, marked `leaked` |
| clock problems | clock jump, GC pause | `clock`, `pause` flashes |
| use after close / crash | write after shutdown | `crash` flash, node down |
