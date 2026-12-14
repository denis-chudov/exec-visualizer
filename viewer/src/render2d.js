/*
 * execviz 2D renderer: a frame -> SVG string. Pure function (no DOM), used for
 * debugging the DSL and the animation and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else (root.ExecViz = root.ExecViz || {}).render2d = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const S = 64; // px per layout unit
  const PAD = 40; // px around the layout
  const GHOST_MARK = 0.8;   // a change: the opacity of the other run's outlines (its bodies are dimmed)
  const COLORS = { neutral: '#7fb6d9', ok: '#4fd8ff', good: '#46e08c', progress: '#ffe04a', warn: '#ffb547', bad: '#ff4d5e', link: '#3aa8e6', bg: '#080c11', added: '#b46cff', added2: '#2fd6a0', removed: '#7a8794' };
  const ICON = {
    node: '▣', client: '◉', service: '◈', component: '⚙', thread: '≋', timer: '⏱', clock: '◷', harness: '⚑',
    transaction: 'T', lock: '🔒', record: '▤', replica: '◫', log: '≡', snapshot: '⎘', future: '◌',
    state: '◆', config: '⚙', storage: '⛁', counter: '#', value: '=', error: '!'
  };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const f = (v) => (Math.round(v * 10) / 10).toString();
  // monospace text into maxPx: shrink the font down to min, then cut with "…"
  const CHAR = 0.61; // advance of a monospace glyph, in font sizes
  function fit(text, maxPx, size, min) {
    const t = String(text == null ? '' : text);
    const need = t.length * CHAR * size;
    if (need <= maxPx) return { t, size };
    const sz = Math.max(min, maxPx / (t.length * CHAR));
    return { t: trunc(t, Math.max(2, Math.floor(maxPx / (CHAR * sz)))), size: sz };
  }
  // a name in up to two lines of a box maxPx wide
  function twoLines(text, maxPx, size, min) {
    const t = String(text == null ? '' : text);
    if (t.length * CHAR * size <= maxPx) return [{ t, size }];
    const one = Math.max(min, size - 2);   // a little smaller still fits in one line: better than two
    if (t.length * CHAR * one <= maxPx) return [{ t, size: maxPx / (t.length * CHAR) }];
    const per = Math.floor(maxPx / (CHAR * size));
    const cut = t.lastIndexOf(' ', per) > per / 3 ? t.lastIndexOf(' ', per) : per;
    const a = t.slice(0, cut).trim(), b = t.slice(cut).trim();
    return [fit(a, maxPx, size, min), fit(b, maxPx, size, min)];
  }
  // dark outline under a text, so it reads on top of lines and boxes
  const HALO = ' stroke="#080c11" stroke-width="4" stroke-linejoin="round" paint-order="stroke"';

  function curve(x1, y1, x2, y2) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(60, len * 0.18);
    return { cx: mx - (dy / len) * bend, cy: my + (dx / len) * bend };
  }
  const onCurve = (x1, y1, c, x2, y2, t) => ({
    x: (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * c.cx + t * t * x2,
    y: (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * c.cy + t * t * y2
  });

  // the part of the scene to show: the step's frame with a margin, widened to the whole scene's proportions
  // aspect: width / height of the box the picture is shown in (default: the scene's own), so a zoomed view fills it
  function viewBoxOf(L, view, W, H, pad, aspect) {
    if (!view) return { x: 0, y: 0, w: W, h: H, Z: 1 };
    const A = aspect > 0 ? aspect : W / H;
    const m = Math.max(0.35, 0.07 * Math.max(view.w, view.h));
    let w = (view.w + 2 * m) * S, h = (view.h + 2 * m) * S;
    if (w / h < A) w = h * A; else h = w / A;
    // no closer than the whole scene shown in the same box: then it is the whole scene
    const wW = Math.max(W, H * A);
    if (w >= wW * 0.999) return { x: 0, y: 0, w: W, h: H, Z: 1 };
    const cx = pad + (view.x + view.w / 2) * S, cy = pad + (view.y + view.h / 2) * S;
    const fit = (c, size, full) => (size >= full ? (full - size) / 2 : Math.max(0, Math.min(full - size, c - size / 2)));
    return { x: fit(cx, w, W), y: fit(cy, h, H), w, h, Z: wW / w };
  }

  function renderSVG(model, L, fr, opts = {}) {
    const pad = PAD;
    const W = L.bounds.w * S + pad * 2, H = L.bounds.h * S + pad * 2;
    const X = (v) => pad + v * S, Y = (v) => pad + v * S;
    // opts.viewBox: a view the user zoomed or panned to by hand; opts.zoom === false: always the whole scene
    const vb = opts.viewBox ? { ...opts.viewBox, Z: W / opts.viewBox.w } : viewBoxOf(L, opts.zoom === false ? null : fr.view, W, H, pad, opts.aspect);
    const Z = vb.Z;                       // how much the view is magnified
    const legible = (s) => s * (opts.textZoom || Z) >= 0.34;  // text at this scale is still readable (textZoom: the most a caller will zoom)
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}" width="${opts.width || f(W)}" font-family="ui-monospace,Menlo,Consolas,monospace" data-w="${f(W)}" data-h="${f(H)}"${fr.zoom ? ` data-zoom="${esc(fr.zoom)}"` : ''}>`);
    out.push(`<defs><filter id="xv-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<marker id="xv-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.link}"/></marker>
<marker id="xv-arrw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.warn}"/></marker>
<marker id="xv-arra" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.added}"/></marker>
<marker id="xv-arra2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.added2}"/></marker>
<marker id="xv-arrr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.removed}"/></marker></defs>`);
    // alternatives: what is not in the baseline is violet, what only the baseline has grey, with a small + / − by its
    // corner; no rings. A plain box shows it in its outline; a box that shows its state (green / red) keeps that
    // outline and takes the mark as its fill
    const dmark = () => '';
    const dtag = (d, x, y, k) => d ? `<text data-diff="${d}" x="${f(x)}" y="${f(y)}" fill="${COLORS[d]}" font-size="${f(12 * k)}" font-weight="bold"${HALO}>${d === 'removed' ? '−' : '+'}</text>` : '';
    const TINT_FILL = { added: '#2c1650', added2: '#2c1650', removed: '#23292f' };
    out.push(`<rect data-bg="1" x="${f(-W)}" y="${f(-H)}" width="${f(3 * W)}" height="${f(3 * H)}" fill="${opts.bg || COLORS.bg}"/>`);
    // the run on screen: its messages take its colour (baseline blue, alternative 1 violet, 2 emerald)
    const runTag = model && model.alt ? model.alt.tags[model.branch] : null;
    const runCol = runTag ? COLORS[runTag] : '#5fc8ff';

    const entById = {};
    fr.ents.forEach((e) => (entById[e.id] = e));
    // a change, the other run's part (dimmed): its body fades, its outline keeps the full colour (purple added,
    // grey removed), so a dimmed added block never reads as a removed one
    const ghostMark = (e, tr, x, y, w, h, rx, tx, ty, tk) => out.push(`<g data-ghost="${e.diff}" opacity="${GHOST_MARK}" transform="${tr}">${dtag(e.diff, tx, ty, tk)}</g>`);
    // a frame: a top-level block, or a nested container drawn smaller (scale s) inside its parent
    const frame = (e, b, s) => {
      const dt = e.diff && !e.violated && !e.succeeded ? e.diff : null;
      const ft = e.diff && !dt ? e.diff : null;
      const col = dt ? COLORS[e.diff] : e.violated ? COLORS.bad : e.succeeded ? COLORS.good : e.state === 'up' ? COLORS.ok : COLORS[e.tone] || COLORS.neutral;
      const dash = e.state === 'partitioned' ? ' stroke-dasharray="6 4"' : '';
      const op = ['down', 'stopped'].includes(e.state) ? 0.45 : 1;
      const w = b.w * S / s, h = b.h * S / s;   // in the frame's own pixels
      const nested = s < 0.999;
      out.push(`<g data-id="${esc(e.id)}"${nested ? ' data-sub="1"' : ''} opacity="${f(op * e.alpha)}" transform="translate(${f(X(b.x))},${f(Y(b.y))})${nested ? ` scale(${+s.toFixed(4)})` : ''}">`);
      const plain = nested && !legible(s);   // a frame too small to read: just its outline
      out.push(`<rect width="${f(w)}" height="${f(h)}" rx="10" fill="${ft ? TINT_FILL[ft] : nested ? '#0b1520' : '#0e1822'}" stroke="${col}" stroke-width="${plain ? 2 : e.hot || dt ? 2.5 : 1.2}"${plain ? ' data-lod="1"' : dash + (e.hot ? ' filter="url(#xv-glow)"' : '')}/>`);
      if (legible(s)) {
        const tn = fit(e.name, w - 50, 19, 13);
        out.push(`<text x="10" y="26" fill="${col}" font-size="19" font-weight="bold">${ICON[e.type] || ''} <tspan font-size="${f(tn.size)}">${esc(tn.t)}</tspan></text>`);
        out.push(`<text x="10" y="48" fill="${COLORS[e.tone] || COLORS.neutral}" font-size="15">${esc(e.type)} · ${esc(e.state)}</text>`);
      }
      if (!e.ghost) out.push(dmark(e.diff, 0, 0, w, h, 10, 1), dtag(e.diff, w - 14, -8, 1.4));
      if (fr.highlight === e.id) out.push(`<rect x="-6" y="-6" width="${f(w + 12)}" height="${f(h + 12)}" rx="14" fill="none" stroke="#7fe0ff" stroke-width="${f(Math.max(3, 2.5 / s))}" filter="url(#xv-glow)"/>`);
      if (['down', 'stopped'].includes(e.state)) out.push(`<path d="M0,0L${f(w)},${f(h)}M${f(w)},0L0,${f(h)}" stroke="${COLORS.bad}" stroke-width="2" opacity="0.6"/>`);
      if (e.succeeded && !e.violated) out.push(`<text x="${f(w - 12)}" y="28" text-anchor="end" fill="${COLORS.good}" font-size="24" font-weight="bold" filter="url(#xv-glow)">✓</text>`);
      if (e.attrs && e.attrs.jump) out.push(`<text x="${f(w - 10)}" y="22" text-anchor="end" fill="${COLORS.warn}" font-size="16">${esc(e.attrs.jump)}</text>`);
      out.push('</g>');
      if (e.ghost) ghostMark(e, `translate(${f(X(b.x))},${f(Y(b.y))})${nested ? ` scale(${+s.toFixed(4)})` : ''}`, 0, 0, w, h, 10, w - 14, -8, 1.4);
    };

    // top-level blocks, then nested containers from the outside in
    for (const t of L.tops) { if (entById[t] && L.blocks[t]) frame(entById[t], L.blocks[t], 1); }
    const nestedFrames = fr.ents.filter((e) => e.frame).sort((a, b) => a.frame.depth - b.frame.depth);
    for (const e of nestedFrames) frame(e, e.frame, e.frame.s);

    // inner entities (child actors and objects), each at the scale of the frame it sits in
    const BW = L.CELL * S - 10, BH = L.CELL * S - 14;
    for (const e of fr.ents) {
      if (e.top || e.frame) continue;
      const s = e.s || 1;
      const w = BW, h = BH, x = -w / 2, y = -h / 2;
      const stateful = e.violated || e.lost || e.succeeded || ['bad', 'warn', 'progress'].includes(e.tone);
      const dt = e.diff && !stateful ? e.diff : null;
      const ft = e.diff && stateful ? e.diff : null;
      const col = dt ? COLORS[e.diff] : e.violated || e.lost ? COLORS.bad : e.succeeded ? COLORS.good : COLORS[e.tone] || COLORS.neutral;
      const actor = e.kind === 'actor';
      const glow = e.hot || e.violated || e.succeeded || e.pulse > 0.2;
      const itr = `translate(${f(X(e.x))},${f(Y(e.y))})${s < 0.999 ? ` scale(${+s.toFixed(4)})` : ''}`;
      out.push(`<g data-id="${esc(e.id)}" opacity="${f(e.alpha)}" transform="${itr}">`);
      if (!legible(s)) {
        // too small to read: a plain box in the colour of its state, no icon, text or effects (details come with zoom)
        out.push(`<rect data-lod="1" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${actor ? 3 : 7}" fill="${col}" fill-opacity="0.22" stroke="${col}" stroke-width="${f(2 + e.pulse * 2)}"/>`);
        if (!e.ghost) out.push(dmark(e.diff, x, y, w, h, actor ? 3 : 7, 1));
        out.push('</g>');
        if (e.ghost) ghostMark(e, itr, x, y, w, h, actor ? 3 : 7, x + w - 6, y - 7, 1.3);
        continue;
      }
      out.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${actor ? 3 : 7}" fill="${ft ? TINT_FILL[ft] : e.violated ? '#2a0e14' : e.succeeded ? '#0c2618' : actor ? '#0f2030' : '#0c1a26'}" stroke="${col}" stroke-width="${f(1 + (e.hot || dt ? 1 : 0) + e.pulse * 2)}"${actor ? ' stroke-dasharray="3 2"' : ''}${glow ? ' filter="url(#xv-glow)"' : ''}/>`);
      if (legible(s)) {
        // the whole name (two lines when long), the type, the state: shrunk to fit the box, never spilling out
        const nl = twoLines(e.name, w - 26, 14, 10);
        out.push(`<text x="${f(x + 5)}" y="${f(y + 17)}" fill="${col}" font-size="14" font-weight="bold">${ICON[e.type] || ''}</text>`);
        out.push(`<text x="${f(x + 22)}" y="${f(y + 17)}" fill="${col}" font-weight="bold">${nl.map((p, j) => `<tspan x="${f(j ? x + 5 : x + 22)}" dy="${j ? 15 : 0}" font-size="${f(p.size)}">${esc(p.t)}</tspan>`).join('')}</text>`);
        out.push(`<text x="${f(x + 5)}" y="${f(y + (nl.length > 1 ? 47 : 34))}" fill="#8aa4b8" font-size="11">${esc(e.type)}</text>`);
        const sl = twoLines(e.state, w - (e.succeeded ? 26 : 10), 13, 9);
        out.push(`<text x="${f(x + 5)}" y="${f(y + h - 8 - (sl.length - 1) * 14)}" fill="${COLORS[e.tone] || COLORS.neutral}">${sl.map((p, j) => `<tspan x="${f(x + 5)}" dy="${j ? 14 : 0}" font-size="${f(p.size)}">${esc(p.t)}</tspan>`).join('')}</text>`);
      }
      if (e.succeeded && !e.violated && !e.lost) out.push(`<text x="${f(x + w - 7)}" y="${f(y + h - 7)}" text-anchor="end" fill="${COLORS.good}" font-size="17" font-weight="bold">✓</text>`);
      if (!e.ghost) out.push(dmark(e.diff, x, y, w, h, actor ? 3 : 7, 1), dtag(e.diff, x + w - 6, y - 7, 1.3));
      if (e.lost) out.push(`<path d="M${f(x)},${f(y)}L${f(x + w)},${f(y + h)}M${f(x + w)},${f(y)}L${f(x)},${f(y + h)}" stroke="${COLORS.bad}" stroke-width="2"/>`);
      out.push('</g>');
      if (e.ghost) ghostMark(e, itr, x, y, w, h, actor ? 3 : 7, x + w - 6, y - 7, 1.3);
    }

    // links: from the edge of one box to the edge of the other, drawn over the boxes
    const scaleOf = (id) => (entById[id] ? entById[id].s || 1 : 1);
    const rectOf = (id, cx, cy) => {
      if (L.tops.includes(id) && L.blocks[id]) { const b = L.blocks[id]; return [X(b.x), Y(b.y), X(b.x + b.w), Y(b.y + b.h)]; }
      if (L.subs[id]) { const b = L.subs[id]; return [X(b.x), Y(b.y), X(b.x + b.w), Y(b.y + b.h)]; }
      const s = scaleOf(id), hw = (BW / 2 + 2) * s, hh = (BH / 2 + 2) * s;
      return [X(cx) - hw, Y(cy) - hh, X(cx) + hw, Y(cy) + hh];
    };
    // where the ray from (px, py) towards (tx, ty) leaves the rectangle r
    const exitAt = (r, px, py, tx, ty) => {
      const dx = tx - px, dy = ty - py;
      let k = Infinity;
      if (dx > 0) k = Math.min(k, (r[2] - px) / dx); else if (dx < 0) k = Math.min(k, (r[0] - px) / dx);
      if (dy > 0) k = Math.min(k, (r[3] - py) / dy); else if (dy < 0) k = Math.min(k, (r[1] - py) / dy);
      return Number.isFinite(k) && k < 1 ? { x: px + dx * k, y: py + dy * k } : { x: px, y: py };
    };
    // other boxes a link should not run across: every inner box but its own two ends
    const inner = fr.ents.filter((e) => !e.top && !e.frame && e.alpha > 0.3).map((e) => ({ id: e.id, r: rectOf(e.id, e.x, e.y) }));
    const inside = (r, x, y) => x > r[0] && x < r[2] && y > r[1] && y < r[3];
    // bend the link (either side, a little or a lot) so that it crosses as few other boxes as possible
    const linkPath = (l) => {
      const ls = Math.min(scaleOf(l.from), scaleOf(l.to));
      const ax = X(l.x1), ay = Y(l.y1), bx = X(l.x2), by = Y(l.y2);
      const len = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / len, ny = (bx - ax) / len;
      const others = inner.filter((o) => o.id !== l.from && o.id !== l.to);
      let best = null;
      for (const k of [0.18, -0.18, 0.32, -0.32, 0.5, -0.5]) {
        const bend = Math.sign(k) * Math.min(Math.abs(k) * len, (60 + Math.abs(k) * 300) * ls);
        const c0 = { cx: (ax + bx) / 2 + nx * bend, cy: (ay + by) / 2 + ny * bend };
        const a = exitAt(rectOf(l.from, l.x1, l.y1), ax, ay, c0.cx, c0.cy);
        const b = exitAt(rectOf(l.to, l.x2, l.y2), bx, by, c0.cx, c0.cy);
        let hits = 0;
        for (let i = 1; i < 24; i++) { const p = onCurve(a.x, a.y, c0, b.x, b.y, i / 24); if (others.some((o) => inside(o.r, p.x, p.y))) hits++; }
        if (!best || hits < best.hits) best = { a, b, c: c0, hits, ls };
        if (!hits) break;
      }
      // neighbours: edge to edge would be a few pixels, so the link arcs over them, from top to top
      if (Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y) < 48 * ls) {
        const ra = rectOf(l.from, l.x1, l.y1), rb = rectOf(l.to, l.x2, l.y2);
        const a = { x: ax + (bx - ax) * 0.12, y: ra[1] + 2 * ls }, b = { x: bx - (bx - ax) * 0.12, y: rb[1] + 2 * ls };
        return { a, b, c: { cx: (a.x + b.x) / 2, cy: Math.min(a.y, b.y) - 46 * ls }, arc: true, ls };
      }
      return best;
    };
    const paths = fr.links.map((l) => [l, linkPath(l)]);
    for (const [l, { a, b, c, ls }] of paths) {
      const warn = l.type === 'waits';
      const lc = l.diff ? COLORS[l.diff] : warn ? COLORS.warn : COLORS.link;
      const lm = l.diff === 'added' ? 'arra' : l.diff === 'added2' ? 'arra2' : l.diff === 'removed' ? 'arrr' : warn ? 'arrw' : 'arr';
      const ldash = warn || l.diff === 'removed';
      out.push(`<g data-link="${esc(l.id)}"${l.diff ? ` data-diff="${l.diff}"` : ''}>`);
      out.push(`<path d="M${f(a.x)},${f(a.y)}Q${f(c.cx)},${f(c.cy)} ${f(b.x)},${f(b.y)}" fill="none" stroke="#080c11" stroke-width="${f((l.hot ? 5 : 4) * ls)}" opacity="${f(l.alpha * 0.8)}"/>`);
      out.push(`<path d="M${f(a.x)},${f(a.y)}Q${f(c.cx)},${f(c.cy)} ${f(b.x)},${f(b.y)}" fill="none" stroke="${lc}" stroke-width="${f((l.hot || l.diff ? 2.2 : 1.4) * ls)}" opacity="${f(l.ghost ? GHOST_MARK : l.alpha * 0.9)}"${ldash ? ` stroke-dasharray="${f(5 * ls)} ${f(4 * ls)}"` : ''} marker-end="url(#xv-${lm})"/>`);
      out.push('</g>');
    }

    // link labels on top of the boxes, outlined, so a short link between neighbours stays readable
    const halo = (k) => ` stroke="#080c11" stroke-width="${f(4 * k)}" stroke-linejoin="round" paint-order="stroke"`;
    for (const [l, { a, b, c, ls }] of paths) {
      if (!legible(ls)) continue;
      const warn = l.type === 'waits';
      const m = onCurve(a.x, a.y, c, b.x, b.y, 0.5);
      out.push(`<text data-link-label="${esc(l.id)}" x="${f(m.x)}" y="${f(m.y - 4 * ls)}" text-anchor="middle" fill="${l.diff ? COLORS[l.diff] : warn ? COLORS.warn : COLORS.link}" font-size="${f(13 * ls)}" opacity="${f(l.ghost ? GHOST_MARK : l.alpha)}"${halo(ls)}>${esc(l.type)}${l.label ? ': ' + esc(trunc(l.label, 22)) : ''}</text>`);
    }

    // messages
    for (const m of fr.msgs) {
      const ms = m.s || 1;
      const x1 = X(m.x1), y1 = Y(m.y1), x2 = X(m.x2), y2 = Y(m.y2);
      const c = curve(x1, y1, x2, y2);
      const pt = onCurve(x1, y1, c, x2, y2, m.t);
      const col = m.status === 'dropped' ? COLORS.bad : m.ghost && m.diff ? COLORS[m.diff] : m.status === 'inflight' ? COLORS.warn : runCol;
      const pd = `M${f(x1)},${f(y1)}Q${f(c.cx)},${f(c.cy)} ${f(x2)},${f(y2)}`;
      out.push(`<g data-msg="${esc(m.id)}"${m.diff ? ` data-diff="${m.diff}"` : ''} opacity="${f(m.alpha)}">`);
      // the path: a soft glow, a solid line and a dash that runs along with the message
      out.push(`<path d="${pd}" fill="none" stroke="${col}" stroke-width="${f(8 * ms)}" stroke-linecap="round" opacity="0.16"/>`);
      out.push(`<path data-path="1" d="${pd}" fill="none" stroke="${col}" stroke-width="${f(2.4 * ms)}" stroke-linecap="round" opacity="0.85"/>`);
      out.push(`<path d="${pd}" fill="none" stroke="#ffffff" stroke-width="${f(1.4 * ms)}" stroke-linecap="round" stroke-dasharray="${f(6 * ms)} ${f(18 * ms)}" stroke-dashoffset="${f(-m.t * 96 * ms)}" opacity="0.55"/>`);
      out.push(`<circle cx="${f(pt.x)}" cy="${f(pt.y)}" r="${f(7 * ms)}" fill="${col}" filter="url(#xv-glow)"/>`);
      if (m.status === 'dropped') out.push(`<text x="${f(pt.x)}" y="${f(pt.y + 4 * ms)}" text-anchor="middle" font-size="${f(11 * ms)}" fill="#000">✕</text>`);
      if (legible(ms)) out.push(`<text x="${f(pt.x + 10 * ms)}" y="${f(pt.y - 9 * ms)}" fill="${col}" font-size="${f(14 * ms)}" font-weight="bold"${halo(ms)}>${esc(trunc(m.label, 34))}</text>`);
      out.push('</g>');
    }

    // flashes
    for (const fl of fr.flashes) {
      if (fl.amount <= 0.01) continue;
      const s = fl.s || 1;
      const col = fl.kind === 'complete' ? COLORS.good : fl.kind === 'clock' || fl.kind === 'pause' ? COLORS.warn : COLORS.bad;
      out.push(`<circle cx="${f(X(fl.x))}" cy="${f(Y(fl.y))}" r="${f((20 + 30 * fl.amount) * s)}" fill="none" stroke="${col}" stroke-width="${f(Math.max(3 * s, 2.5))}" opacity="${f(fl.amount)}"/>`);
      if (legible(s)) out.push(`<text x="${f(X(fl.x))}" y="${f(Y(fl.y) - 34 * s)}" text-anchor="middle" fill="${col}" font-size="${f(15 * s)}" opacity="${f(fl.amount)}">${esc(fl.kind)}${fl.text ? ': ' + esc(trunc(fl.text, 30)) : ''}</text>`);
    }
    out.push('</svg>');
    return out.join('\n');
  }

  return { renderSVG, viewBoxOf, COLORS, ICON, curve, onCurve, esc, trunc, S, PAD };
});
