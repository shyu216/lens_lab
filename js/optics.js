/* Optics: thin-lens math, image sampling and pupil sampling.
 * Pure functions on LL.state / LL.P; no DOM rendering in this file.
 */
(() => {
  'use strict';

  const LL = window.LL;
  const { state, P, clamp } = LL;
  const DEG = Math.PI / 180;

  function makeDefaultImage() {
    const c = document.createElement('canvas');
    c.width = 768; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#f5f7fb'; g.fillRect(0, 0, c.width, c.height);

    const s = 48;
    for (let y = 0; y < c.height; y += s) {
      for (let x = 0; x < c.width; x += s) {
        g.fillStyle = ((x / s + y / s) % 2 === 0) ? '#26364d' : '#dfe7f2';
        g.fillRect(x, y, s, s);
      }
    }
    g.fillStyle = 'rgba(98,182,255,0.72)'; g.fillRect(0, 0, 384, 256);
    g.fillStyle = 'rgba(255,159,107,0.72)'; g.fillRect(384, 256, 384, 256);
    g.strokeStyle = '#ffffff'; g.lineWidth = 5;
    for (let r = 45; r <= 210; r += 45) {
      g.beginPath(); g.arc(384, 256, r, 0, Math.PI * 2); g.stroke();
    }
    g.fillStyle = '#101820';
    g.font = 'bold 42px Segoe UI'; g.fillText('NEAR TARGET', 40, 62);
    g.font = 'bold 30px Segoe UI'; g.fillText('THIN LENS DEMO', 42, 470);
    g.fillStyle = '#57d6a3';
    g.font = 'bold 26px Consolas'; g.fillText('+', 380, 270);

    const img = new Image();
    img._src = c.toDataURL('image/png');
    return img;
  }

  function prepareImageData() {
    const img = state.image.img;
    if (!img || !img.complete) return false;
    const c = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    state.image.canvas = c;
    state.image.data = g.getImageData(0, 0, c.width, c.height);
    state.image.physH = (P('image') && P('image').physW ? P('image').physW : 100) * c.height / c.width;
    return true;
  }

  function prepareDefaultImage(done) {
    const img = makeDefaultImage();
    img.onload = () => {
      state.image.img = img;
      prepareImageData();
      done();
    };
    img.src = img._src;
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

  function sampleSource(xMM, yMM, out, mode = state.mode) {
    const p = P(mode);
    return sampleSourceAt(xMM, yMM, p.physW, state.image.physH, out);
  }

  function effectiveFocal(mode = state.mode) {
    const p = P(mode);
    if (!p) return Infinity;
    if (mode === 'image' && p.noLens) return Infinity;
    if (mode === 'model' && !p.useLens) return Infinity;
    return p.f === undefined ? Infinity : p.f;
  }

  function computeOptics(mode = state.mode) {
    const p = P(mode);
    const a = p.a, D = p.D;
    const e = D - a;
    const f = effectiveFocal(mode);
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
      diopter: p.diopter === undefined ? Infinity : 1000 / p.diopter,
      fnum: isFinite(f) ? f / (2 * p.R) : Infinity,
    };
  }

  function pupilSamples(count, radius) {
    const pts = [];
    if (count <= 1) return [[0, 0]];
    if (count === 5 || count === 9) {
      const n = count === 5 ? 5 : 3;
      for (let j = 0; j < n; ++j) {
        for (let i = 0; i < n; ++i) {
          const x = ((i + 0.5) / n * 2 - 1) * radius;
          const y = ((j + 0.5) / n * 2 - 1) * radius;
          if (x * x + y * y <= radius * radius) pts.push([x, y]);
        }
      }
    } else {
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < count; ++i) {
        const r = Math.sqrt((i + 0.5) / count) * radius;
        const th = i * golden;
        pts.push([r * Math.cos(th), r * Math.sin(th)]);
      }
    }
    return pts.length ? pts : [[0, 0]];
  }

  /* ---- non-paraxial thin-lens helpers (distortion mode) ---- */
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
    if (!d) return null;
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
      hParMax, radialErr, apparent, fnum: d.f / d.diameter,
    };
  }

  LL.optics = {
    makeDefaultImage, prepareImageData, prepareDefaultImage, sampleSourceAt, sampleSource,
    effectiveFocal, computeOptics, pupilSamples, distObjectRadius, distOptics, DEG,
  };
})();
