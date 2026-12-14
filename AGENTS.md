# AGENTS.md — how an agent uses execviz

execviz shows how a distributed-systems execution unfolds (a bug or a normal run), step by step, in 3D (and a 2D debug view), with an
optional Russian voice-over. Everything runs locally; nothing needs a server or the internet at view time.
The tool must stay product-neutral: no product-specific types or names in the code, schema or docs.

## Make a scenario from a ticket or a task

1. Read `viewer/DSL.md` (the `execviz/1` format: actors, objects, ops, and a recipe "Writing a scenario from a ticket").
   The JSON Schema is `viewer/schema/execviz.schema.json`.
2. Write the scenario JSON. Conventions:
   - `id` is the ticket id (letters, digits, `.`, `_`, `-`), e.g. `BUG-123`.
   - `title`, `initial` and every step `text` in **Russian**, short spoken sentences, narration style.
     Keep the specific English terms as they are (`heartbeat`, `write-ahead log`, `leader election`,
     `ERR_TIMEOUT`); do not translate them. The voice reads exactly the step text.
   - Names inside `actors` / `objects` / op labels stay short and English.
   - `kind` is required. `"bug"`: the last step has `"result": true` and a `violation` on the entities that show
     the bug. `"normal"` (a run that works): the last step has `"result": true` and a `success` on what it achieves;
     no `violation`. Example: `viewer/test/fixtures/normal.json`.
     `"proof"` (a correct design): name the key events with `"ev"`, give `"claims"` (`before` / `concurrent`)
     that the compiler checks on the happens-before graph; model concurrent threads as separate actors, use `"by"`
     for who does an op and `"after"` for a continuation or a read that saw a write. Example:
     `viewer/scenarios/IGN-VACUUM.json`. Nest actors as they really are (node → engine → pool → thread): the
     player zooms into nested frames by itself.
   - Write `initial` as `<actor id> — <role>; <actor id> — <role>.`: the intro (each actor ringed and named
     before step 1) is built from it. Override per actor with `"intro": {"A": "..."}`.
   - Do not add `pronounce` for ordinary English words: the dictionaries already read and stress them. Only if a term
     is read badly (check `python tools/translit.py --explain word`), add `"pronounce": {"word": "сл+ово"}` with `+` before
     the stressed vowel; a value without `+` is stressed by the Russian model (`commit` → к+оммит), the validator warns.
3. Send it to the one entry point (validates, saves `viewer/scenarios/<id>.json`, rebuilds the bundle,
   makes the voice-over by default):

   ```
   cd viewer
   python tools/add.py scenario.json          # or: python tools/add.py - < scenario.json
   ```

   Input may also be an envelope: `{"scenario": {...}, "voice": false, "speaker": "kseniya", "overwrite": true}`.
   stdout is exactly one JSON object: `ok`, `id`, `file`, `created`, `steps`, `errors`, `warnings`, `voice`.
   Exit codes: 0 done · 1 invalid (read `errors`, fix, resend; nothing was written) · 2 file exists with other
   content (resend with `"overwrite": true` only if replacing is intended) · 3 saved, voice failed (`voice.error`).
4. Only validate: `node tools/validate.js < scenario.json`. Check all: `node tools/check.js`.
5. To attach the animation to a ticket (people without the tool): `node tools/export-svg.js <ID>` writes
   `viewer/export/<ID>.svg` — the 2D view with captions and the step list, CSS-animated, no sound, tens of KB
   (with alternatives: one file per run, `<ID>.baseline.svg`, `<ID>.<alternative>.svg`).

## Alternatives: a fix, a design variant, the code after a change

Any scenario may show up to two **alternatives** next to its **baseline** (see "Alternatives" in `viewer/DSL.md`):
`"baseline": {"name": ...}`, `"alternatives": [{"id", "name", "kind", "actors"?, "objects"?, "without"?}]`, and steps
that differ written as `{"baseline": step, "<alternative id>": step | null}` (a run without its key does the
baseline's step). Choose them by the kind:
- `bug`: the baseline is what the code does now (the ticket); an alternative is a proposed **fix** (`kind: normal`,
  with its own `success`). Show a fix when the ticket or the analysis suggests one; two fixes if two are discussed.
- `normal` / `proof`: alternatives are **design variants** (another lock policy, a queue with one writer instead of
  shared writes). A variant may have other actors: give them in `alternatives[].actors` / `objects`, and list what it
  drops in `without`.
- `diff`: the baseline is the code before the change, the alternative `after` is the PR (below).
Names are short chip labels in Russian (`"Фикс: lock на cnt"`, `"до PR"`); the step texts of each run are spoken.

**Narration** (how the story tells the alternatives; the player's user may switch it):
- if an alternative differs in **fewer than half of the steps** and **each stretch where it differs is at most 4
  steps**, give `"narration": {"blocks": [{"alternative", "from", "to", "intro", "outro"}]}` (one block per stretch,
  `from`/`to` are 1-based row numbers): the story tells it inline, right after the baseline's steps `from..to`, between
  a short `intro` ("А теперь те же шаги с фиксом: ...") and `outro` ("Возвращаемся к исполнению без lock.");
- otherwise give no blocks: the default is sequential, the whole baseline, then each alternative from its step 1.
The compiler warns when the blocks go against this rule. Examples: `viewer/scenarios/IGN-LOCKS.json` (inline),
`viewer/scenarios/RACE-1.json` (sequential, a fix and a design with other actors).

## Make diff scenarios from a change (PR, commits, uncommitted edits)

A diff scenario (`"kind": "diff"`, see "Diff" in `viewer/DSL.md`) is a scenario with the alternative `after`: one list
of steps, common ones (plain steps), changed ones (`{"baseline": step, "after": step}`), and steps only in the old or
only in the new code (`"after": null` / `{"after": step}`). It compiles into two runs, `baseline` and `after`, each
with its own `kind` (`"baseline": {"kind", "name": "до PR"}`, `"alternatives": [{"id": "after", "name": "после PR",
"kind"}]`), so either version can be shown as correct or as buggy. A fix is baseline `bug`, `after` `normal`; a PR
that brings in a race is baseline `proof|normal`, `after` `bug`. (The old `"runs": {"now", "after"}` and `"now"` keys
still compile, with a warning.) Steps point at lines on either side of the diff with
`"code": ["File.java@before:120-140", "File.java@after:150-170"]`. Do not try to cover a whole PR in one scenario.

1. Choose the source (`"source"` in the scenario; paths are relative to `viewer/`):
   - `{"mode": "files", "root": "examples/<x>/base", "patch": "examples/<x>/<x>.diff"}`: the old files plus a patch.
     Use this for a PR from another repository: download the `.diff` and the changed files at the base commit once.
     Example: `examples/ign-7527/`.
   - `{"mode": "worktree", "repo": "path"}`: uncommitted changes of a local repository.
   - `{"mode": "commits", "repo": "path", "base": "...", "head": "..."}`: a branch or a commit range.
   - `{"mode": "pr", "repo": "path", "pr": 123, "into": "main"}`: a PR fetched into a local clone; or
     `{"mode": "pr", "github": "owner/repo", "pr": 123, "dir": "examples/x"}` to download it once.
   Add `title`, `pr`, `base`, `head` for the header above the code.
2. See what the change touches: `node tools/diffsrc.js scenario.json --blocks` prints every changed block with its
   method and its line numbers on both sides. `git diff A B | node tools/diff2json.js - --list` gives a quick overview
   by file :: method.
3. Pick the paths worth a scenario: the main path of the change, plus each case with its own concurrency, async or
   cross-node behaviour (a future chain, a lock, a recovery or a stale-primary path). Read the code on both sides
   before you write the steps.
4. Write the steps as one list. Give each step that executes code its `code` refs with the real line numbers; refs to
   unchanged lines of a changed file are fine (the caller, the lock around the change). Model nested actors as they
   are (node → listener → thread) so the top-level view reads as the big picture and the player zooms into the part
   that changed. Use `"after": null` and `{"after": ...}` rows for what the change removes and adds.
   Where a step's code calls into the next step, add `"transition": {"line": N, "text": "theCall"}` to its variant
   (`file` optional, default: the step's first code ref); the compiler checks the text is on that line, the player
   lights the call and moves the code view to the next step.
5. Send it through `tools/add.py` as usual. It validates the refs against the source (file, side, line range) and
   rebuilds the bundle, and `tools/bundle.js` writes the code next to it as `scenarios/<ID>.src.js`. The voice is
   made per row (`step-NN`, `baseline-NN`, `after-NN`, and `narr-NN-intro/outro` for narration phrases).
   `node tools/export-svg.js <ID>` writes `<ID>.baseline.svg` and `<ID>.after.svg`.
6. For a large PR, make one top-level scenario of the main path plus scoped ones (ids `<PR id>` and
   `<PR id>-<CASE>`), e.g. `IGN-7527` with `IGN-27494-EXPIRED`.

## Voice-over

- Silero TTS on CPU, settings in `viewer/voice.ini` (speaker `kseniya` by default; `format = opus` writes `.ogg`).
- First-time install on a machine: `viewer/setup.bat` or `python tools/setup.py` (CPU torch, silero, cmudict, soundfile, model download).
- Regenerate one scenario: `python tools/voice.py <ID>`; see what will be read: `python tools/voice.py <ID> --print`.
- English words are transliterated deterministically (`tools/translit.py`) with Silero stress marks: a pronunciation
  lexicon (CMUdict, then misaki's US lexicon), else a split into lexicon words and English endings, else letter rules.
  Above the dictionaries: `tools/it-lexicon.txt`, general IT words read the way developers say them (id → ай+ди,
  json → дж+ейсон); only general words there, never product terms. A single word of one scenario: `pronounce`.
  `python tools/translit.py --explain word`.
  Do not regenerate voice for all scenarios unless asked; it takes time.

## Embed the player

`ExecViz.mount(element, options)` (`viewer/src/app.js`) puts a player into any element (options `version` /
`alternative` and `narration`, commands `execviz.setAlternative` / `execviz.setNarration`); everything stays under the root
`.execviz` (no ids, no global CSS). A page, iframe or webview that is only the player uses `index.html` (`src/boot.js`)
with URL / `data-*` options and talks `execviz.*` postMessage: commands in, events out, including `execviz.code` (the
file, lines and substrings of each step, for an editor). Options, API and the message tables: README, "Встраивание".
Examples: `viewer/embed/` (page.html, iframe.html, vscode/). Keep it CSP-clean: no inline scripts or handlers, no
`style=""` in markup (set `element.style`), no eval; `test/embed.test.js` checks this.

## Change the tool

- Code: `viewer/src` (engine, DSL compiler, 2D/3D renderers, app, embedding), `viewer/tools`.
- After DSL changes: `node tools/gen-schema.js`; after scenario changes: `node tools/bundle.js`.
- Tests: `cd viewer && node --test test/*.test.js` (Node 18+). They use `test/fixtures/*.json` (a bug and a normal run) and, when
  present, every file in `scenarios/`.
- Not in git (see `.gitignore`): scenarios, the bundle, audio, the task/ticket files, images and screenshots,
  venvs and caches. Never add them.
