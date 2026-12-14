/* execviz viewer: scenario list, player (play/pause/speed/step/scrub), 2D and 3D views. */
(function () {
  'use strict';
  const { dsl, engine, render2d, render3d } = window.ExecViz;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const SECONDS_PER_STEP = 4.2;   // a step without voice-over, at 1×
  const INTRO_SECONDS = 2.8;      // one actor of the intro without voice-over, at 1×
  const VOICE_PAUSE = 1.2;        // silence after the voice-over before the next step
  const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];
  const scenarios = (window.EXECVIZ_SCENARIOS || []).slice();

  const st = { idx: 0, model: null, L: null, pos: 0, playing: false, speed: 1, mode: '3d', view3d: null, last: 0, errors: [], stepMode: false, voiceOn: true, voice: null, audioK: null, ip: 0 };
  // One timeline: the actor intro comes first, as steps 0.1, 0.2, … (st.ip runs 0..M, M = intro length),
  // then the scenario steps (st.pos runs 0..n). While st.ip < M, st.pos is 0. Global position G = st.ip + st.pos.
  const M = () => (st.model ? st.model.intro.length : 0);
  const total = () => (st.model ? M() + st.model.steps.length : 0);
  const G = () => st.ip + st.pos;
  function setG(g) {
    g = Math.max(0, Math.min(total(), g));
    if (g < M()) { st.ip = g; st.pos = 0; } else { st.ip = M(); st.pos = g - M(); }
  }
  // the intro item on screen: the one playing, or the last one finished while the steps have not started
  function introShown() { return st.model && st.pos === 0 && st.ip > 0 ? Math.min(M(), Math.ceil(st.ip - 1e-9)) - 1 : -1; }

  // ---- UI wiring ----
  const sel = $('#scenario');
  function fillList() {
    sel.innerHTML = scenarios.map((s, i) => `<option value="${i}">${esc(s.id || '')} — ${esc(s.title)}</option>`).join('');
  }
  fillList();

  const speedSel = $('#speed');
  speedSel.innerHTML = SPEEDS.map((v) => `<option value="${v}"${v === 1 ? ' selected' : ''}>${v}×</option>`).join('');
  speedSel.onchange = () => { st.speed = +speedSel.value; };
  sel.onchange = () => load(+sel.value);
  $('#play').onclick = () => toggle();
  $('#prev').onclick = () => stepBy(-1);
  $('#next').onclick = () => stepBy(1);
  $('#first').onclick = () => seek(0, true);
  $('#scrub').oninput = (e) => { st.playing = false; seek(fromBar(+e.target.value)); };
  const stepBtn = $('#stepmode');
  function setStepMode(on) {
    st.stepMode = !!on;
    stepBtn.classList.toggle('on', st.stepMode);
    stepBtn.setAttribute('aria-pressed', String(st.stepMode));
    try { localStorage.setItem('execviz.stepMode', st.stepMode ? '1' : '0'); } catch (e) { /* file:// may forbid storage */ }
    if (st.stepMode && st.playing && st.stopAt == null) st.stopAt = Math.min(total(), Math.floor(G() + 1e-6) + 1);
  }
  stepBtn.onclick = () => setStepMode(!st.stepMode);

  // ---- voice-over (audio/<ID>/voice.js + step-NN.ogg or .wav, made by tools/voice.py) ----
  const voiceBtn = $('#voice');
  // one preloaded <audio> per step, so a step starts without a decode delay
  let players = [];
  let introPlayers = [];           // the intro: one recording per introduced actor (voice.intro)
  // st.audioK: step index, or 'i<k>' for intro item k
  const playerOf = (key) => (key == null ? null : typeof key === 'string' ? introPlayers[+key.slice(1)] : players[key]);
  const curPlayer = () => playerOf(st.audioK);
  const allAudio = new Set();
  function buildPlayers() {
    for (const a of allAudio) { a.pause(); a.removeAttribute('src'); a.load(); }
    allAudio.clear();
    // a step plays only when its recording was made from the step text on screen now: never another scenario's
    // voice, never a stale one after the text was edited (voice.js from before 'src' was added: by step count)
    const steps = st.voice && st.model ? st.voice.steps : [];
    const ms = st.model ? st.model.steps : [];
    const legacy = steps.every((s) => s.src == null);
    const make = (s) => {
      if (!s.file) return null;
      const a = new Audio(); a.preload = 'auto'; a.src = s.file; a.load(); allAudio.add(a);
      // the file decides how long the step lasts: a recording swapped in by hand keeps the timing right
      a.addEventListener('loadedmetadata', () => { if (Number.isFinite(a.duration) && a.duration > 0 && Math.abs(a.duration - s.dur) > 0.05) s.dur = a.duration; });
      return a;
    };
    players = steps.map((s, k) => (k < ms.length && (legacy ? steps.length === ms.length : s.src === ms[k].text) ? make(s) : null));
    const mi = st.model ? st.model.intro : [];
    introPlayers = (st.voice && st.model && st.voice.intro ? st.voice.intro : []).map((s, k) => (k < mi.length && s.src === mi[k].text ? make(s) : null));
    if (st.voice && !players.some(Boolean) && !introPlayers.some(Boolean)) st.voice = null;
  }
  const voiceTried = {};
  function voiceFor(id) { const v = id ? (window.EXECVIZ_VOICE || {})[id] : null; return v && (!v.id || v.id === id) ? v : null; }
  function updateVoiceBtn() {
    const has = !!st.voice;
    voiceBtn.classList.toggle('on', has && st.voiceOn);
    voiceBtn.classList.toggle('none', !has);
    voiceBtn.disabled = !has;
    voiceBtn.textContent = has && st.voiceOn ? '🔊 voice' : '🔈 voice';
    voiceBtn.title = has ? `Voice-over (V): ${st.voice.speaker}, ${st.voice.effect}` : 'No voice-over for this scenario. Make one: python tools/voice.py ' + ((st.model && st.model.meta.id) || 'ID');
  }
  function attachVoice(id) {
    stopAudio();
    st.voice = voiceFor(id);
    buildPlayers();
    updateVoiceBtn();
    if (st.voice || !id || voiceTried[id]) return;
    voiceTried[id] = true;
    const s = document.createElement('script');
    s.src = `audio/${encodeURIComponent(id)}/voice.js`;
    s.onload = () => { if (st.model && st.model.meta.id === id) { st.voice = voiceFor(id); buildPlayers(); updateVoiceBtn(); } };
    s.onerror = () => s.remove();
    document.head.appendChild(s);
  }
  function setVoiceOn(on) {
    st.voiceOn = !!on;
    try { localStorage.setItem('execviz.voice', st.voiceOn ? '1' : '0'); } catch (e) { /* ignore */ }
    if (!st.voiceOn) stopAudio();
    updateVoiceBtn();
  }
  voiceBtn.onclick = () => setVoiceOn(!st.voiceOn);
  function stopAudio() { const a = curPlayer(); if (a) a.pause(); st.audioK = null; st.voiceWait = 0; }
  const audioRate = () => Math.max(0.5, Math.min(2, st.speed));
  function voiceStep(k) { return st.voiceOn && st.voice && players[k] && st.voice.steps[k] && st.voice.steps[k].dur ? st.voice.steps[k] : null; }
  function voiceIntro(k) { return st.voiceOn && st.voice && introPlayers[k] && st.voice.intro[k] && st.voice.intro[k].dur ? st.voice.intro[k] : null; }
  // real seconds of intro item k: its voice plus a pause, at least INTRO_SECONDS
  function introLen(k) {
    const base = INTRO_SECONDS / st.speed;
    const v = voiceIntro(k);
    return v ? Math.max(base, v.dur / audioRate() + VOICE_PAUSE / st.speed) : base;
  }
  const inIntro = () => !!st.model && st.ip < M();
  // real seconds of step k+1 (index k) and of its animation part, at the current speed
  function stepLen(k) {
    const base = SECONDS_PER_STEP / st.speed;
    const v = voiceStep(k);
    return v ? Math.max(base, v.dur / audioRate() + VOICE_PAUSE / st.speed) : base;
  }
  const animLen = () => (SECONDS_PER_STEP * engine.TRANSITION) / st.speed;
  // keep the audio in step with the position: playing while the voice of the current step lasts
  // The step clock waits for its audio to actually start (st.voiceWait), so the first word is never cut.
  function startAudio(a, t) {
    a.playbackRate = audioRate();
    try { a.currentTime = t; } catch (e) { /* not loaded yet: starts from 0 */ }
    st.voiceWait = performance.now();
    const done = () => { st.voiceWait = 0; };
    a.addEventListener('playing', done, { once: true });
    a.play().catch(done);
  }
  function syncVoice() {
    const cur = curPlayer();
    const stop = () => { if (cur && !cur.paused) cur.pause(); st.voiceWait = 0; };
    let key, v, t;
    if (inIntro()) {
      const k = Math.floor(st.ip + 1e-9);
      key = 'i' + k; v = st.playing ? voiceIntro(k) : null; t = (st.ip - k) * introLen(k) * audioRate();
    } else {
      const n = st.model ? st.model.steps.length : 0;
      key = Math.floor(st.pos + 1e-9);
      v = st.playing && key < n ? voiceStep(key) : null;
      t = v ? engine.stepT(st.pos - key, stepLen(key), animLen()) * audioRate() : 0;
    }
    const a = playerOf(key);
    if (!v || !a) return stop();
    if (t >= v.dur - 0.02) return stop();
    if (st.audioK !== key) { if (cur) cur.pause(); st.audioK = key; startAudio(a, t); return; }
    if (st.voiceWait) return;
    if (a.paused) { startAudio(a, t); return; }
    a.playbackRate = audioRate();
    if (Math.abs(a.currentTime - t) > 0.35) a.currentTime = t;   // after a seek or a speed change
  }

  // scrub bar in real time: a long voiced step takes a long stretch of the bar, at an even pace
  // the intro items take one unit of the bar each, like steps
  function toBar(g) {
    if (g < M()) return g;
    return M() + stepBar(g - M());
  }
  function fromBar(x) {
    if (x < M()) return x;
    return M() + barStep(x - M());
  }
  function stepBar(pos) {
    const n = st.model ? st.model.steps.length : 0;
    const k = Math.min(n - 1, Math.floor(pos + 1e-9));
    if (k < 0 || pos >= n) return pos;
    const len = stepLen(k);
    return k + engine.stepT(pos - k, len, Math.min(animLen(), len)) / len;
  }
  function barStep(x) {
    const n = st.model ? st.model.steps.length : 0;
    const k = Math.min(n - 1, Math.floor(x + 1e-9));
    if (k < 0 || x >= n) return x;
    const len = stepLen(k);
    return k + engine.stepU((x - k) * len, len, Math.min(animLen(), len));
  }
  $('#mode').onclick = () => setMode(st.mode === '3d' ? '2d' : '3d');
  $('#open').onchange = (e) => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; };
  document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', () => document.body.classList.remove('drop'));
  document.addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  // Space is play/pause wherever the focus is (a focused button must not also get "clicked")
  const isSpace = (e) => e.code === 'Space' || e.key === ' ';
  window.addEventListener('keydown', (e) => {
    if (!isSpace(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) toggle();
  }, true);
  window.addEventListener('keyup', (e) => { if (isSpace(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener('keypress', (e) => { if (isSpace(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.querySelectorAll('footer .btn').forEach((b) => b.addEventListener('mouseup', () => b.blur()));
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') stepBy(1);
    else if (e.key === 'ArrowLeft') stepBy(-1);
    else if (e.key === '+' || e.key === '=') changeSpeed(1);
    else if (e.key === '-') changeSpeed(-1);
    else if (e.key === 's' || e.key === 'S') setStepMode(!st.stepMode);
    else if (e.key === 'v' || e.key === 'V') setVoiceOn(!st.voiceOn);
    else if ((e.key === ']' || e.key === '[') && st.view3d) { st.view3d.setLabelScale(st.view3d.getLabelScale() * (e.key === ']' ? 1.15 : 1 / 1.15)); draw(0); }
    else if (e.key === 'm') setMode(st.mode === '3d' ? '2d' : '3d');
  });

  function changeSpeed(d) {
    const i = Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(st.speed) + d));
    st.speed = SPEEDS[i]; speedSel.value = String(st.speed);
  }

  function readFile(f) {
    const r = new FileReader();
    r.onload = () => {
      let sc;
      try { sc = JSON.parse(r.result); } catch (err) { showErrors([`${f.name}: invalid JSON: ${err.message}`]); return; }
      scenarios.push(sc); fillList(); load(scenarios.length - 1);
    };
    r.readAsText(f);
  }

  function showErrors(errs) {
    const box = $('#errors');
    box.hidden = !errs.length;
    box.innerHTML = errs.length ? '<b>Scenario is not valid</b><ul>' + errs.slice(0, 30).map((e) => `<li>${esc(e)}</li>`).join('') + '</ul>' : '';
  }

  function load(i) {
    st.idx = i; sel.value = String(i);
    const res = dsl.compile(scenarios[i]);
    showErrors(res.errors);
    if (!res.model) { st.model = null; return; }
    st.model = res.model; st.L = engine.layout(res.model);
    st.pos = 0; st.ip = 0; st.playing = false; st.stopAt = null;
    $('#scrub').max = String(res.model.intro.length + res.model.steps.length);
    const meta = res.model.meta;
    $('#title').innerHTML = `<span class="tid">${esc(meta.id)}</span> ${esc(meta.title)}`;
    $('#initial').textContent = meta.initial || '';
    $('#initial').hidden = !meta.initial;
    // the intro is the zero step: 0.1, 0.2, … one per actor; data-g is where the item starts on the timeline
    const mi = res.model.intro.length;
    $('#steps').innerHTML = res.model.intro.map((it, k) =>
      `<li data-g="${k}" data-c="i${k}" class="intro"><span class="n">0.${k + 1}</span>${esc(it.text)}</li>`).join('') + res.model.steps.map((s, k) =>
      `<li data-g="${mi + k}" data-c="s${k + 1}" class="${s.result ? 'result' : ''}${s.events.some((e) => e.kind === 'violation') ? ' vio' : ''}"><span class="n">${k + 1}</span>${s.at ? `<span class="at">${esc(s.at)}</span>` : ''}${esc(s.text)}</li>`).join('');
    $('#steps').querySelectorAll('li').forEach((li) => (li.onclick = () => { st.playing = false; seek(+li.dataset.g); st.playing = true; }));
    if (st.view3d) st.view3d.setModel(st.model, st.L);
    location.hash = encodeURIComponent(meta.id ? `${meta.id}@${i}` : String(i));
    attachVoice(meta.id);
    draw(0);
  }

  function toggle() {
    if (!st.model) return;
    if (G() >= total()) setG(0);
    st.playing = !st.playing;
    // step mode: play only to the end of the current step (an intro item is a step too)
    st.stopAt = st.playing && st.stepMode ? Math.min(total(), Math.floor(G() + 1e-6) + 1) : null;
  }
  function stepBy(d) {
    if (!st.model) return;
    st.playing = false;
    const g = G();
    const k = d > 0 ? Math.min(total(), Math.floor(g + 1e-6) + 1) : Math.max(0, Math.ceil(g - 1e-6) - 1);
    if (d > 0) { setG(k - 1); st.playing = true; st.stopAt = k; } // animate N -> N+1
    else seek(k);
  }
  // p: position on the whole timeline (intro items first, then the steps)
  function seek(p, stop) { if (!st.model) return; stopAudio(); setG(p); if (stop) st.playing = false; st.stopAt = null; draw(0); }

  function setMode(m) {
    if (m === '3d' && !st.view3d) {
      if (!render3d || !render3d.available()) { $('#mode').disabled = true; m = '2d'; }
      else {
        st.view3d = render3d.create($('#view3d'), $('#labels'));
        st.view3d.resize();
        if (st.model) st.view3d.setModel(st.model, st.L);
      }
    }
    st.mode = m;
    document.body.dataset.mode = m;
    $('#mode').textContent = m === '3d' ? '2D' : '3D';
    if (st.view3d) { st.view3d.setVisible(m === '3d'); st.view3d.resize(); }
    draw(0);
  }

  function updatePanel(fr) {
    const n = fr.total;
    $('#scrub').value = String(toBar(G()));
    $('#counter').textContent = fr.introText != null ? `0.${fr.introK + 1} / ${n}` : `${fr.caption} / ${n}`;
    $('#play').textContent = st.playing ? '❚❚' : '▶';
    const cap = fr.introText != null ? fr.introText : fr.step ? fr.step.text : 'initial state';
    const capEl = $('#caption');
    const html = fr.introText != null ? `<span class="at">0.${fr.introK + 1}</span>${esc(cap)}` : `${fr.step && fr.step.at ? `<span class="at">${esc(fr.step.at)}</span>` : ''}${esc(cap)}`;
    if (capEl._h !== html) { capEl.innerHTML = html; capEl._h = html; capEl.classList.toggle('result', !!(fr.step && fr.step.result)); }
    const wEl = $('#what');
    const items = fr.introText == null && fr.step && fr.step.desc ? fr.step.desc : [];
    const wh = items.length ? '<div class="wh">What happens in this step</div><ul>' + items.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>' : '';
    if (wEl._h !== wh) { wEl.innerHTML = wh; wEl._h = wh; wEl.hidden = !wh; }
    const vio = fr.violations;
    const vEl = $('#violations');
    const vh = vio.map((v) => `<div class="v">⚠ ${esc(v.text)}</div>`).join('');
    if (vEl._h !== vh) { vEl.innerHTML = vh; vEl._h = vh; }
    const notes = fr.notes.map((x) => `<div class="note">ℹ ${esc(x.text)}</div>`).join('');
    const nEl = $('#notes');
    if (nEl._h !== notes) { nEl.innerHTML = notes; nEl._h = notes; }
    const cur = fr.introText != null ? 'i' + fr.introK : 's' + fr.caption;
    $('#steps').querySelectorAll('li').forEach((li) => li.classList.toggle('cur', li.dataset.c === cur));
  }

  function draw(dt) {
    if (!st.model) return;
    const fr = engine.frameAt(st.model, st.L, st.pos);
    const ik = introShown();
    if (ik >= 0) { const it = st.model.intro[ik]; fr.highlight = it.id; fr.introText = it.text; fr.introK = ik; }
    if (st.mode === '2d') $('#view2d').innerHTML = render2d.renderSVG(st.model, st.L, fr);
    else if (st.view3d) st.view3d.render(fr, dt);
    updatePanel(fr);
    return fr;
  }

  function tick(now) {
    const dt = st.last ? Math.min(0.1, (now - st.last) / 1000) : 0;
    st.last = now;
    // hold the clock while a step's voice is starting (at most 1.5 s, in case the audio never starts)
    if (st.voiceWait && now - st.voiceWait > 1500) st.voiceWait = 0;
    if (st.model && st.playing && !st.voiceWait && inIntro()) {
      // an intro item: an even pace, its length set by its voice
      const k = Math.floor(st.ip + 1e-9), len = introLen(k);
      const t = (st.ip - k) * len + dt;
      st.ip = t >= len ? k + 1 : k + t / len;
      if (st.stopAt != null && G() >= st.stopAt) { setG(st.stopAt); st.playing = false; st.stopAt = null; }
    } else if (st.model && st.playing && !st.voiceWait) {
      const n = st.model.steps.length;
      const k = Math.min(n - 1, Math.floor(st.pos + 1e-9));
      const len = stepLen(k), anim = Math.min(animLen(), len);
      const t = engine.stepT(st.pos - k, len, anim) + dt;
      st.pos = t >= len ? k + 1 : k + engine.stepU(t, len, anim);
      if (st.stopAt != null && G() >= st.stopAt) { setG(st.stopAt); st.playing = false; st.stopAt = null; }
      if (st.pos >= n) { st.pos = n; st.playing = false; }
    }
    syncVoice();
    if (st.mode === '3d' || st.playing) draw(dt);
    if (!window.__execvizManual) requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => { if (st.view3d) st.view3d.resize(); });

  // public hooks (used for screenshots and debugging)
  window.execviz = {
    load, seek, setMode, introLen, setStepMode, setVoiceOn, stepLen, toBar, get audio() { return curPlayer() || new Audio(); }, state: st,
    play: () => { st.playing = true; }, pause: () => { st.playing = false; },
    renderAt: (p) => { st.playing = false; setG(M() + p); return draw(0.016); },   // p: step position, after the intro
    renderAtG: (g) => { st.playing = false; setG(g); return draw(0.016); },
    scenarios
  };

  // initial selection: #ID or #ID@index, ?mode=2d
  const params = new URLSearchParams(location.search);
  const h = decodeURIComponent(location.hash.slice(1));
  let start = 0;
  if (h) { const at = h.split('@'); const byIdx = at[1] != null ? +at[1] : NaN; start = !isNaN(byIdx) && scenarios[byIdx] ? byIdx : Math.max(0, scenarios.findIndex((s) => s.id === at[0])); }
  if (scenarios.length) load(start); else showErrors(['No scenarios: run node tools/bundle.js or drop a JSON file here.']);
  let savedVoice = null; try { savedVoice = localStorage.getItem('execviz.voice'); } catch (e) { /* ignore */ }
  setVoiceOn(params.has('voice') ? params.get('voice') !== '0' : savedVoice !== '0');
  let savedStep = null; try { savedStep = localStorage.getItem('execviz.stepMode'); } catch (e) { /* ignore */ }
  setStepMode(params.has('step') ? params.get('step') !== '0' : savedStep === '1');
  setMode(params.get('mode') === '2d' ? '2d' : '3d');
  if (params.get('autoplay') !== '0') st.playing = !!st.model && params.get('autoplay') === '1';
  requestAnimationFrame(tick);
})();
