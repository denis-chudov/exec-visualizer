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
  const MSG_FLIGHT = 0.85; // messages fly slower: most of the step, then rest at their end
  const MSG_FADE = 0.18;   // a finished message stays readable into the next step, then fades

  const SIDE_TYPES = ['client', 'harness', 'clock'];

  function topOf(model, snap, id, guard = 0) {
    const e = snap.ents[id];
    const parent = e ? e.at : null;
    if (!parent || guard > 50) return id;
    return topOf(model, snap, parent, guard + 1);
  }

  /** Compute stable positions for everything that ever exists in the model. */
  function layout(model) {
    const { decl, order, snaps } = model;
    const s0 = snaps[0];
    const tops = order.filter((id) => decl[id].kind === 'actor' && !(s0.ents[id] && s0.ents[id].at));
    // slots: per top actor, every entity that ever lives inside it (in order of first appearance)
    const slots = {}; // top -> [ids]
    tops.forEach((t) => (slots[t] = []));
    for (const snap of snaps) {
      for (const id of order) {
        const e = snap.ents[id];
        if (!e || !e.alive || id === topOf(model, snap, id)) continue;
        const top = topOf(model, snap, id);
        if (!slots[top]) continue;
        if (!slots[top].includes(id)) slots[top].push(id);
      }
    }
    // child actors first, then objects, keep appearance order inside each group
    for (const t of tops) {
      slots[t].sort((a, b) => (decl[a].kind === decl[b].kind ? 0 : decl[a].kind === 'actor' ? -1 : 1));
    }

    const side = tops.filter((t) => SIDE_TYPES.includes(decl[t].type));
    const main = tops.filter((t) => !SIDE_TYPES.includes(decl[t].type));
    const blocks = {};
    const size = (t) => {
      const n = slots[t].length;
      const cols = Math.max(2, Math.min(COLS, n));
      const rows = Math.ceil(n / COLS);
      return { w: cols * CELL + 0.5, h: HEADER + rows * CELL + (rows ? 0.3 : 0), cols };
    };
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

    const slotPos = {}; // `${id}@${top}` -> {x,y}
    for (const t of tops) {
      const b = blocks[t];
      slots[t].forEach((id, i) => {
        const c = i % b.cols;
        const r = Math.floor(i / b.cols);
        slotPos[`${id}@${t}`] = { x: b.x + 0.25 + CELL * (c + 0.5), y: b.y + HEADER + CELL * (r + 0.5) };
      });
    }
    let maxX = 0, maxY = 0;
    for (const b of Object.values(blocks)) { maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
    const core = (t) => ({ x: blocks[t].x + blocks[t].w / 2, y: blocks[t].y + HEADER * 0.5 });
    return { tops, slots, blocks, slotPos, core, bounds: { x: 0, y: 0, w: maxX, h: maxY }, CELL, HEADER };
  }

  function posOf(model, L, snap, id) {
    const top = topOf(model, snap, id);
    if (top === id) return L.blocks[id] ? L.core(id) : null;
    return L.slotPos[`${id}@${top}`] || (L.blocks[top] ? L.core(top) : null);
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerpP = (a, b, t) => (!a ? b : !b ? a : { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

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
        x: xy.x, y: xy.y, alpha, phase, pulse, mark: k < n ? mark : null,
        lost: phase === 'vanishing' && !!(b && b.lost),
        violated: !!((a && a.violated && aliveA) || (b && b.violated && p > 0.5)),
        hot: highlight.has(id)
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
      links.push({ id: lid, type: l.type, label: l.label, from: l.from, to: l.to, x1: f.x, y1: f.y, x2: t.x, y2: t.y, alpha, hot: highlight.has(l.from) || highlight.has(l.to) });
    }

    const msgs = [];
    const endpoint = (snap, id) => posMap[id] || posOf(model, L, snap, id);
    const pushMsg = (id, m, t, alpha, status) => {
      const f = endpoint(A, m.from) || endpoint(B, m.from), to = endpoint(B, m.to) || endpoint(A, m.to);
      if (!f || !to) return;
      msgs.push({ id, label: m.label, kind: m.kind, from: m.from, to: m.to, x1: f.x, y1: f.y, x2: to.x, y2: to.y, t, alpha, status });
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
        flashes.push({ kind: e.kind, id: e.id, x: posMap[e.id].x, y: posMap[e.id].y, amount: Math.sin(Math.PI * raw), text: e.text || '' });
      }
    }
    const violations = (p > 0.5 ? B : A).violations;
    const notes = (focus ? model.snaps[caption].notes : []);
    return { pos, k, p, caption, step: focus, total: n, ents, links, msgs, flashes, violations, notes, final: caption === n };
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

  return { layout, frameAt, posOf, topOf, TRANSITION, MSG_FLIGHT, ease, stepU, stepT };
});
