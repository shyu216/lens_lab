/* Shared core: state, declarative control system, bootstrap and persistence.
 * Loaded as a classic script so pages also work when opened via file://.
 * All comments are in English.
 */
(() => {
  'use strict';

  const el = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const DEG = Math.PI / 180;
  const fmt = (v, digits = 0) => Number(v).toFixed(digits);
  const download = (url, name) => {
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
  };

  const STORAGE_KEY = 'lenslab.params.v1';

  const state = {
    mode: 'image',
    ready: false,
    // Seed image geometry so distSync works even on a first visit to dist.
    params: { image: { physW: 100, physH: 66.67, f: 450, R: 25, a: 300, D: 360 } },
    locks: {},
    notes: {
      imageNote: '内置测试图：棋盘 + 色块 + 圆环，可替换为 PNG / JPG。',
      modelNote: '7 张视力表距眼 300–2000 mm，每 30 cm 一张；人眼晶状体默认，无需导入模型。',
      distImageNote: '内置测试图，可导入 PNG / JPG 替换。',
      binNote: '内置多层高频文字靶标，人眼默认瞳距 64 mm，无需导入模型。',
    },
    image: { img: null, canvas: null, data: null, texture: null, physH: 66.67 },
    model: { root: null, procedural: true },
  };

  const LL = {
    el, clamp, DEG, fmt, download, state,
    SPEC: {}, DEFAULTS: {}, modes: {},
    P: (mode = state.mode) => state.params[mode],
  };
  window.LL = LL;

  /* ---------------- persistence ---------------- */
  function saveParams() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.params)); } catch (_) { /* private mode */ }
  }

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      Object.keys(saved).forEach((mode) => {
        if (!state.params[mode] || !LL.SPEC[mode]) return;
        Object.keys(saved[mode]).forEach((key) => {
          if (key in state.params[mode] &&
              (isFinite(saved[mode][key]) || typeof saved[mode][key] === 'boolean')) {
            state.params[mode][key] = saved[mode][key];
          }
        });
      });
    } catch (_) { /* ignore corrupt storage */ }
  }

  /* ---------------- control metadata / rendering ---------------- */
  function findMeta(key, mode = state.mode) {
    const spec = LL.SPEC[mode];
    if (!spec) return null;
    for (const section of spec.sections) {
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
        <label class="checkline sel-wrap"${tip || ' title="Linked parameters move together"'}>
          <input type="checkbox" data-lock="${row.group}">
          <span>联动锁定</span>
        </label>`;
      return div;
    }

    const div = makeRow(row.type === 'check' || row.type === 'select' ? 'no-lock' : '');
    const value = LL.P(mode)[row.key];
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
    if (!root) return;
    root.innerHTML = '';
    const spec = LL.SPEC[state.mode];
    if (!spec) return;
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
      const value = LL.P()[key];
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
      const input = row.querySelector('[data-key]');
      const meta = input ? findMeta(input.dataset.key) : null;
      const groups = meta && meta.link ? meta.link.split(/\s+/) : [];
      row.classList.toggle('linked', groups.some((g) => state.locks[state.mode] && state.locks[state.mode][g]));
    });
    document.querySelectorAll('#controlsRoot [data-lock]').forEach((cb) => {
      cb.checked = !!(state.locks[state.mode] && state.locks[state.mode][cb.dataset.lock]);
    });
  }

  /* ---------------- parameter mutation ---------------- */
  function applyLinks(mode, key, oldValue, newValue) {
    const links = LL.SPEC[mode].links || {};
    Object.keys(links).forEach((name) => {
      const link = links[name];
      if (!state.locks[mode][name] || link.keys.indexOf(key) < 0) return;
      link.keys.forEach((other) => {
        if (other === key) return;
        const p = LL.P(mode);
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
    const p = LL.P(mode);
    const oldValue = p[key];
    if (meta.type === 'check') {
      p[key] = !!rawValue;
    } else {
      const step = meta.step || 1;
      const v = clamp(Math.round(Number(rawValue) / step) * step, meta.min, meta.max);
      if (!isFinite(v)) return;
      p[key] = Number(v.toFixed(decimalsOf(step)));
    }

    const mod = LL.modes[mode];
    if (mod && mod.constrain) mod.constrain(p, state.locks[mode]);
    if (mod && mod.onParam) mod.onParam(key, p);
    if (fromUser) applyLinks(mode, key, oldValue, p[key]);
    saveParams();

    if (mode === state.mode) {
      refreshControls(mode);
      scheduleUpdate();
    }
  }

  function setNote(id, text) {
    state.notes[id] = text;
    refreshNotes();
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
    if (node.dataset.role === 'number') { setParam(key, parseFloat(node.value)); return; }
    if (node.type === 'checkbox') { setParam(key, node.checked); if (key === 'sweep') startSweep(); return; }
    if (node.tagName === 'SELECT') setParam(key, parseInt(node.value, 10));
  }

  let sweepTimer = null, sweepPhase = 0;
  function startSweep() {
    if (sweepTimer) clearInterval(sweepTimer);
    sweepTimer = setInterval(() => {
      if (!('diopter' in LL.P()) || !LL.P().sweep) return;
      sweepPhase += 0.16;
      setParam('diopter', 1.2 + (Math.sin(sweepPhase) + 1) * 4.4);
    }, 130);
  }

  /* ---------------- rendering orchestration ---------------- */
  let updateTimer = null;
  function scheduleUpdate(immediate = false) {
    if (!state.ready) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => updateAll(), immediate ? 0 : 70);
  }

  function updateAll() {
    if (!state.ready) return;
    const mod = LL.modes[state.mode];
    if (mod && mod.render) mod.render();
    LL.gfx.renderPlacement();
  }

  /* Shared numeric readout for the thin-lens image and 3D modes. */
  function updateReadout(opt, mode = state.mode) {
    const cell = (k, v, cls = '') => `<div class="metric ${cls}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    const eyeMode = mode === 'model';
    const kindMap = eyeMode
      ? { 'no-lens': '人眼直接观察', real: '实像', virtual: '虚像', 'behind-eye': '实像在眼后' }
      : { 'no-lens': '未成像（无透镜）', real: '实像', virtual: '虚像', 'behind-eye': '实像在眼后' };
    const bTxt = isFinite(opt.b) ? `${fmt(opt.b, 1)} mm` : '∞';
    const mTxt = isFinite(opt.m) ? `${fmt(opt.m, 2)}×` : '∞';
    const fTxt = isFinite(opt.f) ? `${fmt(opt.f)} mm` : '∞';
    const warnSingular = isFinite(opt.f) && Math.abs(opt.f - opt.a) < 3;
    const node = el('readout');
    if (!node) return;
    node.innerHTML = eyeMode
      ? cell('等效调节屈光力 P', `${LL.P().diopter.toFixed(2)} D`) +
        cell('成像模型', '无外部透镜 · β = 1') +
        cell('焦平面距离 d_f', `${fmt(opt.diopter, 0)} mm`) +
        cell('人眼瞳孔半径', `${fmt(LL.P().pupil, 1)} mm`) +
        cell('观察方式', kindMap[opt.kind]) +
        cell('眼到物面距离 D', `${fmt(opt.D, 0)} mm`) +
        (function () {
          const mod = LL.modes.model;
          if (!mod || !mod.nearestChart) return '';
          const near = mod.nearestChart(LL.P().diopter);
          return cell('当前对焦视标 / ΔP',
            `${near.s} mm / ${near.dP.toFixed(2)} D`, near.dP <= 0.15 ? '' : 'warn');
        }())
      : cell('焦距 f', fTxt) +
        cell('像距 b', bTxt) +
        cell('横向放大率 M', mTxt) +
        cell('眼到透镜 e', `${fmt(opt.e, 0)} mm`) +
        cell('成像类型', kindMap[opt.kind]) +
        cell('眼到像面距离', `${fmt(opt.apparent, 0)} mm`) +
        cell('屈光度 P / 焦平面', `${LL.P().diopter.toFixed(1)} D / ${fmt(opt.diopter, 0)} mm`) +
        cell('光圈数 f/(2R)', isFinite(opt.fnum) ? opt.fnum.toFixed(2) : '∞') +
        (warnSingular ? cell('提示', 'f ≈ a，像在无穷远', 'warn') : '');

    const cap = el('placementCaption');
    if (!cap) return;
    if (mode === 'image') {
      cap.innerHTML =
        `物面在 z=0，透镜 z=−${fmt(opt.a)} mm，眼 z=−${fmt(opt.D)} mm。橙色为像面（${kindMap[opt.kind]}），绿色为当前焦平面。`;
    } else {
      const charts = LL.modes.model && LL.modes.model.chartDistances;
      cap.innerHTML = charts
        ? `7 张视力表距眼 ${charts.join(' / ')} mm（每 30 cm 一张）；晶状体位于人眼前，眼 z=−${fmt(opt.D)} mm。绿色为当前焦平面。`
        : `内置文字靶标位于物面附近；晶状体位于人眼前，眼 z=−${fmt(opt.D)} mm。绿色为当前焦平面。`;
    }
  }

  function applyUrlParams() {
    const params = new URLSearchParams(window.location.search);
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
      if (!(mode in state.params) || !(name in state.params[mode])) return;
      const meta = findMeta(name, mode);
      if (meta && meta.type === 'check') {
        setParam(name, /^(1|true|on)$/i.test(raw), mode);
        return;
      }
      const v = parseFloat(raw);
      if (isFinite(v)) setParam(name, v, mode);
    });
  }

  /* ---------------- bootstrap ---------------- */
  function boot(mode) {
    const mod = LL.modes[mode];
    const root = el('controlsRoot');
    if (!mod || !root) {
      if (root) root.textContent = `Unknown mode: ${mode}`;
      return;
    }
    state.mode = mode;
    LL.SPEC[mode] = mod.spec;
    LL.DEFAULTS[mode] = mod.defaults;
    state.params[mode] = { ...mod.defaults };
    state.locks[mode] = { ...(mod.locks || {}) };
    loadPersisted();

    root.addEventListener('input', onControlsInput);
    root.addEventListener('change', onControlsChange);
    startSweep();

    const head = el('modePill'); if (head && mod.spec.pill) head.textContent = mod.spec.pill;
    const title = el('modeTitle'); if (title && mod.spec.title) title.textContent = mod.spec.title;
    const intro = el('modeIntro'); if (intro && mod.spec.intro) intro.textContent = mod.spec.intro;
    const formula = el('formula'); if (formula && mod.spec.formula) formula.innerHTML = mod.spec.formula;

    buildControls();

    LL.optics.prepareDefaultImage(() => {
      LL.gfx.initPlacementIfPresent();
      if (mod.needsModelRenderer) LL.gfx.initModelRenderIfPresent();
      if (mod.setup) mod.setup();
      applyUrlParams();
      state.ready = true;
      updateAll();
      // One shared RAF loop drives every OrbitControls view. It must start only
      // after setup() so the binocular view's renderer already exists.
      LL.gfx.startOrbitLoop();
    });
  }

  Object.assign(LL, {
    saveParams, loadPersisted, findMeta, formatNumber, buildControls, refreshControls,
    refreshNotes, setParam, setNote, scheduleUpdate, updateAll, updateReadout, boot,
  });
})();
