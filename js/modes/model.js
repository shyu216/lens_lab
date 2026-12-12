/* 3D model mode: accommodation cue via a custom thin-lens projection camera. */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, download } = LL;

  const spec = {
    pill: '单目调节', title: '单目调节 Accommodation',
    intro: '单眼调节（accommodation）演示：人眼靠晶状体改变屈光力，把不同深度的物体依次移到焦平面上。场景内置近 / 中 / 远三层高频文字靶标，点快速对焦即可看到清晰层依次切换，其余层因瞳孔采样产生真实的离焦模糊。',
    formula: 'd_f = 1000/P &nbsp;·&nbsp; δ = β(1 − d_f/e) + d_f/e',
    sections: [
      { title: '1. 内置三层靶标', rows: [
        { type: 'note', id: 'modelNote' },
        { type: 'buttons', items: [
          { id: 'focusNear', label: '对焦近层 60 mm' },
          { id: 'focusMid', label: '对焦中层 160 mm' },
          { id: 'focusFar', label: '对焦远层 260 mm' },
        ]},
      ]},
      { title: '2. 晶状体调节（人眼默认）', rows: [
        { key: 'diopter', label: '晶状体屈光力 P', unit: 'D', min: 0.5, max: 12, step: 0.1,
          hint: '晶状体调节力，单位 D（屈光度）。焦平面距离 d_f = 1000/P mm，默认值对应人眼观察约 1 m。' },
        { type: 'buttons', items: [{ id: 'autoFocus', label: '一键对焦到中层', strong: true }] },
        { type: 'check', key: 'sweep', label: '连续扫焦（动画）' },
        { key: 'pupil', label: '瞳孔半径', unit: 'mm', min: 0.5, max: 4, step: 0.1,
          hint: '人眼瞳孔约 2 mm；越大离焦越明显，采样点少时会出现多个重影而非平滑模糊。' },
        { key: 'fov', label: '视野角 FOV', unit: '°', min: 20, max: 80, step: 1,
          hint: '眼端视图覆盖的全角范围，默认 40° 接近人眼单眼舒适视野。' },
        { type: 'select', key: 'samples', label: '瞳孔采样点数',
          hint: '点数越多，离焦模糊越平滑，但计算时间越长。',
          options: [
            { value: 1, text: '1（针孔）' }, { value: 5, text: '5×5 网格' },
            { value: 9, text: '9 点网格' }, { value: 25, text: '25 点圆盘' },
          ]},
      ]},
    ],
  };

  // Fixed crystalline-lens / human-eye defaults; no external thin-lens controls.
  const defaults = {
    depth: 160, useLens: false, f: 450, R: 25, t: 6, a: 300, D: 360,
    diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false,
  };

  function buildProceduralModel() {
    const group = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.48, metalness: 0.08, side: THREE.DoubleSide, ...opts,
    });
    // High-frequency text targets make the circle of confusion clearly visible.
    const texNear = LL.gfx.makeDetailTexture('NEAR');
    const texMid = LL.gfx.makeDetailTexture('MID');
    for (let i = -2; i <= 2; ++i) {
      for (let j = -1; j <= 1; ++j) {
        const cube = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 26),
          mat(0xffffff, { map: texNear }));
        cube.position.set(i * 34, j * 34, -60);
        group.add(cube);
      }
    }
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(42, 12, 128, 16),
      mat(0xffffff, { map: texMid }));
    knot.position.set(0, 0, -160);
    group.add(knot);
    // Far layer: a flat text card so defocus is easy to read at every depth.
    const far = new THREE.Mesh(new THREE.PlaneGeometry(150, 150),
      new THREE.MeshBasicMaterial({ map: LL.gfx.makeDetailTexture('FAR'), side: THREE.DoubleSide }));
    far.position.set(0, 0, -260);
    group.add(far);
    const grid = new THREE.GridHelper(300, 10, 0x95a4b8, 0xc3cedd);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = 0;
    group.add(grid);
    group.traverse((o) => { o.frustumCulled = false; });
    LL.gfx.setModelRoot(group, true);
    LL.setNote('modelNote', '内置三层视标：近层 60 mm 方块、中层 160 mm 环面、远层 260 mm 文字卡；表面为高频文字，对焦偏离时模糊清晰可见。使用人眼晶状体默认值，无需导入模型。');
  }

  const setFocus = (mm) => LL.setParam('diopter', LL.clamp(1000 / mm, 0.5, 12));

  function setup() {
    buildProceduralModel();
    el('autoFocus').addEventListener('click', () => setFocus(P().D - 160));
    el('focusNear').addEventListener('click', () => setFocus(P().D - 60));
    el('focusMid').addEventListener('click', () => setFocus(P().D - 160));
    el('focusFar').addEventListener('click', () => setFocus(P().D - 260));
    el('downloadObserved').addEventListener('click', () =>
      download(el('modelCanvas').toDataURL('image/png'), 'observed_view.png'));
    el('downloadPlacement').addEventListener('click', () =>
      download(LL.gfx.placementRenderer.domElement.toDataURL('image/png'), 'placement_3d.png'));
  }

  function constrain(p) {
    p.D = Math.max(p.D, p.a + 20);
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
        `（晶状体 ${(1000 / opt.diopter).toFixed(2)} D）｜人眼晶状体默认，无外部透镜`;
    }
  }

  LL.modes.model = {
    spec, defaults, needsModelRenderer: true,
    constrain, setup, render,
  };
})();
