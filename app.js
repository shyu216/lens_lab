/* Thin-lens placement + accommodation simulator.
 * All optical quantities are in millimetres. Code comments are English.
 */
(() => {
  'use strict';

  const el = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const DEG = Math.PI / 180;

  const state = {
    mode: 'image',
    ready: false,
    lens: { f: 450, R: 25, t: 6, a: 300, D: 360, noLens: false },
    eye: { diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false },
    image: { img: null, canvas: null, data: null, physW: 100 },
    model: { root: null, useLens: true, depth: 160, procedural: true },
    dist: { physW: 100, physH: 67, diameter: 50, f: 450, a: 300, D: 360, gain: 1 },
  };

  let placementRenderer, placementScene, placementCamera, placementControls, placementContent;
  let offRenderer, renderScene, modelCamera, renderTarget, pixelBuf, accumBuf;
  let updateTimer = null, sweepTimer = null, sweepPhase = 0;

  /* ------------------------------------------------------------------ */
  /* Default image (a procedural high-contrast target)                   */
  /* ------------------------------------------------------------------ */
  function makeDefaultImage() {
    const c = document.createElement('canvas');
    c.width = 768; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#f5f7fb'; g.fillRect(0, 0, c.width, c.height);

    // checkerboard for high-frequency detail
    const s = 48;
    for (let y = 0; y < c.height; y += s) {
      for (let x = 0; x < c.width; x += s) {
        g.fillStyle = ((x / s + y / s) % 2 === 0) ? '#26364d' : '#dfe7f2';
        g.fillRect(x, y, s, s);
      }
    }
    // colored quadrants and concentric rings
    g.fillStyle = 'rgba(98,182,255,0.72)'; g.fillRect(0, 0, 384, 256);
    g.fillStyle = 'rgba(255,159,107,0.72)'; g.fillRect(384, 256, 384, 256);
    g.strokeStyle = '#ffffff'; g.lineWidth = 5;
    for (let r = 45; r <= 210; r += 45) {
      g.beginPath(); g.arc(384, 256, r, 0, Math.PI * 2); g.stroke();
    }
    g.fillStyle = '#101820';
    g.font = 'bold 42px Segoe UI';
    g.fillText('NEAR TARGET', 40, 62);
    g.font = 'bold 30px Segoe UI';
    g.fillText('THIN LENS DEMO', 42, 470);
    g.fillStyle = '#57d6a3';
    g.font = 'bold 26px Consolas';
    g.fillText('+', 380, 270);

    const img = new Image();
    img._src = c.toDataURL('image/png');
    return img;
  }

  function prepareImageData() {
    const img = state.image.img;
    if (!img || !img.complete) return;
    const c = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    state.image.canvas = c;
    state.image.data = g.getImageData(0, 0, c.width, c.height);
    state.image.physH = state.image.physW * c.height / c.width;
  }

  function sampleSourceAt(xMM, yMM, physW, physH, out) {
    const data = state.image.data;
    if (!data || !isFinite(xMM) || !isFinite(yMM)) {
      out[0] = 245; out[1] = 247; out[2] = 250; return false;
    }
    const { width: w, height: h } = data;
    const sx = (xMM / physW + 0.5) * w - 0.5;
    const sy = (0.5 - yMM / physH) * h - 0.5;
    if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) {
      out[0] = 245; out[1] = 247; out[2] = 250; return false;
    }
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    const fx = sx - x0, fy = sy - y0;
    const d = data.data;
    const i00 = (y0 * w + x0) * 4;
    const i10 = i00 + 4;
    const i01 = i00 + w * 4;
    const i11 = i01 + 4;
    for (let k = 0; k < 3; ++k) {
      const a = d[i00 + k] * (1 - fx) + d[i10 + k] * fx;
      const b = d[i01 + k] * (1 - fx) + d[i11 + k] * fx;
      out[k] = a * (1 - fy) + b * fy;
    }
    return true;
  }

  function sampleSource(xMM, yMM, out) {
    return sampleSourceAt(xMM, yMM, state.image.physW, state.image.physH, out);
  }

  /* ------------------------------------------------------------------ */
  /* Optics                                                              */
  /* ------------------------------------------------------------------ */
  function effectiveFocal() {
    if (state.lens.noLens) return Infinity;
    if (state.mode === 'model' && !state.model.useLens) return Infinity;
    return state.lens.f;
  }

  function computeOptics() {
    const a = state.lens.a, D = state.lens.D;
    const e = D - a;
    const f = effectiveFocal();
    let b = Infinity, m = Infinity, apparent = D, kind = 'no-lens';
    if (isFinite(f)) {
      const inv = 1 / f - 1 / a;
      b = Math.abs(inv) < 1e-7 ? Infinity : 1 / inv;
      m = isFinite(b) ? -b / a : Infinity;
      if (b > 0) {
        apparent = e - b;
        kind = apparent > 0 ? 'real' : 'behind-eye';
      } else {
        apparent = e + Math.abs(b);
        kind = 'virtual';
      }
    }
    return {
      a, D, e, f, b, m,
      apparent: Math.abs(apparent),
      signedApparent: apparent,
      kind,
      diopter: 1000 / state.eye.diopter,
      fnum: isFinite(f) ? f / (2 * state.lens.R) : Infinity,
    };
  }

  function pupilSamples(count, radius) {
    const pts = [];
    if (count <= 1) return [[0, 0]];
    const n = count === 5 ? 5 : count === 9 ? 3 : 5;
    for (let j = 0; j < n; ++j) {
      for (let i = 0; i < n; ++i) {
        const x = ((i + 0.5) / n * 2 - 1) * radius;
        const y = ((j + 0.5) / n * 2 - 1) * radius;
        if (x * x + y * y <= radius * radius) pts.push([x, y]);
      }
    }
    // 9-point option: 3x3 grid + center (already included for odd n)
    return pts.length ? pts : [[0, 0]];
  }

  /* ------------------------------------------------------------------ */
  /* Observed 2D image: backward ray trace, pupil integration            */
  /* ------------------------------------------------------------------ */
  function renderObservedImage(opt) {
    const canvas = el('imageCanvas');
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const out = img.data;
    const { a, e, f, D } = opt;
    const df = opt.diopter;
    const tanHalf = Math.tan(state.eye.fov / 2 * DEG);
    const aspect = H / W;
    const R = state.lens.R;
    const k = isFinite(f) ? 1 + a / e - a / f : 1 + a / e;
    const alpha = e / df;
    const samples = pupilSamples(state.eye.samples, state.eye.pupil);
    const rgb = [0, 0, 0];
    let validTotal = 0, sampleTotal = 0;

    if (e <= 1 || df <= 1) {
      ctx.fillStyle = '#e9edf4'; ctx.fillRect(0, 0, W, H);
      el('observedCaption').textContent = '几何无效：观测点必须在透镜之后，且调节距离必须为正。';
      return;
    }

    for (let v = 0; v < H; ++v) {
      const ty = (1 - 2 * (v + 0.5) / H) * tanHalf * aspect;
      for (let u = 0; u < W; ++u) {
        const tx = (2 * (u + 0.5) / W - 1) * tanHalf;
        const Xf = df * tx, Yf = df * ty;
        let r = 0, g = 0, b = 0, n = 0;
        for (let si = 0; si < samples.length; ++si) {
          const px = samples[si][0], py = samples[si][1];
          const lx = (1 - alpha) * px + alpha * Xf;
          const ly = (1 - alpha) * py + alpha * Yf;
          if (lx * lx + ly * ly > R * R) continue;
          const xo = k * lx - (a / e) * px;
          const yo = k * ly - (a / e) * py;
          sampleSource(xo, yo, rgb);
          r += rgb[0]; g += rgb[1]; b += rgb[2]; ++n;
        }
        const idx = (v * W + u) * 4;
        if (n === 0) {
          out[idx] = 245; out[idx + 1] = 247; out[idx + 2] = 250;
        } else {
          out[idx] = r / n; out[idx + 1] = g / n; out[idx + 2] = b / n;
          validTotal += n; sampleTotal += samples.length;
        }
        out[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const pass = sampleTotal ? (100 * validTotal / sampleTotal).toFixed(0) : '0';
    el('observedCaption').innerHTML =
      `CPU 反向光线追迹 · ${samples.length} 个瞳孔采样 · 透镜透过 ${pass}% · ` +
      `焦度 ${state.eye.diopter.toFixed(1)} D (${df.toFixed(0)} mm)`;
  }

  /* ------------------------------------------------------------------ */
  /* Distortion + visible range (non-paraxial thin lens)                 */
  /* ------------------------------------------------------------------ */
  // Backward trace: retinal direction with tangent r = tan(phi) hits the
  // lens at radius y = e*r. Abbe sine condition gives
  //   sin(theta_in) = y/f - sin(phi),  h = y - a*tan(theta_in)
  // Paraxial limit: h = r * e * (1 + a/e - a/f).
  function distObjectRadius(r, o) {
    if (r <= 0) return 0;
    const y = o.e * r;
    const sinPhi = r / Math.sqrt(1 + r * r);
    const s = y / o.f - sinPhi;
    if (Math.abs(s) >= 0.9995) return NaN;
    const tanIn = s / Math.sqrt(1 - s * s);
    return y - o.a * tanIn;
  }

  function distOptics() {
    const d = state.dist;
    const R = d.diameter / 2;
    const e = d.D - d.a;
    if (e <= 1 || d.a <= 1 || d.f <= 1) return null;
    const inv = 1 / d.f - 1 / d.a;
    const b = Math.abs(inv) < 1e-7 ? Infinity : 1 / inv;
    const M = isFinite(b) ? -b / d.a : Infinity;
    const kPar = 1 + d.a / e - d.a / d.f;
    const rMax = R / e;                        // tan of aperture half-angle
    const thetaMax = Math.atan(rMax);
    const hMax = distObjectRadius(rMax, { e, a: d.a, f: d.f });
    const hParMax = R * kPar;
    const radialErr = isFinite(hMax) && Math.abs(hParMax) > 1e-6
      ? (hMax - hParMax) / hParMax : NaN;
    const apparent = isFinite(b)
      ? Math.abs(b < 0 ? Math.abs(b) + e : Math.abs(b) - e) : 0;
    return {
      a: d.a, f: d.f, R, e, b, M, kPar, rMax, thetaMax,
      hMax: isFinite(hMax) ? hMax : NaN,
      hParMax,
      radialErr,
      apparent,
      fnum: d.f / d.diameter,
    };
  }

  function renderDist() {
    const d = state.dist;
    const o = distOptics();
    if (!o) {
      ['distSourceCaption', 'distWarpCaption'].forEach((id) => {
        el(id).textContent = '几何无效：观测点必须在透镜之后（D > a）。';
      });
      return;
    }
    state.dist.opt = o;

    // visible fraction of the image rectangle inside the aperture disk
    let inside = 0;
    const N = 160;
    for (let j = 0; j < N; ++j) {
      for (let i = 0; i < N; ++i) {
        const x = ((i + 0.5) / N - 0.5) * d.physW;
        const y = (0.5 - (j + 0.5) / N) * d.physH;
        if (x * x + y * y <= o.hMax * o.hMax) ++inside;
      }
    }
    const visFrac = inside / (N * N);

    /* ---- left: source image + visible-range overlay ---- */
    const sc = el('distSourceCanvas'), sw = sc.width, sh = sc.height;
    const sctx = sc.getContext('2d');
    sctx.fillStyle = '#eef2f8'; sctx.fillRect(0, 0, sw, sh);
    if (state.image.canvas) {
      const margin = 18;
      const iw = state.image.canvas.width, ih = state.image.canvas.height;
      const scale = Math.min((sw - 2 * margin) / iw, (sh - 2 * margin) / ih);
      const dw = iw * scale, dh = ih * scale;
      const ox = (sw - dw) / 2, oy = (sh - dh) / 2;
      const cx = ox + dw / 2, cy = oy + dh / 2;
      sctx.drawImage(state.image.canvas, ox, oy, dw, dh);

      const pxX = dw / d.physW, pxY = dh / d.physH;
      const rx = o.hMax * pxX, ry = o.hMax * pxY;
      const rxP = o.hParMax * pxX, ryP = o.hParMax * pxY;

      sctx.save();
      sctx.beginPath();
      sctx.rect(ox, oy, dw, dh);
      sctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      sctx.clip('evenodd');
      sctx.fillStyle = 'rgba(14,17,23,0.62)';
      sctx.fillRect(ox, oy, dw, dh);
      sctx.restore();

      sctx.strokeStyle = '#57d6a3'; sctx.lineWidth = 2;
      sctx.beginPath(); sctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); sctx.stroke();
      sctx.strokeStyle = 'rgba(87,214,163,0.85)'; sctx.setLineDash([6, 5]);
      sctx.beginPath(); sctx.ellipse(cx, cy, rxP, ryP, 0, 0, Math.PI * 2); sctx.stroke();
      sctx.setLineDash([]);
      sctx.strokeStyle = 'rgba(255,255,255,0.55)'; sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.moveTo(cx - 10, cy); sctx.lineTo(cx + 10, cy);
      sctx.moveTo(cx, cy - 10); sctx.lineTo(cx, cy + 10);
      sctx.stroke();
    }
    el('distSourceCaption').innerHTML =
      `可视物面半径 ${fmt(o.hMax, 1)} mm（近轴 ${fmt(o.hParMax, 1)}）· ` +
      `图像面积 ${(100 * visFrac).toFixed(1)}% 可见 · 绿实线=非近轴，虚线=近轴`;

    /* ---- right: distorted retinal view ---- */
    const wc = el('distWarpCanvas'), W = wc.width, H = wc.height;
    const wctx = wc.getContext('2d');
    const img = wctx.createImageData(W, H);
    const out = img.data;
    const scaleX = o.rMax, scaleY = o.rMax * H / W;
    const rgb = [0, 0, 0];
    let valid = 0;
    for (let v = 0; v < H; ++v) {
      const ty = (1 - 2 * (v + 0.5) / H) * scaleY;
      for (let u = 0; u < W; ++u) {
        const tx = (2 * (u + 0.5) / W - 1) * scaleX;
        const r = Math.hypot(tx, ty);
        const idx = (v * W + u) * 4;
        let hit = false;
        if (r <= o.rMax) {
          const hExact = distObjectRadius(r, o);
          const hPar = r * o.e * o.kPar;
          const h = hPar + d.gain * (hExact - hPar);
          const hx = r > 0 ? h * tx / r : 0;
          const hy = r > 0 ? h * ty / r : 0;
          hit = sampleSourceAt(hx, hy, d.physW, d.physH, rgb);
        }
        if (hit) {
          out[idx] = rgb[0]; out[idx + 1] = rgb[1]; out[idx + 2] = rgb[2];
          ++valid;
        } else {
          out[idx] = 238; out[idx + 1] = 242; out[idx + 2] = 248;
        }
        out[idx + 3] = 255;
      }
    }
    wctx.putImageData(img, 0, 0);
    el('distWarpCaption').innerHTML =
      `正弦条件反光线追迹 · 半视角 ${fmt(o.thetaMax * 180 / Math.PI, 1)}° · ` +
      `图像命中率 ${(100 * valid / (W * H)).toFixed(0)}% · 畸变放大 ${d.gain}×` +
      (d.gain > 1 ? '（仅显示放大，指标按 1×）' : '');

    const cell = (k, val, cls = '') => `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${val}</div></div>`;
    el('readout').innerHTML =
      cell('像距 b', isFinite(o.b) ? `${fmt(o.b, 1)} mm` : '∞') +
      cell('放大率 M', isFinite(o.M) ? `${fmt(o.M, 2)}×` : '∞') +
      cell('虚像距眼', `${fmt(o.apparent, 0)} mm`) +
      cell('f/#', o.fnum.toFixed(2)) +
      cell('透镜半张角', `${fmt(o.thetaMax * 180 / Math.PI, 1)}°`) +
      cell('可视 FOV 直径', `${fmt(2 * o.thetaMax * 180 / Math.PI, 1)}°`) +
      cell('可视物面半径', `${fmt(o.hMax, 1)} mm`) +
      cell('近轴半径', `${fmt(o.hParMax, 1)} mm`) +
      cell('边缘径向畸变', isFinite(o.radialErr)
        ? `${(100 * o.radialErr).toFixed(2)}%` : '—',
        isFinite(o.radialErr) && Math.abs(o.radialErr) > 0.1 ? 'warn' : '') +
      cell('可见图像面积', `${(100 * visFrac).toFixed(1)}%`);
  }

  /* ------------------------------------------------------------------ */
  /* Three.js placement scene                                            */
  /* ------------------------------------------------------------------ */
  function makeLabel(text, color) {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(15,20,30,0.78)';
    g.fillRect(0, 0, 320, 64);
    g.fillStyle = color;
    g.font = 'bold 28px Segoe UI';
    g.fillText(text, 12, 43);
    const tex = new THREE.CanvasTexture(c);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    spr.scale.set(90, 18, 1);
    spr.userData.labelTexture = tex;
    return spr;
  }

  function makeLine(points, color, dashed) {
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color, dashSize: 8, gapSize: 6, transparent: true, opacity: 0.75 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 });
    const line = new THREE.Line(geo, mat);
    if (dashed) line.computeLineDistances();
    return line;
  }

  function clearGroup(group) {
    group.traverse((o) => {
      if (o.userData && o.userData.noDispose) return;
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => { if (m.map && m.map !== state.image.texture) m.map.dispose(); m.dispose(); });
      }
      if (o.userData && o.userData.labelTexture) o.userData.labelTexture.dispose();
    });
    while (group.children.length) group.remove(group.children[0]);
  }

  function initPlacement() {
    const canvas = el('placementCanvas');
    placementRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    placementRenderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    placementRenderer.setClearColor(0xeef2f8, 1);
    placementRenderer.outputEncoding = THREE.sRGBEncoding;

    placementScene = new THREE.Scene();
    placementScene.add(new THREE.AmbientLight(0xffffff, 0.82));
    const key = new THREE.DirectionalLight(0xffffff, 0.75);
    key.position.set(300, 400, 500);
    placementScene.add(key);

    placementContent = new THREE.Group();
    placementScene.add(placementContent);

    placementCamera = new THREE.PerspectiveCamera(48, 1, 1, 8000);
    placementCamera.position.set(360, 260, 320);
    placementControls = new THREE.OrbitControls(placementCamera, canvas);
    placementControls.enableDamping = true;
    placementControls.dampingFactor = 0.08;
    placementControls.target.set(0, 0, -100);

    const resize = () => {
      const w = canvas.clientWidth || 600, h = canvas.clientHeight || 380;
      placementRenderer.setSize(w, h, false);
      placementCamera.aspect = w / h;
      placementCamera.updateProjectionMatrix();
      renderPlacement();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
  }

  function buildPlacement(opt) {
    clearGroup(placementContent);
    const { a, D } = state.lens;
    const physW = state.image.physW, physH = state.image.physH;

    // object / image plane
    if (state.mode === 'image' && state.image.canvas) {
      if (!state.image.texture || state.image.texture.image !== state.image.canvas) {
        state.image.texture = new THREE.CanvasTexture(state.image.canvas);
        state.image.texture.encoding = THREE.sRGBEncoding;
      }
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(physW, physH),
        new THREE.MeshBasicMaterial({ map: state.image.texture, side: THREE.DoubleSide })
      );
      plane.userData.objectPlane = true;
      placementContent.add(plane);
      const lab = makeLabel('OBJECT  z=0', '#62b6ff');
      lab.position.set(0, physH / 2 + 24, 0);
      placementContent.add(lab);
    } else if (state.model.root) {
      const clone = state.model.root.clone(true);
      clone.traverse((o) => { o.userData.noDispose = true; });
      placementContent.add(clone);
      const lab = makeLabel(state.model.procedural ? 'DEMO  60/160/260 mm' : `3D MODEL  z=-${state.model.depth}`, '#62b6ff');
      lab.position.set(0, 120, state.model.procedural ? -160 : -state.model.depth);
      placementContent.add(lab);
    }

    // lens disc with real thickness (visual only; optics use thin-lens f)
    if (isFinite(opt.f)) {
      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(state.lens.R, state.lens.R, state.lens.t, 64, 1, false),
        new THREE.MeshPhongMaterial({ color: 0x9ad8ff, transparent: true, opacity: 0.34, side: THREE.DoubleSide, shininess: 90 })
      );
      lens.rotation.x = Math.PI / 2;
      lens.position.z = -a;
      placementContent.add(lens);
      const lab = makeLabel(`LENS  f=${isFinite(opt.f) ? opt.f.toFixed(0) : 'inf'}  R=${state.lens.R}`, '#9ad8ff');
      lab.position.set(state.lens.R + 50, 0, -a);
      placementContent.add(lab);
    }

    // eye
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(12, 24, 16),
      new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x334455 })
    );
    eye.position.z = -D;
    placementContent.add(eye);
    const eyeLab = makeLabel('EYE', '#ffffff');
    eyeLab.position.set(30, 28, -D);
    placementContent.add(eyeLab);

    // optical axis and chief rays from object edges through lens centre to eye
    placementContent.add(makeLine([
      new THREE.Vector3(0, 0, 40), new THREE.Vector3(0, 0, -D - 40),
    ], 0x8394ad, true));
    const half = state.mode === 'image' ? physH / 2 : 100;
    [-1, 1].forEach((sign) => {
      placementContent.add(makeLine([
        new THREE.Vector3(0, sign * half, 0),
        new THREE.Vector3(0, 0, -a),
        new THREE.Vector3(0, 0, -D),
      ], 0x5f84b8, false));
    });

    // apparent image plane
    if (isFinite(opt.b) && Math.abs(opt.m) < 50) {
      const zImg = -(a + opt.b);
      const iw = Math.abs(opt.m) * (state.mode === 'image' ? physW : 160);
      const ih = Math.abs(opt.m) * (state.mode === 'image' ? physH : 120);
      const im = new THREE.Mesh(
        new THREE.PlaneGeometry(iw, ih),
        new THREE.MeshBasicMaterial({
          color: opt.kind === 'virtual' ? 0xffc06b : 0xff9f6b,
          transparent: true, opacity: 0.38, side: THREE.DoubleSide,
        })
      );
      im.position.z = zImg;
      placementContent.add(im);
      const lab = makeLabel(
        `${opt.kind === 'virtual' ? 'VIRTUAL' : 'REAL'} IMAGE  z=${zImg.toFixed(0)}`, '#ff9f6b');
      lab.position.set(0, ih / 2 + 22, zImg);
      placementContent.add(lab);
    }

    // eye accommodation plane
    const zFocus = -D + opt.diopter;
    const fp = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(physW, 220), Math.max(physH, 160)),
      new THREE.MeshBasicMaterial({ color: 0x57d6a3, transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false })
    );
    fp.position.z = zFocus;
    placementContent.add(fp);
    const fLab = makeLabel(`FOCUS ${opt.diopter.toFixed(0)} mm`, '#57d6a3');
    fLab.position.set(0, -Math.max(physH, 160) / 2 - 22, zFocus);
    placementContent.add(fLab);

    placementControls.target.set(0, 0, -a * 0.5);
    renderPlacement();
  }

  function renderPlacement() {
    if (!placementRenderer) return;
    placementControls.update();
    placementRenderer.render(placementScene, placementCamera);
  }

  /* ------------------------------------------------------------------ */
  /* 3D model scene and custom thin-lens projection                      */
  /* ------------------------------------------------------------------ */
  function initModelRender() {
    offRenderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    offRenderer.setPixelRatio(1);
    offRenderer.setClearColor(0xf0f4fa, 1);
    offRenderer.outputEncoding = THREE.sRGBEncoding;

    renderScene = new THREE.Scene();
    renderScene.background = new THREE.Color(0xf0f4fa);
    renderScene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 0.95);
    key.position.set(-200, 260, -100);
    renderScene.add(key);
    const fill = new THREE.DirectionalLight(0x9ecbff, 0.45);
    fill.position.set(220, -120, -250);
    renderScene.add(fill);

    modelCamera = new THREE.Camera();
    modelCamera.matrixAutoUpdate = false;
    modelCamera.matrixWorld.identity();
    modelCamera.matrixWorldInverse.identity();

    const W = el('modelCanvas').width, H = el('modelCanvas').height;
    renderTarget = new THREE.WebGLRenderTarget(W, H, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
    });
    pixelBuf = new Uint8Array(W * H * 4);
    accumBuf = new Float32Array(W * H * 3);

    buildProceduralModel();
  }

  function buildProceduralModel() {
    const group = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.48, metalness: 0.08, side: THREE.DoubleSide, ...opts,
    });

    // near layer: small cubes at z = -60 mm
    for (let i = -2; i <= 2; ++i) {
      for (let j = -1; j <= 1; ++j) {
        const cube = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 26), mat(0x4c9be8));
        cube.position.set(i * 34, j * 34, -60);
        group.add(cube);
      }
    }
    // middle layer: torus knot at z = -160 mm
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(42, 12, 128, 16), mat(0xef8b55));
    knot.position.set(0, 0, -160);
    group.add(knot);
    // far layer: wire sphere at z = -260 mm
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(58, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x47c994, wireframe: true, side: THREE.DoubleSide })
    );
    sphere.position.set(0, 0, -260);
    group.add(sphere);

    // depth grid at object plane
    const grid = new THREE.GridHelper(300, 10, 0x95a4b8, 0xc3cedd);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = 0;
    group.add(grid);

    group.traverse((o) => { o.frustumCulled = false; });
    setModelRoot(group, true);
    el('modelNote').textContent = '内置演示：近层立方体 z=60 · 中层环面 z=160 · 远层线框球 z=260 mm。';
  }

  function setModelRoot(root, procedural) {
    if (state.model.root && renderScene) renderScene.remove(state.model.root);
    state.model.root = root;
    state.model.procedural = procedural;
    // Procedural demo already encodes depth in local z; imported models use the depth slider.
    root.position.z = procedural ? 0 : -state.model.depth;
    if (renderScene) renderScene.add(root);
    scheduleUpdate();
  }

  function normalizeImported(obj) {
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scale = 200 / Math.max(size.x || 1, size.y || 1, size.z || 1);
    obj.scale.setScalar(scale);
    obj.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
    obj.traverse((o) => {
      o.frustumCulled = false;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => { m.side = THREE.DoubleSide; });
      }
    });
    const holder = new THREE.Group();
    holder.add(obj);
    return holder;
  }

  // Custom projective camera: maps world (x,y,z) to angular coordinates at eye.
  // World z is negative toward the lens; s = -z is distance from object plane.
  function projectionMatrix(px, py, opt) {
    const a = state.lens.a;
    const e = opt.e;
    const df = opt.diopter;
    const f = opt.f;
    const beta = isFinite(f) ? 1 - e / f : 1;
    const denConst = beta * a + e;
    const delta = beta * (1 - df / e) + df / e;
    const m = new THREE.Matrix4();
    m.set(
      df, 0, delta * px, px * (delta * a + e - df),
      0, df, delta * py, py * (delta * a + e - df),
      0, 0, 1, 0,
      0, 0, beta * df, denConst * df
    );
    return m;
  }

  function renderModelObserved(opt) {
    const canvas = el('modelCanvas');
    const W = canvas.width, H = canvas.height;
    if (!state.model.root || opt.e <= 1) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e9edf4'; ctx.fillRect(0, 0, W, H);
      return;
    }
    offRenderer.setSize(W, H, false);
    renderTarget.setSize(W, H);
    accumBuf.fill(0);

    const samples = pupilSamples(state.eye.samples, state.eye.pupil);
    for (let si = 0; si < samples.length; ++si) {
      modelCamera.projectionMatrix.copy(projectionMatrix(samples[si][0], samples[si][1], opt));
      modelCamera.projectionMatrixInverse.copy(modelCamera.projectionMatrix).invert();
      offRenderer.setRenderTarget(renderTarget);
      offRenderer.clear();
      offRenderer.render(renderScene, modelCamera);
      offRenderer.readRenderTargetPixels(renderTarget, 0, 0, W, H, pixelBuf);
      for (let y = 0; y < H; ++y) {
        const srcRow = (H - 1 - y) * W * 4;
        const dstRow = y * W * 3;
        for (let x = 0; x < W; ++x) {
          const s = srcRow + x * 4, d = dstRow + x * 3;
          accumBuf[d] += pixelBuf[s];
          accumBuf[d + 1] += pixelBuf[s + 1];
          accumBuf[d + 2] += pixelBuf[s + 2];
        }
      }
    }
    offRenderer.setRenderTarget(null);

    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const n = samples.length;
    for (let i = 0, j = 0; i < W * H * 3; i += 3, j += 4) {
      img.data[j] = accumBuf[i] / n;
      img.data[j + 1] = accumBuf[i + 1] / n;
      img.data[j + 2] = accumBuf[i + 2] / n;
      img.data[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    el('observedCaption').innerHTML =
      `GPU 自定义投影 · ${n} 个瞳孔采样 · 焦平面 ${opt.diopter.toFixed(0)} mm ` +
      `(${(1000 / opt.diopter).toFixed(2)} D) · ${opt.kind === 'no-lens' ? '无外部透镜' : '含外部薄透镜'}`;
  }

  /* ------------------------------------------------------------------ */
  /* UI plumbing                                                         */
  /* ------------------------------------------------------------------ */
  function fmt(v, digits = 0) { return Number(v).toFixed(digits); }

  function bindRange(id, apply, format) {
    const input = el(id), span = el(id + 'Val');
    const handler = () => {
      const v = parseFloat(input.value);
      apply(v);
      span.textContent = format ? format(v) : `${fmt(v)}`;
      scheduleUpdate();
    };
    input.addEventListener('input', handler);
    handler();
  }

  function bindCheck(id, apply, format) {
    const input = el(id), span = el(id + 'Val');
    const handler = () => {
      apply(input.checked);
      if (span) span.textContent = format ? format(input.checked) : (input.checked ? 'on' : 'off');
      scheduleUpdate();
    };
    input.addEventListener('change', handler);
    handler();
  }

  function scheduleUpdate(immediate = false) {
    if (!state.ready) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(updateAll, immediate ? 0 : 70);
  }

  function setMode(mode) {
    state.mode = mode;
    el('tabImage').classList.toggle('active', mode === 'image');
    el('tabModel').classList.toggle('active', mode === 'model');
    el('tabDist').classList.toggle('active', mode === 'dist');
    el('imageGroup').hidden = mode !== 'image';
    el('modelGroup').hidden = mode !== 'model';
    el('distGroup').hidden = mode !== 'dist';
    el('imageCanvas').hidden = mode !== 'image';
    el('modelCanvas').hidden = mode !== 'model';
    el('mainViews').hidden = mode === 'dist';
    el('distViews').hidden = mode !== 'dist';
    el('mainLegend').hidden = mode === 'dist';
    el('modePill').textContent = mode === 'image' ? 'IMAGE MODE'
      : mode === 'model' ? '3D MODEL MODE' : 'DISTORTION MODE';
    el('modeTitle').textContent = mode === 'image' ? '图像 + 薄透镜'
      : mode === 'model' ? '3D 模型 + 眼睛调节' : '畸变 & 可视范围';
    scheduleUpdate(true);
  }

  function updateReadout(opt) {
    const cell = (k, v, cls = '') => `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    const kindMap = {
      'no-lens': '无透镜', real: '实像', virtual: '虚像', 'behind-eye': '像在眼后',
    };
    const bTxt = isFinite(opt.b) ? `${fmt(opt.b, 1)} mm` : '∞';
    const mTxt = isFinite(opt.m) ? `${fmt(opt.m, 2)}×` : '∞';
    const fTxt = isFinite(opt.f) ? `${fmt(opt.f)} mm` : '∞';
    const warnSingular = isFinite(opt.f) && Math.abs(opt.f - opt.a) < 3;
    el('readout').innerHTML =
      cell('焦距 f', fTxt) +
      cell('像距 b', bTxt) +
      cell('放大率 M', mTxt) +
      cell('透镜→眼 e', `${fmt(opt.e, 0)} mm`) +
      cell('像性质', kindMap[opt.kind]) +
      cell('眼到像面', `${fmt(opt.apparent, 0)} mm`) +
      cell('眼睛调节', `${state.eye.diopter.toFixed(1)} D / ${fmt(opt.diopter, 0)} mm`) +
      cell('焦距比 f/#', isFinite(opt.fnum) ? opt.fnum.toFixed(2) : '∞') +
      (warnSingular ? cell('警告', 'f≈a，像在无穷远', 'warn') : '');

    if (state.mode === 'image') {
      el('placementCaption').innerHTML =
        `物体在 z=0，透镜在 z=−${fmt(opt.a)}，眼在 z=−${fmt(opt.D)}。橙色面为${kindMap[opt.kind]}；绿色面为眼睛当前焦平面。`;
    } else {
      el('placementCaption').innerHTML = state.model.procedural
        ? `演示场景近/中/远层在 z=−60/−160/−260 mm，透镜 z=−${fmt(opt.a)}，眼 z=−${fmt(opt.D)}。绿色面为当前焦平面。`
        : `3D 模型中心 z=−${state.model.depth}，透镜 z=−${fmt(opt.a)}，眼 z=−${fmt(opt.D)}。绿色面为当前焦平面。`;
    }
  }

  function updateAll() {
    if (!state.ready) return;
    if (state.mode === 'dist') { renderDist(); return; }
    const opt = computeOptics();
    updateReadout(opt);
    buildPlacement(opt);
    if (state.mode === 'image') renderObservedImage(opt);
    else renderModelObserved(opt);
    renderPlacement();
  }

  function setupUI() {
    bindRange('physW', (v) => { state.image.physW = v; state.image.physH = v * (state.image.data ? state.image.data.height / state.image.data.width : 2 / 3); }, (v) => `${v} mm`);
    bindRange('modelDepth', (v) => {
      state.model.depth = Math.min(v, state.lens.a - 20);
      if (state.model.root && !state.model.procedural) state.model.root.position.z = -state.model.depth;
    }, () => `${state.model.depth} mm`);
    bindRange('f', (v) => { state.lens.f = v; }, (v) => `${v} mm`);
    bindRange('R', (v) => { state.lens.R = v; }, (v) => `${v} mm`);
    bindRange('t', (v) => { state.lens.t = v; }, (v) => `${v} mm`);
    bindRange('a', (v) => {
      state.lens.a = v;
      if (state.lens.D < v + 20) { state.lens.D = v + 20; el('D').value = state.lens.D; el('DVal').textContent = `${state.lens.D} mm`; }
      el('modelDepth').max = Math.max(40, v - 20);
      if (state.model.depth > v - 20) {
        state.model.depth = v - 20;
        el('modelDepth').value = state.model.depth;
        el('modelDepthVal').textContent = `${state.model.depth} mm`;
        if (state.model.root && !state.model.procedural) state.model.root.position.z = -state.model.depth;
      }
    }, (v) => `${v} mm`);
    bindRange('D', (v) => {
      state.lens.D = v;
      if (state.lens.a > v - 20) { state.lens.a = v - 20; el('a').value = state.lens.a; el('aVal').textContent = `${state.lens.a} mm`; }
    }, (v) => `${v} mm`);
    bindRange('focusDiopter', (v) => { state.eye.diopter = v; }, (v) => `${v.toFixed(1)} D / ${fmt(1000 / v)} mm`);
    bindRange('pupil', (v) => { state.eye.pupil = v; }, (v) => `${v.toFixed(1)} mm`);
    bindRange('fov', (v) => { state.eye.fov = v; }, (v) => `${v}°`);
    el('samples').addEventListener('change', () => {
      state.eye.samples = parseInt(el('samples').value, 10);
      el('samplesVal').textContent = el('samples').selectedOptions[0].textContent;
      scheduleUpdate();
    });
    bindCheck('noLens', (v) => { state.lens.noLens = v; }, (v) => v ? 'on' : 'off');
    bindCheck('useLens', (v) => { state.model.useLens = v; }, (v) => v ? 'on' : 'off');
    bindCheck('sweep', (v) => {
      state.eye.sweep = v;
      clearInterval(sweepTimer);
      if (v) {
        sweepTimer = setInterval(() => {
          sweepPhase += 0.16;
          const d = 1.2 + (Math.sin(sweepPhase) + 1) * 4.4;
          el('focusDiopter').value = d.toFixed(1);
          el('focusDiopter').dispatchEvent(new Event('input'));
        }, 130);
      }
    }, (v) => v ? 'scanning' : 'off');

    bindRange('distPhysW', (v) => { state.dist.physW = v; }, (v) => `${v} mm`);
    bindRange('distPhysH', (v) => { state.dist.physH = v; }, (v) => `${v} mm`);
    bindRange('distDiam', (v) => { state.dist.diameter = v; }, (v) => `${v} mm`);
    bindRange('distF', (v) => { state.dist.f = v; }, (v) => `${v} mm`);
    bindRange('distA', (v) => {
      state.dist.a = v;
      if (state.dist.D < v + 1) {
        state.dist.D = v + 20;
        el('distD').value = state.dist.D;
        el('distDVal').textContent = `${state.dist.D} mm`;
      }
    }, (v) => `${v} mm`);
    bindRange('distD', (v) => {
      state.dist.D = v;
      if (state.dist.a > v - 1) {
        state.dist.a = Math.max(20, v - 1);
        el('distA').value = state.dist.a;
        el('distAVal').textContent = `${state.dist.a} mm`;
      }
    }, (v) => `${v} mm`);
    bindRange('distGain', (v) => { state.dist.gain = v; }, (v) => v === 1 ? '1× (真实)' : `${v}× (放大)`);

    el('distSync').addEventListener('click', () => {
      const s = state.dist;
      s.physW = state.image.physW;
      s.physH = Math.round(state.image.physH || s.physW * 2 / 3);
      s.f = state.lens.f;
      s.diameter = 2 * state.lens.R;
      s.a = state.lens.a;
      s.D = state.lens.D;
      const set = (id, v, unit = ' mm') => {
        el(id).value = v;
        el(id + 'Val').textContent = `${v}${unit}`;
      };
      set('distPhysW', s.physW); set('distPhysH', s.physH);
      set('distF', s.f); set('distDiam', s.diameter);
      set('distA', s.a); set('distD', s.D);
      scheduleUpdate(true);
    });
    el('distDownloadWarp').addEventListener('click', () => {
      download(el('distWarpCanvas').toDataURL('image/png'), 'distorted_view.png');
    });
    el('distDownloadMask').addEventListener('click', () => {
      download(el('distSourceCanvas').toDataURL('image/png'), 'visible_range.png');
    });

    el('tabImage').addEventListener('click', () => setMode('image'));
    el('tabModel').addEventListener('click', () => setMode('model'));
    el('tabDist').addEventListener('click', () => setMode('dist'));

    const setFocus = (mm) => {
      const d = clamp(1000 / mm, 0.5, 12);
      el('focusDiopter').value = d.toFixed(1);
      el('focusDiopter').dispatchEvent(new Event('input'));
    };
    el('autoFocus').addEventListener('click', () => {
      const o = computeOptics();
      if (o.apparent > 10 && o.apparent < 1250) setFocus(o.apparent);
    });
    el('focusNear').addEventListener('click', () => setFocus(state.lens.D - 60));
    el('focusMid').addEventListener('click', () => setFocus(state.lens.D - 160));
    el('focusFar').addEventListener('click', () => setFocus(state.lens.D - 260));
    el('proceduralBtn').addEventListener('click', () => buildProceduralModel());

    el('imageFile').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          state.image.img = img;
          prepareImageData();
          state.image.texture = null;
          state.dist.physW = state.image.physW;
          state.dist.physH = Math.round(state.image.physH);
          el('distPhysW').value = state.dist.physW;
          el('distPhysWVal').textContent = `${state.dist.physW} mm`;
          el('distPhysH').value = state.dist.physH;
          el('distPhysHVal').textContent = `${state.dist.physH} mm`;
          el('imageNote').textContent = `${file.name} · ${img.naturalWidth}×${img.naturalHeight}`;
          scheduleUpdate(true);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });

    el('modelFile').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      const name = file.name.toLowerCase();
      const done = (obj) => {
        const root = normalizeImported(obj);
        setModelRoot(root, false);
        el('modelNote').textContent = `${file.name} · 已自动居中并缩放到 200 mm`;
      };
      const fail = (err) => { el('modelNote').textContent = `加载失败：${String(err).slice(0, 120)}`; };
      if (name.endsWith('.obj')) {
        const reader = new FileReader();
        reader.onload = (e) => {
          try { done(new THREE.OBJLoader().parse(e.target.result)); } catch (err) { fail(err); }
        };
        reader.readAsText(file);
      } else if (name.endsWith('.gltf')) {
        const reader = new FileReader();
        reader.onload = (e) => {
          try {
            new THREE.GLTFLoader().parse(e.target.result, '', (gltf) => done(gltf.scene), fail);
          } catch (err) { fail(err); }
        };
        reader.readAsText(file);
      } else {
        const reader = new FileReader();
        reader.onload = (e) => {
          try {
            new THREE.GLTFLoader().parse(e.target.result, '', (gltf) => done(gltf.scene), fail);
          } catch (err) { fail(err); }
        };
        reader.readAsArrayBuffer(file);
      }
    });

    el('downloadObserved').addEventListener('click', () => {
      const canvas = state.mode === 'image' ? el('imageCanvas') : el('modelCanvas');
      download(canvas.toDataURL('image/png'), 'observed_view.png');
    });
    el('downloadPlacement').addEventListener('click', () => {
      download(placementRenderer.domElement.toDataURL('image/png'), 'placement_3d.png');
    });
  }

  function download(url, name) {
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
  }

  /* ------------------------------------------------------------------ */
  /* Bootstrap                                                           */
  /* ------------------------------------------------------------------ */
  function boot() {
    const img = makeDefaultImage();
    img.onload = () => {
      state.image.img = img;
      prepareImageData();
      initPlacement();
      initModelRender();
      setupUI();
      state.ready = true;
      const params = new URLSearchParams(window.location.search);
      const m = params.get('mode');
      setMode(m === 'model' ? 'model' : m === 'dist' ? 'dist' : 'image');
      const focusParam = parseFloat(params.get('focus'));
      if (isFinite(focusParam)) {
        el('focusDiopter').value = clamp(focusParam, 0.5, 12).toFixed(1);
        el('focusDiopter').dispatchEvent(new Event('input'));
      }
      const distParams = {
        dw: 'distPhysW', dh: 'distPhysH', diameter: 'distDiam',
        df: 'distF', da: 'distA', dd: 'distD', gain: 'distGain',
      };
      Object.keys(distParams).forEach((key) => {
        const v = parseFloat(params.get(key));
        if (isFinite(v)) {
          el(distParams[key]).value = v;
          el(distParams[key]).dispatchEvent(new Event('input'));
        }
      });
      updateAll();
    };
    img.src = img._src;
  }

  boot();
})();
