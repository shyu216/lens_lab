/* Monocular accommodation mode: the shared eye-chart scene rendered through a
 * custom projective camera with pupil sampling. No external thin lens. */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, download } = LL;
  let zoomPanel = null;

  const scene = LL.scene;
  const CHART_DISTANCES = scene.CHART_DISTANCES;
  const CHART_ITEMS = scene.items.filter((it) => it.kind === 'chart');

  const spec = {
    pill: '单目调节', title: '单目调节 Accommodation',
    intro: '单眼调节（accommodation）演示：与双目视差页共用同一套场景——7 张 Tumbling E 视力表沿视线放在距眼 300–2000 mm、每隔 30 cm 一张，另有 3 个几何体插在 750 / 1250 / 1750 mm。所有目标按视角等大排布，远处面板物理尺寸更大，因此同屏可见且只有离焦程度不同。改变晶状体屈光力即可逐档对焦；人眼景深约 0.3 D。',
    formula: 'd_f = 1000/P &nbsp;·&nbsp; ΔP = |1000/s − P|',
    sections: [
      { title: '1. 共享场景（距眼 300–2000 mm）', rows: [
        { type: 'note', id: 'modelNote' },
        { type: 'buttons', items: CHART_DISTANCES.map((s) =>
          ({ id: `focusS${s}`, label: `${s} mm` })) },
        { type: 'buttons', items: [
          { id: 'autoFocus', label: '对焦中间视标 1200 mm', strong: true },
        ]},
      ]},
      { title: '2. 晶状体调节（人眼默认）', rows: [
        { key: 'diopter', label: '晶状体屈光力 P', unit: 'D', min: 0.5, max: 12, step: 0.05,
          hint: '焦平面 d_f = 1000/P mm。人眼景深约 0.3 D：|ΔP| ≤ 0.15 D 的视标仍显得清晰。' },
        { type: 'check', key: 'sweep', label: '连续扫焦（动画）' },
        { key: 'pupil', label: '瞳孔半径', unit: 'mm', min: 0.5, max: 4, step: 0.1,
          hint: '人眼瞳孔约 2 mm；越大离焦越明显，采样点少时会出现多个重影而非平滑模糊。' },
        { key: 'fov', label: '视野角 FOV', unit: '°', min: 20, max: 80, step: 1,
          hint: '眼端视图覆盖的全角范围；改变后整排视标会同步放大或缩小。' },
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
  // D=2300 puts the nearest scene target at z=-2000 and the farthest at z=-300.
  const defaults = {
    depth: 160, useLens: false, f: 450, R: 25, t: 6, a: 300, D: 2300,
    diopter: 0.85, pupil: 2.0, fov: 40, samples: 9, sweep: false,
  };

  function nearestChart(diopter) {
    let best = CHART_ITEMS[0], gap = Infinity;
    CHART_ITEMS.forEach((c) => {
      const g = Math.abs(1000 / c.distance - diopter);
      if (g < gap) { gap = g; best = c; }
    });
    return { s: best.distance, dP: gap };
  }

  function buildSharedModel() {
    LL.gfx.setModelRoot(scene.build(), true);
    LL.setNote('modelNote', scene.note +
      ' 人眼景深约 0.3 D，ΔP ≤ 0.15 D 的目标仍清晰。');
  }

  const setFocus = (mm) => LL.setParam('diopter', LL.clamp(1000 / mm, 0.5, 12));

  function setup() {
    zoomPanel = LL.zoomViews.create({
      mount: 'zoomMount',
      sources: [{
        source: 'modelCanvas', zoom: 'modelZoom', info: 'modelZoomInfo',
        title: '投影视图 · 局部放大',
        caption: '放大的是 GPU 自定义投影已生成的像素；中央十字为点击选定的中心，可细看焦内 / 焦外视标边缘。',
      }],
      title: '局部放大',
      hint: '点击上方投影视图选择放大中心',
    });
    buildSharedModel();
    CHART_DISTANCES.forEach((s) => {
      el(`focusS${s}`).addEventListener('click', () => setFocus(s));
    });
    el('autoFocus').addEventListener('click', () => setFocus(1200));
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
    if (zoomPanel) zoomPanel.refresh();
    const samples = LL.optics.pupilSamples(P().samples, P().pupil);
    const near = nearestChart(LL.P().diopter);
    const cap = el('observedCaption');
    if (cap) {
      cap.innerHTML =
        `GPU 自定义投影｜瞳孔采样 ${samples.length} 点｜焦平面 ${opt.diopter.toFixed(0)} mm` +
        `（晶状体 ${LL.P().diopter.toFixed(2)} D）｜对焦 ${near.s} mm · ΔP ${near.dP.toFixed(2)} D`;
    }
  }

  LL.modes.model = {
    spec, defaults, needsModelRenderer: true,
    chartDistances: CHART_DISTANCES,
    chartLayout: CHART_ITEMS,
    nearestChart,
    constrain, setup, render,
  };
})();
