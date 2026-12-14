// Detail levels (semantic zoom): decided from the scenario's structure, deterministically.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const dsl = require('../src/dsl.js');
const engine = require('../src/engine.js');
const { renderSVG } = require('../src/render2d.js');

const load = (f) => { const r = dsl.compile(require(path.join(__dirname, 'fixtures', f))); assert.deepEqual(r.errors, []); return { m: r.model, L: engine.layout(r.model) }; };

test('nested actors that hold actors become smaller frames inside their parent', () => {
  const { L } = load('nested.json');
  assert.deepEqual(Object.keys(L.subs).sort(), ['cpool', 'eng']);
  assert.equal(L.subs.eng.parent, 'A');
  assert.equal(L.subs.cpool.parent, 'eng');
  assert.ok(L.subs.cpool.s < L.subs.eng.s && L.subs.eng.s < 1);
  // a sub frame lies inside its parent
  const e = L.subs.eng, c = L.subs.cpool, a = L.blocks.A;
  assert.ok(c.x >= e.x && c.y >= e.y && c.x + c.w <= e.x + e.w + 1e-9 && c.y + c.h <= e.y + e.h + 1e-9);
  assert.ok(e.x >= a.x && e.y >= a.y && e.x + e.w <= a.x + a.w + 1e-9 && e.y + e.h <= a.y + a.h + 1e-9);
});

test('a flat scenario has no nested frames', () => {
  const { L } = load('demo.json');
  assert.deepEqual(Object.keys(L.subs), []);
});

test('each step zooms onto the deepest frame all its action is in; the result shows the whole scene', () => {
  const { m, L } = load('nested.json');
  assert.deepEqual(L.focus.map((f) => (f ? f.id : '-')), ['-', '-', '-', '-', 'eng', 'eng', 'eng', 'eng', '-']);
  assert.equal(L.focus.length, m.steps.length + 1);
  // the same layout twice: the same focus (deterministic)
  assert.deepEqual(engine.layout(m).focus, L.focus);
});

test('frames carry the view and the scale of every entity', () => {
  const { m, L } = load('nested.json');
  const fr = engine.frameAt(m, L, 6);
  assert.equal(fr.zoom, 'eng');
  assert.deepEqual(fr.view, { x: L.subs.eng.x, y: L.subs.eng.y, w: L.subs.eng.w, h: L.subs.eng.h });
  const by = Object.fromEntries(fr.ents.map((e) => [e.id, e]));
  assert.equal(by.A.s, 1);
  assert.equal(by.mf.s, L.subs.eng.s);
  assert.equal(by.job.s, L.subs.cpool.s);
  assert.ok(by.eng.frame && by.cpool.frame);
  // half-way through step 4 the view is between the whole scene and eng's frame
  const mid = engine.frameAt(m, L, 3 + engine.TRANSITION / 2).view;
  assert.ok(mid.w < L.bounds.w && mid.w > L.subs.eng.w);
});

test('2D: zooms its viewBox onto the frame, draws nested frames scaled, or the whole scene when asked', () => {
  const { m, L } = load('nested.json');
  const fr = engine.frameAt(m, L, 6);
  const svg = renderSVG(m, L, fr);
  const vb = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const W = L.bounds.w * 64 + 80;
  assert.ok(vb[2] < W / 2, 'zoomed in');
  assert.match(svg, /data-id="eng" data-sub="1"[^>]*scale\(0\.42\)/);
  const whole = renderSVG(m, L, fr, { zoom: false }).match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  assert.equal(whole[2], Math.round(W * 10) / 10);
  // by hand
  const hand = renderSVG(m, L, fr, { viewBox: { x: 10, y: 20, w: 300, h: 200 } });
  assert.match(hand, /viewBox="10 20 300 200"/);
});
