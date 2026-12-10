/* Thin-lens placement + accommodation simulator.
 * All optical quantities are in millimetres. Code comments are English.
 */
(() => {
  'use strict';

  const el = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const DEG = Math.PI / 180;

  /* ------------------------------------------------------------------ */
  /* Per-mode parameter state + declarative control specification         */
  /* Every mode owns its own values; switching tabs never leaks values.   */
  /* ------------------------------------------------------------------ */
  const DEFAULTS = {
    image: {
      physW: 100, f: 450, R: 25, t: 6, a: 300, D: 360, noLens: false,
      diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false,
    },
    model: {
      depth: 160, useLens: true, f: 450, R: 25, t: 6, a: 300, D: 360,
      diopter: 1.0, pupil: 2.0, fov: 40, samples: 9, sweep: false,
    },
    dist: {
      physW: 100, physH: 67, diameter: 50, f: 450, a: 300, D: 360, gain: 1,
    },
  };

  const SPEC = {
    image: {
      pill: '图像模式', title: '图像 + 薄透镜',
      intro: '给一张图片指定物理尺寸，经薄透镜成像后，观察眼睛实际看到的样子与离焦模糊。',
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
            hint: '透镜口径为 2R。R 与眼到透镜距离 e 共同决定视野：需满足 R ≥ e·tan(FOV/2)。' },
          { key: 't', label: '透镜厚度 t', unit: 'mm', min: 1, max: 20, step: 1,
            hint: '只影响 3D 摆放中透镜圆盘的显示厚度；光学计算按薄透镜近似忽略。' },
          { key: 'a', label: '物距 a（物面→透镜）', unit: 'mm', min: 60, max: 500, step: 5, link: 'mag eye',
            hint: '物面到透镜的距离。' },
          { key: 'D', label: '观察距离 D（物面→眼）', unit: 'mm', min: 90, max: 1200, step: 5, link: 'eye',
            hint: '物面到眼睛的距离，是长度（mm）。注意：这里的 D 不是屈光度单位 D。' },
          { type: 'lock', group: 'mag', label: '锁定 f/a 比例',
            hint: '按当前比例同步缩放 f 与 a，保持放大率基本不变。' },
          { type: 'lock', group: 'eye', label: '锁定眼到透镜距离 e',
            hint: '保持 e = D − a 不变：调节 a 时 D 同步变化。' },
          { type: 'check', key: 'noLens', label: '移除透镜（f = ∞）' },
        ]},
        { title: '3. 眼睛 / 采样', rows: [
          { key: 'diopter', label: '屈光度 P', unit: 'D', min: 0.5, max: 12, step: 0.1,
            hint: '眼睛的调节力，单位 D（屈光度）。焦平面距离 d_f = 1000/P mm。' },
          { type: 'buttons', items: [
            { id: 'autoFocus', label: '一键对焦到像面', strong: true },
          ]},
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
    },
    model: {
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
            hint: '焦距越短，会聚能力越强。切换标签不会改变图像模式里的焦距。' },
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
          { type: 'buttons', items: [
            { id: 'autoFocus', label: '一键对焦到像面', strong: true },
          ]},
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
    },
    dist: {
      pill: '畸变模式', title: '畸变 & 可视范围',
      intro: '把眼睛当作光轴上的针孔，用非近轴薄透镜反向追迹，查看视野被口径裁切的范围与形变程度。此模式不计算离焦模糊。',
      formula: 'sinθ = y/f − sinφ &nbsp;·&nbsp; h = y − a·tanθ',
      sections: [
        { title: '1. 几何参数（本模式独立）', rows: [
          { type: 'note', id: 'distNote',
            text: '使用「图像模式」导入的照片；眼睛视为光轴上的针孔，只计算几何形变，不叠加离焦模糊。' },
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
          { type: 'note', id: 'distNote2',
            text: '采用阿贝正弦条件（非近轴）反追迹。gain 只放大画面形变，不改变任何读数。' },
        ]},
      ],
      links: {
        aspect: { kind: 'ratio', keys: ['physW', 'physH'] },
        fnum: { kind: 'ratio', keys: ['diameter', 'f'] },
        eye: { kind: 'offset', keys: ['a', 'D'] },
      },
    },
  };

  const state = {
    mode: 'image',
    ready: false,
    params: {
      image: { ...DEFAULTS.image },
      model: { ...DEFAULTS.model },
      dist: { ...DEFAULTS.dist },
    },
    locks: {
      image: { mag: false, eye: false },
      model: { mag: false, eye: false },
      dist: { aspect: false, fnum: false, eye: false },
    },
    notes: {
      imageNote: '当前：内置测试图（棋盘格 + 彩块 + 同心圆）。可替换为 PNG / JPG。',
      modelNote: '当前：演示场景 —— 近层 60 mm 方块、中层 160 mm 环面、远层 260 mm 线框球。',
      distNote: '使用「图像模式」导入的照片；眼睛视为光轴上的针孔，只计算几何形变，不叠加离焦模糊。',
      distNote2: '采用阿贝正弦条件（非近轴）反追迹。gain 只放大画面形变，不改变任何读数。',
    },
    image: { img: null, canvas: null, data: null, physH: 66.67 },
    model: { root: null, procedural: true },
  };

  const P = (mode = state.mode) => state.params[mode];

  let placementRenderer, placementScene, placementCamera, placementControls, placementContent;
  let offRenderer, renderScene, modelCamera, renderTarget, pixelBuf, accumBuf;
  let updateTimer = null, sweepTimer = null, sweepPhase = 0;

  /* ------------------------------------------------------------------ */
  /* Generic control system: sliders + number inputs + link locks         */
  /* ------------------------------------------------------------------ */
  function findMeta(key, mode = state.mode) {
    for (const section of SPEC[mode].sections) {
      for (const row of section.rows) {
        if (row.key === key) return row;
      }
    }
    return null;
  }

  function decimalsOf(step) {
    const s = String(step);
    return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  }

  function formatNumber(v, step = 1) {
    const d = decimalsOf(step);
    return d ? Number(v).toFixed(d) : String(Math.round(v));
  }

  function makeRow(classes = '') {
    const div = document.createElement('div');
    div.className = `row ${classes}`.trim();
    return div;
  }

  function buildRow(row, mode) {
    const tip = row.hint ? ` title="${row.hint}"` : '';
    if (row.type === 'note') {
      const div = document.createElement('div');
      div.className = 'note';
      div.id = row.id;
      div.textContent = state.notes[row.id] || row.text;
      return div;
    }
    if (row.type === 'file') {
      // Keep the file note on its own full-width line so long filenames stay readable.
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="row no-lock">
          <label${tip}>本地文件</label>
          <label class="file-btn" for="${row.id}">${row.label}</label>
          <span></span>
        </div>
        <div class="note file-note" id="${row.note}"></div>`;
      return wrap;
    }
    if (row.type === 'buttons') {
      const div = makeRow('no-lock');
      const bar = document.createElement('div');
      bar.className = 'btn-row';
      bar.style.gridColumn = '1 / -1';
      row.items.forEach((item) => {
        const b = document.createElement('button');
        b.className = `mini${item.strong ? ' strong' : ''}`;
        b.id = item.id;
        b.textContent = item.label;
        bar.appendChild(b);
      });
      div.appendChild(bar);
      return div;
    }
    if (row.type === 'lock') {
      const div = makeRow('no-lock');
      div.innerHTML = `
        <label${tip}>${row.label}</label>
        <label class="checkline sel-wrap"${tip || ` title="勾选后，同组参数按比例或差值协同调整"`}>
          <input type="checkbox" data-lock="${row.group}">
          <span>联动锁定</span>
        </label>`;
      return div;
    }

    const div = makeRow(row.type === 'check' || row.type === 'select' ? 'no-lock' : '');
    const value = P(mode)[row.key];
    if (row.type === 'check') {
      div.dataset.key = row.key;
      div.innerHTML = `
        <label for="chk_${row.key}"${tip}>${row.label}</label>
        <label class="checkline sel-wrap"${tip}>
          <input id="chk_${row.key}" type="checkbox" data-key="${row.key}" ${value ? 'checked' : ''}>
          <span>${value ? 'on' : 'off'}</span>
        </label>`;
      return div;
    }
    if (row.type === 'select') {
      div.dataset.key = row.key;
      const options = row.options.map((o) =>
        `<option value="${o.value}"${o.value === value ? ' selected' : ''}>${o.text}</option>`).join('');
      div.innerHTML = `
        <label for="sel_${row.key}"${tip}>${row.label}</label>
        <select id="sel_${row.key}" class="sel-wrap" data-key="${row.key}"${tip}>${options}</select>`;
      return div;
    }
    div.dataset.key = row.key;
    div.innerHTML = `
      <label for="num_${row.key}"${tip}>${row.label}</label>
      <input id="rng_${row.key}" type="range" data-role="range" data-key="${row.key}"${tip}
             min="${row.min}" max="${row.max}" step="${row.step}" value="${value}">
      <div class="num-wrap">
        <input id="num_${row.key}" type="number" data-role="number" data-key="${row.key}"${tip}
               min="${row.min}" max="${row.max}" step="${row.step}" value="${formatNumber(value, row.step)}">
        <span class="unit">${row.unit || ''}</span>
      </div>`;
    return div;
  }

  function buildControls() {
    const root = el('controlsRoot');
    root.innerHTML = '';
    const spec = SPEC[state.mode];
    spec.sections.forEach((section) => {
      const sec = document.createElement('section');
      sec.className = 'group';
      const title = document.createElement('div');
      title.className = 'group-title';
      title.textContent = section.title;
      sec.appendChild(title);
      section.rows.forEach((row) => sec.appendChild(buildRow(row, state.mode)));
      root.appendChild(sec);
    });
    refreshNotes();
    refreshLinkedHighlights();
    bindActionButtons();
  }

  function refreshNotes() {
    Object.keys(state.notes).forEach((id) => {
      const node = el(id);
      if (node) node.textContent = state.notes[id];
    });
  }

  function refreshControls(mode = state.mode) {
    if (mode !== state.mode) return;
    document.querySelectorAll('#controlsRoot [data-key]').forEach((node) => {
      const key = node.dataset.key;
      const meta = findMeta(key);
      const value = P()[key];
      if (node.dataset.role === 'range') node.value = value;
      else if (node.dataset.role === 'number') node.value = formatNumber(value, meta.step);
      else if (node.type === 'checkbox') {
        node.checked = !!value;
        const label = node.parentElement.querySelector('span');
        if (label) label.textContent = value ? 'on' : 'off';
      } else if (node.tagName === 'SELECT') node.value = String(value);
    });
    refreshLinkedHighlights();
  }

  function refreshLinkedHighlights() {
    document.querySelectorAll('#controlsRoot .row[data-key]').forEach((row) => {
      const meta = findMeta(row.querySelector('[data-key]').dataset.key);
      const groups = meta && meta.link ? meta.link.split(/\s+/) : [];
      row.classList.toggle('linked', groups.some((g) => state.locks[state.mode][g]));
    });
    document.querySelectorAll('#controlsRoot [data-lock]').forEach((cb) => {
      cb.checked = !!state.locks[state.mode][cb.dataset.lock];
    });
  }

  function enforceConstraints(mode) {
    const p = P(mode);
    if (mode === 'dist') {
      // The eye-distance lock moves a and D together, so no clamping is needed.
      if (!state.locks[mode].eye) {
        p.D = Math.max(p.D, p.a + 5);
        p.a = Math.min(p.a, p.D - 5);
      }
      return;
    }
    // Keep the eye behind the lens unless the e = D - a lock is active.
    if (!state.locks[mode].eye) p.D = Math.max(p.D, p.a + 20);
    if (mode === 'model') p.depth = Math.min(p.depth, Math.max(40, p.a - 20));
  }

  function applySideEffects(mode, key) {
    const p = P(mode);
    if (mode === 'image' && key === 'physW') {
      state.image.physH = p.physW * (state.image.data
        ? state.image.data.height / state.image.data.width : 2 / 3);
    }
    if (mode === 'model' && key === 'depth' && state.model.root && !state.model.procedural) {
      state.model.root.position.z = -p.depth;
    }
  }

  function applyLinks(mode, key, oldValue, newValue) {
    const links = SPEC[mode].links || {};
    Object.keys(links).forEach((name) => {
      const link = links[name];
      if (!state.locks[mode][name] || link.keys.indexOf(key) < 0) return;
      link.keys.forEach((other) => {
        if (other === key) return;
        const p = P(mode);
        const delta = link.kind === 'ratio'
          ? (oldValue > 0 ? p[other] * (newValue / oldValue) : p[other])
          : p[other] + (newValue - oldValue);
        setParam(other, delta, mode, false);
      });
    });
  }

  function setParam(key, rawValue, mode = state.mode, fromUser = true) {
    const meta = findMeta(key, mode);
    if (!meta) return;
    const p = P(mode);
    const oldValue = p[key];
    const step = meta.step || 1;
    const v = clamp(Math.round(Number(rawValue) / step) * step, meta.min, meta.max);
    if (!isFinite(v)) return;
    p[key] = Number(v.toFixed(decimalsOf(step)));
    enforceConstraints(mode);
    applySideEffects(mode, key);
    if (fromUser) applyLinks(mode, key, oldValue, p[key]);
    if (mode === state.mode) {
      refreshControls(mode);
      scheduleUpdate();
    }
  }

  function setNote(id, text) {
    state.notes[id] = text;
    refreshNotes();
  }

  function bindActionButtons() {
    const on = (id, handler) => {
      const button = el(id);
      if (button) button.addEventListener('click', handler);
    };
    const setFocus = (mm) => {
      if (!('diopter' in P())) return;
      setParam('diopter', clamp(1000 / mm, 0.5, 12));
    };
    on('autoFocus', () => {
      const o = computeOptics();
      if (state.mode !== 'dist' && o.apparent > 10 && o.apparent < 1250) setFocus(o.apparent);
    });
    on('focusNear', () => setFocus(P().D - 60));
    on('focusMid', () => setFocus(P().D - 160));
    on('focusFar', () => setFocus(P().D - 260));
    on('proceduralBtn', () => buildProceduralModel());
    on('distSync', () => {
      const src = state.params.image, dst = state.params.dist;
      dst.physW = src.physW;
      dst.physH = clamp(Math.round(state.image.physH || src.physW * 2 / 3),
        findMeta('physH', 'dist').min, findMeta('physH', 'dist').max);
      dst.f = src.f;
      dst.diameter = clamp(2 * src.R, findMeta('diameter', 'dist').min, findMeta('diameter', 'dist').max);
      dst.a = src.a;
      dst.D = src.D;
      refreshControls('dist');
      scheduleUpdate(true);
    });
    on('distDownloadWarp', () => download(el('distWarpCanvas').toDataURL('image/png'), 'distorted_view.png'));
    on('distDownloadMask', () => download(el('distSourceCanvas').toDataURL('image/png'), 'visible_range.png'));
  }

  function onControlsInput(event) {
    const node = event.target;
    if (node.dataset.role !== 'range') return;
    setParam(node.dataset.key, parseFloat(node.value));
  }

  function onControlsChange(event) {
    const node = event.target;
    if (node.dataset.lock) {
      state.locks[state.mode][node.dataset.lock] = node.checked;
      refreshLinkedHighlights();
      return;
    }
    const key = node.dataset.key;
    if (!key) return;
    if (node.dataset.role === 'number') {
      setParam(key, parseFloat(node.value));
      return;
    }
    if (node.type === 'checkbox') {
      setParam(key, node.checked);
      if (key === 'sweep') startSweep();
      return;
    }
    if (node.tagName === 'SELECT') setParam(key, parseInt(node.value, 10));
  }

  function startSweep() {
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = setInterval(() => {
      // Only the active tab sweeps; the other tab keeps its own focus value.
      if (!P().sweep) return;
      sweepPhase += 0.16;
      setParam('diopter', 1.2 + (Math.sin(sweepPhase) + 1) * 4.4);
    }, 130);
  }

  function setMode(mode) {
    state.mode = mode;
    const spec = SPEC[mode];
    ['image', 'model', 'dist'].forEach((m) => {
      el(`tab${m[0].toUpperCase()}${m.slice(1)}`).classList.toggle('active', m === mode);
    });
    el('imageCanvas').hidden = mode !== 'image';
    el('modelCanvas').hidden = mode !== 'model';
    el('mainViews').hidden = mode === 'dist';
    el('distViews').hidden = mode !== 'dist';
    el('mainLegend').hidden = mode === 'dist';
    el('modePill').textContent = spec.pill;
    el('modeTitle').textContent = spec.title;
    el('modeIntro').textContent = spec.intro;
    el('formula').innerHTML = spec.formula;
    el('observedTag').textContent = mode === 'image' ? '观察视图' : '投影视图';
    buildControls();
    scheduleUpdate(true);
  }

  /* ------------------------------------------------------------------ */
  /* Default image (a procedural high-contrast target)                   */
  /* ------------------------------------------------------------------ */
  function makeDefaultImage() {
    const c = document.createElement('canvas');
    c.width = 768; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#f5f7fb'; g.fillRect(0, 0, c.width, c.height);

    // Checkerboard for high-frequency detail.
    const s = 48;
    for (let y = 0; y < c.height; y += s) {
      for (let x = 0; x < c.width; x += s) {
        g.fillStyle = ((x / s + y / s) % 2 === 0) ? '#26364d' : '#dfe7f2';
        g.fillRect(x, y, s, s);
      }
    }
    // Colored quadrants and concentric rings.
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
    state.image.physH = P('image').physW * c.height / c.width;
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
    return sampleSourceAt(xMM, yMM, P().physW, state.image.physH, out);
  }

  /* ------------------------------------------------------------------ */
  /* Optics                                                              */
  /* ------------------------------------------------------------------ */
  function effectiveFocal() {
    if (state.mode === 'image' && P().noLens) return Infinity;
    if (state.mode === 'model' && !P().useLens) return Infinity;
    return P().f;
  }

  function computeOptics() {
    const a = P().a, D = P().D;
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
      diopter: 1000 / P().diopter,
      fnum: isFinite(f) ? f / (2 * P().R) : Infinity,
    };
  }

  function pupilSamples(count, radius) {
    const pts = [];
    if (count <= 1) return [[0, 0]];
    if (count === 5 || count === 9) {
      // Regular grid; the 5x5 option keeps only points inside the pupil disk.
      const n = count === 5 ? 5 : 3;
      for (let j = 0; j < n; ++j) {
        for (let i = 0; i < n; ++i) {
          const x = ((i + 0.5) / n * 2 - 1) * radius;
          const y = ((j + 0.5) / n * 2 - 1) * radius;
          if (x * x + y * y <= radius * radius) pts.push([x, y]);
        }
      }
    } else {
      // Vogel disk: exactly `count` points, evenly covering the pupil.
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < count; ++i) {
        const r = Math.sqrt((i + 0.5) / count) * radius;
        const th = i * golden;
        pts.push([r * Math.cos(th), r * Math.sin(th)]);
      }
    }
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
    const d = P('dist');
    const R = d.diameter / 2;
    const e = d.D - d.a;
    if (e <= 1 || d.a <= 1 || d.f <= 1) return null;
    const inv = 1 / d.f - 1 / d.a;
    const b = Math.abs(inv) < 1e-7 ? Infinity : 1 / inv;
    const M = isFinite(b) ? -b / d.a : Infinity;
    const kPar = 1 + d.a / e - d.a / d.f;
    const rMax = R / e;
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
    const d = P('dist');
    const o = distOptics();
    if (!o) {
      ['distSourceCaption', 'distWarpCaption'].forEach((id) => {
        el(id).textContent = '几何无效：眼睛必须在透镜之后（D > a）。';
      });
      return;
    }

    // Visible fraction of the image rectangle inside the aperture disk.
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

  /* ------------------------------------------------------------------ */
  /* Three.js placement scene                                            */
  /* ------------------------------------------------------------------ */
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
    const p = P();
    const physW = p.physW || 100, physH = state.image.physH;

    // Object / image plane.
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
      const lab = makeLabel(state.model.procedural ? 'DEMO  60/160/260 mm' : `3D MODEL  z=-${P().depth}`, '#62b6ff');
      lab.position.set(0, 120, state.model.procedural ? -160 : -P().depth);
      placementContent.add(lab);
    }

    // Lens disc with real thickness (visual only; optics use thin-lens f).
    if (isFinite(opt.f)) {
      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(p.R, p.R, p.t, 64, 1, false),
        new THREE.MeshPhongMaterial({ color: 0x9ad8ff, transparent: true, opacity: 0.34, side: THREE.DoubleSide, shininess: 90 })
      );
      lens.rotation.x = Math.PI / 2;
      lens.position.z = -p.a;
      placementContent.add(lens);
      const lab = makeLabel(`LENS  f=${isFinite(opt.f) ? opt.f.toFixed(0) : 'inf'}  R=${p.R}`, '#2b9bd6');
      lab.position.set(p.R + 50, 0, -p.a);
      placementContent.add(lab);
    }

    // Eye.
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(12, 24, 16),
      new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x334455 })
    );
    eye.position.z = -p.D;
    placementContent.add(eye);
    const eyeLab = makeLabel('EYE', '#1d2b3d');
    eyeLab.position.set(30, 28, -p.D);
    placementContent.add(eyeLab);

    // Optical axis and chief rays from object edges through lens centre to eye.
    placementContent.add(makeLine([
      new THREE.Vector3(0, 0, 40), new THREE.Vector3(0, 0, -p.D - 40),
    ], 0x8394ad, true));
    const half = state.mode === 'image' ? physH / 2 : 100;
    [-1, 1].forEach((sign) => {
      placementContent.add(makeLine([
        new THREE.Vector3(0, sign * half, 0),
        new THREE.Vector3(0, 0, -p.a),
        new THREE.Vector3(0, 0, -p.D),
      ], 0x5f84b8, false));
    });

    // Apparent image plane.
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
      placementContent.add(im);
      const lab = makeLabel(
        `${opt.kind === 'virtual' ? 'VIRTUAL' : 'REAL'} IMAGE  z=${zImg.toFixed(0)}`, '#e5772e');
      lab.position.set(0, ih / 2 + 22, zImg);
      placementContent.add(lab);
    }

    // Eye accommodation plane.
    const zFocus = -p.D + opt.diopter;
    const fp = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(physW, 220), Math.max(physH, 160)),
      new THREE.MeshBasicMaterial({ color: 0x57d6a3, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false })
    );
    fp.position.z = zFocus;
    placementContent.add(fp);
    const fLab = makeLabel(`FOCUS ${opt.diopter.toFixed(0)} mm`, '#0d9265');
    fLab.position.set(0, -Math.max(physH, 160) / 2 - 22, zFocus);
    placementContent.add(fLab);

    placementControls.target.set(0, 0, -p.a * 0.5);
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
    setNote('modelNote', '当前：演示场景 —— 近层 60 mm 方块、中层 160 mm 环面、远层 260 mm 线框球。');
  }

  function setModelRoot(root, procedural) {
    if (state.model.root && renderScene) renderScene.remove(state.model.root);
    state.model.root = root;
    state.model.procedural = procedural;
    // Procedural demo already encodes depth in local z; imported models use the depth slider.
    root.position.z = procedural ? 0 : -P('model').depth;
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
    const a = P().a;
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

    const samples = pupilSamples(P().samples, P().pupil);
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
      `GPU 自定义投影｜瞳孔采样 ${n} 点｜焦平面 ${opt.diopter.toFixed(0)} mm` +
      `（屈光度 ${(1000 / opt.diopter).toFixed(2)} D）｜${opt.kind === 'no-lens' ? '未启用外部透镜' : '启用外部透镜'}`;
  }

  /* ------------------------------------------------------------------ */
  /* Rendering orchestration                                             */
  /* ------------------------------------------------------------------ */
  function fmt(v, digits = 0) { return Number(v).toFixed(digits); }

  function scheduleUpdate(immediate = false) {
    if (!state.ready) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(updateAll, immediate ? 0 : 70);
  }

  function updateReadout(opt) {
    const cell = (k, v, cls = '') => `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    const kindMap = {
      'no-lens': '未成像（无透镜）', real: '实像', virtual: '虚像', 'behind-eye': '实像在眼后',
    };
    const bTxt = isFinite(opt.b) ? `${fmt(opt.b, 1)} mm` : '∞';
    const mTxt = isFinite(opt.m) ? `${fmt(opt.m, 2)}×` : '∞';
    const fTxt = isFinite(opt.f) ? `${fmt(opt.f)} mm` : '∞';
    const warnSingular = isFinite(opt.f) && Math.abs(opt.f - opt.a) < 3;
    el('readout').innerHTML =
      cell('焦距 f', fTxt) +
      cell('像距 b', bTxt) +
      cell('横向放大率 M', mTxt) +
      cell('眼到透镜 e', `${fmt(opt.e, 0)} mm`) +
      cell('成像类型', kindMap[opt.kind]) +
      cell('眼到像面距离', `${fmt(opt.apparent, 0)} mm`) +
      cell('屈光度 P / 焦平面', `${P().diopter.toFixed(1)} D / ${fmt(opt.diopter, 0)} mm`) +
      cell('光圈数 f/(2R)', isFinite(opt.fnum) ? opt.fnum.toFixed(2) : '∞') +
      (warnSingular ? cell('提示', 'f ≈ a，像在无穷远', 'warn') : '');

    if (state.mode === 'image') {
      el('placementCaption').innerHTML =
        `物面在 z=0，透镜 z=−${fmt(opt.a)} mm，眼 z=−${fmt(opt.D)} mm。橙色为像面（${kindMap[opt.kind]}），绿色为当前焦平面。`;
    } else {
      el('placementCaption').innerHTML = state.model.procedural
        ? `演示场景近 / 中 / 远层分别位于 z=−60 / −160 / −260 mm；透镜 z=−${fmt(opt.a)} mm，眼 z=−${fmt(opt.D)} mm。绿色为当前焦平面。`
        : `模型中心 z=−${P().depth} mm，透镜 z=−${fmt(opt.a)} mm，眼 z=−${fmt(opt.D)} mm。绿色为当前焦平面。`;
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

  /* ------------------------------------------------------------------ */
  /* UI plumbing                                                         */
  /* ------------------------------------------------------------------ */
  function download(url, name) {
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
  }

  function setupUI() {
    const root = el('controlsRoot');
    root.addEventListener('input', onControlsInput);
    root.addEventListener('change', onControlsChange);
    startSweep();

    el('tabImage').addEventListener('click', () => setMode('image'));
    el('tabModel').addEventListener('click', () => setMode('model'));
    el('tabDist').addEventListener('click', () => setMode('dist'));

    el('downloadObserved').addEventListener('click', () => {
      const canvas = state.mode === 'image' ? el('imageCanvas') : el('modelCanvas');
      download(canvas.toDataURL('image/png'), 'observed_view.png');
    });
    el('downloadPlacement').addEventListener('click', () => {
      download(placementRenderer.domElement.toDataURL('image/png'), 'placement_3d.png');
    });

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
          // Importing an image seeds only the geometric size in distortion mode.
          state.params.dist.physW = Math.round(P('image').physW);
          state.params.dist.physH = Math.round(state.image.physH);
          refreshControls('dist');
          setNote('imageNote', `${file.name} · ${img.naturalWidth}×${img.naturalHeight} 像素`);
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
        setNote('modelNote', `${file.name} · 已居中并缩放到 200 mm`);
      };
      const fail = (err) => { setNote('modelNote', `加载失败：${String(err).slice(0, 120)}`); };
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
  }

  /* ------------------------------------------------------------------ */
  /* Bootstrap                                                           */
  /* ------------------------------------------------------------------ */
  function applyUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const m = params.get('mode');
    setMode(m === 'model' ? 'model' : m === 'dist' ? 'dist' : 'image');

    // Legacy dist keys from README, plus any native key for the active mode.
    const aliases = {
      dw: ['dist', 'physW'], dh: ['dist', 'physH'], diameter: ['dist', 'diameter'],
      df: ['dist', 'f'], da: ['dist', 'a'], dd: ['dist', 'D'], gain: ['dist', 'gain'],
      focus: [state.mode, 'diopter'],
    };
    params.forEach((raw, key) => {
      if (key === 'mode') return;
      const alias = aliases[key];
      const mode = alias ? alias[0] : state.mode;
      const name = alias ? alias[1] : key;
      if (!(name in state.params[mode])) return;
      const v = parseFloat(raw);
      if (isFinite(v)) setParam(name, v, mode);
    });
  }

  function boot() {
    const img = makeDefaultImage();
    img.onload = () => {
      state.image.img = img;
      prepareImageData();
      initPlacement();
      initModelRender();
      setupUI();
      state.ready = true;
      applyUrlParams();
      updateAll();
    };
    img.src = img._src;
  }

  boot();
})();
