/*
 * execviz DSL: vocabulary, validation and compilation of a scenario into
 * per-step snapshots. No dependencies; works as a classic browser script
 * (window.ExecViz.dsl) and as a CommonJS module in Node (tests).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.ExecViz = root.ExecViz || {}).dsl = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 'execviz/1';

  // ---- Closed vocabulary: only types live in the DSL, names live in scenarios.
  const ACTOR_TYPES = {
    node: 'process / host / server instance',
    client: 'external caller: user, application, driver',
    service: 'cluster-wide service or replicated group seen as one actor',
    component: 'logical subsystem inside a node (manager, handler, scheduler, monitor)',
    thread: 'thread, thread pool, worker',
    timer: 'scheduled task / periodic tick',
    clock: 'wall, monotonic or logical clock',
    harness: 'test, operator, tool driving the system'
  };
  const OBJECT_TYPES = {
    transaction: 'unit of work with a lifecycle',
    lock: 'lock or lock queue on a resource',
    record: 'row / key / version / uncommitted write',
    replica: 'copy of a replicated group (shard, partition) on a node',
    log: 'log entry / index of a replicated log',
    snapshot: 'snapshot or checkpoint',
    future: 'future / promise / pending callback',
    state: 'in-memory or persisted metadata, context, cache',
    config: 'configuration / membership / ownership, incl. time-limited grants such as leases',
    storage: 'storage engine, data store, file',
    counter: 'quota, limit, resource counter, sequence number',
    value: 'plain value, timestamp, result',
    error: 'error / status returned to someone'
  };
  const RELATION_TYPES = {
    holds: 'owns a lock / resource',
    waits: 'waits for a lock / future / actor',
    depends: 'depends on another entity',
    replicates: 'replication / follow link',
    member: 'member of a group / configuration',
    subscribes: 'subscription / watch',
    refers: 'generic reference'
  };
  const ACTOR_STATES = ['up', 'busy', 'blocked', 'paused', 'partitioned', 'restarting', 'down', 'stopped'];
  const TONES = ['neutral', 'ok', 'warn', 'bad'];

  // Ops: required / optional fields. Every reference field is checked.
  const OPS = {
    create:    { req: ['id', 'type', 'at'], opt: ['name', 'state', 'attrs', 'volatile', 'tone'], refs: ['at'] },
    set:       { req: ['id'], opt: ['state', 'attrs', 'name', 'tone'], refs: ['id'] },
    move:      { req: ['id', 'to'], opt: ['state', 'tone'], refs: ['id', 'to'] },
    destroy:   { req: ['id'], opt: ['text', 'lost'], refs: ['id'] },
    send:      { req: ['from', 'to'], opt: ['id', 'label', 'kind', 'arrive'], refs: ['from', 'to'] },
    deliver:   { req: ['id'], opt: [], refs: [] },
    drop:      { req: ['id'], opt: ['text'], refs: [] },
    link:      { req: ['type', 'from', 'to'], opt: ['id', 'label'], refs: ['from', 'to'] },
    unlink:    { req: [], opt: ['id', 'type', 'from', 'to'], refs: [] },
    acquire:   { req: ['by', 'lock'], opt: ['mode'], refs: ['by', 'lock'] },
    release:   { req: ['by', 'lock'], opt: [], refs: ['by', 'lock'] },
    wait:      { req: ['by', 'on'], opt: ['label'], refs: ['by', 'on'] },
    wake:      { req: ['by', 'on'], opt: [], refs: ['by', 'on'] },
    complete:  { req: ['id'], opt: ['state', 'text'], refs: ['id'] },
    fail:      { req: ['id'], opt: ['state', 'text'], refs: ['id'] },
    timeout:   { req: ['id'], opt: ['state', 'text'], refs: ['id'] },
    crash:     { req: ['id'], opt: ['text'], refs: ['id'] },
    stop:      { req: ['id'], opt: ['text'], refs: ['id'] },
    restart:   { req: ['id'], opt: ['text'], refs: ['id'] },
    pause:     { req: ['id'], opt: ['text'], refs: ['id'] },
    resume:    { req: ['id'], opt: [], refs: ['id'] },
    wipe:      { req: ['id'], opt: ['keep', 'text'], refs: ['id'] },
    partition: { req: ['id'], opt: ['text'], refs: ['id'] },
    heal:      { req: ['id'], opt: [], refs: ['id'] },
    clock:     { req: ['id', 'jump'], opt: ['text'], refs: ['id'] },
    note:      { req: ['text'], opt: ['at'], refs: ['at'] },
    violation: { req: ['text'], opt: ['at'], refs: [] }
  };

  // Allowed fields of every structure: anything else is an error, so an author cannot invent entities or fields.
  const FIELDS = {
    scenario: ['dsl', 'id', 'title', 'summary', 'initial', 'intro', 'pronounce', 'invariants', 'actors', 'objects', 'links', 'steps'],
    actor: ['id', 'type', 'name', 'in', 'state', 'attrs'],
    object: ['id', 'type', 'name', 'at', 'state', 'attrs', 'volatile', 'tone'],
    link: ['id', 'type', 'from', 'to', 'label'],
    invariant: ['id', 'text'],
    step: ['at', 'text', 'ops', 'result']
  };

  const TONE_RULES = [
    ['bad', /abort|fail|lost|error|expired|stale|orphan|leak|wiped|crash|down|hang|denied|overload|timed.?out|violat|reject|killed|destroy|missing|empty|dead|never/i],
    ['warn', /pending|finishing|waiting|blocked|queued|slow|paused|throttl|restart|in.?flight|lagging|abandoned|busy|behind|retry|unknown|suspect/i],
    ['ok', /commit|applied|granted|held|leader|primary|up|done|success|ok|active|stable|final|ready|valid|running|fresh/i]
  ];

  function toneOf(state, explicit) {
    if (explicit && TONES.includes(explicit)) return explicit;
    if (state == null || state === '') return 'neutral';
    for (const [tone, re] of TONE_RULES) if (re.test(String(state))) return tone;
    return 'neutral';
  }

  const isActorType = (t) => Object.prototype.hasOwnProperty.call(ACTOR_TYPES, t);
  const isObjectType = (t) => Object.prototype.hasOwnProperty.call(OBJECT_TYPES, t) || t === 'message';
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // Expand ops into a list of ids they touch (for highlighting).
  function touched(op) {
    const ids = [];
    for (const k of ['id', 'at', 'to', 'from', 'by', 'on', 'lock']) {
      const v = op[k];
      if (typeof v === 'string') ids.push(v);
    }
    if (op.op === 'violation' && Array.isArray(op.at)) ids.push(...op.at);
    return ids;
  }

  // ---- Intro: before step 1 every top-level actor is shown with a ring and one short phrase about it.
  // Deterministic, no LLM: scenario.intro[id] if given; else the part of `initial` that starts with the actor
  // ("A — primary of the data"); else a phrase built from the actor's type and what is on it at the start.
  const INTRO_WORD = { node: 'Нода', client: 'Клиент', service: 'Сервис', component: 'Компонент', thread: 'Поток', timer: 'Таймер', clock: 'Часы', harness: 'Тест' };
  function introOf(sc) {
    const actors = (sc.actors || []).filter((a) => a && !a.in);
    const parts = String(sc.initial || '').split(/;|\.(?:\s|$)/).map((x) => x.trim()).filter(Boolean);
    const out = [];
    for (const a of actors) {
      const word = INTRO_WORD[a.type] || 'Актор';
      let text = sc.intro && Object.prototype.hasOwnProperty.call(sc.intro, a.id) ? sc.intro[a.id].trim() : null;
      if (text === '') continue;
      if (text == null) {
        const esc = a.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const hit = parts.find((p) => new RegExp('^' + esc + '\\s*[—–:-]\\s*\\S').test(p));
        if (hit) text = `${word} ${a.id} — ${hit.replace(new RegExp('^' + esc + '\\s*[—–:-]\\s*'), '')}.`;
      }
      if (text == null) {
        const inside = (sc.objects || []).filter((o) => o && o.at === a.id).map((o) => (o.name || o.id) + (o.state ? ` — ${o.state}` : ''));
        const subs = (sc.actors || []).filter((c) => c && c.in === a.id).map((c) => c.name || c.id);
        const name = a.name && a.name !== a.id ? `: ${a.name}` : '';
        const here = [...subs, ...inside];
        text = `${word} ${a.id}${name}.` + (here.length ? ` Здесь ${here.join(', ')}.` : '');
      }
      out.push({ id: a.id, text: /[.!?…]$/.test(text) ? text : text + '.' });
    }
    return out;
  }

  /**
   * Validate and compile. Returns {errors, warnings, model}.
   * model = { meta, decl: {id: declaration}, order: [ids], steps: [...], snaps: [...] }
   */
  function compile(sc) {
    const errors = [];
    const warnings = [];
    const err = (where, msg) => errors.push(where + ': ' + msg);

    if (!sc || typeof sc !== 'object') return { errors: ['scenario: not an object'], warnings, model: null };
    if (sc.dsl !== VERSION) err('scenario', `"dsl" must be "${VERSION}"`);
    if (typeof sc.title !== 'string' || !sc.title) err('scenario', '"title" is required');
    if (!Array.isArray(sc.actors) || sc.actors.length === 0) err('scenario', '"actors" must be a non-empty array');
    if (!Array.isArray(sc.steps) || sc.steps.length === 0) err('scenario', '"steps" must be a non-empty array');
    const onlyKeys = (o, allowed, where) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) if (!allowed.includes(k)) err(where, `unknown field "${k}" (allowed: ${allowed.join(', ')})`); };
    onlyKeys(sc, FIELDS.scenario, 'scenario');
    if (!Array.isArray(sc.actors) || !Array.isArray(sc.steps)) return { errors, warnings, model: null };
    sc.actors.forEach((a, i) => onlyKeys(a, FIELDS.actor, `actors[${i}]`));
    (sc.objects || []).forEach((o, i) => onlyKeys(o, FIELDS.object, `objects[${i}]`));
    (sc.links || []).forEach((l, i) => onlyKeys(l, FIELDS.link, `links[${i}]`));
    (sc.invariants || []).forEach((v, i) => onlyKeys(v, FIELDS.invariant, `invariants[${i}]`));
    sc.steps.forEach((st, i) => onlyKeys(st, FIELDS.step, `steps[${i}]`));
    if (errors.length) return { errors, warnings, model: null };

    const decl = {};      // every entity ever declared (first declaration wins for type)
    const order = [];
    const snap0 = { ents: {}, links: {}, msgs: {}, violations: [], notes: [] };

    function declare(e, where) {
      if (!e.id || typeof e.id !== 'string') { err(where, 'entity without "id"'); return false; }
      if (decl[e.id] && decl[e.id].type !== e.type) { err(where, `id "${e.id}" re-declared with another type`); return false; }
      if (!decl[e.id]) { decl[e.id] = { id: e.id, type: e.type, kind: isActorType(e.type) ? 'actor' : 'object', name: e.name || e.id, homes: [] }; order.push(e.id); }
      return true;
    }
    const addHome = (id, home) => { const d = decl[id]; if (d && home && !d.homes.includes(home)) d.homes.push(home); };

    // Actors
    sc.actors.forEach((a, i) => {
      const w = `actors[${i}]`;
      if (!isActorType(a.type)) { err(w, `unknown actor type "${a.type}" (allowed: ${Object.keys(ACTOR_TYPES).join(', ')})`); return; }
      if (snap0.ents[a.id]) { err(w, `duplicate id "${a.id}"`); return; }
      if (!declare(a, w)) return;
      const st = a.state || 'up';
      if (!ACTOR_STATES.includes(st)) err(w, `actor state "${st}" not in ${ACTOR_STATES.join('|')}`);
      snap0.ents[a.id] = { alive: true, state: st, at: a.in || null, attrs: clone(a.attrs || {}), name: a.name || a.id, tone: toneOf(st), violated: false, volatile: false, mark: null };
      addHome(a.id, a.in || null);
    });
    sc.actors.forEach((a, i) => {
      if (a.in) {
        if (!snap0.ents[a.in] || decl[a.in].kind !== 'actor') err(`actors[${i}]`, `"in" refers to unknown actor "${a.in}"`);
        if (a.in === a.id) err(`actors[${i}]`, 'actor inside itself');
      }
    });
    // Objects (initial)
    (sc.objects || []).forEach((o, i) => {
      const w = `objects[${i}]`;
      if (!isObjectType(o.type) || o.type === 'message') { err(w, `unknown object type "${o.type}" (allowed: ${Object.keys(OBJECT_TYPES).join(', ')})`); return; }
      if (snap0.ents[o.id]) { err(w, `duplicate id "${o.id}"`); return; }
      if (!o.at || !snap0.ents[o.at]) { err(w, `"at" must name an existing actor or object, got "${o.at}"`); return; }
      if (!declare(o, w)) return;
      snap0.ents[o.id] = { alive: true, state: o.state || '', at: o.at, attrs: clone(o.attrs || {}), name: o.name || o.id, tone: toneOf(o.state, o.tone), violated: false, volatile: !!o.volatile, mark: null };
      addHome(o.id, o.at);
    });
    (sc.links || []).forEach((l, i) => {
      const w = `links[${i}]`;
      if (!RELATION_TYPES[l.type]) err(w, `unknown relation type "${l.type}"`);
      else if (!snap0.ents[l.from] || !snap0.ents[l.to]) err(w, `link endpoints must exist ("${l.from}" -> "${l.to}")`);
      else { const id = l.id || `${l.type}:${l.from}>${l.to}`; snap0.links[id] = { type: l.type, from: l.from, to: l.to, label: l.label || '', alive: true }; }
    });
    if (sc.intro !== undefined) {
      if (!sc.intro || typeof sc.intro !== 'object' || Array.isArray(sc.intro)) err('intro', 'must be an object: {"actor id": "what to say about it"}');
      else for (const [k, v] of Object.entries(sc.intro)) {
        if (!(sc.actors || []).some((a) => a && a.id === k)) err('intro', `"${k}" is not an actor id`);
        if (typeof v !== 'string') err('intro', `"${k}": must be a string ("" leaves the actor out)`);
      }
    }
    if (sc.pronounce !== undefined) {
      if (!sc.pronounce || typeof sc.pronounce !== 'object' || Array.isArray(sc.pronounce)) err('pronounce', 'must be an object: {"word": "how to say it"}');
      else for (const [k, v] of Object.entries(sc.pronounce)) if (typeof v !== 'string' || !v.trim() || !k.trim()) err('pronounce', `"${k}": the pronunciation must be a non-empty string`);
    }
    const invariantIds = new Set((sc.invariants || []).map((x) => x.id));

    // Steps
    const snaps = [snap0];
    const steps = [];
    let msgSeq = 0;
    let cur = snap0;
    let violationCount = 0;

    sc.steps.forEach((step, si) => {
      const w = `steps[${si}]`;
      const next = clone(cur);
      next.notes = [];
      // messages delivered/dropped in the previous step are gone now
      for (const [id, m] of Object.entries(next.msgs)) if (m.status !== 'inflight') delete next.msgs[id];
      // flags that only last one step
      for (const e of Object.values(next.ents)) e.mark = null;
      const events = [];
      const desc = [];
      const touchedIds = new Set();
      const top = (id) => { let o = id, g = 0; while (next.ents[o] && next.ents[o].at && g++ < 50) o = next.ents[o].at; return o; };
      const nm = (id) => {
        const n = (next.ents[id] && next.ents[id].name) || (decl[id] && decl[id].name) || id;
        if (!next.ents[id]) return n;
        const twins = Object.entries(next.ents).some(([o, x]) => o !== id && x.name === n && (x.alive || o === id));
        const t = top(id);
        return twins && t !== id ? `${n} on ${(next.ents[t] && next.ents[t].name) || t}` : n;
      };
      const q = (s) => `«${s}»`;
      const stTxt = (s) => (s ? `, state ${s}` : '');
      const describeOp = (op, prev, evs) => {
        const e = op.id ? next.ents[op.id] : null;
        const out = (s) => desc.push(s);
        switch (op.op) {
          case 'create': out(`${(e && e.name) || op.id} appears in ${nm(op.at)}${stTxt(e && e.state)}`); break;
          case 'set':
            if (prev && e && prev.state !== e.state) out(`${nm(op.id)}: ${prev.state || '—'} → ${e.state || '—'}`);
            else if (op.attrs) out(`${nm(op.id)}: ${Object.entries(op.attrs).map(([k, v]) => k + ' = ' + v).join(', ')}`);
            else if (op.name && prev) out(`${prev.name} is now ${op.name}`);
            break;
          case 'complete': out(`${nm(op.id)} completes${stTxt(e && e.state)}`); break;
          case 'fail': out(`${nm(op.id)} fails${stTxt(e && e.state)}`); break;
          case 'timeout': out(`${nm(op.id)} times out${stTxt(e && e.state)}`); break;
          case 'move': out(`${nm(op.id)} moves from ${nm(prev && prev.at)} to ${nm(op.to)}`); break;
          case 'destroy': out(`${nm(op.id)} ${op.lost ? 'is lost' : 'is removed'}${op.text ? ': ' + op.text : ''}`); break;
          case 'send': out(`${nm(op.from)} sends ${q(op.label || 'message')} to ${nm(op.to)}${op.arrive === false ? ', it stays in flight' : ''}`); break;
          case 'deliver': { const m = next.msgs[op.id]; out(`${q((m && m.label) || op.id)} reaches ${nm(m && m.to)}`); break; }
          case 'drop': { const m = next.msgs[op.id]; out(`${q((m && m.label) || op.id)} is lost on the way to ${nm(m && m.to)}`); break; }
          case 'link': out(`${nm(op.from)} ${op.type} ${nm(op.to)}${op.label ? ' (' + op.label + ')' : ''}`); break;
          case 'unlink': out(`${nm(op.from)} no longer ${op.type} ${nm(op.to)}`); break;
          case 'acquire': out(`${nm(op.by)} takes ${nm(op.lock)}${op.mode ? ' in mode ' + op.mode : ''}`); break;
          case 'release': out(`${nm(op.by)} releases ${nm(op.lock)}`); break;
          case 'wait': out(`${nm(op.by)} starts waiting on ${nm(op.on)}${op.label ? ' (' + op.label + ')' : ''}`); break;
          case 'wake': out(`${nm(op.by)} stops waiting on ${nm(op.on)}`); break;
          case 'crash': out(`${nm(op.id)} crashes`); break;
          case 'stop': out(`${nm(op.id)} stops`); break;
          case 'restart': out(`${nm(op.id)} restarts`); break;
          case 'pause': out(`${nm(op.id)} pauses`); break;
          case 'resume': out(`${nm(op.id)} resumes`); break;
          case 'partition': out(`${nm(op.id)} is cut off from the others`); break;
          case 'heal': out(`${nm(op.id)} is reachable again`); break;
          case 'wipe': out(`everything inside ${nm(op.id)} is wiped${op.keep && op.keep.length ? ' except ' + op.keep.map(nm).join(', ') : ''}`); break;
          case 'clock': out(`${nm(op.id)} jumps ${op.jump}`); break;
          default: break; // note and violation have their own boxes
        }
        if (op.op !== 'destroy') {
          const lost = evs.filter((v) => v.kind === 'destroy' && v.how).map((v) => nm(v.id));
          if (lost.length) desc.push(`lost with it: ${lost.join(', ')}`);
          const dropped = evs.filter((v) => v.kind === 'drop' && op.op !== 'drop').map((v) => q((next.msgs[v.id] && next.msgs[v.id].label) || v.id));
          if (dropped.length) desc.push(`messages in flight are lost: ${dropped.join(', ')}`);
        } else {
          const lost = evs.filter((v) => v.kind === 'destroy' && v.how).map((v) => nm(v.id));
          if (lost.length) desc.push(`removed with it: ${lost.join(', ')}`);
        }
      };
      if (typeof step.text !== 'string' || !step.text) err(w, '"text" is required');
      if (!Array.isArray(step.ops)) { err(w, '"ops" must be an array'); steps.push({ at: step.at || '', text: step.text || '', events, desc, touched: [], result: !!step.result }); snaps.push(next); cur = next; return; }

      const live = (id) => next.ents[id] && next.ents[id].alive;
      const need = (ow, id, what) => { if (!live(id)) { err(ow, `${what} "${id}" does not exist (or was destroyed) at this step`); return false; } return true; };
      const kindOf = (id) => decl[id] && decl[id].kind;
      const setState = (id, state, tone) => {
        const e = next.ents[id];
        if (state === undefined) return;
        if (kindOf(id) === 'actor' && !ACTOR_STATES.includes(state)) err(w, `actor state "${state}" not in ${ACTOR_STATES.join('|')}`);
        e.state = state; e.tone = toneOf(state, tone);
      };
      const dropChildren = (actorId, pred, how) => {
        for (const [id, e] of Object.entries(next.ents)) {
          if (!e.alive || kindOf(id) !== 'object') continue;
          // walk ownership chain up to the actor's top
          let owner = e.at; let hit = false; let guard = 0;
          while (owner && guard++ < 50) { if (owner === actorId) { hit = true; break; } owner = next.ents[owner] ? next.ents[owner].at : null; }
          if (hit && pred(id, e)) { e.alive = false; e.lost = true; events.push({ kind: 'destroy', id, lost: true, how }); }
        }
        for (const [lid, l] of Object.entries(next.links)) if (l.alive && (!live(l.from) || !live(l.to))) { l.alive = false; }
      };

      step.ops.forEach((op, oi) => {
        const ow = `${w}.ops[${oi}]`;
        const spec = OPS[op && op.op];
        if (!spec) { err(ow, `unknown op "${op && op.op}" (allowed: ${Object.keys(OPS).join(', ')})`); return; }
        for (const k of spec.req) if (op[k] === undefined || op[k] === '') err(ow, `"${op.op}" requires "${k}"`);
        for (const k of Object.keys(op)) if (k !== 'op' && !spec.req.includes(k) && !spec.opt.includes(k)) err(ow, `unknown field "${k}" for "${op.op}" (allowed: ${spec.req.concat(spec.opt).join(', ')})`);
        touched(op).forEach((id) => touchedIds.add(id));
        const prevEnt = op.id && next.ents[op.id] ? { state: next.ents[op.id].state, at: next.ents[op.id].at, name: next.ents[op.id].name } : null;
        const evBefore = events.length;

        switch (op.op) {
          case 'create': {
            if (!isObjectType(op.type) || op.type === 'message') { err(ow, `unknown object type "${op.type}"`); return; }
            if (live(op.id)) { err(ow, `"${op.id}" already exists`); return; }
            if (!need(ow, op.at, 'owner')) return;
            if (!declare(op, ow)) return;
            next.ents[op.id] = { alive: true, state: op.state || '', at: op.at, attrs: clone(op.attrs || {}), name: op.name || (next.ents[op.id] && next.ents[op.id].name) || op.id, tone: toneOf(op.state, op.tone), violated: false, volatile: !!op.volatile, mark: 'new' };
            addHome(op.id, op.at);
            events.push({ kind: 'create', id: op.id });
            break;
          }
          case 'set': case 'complete': case 'fail': case 'timeout': {
            if (!need(ow, op.id, 'entity')) return;
            const e = next.ents[op.id];
            let st = op.state;
            if (st === undefined && op.op === 'complete') st = kindOf(op.id) === 'actor' ? undefined : 'completed';
            if (st === undefined && op.op === 'fail') st = kindOf(op.id) === 'actor' ? undefined : 'failed';
            if (st !== undefined || op.tone) setState(op.id, st === undefined ? e.state : st, op.tone);
            if (op.name) e.name = op.name;
            if (op.attrs) Object.assign(e.attrs, op.attrs);
            e.mark = op.op === 'set' ? 'changed' : op.op;
            if (op.op !== 'set') events.push({ kind: op.op, id: op.id, text: op.text || '' });
            break;
          }
          case 'move': {
            if (!need(ow, op.id, 'entity') || !need(ow, op.to, 'destination')) return;
            if (kindOf(op.id) !== 'object') { err(ow, 'only objects can move'); return; }
            const e = next.ents[op.id];
            events.push({ kind: 'move', id: op.id, from: e.at, to: op.to });
            e.at = op.to; addHome(op.id, op.to); e.mark = 'moved';
            if (op.state !== undefined) setState(op.id, op.state, op.tone);
            break;
          }
          case 'destroy': {
            if (!need(ow, op.id, 'entity')) return;
            if (kindOf(op.id) !== 'object') { err(ow, 'use stop/crash for actors'); return; }
            next.ents[op.id].alive = false; next.ents[op.id].lost = !!op.lost;
            events.push({ kind: 'destroy', id: op.id, lost: !!op.lost, text: op.text || '' });
            for (const l of Object.values(next.links)) if (l.alive && (l.from === op.id || l.to === op.id)) l.alive = false;
            // children of a destroyed object go with it
            dropChildren(op.id, () => true, 'parent destroyed');
            break;
          }
          case 'send': {
            if (!need(ow, op.from, 'sender') || !need(ow, op.to, 'receiver')) return;
            const id = op.id || `msg${++msgSeq}`;
            if (next.msgs[id]) { err(ow, `message "${id}" already in flight`); return; }
            if (!decl[id]) declare({ id, type: 'message', name: op.label || id }, ow);
            const arrive = op.arrive !== false;
            next.msgs[id] = { from: op.from, to: op.to, label: op.label || '', kind: op.kind || 'request', status: arrive ? 'delivered' : 'inflight', sentAt: si };
            events.push({ kind: 'send', id, from: op.from, to: op.to, label: op.label || '', arrive });
            break;
          }
          case 'deliver': case 'drop': {
            const m = next.msgs[op.id];
            if (!m) { err(ow, `no message "${op.id}" in flight`); return; }
            const sentNow = events.some((ev) => ev.kind === 'send' && ev.id === op.id);
            m.status = op.op === 'deliver' ? 'delivered' : 'dropped';
            events.push({ kind: op.op, id: op.id, sentNow, text: op.text || '' });
            break;
          }
          case 'link': {
            if (!RELATION_TYPES[op.type]) { err(ow, `unknown relation type "${op.type}"`); return; }
            if (!need(ow, op.from, 'link source') || !need(ow, op.to, 'link target')) return;
            const id = op.id || `${op.type}:${op.from}>${op.to}`;
            next.links[id] = { type: op.type, from: op.from, to: op.to, label: op.label || '', alive: true };
            break;
          }
          case 'unlink': {
            const id = op.id || `${op.type}:${op.from}>${op.to}`;
            if (!next.links[id] || !next.links[id].alive) { err(ow, `no link "${id}"`); return; }
            next.links[id].alive = false;
            break;
          }
          case 'acquire': {
            if (!need(ow, op.by, 'holder') || !need(ow, op.lock, 'lock')) return;
            next.links[`holds:${op.by}>${op.lock}`] = { type: 'holds', from: op.by, to: op.lock, label: op.mode || '', alive: true };
            const wl = next.links[`waits:${op.by}>${op.lock}`]; if (wl) wl.alive = false;
            if (decl[op.lock].type === 'lock') setState(op.lock, 'held' + (op.mode ? ' ' + op.mode : ''));
            next.ents[op.lock].mark = 'changed';
            break;
          }
          case 'release': {
            if (!need(ow, op.by, 'holder') || !need(ow, op.lock, 'lock')) return;
            const l = next.links[`holds:${op.by}>${op.lock}`];
            if (!l || !l.alive) { err(ow, `"${op.by}" does not hold "${op.lock}"`); return; }
            l.alive = false;
            const still = Object.values(next.links).some((x) => x.alive && x.type === 'holds' && x.to === op.lock);
            if (!still && decl[op.lock].type === 'lock') setState(op.lock, 'free');
            next.ents[op.lock].mark = 'changed';
            break;
          }
          case 'wait': {
            if (!need(ow, op.by, 'waiter') || !need(ow, op.on, 'awaited')) return;
            next.links[`waits:${op.by}>${op.on}`] = { type: 'waits', from: op.by, to: op.on, label: op.label || '', alive: true };
            break;
          }
          case 'wake': {
            const l = next.links[`waits:${op.by}>${op.on}`];
            if (!l || !l.alive) { err(ow, `"${op.by}" is not waiting on "${op.on}"`); return; }
            l.alive = false;
            break;
          }
          case 'crash': case 'stop': case 'restart': case 'pause': case 'resume': case 'partition': case 'heal': {
            if (!need(ow, op.id, 'actor')) return;
            if (kindOf(op.id) !== 'actor') { err(ow, `"${op.op}" applies to actors only`); return; }
            const map = { crash: 'down', stop: 'stopped', restart: 'up', pause: 'paused', resume: 'up', partition: 'partitioned', heal: 'up' };
            setState(op.id, map[op.op]);
            next.ents[op.id].mark = op.op;
            if (op.op === 'crash' || op.op === 'restart' || op.op === 'stop') dropChildren(op.id, (cid, e) => e.volatile, op.op);
            // messages in flight to a crashed/stopped actor are lost
            if (op.op === 'crash' || op.op === 'stop') for (const [mid, m] of Object.entries(next.msgs)) if (m.status === 'inflight' && m.to === op.id) { m.status = 'dropped'; events.push({ kind: 'drop', id: mid, sentNow: false }); }
            events.push({ kind: op.op, id: op.id, text: op.text || '' });
            break;
          }
          case 'wipe': {
            if (!need(ow, op.id, 'actor or object')) return;
            const keep = new Set(op.keep || []);
            dropChildren(op.id, (cid) => !keep.has(cid), 'wipe');
            events.push({ kind: 'wipe', id: op.id, text: op.text || '' });
            break;
          }
          case 'clock': {
            if (!need(ow, op.id, 'clock')) return;
            next.ents[op.id].attrs.jump = op.jump;
            next.ents[op.id].mark = 'clock';
            events.push({ kind: 'clock', id: op.id, jump: op.jump, text: op.text || '' });
            break;
          }
          case 'note': {
            if (op.at !== undefined && !need(ow, op.at, 'note anchor')) return;
            next.notes.push({ at: op.at || null, text: op.text });
            events.push({ kind: 'note', id: op.at || null, text: op.text });
            break;
          }
          case 'violation': {
            const at = op.at === undefined ? [] : Array.isArray(op.at) ? op.at : [op.at];
            for (const id of at) {
              if (invariantIds.has(id)) continue;
              if (!next.ents[id]) { err(ow, `violation anchor "${id}" is unknown`); continue; }
              next.ents[id].violated = true;
              touchedIds.add(id);
            }
            next.violations.push({ step: si, at, text: op.text });
            violationCount++;
            events.push({ kind: 'violation', at, text: op.text });
            break;
          }
        }
        describeOp(op, prevEnt, events.slice(evBefore));
      });

      for (const [id, m] of Object.entries(next.msgs)) if (m.status === 'inflight' && (!live(m.from) && !live(m.to))) delete next.msgs[id];
      steps.push({ at: step.at || '', text: step.text || '', result: !!step.result, events, desc, touched: [...touchedIds] });
      snaps.push(next);
      cur = next;
    });

    if (violationCount === 0) err('scenario', 'no "violation" op: a bug scenario must show where it breaks');
    const last = sc.steps[sc.steps.length - 1];
    if (last && !(last.ops || []).some((o) => o.op === 'violation')) warnings.push('scenario: last step has no violation');

    const model = {
      meta: { id: sc.id || '', title: sc.title, summary: sc.summary || '', invariants: sc.invariants || [], initial: sc.initial || '' },
      decl, order, steps, snaps, intro: errors.length ? [] : introOf(sc)
    };
    return { errors, warnings, model: errors.length ? null : model };
  }

  return { VERSION, FIELDS, ACTOR_TYPES, OBJECT_TYPES, RELATION_TYPES, ACTOR_STATES, OPS, TONES, toneOf, compile, introOf };
});
