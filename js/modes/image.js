/* Image mode: CPU backward ray trace through a thin lens into the eye. */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, DEG, download } = LL;
  const { computeOptics, pupilSamples, sampleSource } = LL.optics;
  let zoomPanel = null;

  const spec = {
    pill: '薄透镜成像', title: '薄透镜成像',
    intro: '薄透镜成像的完整演示：给定图片的物理尺寸与透镜焦距、口径、物距，先用高斯成像公式求出像的位置与放大率，再用瞳孔多采样反向追迹，得到眼睛真正看到的图像——包含倒像、放大 / 缩小、口径裁切与离焦模糊。调节屈光度让焦平面落在像面上时最清晰。',
    formula: '1/f = 1/a + 1/b &nbsp;·&nbsp; M = −b/a',
    sections: [
      { title: '1. 物体 / 图片', rows: [
        { type: 'file', id: 'imageFile', label: '选择图片（PNG / JPG）', note: 'imageNote' },
        { key: 'physW', label: '物面宽度 W', unit: 'mm', min: 40, max: 200, step: 1,
          hint: '图片在真实空间中的宽度。高度按图片宽高比自动换算。' },
      ]},
      { title: '2. 薄透镜', rows: [
        { key: 'f', label: '焦距 f', unit: 'mm', min: 80, max: 600, step: 5, link: 'mag',
          hint: '焦距越短，会聚能力越强。f 接近物距 a 时像在无穷远。' },
        { key: 'R', label: '透镜半径 R', unit: 'mm', min: 5, max: 80, step: 1,
          hint: '透镜口径为 2R。需满足 R ≥ e·tan(FOV/2) 才能覆盖视野。' },
        { key: 't', label: '透镜厚度 t', unit: 'mm', min: 1, max: 20, step: 1,
          hint: '只影响 3D 摆放中透镜圆盘的显示厚度；光学计算按薄透镜近似忽略。' },
        { key: 'a', label: '物距 a（物面→透镜）', unit: 'mm', min: 60, max: 500, step: 5, link: 'mag eye',
          hint: '物面到透镜的距离。' },
        { key: 'D', label: '观察距离 D（物面→眼）', unit: 'mm', min: 90, max: 1200, step: 5, link: 'eye',
          hint: '物面到眼睛的距离，是长度（mm），不是屈光度单位 D。' },
        { type: 'lock', group: 'mag', label: '锁定 f/a 比例',
          hint: '按当前比例同步缩放 f 与 a，保持放大率基本不变。' },
        { type: 'lock', group: 'eye', label: '锁定眼到透镜距离 e',
          hint: '保持 e = D − a 不变：调节 a 时 D 同步变化。' },
        { type: 'check', key: 'noLens', label: '移除透镜（f = ∞）' },
      ]},
      { title: '3. 眼睛 / 采样', rows: [
        { key: 'diopter', label: '屈光度 P', unit: 'D', min: 0.5, max: 12, step: 0.1,
          hint: '眼睛的调节力，单位 D（屈光度）。焦平面距离 d_f = 1000/P mm。' },
        { type: 'buttons', items: [{ id: 'autoFocus', label: '一键对焦到像面', strong: true }] },
        { type: 'check', key: 'sweep', label: '连续扫焦（动画）' },
        { key: 'pupil', label: '瞳孔半径', unit: 'mm', min: 0.5, max: 4, step: 0.1,
          hint: '瞳孔越大，离焦越明显；采样点少时会出现多个重影而非平滑模糊。' },
        { key: 'fov', label: '视野角 FOV', unit: '°', min: 20, max: 80, step: 1,
          hint: '眼端视图覆盖的全角范围。口径不足时画面会被裁切。' },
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
    physW: 100, f: 450, R: 25, t: 6, a: 300, D: 360, noLens: false,
    diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false,
  };

  function renderObservedImage(opt) {
    const canvas = el('imageCanvas');
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const out = img.data;
    const { a, e, f } = opt;
    const df = opt.diopter;
    const tanHalf = Math.tan(P().fov / 2 * DEG);
    const aspect = H / W;
    const R = P().R;
    const k = isFinite(f) ? 1 + a / e - a / f : 1 + a / e;
    const alpha = e / df;
    const samples = pupilSamples(P().samples, P().pupil);
    const rgb = [0, 0, 0];
    let validTotal = 0, sampleTotal = 0;

    if (e <= 1 || df <= 1) {
      ctx.fillStyle = '#e9edf4'; ctx.fillRect(0, 0, W, H);
      el('observedCaption').textContent = '几何无效：眼睛必须在透镜之后（D > a），且焦平面距离必须为正。';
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
      `CPU 反向光线追迹｜瞳孔采样 ${samples.length} 点｜光线通过率 ${pass}%｜` +
      `屈光度 ${P().diopter.toFixed(1)} D（焦平面 ${df.toFixed(0)} mm）`;
  }

  function constrain(p, locks) {
    if (!locks.eye) p.D = Math.max(p.D, p.a + 20);
  }

  function onParam(key) {
    if (key === 'physW') {
      state.image.physH = P().physW * (state.image.data
        ? state.image.data.height / state.image.data.width : 2 / 3);
    }
  }

  function setup() {
    zoomPanel = LL.zoomViews.create({
      mount: 'zoomMount',
      sources: [{
        source: 'imageCanvas', zoom: 'imageZoom', info: 'imageZoomInfo',
        title: '观察视图 · 局部放大',
        caption: '放大的是眼睛已看到的像素（含倒像与离焦模糊）；中央十字为点击选定的中心。',
      }],
      title: '局部放大',
      hint: '点击上方观察视图选择放大中心',
    });
    el('autoFocus').addEventListener('click', () => {
      const o = computeOptics();
      if (o.apparent > 10 && o.apparent < 1250) {
        LL.setParam('diopter', Math.max(0.5, Math.min(12, 1000 / o.apparent)));
      }
    });
    el('downloadObserved').addEventListener('click', () =>
      download(el('imageCanvas').toDataURL('image/png'), 'observed_view.png'));
    el('downloadPlacement').addEventListener('click', () =>
      download(LL.gfx.placementRenderer.domElement.toDataURL('image/png'), 'placement_3d.png'));

    el('imageFile').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      LL.gfx.loadImageFile(file, (img) => {
        // An imported photo also seeds distortion-mode geometry across pages.
        state.params.dist.physW = Math.round(P().physW);
        state.params.dist.physH = Math.round(state.image.physH);
        LL.saveParams();
        LL.setNote('imageNote', `${file.name} · ${img.naturalWidth}×${img.naturalHeight} 像素`);
        LL.scheduleUpdate(true);
      }, (err) => LL.setNote('imageNote', `加载失败：${String(err).slice(0, 120)}`));
    });
  }

  function render() {
    const opt = computeOptics();
    LL.updateReadout(opt);
    LL.gfx.buildPlacement(opt);
    renderObservedImage(opt);
    if (zoomPanel) zoomPanel.refresh();
  }

  LL.modes.image = { spec, defaults, locks: { mag: false, eye: false }, constrain, onParam, setup, render };
})();
