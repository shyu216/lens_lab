/* Binocular focus mode.
 *
 * Coordinate convention (all lengths in mm):
 *   x = right, y = up, -z = viewing direction.
 *   Left eye  L = (-ipd/2, 0, 0), right eye R = (+ipd/2, 0, 0).
 *   Focus point F = (focusX, focusY, -focusZ) is draggable in the top view.
 *   Object centre is at (tx, ty, -tz) with Euler rotation and uniform scale.
 *
 * Defocus is produced by off-axis projection: for pupil sample p=(px,py) and a
 * scene point at camera depth s, the retinal coordinate is
 *
 *   u = X/s + px*(1/d_f - 1/s)
 *
 * where d_f is the distance from that eye to F. All pupil samples coincide at
 * s = d_f (sharp focus) and diverge elsewhere (circle of confusion). Averaging
 * the renders gives smooth defocus blur while the two eye positions supply
 * genuine binocular parallax.
 */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, DEG, clamp, fmt, download } = LL;
  let zoomPanel = null;

  const spec = {
    pill: '双目视差', title: '双目视差',
    intro: '双目视差（binocular disparity）演示：两眼相距约 64 mm，各自从略不同的角度观察同一物体，融合后产生深度感。拖动俯视图的对焦点自动生成双眼视线与焦平面；左右眼画面带正确的离焦模糊与横向视差，焦平面上锐利、离焦深度模糊。',
    formula: 'u = X/s + p·(1/d_f − 1/s) &nbsp;·&nbsp; IPD = 64 mm（可调）',
    sections: [
      { title: '1. 内置多层靶标与摆放', rows: [
        { type: 'note', id: 'binNote' },
        { key: 'tx', label: '平移 X', unit: 'mm', min: -250, max: 250, step: 5,
          hint: '模型中心相对光轴的左右位置（右为正）。' },
        { key: 'ty', label: '平移 Y', unit: 'mm', min: -150, max: 150, step: 5,
          hint: '模型中心的上下位置（上为正）。' },
        { key: 'tz', label: '平移 Z（深度）', unit: 'mm', min: 200, max: 1200, step: 10,
          hint: '模型中心到双眼平面的距离。比对焦点远则模糊。' },
        { key: 'rx', label: '旋转 X', unit: '°', min: -180, max: 180, step: 5,
          hint: '绕水平轴俯仰。' },
        { key: 'ry', label: '旋转 Y', unit: '°', min: -180, max: 180, step: 5,
          hint: '绕竖直轴偏航。' },
        { key: 'rz', label: '旋转 Z', unit: '°', min: -180, max: 180, step: 5,
          hint: '绕视线轴滚转。' },
        { key: 'scale', label: '缩放', unit: '×', min: 0.2, max: 3, step: 0.1,
          hint: '模型整体等比缩放。' },
      ]},
      { title: '2. 人眼默认 · 双眼与对焦点', rows: [
        { key: 'ipd', label: '瞳距 IPD', unit: 'mm', min: 40, max: 90, step: 1,
          hint: '两眼瞳孔中心间距，人眼默认 64 mm。增大后视差更明显。' },
        { key: 'focusX', label: '对焦点 X', unit: 'mm', min: -250, max: 250, step: 5,
          hint: '也可以直接在左侧俯视图里拖动绿色对焦点。' },
        { key: 'focusY', label: '对焦点 Y', unit: 'mm', min: -150, max: 150, step: 5,
          hint: '对焦点的高度；俯视图只显示 X / Z，这一项用滑块调整。' },
        { key: 'focusZ', label: '对焦点深度', unit: 'mm', min: 150, max: 1200, step: 10,
          hint: '对焦点到双眼平面的距离。等于模型深度时模型最清晰。' },
        { type: 'buttons', items: [{ id: 'binFocusBtn', label: '对焦到模型中心', strong: true }] },
        { key: 'fov', label: '视野角 FOV', unit: '°', min: 20, max: 80, step: 1,
          hint: '单眼画面的全角视野。' },
        { key: 'pupil', label: '瞳孔半径', unit: 'mm', min: 0.5, max: 4, step: 0.1,
          hint: '瞳孔越大，同一离焦量产生的模糊圆越大。' },
        { type: 'select', key: 'samples', label: '瞳孔采样点数',
          hint: '采样越多，离焦模糊越平滑；点少时会看到多个重影。',
          options: [
            { value: 1, text: '1（针孔）' }, { value: 5, text: '5×5 网格' },
            { value: 9, text: '9 点网格' }, { value: 25, text: '25 点圆盘' },
          ]},
        { type: 'check', key: 'invertFlip', label: '倒像翻转（默认开）',
          hint: '开启后显示视网膜上的倒像（旋转 180°）；关闭则显示正立画面。' },
        { type: 'buttons', items: [
          { id: 'binDownloadL', label: '下载左眼 PNG' },
          { id: 'binDownloadR', label: '下载右眼 PNG' },
        ]},
      ]},
    ],
  };

  const defaults = {
    tx: 0, ty: 0, tz: 600, rx: 0, ry: 0, rz: 0, scale: 1,
    ipd: 64, focusX: 0, focusY: 0, focusZ: 600,
    fov: 45, pupil: 2.0, samples: 9, invertFlip: true,
  };

  /* ---- geometry helpers ---- */
  function eyePositions() {
    const h = P().ipd / 2;
    return [new THREE.Vector3(-h, 0, 0), new THREE.Vector3(h, 0, 0)];
  }

  function focusPoint() {
    return new THREE.Vector3(P().focusX, P().focusY, -P().focusZ);
  }

  function applyTransform() {
    const root = state.bino && state.bino.root;
    if (!root) return;
    const p = P();
    root.position.set(p.tx, p.ty, -p.tz);
    root.rotation.set(p.rx * DEG, p.ry * DEG, p.rz * DEG);
    root.scale.setScalar(p.scale);
  }

  /* ---- built-in multi-depth test model ---- */
  function buildDemoModel() {
    const g = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide, ...opts,
    });

    // Front layer: high-frequency text cards, creates strong horizontal parallax
    // and makes the circle of confusion obvious when defocused.
    const texNear = LL.gfx.makeDetailTexture('NEAR');
    const texMid = LL.gfx.makeDetailTexture('MID');
    const texFar = LL.gfx.makeDetailTexture('FAR');
    for (let i = -2; i <= 2; ++i) {
      const card = new THREE.Mesh(new THREE.PlaneGeometry(44, 44),
        new THREE.MeshBasicMaterial({ map: texNear, side: THREE.DoubleSide }));
      card.position.set(i * 52, -46, -105);
      g.add(card);
    }
    // Middle layer: orange knot wrapped in a fine-text card at the centre.
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(48, 13, 128, 16), mat(0xef8b55));
    g.add(knot);
    const midCard = new THREE.Mesh(new THREE.PlaneGeometry(110, 70),
      new THREE.MeshBasicMaterial({ map: texMid, side: THREE.DoubleSide }));
    midCard.position.set(0, 0, 6);
    g.add(midCard);
    // Back layer: green wire sphere and a red bar with a far text card.
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(60, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x47c994, wireframe: true, side: THREE.DoubleSide })
    );
    sphere.position.set(70, 48, 110);
    g.add(sphere);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(22, 150, 22), mat(0xe05252));
    bar.position.set(-95, 0, 110);
    g.add(bar);
    const farCard = new THREE.Mesh(new THREE.PlaneGeometry(120, 90),
      new THREE.MeshBasicMaterial({ map: texFar, side: THREE.DoubleSide }));
    farCard.position.set(0, -70, 110);
    g.add(farCard);
    // Reference floor.
    const grid = new THREE.GridHelper(360, 12, 0x95a4b8, 0xc3cedd);
    grid.rotation.x = Math.PI / 2;
    grid.position.y = -115;
    g.add(grid);

    g.traverse((o) => { o.frustumCulled = false; });
    return g;
  }

  function setRoot(root) {
    if (state.bino.root && eyeScene) eyeScene.remove(state.bino.root);
    state.bino.root = root;
    if (eyeScene) eyeScene.add(root);
    if (placementModelHolder) {
      LL.gfx.clearGroup(placementModelHolder);
      const clone = root.clone(true);
      clone.traverse((o) => { o.userData.noDispose = true; });
      placementModelHolder.add(clone);
      state.bino.placementClone = clone;
    }
    applyTransform();
    LL.scheduleUpdate(true);
  }

  /* ---- renderer setup ---- */
  let placementRenderer, placementScene, placementCamera, placementControls;
  let placementContent, placementModelHolder, placementOverlay;
  let eyeRenderer, eyeScene, eyeCamera, eyeTarget, eyePixel, eyeAccum;

  function initRenderers() {
    const pc = el('binoPlacementCanvas');
    if (!pc) return;
    placementRenderer = new THREE.WebGLRenderer({ canvas: pc, antialias: true, preserveDrawingBuffer: true });
    placementRenderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    placementRenderer.setClearColor(0xeef2f8, 1);
    placementRenderer.outputEncoding = THREE.sRGBEncoding;
    placementScene = new THREE.Scene();
    placementScene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const key = new THREE.DirectionalLight(0xffffff, 0.7);
    key.position.set(300, 400, 500);
    placementScene.add(key);
    placementContent = new THREE.Group();
    placementScene.add(placementContent);
    placementModelHolder = new THREE.Group();
    placementContent.add(placementModelHolder);
    placementOverlay = new THREE.Group();
    placementContent.add(placementOverlay);
    placementCamera = new THREE.PerspectiveCamera(46, 1, 1, 6000);
    placementCamera.position.set(360, 290, 260);
    placementControls = new THREE.OrbitControls(placementCamera, pc);
    placementControls.enableDamping = true;
    placementControls.dampingFactor = 0.08;
    const resize = () => {
      const w = pc.clientWidth || 420, h = pc.clientHeight || 300;
      placementRenderer.setSize(w, h, false);
      placementCamera.aspect = w / h;
      placementCamera.updateProjectionMatrix();
      renderPlacement();
    };
    new ResizeObserver(resize).observe(pc);
    resize();

    eyeRenderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    eyeRenderer.setPixelRatio(1);
    eyeRenderer.setClearColor(0xf0f4fa, 1);
    eyeRenderer.outputEncoding = THREE.sRGBEncoding;
    eyeScene = new THREE.Scene();
    eyeScene.background = new THREE.Color(0xf0f4fa);
    eyeScene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const key2 = new THREE.DirectionalLight(0xffffff, 0.95);
    key2.position.set(-200, 260, -100);
    eyeScene.add(key2);
    const fill = new THREE.DirectionalLight(0x9ecbff, 0.45);
    fill.position.set(220, -120, -250);
    eyeScene.add(fill);
    eyeCamera = new THREE.Camera();
    eyeCamera.matrixAutoUpdate = false;

    const c = el('binoLeftCanvas');
    const W = c.width, H = c.height;
    eyeTarget = new THREE.WebGLRenderTarget(W, H, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
    });
    eyePixel = new Uint8Array(W * H * 4);
    eyeAccum = new Float32Array(W * H * 3);
  }

  function renderPlacement() {
    if (!placementRenderer) return;
    placementControls.update();
    placementRenderer.render(placementScene, placementCamera);
  }

  // Called by the shared RAF loop in three-utils so this view's OrbitControls
  // (which lives outside the shared gfx namespace) also settles with damping.
  function renderPlacementFrame() {
    if (!placementRenderer || !placementControls) return;
    placementControls.update();
    placementRenderer.render(placementScene, placementCamera);
  }

  /* Build the eye/focus overlay inside the orbit view. */
  function updatePlacementOverlay() {
    if (!placementOverlay) return;
    applyTransformToClone();
    LL.gfx.clearGroup(placementOverlay);

    const [L, R] = eyePositions();
    const F = focusPoint();
    [[L, 0x2b9bd6], [R, 0xef8b55]].forEach(([E, color]) => {
      const eyeMesh = new THREE.Mesh(
        new THREE.SphereGeometry(12, 20, 14),
        new THREE.MeshPhongMaterial({ color, emissive: 0x223344 })
      );
      eyeMesh.position.copy(E);
      placementOverlay.add(eyeMesh);
      // Crystalline lens sits just behind each eyeball along the gaze axis.
      const dir = F.clone().sub(E).normalize();
      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(6, 6, 3, 24),
        new THREE.MeshPhongMaterial({ color: 0x9ad8ff, transparent: true, opacity: 0.55,
          side: THREE.DoubleSide })
      );
      lens.position.copy(E.clone().addScaledVector(dir, 3));
      lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      placementOverlay.add(lens);
      placementOverlay.add(LL.gfx.makeLine([E, F], color, false));
    });

    const focusMesh = new THREE.Mesh(
      new THREE.SphereGeometry(16, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0x28c98a })
    );
    focusMesh.position.copy(F);
    placementOverlay.add(focusMesh);

    // Focal-plane squares, one perpendicular to each eye's gaze axis.
    [[L, 0x2b9bd6], [R, 0xef8b55]].forEach(([E, color]) => {
      const dir = F.clone().sub(E).normalize();
      const up = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(110);
      const v = new THREE.Vector3().crossVectors(dir, u).normalize().multiplyScalar(110);
      const pts = [
        F.clone().add(u).add(v), F.clone().sub(u).add(v),
        F.clone().sub(u).sub(v), F.clone().add(u).sub(v), F.clone().add(u).add(v),
      ];
      placementOverlay.add(LL.gfx.makeLine(pts, color, false));
    });

    const lab = LL.gfx.makeLabel(`FOCUS  x=${fmt(P().focusX)}  z=${fmt(P().focusZ)}`, '#0d9265');
    lab.position.set(F.x, F.y + 55, F.z);
    placementOverlay.add(lab);
    placementControls.target.set(0, 0, -P().tz * 0.5);
    renderPlacement();
  }

  function applyTransformToClone() {
    const clone = state.bino.placementClone;
    if (!clone) return;
    const p = P();
    clone.position.set(p.tx, p.ty, -p.tz);
    clone.rotation.set(p.rx * DEG, p.ry * DEG, p.rz * DEG);
    clone.scale.setScalar(p.scale);
  }

  /* ---- perspective projection with pupil offset (thin-lens eye) ---- */
  function eyeProjection(px, py, df) {
    const W = el('binoLeftCanvas').width, H = el('binoLeftCanvas').height;
    const aspect = W / H;
    const tanHalf = Math.tan(P().fov / 2 * DEG);
    const sx = 1 / (tanHalf * aspect), sy = 1 / tanHalf;
    const near = 10, far = 4000;
    const A = -(far + near) / (far - near);
    const B = -2 * far * near / (far - near);
    const m = new THREE.Matrix4();
    m.set(
      sx, 0, -sx * px / df, -sx * px,
      0, sy, -sy * py / df, -sy * py,
      0, 0, A, B,
      0, 0, -1, 0
    );
    return m;
  }

  function renderEye(eyeIndex, samples) {
    const canvas = el(eyeIndex === 0 ? 'binoLeftCanvas' : 'binoRightCanvas');
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!state.bino.root || !eyeRenderer) {
      ctx.fillStyle = '#e9edf4'; ctx.fillRect(0, 0, W, H);
      return { df: 0, pass: 0 };
    }
    const eye = eyePositions()[eyeIndex];
    const F = focusPoint();
    const df = Math.max(1, F.distanceTo(eye));

    eyeRenderer.setSize(W, H, false);
    eyeTarget.setSize(W, H);
    eyeAccum.fill(0);
    const m = new THREE.Matrix4();
    // Build the view transform explicitly: matrixAutoUpdate is disabled, so
    // lookAt() would otherwise read a stale matrixWorld position.
    const lookM = new THREE.Matrix4().lookAt(eye, F, new THREE.Vector3(0, 1, 0));
    const quat = new THREE.Quaternion().setFromRotationMatrix(lookM);
    const one = new THREE.Vector3(1, 1, 1);

    for (let si = 0; si < samples.length; ++si) {
      const p = samples[si];
      m.copy(eyeProjection(p[0], p[1], df));
      eyeCamera.matrix.compose(eye, quat, one);
      eyeCamera.matrixWorld.copy(eyeCamera.matrix);
      eyeCamera.matrixWorldInverse.copy(eyeCamera.matrixWorld).invert();
      eyeCamera.projectionMatrix.copy(m);
      eyeCamera.projectionMatrixInverse.copy(m).invert();
      eyeRenderer.setRenderTarget(eyeTarget);
      eyeRenderer.clear();
      eyeRenderer.render(eyeScene, eyeCamera);
      eyeRenderer.readRenderTargetPixels(eyeTarget, 0, 0, W, H, eyePixel);
      for (let y = 0; y < H; ++y) {
        const src = (H - 1 - y) * W * 4;
        for (let x = 0; x < W; ++x) {
          const s = src + x * 4, d = (y * W + x) * 3;
          eyeAccum[d] += eyePixel[s];
          eyeAccum[d + 1] += eyePixel[s + 1];
          eyeAccum[d + 2] += eyePixel[s + 2];
        }
      }
    }
    eyeRenderer.setRenderTarget(null);

    const img = ctx.createImageData(W, H);
    const n = samples.length;
    const flip = !!P().invertFlip;
    for (let y = 0; y < H; ++y) {
      for (let x = 0; x < W; ++x) {
        const s = (y * W + x) * 3;
        const dx = flip ? W - 1 - x : x;
        const dy = flip ? H - 1 - y : y;
        const d = (dy * W + dx) * 4;
        img.data[d] = eyeAccum[s] / n;
        img.data[d + 1] = eyeAccum[s + 1] / n;
        img.data[d + 2] = eyeAccum[s + 2] / n;
        img.data[d + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Both eyes converge on F, so the fixation point sits at the centre of
    // each retinal view. Draw a light reticle to make it explicit.
    ctx.save();
    ctx.strokeStyle = 'rgba(13,146,101,0.62)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(W / 2 - 15, H / 2); ctx.lineTo(W / 2 + 15, H / 2);
    ctx.moveTo(W / 2, H / 2 - 15); ctx.lineTo(W / 2, H / 2 + 15);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(W / 2, H / 2, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(13,146,101,0.85)';
    ctx.font = '11px Segoe UI';
    ctx.fillText('F', W / 2 + 11, H / 2 - 9);
    ctx.restore();
    return { df, pass: 100 };
  }

  /* ---- top-down view with draggable focus point ---- */
  let topCanvas, topRect, dragging = false;

  function topViewRange() {
    return { xMin: -280, xMax: 280, zMin: 0, zMax: 1300 };
  }

  function topProject(x, z) {
    const r = topViewRange();
    return {
      x: topRect.x + (x - r.xMin) / (r.xMax - r.xMin) * topRect.w,
      y: topRect.y + (r.zMax - z) / (r.zMax - r.zMin) * topRect.h,
    };
  }

  function topUnproject(cx, cy) {
    const r = topViewRange();
    return {
      x: r.xMin + (cx - topRect.x) / topRect.w * (r.xMax - r.xMin),
      z: r.zMax - (cy - topRect.y) / topRect.h * (r.zMax - r.zMin),
    };
  }

  function drawTopView() {
    topCanvas = el('binoTopCanvas');
    if (!topCanvas) return;
    const W = topCanvas.width, H = topCanvas.height;
    const ctx = topCanvas.getContext('2d');
    topRect = { x: 34, y: 22, w: W - 68, h: H - 66 };
    ctx.fillStyle = '#f3f6fb'; ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#dbe3ee'; ctx.lineWidth = 1;
    ctx.fillStyle = '#8b9aae'; ctx.font = '11px Consolas';
    for (let z = 0; z <= 1300; z += 100) {
      const p = topProject(0, z);
      ctx.beginPath(); ctx.moveTo(topRect.x, p.y); ctx.lineTo(topRect.x + topRect.w, p.y); ctx.stroke();
      ctx.fillText(`${z}`, 6, p.y + 4);
    }
    for (let x = -200; x <= 200; x += 100) {
      const p = topProject(x, 0);
      ctx.beginPath(); ctx.moveTo(p.x, topRect.y); ctx.lineTo(p.x, topRect.y + topRect.h); ctx.stroke();
      ctx.fillText(`${x}`, p.x - 10, H - 12);
    }

    const eyeY = topProject(0, 0).y;
    const [L, R] = eyePositions();
    const lP = topProject(L.x, 0), rP = topProject(R.x, 0);

    // Head from above: cranium ellipse, nose and shoulders.
    ctx.save();
    ctx.strokeStyle = '#9db0c7'; ctx.lineWidth = 2;
    ctx.fillStyle = 'rgba(206,220,238,0.45)';
    ctx.beginPath();
    ctx.ellipse(W / 2, eyeY - 12, Math.max(46, P().ipd * 1.05), Math.max(58, P().ipd * 1.35),
      0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(W / 2, eyeY - Math.max(58, P().ipd * 1.35) - 6);
    ctx.lineTo(W / 2 - 9, eyeY - Math.max(58, P().ipd * 1.35) - 26);
    ctx.lineTo(W / 2 + 9, eyeY - Math.max(58, P().ipd * 1.35) - 26);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.arc(W / 2, eyeY + 78, Math.max(150, P().ipd * 2.6), Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    ctx.restore();

    // Eyes.
    [[lP, '#2b9bd6', 'L'], [rP, '#ef8b55', 'R']].forEach(([p, color, label]) => {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1d2b3d'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = color; ctx.font = 'bold 12px Segoe UI';
      ctx.fillText(label, p.x - 4, p.y + 22);
    });

    // Object footprint (project the 4 X/Z corners of its world bounding box).
    if (state.bino.root) {
      const box = new THREE.Box3().setFromObject(state.bino.root);
      const corners = [
        [box.min.x, box.min.z], [box.max.x, box.min.z],
        [box.max.x, box.max.z], [box.min.x, box.max.z],
      ].map(([x, z]) => topProject(x, -z));
      ctx.strokeStyle = '#7a8ca3'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
      ctx.beginPath();
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#5c6f87'; ctx.font = '11px Segoe UI';
      ctx.fillText('MODEL', corners[0].x, corners[0].y - 7);
    }

    // Gaze rays and focal-plane lines.
    const fp = topProject(P().focusX, P().focusZ);
    [[lP, L, '#2b9bd6'], [rP, R, '#ef8b55']].forEach(([p, E, color]) => {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(fp.x, fp.y); ctx.stroke();
      ctx.setLineDash([]);
      const dx = P().focusX - E.x, dz = P().focusZ;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len;
      const half = 120;
      const a = topProject(P().focusX + nx * half, P().focusZ + nz * half);
      const b = topProject(P().focusX - nx * half, P().focusZ - nz * half);
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });

    // Draggable focus point.
    ctx.fillStyle = '#28c98a';
    ctx.beginPath(); ctx.arc(fp.x, fp.y, 9, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#0d9265'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(fp.x - 15, fp.y); ctx.lineTo(fp.x + 15, fp.y);
    ctx.moveTo(fp.x, fp.y - 15); ctx.lineTo(fp.x, fp.y + 15);
    ctx.stroke();
    ctx.fillStyle = '#0d9265'; ctx.font = 'bold 12px Segoe UI';
    ctx.fillText(`F (${fmt(P().focusX)}, ${fmt(P().focusZ)})`, fp.x + 14, fp.y - 12);
  }

  function bindTopDrag() {
    const c = el('binoTopCanvas');
    const toWorld = (ev) => {
      const rect = c.getBoundingClientRect();
      const sx = c.width / rect.width, sy = c.height / rect.height;
      return topUnproject((ev.clientX - rect.left) * sx, (ev.clientY - rect.top) * sy);
    };
    c.addEventListener('pointerdown', (ev) => {
      dragging = true;
      try { c.setPointerCapture(ev.pointerId); } catch (_) { /* synthetic pointer */ }
      const w = toWorld(ev);
      LL.setParam('focusX', Math.round(w.x));
      LL.setParam('focusZ', Math.round(w.z));
    });
    c.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const w = toWorld(ev);
      LL.setParam('focusX', Math.round(w.x));
      LL.setParam('focusZ', Math.round(w.z));
    });
    const stop = (ev) => {
      if (!dragging) return;
      dragging = false;
      if (c.hasPointerCapture && c.hasPointerCapture(ev.pointerId)) c.releasePointerCapture(ev.pointerId);
    };
    c.addEventListener('pointerup', stop);
    c.addEventListener('pointercancel', stop);
  }

  /* ---- readout ---- */
  function updateReadout() {
    const p = P();
    const [L, R] = eyePositions();
    const F = focusPoint();
    const dfL = F.distanceTo(L), dfR = F.distanceTo(R);
    const conv = 2 * Math.atan((p.ipd / 2) / Math.max(1, p.focusZ)) / DEG;
    const cell = (k, v, cls = '') =>
      `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    const node = el('binoReadout');
    if (node) {
      const delta = p.tz - p.focusZ;
      node.innerHTML =
        cell('瞳距 IPD', `${p.ipd} mm`) +
        cell('对焦点 F', `(${fmt(p.focusX)}, ${fmt(p.focusY)}, ${fmt(p.focusZ)}) mm`) +
        cell('左眼聚焦距离', `${fmt(dfL, 1)} mm`) +
        cell('右眼聚焦距离', `${fmt(dfR, 1)} mm`) +
        cell('汇聚角', `${fmt(conv, 1)}°`) +
        cell('等效屈光度', `${fmt(2000 / (dfL + dfR), 2)} D`) +
        cell('模型深度', `${fmt(p.tz)} mm`) +
        cell('离焦量 Δz', `${delta > 0 ? '+' : ''}${fmt(delta)} mm`,
          Math.abs(delta) > 40 ? 'warn' : '') +
        cell('倒像翻转', p.invertFlip ? '开（视网膜像）' : '关（正立像）');
    }
    const lc = el('binoLeftCaption'), rc = el('binoRightCaption');
    const txt = `${LL.optics.pupilSamples(p.samples, p.pupil).length} 点瞳孔采样｜` +
      `焦平面 ${fmt((dfL + dfR) / 2, 0)} mm｜${p.invertFlip ? '180° 倒像' : '正立像'}`;
    if (lc) lc.textContent = `左眼 · ${txt}`;
    if (rc) rc.textContent = `右眼 · ${txt}`;
  }

  /* ---- mode hooks ---- */
  function constrain(p) {
    p.focusZ = Math.max(p.focusZ, 150);
    p.tz = Math.max(p.tz, 200);
  }

  function onParam(key) {
    if (['tx', 'ty', 'tz', 'rx', 'ry', 'rz', 'scale'].indexOf(key) >= 0) {
      applyTransform();
      applyTransformToClone();
    }
  }

  function setup() {
    state.bino = { root: null, placementClone: null };
    initRenderers();
    bindTopDrag();
    zoomPanel = LL.zoomViews.create({
      mount: 'zoomMount',
      sources: [
        {
          source: 'binoLeftCanvas', zoom: 'binoLeftZoom', info: 'binoLeftZoomInfo',
          title: '左眼 · 局部放大',
          caption: '中央十字为该眼画面的放大中心；放大的是主图已显示像素（含倒像翻转），可直接比较离焦模糊。',
        },
        {
          source: 'binoRightCanvas', zoom: 'binoRightZoom', info: 'binoRightZoomInfo',
          title: '右眼 · 局部放大',
          caption: '中央十字为该眼画面的放大中心；放大的是主图已显示像素（含倒像翻转），可直接比较离焦模糊。',
        },
      ],
      title: '局部放大',
      hint: '点击上方任一眼画面选择放大中心',
      markerLabel: 'F',
    });
    setRoot(buildDemoModel());
    LL.setNote('binNote', '内置多层靶标：近层文字卡、中层环面 + 文字卡、远层线框球 / 红柱 / 文字卡。表面为高频文字，离焦时模糊清晰可见。人眼默认瞳距 64 mm，无需导入模型。');

    el('binFocusBtn').addEventListener('click', () => {
      LL.setParam('focusX', P().tx);
      LL.setParam('focusY', P().ty);
      LL.setParam('focusZ', P().tz);
    });
    el('binDownloadL').addEventListener('click', () =>
      download(el('binoLeftCanvas').toDataURL('image/png'), 'left_eye.png'));
    el('binDownloadR').addEventListener('click', () =>
      download(el('binoRightCanvas').toDataURL('image/png'), 'right_eye.png'));
  }

  function render() {
    if (!state.bino || !state.bino.root) return;
    updateReadout();
    updatePlacementOverlay();
    drawTopView();
    const samples = LL.optics.pupilSamples(P().samples, P().pupil);
    renderEye(0, samples);
    renderEye(1, samples);
    if (zoomPanel) zoomPanel.refresh();
    renderPlacement();
  }

  LL.modes.binocular = { spec, defaults, constrain, onParam, setup, render, renderPlacementFrame };
})();
