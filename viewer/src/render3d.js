/*
 * execviz 3D renderer (three.js, global THREE from vendor/three.bundle.min.js).
 * Glass blocks on a dark circuit board, glowing routes and messages, bloom.
 * The same frames as the 2D renderer drive it (engine.frameAt).
 */
(function (root) {
  'use strict';
  const T = root.THREE;

  const TONE = { neutral: 0x3a8fd0, ok: 0x52d9ff, warn: 0xffa33a, bad: 0xff3048 };
  const ACTOR_SIZE = { node: [1.35, 1.35, 1.35], service: [1.7, 0.9, 1.5], client: [1.0, 1.0, 1.0], harness: [1.0, 1.0, 1.0], clock: [1.0, 0.5, 1.0] };
  const SYMBOL = {
    node: '▣', client: '◉', service: '◈', component: '⚙', thread: '≋', timer: '⏱', clock: '◷', harness: '⚑',
    transaction: 'T', lock: 'L', record: 'R', replica: 'P', log: '≡', snapshot: 'S', future: '◌',
    state: '◆', config: 'C', storage: 'D', counter: '#', value: '=', error: '!'
  };

  // --- procedural textures -------------------------------------------------
  function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  let MAX_ANISO = 8;
  const GLASS_OPACITY = 1; // the glass is a refracting (transmission) shell: opacity only fades it in/out

  // PCB face for the inner chip cube: dark navy board, bright cyan traces with 45° bends and a soft
  // glow drawn into the texture itself (so it stays sharp and does not depend on bloom), vias,
  // and a concentric "die" in the middle. Same face on all six sides.
  function circuitTexture(seed, size = 1024, color = '#7ff0ff', density = 1) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d');
    const k = size / 512; // thin crisp traces; the glow halo keeps them visible when the cube is small
    const bg = g.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.75);
    bg.addColorStop(0, '#061630'); bg.addColorStop(1, '#020812');
    g.fillStyle = bg; g.fillRect(0, 0, size, size);
    const r = rng(seed);
    const grid = 34, cell = size / grid;
    const P = (i) => (i + 0.5) * cell;
    // faint substrate grid
    g.strokeStyle = 'rgba(40, 110, 170, .16)'; g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < grid; i += 2) { g.moveTo(P(i), 0); g.lineTo(P(i), size); g.moveTo(0, P(i)); g.lineTo(size, P(i)); }
    g.stroke();

    const used = new Set();
    const key = (x, y) => x + ',' + y;
    // path of grid points with straight runs and 45° jogs
    function route(x, y, dx, dy, steps) {
      const pts = [[x, y]];
      for (let s2 = 0; s2 < steps; s2++) {
        const run = 2 + Math.floor(r() * 5);
        for (let i = 0; i < run; i++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 1 || ny < 1 || nx > grid - 2 || ny > grid - 2 || used.has(key(nx, ny))) return pts;
          x = nx; y = ny; used.add(key(x, y)); pts.push([x, y]);
        }
        // 45° jog then continue straight in the original direction
        const side = r() < 0.5 ? 1 : -1;
        const jx = dx === 0 ? side : dx, jy = dy === 0 ? side : dy;
        const jog = 1 + Math.floor(r() * 3);
        for (let i = 0; i < jog; i++) {
          const nx = x + jx, ny = y + jy;
          if (nx < 1 || ny < 1 || nx > grid - 2 || ny > grid - 2 || used.has(key(nx, ny))) return pts;
          x = nx; y = ny; used.add(key(x, y)); pts.push([x, y]);
        }
      }
      return pts;
    }
    function stroke(pts, w) {
      if (pts.length < 2) return;
      const path = () => { g.beginPath(); g.moveTo(P(pts[0][0]), P(pts[0][1])); for (const [x, y] of pts.slice(1)) g.lineTo(P(x), P(y)); };
      g.lineJoin = 'round'; g.lineCap = 'round';
      path(); g.strokeStyle = 'rgba(30, 150, 255, .18)'; g.lineWidth = w * 6 * k; g.stroke();
      path(); g.strokeStyle = 'rgba(70, 200, 255, .5)'; g.lineWidth = w * 2.6 * k; g.stroke();
      path(); g.strokeStyle = color; g.lineWidth = w * k; g.stroke();
      const [ex, ey] = pts[pts.length - 1];
      g.fillStyle = color; g.beginPath(); g.arc(P(ex), P(ey), 3.6 * k, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#04122a'; g.beginPath(); g.arc(P(ex), P(ey), 1.6 * k, 0, Math.PI * 2); g.fill();
    }

    // die: concentric squares with breaks
    const lo = Math.floor(grid * 0.36), hi = Math.ceil(grid * 0.64) - 1;
    for (let x = lo - 1; x <= hi + 1; x++) for (let y = lo - 1; y <= hi + 1; y++) used.add(key(x, y));
    const cx = size / 2;
    for (let ring = 0; ring < 4; ring++) {
      const half = (hi - lo + 1) * cell / 2 - ring * cell * 0.9;
      if (half < cell * 0.8) break;
      const gap = r() * 4 | 0;
      const pts = [[cx - half, cx - half], [cx + half, cx - half], [cx + half, cx + half], [cx - half, cx + half]];
      for (let e = 0; e < 4; e++) {
        if (e === gap && ring > 0) continue;
        const [a, b] = [pts[e], pts[(e + 1) % 4]];
        for (const [w, st] of [[ring ? 7 : 10, 'rgba(40,170,255,.22)'], [ring ? 3.5 : 5, 'rgba(80,210,255,.45)'], [ring ? 1.6 : 2.6, color]]) {
          g.strokeStyle = st; g.lineWidth = w * k; g.lineCap = 'square';
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        }
      }
    }
    g.fillStyle = color; g.globalAlpha = 0.9;
    const glow = g.createRadialGradient(cx, cx, 0, cx, cx, cell * 3.2);
    glow.addColorStop(0, 'rgba(160, 240, 255, .9)'); glow.addColorStop(1, 'rgba(40, 160, 255, 0)');
    g.globalAlpha = 1; g.fillStyle = glow; g.fillRect(cx - cell * 3.2, cx - cell * 3.2, cell * 6.4, cell * 6.4);
    g.fillStyle = '#e8fdff'; g.fillRect(cx - cell * 0.8, cx - cell * 0.8, cell * 1.6, cell * 1.6);
    g.globalAlpha = 1;

    // traces out of the die on every side
    for (let i = lo; i <= hi; i += 2) {
      if (r() < 0.85) stroke(route(i, lo - 1, 0, -1, 3), r() < 0.3 ? 2.6 : 1.7);
      if (r() < 0.85) stroke(route(i, hi + 1, 0, 1, 3), r() < 0.3 ? 2.6 : 1.7);
      if (r() < 0.85) stroke(route(lo - 1, i, -1, 0, 3), r() < 0.3 ? 2.6 : 1.7);
      if (r() < 0.85) stroke(route(hi + 1, i, 1, 0, 3), r() < 0.3 ? 2.6 : 1.7);
    }
    // loose traces in the free space
    for (let i = 0; i < 60 * density; i++) {
      const x = 1 + Math.floor(r() * (grid - 2)), y = 1 + Math.floor(r() * (grid - 2));
      if (used.has(key(x, y))) continue;
      used.add(key(x, y));
      const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(r() * 4)];
      stroke(route(x, y, dir[0], dir[1], 2), 1.4);
    }
    // board edge
    g.strokeStyle = 'rgba(90, 200, 255, .55)'; g.lineWidth = 3 * k; g.strokeRect(4 * k, 4 * k, size - 8 * k, size - 8 * k);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAX_ANISO;
    t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true;
    return t;
  }

  // Scene base: a plain dark navy board with a soft diagonal gradient, no traces (they only added noise)
  function baseTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 256, 256);
    bg.addColorStop(0, '#071830'); bg.addColorStop(1, '#040f20');
    g.fillStyle = bg; g.fillRect(0, 0, 256, 256);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
    return t;
  }

  function symbolTexture(sym, color) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = color; g.lineWidth = 5; g.globalAlpha = 0.9;
    g.strokeRect(10, 10, 108, 108);
    g.font = 'bold 64px ui-monospace, Menlo, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color; g.fillText(sym, 64, 68);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
    return t;
  }

  // --- renderer --------------------------------------------------------------
  function create(container, overlay) {
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, root.devicePixelRatio || 1));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.8;
    MAX_ANISO = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 8;
    renderer.outputColorSpace = T.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new T.Scene();
    scene.background = new T.Color(0x05080c);
    scene.fog = new T.FogExp2(0x05080c, 0.012);
    const pmrem = new T.PMREMGenerator(renderer);
    // soft studio environment: a dim blue gradient dome with two broad soft panels and no small hot lamps,
    // so glass gets gentle reflections and nothing burns out white
    const envScene = new T.Scene();
    const dome = new T.Mesh(new T.SphereGeometry(50, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vP; void main(){ float h = vP.y * 0.5 + 0.5; vec3 c = mix(vec3(0.01, 0.015, 0.03), vec3(0.18, 0.32, 0.5), smoothstep(0.35, 1.0, h)); gl_FragColor = vec4(c, 1.0); }'
    }));
    envScene.add(dome);
    for (const [x, y, z, w, hgt, k] of [[-18, 24, 14, 30, 18, 0.5], [20, 12, -16, 22, 12, 0.28]]) {
      const panel = new T.Mesh(new T.PlaneGeometry(w, hgt), new T.MeshBasicMaterial({ color: new T.Color(0.55 * k, 0.75 * k, 1.0 * k), side: T.DoubleSide }));
      panel.position.set(x, y, z); panel.lookAt(0, 0, 0); envScene.add(panel);
    }
    scene.environment = pmrem.fromScene(envScene, 0.06).texture;

    const camera = new T.PerspectiveCamera(32, 1, 0.1, 500);
    const controls = new T.OrbitControls(camera, renderer.domElement);
    controls.addEventListener('start', () => { userMoved = true; });
    controls.enableDamping = false; // no inertia: the scene stops as soon as the mouse is released
    controls.maxPolarAngle = Math.PI * 0.47;

    scene.add(new T.AmbientLight(0x6a8cff, 0.12));
    scene.add(new T.HemisphereLight(0x9cc8ff, 0x060a14, 0.55)); // soft fill: glass and plinths read without hot spots
    const key = new T.DirectionalLight(0xbfe6ff, 0.45); key.position.set(-6, 14, 8); scene.add(key);
    const rim = new T.DirectionalLight(0x3aa0ff, 0.3); rim.position.set(10, 6, -10); scene.add(rim);

    const composer = new T.EffectComposer(renderer);
    composer.addPass(new T.RenderPass(scene, camera));
    const bloom = new T.UnrealBloomPass(new T.Vector2(512, 512), 0.28, 0.3, 0.85);
    composer.addPass(bloom);
    composer.addPass(new T.OutputPass());

    let world = null;     // per-model group
    let objs = {};        // id -> mesh bundle
    let labels = {};      // id -> div
    let routes = {};      // key -> route bundle
    let model = null, L = null, center = { x: 0, y: 0 };
    let time = 0;
    let userMoved = false;

    const W = (x, y, h = 0) => new T.Vector3(x - center.x, h, y - center.y);

    const shared = {
      glass: new T.MeshPhysicalMaterial({ color: 0xdff2ff, metalness: 0, roughness: 0.1, transmission: 1, thickness: 0.3, ior: 1.4, attenuationColor: new T.Color(0x8cc8ff), attenuationDistance: 5, transparent: true, opacity: 1, envMapIntensity: 0.12, specularIntensity: 0.12, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }),
      rim: new T.ShaderMaterial({
        uniforms: { color: { value: new T.Color(0x8fe4ff) }, opacity: { value: 1 } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 color; uniform float opacity; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.5); gl_FragColor = vec4(color * f * 0.3 * opacity, 1.0); }',
        transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2
      }),
      edge: new T.LineBasicMaterial({ color: 0xc8f4ff, transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false })
    };

    function disposeWorld() {
      if (!world) return;
      world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== shared.glass && o.material !== shared.edge && o.material !== shared.rim) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      scene.remove(world);
      for (const d of Object.values(labels)) d.remove();
      objs = {}; labels = {}; routes = {};
    }

    function label(id, cls) {
      const d = document.createElement('div');
      d.className = 'lbl ' + (cls || '');
      overlay.appendChild(d);
      labels[id] = d;
      return d;
    }

    function makeBlock(id, type, kind, isTop) {
      const g = new T.Group();
      let size;
      if (kind === 'actor' && isTop) size = ACTOR_SIZE[type] || [1.2, 1.2, 1.2];
      else if (kind === 'actor') size = [0.8, 0.8, 0.8];
      else size = [0.9, 0.38, 0.9];
      const geo = new T.BoxGeometry(size[0], size[1], size[2]); // a plain glass cube: its edges are exactly the frame lines
      const glass = new T.Mesh(geo, shared.glass.clone());
      glass.position.y = size[1] / 2;
      glass.material.thickness = Math.min(size[0], size[1], size[2]) * 0.07; // a gentle, coherent offset: more turns the inner cube into odd clipped shapes strength follows the cube size
      // fresnel rim: the glass shows as a soft cyan sheen along its silhouette and edges
      const rim = new T.Mesh(geo, shared.rim.clone());
      rim.position.y = size[1] / 2; rim.renderOrder = 3;
      g.add(rim);
      g.userData.rim = rim;
      g.add(glass);
      const edges = new T.LineSegments(new T.EdgesGeometry(geo), shared.edge.clone());
      edges.renderOrder = 4; // exactly on the glass edges; the glass is pushed back with polygonOffset so it never hides them
      edges.position.y = size[1] / 2;
      g.add(edges);
      // inner core: circuit chip (actors) or glowing slab (objects)
      let core;
      if (kind === 'actor') {
        const tex = circuitTexture(hash(id), isTop ? 1024 : 512, '#7ff0ff', isTop ? 1.2 : 0.7);
        const cm = new T.MeshStandardMaterial({ color: 0x0c1c33, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.25, roughness: 0.85, metalness: 0, envMapIntensity: 0.08, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
        const s = size.map((v) => v * 0.62);
        core = new T.Mesh(new T.BoxGeometry(s[0], s[1], s[2]), cm);
        core.position.y = size[1] / 2;
        // crisp bright edges of the inner cube
        const ce = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(s[0] * 1.004, s[1] * 1.004, s[2] * 1.004)), new T.LineBasicMaterial({ color: 0x9ff4ff }));
        ce.position.y = size[1] / 2;
        g.add(ce);
        g.userData.coreEdges = ce;
      } else {
        const cm = new T.MeshStandardMaterial({ color: 0x0a1a28, emissive: 0x3fb8ff, emissiveIntensity: 0.5, roughness: 0.6, envMapIntensity: 0.08 });
        core = new T.Mesh(new T.BoxGeometry(size[0] * 0.66, size[1] * 0.4, size[2] * 0.66), cm);
        core.position.y = size[1] / 2;
        const sym = new T.Mesh(new T.PlaneGeometry(size[0] * 0.6, size[2] * 0.6), new T.MeshBasicMaterial({ map: symbolTexture(SYMBOL[type] || '?', '#7fc8e6'), transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
        sym.rotation.x = -Math.PI / 2; sym.position.y = size[1] + 0.012;
        g.add(sym);
        g.userData.sym = sym;
      }
      g.add(core);
      // floor glow ring for violations / flashes
      const ring = new T.Mesh(new T.RingGeometry(0.62, 0.72, 48), new T.MeshBasicMaterial({ color: TONE.bad, transparent: true, opacity: 0, side: T.DoubleSide, blending: T.AdditiveBlending, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
      ring.scale.setScalar(Math.max(size[0], size[2]) * 1.1);
      g.add(ring);
      // cross for crashed / lost
      const xg = new T.BufferGeometry().setFromPoints([new T.Vector3(-0.5, 0, -0.5), new T.Vector3(0.5, 0, 0.5), new T.Vector3(0.5, 0, -0.5), new T.Vector3(-0.5, 0, 0.5)]);
      const cross = new T.LineSegments(xg, new T.LineBasicMaterial({ color: TONE.bad, transparent: true, opacity: 0, blending: T.AdditiveBlending }));
      cross.scale.set(size[0] * 1.2, 1, size[2] * 1.2); cross.position.y = size[1] + 0.03;
      g.add(cross);
      Object.assign(g.userData, { glass, edges, core, ring, cross, size, kind, type, isTop });
      return g;
    }

    function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }

    function arcCurve(a, b, lift) {
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const d = a.distanceTo(b);
      mid.y += lift == null ? Math.min(3.2, 0.5 + d * 0.28) : lift;
      return new T.QuadraticBezierCurve3(a, mid, b);
    }

    function setModel(m, layout) {
      disposeWorld();
      model = m; L = layout;
      world = new T.Group(); scene.add(world);
      center = { x: L.bounds.w / 2, y: L.bounds.h / 2 };
      // board
      const bw = L.bounds.w + 6, bh = L.bounds.h + 6;
      // one shared base under the whole scene: plain, so the node frames and the blocks stay on top visually
      const board = new T.Mesh(new T.PlaneGeometry(bw, bh), new T.MeshStandardMaterial({ color: 0xffffff, map: null, emissive: 0xffffff, emissiveIntensity: 0.42, roughness: 0.85, metalness: 0, envMapIntensity: 0.1 }));
      board.material.map = board.material.emissiveMap = baseTexture();
      board.rotation.x = -Math.PI / 2; board.position.set(0, -0.002, 0);
      world.add(board);
      const ground = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshStandardMaterial({ color: 0x05080c, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; world.add(ground);
      // node frames: flat strips (crisp at any zoom) with pads at the corners
      for (const t of L.tops) {
        const b = L.blocks[t];
        const fm = new T.MeshBasicMaterial({ color: 0x4cc4ff, transparent: true, opacity: 0.95 });
        const fw = 0.06;
        for (const [cx, cy, sw, sh] of [[b.x + b.w / 2, b.y, b.w + fw, fw], [b.x + b.w / 2, b.y + b.h, b.w + fw, fw], [b.x, b.y + b.h / 2, fw, b.h], [b.x + b.w, b.y + b.h / 2, fw, b.h]]) {
          const strip = new T.Mesh(new T.PlaneGeometry(sw, sh), fm);
          strip.rotation.x = -Math.PI / 2; strip.position.copy(W(cx, cy, 0.006)); world.add(strip);
        }
        for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) {
          const pad = new T.Mesh(new T.PlaneGeometry(0.2, 0.2), new T.MeshBasicMaterial({ color: 0x7fd8ff }));
          pad.rotation.x = -Math.PI / 2; pad.position.copy(W(x, y, 0.008)); world.add(pad);
        }
      }
      // entities
      for (const id of m.order) {
        const d = m.decl[id];
        if (d.type === 'message') continue;
        const isTop = L.tops.includes(id);
        const blk = makeBlock(id, d.type, d.kind, isTop);
        blk.visible = false;
        world.add(blk);
        objs[id] = blk;
        label(id, d.kind === 'actor' ? (isTop ? 'actor' : 'sub') : 'obj');
      }
      // camera framing: isometric-like view from the front-left
      fitCamera();
      controls.update();
    }

    // Labels are HTML, so they do not grow with the scene by themselves: size them from the camera distance.
    // At the framing distance a label is LABEL_PX * class factor; zooming in makes it bigger, out smaller (clamped).
    const LABEL_PX = 15;
    const LABEL_K = { actor: 1.15, sub: 0.95, obj: 0.92, lnk: 0.85, msg: 0.95 };
    let fitDist = 20;
    let labelMul = 1;
    try { labelMul = +localStorage.getItem('execviz.labelScale') || 1; } catch (e) { /* file:// */ }
    function setLabelScale(m) { labelMul = Math.max(0.6, Math.min(2.5, m)); try { localStorage.setItem('execviz.labelScale', String(labelMul)); } catch (e) { /* ignore */ } return labelMul; }

    function fitCamera() {
      if (!L) return;
      const r = Math.hypot(L.bounds.w, L.bounds.h) / 2 + 1.5;
      const vfov = (camera.fov * Math.PI) / 180;
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
      const dist = r / Math.sin(Math.min(vfov, hfov) / 2) * 0.66;
      const dir = new T.Vector3(-0.42, 0.62, 0.66).normalize();
      fitDist = dist;
      camera.position.copy(dir.multiplyScalar(dist));
      controls.target.set(0, 0, 0.4);
      controls.update();
    }

    function routeFor(key, a, b, color, kind) {
      let r = routes[key];
      const sig = `${a.x.toFixed(2)},${a.z.toFixed(2)},${b.x.toFixed(2)},${b.z.toFixed(2)}`;
      if (r && r.sig === sig) return r;
      if (r) { world.remove(r.mesh); r.mesh.geometry.dispose(); }
      const curve = kind === 'link' ? arcCurve(a, b, 0.35 + a.distanceTo(b) * 0.06) : arcCurve(a, b);
      const geo = new T.TubeGeometry(curve, 48, kind === 'link' ? 0.022 : 0.03, 6, false);
      const mat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false });
      const mesh = new T.Mesh(geo, mat);
      world.add(mesh);
      r = routes[key] = { mesh, curve, sig, seen: 0 };
      return r;
    }

    const msgPool = [];
    function msgSphere(i) {
      if (!msgPool[i]) {
        const s = new T.Mesh(new T.SphereGeometry(0.14, 20, 14), new T.MeshBasicMaterial({ color: 0xa8dcef, transparent: true }));
        const halo = new T.Mesh(new T.SphereGeometry(0.3, 16, 12), new T.MeshBasicMaterial({ color: 0x4fd8ff, transparent: true, opacity: 0.25, blending: T.AdditiveBlending, depthWrite: false }));
        s.add(halo); s.userData.halo = halo;
        world.add(s); msgPool[i] = s;
      }
      return msgPool[i];
    }

    const flashPool = [];
    function flashRing(i) {
      if (!flashPool[i]) {
        const m = new T.Mesh(new T.RingGeometry(0.8, 0.95, 64), new T.MeshBasicMaterial({ color: TONE.bad, transparent: true, opacity: 0, side: T.DoubleSide, blending: T.AdditiveBlending, depthWrite: false }));
        m.rotation.x = -Math.PI / 2; m.position.y = 0.03; world.add(m); flashPool[i] = m;
      }
      return flashPool[i];
    }

    const tmp = new T.Vector3();
    function place(div, v3, show) {
      if (!show) { div.style.display = 'none'; return; }
      tmp.copy(v3).project(camera);
      if (tmp.z > 1) { div.style.display = 'none'; return; }
      const r = renderer.domElement.getBoundingClientRect();
      div.style.display = '';
      const d = Math.max(0.5, v3.distanceTo(camera.position));
      const zoom = Math.max(0.85, Math.min(2.4, Math.pow(fitDist / d, 0.7)));
      const cls = div.classList.contains('actor') ? 'actor' : div.classList.contains('sub') ? 'sub' : div.classList.contains('lnk') ? 'lnk' : div.classList.contains('msg') ? 'msg' : 'obj';
      const fs = (Math.round(LABEL_PX * LABEL_K[cls] * zoom * labelMul * 2) / 2) + 'px';
      if (div._fs !== fs) { div.style.fontSize = fs; div._fs = fs; }
      div.style.transform = `translate(-50%, -100%) translate(${((tmp.x + 1) / 2) * r.width}px, ${((1 - tmp.y) / 2) * r.height}px)`;
    }

    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

    function render(fr, dt = 0.016) {
      if (!model) return;
      time += dt;
      const seen = new Set();
      const pos = {};
      for (const e of fr.ents) {
        const g = objs[e.id];
        if (!g) continue;
        seen.add(e.id);
        const u = g.userData;
        g.visible = e.alpha > 0.01;
        const down = e.kind === 'actor' && ['down', 'stopped'].includes(e.state);
        const lift = u.isTop ? 0 : u.kind === 'actor' ? 0.02 : 0.02;
        g.position.copy(W(e.x, e.y, lift));
        if (u.isTop) g.position.y = 0;
        const s = e.phase === 'appearing' ? 0.6 + 0.4 * e.alpha : e.phase === 'vanishing' ? (e.lost ? 1 + 0.25 * (1 - e.alpha) : 0.6 + 0.4 * e.alpha) : 1;
        g.scale.setScalar(s);
        pos[e.id] = g.position.clone().setY(u.size[1] * s * (u.isTop ? 1 : 1));
        const toneHex = e.violated || e.lost ? TONE.bad : e.kind === 'actor' && e.state === 'up' ? TONE.ok : TONE[e.tone] || TONE.neutral;
        const col = new T.Color(toneHex);
        const pulse = e.pulse || 0;
        const vio = e.violated ? 0.6 + 0.4 * Math.sin(time * 5) : 0;
        if (u.coreEdges) {
          // chip cube: keep the PCB colours, tint only for warnings and failures
          const strong = toneHex === TONE.bad || toneHex === TONE.warn;
          u.core.material.emissive.set(0xffffff).lerp(col, strong ? 0.85 : 0.15);
          u.coreEdges.material.color.copy(col).lerp(new T.Color(0xffffff), strong ? 0.3 : 0.55);
          // opaque while fully visible, so the refracting glass picks the edges up too
          u.coreEdges.material.opacity = e.alpha * (down ? 0.35 : 1);
          u.coreEdges.material.transparent = u.coreEdges.material.opacity < 0.999;
        } else u.core.material.emissive.copy(col);
        u.core.material.emissiveIntensity = (down ? 0.08 : u.coreEdges ? 1.3 : 0.35) + pulse * 0.7 + vio * 0.45 + (e.hot ? 0.15 : 0);
        u.edges.material.color.copy(col).lerp(new T.Color(0xffffff), 0.6);
        u.edges.material.opacity = (0.75 + (e.hot ? 0.25 : 0) + pulse * 0.25) * e.alpha * (down ? 0.4 : 1);
        // Refraction (transmission) blurs what is inside when the block is small on screen, so it is
        // switched on only for blocks that are big enough to show it; small ones get clear glass.
        const px = (Math.max(u.size[0], u.size[1]) / Math.max(0.1, camera.position.distanceTo(g.position))) / Math.tan((camera.fov * Math.PI) / 360) * (renderer.domElement.clientHeight / 2);
        const refract = px > 150;
        if (u.refract !== refract) {
          u.refract = refract;
          u.glass.material.transmission = refract ? 1 : 0;
          u.glass.material.needsUpdate = true;
        }
        u.glass.material.opacity = (refract ? GLASS_OPACITY : 0.16) * e.alpha;
        u.rim.material.uniforms.opacity.value = e.alpha;
        u.glass.material.color.set(e.violated ? 0xf0b4bc : 0xffffff);
        u.rim.material.uniforms.color.value.set(e.violated ? TONE.bad : 0x8fe4ff);
        u.core.material.transparent = e.alpha < 1; u.core.material.opacity = e.alpha;
        if (u.sym) u.sym.material.opacity = e.alpha;
        u.ring.material.color.copy(col);
        u.ring.material.opacity = Math.max(vio * 0.55, e.hot ? 0.22 : 0, pulse * 0.5) * e.alpha;
        u.ring.scale.setScalar(Math.max(u.size[0], u.size[2]) * (1.1 + (e.violated ? 0.15 * Math.sin(time * 5) : 0) + pulse * 0.4));
        if (fr.highlight === e.id) { // intro: this actor is being introduced
          u.ring.material.color.set(0x7fe0ff);
          u.ring.material.opacity = (0.7 + 0.3 * Math.sin(time * 4)) * e.alpha;
          u.ring.scale.setScalar(Math.max(u.size[0], u.size[2]) * (1.3 + 0.06 * Math.sin(time * 4)));
        }
        u.cross.material.opacity = (down || e.lost ? 0.75 : 0) * e.alpha;
        u.cross.visible = u.cross.material.opacity > 0.01; // hidden lines still show through the refracting glass
        if (e.kind === 'actor' && e.state === 'paused') u.core.material.emissiveIntensity *= 0.35 + 0.25 * Math.sin(time * 3);

        const div = labels[e.id];
        if (div) {
          const st = e.state && !(e.kind === 'actor' && e.state === 'up') ? `<span class="st t-${e.violated ? 'bad' : e.tone}">${esc(e.state)}</span>` : '';
          const at = e.attrs && Object.keys(e.attrs).length ? `<span class="at">${Object.entries(e.attrs).map(([k, v]) => esc(k) + ': ' + esc(v)).join(' · ')}</span>` : '';
          const html = `<b>${esc(e.name)}</b><i>${esc(e.type)}</i>${st}${at}`;
          if (div._h !== html) { div.innerHTML = html; div._h = html; }
          div.style.opacity = e.alpha * (down ? 0.6 : 1);
          div.classList.toggle('hot', !!e.hot);
          div.classList.toggle('vio', !!e.violated);
          place(div, pos[e.id].clone().add(new T.Vector3(0, u.isTop ? 0.35 : 0.12, 0)), e.alpha > 0.05);
        }
      }
      for (const [id, g] of Object.entries(objs)) if (!seen.has(id)) { g.visible = false; if (labels[id]) labels[id].style.display = 'none'; }

      // links
      for (const r of Object.values(routes)) r.seen = 0;
      for (const l of fr.links) {
        if (!pos[l.from] || !pos[l.to]) continue;
        const warn = l.type === 'waits';
        const r = routeFor('L:' + l.id, pos[l.from], pos[l.to], warn ? TONE.warn : 0x4fc4ff, 'link');
        r.seen = 1;
        r.mesh.material.color.set(warn ? TONE.warn : 0x4fc4ff);
        r.mesh.material.opacity = l.alpha * (warn ? 0.4 + 0.25 * Math.sin(time * 6) : 0.5) * (l.hot ? 1 : 0.7);
        const div = labels['L:' + l.id] || label('L:' + l.id, warn ? 'lnk warn' : 'lnk');
        div.textContent = l.type + (l.label ? ': ' + l.label : '');
        div.style.opacity = l.alpha;
        place(div, r.curve.getPoint(0.5), l.alpha > 0.05);
      }
      // messages
      let mi = 0;
      for (const m of fr.msgs) {
        const a = pos[m.from] || W(m.x1, m.y1, 0.6), b = pos[m.to] || W(m.x2, m.y2, 0.6);
        const r = routeFor('M:' + m.id, a, b, 0x4fd8ff, 'msg');
        r.seen = 1;
        const col = m.status === 'dropped' ? TONE.bad : m.status === 'inflight' ? TONE.warn : 0x6fe2ff;
        r.mesh.material.color.set(col);
        r.mesh.material.opacity = 0.38 * m.alpha;
        const s = msgSphere(mi++);
        s.visible = m.alpha > 0.01;
        s.position.copy(r.curve.getPoint(Math.max(0, Math.min(1, m.t))));
        s.material.color.set(m.status === 'dropped' ? 0xd88a94 : 0xa8dcef);
        s.material.opacity = m.alpha;
        s.userData.halo.material.color.set(col);
        s.userData.halo.material.opacity = 0.18 * m.alpha;
        s.scale.setScalar(m.status === 'inflight' ? 1 + 0.15 * Math.sin(time * 8) : 1);
        const div = labels['M:' + m.id] || label('M:' + m.id, 'msg');
        div.textContent = (m.status === 'dropped' ? '✕ ' : '') + m.label;
        div.className = 'lbl msg ' + m.status;
        div.style.opacity = m.alpha;
        place(div, s.position.clone().add(new T.Vector3(0, 0.25, 0)), m.alpha > 0.05);
      }
      for (let i = mi; i < msgPool.length; i++) msgPool[i].visible = false;
      for (const [k, r] of Object.entries(routes)) if (!r.seen) { r.mesh.material.opacity = 0; if (labels[k]) labels[k].style.display = 'none'; }
      // flashes
      let fi = 0;
      for (const f of fr.flashes) {
        if (f.amount <= 0.01 || !pos[f.id]) continue;
        const ring = flashRing(fi++);
        ring.visible = true;
        ring.position.set(pos[f.id].x, 0.03, pos[f.id].z);
        ring.scale.setScalar(0.8 + 1.6 * (1 - f.amount));
        ring.material.color.set(f.kind === 'complete' ? TONE.ok : f.kind === 'clock' || f.kind === 'pause' || f.kind === 'restart' ? TONE.warn : TONE.bad);
        ring.material.opacity = f.amount * 0.6;
      }
      for (let i = fi; i < flashPool.length; i++) flashPool[i].visible = false;

      controls.update();
      composer.render();
    }

    function resize() {
      const w = container.clientWidth, h = container.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
      composer.setSize(w, h);
      bloom.setSize(w, h);
      camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); if (!userMoved) fitCamera();
    }

    function setVisible(v) { renderer.domElement.style.display = v ? '' : 'none'; overlay.style.display = v ? '' : 'none'; }

    return { setModel, render, resize, setVisible, setLabelScale, getLabelScale: () => labelMul, renderer, camera, controls };
  }

  (root.ExecViz = root.ExecViz || {}).render3d = { create, available: () => !!(T && (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })()) };
})(typeof self !== 'undefined' ? self : this);
