/* Shared eye-chart scene used by both accommodation and binocular modes.
 *
 * Canonical coordinates are eye-centric:
 *   x = u * s, y = v * s, z = -s
 * where s is the distance from the eye in mm and (u, v) are tan visual angles.
 * Every target's physical size is proportional to s, so all of them subtend
 * the same angle at the eye; only defocus changes with depth.
 *
 * The canonical z sign matches the binocular renderer. The accommodation
 * renderer applies scale.z = -1 and translation z = -D to map s onto s - D.
 */
(() => {
  'use strict';
  const LL = window.LL;
  if (!LL) return;

  const CHART_DISTANCES = [300, 600, 900, 1200, 1500, 1800, 2000];
  const CHART_HALF_TAN = 0.11;
  const CHART_ASPECT = 640 / 512;
  // 3x3 visual-angle grid: top/middle/bottom rows, with the centre slot used
  // by the farthest chart. All slots fit inside the default FOV of both modes.
  const CHART_SLOTS = [
    { u: -0.30, v: 0.22 }, { u: 0.00, v: 0.22 }, { u: 0.30, v: 0.22 },
    { u: -0.30, v: -0.22 }, { u: 0.00, v: -0.22 }, { u: 0.30, v: -0.22 },
    { u: 0.00, v: 0.00 },
  ];

  // Same three solids as the old demo, spread across the full depth range.
  // Their size is normalised to 900 mm so apparent angular size stays fixed.
  const GEOMETRY_DEFS = [
    { id: 'knot', kind: 'knot', distance: 750, u: -0.30, v: 0.00,
      color: 0xef8b55, topWidth: 96, baseRadius: 48 },
    { id: 'sphere', kind: 'sphere', distance: 1250, u: 0.30, v: 0.00,
      color: 0x47c994, topWidth: 120, baseRadius: 60 },
    { id: 'bar', kind: 'bar', distance: 1750, u: 0.15, v: -0.31,
      color: 0xe05252, topWidth: 22, baseHeight: 90 },
  ];

  const ITEMS = CHART_DISTANCES.map((s, i) => {
    const slot = CHART_SLOTS[i];
    const width = 2 * CHART_HALF_TAN * s;
    return {
      id: `chart${s}`, kind: 'chart', distance: s,
      u: slot.u, v: slot.v, width, height: width * CHART_ASPECT,
    };
  }).concat(GEOMETRY_DEFS.map((g) => ({
    id: g.id, kind: g.kind, distance: g.distance,
    u: g.u, v: g.v, width: g.topWidth * g.distance / 900,
    height: g.topWidth * g.distance / 900,
  })));

  const maxDistance = Math.max.apply(null, ITEMS.map((it) => it.distance));
  const minDistance = Math.min.apply(null, ITEMS.map((it) => it.distance));
  const centerDistance = (minDistance + maxDistance) / 2;

  function build() {
    const group = new THREE.Group();
    const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
      color, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide, ...opts,
    });

    ITEMS.filter((it) => it.kind === 'chart').forEach((it) => {
      const chart = new THREE.Mesh(
        new THREE.PlaneGeometry(it.width, it.height),
        new THREE.MeshBasicMaterial({
          map: LL.gfx.makeEyeChartTexture(it.distance), side: THREE.DoubleSide,
        })
      );
      chart.position.set(it.u * it.distance, it.v * it.distance, -it.distance);
      chart.userData.sceneItem = it.id;
      group.add(chart);
    });

    GEOMETRY_DEFS.forEach((g) => {
      let mesh;
      if (g.kind === 'knot') {
        mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(g.baseRadius, 13, 128, 16),
          mat(g.color));
      } else if (g.kind === 'sphere') {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(g.baseRadius, 24, 16),
          new THREE.MeshBasicMaterial({
            color: g.color, wireframe: true, side: THREE.DoubleSide,
          }));
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(22, g.baseHeight, 22), mat(g.color));
        mesh.rotation.z = 18 * Math.PI / 180;
      }
      mesh.scale.setScalar(g.distance / 900);
      mesh.position.set(g.u * g.distance, g.v * g.distance, -g.distance);
      mesh.userData.sceneItem = g.id;
      group.add(mesh);
    });

    // Faint rail joining chart bottoms makes the depth corridor readable in
    // the 3D placement view without hiding any optotype.
    const railPoints = ITEMS.filter((it) => it.kind === 'chart').map((it) =>
      new THREE.Vector3(it.u * it.distance, it.v * it.distance - it.height / 2 - 18, -it.distance));
    group.add(LL.gfx.makeLine(railPoints, 0x7f96b5, true));

    group.traverse((o) => { o.frustumCulled = false; });
    return group;
  }

  function depthRange(offset = 0, scale = 1) {
    const lo = minDistance * scale + offset;
    const hi = maxDistance * scale + offset;
    return { min: lo, max: hi, center: (lo + hi) / 2 };
  }

  // Footprints in the binocular top view: world X/Z after the scene's global
  // translation (tz) and uniform scale.
  function footprints(offset = 0, scale = 1, tx = 0) {
    return ITEMS.map((it) => ({
      id: it.id,
      kind: it.kind,
      distance: it.distance * scale + offset,
      x: it.u * it.distance * scale + tx,
      width: it.width * scale,
      height: it.height * scale,
    }));
  }

  LL.scene = {
    CHART_DISTANCES, CHART_SLOTS, GEOMETRY_DEFS, items: ITEMS,
    minDistance, maxDistance, centerDistance,
    build, depthRange, footprints,
    note: '7 张 Tumbling E 视力表（300–2000 mm，每 30 cm）+ 3 个几何体（750 / 1250 / 1750 mm）。所有目标按视角等大排布，远处面板物理尺寸更大，因此只看得到离焦差异。',
  };
})();
