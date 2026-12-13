/* Three.js shared helpers: orbit placement scene, offscreen model rendering,
 * and file importers used by more than one mode.
 */
(() => {
  'use strict';

  const LL = window.LL;
  const { el, state, P, clamp } = LL;
  const gfx = {};
  const DEG = Math.PI / 180;
  // Charts are laid out in visual angle for this reference FOV; fov changes zoom.
  const CHART_REF_TAN = Math.tan(20 * DEG);

  function makeLabel(text, color) {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(29,43,61,0.86)';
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

  /* High-frequency text target texture for the built-in eye-mode models.
   * Fine type and grid lines give defocus a visible blur cue. */
  function makeDetailTexture(variant) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#f4f7fb'; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(38,54,77,0.22)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 16) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512);
      g.moveTo(0, i); g.lineTo(512, i); g.stroke();
    }
    g.fillStyle = '#16283f';
    g.textAlign = 'center';
    g.font = 'bold 150px Segoe UI';
    g.fillText('E', 256, 168);
    g.font = 'bold 62px Consolas';
    g.fillText('20 / 20', 256, 262);
    g.font = 'bold 46px Segoe UI';
    g.fillText(variant || 'FOCUS', 256, 332);
    g.font = 'bold 34px Consolas';
    g.fillText('VISUAL ACUITY', 256, 388);
    g.font = 'bold 26px Consolas';
    g.fillText('1 2 3 4 5 6 7 8 9', 256, 436);
    for (let r = 0; r < 2; ++r) {
      g.font = 'bold 30px Consolas';
      g.fillText(r ? 'm n w x z' : 'a e o c v', 256, 470 + r * 26);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    return tex;
  }

  /* Snellen-style tumbling-E chart. Fine optotypes plus a grid give a strong
   * high-frequency cue, so a small defocus is immediately visible. */
  function makeEyeChartTexture(distanceMM) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 640;
    const g = c.getContext('2d');
    g.fillStyle = '#f7f9fc'; g.fillRect(0, 0, 512, 640);
    g.strokeStyle = 'rgba(38,54,77,0.18)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 16) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 640); g.stroke();
    }
    for (let j = 0; j <= 640; j += 16) {
      g.beginPath(); g.moveTo(0, j); g.lineTo(512, j); g.stroke();
    }
    g.strokeStyle = '#16283f'; g.lineWidth = 4; g.strokeRect(10, 10, 492, 620);
    g.fillStyle = '#101b2b';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 150px Segoe UI'; g.fillText('E', 256, 108);

    // Tumbling E rows, optotypes shrinking toward the bottom.
    const rows = [
      { size: 78, gap: 118, deg: [0, 90, 180, 270], y: 220 },
      { size: 56, gap: 84, deg: [90, 180, 270, 0], y: 300 },
      { size: 40, gap: 62, deg: [180, 270, 0, 90, 180], y: 366 },
      { size: 29, gap: 46, deg: [270, 0, 90, 180, 270, 0], y: 422 },
      { size: 22, gap: 36, deg: [0, 180, 90, 270, 0, 180, 90], y: 468 },
    ];
    rows.forEach((row) => {
      const n = row.deg.length;
      const x0 = 256 - (n - 1) * row.gap / 2;
      row.deg.forEach((deg, i) => {
        g.save();
        g.translate(x0 + i * row.gap, row.y);
        g.rotate(deg * DEG);
        g.font = `bold ${row.size}px Segoe UI`;
        g.fillText('E', 0, 0);
        g.restore();
      });
    });

    g.fillStyle = '#0d5f46';
    g.font = 'bold 34px Consolas';
    g.fillText(`${distanceMM} mm  /  ${(1000 / distanceMM).toFixed(2)} D`, 256, 545);
    g.fillStyle = '#16283f';
    g.font = 'bold 22px Consolas';
    g.fillText('VISUAL ACUITY  ·  TUMBLING E', 256, 590);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    return tex;
  }

  function clearGroup(group) {
    group.traverse((o) => {
      if (o.userData && o.userData.noDispose) return;
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          if (m.map && m.map !== state.image.texture) m.map.dispose();
          m.dispose();
        });
      }
      if (o.userData && o.userData.labelTexture) o.userData.labelTexture.dispose();
    });
    while (group.children.length) group.remove(group.children[0]);
  }

  /* OrbitControls with damping only settles when update() runs every frame, and
   * dragging/zooming never triggers our param-driven render path. Keep a single
   * shared animation loop alive so every placement view stays interactive. */
  let orbitLoopRunning = false;
  function startOrbitLoop() {
    if (orbitLoopRunning) return;
    orbitLoopRunning = true;
    const tick = () => {
      if (gfx.placementControls && gfx.placementRenderer && gfx.placementScene && gfx.placementCamera) {
        gfx.placementControls.update();
        gfx.placementRenderer.render(gfx.placementScene, gfx.placementCamera);
      }
      if (LL.modes.binocular && typeof LL.modes.binocular.renderPlacementFrame === 'function') {
        LL.modes.binocular.renderPlacementFrame();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ---- orbit placement scene (image + 3D modes) ---- */
  function initPlacementIfPresent() {
    const canvas = el('placementCanvas');
    if (!canvas) return;
    gfx.placementRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    gfx.placementRenderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    gfx.placementRenderer.setClearColor(0xeef2f8, 1);
    gfx.placementRenderer.outputEncoding = THREE.sRGBEncoding;

    gfx.placementScene = new THREE.Scene();
    gfx.placementScene.add(new THREE.AmbientLight(0xffffff, 0.82));
    const key = new THREE.DirectionalLight(0xffffff, 0.75);
    key.position.set(300, 400, 500);
    gfx.placementScene.add(key);

    gfx.placementContent = new THREE.Group();
    gfx.placementScene.add(gfx.placementContent);

    gfx.placementCamera = new THREE.PerspectiveCamera(48, 1, 1, 8000);
    gfx.placementCamera.position.set(360, 260, 320);
    gfx.placementControls = new THREE.OrbitControls(gfx.placementCamera, canvas);
    gfx.placementControls.enableDamping = true;
    gfx.placementControls.dampingFactor = 0.08;
    // Model mode spans 300–2000 mm from the eye; frame the middle of that range.
    gfx.placementControls.target.set(0, 0,
      state.mode === 'model' ? -(P('model').D || 2300) + 1000 : -((P() && P().a) || 300) * 0.5);

    const resize = () => {
      const w = canvas.clientWidth || 600, h = canvas.clientHeight || 380;
      gfx.placementRenderer.setSize(w, h, false);
      gfx.placementCamera.aspect = w / h;
      gfx.placementCamera.updateProjectionMatrix();
      renderPlacement();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
    startOrbitLoop();
  }

  function buildPlacement(opt) {
    if (!gfx.placementContent) return;
    clearGroup(gfx.placementContent);
    const p = P();
    const physW = p.physW || 100, physH = state.image.physH;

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
      gfx.placementContent.add(plane);
      const lab = makeLabel('OBJECT  z=0', '#62b6ff');
      lab.position.set(0, physH / 2 + 24, 0);
      gfx.placementContent.add(lab);
    } else if (state.model.root) {
      const clone = state.model.root.clone(true);
      clone.traverse((o) => { o.userData.noDispose = true; });
      gfx.placementContent.add(clone);
      const lab = state.mode === 'model'
        ? makeLabel(LL.scene ? 'SHARED SCENE  7 CHARTS + 3 SOLIDS' : 'EYE CHARTS', '#62b6ff')
        : makeLabel(p.proceduralName ? 'DEMO MODEL' : `3D MODEL  z=-${p.depth}`, '#62b6ff');
      lab.position.set(0, 160, state.mode === 'model' ? -p.D + 1000 : -p.depth);
      gfx.placementContent.add(lab);
    }

    const eyeMode = state.mode === 'model' || state.mode === 'binocular';
    if (isFinite(opt.f) || eyeMode) {
      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(p.R, p.R, p.t, 64, 1, false),
        new THREE.MeshPhongMaterial({ color: 0x9ad8ff, transparent: true, opacity: 0.34,
          side: THREE.DoubleSide, shininess: 90 })
      );
      lens.rotation.x = Math.PI / 2;
      // Eye modes: crystalline lens sits just in front of the eyeball.
      lens.position.z = eyeMode ? -p.D + 8 : -p.a;
      if (eyeMode) lens.scale.set(0.55, 0.55, 1);
      gfx.placementContent.add(lens);
      const lab = eyeMode
        ? makeLabel('晶状体 ≈19 D（人眼默认）', '#2b9bd6')
        : makeLabel(`LENS  f=${opt.f.toFixed(0)}  R=${p.R}`, '#2b9bd6');
      lab.position.set(p.R + 50, 0, eyeMode ? -p.D + 8 : -p.a);
      gfx.placementContent.add(lab);
    }

    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(12, 24, 16),
      new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x334455 })
    );
    eye.position.z = -p.D;
    gfx.placementContent.add(eye);
    const eyeLab = eyeMode
      ? makeLabel('人眼  Ø≈24 mm / 瞳孔可调', '#1d2b3d')
      : makeLabel('EYE', '#1d2b3d');
    eyeLab.position.set(30, 28, -p.D);
    gfx.placementContent.add(eyeLab);

    gfx.placementContent.add(makeLine([
      new THREE.Vector3(0, 0, 40), new THREE.Vector3(0, 0, -p.D - 40),
    ], 0x8394ad, true));
    const half = state.mode === 'image' ? physH / 2 : 100;
    [-1, 1].forEach((sign) => {
      gfx.placementContent.add(makeLine([
        new THREE.Vector3(0, sign * half, 0),
        new THREE.Vector3(0, 0, -p.a),
        new THREE.Vector3(0, 0, -p.D),
      ], 0x5f84b8, false));
    });

    if (isFinite(opt.b) && Math.abs(opt.m) < 50) {
      const zImg = -(p.a + opt.b);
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
      gfx.placementContent.add(im);
      const lab = makeLabel(
        `${opt.kind === 'virtual' ? 'VIRTUAL' : 'REAL'} IMAGE  z=${zImg.toFixed(0)}`, '#e5772e');
      lab.position.set(0, ih / 2 + 22, zImg);
      gfx.placementContent.add(lab);
    }

    const zFocus = -p.D + opt.diopter;
    const fw = state.mode === 'model' ? 900 : Math.max(physW, 220);
    const fh = state.mode === 'model' ? 600 : Math.max(physH, 160);
    const fp = new THREE.Mesh(
      new THREE.PlaneGeometry(fw, fh),
      new THREE.MeshBasicMaterial({ color: 0x57d6a3, transparent: true, opacity: 0.12,
        side: THREE.DoubleSide, depthWrite: false })
    );
    fp.position.z = zFocus;
    gfx.placementContent.add(fp);
    const fLab = makeLabel(`FOCUS ${opt.diopter.toFixed(0)} mm`, '#0d9265');
    fLab.position.set(0, -fh / 2 - 22, zFocus);
    gfx.placementContent.add(fLab);

    renderPlacement();
  }

  function renderPlacement() {
    if (!gfx.placementRenderer) return;
    gfx.placementControls.update();
    gfx.placementRenderer.render(gfx.placementScene, gfx.placementCamera);
  }

  /* ---- offscreen model renderer ---- */
  function initModelRenderIfPresent() {
    const canvas = el('modelCanvas');
    if (!canvas) return;
    gfx.offRenderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    gfx.offRenderer.setPixelRatio(1);
    gfx.offRenderer.setClearColor(0xf0f4fa, 1);
    gfx.offRenderer.outputEncoding = THREE.sRGBEncoding;

    gfx.renderScene = new THREE.Scene();
    gfx.renderScene.background = new THREE.Color(0xf0f4fa);
    gfx.renderScene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 0.95);
    key.position.set(-200, 260, -100);
    gfx.renderScene.add(key);
    const fill = new THREE.DirectionalLight(0x9ecbff, 0.45);
    fill.position.set(220, -120, -250);
    gfx.renderScene.add(fill);

    gfx.modelCamera = new THREE.Camera();
    gfx.modelCamera.matrixAutoUpdate = false;
    gfx.modelCamera.matrixWorld.identity();
    gfx.modelCamera.matrixWorldInverse.identity();

    const W = canvas.width, H = canvas.height;
    gfx.renderTarget = new THREE.WebGLRenderTarget(W, H, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
    });
    gfx.pixelBuf = new Uint8Array(W * H * 4);
    gfx.accumBuf = new Float32Array(W * H * 3);
  }

  function setModelRoot(root, procedural) {
    if (state.model.root && gfx.renderScene) gfx.renderScene.remove(state.model.root);
    state.model.root = root;
    state.model.procedural = procedural;
    if (procedural && LL.scene) {
      // Shared scene has local z = -s; flip z and move the eye plane to -D so
      // a target at distance s lands at world z = s - D.
      root.position.set(0, 0, -P('model').D);
      root.rotation.set(0, 0, 0);
      root.scale.set(1, 1, -1);
    } else {
      root.position.z = -P('model').depth;
    }
    if (gfx.renderScene) gfx.renderScene.add(root);
    LL.scheduleUpdate();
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

  /* Custom projective camera used by the 3D mode: thin-lens + pupil offset. */
  function projectionMatrix(px, py, opt, mode = 'model') {
    const p = P(mode);
    const a = p.a;
    const e = opt.e;
    const df = opt.diopter;
    const f = opt.f;
    const beta = isFinite(f) ? 1 - e / f : 1;
    const denConst = beta * a + e;
    const delta = beta * (1 - df / e) + df / e;
    // FOV must scale the angular mapping, otherwise the slider is inert.
    const k = mode === 'model' ? CHART_REF_TAN / Math.tan((p.fov || 40) * DEG / 2) : 1;
    const m = new THREE.Matrix4();
    m.set(
      k * df, 0, k * delta * px, k * px * (delta * a + e - df),
      0, k * df, k * delta * py, k * py * (delta * a + e - df),
      0, 0, 1, 0,
      0, 0, beta * df, denConst * df
    );
    return m;
  }

  function renderModelObserved(opt) {
    const canvas = el('modelCanvas');
    const W = canvas.width, H = canvas.height;
    if (!state.model.root || !gfx.offRenderer || opt.e <= 1) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e9edf4'; ctx.fillRect(0, 0, W, H);
      return;
    }
    gfx.offRenderer.setSize(W, H, false);
    gfx.renderTarget.setSize(W, H);
    gfx.accumBuf.fill(0);

    const samples = LL.optics.pupilSamples(P().samples, P().pupil);
    for (let si = 0; si < samples.length; ++si) {
      gfx.modelCamera.projectionMatrix.copy(projectionMatrix(samples[si][0], samples[si][1], opt));
      gfx.modelCamera.projectionMatrixInverse.copy(gfx.modelCamera.projectionMatrix).invert();
      gfx.offRenderer.setRenderTarget(gfx.renderTarget);
      gfx.offRenderer.clear();
      gfx.offRenderer.render(gfx.renderScene, gfx.modelCamera);
      gfx.offRenderer.readRenderTargetPixels(gfx.renderTarget, 0, 0, W, H, gfx.pixelBuf);
      for (let y = 0; y < H; ++y) {
        const srcRow = (H - 1 - y) * W * 4;
        const dstRow = y * W * 3;
        for (let x = 0; x < W; ++x) {
          const s = srcRow + x * 4, d = dstRow + x * 3;
          gfx.accumBuf[d] += gfx.pixelBuf[s];
          gfx.accumBuf[d + 1] += gfx.pixelBuf[s + 1];
          gfx.accumBuf[d + 2] += gfx.pixelBuf[s + 2];
        }
      }
    }
    gfx.offRenderer.setRenderTarget(null);

    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const n = samples.length;
    for (let i = 0, j = 0; i < W * H * 3; i += 3, j += 4) {
      img.data[j] = gfx.accumBuf[i] / n;
      img.data[j + 1] = gfx.accumBuf[i + 1] / n;
      img.data[j + 2] = gfx.accumBuf[i + 2] / n;
      img.data[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ---- shared file importers ---- */
  function loadImageFile(file, onDone, onFail) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        state.image.img = img;
        LL.optics.prepareImageData();
        state.image.texture = null;
        onDone(img, file);
      };
      img.onerror = () => onFail(new Error('Image decode failed'));
      img.src = e.target.result;
    };
    reader.onerror = () => onFail(new Error('File read failed'));
    reader.readAsDataURL(file);
  }

  function loadModelFile(file, onDone, onFail) {
    const name = file.name.toLowerCase();
    const done = (obj) => onDone(normalizeImported(obj), file);
    if (name.endsWith('.obj')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try { done(new THREE.OBJLoader().parse(e.target.result)); } catch (err) { onFail(err); }
      };
      reader.onerror = () => onFail(new Error('File read failed'));
      reader.readAsText(file);
    } else if (name.endsWith('.gltf')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try { new THREE.GLTFLoader().parse(e.target.result, '', (gltf) => done(gltf.scene), onFail); }
        catch (err) { onFail(err); }
      };
      reader.onerror = () => onFail(new Error('File read failed'));
      reader.readAsText(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        try { new THREE.GLTFLoader().parse(e.target.result, '', (gltf) => done(gltf.scene), onFail); }
        catch (err) { onFail(err); }
      };
      reader.onerror = () => onFail(new Error('File read failed'));
      reader.readAsArrayBuffer(file);
    }
  }

  Object.assign(gfx, {
    makeLabel, makeLine, makeDetailTexture, makeEyeChartTexture, clearGroup, startOrbitLoop, initPlacementIfPresent, buildPlacement, renderPlacement,
    initModelRenderIfPresent, setModelRoot, normalizeImported, projectionMatrix,
    renderModelObserved, loadImageFile, loadModelFile,
  });
  LL.gfx = gfx;
})();
