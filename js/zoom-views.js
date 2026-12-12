/* Reusable click-to-zoom panel for canvas-based observation views.
 *
 * A single factory builds the toolbar, magnifier canvases and click bindings
 * from a list of source canvases. Each mode only supplies its canvas ids and
 * calls refresh() after the source canvas has been redrawn.
 */
(() => {
  'use strict';
  const LL = window.LL;
  if (!LL) return;

  const DEFAULT_LEVELS = [1, 2, 3, 4, 6, 8, 12];

  function resolve(ref) {
    if (!ref) return null;
    return typeof ref === 'string' ? LL.el(ref) : ref;
  }

  function makeButton(id, text, title, extraClass) {
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.className = `mini${extraClass ? ' ' + extraClass : ''}`;
    b.textContent = text;
    b.title = title;
    return b;
  }

  function create(options) {
    const cfg = Object.assign({
      mount: null,
      sources: [],
      levels: DEFAULT_LEVELS,
      defaultIndex: 2,
      title: '局部放大',
      hint: '点击上方画面选择放大中心',
      markerLabel: '',
      ids: { minus: 'zoomMinus', plus: 'zoomPlus', level: 'zoomLevel', reset: 'zoomReset' },
    }, options || {});

    const mount = resolve(cfg.mount);
    if (!mount || !cfg.sources.length) return null;

    const entries = cfg.sources.map((src, index) => {
      const source = resolve(src.source);
      if (!source) return null;
      return {
        index,
        source,
        zoomId: src.zoom || `${source.id}Zoom`,
        infoId: src.info || `${source.id}ZoomInfo`,
        title: src.title || `${source.id} · 局部放大`,
        caption: src.caption || '中央十字为放大中心；放大的是主图已显示像素，可直接比较离焦模糊。',
        center: [source.width / 2, source.height / 2],
      };
    }).filter(Boolean);
    if (!entries.length) return null;

    const levels = cfg.levels && cfg.levels.length ? cfg.levels.slice() : DEFAULT_LEVELS;
    const defaultIndex = LL.clamp(cfg.defaultIndex, 0, levels.length - 1);
    let levelIndex = defaultIndex;

    const section = document.createElement('section');
    section.className = 'zoom-section';

    const head = document.createElement('div');
    head.className = 'zoom-head';
    const heading = document.createElement('strong');
    heading.textContent = cfg.title;
    if (cfg.hint) {
      const hint = document.createElement('span');
      hint.textContent = `· ${cfg.hint}`;
      heading.appendChild(hint);
    }
    head.appendChild(heading);

    const controls = document.createElement('div');
    controls.className = 'zoom-controls';
    const minus = makeButton(cfg.ids.minus, '−', '降低倍率');
    const level = document.createElement('span');
    level.id = cfg.ids.level;
    level.className = 'zoom-level';
    const plus = makeButton(cfg.ids.plus, '+', '提高倍率');
    const reset = makeButton(cfg.ids.reset, '复位', '恢复居中与默认倍率', 'ghost');
    controls.append(minus, level, plus, reset);
    head.appendChild(controls);
    section.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'zoom-grid';
    grid.dataset.count = String(entries.length);

    entries.forEach((entry) => {
      const card = document.createElement('div');
      card.className = 'view-card zoom-card';

      const title = document.createElement('div');
      title.className = 'view-title';
      const titleText = document.createElement('span');
      titleText.textContent = entry.title;
      const info = document.createElement('span');
      info.id = entry.infoId;
      title.append(titleText, info);

      const canvas = document.createElement('canvas');
      canvas.id = entry.zoomId;
      canvas.className = 'zoom-canvas';
      canvas.width = entry.source.width;
      canvas.height = entry.source.height;

      const caption = document.createElement('div');
      caption.className = 'caption';
      caption.textContent = entry.caption;

      card.append(title, canvas, caption);
      grid.appendChild(card);
      entry.canvas = canvas;
      entry.info = info;

      entry.source.classList.add('zoom-source');
      if (!entry.source.dataset.zoomBound) {
        entry.source.dataset.zoomBound = '1';
        entry.source.addEventListener('click', (ev) => {
          const rect = entry.source.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const x = (ev.clientX - rect.left) * entry.source.width / rect.width;
          const y = (ev.clientY - rect.top) * entry.source.height / rect.height;
          entry.center = [
            LL.clamp(x, 0, entry.source.width),
            LL.clamp(y, 0, entry.source.height),
          ];
          refresh(entry.index);
        });
      }
    });

    section.appendChild(grid);
    mount.replaceChildren(section);

    function refresh(which) {
      const list = which === undefined ? entries : [entries[which]];
      const z = levels[levelIndex];
      list.forEach((entry) => {
        const src = entry.source;
        const dst = entry.canvas;
        if (!src.width || !src.height || !dst) return;
        if (dst.width !== src.width || dst.height !== src.height) {
          dst.width = src.width;
          dst.height = src.height;
        }
        const sw = src.width / z, sh = src.height / z;
        const [cx, cy] = entry.center;
        const sx = LL.clamp(cx - sw / 2, 0, Math.max(0, src.width - sw));
        const sy = LL.clamp(cy - sh / 2, 0, Math.max(0, src.height - sh));
        const ctx = dst.getContext('2d');
        ctx.clearRect(0, 0, dst.width, dst.height);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dst.width, dst.height);

        // Mark the clicked centre at its real position; it shifts when the
        // crop is clamped near an image border.
        const mx = (cx - sx) / sw * dst.width;
        const my = (cy - sy) / sh * dst.height;
        ctx.save();
        ctx.strokeStyle = 'rgba(13,146,101,0.8)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(mx - 14, my); ctx.lineTo(mx + 14, my);
        ctx.moveTo(mx, my - 14); ctx.lineTo(mx, my + 14);
        ctx.stroke();
        ctx.setLineDash([]);
        if (cfg.markerLabel) {
          ctx.fillStyle = 'rgba(13,146,101,0.9)';
          ctx.font = '11px Consolas';
          ctx.fillText(cfg.markerLabel, mx + 9, my - 8);
        }
        ctx.restore();

        if (entry.info) {
          entry.info.textContent =
            `中心 ${Math.round(cx)},${Math.round(cy)} · 源区 ${Math.round(sw)}×${Math.round(sh)} px`;
        }
      });
    }

    function updateLevel() {
      level.textContent = `${levels[levelIndex]}×`;
    }

    function setLevelIndex(next) {
      levelIndex = LL.clamp(next, 0, levels.length - 1);
      updateLevel();
      refresh();
    }

    minus.addEventListener('click', () => setLevelIndex(levelIndex - 1));
    plus.addEventListener('click', () => setLevelIndex(levelIndex + 1));
    reset.addEventListener('click', () => {
      entries.forEach((entry) => {
        entry.center = [entry.source.width / 2, entry.source.height / 2];
      });
      setLevelIndex(defaultIndex);
    });

    updateLevel();
    refresh();

    return {
      refresh,
      reset: () => {
        entries.forEach((entry) => {
          entry.center = [entry.source.width / 2, entry.source.height / 2];
        });
        setLevelIndex(defaultIndex);
      },
      setLevelIndex,
      get level() { return levels[levelIndex]; },
    };
  }

  LL.zoomViews = { create };
})();
