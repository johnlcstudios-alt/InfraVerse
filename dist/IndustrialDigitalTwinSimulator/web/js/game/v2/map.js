/* ============================================================
   TWIN OPS v2 — operations map
   ------------------------------------------------------------
   The strategy-layer site: a dark command-map plane with the
   five district command pads the REAL twin worlds (twinhost)
   are mounted on, glowing status beacons, connection spines
   (power + water) between districts, and pickable hit-discs.
   The twins themselves are built by their own code — this file
   only provides the dashboard dressing around them.
   ============================================================ */
import * as THREE from 'three';

export const PLOTS = {
  water:    { x: -52, z: -44, yaw: 0.2 },
  solar:    { x: 54,  z: -44, yaw: 0 },
  conveyor: { x: 56,  z: 12,  yaw: -Math.PI / 2 + 0.35 },
  cold:     { x: -54, z: 12,  yaw: 0 },
  parking:  { x: 2,   z: 60,  yaw: 0 },
};

export const SERVICE_POINTS = {
  water:    { terminal: [0, 11],    repair: [-5.8, 2.4] },
  solar:    { terminal: [0, 13],    repair: [-10, -2] },
  conveyor: { terminal: [0, 9],     repair: [8.6, 2.2] },
  cold:     { terminal: [0, 10],    repair: [2.5, 0.8] },
  parking:  { terminal: [3, -8.6],  repair: [-11.4, -4.4] },
};

const C = {
  plane: 0x0a1119, grid: 0x1c2c38, gridStrong: 0x274051,
  asphalt: 0x141c24, pad: 0x101b24, padEdge: 0x33505f,
  steel: 0x3d4f5c, concrete: 0x2b3742,
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color, roughness: opts.rough ?? 0.9, metalness: opts.metal ?? 0.05,
    ...(opts.emissive ? { emissive: opts.emissive, emissiveIntensity: opts.ei ?? 1 } : {}),
    transparent: !!opts.opacity, opacity: opts.opacity ?? 1,
  });
}

function labelSprite(title, sub, accent) {
  const cnv = document.createElement('canvas');
  cnv.width = 512; cnv.height = 144;
  const tex = new THREE.CanvasTexture(cnv);
  const draw = (t, s, col) => {
    const ctx = cnv.getContext('2d');
    ctx.clearRect(0, 0, 512, 144);
    ctx.fillStyle = 'rgba(6,13,20,.78)';
    ctx.fillRect(6, 6, 500, 132);
    ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.strokeRect(6, 6, 500, 132);
    ctx.fillStyle = col; ctx.font = '800 44px "Segoe UI", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(t, 256, 48);
    ctx.fillStyle = '#aebfce'; ctx.font = '600 30px "Segoe UI", sans-serif';
    ctx.fillText(s, 256, 104);
    tex.needsUpdate = true;
  };
  draw(title, sub, accent);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(9, 2.53, 1);
  return { sprite, draw };
}

/* ============================================================ */
export function buildOpsMap(scene) {
  const group = new THREE.Group();
  group.name = 'ops-map';
  scene.add(group);

  /* terrain + strategy grid */
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), mat(C.plane, { rough: 1 }));
  plane.rotation.x = -Math.PI / 2; plane.position.y = -0.04; plane.receiveShadow = true;
  group.add(plane);
  const grid = new THREE.GridHelper(260, 52, C.gridStrong, C.grid);
  grid.position.y = -0.02;
  grid.material.transparent = true; grid.material.opacity = 0.5;
  group.add(grid);

  /* connecting roads (dark strips) */
  function road(x, z, w, d) {
    const r = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(C.asphalt, { rough: 0.95 }));
    r.rotation.x = -Math.PI / 2; r.position.set(x, 0.005, z); r.receiveShadow = true;
    group.add(r);
  }
  road(0, 4, 7, 150);
  road(-6, -20, 140, 7);
  road(-6, 36, 140, 7);
  road(-52, -8, 7, 44);
  road(56, -32, 7, 22);

  /* district command pads + beacons + labels + pick discs */
  const pads = {};
  for (const [id, plot] of Object.entries(PLOTS)) {
    const g = new THREE.Group();
    g.position.set(plot.x, 0, plot.z);
    g.rotation.y = plot.yaw;

    const pad = new THREE.Mesh(new THREE.CircleGeometry(15, 48), mat(C.pad, { rough: 0.85 }));
    pad.rotation.x = -Math.PI / 2; pad.position.y = 0.02; pad.receiveShadow = true;
    g.add(pad);

    const ringMat = new THREE.MeshBasicMaterial({ color: 0x33505f, transparent: true, opacity: 0.95 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(14.3, 15, 64), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.035;
    g.add(ring);

    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x3ce58b, transparent: true, opacity: 0.85 });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 7, 12, 1, true), beaconMat);
    beacon.position.set(0, 3.5, 0);
    g.add(beacon);

    const label = labelSprite(id === 'water' ? 'H2O-02 · WATER' : id === 'solar' ? 'SOL-05 · SOLAR' : id === 'conveyor' ? 'CVY-03 · LINE' : id === 'cold' ? 'CLD-04 · COLD' : 'PKG-01 · YARD', 'DISTRICT COMMAND', '#46a9ff');
    label.sprite.position.set(0, 9.2, 0);
    g.add(label.sprite);

    // invisible pick disc (raycast target for selection)
    const hit = new THREE.Mesh(
      new THREE.CircleGeometry(15.5, 24),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.rotation.x = -Math.PI / 2; hit.position.y = 0.05;
    hit.userData.districtId = id;
    g.add(hit);

    scene.add(g);
    pads[id] = { group: g, pad, ring, ringMat, beacon, beaconMat, label, hit, plot };
  }

  /* connection spines — power (solar → command → every district) and
     water main (tower → cold / line): the "functioning as one" layer */
  const links = [];
  function link(a, b, color, y = 0.06, radius = 0.09) {
    const A = new THREE.Vector3(a.x, y, a.z);
    const B = new THREE.Vector3(b.x, y, b.z);
    const mid = A.clone().lerp(B, 0.5); mid.y = y + 0.55;
    const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, radius, 6, false),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4 }),
    );
    group.add(tube);
    links.push(tube);
    return tube;
  }
  const cmd = { x: 0, z: -12 };
  link(PLOTS.solar, cmd, 0xa98bff);                    // power spine
  link(cmd, PLOTS.water, 0xa98bff);
  link(cmd, PLOTS.conveyor, 0xa98bff);
  link(cmd, PLOTS.parking, 0xa98bff);
  link(PLOTS.water, PLOTS.cold, 0x46a9ff, 0.09, 0.11); // water main
  link(PLOTS.water, PLOTS.conveyor, 0x46a9ff, 0.09, 0.11);

  /* central command post */
  const cmdGroup = new THREE.Group();
  const cm = (w, h, d, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, { rough: 0.7, metal: 0.25 }));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
    return m;
  };
  cmdGroup.add(cm(11, 0.4, 9, C.concrete, 0, 0.2, 0));
  cmdGroup.add(cm(9, 3.6, 7, C.panel ?? 0x24313b, 0, 2.1, 0));
  cmdGroup.add(cm(9.6, 0.4, 7.6, C.steel, 0, 4.1, 0));
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 4.4, 8), mat(0x5f7b8c, { metal: 0.5 }));
  antenna.position.set(3.4, 6.3, 2.4); cmdGroup.add(antenna);
  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.7, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x9fb4c4, { metal: 0.4 }));
  dish.position.set(3.4, 8.4, 2.4); dish.rotation.x = Math.PI / 1.6; cmdGroup.add(dish);
  const dishLight = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0x36e2c2 }));
  dishLight.position.set(3.4, 8.15, 2.62); cmdGroup.add(dishLight);
  cmdGroup.position.set(0, 0, -12);
  group.add(cmdGroup);

  /* site edge glow */
  const edge = new THREE.Mesh(
    new THREE.RingGeometry(118, 119.4, 96),
    new THREE.MeshBasicMaterial({ color: 0x1f3d4d, transparent: true, opacity: 0.7 }),
  );
  edge.rotation.x = -Math.PI / 2; edge.position.y = 0.03;
  group.add(edge);

  return { group, pads, links, cmdGroup };
}
