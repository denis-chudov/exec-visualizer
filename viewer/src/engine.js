/*
 * execviz engine: layout of a compiled model and interpolated frames between
 * snapshot N and N+1. Shared by the 2D (SVG) and 3D (three.js) renderers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.ExecViz = root.ExecViz || {}).engine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLS = 3;          // object slots per row inside an actor block
  const CELL = 1.6;       // slot size (abstract units)
  const HEADER = 2.2;      // depth of the actor core area
  const GAP = 1.6;         // gap between top-level actor blocks
  const PER_ROW = 4;       // top-level blocks per row
  const TRANSITION = 0.62; // share of a step spent animating; the rest holds
  // seconds at 1x: a step and an intro item without voice-over, the silence after a voice-over
  const TIMING = { step: 4.2, intro: 2.8, voicePause: 1.2 };
  const MSG_FLIGHT = 0.85; // messages fly slower: most of the step, then rest at their end
  const GHOST_ALPHA = 0.22;  // a change: what only the other run has, dimmed
  const MSG_FADE = 0.18;   // a finished message stays readable into the next step, then fades

  const SIDE_TYPES = ['client', 'harness', 'clock'];

  function topOf(model, snap, id, guard = 0) {
    const e = snap.ents[id];
    const parent = e ? e.at : null;
    if (!parent || guard > 50) return id;
    return topOf(model, snap, parent, guard + 1);
  }

  // ---- Detail levels (semantic zoom), decided by the scenario's own structure, never by the author:
  // a nested actor becomes a container (a smaller frame inside its parent, with its own contents) when it holds
  // other actors or at least NEST_MIN entities. A step whose action is entirely inside one container makes the
  // view zoom onto it; so does a step entirely inside a busy top-level block (ZOOM_TOP_ACTORS child actors or
  // ZOOM_TOP_ITEMS entities) when there are other blocks around.
  const NEST_MIN = 4;
  const SUB = 0.42;           // a nested container is drawn at this scale of its parent
  const ZOOM_TOP_ACTORS = 3;
  const ZOOM_TOP_ITEMS = 8;
  const SUB_HEADER = 1.0;     // a nested frame's title strip (a top-level block keeps HEADER for its core)

  function ancestors(snap, id) {   // parents from the nearest up to the top
    const out = [];
    let cur = snap.ents[id] ? snap.ents[id].at : null;
    for (let g = 0; cur && g < 50; g++) { out.push(cur); cur = snap.ents[cur] ? snap.ents[cur].at : null; }
    return out;
  }

  /** Compute stable positions for everything that ever exists in the model. */
  function layout(model) {
    const { decl, order } = model;
    // alternatives: all runs are placed together (the same positions in each), each keeps its own zoom per step
    const runs = model.alt ? model.alt.runs.map((r) => model.alt.models[r]) : [model];
    const snaps = [].concat(...runs.map((m) => m.snaps));
    // the start of every run: an alternative may have actors of its own
    const s0 = { ents: Object.assign({}, ...runs.map((m) => m.snaps[0].ents).reverse()) };
    const tops = order.filter((id) => decl[id].kind === 'actor' && !(s0.ents[id] && s0.ents[id].at));
    const isActor = (id) => decl[id] && decl[id].kind === 'actor';

    // containers: every top-level actor, and every nested actor that holds actors or NEST_MIN entities
    const nearestActor = (snap, id) => ancestors(snap, id).find(isActor) || null;
    const childActors = {}, inside = {};
    for (const snap of snaps) for (const id of order) {
      const e = snap.ents[id];
      if (!e || !e.alive) continue;
      const host = nearestActor(snap, id);
      if (!host) continue;
      (inside[host] = inside[host] || new Set()).add(id);
      if (isActor(id)) (childActors[host] = childActors[host] || new Set()).add(id);
    }
    const containers = new Set(tops);
    for (const id of order) if (isActor(id) && !tops.includes(id) && ((childActors[id] && childActors[id].size) || (inside[id] && inside[id].size >= NEST_MIN))) containers.add(id);
    const hostOf = (snap, id) => ancestors(snap, id).find((a) => containers.has(a)) || null;

    // items of each container, in order of first appearance: actors first, then objects
    const items = {};
    for (const c of containers) items[c] = [];
    for (const snap of snaps) for (const id of order) {
      const e = snap.ents[id];
      if (!e || !e.alive || tops.includes(id)) continue;
      const h = hostOf(snap, id);
      if (h && !items[h].includes(id)) items[h].push(id);
    }
    for (const c of containers) items[c].sort((a, b) => (decl[a].kind === decl[b].kind ? 0 : decl[a].kind === 'actor' ? -1 : 1));

    // sizes bottom-up: a flow of cells (CELL for an entity, a scaled frame for a nested container)
    const inner = {};   // container -> {w, h, cells: [{id, x, y, w, h, sub}]} in its own units
    const sizeOf = (c, guard = 0) => {
      if (inner[c]) return inner[c];
      const its = items[c];
      const dims = its.map((id) => {
        if (containers.has(id) && guard < 20) { const z = sizeOf(id, guard + 1); return { id, w: z.w * SUB, h: z.h * SUB, sub: true }; }
        return { id, w: CELL, h: CELL, sub: false };
      });
      const rowMax = Math.max(COLS * CELL, ...dims.map((d) => d.w));
      const cells = [];
      let x = 0, y = 0, rh = 0, maxW = 0;
      for (const d of dims) {
        if (x > 0 && x + d.w > rowMax + 1e-6) { y += rh; x = 0; rh = 0; }
        cells.push({ ...d, x, y });
        x += d.w; rh = Math.max(rh, d.h); maxW = Math.max(maxW, x);
      }
      const rowsH = y + rh;
      const w = Math.max(2 * CELL, maxW) + 0.5;
      const head = tops.includes(c) ? HEADER : SUB_HEADER;
      return (inner[c] = { w, h: head + rowsH + (rowsH ? 0.3 : 0), cells, head });
    };
    const size = (t) => { const z = sizeOf(t); return { w: z.w, h: z.h, cols: COLS }; };
    // kept for callers that list a top block's contents: every entity drawn inside it, at any depth
    const slots = {};
    tops.forEach((t) => (slots[t] = []));

    const side = tops.filter((t) => SIDE_TYPES.includes(decl[t].type));
    const main = tops.filter((t) => !SIDE_TYPES.includes(decl[t].type));
    const blocks = {};
    // side column
    let y = 0;
    const sideW = side.length ? Math.max(...side.map((t) => size(t).w)) : 0;
    for (const t of side) {
      const s = size(t);
      blocks[t] = { x: 0, y, ...s };
      y += s.h + GAP * 0.6;
    }
    const x0 = side.length ? sideW + GAP * 1.4 : 0;
    // main grid: rows of PER_ROW, row height = max block height in that row
    const perRow = main.length <= 3 ? Math.max(1, main.length) : main.length <= 8 ? Math.ceil(main.length / 2) : PER_ROW;
    let ry = 0;
    for (let r = 0; r * perRow < main.length; r++) {
      const row = main.slice(r * perRow, (r + 1) * perRow);
      let rx = x0 + (r % 2) * 0.8; // stagger rows a little
      const rh = Math.max(...row.map((t) => size(t).h));
      for (const t of row) {
        const s = size(t);
        blocks[t] = { x: rx, y: ry, ...s };
        rx += s.w + GAP;
      }
      ry += rh + GAP;
    }

    // absolute positions, top-down: slotPos[id@container] = {x, y, s}; subs[container] = its frame
    const slotPos = {};
    const subs = {};
    const placeIn = (c, bx, by, sc, top, depth, guard = 0) => {
      const z = sizeOf(c);
      for (const cell of z.cells) {
        (slots[top] = slots[top] || []).push(cell.id);
        const cx = bx + sc * (0.25 + cell.x), cy = by + sc * (z.head + cell.y);
        if (cell.sub && guard < 20) {
          const ss = sc * SUB;
          const zz = sizeOf(cell.id);
          subs[cell.id] = { x: cx + sc * 0.04, y: cy + sc * 0.04, w: zz.w * ss, h: zz.h * ss, s: ss, parent: c, top, depth: depth + 1 };
          placeIn(cell.id, subs[cell.id].x, subs[cell.id].y, ss, top, depth + 1, guard + 1);
        } else slotPos[`${cell.id}@${c}`] = { x: cx + sc * cell.w / 2, y: cy + sc * cell.h / 2, s: sc };
      }
    };
    for (const t of tops) placeIn(t, blocks[t].x, blocks[t].y, 1, t, 0);

    let maxX = 0, maxY = 0;
    for (const b of Object.values(blocks)) { maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
    const core = (t) => (blocks[t] ? { x: blocks[t].x + blocks[t].w / 2, y: blocks[t].y + HEADER * 0.5, s: 1 }
      : subs[t] ? { x: subs[t].x + subs[t].w / 2, y: subs[t].y + SUB_HEADER * subs[t].s * 0.5, s: subs[t].s } : null);
    const bounds = { x: 0, y: 0, w: maxX, h: maxY };
    const L = { tops, slots, blocks, subs, containers, slotPos, core, bounds, CELL, HEADER, SUB_HEADER, hostOf };

    // the view of every step: the frame its action happens in (null: the whole scene)
    const rectOf = (c) => (subs[c] ? { x: subs[c].x, y: subs[c].y, w: subs[c].w, h: subs[c].h } : blocks[c] ? { x: blocks[c].x, y: blocks[c].y, w: blocks[c].w, h: blocks[c].h } : null);
    const focus = [null];
    let prev = null;
    model.steps.forEach((st, i) => {
      const snap = model.snaps[i + 1], before = model.snaps[i];
      const ids = (st.touched || []).filter((id) => decl[id] && decl[id].type !== 'message');
      if (!ids.length) { focus.push(prev); return; }
      // the containers each touched entity is strictly inside, from the top down
      // (a nested frame touched itself, e.g. an object created in it, counts as inside that frame)
      const chains = ids.map((id) => { const sn = snap.ents[id] && snap.ents[id].alive ? snap : before; return ancestors(sn, id).filter((a) => containers.has(a)).reverse().concat(subs[id] ? [id] : []); });
      let deep = null;
      for (let d = 0; ; d++) {
        const c = chains[0][d];
        if (!c || !chains.every((ch) => ch[d] === c)) break;
        deep = c;
      }
      let f = null;
      if (st.result) { focus.push(prev = null); return; }   // the result is told on the whole scene
      if (deep && subs[deep]) f = deep;
      else if (deep && blocks[deep] && tops.length > 1) {
        const acts = (items[deep] || []).filter(isActor).length;
        if (acts >= ZOOM_TOP_ACTORS || (slots[deep] || []).length >= ZOOM_TOP_ITEMS) f = deep;
      }
      prev = f ? { id: f, ...rectOf(f) } : null;
      focus.push(prev);
    });
    L.focus = focus;
    return L;
  }

  function posOf(model, L, snap, id) {
    const top = topOf(model, snap, id);
    if (top === id) return L.blocks[id] ? L.core(id) : null;
    if (L.subs[id]) return L.core(id);
    const host = L.hostOf(snap, id);
    return (host && L.slotPos[`${id}@${host}`]) || (L.blocks[top] ? L.core(top) : null);
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerpP = (a, b, t) => (!a ? b : !b ? a : { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), s: lerp(a.s || 1, b.s || 1, t) });
  const lerpR = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

  /**
   * Frame at a continuous position pos in [0, steps]. pos = k shows snapshot k;
   * pos in (k-1, k) animates step k (snapshot k-1 -> k), then holds.
   */
  function frameAt(model, L, pos) {
    const n = model.steps.length;
    pos = Math.max(0, Math.min(n, pos));
    let k = Math.floor(pos);
    if (k >= n) k = n; // final snapshot
    const A = model.snaps[k];
    const B = k < n ? model.snaps[k + 1] : model.snaps[k];
    const u = k < n ? pos - k : 0;
    const p = k < n ? ease(clamp01(u / TRANSITION)) : 0;
    const raw = k < n ? clamp01(u / TRANSITION) : 0;
    const step = k < n ? model.steps[k] : null;
    const caption = pos === 0 ? 0 : Math.min(n, Math.ceil(pos)); // 1-based index of the step in focus
    const focus = caption > 0 ? model.steps[caption - 1] : null;
    const highlight = new Set(focus ? focus.touched : []);

    const ents = [];
    const posMap = {};
    // alternatives: what only this run has (its colour) or what an alternative lacks (grey), and at the end what
    // the baseline and an alternative both have but in a different state
    const dm = model.diffMark || null;
    const dchg = model.alt && caption === n && model.changed ? model.changed.ents : null;
    for (const id of model.order) {
      const d = model.decl[id];
      if (d.type === 'message') continue;
      const a = A.ents[id], b = B.ents[id];
      const aliveA = !!(a && a.alive), aliveB = !!(b && b.alive);
      if (!aliveA && !aliveB) continue;
      let alpha = 1, phase = 'stable';
      if (!aliveA && aliveB) { alpha = p; phase = 'appearing'; }
      if (aliveA && !aliveB) { alpha = 1 - p; phase = 'vanishing'; }
      const pa = aliveA ? posOf(model, L, A, id) : null;
      const pb = aliveB ? posOf(model, L, B, id) : null;
      const xy = lerpP(pa, pb, p);
      if (!xy) continue;
      const cur = p < 0.5 && aliveA ? a : (aliveB ? b : a);
      const changed = aliveA && aliveB && (a.state !== b.state || a.at !== b.at);
      const mark = b && b.mark;
      const pulse = (changed || mark) && k < n ? Math.sin(Math.PI * raw) : 0;
      ents.push({
        id, type: d.type, kind: d.kind, name: cur.name, state: cur.state, tone: cur.tone, attrs: cur.attrs,
        top: topOf(model, cur === a ? A : B, id) === id,
        x: xy.x, y: xy.y, s: xy.s || 1, frame: L.subs[id] || null, alpha, phase, pulse, mark: k < n ? mark : null,
        lost: phase === 'vanishing' && !!(b && b.lost),
        violated: !!((a && a.violated && aliveA) || (b && b.violated && p > 0.5)),
        succeeded: !!((a && a.succeeded && aliveA) || (b && b.succeeded && p > 0.5)),
        hot: highlight.has(id),
        diff: dm ? dm.ents[id] || null : null,
        changed: dchg && dchg[id] ? dchg[id] : null
      });
      // alternatives: declared here too, but only another run uses it: dimmed here
      if (model.ghosts && model.ghosts.ents[id]) {
        const g = ents[ents.length - 1];
        g.alpha = Math.min(g.alpha, GHOST_ALPHA); g.diff = model.ghosts.ents[id].tag; g.ghost = true;
      }
      posMap[id] = xy;
    }
    // alternatives: what only other runs have stays in place, dimmed, as it is at the end of that run
    const gh = model.ghosts;
    if (gh) for (const [id, g] of Object.entries(gh.ents)) {
      if (posMap[id]) continue;
      const snap = g.of.snaps[g.k], e = snap.ents[id], d = model.decl[id];
      const xy = posOf(g.of, L, snap, id);
      if (!xy || !e || !d) continue;
      ents.push({
        id, type: d.type, kind: d.kind, name: e.name, state: e.state, tone: e.tone, attrs: e.attrs,
        top: topOf(g.of, snap, id) === id, x: xy.x, y: xy.y, s: xy.s || 1, frame: L.subs[id] || null,
        alpha: GHOST_ALPHA, phase: 'ghost', pulse: 0, mark: null, lost: false, violated: false, succeeded: false, hot: false,
        diff: g.tag, changed: null, ghost: true
      });
      posMap[id] = xy;
    }

    const links = [];
    const lids = new Set([...Object.keys(A.links), ...Object.keys(B.links)]);
    for (const lid of lids) {
      const la = A.links[lid], lb = B.links[lid];
      const aliveA = !!(la && la.alive), aliveB = !!(lb && lb.alive);
      if (!aliveA && !aliveB) continue;
      const l = lb || la;
      const f = posMap[l.from], t = posMap[l.to];
      if (!f || !t) continue;
      const alpha = aliveA && aliveB ? 1 : aliveB ? p : 1 - p;
      links.push({ id: lid, type: l.type, label: l.label, from: l.from, to: l.to, x1: f.x, y1: f.y, x2: t.x, y2: t.y, alpha, hot: highlight.has(l.from) || highlight.has(l.to), diff: dm ? dm.links[lid] || null : null });
    }

    if (gh) {
      const seenL = new Set(links.map((l) => l.id));
      for (const [lid, g] of Object.entries(gh.links)) {
        const l = g.of.snaps[g.of.snaps.length - 1].links[lid];
        if (!l || !l.alive || seenL.has(lid)) continue;
        const f = posMap[l.from], t = posMap[l.to];
        if (f && t) links.push({ id: lid, type: l.type, label: l.label, from: l.from, to: l.to, x1: f.x, y1: f.y, x2: t.x, y2: t.y, alpha: GHOST_ALPHA, hot: false, diff: g.tag, ghost: true });
      }
    }

    const msgs = [];
    const endpoint = (snap, id) => posMap[id] || posOf(model, L, snap, id);
    const pushMsg = (id, m, t, alpha, status) => {
      const f = endpoint(A, m.from) || endpoint(B, m.from), to = endpoint(B, m.to) || endpoint(A, m.to);
      if (!f || !to) return;
      msgs.push({ id, label: m.label, kind: m.kind, from: m.from, to: m.to, x1: f.x, y1: f.y, x2: to.x, y2: to.y, s: Math.min(f.s || 1, to.s || 1), t, alpha, status, diff: dm ? dm.msgs[id] || null : null });
    };
    // messages finished in the previous step rest at their end (delivered: at the receiver, dropped: midway)
    const rest = (id, m, alpha) => { if (alpha > 0.01) pushMsg(id, m, m.status === 'delivered' ? 1 : 0.5, alpha, m.status); };
    if (k < n) {
      const ev = step.events;
      const sends = new Set(ev.filter((e) => e.kind === 'send').map((e) => e.id));
      const pm = ease(clamp01(u / MSG_FLIGHT));
      const fadeOld = 1 - clamp01(u / MSG_FADE);
      for (const [id, m] of Object.entries(A.msgs)) {
        if (sends.has(id)) continue;
        if (m.status !== 'inflight') { rest(id, m, fadeOld); continue; }
        // already in flight at A
        const mb = B.msgs[id];
        const st = mb ? mb.status : 'dropped';
        if (st === 'delivered') pushMsg(id, m, 0.5 + 0.5 * pm, 1, 'delivered');
        else if (st === 'dropped') pushMsg(id, m, 0.5, 1, 'dropped');
        else pushMsg(id, m, 0.5, 1, 'inflight');
      }
      for (const id of sends) {
        const mb = B.msgs[id];
        if (!mb) continue;
        const ramp = Math.min(1, raw * 10);
        if (mb.status === 'delivered') pushMsg(id, mb, pm, ramp, 'delivered');
        else if (mb.status === 'inflight') pushMsg(id, mb, 0.5 * pm, ramp, 'inflight');
        else pushMsg(id, mb, 0.5 * Math.min(1, pm * 1.6), ramp, 'dropped');
      }
    } else {
      for (const [id, m] of Object.entries(A.msgs)) if (m.status === 'inflight') pushMsg(id, m, 0.5, 1, 'inflight'); else rest(id, m, 1);
    }

    const flashes = [];
    if (step) for (const e of step.events) {
      if (['crash', 'timeout', 'fail', 'clock', 'restart', 'stop', 'wipe', 'pause', 'complete', 'partition'].includes(e.kind) && posMap[e.id]) {
        flashes.push({ kind: e.kind, id: e.id, x: posMap[e.id].x, y: posMap[e.id].y, s: posMap[e.id].s || 1, amount: Math.sin(Math.PI * raw), text: e.text || '' });
      }
    }
    const violations = (p > 0.5 ? B : A).violations;
    const successes = (p > 0.5 ? B : A).successes || [];
    const notes = (focus ? model.snaps[caption].notes : []);
    // the view: the frame of the step in focus, moving from the previous step's during the animation
    const whole = { x: L.bounds.x, y: L.bounds.y, w: L.bounds.w, h: L.bounds.h };
    const fa = (L.focus && L.focus[k]) || null, fb = (L.focus && L.focus[Math.min(n, k < n ? k + 1 : k)]) || null;
    const view = lerpR(fa || whole, fb || whole, k < n ? p : 0);
    const zoomed = (k < n && p > 0.5 ? fb : fa) || null;
    return { pos, k, p, caption, step: focus, total: n, view, zoom: zoomed ? zoomed.id : null, ents, links, msgs, flashes, violations, successes, notes, final: caption === n };
  }

  /**
   * Step clock. A step lasts `len` seconds of real time (longer when its voice-over is long);
   * its animation always takes `anim` seconds and the rest is the hold, so a long voice-over
   * does not stretch the motion. u is the fraction of the step that frameAt sees (pos = k + u).
   */
  function stepU(t, len, anim) {
    if (len <= anim + 1e-9) return clamp01(t / len);
    if (t <= anim) return TRANSITION * clamp01(t / anim);
    return Math.min(1, TRANSITION + (1 - TRANSITION) * (t - anim) / (len - anim));
  }
  function stepT(u, len, anim) {
    if (len <= anim + 1e-9) return clamp01(u) * len;
    if (u <= TRANSITION) return anim * u / TRANSITION;
    return anim + (len - anim) * (Math.min(1, u) - TRANSITION) / (1 - TRANSITION);
  }

  return { layout, frameAt, posOf, topOf, TRANSITION, TIMING, MSG_FLIGHT, ease, stepU, stepT };
});
