/* 3D model mode: accommodation cue via a custom thin-lens projection camera. */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, download } = LL;

  const spec = {
    pill: '3D 模式', title: '3D 模型 + 眼睛调节',
    intro: '把不同深度的物体放进场景，观察眼睛对焦到不同层时的清晰度变化，也就是调节（accommodation）线索。',
    formula: 'd_f = 1000/P &nbsp;·&nbsp; δ = β(1 − d_f/e) + d_f/e',
    sections: [
      { title: '1. 3D 模型', rows: [
        { type: 'file', id: 'modelFile', label: '选择模型（.glb / .gltf / .obj）', note: 'modelNote' },
        { key: 'depth', label: '模型深度（距物面）', unit: 'mm', min: 20, max: 260, step: 5,
          hint: '导入模型的中心到物面的距离。内置演示场景自带深度，此值对演示场景不生效。' },
        { type: 'check', key: 'useLens', label: '启用外部薄透镜' },
        { type: 'buttons', items: [
          { id: 'proceduralBtn', label: '恢复演示场景' },
          { id: 'focusNear', label: '对焦近层 60 mm' },
          { id: 'focusMid', label: '对焦中层 160 mm' },
          { id: 'focusFar', label: '对焦远层 260 mm' },
        ]},
      ]},
      { title: '2. 薄透镜（本模式独立）', rows: [
        { key: 'f', label: '焦距 f', unit: 'mm', min: 80, max: 600, step: 5, link: 'mag',
          hint: '焦距越短，会聚能力越强。切换页面不会改变图像模式里的焦距。' },
        { key: 'R', label: '透镜半径 R', unit: 'mm', min: 5, max: 80, step: 1,
          hint: '透镜口径为 2R，与眼到透镜距离共同决定视野大小。' },
        { key: 't', label: '透镜厚度 t', unit: 'mm', min: 1, max: 20, step: 1,
          hint: '只影响 3D 摆放中透镜圆盘的显示厚度，不参与光学计算。' },
        { key: 'a', label: '物距 a（物面→透镜）', unit: 'mm', min: 60, max: 500, step: 5, link: 'mag eye',
          hint: '物面到透镜的距离。' },
        { key: 'D', label: '观察距离 D（物面→眼）', unit: 'mm', min: 90, max: 1200, step: 5, link: 'eye',
          hint: '物面到眼睛的距离，是长度（mm），不是屈光度单位 D。' },
        { type: 'lock', group: 'mag', label: '锁定 f/a 比例',
          hint: '按当前比例同步缩放 f 与 a，保持放大率基本不变。' },
        { type: 'lock', group: 'eye', label: '锁定眼到透镜距离 e',
          hint: '保持 e = D − a 不变：调节 a 时 D 同步变化。' },
      ]},
      { title: '3. 眼睛 / 采样', rows: [
        { key: 'diopter', label: '屈光度 P', unit: 'D', min: 0.5, max: 12, step: 0.1,
          hint: '眼睛的调节力，单位 D（屈光度）。焦平面距离 d_f = 1000/P mm。' },
        { type: 'buttons', items: [{ id: 'autoFocus', label: '一键对焦到像面', strong: true }] },
        { type: 'check', key: 'sweep', label: '连续扫焦（动画）' },
        { key: 'pupil', label: '瞳孔半径', unit: 'mm', min: 0.5, max: 4, step: 0.1,
          hint: '瞳孔越大，离焦越明显；采样点少时会出现多个重影而非平滑模糊。' },
        { key: 'fov', label: '视野角 FOV', unit: '°', min: 20, max: 80, step: 1,
          hint: '眼端视图覆盖的全角范围。' },
        { type: 'select', key: 'samples', label: '瞳孔采样点数',
          hint: '点数越多，离焦模糊越平滑，但计算时间越长。',
          options: [
            { value: 1, text: '1（针孔）' }, { value: 5, text: '5×5 网格' },
            { value: 9, text: '9 点网格' }, { value: 25, text: '25 点圆盘' },
          ]},
      ]},
    ],
    links: {
      mag: { kind: 'ratio', keys: ['f', 'a'] },
      eye: { kind: 'offset', keys: ['a', 'D'] },
    },
  };

  const defaults = {
    depth: 160, useLens: true, f: 450, R: 25, t: 6, a: 300, D: 360,
    diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false,
  };

  function buildProceduralModel() {
    const group = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.48, metalness: 0.08, side: THREE.DoubleSide, ...opts,
    });
    for (let i = -2; i <= 2; ++i) {
      for (let j = -1; j <= 1; ++j) {
        const cube = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 26), mat(0x4c9be8));
        cube.position.set(i * 34, j * 34, -60);
        group.add(cube);
      }
    }
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(42, 12, 128, 16), mat(0xef8b55));
    knot.position.set(0, 0, -160);
    group.add(knot);
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(58, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x47c994, wireframe: true, side: THREE.DoubleSide })
    );
    sphere.position.set(0, 0, -260);
    group.add(sphere);
    const grid = new THREE.GridHelper(300, 10, 0x95a4b8, 0xc3cedd);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = 0;
    group.add(grid);
    group.traverse((o) => { o.frustumCulled = false; });
    LL.gfx.setModelRoot(group, true);
    LL.setNote('modelNote', '当前：演示场景 —— 近层 60 mm 方块、中层 160 mm 环面、远层 260 mm 线框球。');
  }

  const setFocus = (mm) => LL.setParam('diopter', LL.clamp(1000 / mm, 0.5, 12));

  function setup() {
    buildProceduralModel();
    el('autoFocus').addEventListener('click', () => {
      const o = LL.optics.computeOptics();
      if (o.apparent > 10 && o.apparent < 1250) setFocus(o.apparent);
    });
    el('focusNear').addEventListener('click', () => setFocus(P().D - 60));
    el('focusMid').addEventListener('click', () => setFocus(P().D - 160));
    el('focusFar').addEventListener('click', () => setFocus(P().D - 260));
    el('proceduralBtn').addEventListener('click', buildProceduralModel);
    el('downloadObserved').addEventListener('click', () =>
      download(el('modelCanvas').toDataURL('image/png'), 'observed_view.png'));
    el('downloadPlacement').addEventListener('click', () =>
      download(LL.gfx.placementRenderer.domElement.toDataURL('image/png'), 'placement_3d.png'));

    el('modelFile').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      LL.gfx.loadModelFile(file, (root) => {
        LL.gfx.setModelRoot(root, false);
        LL.setNote('modelNote', `${file.name} · 已居中并缩放到 200 mm`);
      }, (err) => LL.setNote('modelNote', `加载失败：${String(err).slice(0, 120)}`));
    });
  }

  function constrain(p, locks) {
    if (!locks.eye) p.D = Math.max(p.D, p.a + 20);
    p.depth = Math.min(p.depth, Math.max(40, p.a - 20));
  }

  function onParam(key) {
    if (key === 'depth' && state.model.root && !state.model.procedural) {
      state.model.root.position.z = -P().depth;
    }
  }

  function render() {
    const opt = LL.optics.computeOptics();
    LL.updateReadout(opt);
    LL.gfx.buildPlacement(opt);
    LL.gfx.renderModelObserved(opt);
    const samples = LL.optics.pupilSamples(P().samples, P().pupil);
    const cap = el('observedCaption');
    if (cap) {
      cap.innerHTML =
        `GPU 自定义投影｜瞳孔采样 ${samples.length} 点｜焦平面 ${opt.diopter.toFixed(0)} mm` +
        `（屈光度 ${(1000 / opt.diopter).toFixed(2)} D）｜${opt.kind === 'no-lens' ? '未启用外部透镜' : '启用外部透镜'}`;
    }
  }

  LL.modes.model = {
    spec, defaults, locks: { mag: false, eye: false }, needsModelRenderer: true,
    constrain, onParam, setup, render, buildProceduralModel,
  };
})();
