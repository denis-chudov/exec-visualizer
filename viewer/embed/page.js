/* Two players mounted into a host page with ExecViz.mount; their events go to the log below them. */
(function () {
  'use strict';
  const log = document.getElementById('steps');
  const say = (who, ev, d) => { log.textContent = `${who} ${ev} ${JSON.stringify(d).slice(0, 160)}\n` + log.textContent.slice(0, 8000); };
  const a = ExecViz.mount(document.getElementById('a'), { scenario: 'IGN-7527', mode: '2d', lang: 'ru', theme: 'light' });
  const b = ExecViz.mount(document.getElementById('b'), { scenario: 'RACE-1', mode: '2d', header: false, voice: false });
  for (const [who, p] of [['A', a], ['B', b]]) for (const ev of ['load', 'step', 'version', 'ended', 'error']) p.on(ev, (d) => say(who, ev, d));
  a.on('code', (d) => say('A', 'code', { phase: d.phase, step: d.step, focus: d.focus }));
  // for checks in the browser console
  window.ExecViz.demo = { a, b };
})();
