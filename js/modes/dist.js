/* Distortion mode: non-paraxial backward trace, geometry only (no defocus). */
(() => {
  'use strict';
  const LL = window.LL;
  const { el, state, P, fmt, download, clamp } = LL;
  const { distOptics, distObjectRadius, sampleSourceAt } = LL.optics;

  const spec = {
    pill: '边缘畸变与模糊', title: '边缘畸变与模糊',
    intro: '用 Abbe 正弦条件做非近轴反向追迹，观察透镜边缘的几何畸变与视野裁切：实际光线偏离近轴预测，物面边缘出现畸变，口径决定了可视范围。把眼睛视为针孔，因此这里只呈现几何形变与清晰度下降，不计算瞳孔离焦模糊。',
    formula: 'sinθ = y/f − sinφ &nbsp;·&nbsp; h = y − a·tanθ',
    sections: [
      { title: '1. 几何参数', rows: [
        { type: 'file', id: 'imageFile', label: '选择源图片（PNG / JPG）', note: 'distImageNote' },
        { key: 'physW', label: '物面宽度 W', unit: 'mm', min: 20, max: 300, step: 1, link: 'aspect',
          hint: '图片的物理宽度。可勾选下方「锁定画幅比例 W/H」联动高度。' },
        { key: 'physH', label: '物面高度 H', unit: 'mm', min: 10, max: 300, step: 1, link: 'aspect',
          hint: '图片的物理高度。' },
        { key: 'diameter', label: '透镜直径 Ø', unit: 'mm', min: 4, max: 150, step: 1, link: 'fnum',
          hint: '口径越大，可视范围越宽，边缘形变通常也越明显。' },
        { key: 'f', label: '焦距 f', unit: 'mm', min: 50, max: 1000, step: 5, link: 'fnum',
          hint: '薄透镜焦距。与直径连动可保持光圈数 f/Ø 不变。' },
        { key: 'a', label: '物距 a（物面→透镜）', unit: 'mm', min: 20, max: 800, step: 5, link: 'eye',
          hint: '物面到透镜的距离。' },
        { key: 'D', label: '观察距离 D（物面→眼）', unit: 'mm', min: 60, max: 1500, step: 5, link: 'eye',
          hint: '物面到眼睛的距离，是长度（mm），不是屈光度单位 D。' },
        { key: 'gain', label: '形变放大 gain', unit: '×', min: 1, max: 10, step: 1,
          hint: '只放大画面上的形变以便观察；所有读数始终按 gain = 1 计算。' },
        { type: 'lock', group: 'aspect', label: '锁定画幅比例 W/H',
          hint: '按当前比例同步调整宽度与高度。' },
        { type: 'lock', group: 'fnum', label: '锁定光圈数 f/Ø',
          hint: '按当前比例同步调整焦距与直径，保持 f/Ø 不变。' },
        { type: 'lock', group: 'eye', label: '锁定眼到透镜距离 e',
          hint: '保持 e = D − a 不变：调节 a 时 D 同步变化。' },
        { type: 'buttons', items: [
          { id: 'distSync', label: '从图像模式复制参数', strong: true },
          { id: 'distDownloadWarp', label: '下载畸变视图 PNG' },
          { id: 'distDownloadMask', label: '下载可视范围 PNG' },
        ]},
      ]},
    ],
    links: {
      aspect: { kind: 'ratio', keys: ['physW', 'physH'] },
      fnum: { kind: 'ratio', keys: ['diameter', 'f'] },
      eye: { kind: 'offset', keys: ['a', 'D'] },
    },
  };

  const defaults = {
    physW: 100, physH: 67, diameter: 50, f: 450, a: 300, D: 360, gain: 1,
  };

  function renderDist() {
    const d = P('dist');
    const o = distOptics();
    if (!o) {
      ['distSourceCaption', 'distWarpCaption'].forEach((id) => {
        const node = el(id);
        if (node) node.textContent = '几何无效：眼睛必须在透镜之后（D > a）。';
      });
      return;
    }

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
      sctx.fillStyle = 'rgba(29,43,61,0.58)';
      sctx.fillRect(ox, oy, dw, dh);
      sctx.restore();

      sctx.strokeStyle = '#0d9265'; sctx.lineWidth = 2;
      sctx.beginPath(); sctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); sctx.stroke();
      sctx.strokeStyle = 'rgba(13,146,101,0.85)'; sctx.setLineDash([6, 5]);
      sctx.beginPath(); sctx.ellipse(cx, cy, rxP, ryP, 0, 0, Math.PI * 2); sctx.stroke();
      sctx.setLineDash([]);
      sctx.strokeStyle = 'rgba(29,43,61,0.45)'; sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.moveTo(cx - 10, cy); sctx.lineTo(cx + 10, cy);
      sctx.moveTo(cx, cy - 10); sctx.lineTo(cx, cy + 10);
      sctx.stroke();
    }
    el('distSourceCaption').innerHTML =
      `可视物面半径 ${fmt(o.hMax, 1)} mm（近轴预测 ${fmt(o.hParMax, 1)} mm）｜` +
      `图像可见面积 ${(100 * visFrac).toFixed(1)}%｜绿实线：非近轴边界；绿虚线：近轴边界`;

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
      `阿贝正弦条件反追迹｜透镜半视角 ${fmt(o.thetaMax * 180 / Math.PI, 1)}°｜` +
      `画面命中率 ${(100 * valid / (W * H)).toFixed(0)}%｜形变放大 ${d.gain}×` +
      (d.gain > 1 ? '（仅影响显示，读数按 1×）' : '');

    const cell = (k, val, cls = '') => `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${val}</div></div>`;
    el('readout').innerHTML =
      cell('像距 b', isFinite(o.b) ? `${fmt(o.b, 1)} mm` : '∞') +
      cell('横向放大率 M', isFinite(o.M) ? `${fmt(o.M, 2)}×` : '∞') +
      cell('眼到像面距离', `${fmt(o.apparent, 0)} mm`) +
      cell('光圈数 f/Ø', o.fnum.toFixed(2)) +
      cell('透镜半视角', `${fmt(o.thetaMax * 180 / Math.PI, 1)}°`) +
      cell('可视视角（全角）', `${fmt(2 * o.thetaMax * 180 / Math.PI, 1)}°`) +
      cell('可视物面半径', `${fmt(o.hMax, 1)} mm`) +
      cell('近轴预测半径', `${fmt(o.hParMax, 1)} mm`) +
      cell('边缘畸变率', isFinite(o.radialErr)
        ? `${(100 * o.radialErr).toFixed(2)}%` : '—',
        isFinite(o.radialErr) && Math.abs(o.radialErr) > 0.1 ? 'warn' : '') +
      cell('图像可见面积', `${(100 * visFrac).toFixed(1)}%`);
  }

  function constrain(p, locks) {
    if (!locks.eye) {
      p.D = Math.max(p.D, p.a + 5);
      p.a = Math.min(p.a, p.D - 5);
    }
  }

  function setup() {
    el('distSync').addEventListener('click', () => {
      const src = state.params.image, dst = P();
      if (!src) return;
      dst.physW = src.physW;
      dst.physH = clamp(Math.round(state.image.physH || src.physW * 2 / 3),
        LL.findMeta('physH', 'dist').min, LL.findMeta('physH', 'dist').max);
      dst.f = src.f;
      dst.diameter = clamp(2 * src.R, LL.findMeta('diameter', 'dist').min,
        LL.findMeta('diameter', 'dist').max);
      dst.a = src.a;
      dst.D = src.D;
      LL.saveParams();
      LL.refreshControls('dist');
      LL.scheduleUpdate(true);
    });
    el('distDownloadWarp').addEventListener('click', () =>
      download(el('distWarpCanvas').toDataURL('image/png'), 'distorted_view.png'));
    el('distDownloadMask').addEventListener('click', () =>
      download(el('distSourceCanvas').toDataURL('image/png'), 'visible_range.png'));

    el('imageFile').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      LL.gfx.loadImageFile(file, (img) => {
        LL.setNote('distImageNote', `${file.name} · ${img.naturalWidth}×${img.naturalHeight} 像素`);
        LL.scheduleUpdate(true);
      }, (err) => LL.setNote('distImageNote', `加载失败：${String(err).slice(0, 120)}`));
    });
  }

  LL.modes.dist = {
    spec, defaults, locks: { aspect: false, fnum: false, eye: false },
    constrain, setup, render: renderDist,
  };
})();
