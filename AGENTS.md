# AGENTS.md — how an agent uses execviz

execviz shows how a distributed-systems bug unfolds, step by step, in 3D (and a 2D debug view), with an
optional Russian voice-over. Everything runs locally; nothing needs a server or the internet at view time.
The tool must stay product-neutral: no product-specific types or names in the code, schema or docs.

## Make a scenario from a ticket

1. Read `viewer/DSL.md` (the `execviz/1` format: actors, objects, ops, and a recipe "Writing a scenario from a ticket").
   The JSON Schema is `viewer/schema/execviz.schema.json`.
2. Write the scenario JSON. Conventions:
   - `id` is the ticket id (letters, digits, `.`, `_`, `-`), e.g. `BUG-123`.
   - `title`, `initial` and every step `text` in **Russian**, short spoken sentences, narration style.
     Keep the specific English terms as they are (`heartbeat`, `write-ahead log`, `leader election`,
     `ERR_TIMEOUT`); do not translate them. The voice reads exactly the step text.
   - Names inside `actors` / `objects` / op labels stay short and English.
   - The last step has `"result": true` and a `violation` on the entities that show the bug.
   - Write `initial` as `<actor id> — <role>; <actor id> — <role>.`: the intro (each actor ringed and named
     before step 1) is built from it. Override per actor with `"intro": {"A": "..."}`.
   - If a term is read badly, add `"pronounce": {"word": "сл+ово"}` (`+` before the stressed vowel).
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

## Voice-over

- Silero TTS on CPU, settings in `viewer/voice.ini` (speaker `kseniya` by default; `format = opus` writes `.ogg`).
- First-time install on a machine: `viewer/setup.bat` or `python tools/setup.py` (CPU torch, silero, cmudict, soundfile, model download).
- Regenerate one scenario: `python tools/voice.py <ID>`; see what will be read: `python tools/voice.py <ID> --print`.
- English words are transliterated deterministically (`tools/translit.py`, CMUdict + rules) with Silero stress marks.
  Do not regenerate voice for all scenarios unless asked; it takes time.

## Change the tool

- Code: `viewer/src` (engine, DSL compiler, 2D/3D renderers, app), `viewer/tools`.
- After DSL changes: `node tools/gen-schema.js`; after scenario changes: `node tools/bundle.js`.
- Tests: `cd viewer && node --test test/*.test.js` (Node 18+). They use `test/fixtures/demo.json` and, when
  present, every file in `scenarios/`.
- Not in git (see `.gitignore`): scenarios, the bundle, audio, the task/ticket files, images and screenshots,
  venvs and caches. Never add them.
