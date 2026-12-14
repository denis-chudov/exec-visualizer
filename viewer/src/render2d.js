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
  const COLORS = { neutral: '#7fb6d9', ok: '#4fd8ff', warn: '#ffb547', bad: '#ff4d5e', link: '#3aa8e6', bg: '#080c11' };
  const ICON = {
    node: '▣', client: '◉', service: '◈', component: '⚙', thread: '≋', timer: '⏱', clock: '◷', harness: '⚑',
    transaction: 'T', lock: '🔒', record: '▤', replica: '◫', log: '≡', snapshot: '⎘', future: '◌',
    state: '◆', config: '⚙', storage: '⛁', counter: '#', value: '=', error: '!'
  };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const f = (v) => (Math.round(v * 10) / 10).toString();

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

  function renderSVG(model, L, fr, opts = {}) {
    const pad = 40;
    const W = L.bounds.w * S + pad * 2, H = L.bounds.h * S + pad * 2;
    const X = (v) => pad + v * S, Y = (v) => pad + v * S;
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(H)}" width="${opts.width || f(W)}" font-family="ui-monospace,Menlo,Consolas,monospace">`);
    out.push(`<defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.link}"/></marker>
<marker id="arrw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${COLORS.warn}"/></marker></defs>`);
    out.push(`<rect width="100%" height="100%" fill="${COLORS.bg}"/>`);

    // actor blocks (top-level)
    const entById = {};
    fr.ents.forEach((e) => (entById[e.id] = e));
    for (const t of L.tops) {
      const b = L.blocks[t];
      const e = entById[t];
      if (!e) continue;
      const col = e.violated ? COLORS.bad : e.state === 'up' ? COLORS.ok : COLORS[e.tone] || COLORS.neutral;
      const dash = e.state === 'partitioned' ? ' stroke-dasharray="6 4"' : '';
      const op = ['down', 'stopped'].includes(e.state) ? 0.45 : 1;
      out.push(`<g data-id="${esc(t)}" opacity="${f(op * e.alpha)}">`);
      out.push(`<rect x="${f(X(b.x))}" y="${f(Y(b.y))}" width="${f(b.w * S)}" height="${f(b.h * S)}" rx="10" fill="#0e1822" stroke="${col}" stroke-width="${e.hot ? 2.5 : 1.2}"${dash}${e.hot ? ' filter="url(#glow)"' : ''}/>`);
      out.push(`<text x="${f(X(b.x) + 10)}" y="${f(Y(b.y) + 26)}" fill="${col}" font-size="19" font-weight="bold">${ICON[e.type] || ''} ${esc(trunc(e.name, Math.floor(b.w * S / 12)))}</text>`);
      out.push(`<text x="${f(X(b.x) + 10)}" y="${f(Y(b.y) + 48)}" fill="${COLORS[e.tone] || COLORS.neutral}" font-size="15">${esc(e.type)} · ${esc(e.state)}</text>`);
      if (fr.highlight === t) out.push(`<rect x="${f(X(b.x) - 6)}" y="${f(Y(b.y) - 6)}" width="${f(b.w * S + 12)}" height="${f(b.h * S + 12)}" rx="14" fill="none" stroke="#7fe0ff" stroke-width="3" filter="url(#glow)"/>`);
      if (['down', 'stopped'].includes(e.state)) out.push(`<path d="M${f(X(b.x))},${f(Y(b.y))}L${f(X(b.x + b.w))},${f(Y(b.y + b.h))}M${f(X(b.x + b.w))},${f(Y(b.y))}L${f(X(b.x))},${f(Y(b.y + b.h))}" stroke="${COLORS.bad}" stroke-width="2" opacity="0.6"/>`);
      if (e.attrs && e.attrs.jump) out.push(`<text x="${f(X(b.x + b.w) - 10)}" y="${f(Y(b.y) + 22)}" text-anchor="end" fill="${COLORS.warn}" font-size="16">${esc(e.attrs.jump)}</text>`);
      out.push('</g>');
    }

    // links
    for (const l of fr.links) {
      const warn = l.type === 'waits';
      const c = curve(X(l.x1), Y(l.y1), X(l.x2), Y(l.y2));
      out.push(`<path data-link="${esc(l.id)}" d="M${f(X(l.x1))},${f(Y(l.y1))}Q${f(c.cx)},${f(c.cy)} ${f(X(l.x2))},${f(Y(l.y2))}" fill="none" stroke="${warn ? COLORS.warn : COLORS.link}" stroke-width="${l.hot ? 2.2 : 1.4}" opacity="${f(l.alpha * 0.9)}"${warn ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#${warn ? 'arrw' : 'arr'})"/>`);
      const m = onCurve(X(l.x1), Y(l.y1), c, X(l.x2), Y(l.y2), 0.5);
      out.push(`<text x="${f(m.x)}" y="${f(m.y - 4)}" text-anchor="middle" fill="${warn ? COLORS.warn : COLORS.link}" font-size="13" opacity="${f(l.alpha)}">${esc(l.type)}${l.label ? ': ' + esc(trunc(l.label, 22)) : ''}</text>`);
    }

    // inner entities (child actors and objects)
    for (const e of fr.ents) {
      if (e.top) continue;
      const w = L.CELL * S - 10, h = L.CELL * S - 14;
      const x = X(e.x) - w / 2, y = Y(e.y) - h / 2;
      const col = e.violated || e.lost ? COLORS.bad : COLORS[e.tone] || COLORS.neutral;
      const actor = e.kind === 'actor';
      const glow = e.hot || e.violated || e.pulse > 0.2;
      out.push(`<g data-id="${esc(e.id)}" opacity="${f(e.alpha)}">`);
      out.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${actor ? 3 : 7}" fill="${e.violated ? '#2a0e14' : actor ? '#0f2030' : '#0c1a26'}" stroke="${col}" stroke-width="${f(1 + (e.hot ? 1 : 0) + e.pulse * 2)}"${actor ? ' stroke-dasharray="3 2"' : ''}${glow ? ' filter="url(#glow)"' : ''}/>`);
      out.push(`<text x="${f(x + 5)}" y="${f(y + 17)}" fill="${col}" font-size="14" font-weight="bold">${ICON[e.type] || ''} ${esc(trunc(e.name, 10))}</text>`);
      out.push(`<text x="${f(x + 5)}" y="${f(y + 34)}" fill="#8aa4b8" font-size="11">${esc(e.type)}</text>`);
      out.push(`<text x="${f(x + 5)}" y="${f(y + h - 8)}" fill="${COLORS[e.tone] || COLORS.neutral}" font-size="13">${esc(trunc(e.state, 11))}</text>`);
      if (e.lost) out.push(`<path d="M${f(x)},${f(y)}L${f(x + w)},${f(y + h)}M${f(x + w)},${f(y)}L${f(x)},${f(y + h)}" stroke="${COLORS.bad}" stroke-width="2"/>`);
      out.push('</g>');
    }

    // messages
    for (const m of fr.msgs) {
      const x1 = X(m.x1), y1 = Y(m.y1), x2 = X(m.x2), y2 = Y(m.y2);
      const c = curve(x1, y1, x2, y2);
      const pt = onCurve(x1, y1, c, x2, y2, m.t);
      const col = m.status === 'dropped' ? COLORS.bad : m.status === 'inflight' ? COLORS.warn : '#bff3ff';
      out.push(`<g data-msg="${esc(m.id)}" opacity="${f(m.alpha)}">`);
      out.push(`<path d="M${f(x1)},${f(y1)}Q${f(c.cx)},${f(c.cy)} ${f(x2)},${f(y2)}" fill="none" stroke="${col}" stroke-width="1" stroke-dasharray="2 4" opacity="0.6"/>`);
      out.push(`<circle cx="${f(pt.x)}" cy="${f(pt.y)}" r="7" fill="${col}" filter="url(#glow)"/>`);
      if (m.status === 'dropped') out.push(`<text x="${f(pt.x)}" y="${f(pt.y + 4)}" text-anchor="middle" font-size="11" fill="#000">✕</text>`);
      out.push(`<text x="${f(pt.x + 10)}" y="${f(pt.y - 9)}" fill="${col}" font-size="14" font-weight="bold">${esc(trunc(m.label, 34))}</text>`);
      out.push('</g>');
    }

    // flashes
    for (const fl of fr.flashes) {
      if (fl.amount <= 0.01) continue;
      const col = fl.kind === 'complete' ? COLORS.ok : fl.kind === 'clock' || fl.kind === 'pause' ? COLORS.warn : COLORS.bad;
      out.push(`<circle cx="${f(X(fl.x))}" cy="${f(Y(fl.y))}" r="${f(20 + 30 * fl.amount)}" fill="none" stroke="${col}" stroke-width="3" opacity="${f(fl.amount)}"/>`);
      out.push(`<text x="${f(X(fl.x))}" y="${f(Y(fl.y) - 34)}" text-anchor="middle" fill="${col}" font-size="15" opacity="${f(fl.amount)}">${esc(fl.kind)}${fl.text ? ': ' + esc(trunc(fl.text, 30)) : ''}</text>`);
    }
    out.push('</svg>');
    return out.join('\n');
  }

  return { renderSVG, COLORS };
});
