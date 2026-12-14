/* The host side of embed/iframe.html: send commands to the player, log what it sends back. */
(function () {
  'use strict';
  const frame = document.getElementById('player'), log = document.getElementById('log'), scn = document.getElementById('scn');
  const send = (msg) => frame.contentWindow.postMessage(msg, '*');
  let mode = '2d', steps = true, n = 0;
  const cmds = {
    play: () => send({ type: 'execviz.play' }), pause: () => send({ type: 'execviz.pause' }),
    prev: () => send({ type: 'execviz.prev' }), next: () => send({ type: 'execviz.next' }),
    now: () => send({ type: 'execviz.setVersion', version: 'now' }), after: () => send({ type: 'execviz.setVersion', version: 'after' }),
    mode: () => { mode = mode === '2d' ? '3d' : '2d'; send({ type: 'execviz.setMode', mode }); },
    steps: () => { steps = !steps; send({ type: 'execviz.panels', steps }); },
    state: () => send({ type: 'execviz.getState', id: ++n })
  };
  document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => cmds[b.dataset.cmd]()));
  scn.addEventListener('change', () => send({ type: 'execviz.load', id: scn.value }));
  document.getElementById('size').addEventListener('change', (e) => {
    const [w, h] = e.target.value.split('x');
    frame.style.width = /%$/.test(w) ? w : w + 'px'; frame.style.height = /%$/.test(h) ? h : h + 'px';
  });
  window.addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || !e.data || typeof e.data.type !== 'string') return;
    const m = e.data;
    if (m.type === 'execviz.ready') {
      scn.innerHTML = (m.scenarios || []).map((id) => `<option${id === m.scenario ? ' selected' : ''}>${id}</option>`).join('');
    }
    const line = m.type === 'execviz.code'
      ? `${m.type} ${m.phase} step ${m.step} ${m.version}: ${(m.refs || []).map((r) => r.file.split('/').pop() + ':' + r.lines.join('-') + '@' + r.side).join(', ')}${(m.highlights || []).map((h) => `  «${h.text}» line ${h.line} [${h.start}, ${h.end})`).join('')}`
      : `${m.type} ${JSON.stringify(Object.assign({}, m, { type: undefined, scenarios: m.scenarios ? m.scenarios.length + ' ids' : undefined }))}`;
    log.textContent = line + '\n' + log.textContent.slice(0, 20000);
  });
})();
