import * as THREE from 'three';
import { pointInPoly, signedArea, bbox, openRing, Grid, rng } from './geo.js';

// Soft, warm palette for a cozy hand-made look.
const WALLS = ['#f4e1c1', '#efd3b5', '#f6ead6', '#e8c9a9', '#f1dcc8', '#e9d8bd', '#f3d9c4', '#dfe3cf', '#ece0d0'];
const ROOF_FLAT = ['#b9aa98', '#c4b5a2', '#aa9d8e', '#bfae9a'];
const ROOF_TILE = ['#c9684a', '#b95a40', '#d07a55', '#a9553f'];

const AREA_COLORS = {
  park: '#a9c98b', play: '#c3d79a', pitch: '#8fbf6e', sport: '#b5cf94', track: '#d39a7a',
  forest: '#86ad72', scrub: '#9fbb80', grass: '#b6d197', cemetery: '#a8bf92', garden: '#bfd39b',
  farm: '#d8d6a0', water: '#8ec5d6', residential: '#cfdda6', commercial: '#dcdab6',
  industrial: '#d5d4bb', military: '#cbd6a8', campus: '#d6dfb0',
};
const AREA_LAYER = { residential: 0, commercial: 0, industrial: 0, military: 0, campus: 1, farm: 1,
  grass: 2, garden: 2, cemetery: 2, scrub: 2, forest: 3, park: 3, sport: 3, play: 4, pitch: 4, track: 4, water: 4 };

const ROAD_COLORS = {
  primary: '#978d83', secondary: '#9e948a', tertiary: '#a59b90', trunk: '#91887e',
  residential: '#b2a798', unclassified: '#b2a798', living_street: '#bbb0a2', service: '#c2b8aa',
  pedestrian: '#dccbb0', footway: '#e3cfa9', path: '#d9c49a', cycleway: '#dcc6a5', steps: '#d4bf9f', track: '#cdb88f',
};

// Collects triangles with flat normals and per-vertex colours into one mesh.
class Batch {
  constructor() { this.pos = []; this.nrm = []; this.col = []; }
  tri(a, b, c, color, want) {
    // a, b, c are [x, y, z]. `want` is the direction the face should look.
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) { [b, c] = [c, b]; nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx / l, ny / l, nz / l);
      this.col.push(color.r, color.g, color.b);
    }
  }
  quad(a, b, c, d, color, want) { this.tri(a, b, c, color, want); this.tri(a, c, d, color, want); }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return new THREE.Mesh(g, material);
  }
}

const UP = [0, 1, 0];
const tmpColor = new THREE.Color();
function col(hex, jitter = 0, r = Math.random) {
  const c = new THREE.Color(hex);
  if (jitter) c.offsetHSL(0, 0, (r() - 0.5) * jitter);
  return c;
}

function flatPoly(batch, poly, y, color) {
  const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const [i, j, k] of tris) {
    batch.tri([poly[i][0], y, poly[i][1]], [poly[j][0], y, poly[j][1]], [poly[k][0], y, poly[k][1]], color, UP);
  }
}

function isHouse(b, area) {
  return ['house', 'detached', 'semidetached_house', 'bungalow', 'farm', 'villa'].includes(b.k) || (b.h <= 8 && area < 160);
}

export function buildWorld(map, scene) {
  const rand = rng(42);
  const result = { buildingGrid: new Grid(40), roadGrid: new Grid(40), streetLabels: [], landmarks: [] };

  // ---- Ground -------------------------------------------------------------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000),
    new THREE.MeshLambertMaterial({ color: '#c5d79c' }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- Areas (parks, forests, fields...) ---------------------------------
  const areaBatch = new Batch();
  const treeSpots = [];
  const areas = [...map.areas].sort((a, b) => (AREA_LAYER[a.k] ?? 0) - (AREA_LAYER[b.k] ?? 0));
  for (const a of areas) {
    const poly = openRing(a.p);
    if (poly.length < 3) continue;
    const y = 0.02 + (AREA_LAYER[a.k] ?? 0) * 0.012;
    try { flatPoly(areaBatch, poly, y, col(AREA_COLORS[a.k] || '#cfd8b0', 0.03, rand)); } catch { /* bad ring */ }
    const density = { forest: 70, park: 260, scrub: 160, cemetery: 220, garden: 300, grass: 900 }[a.k];
    if (density) {
      const bb = bbox(poly);
      const count = Math.min(4000, Math.abs(signedArea(poly)) / density);
      for (let i = 0; i < count * 1.6 && i < 8000; i++) {
        const x = bb.minX + rand() * (bb.maxX - bb.minX), z = bb.minZ + rand() * (bb.maxZ - bb.minZ);
        if (pointInPoly(x, z, poly)) treeSpots.push([x, z, a.k]);
      }
    }
  }
  const areaMesh = areaBatch.mesh(new THREE.MeshLambertMaterial({ vertexColors: true }));
  areaMesh.receiveShadow = true;
  scene.add(areaMesh);

  // ---- Roads ---------------------------------------------------------------
  const roadBatch = new Batch();
  const order = (t) => (['footway', 'path', 'cycleway', 'steps', 'track'].includes(t) ? 0 : t === 'service' ? 1 : 2);
  const roads = [...map.roads].filter((r) => !r.tunnel).sort((a, b) => order(a.t) - order(b.t));
  for (const r of roads) {
    const y = 0.09 + order(r.t) * 0.02;
    const c = col(ROAD_COLORS[r.t.replace('_link', '')] || '#c8bdb0');
    const hw = r.w / 2, p = r.p;
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * hw, nz = (dx / l) * hw;
      roadBatch.quad([ax + nx, y, az + nz], [bx + nx, y, bz + nz], [bx - nx, y, bz - nz], [ax - nx, y, az - nz], c, UP);
      // round-ish joint so corners don't show gaps
      if (i > 0) {
        const seg = 6;
        for (let s = 0; s < seg; s++) {
          const t0 = (s / seg) * Math.PI * 2, t1 = ((s + 1) / seg) * Math.PI * 2;
          roadBatch.tri([ax, y, az], [ax + Math.cos(t0) * hw, y, az + Math.sin(t0) * hw], [ax + Math.cos(t1) * hw, y, az + Math.sin(t1) * hw], c, UP);
        }
      }
    }
    // Index segments for the "which street am I on" lookup.
    for (let i = 0; i < p.length - 1; i++) {
      const seg = { road: r, a: p[i], b: p[i + 1] };
      result.roadGrid.insertBox(seg, bbox([p[i], p[i + 1]]));
    }
  }
  const roadMesh = roadBatch.mesh(new THREE.MeshLambertMaterial({ vertexColors: true }));
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);

  // ---- Buildings ----------------------------------------------------------------
  const bBatch = new Batch();
  for (const b of map.buildings) {
    let poly = openRing(b.p);
    if (poly.length < 3) continue;
    const area = Math.abs(signedArea(poly));
    if (area < 6) continue;
    const h = Math.max(3, b.h);
    const wall = col(WALLS[Math.floor(rand() * WALLS.length)], 0.04, rand);
    const house = isHouse(b, area);
    const roofCol = col(house ? ROOF_TILE[Math.floor(rand() * ROOF_TILE.length)] : ROOF_FLAT[Math.floor(rand() * ROOF_FLAT.length)], 0.05, rand);
    const base = wall.clone().multiplyScalar(0.82); // darker plinth

    // Work out which way is "outside" for this ring.
    const [p0, p1] = [poly[0], poly[1]];
    const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
    const ex = p1[0] - p0[0], ez = p1[1] - p0[1], el = Math.hypot(ex, ez) || 1;
    let flip = pointInPoly(mx + (ez / el) * 0.05, mz - (ex / el) * 0.05, poly) ? -1 : 1;

    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
      const out = [flip * dz / l, 0, -flip * dx / l];
      bBatch.quad([ax, 0, az], [bx, 0, bz], [bx, 0.8, bz], [ax, 0.8, az], base, out);
      bBatch.quad([ax, 0.8, az], [bx, 0.8, bz], [bx, h, bz], [ax, h, az], wall, out);
    }

    if (house && poly.length <= 10) {
      // simple hip roof: every edge slopes up to the centre
      let cx = 0, cz = 0;
      for (const [x, z] of poly) { cx += x; cz += z; }
      cx /= poly.length; cz /= poly.length;
      const apex = [cx, h + Math.min(3.2, Math.sqrt(area) * 0.35), cz];
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
        bBatch.tri([ax, h, az], [bx, h, bz], apex, roofCol, [((ax + bx) / 2 - cx), 2, ((az + bz) / 2 - cz)]);
      }
    } else {
      try { flatPoly(bBatch, poly, h, roofCol); } catch { /* bad ring */ }
    }

    const bb = bbox(poly);
    result.buildingGrid.insertBox({ poly, bb }, bb);
    if (b.n) {
      let cx = 0, cz = 0;
      for (const [x, z] of poly) { cx += x; cz += z; }
      result.landmarks.push({ n: b.n, x: cx / poly.length, z: cz / poly.length, y: h + 4, c: 'building' });
    }
  }
  const bMesh = bBatch.mesh(new THREE.MeshLambertMaterial({ vertexColors: true }));
  bMesh.castShadow = true;
  bMesh.receiveShadow = true;
  scene.add(bMesh);

  // ---- Trees (instanced, two shapes) -----------------------------------------
  addTrees(scene, treeSpots, result.buildingGrid, rand);

  // ---- Street label anchors ------------------------------------------------------
  const byName = new Map();
  for (const r of map.roads) if (r.n) (byName.get(r.n) || byName.set(r.n, []).get(r.n)).push(r);
  for (const [name, list] of byName) {
    const spots = [];
    for (const r of list) {
      let acc = 0, next = 25;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, az] = r.p[i], [bx, bz] = r.p[i + 1];
        const l = Math.hypot(bx - ax, bz - az);
        while (acc + l >= next) {
          const t = (next - acc) / l;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          if (!spots.some(([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 < 140 ** 2)) spots.push([x, z, Math.atan2(bx - ax, bz - az)]);
          next += 60;
        }
        acc += l;
      }
    }
    for (const [x, z, ang] of spots) result.streetLabels.push({ n: name, x, z, ang, major: !['footway', 'path', 'service', 'steps'].includes(list[0].t) });
  }

  return result;
}

function addTrees(scene, spots, buildingGrid, rand) {
  const ok = spots.filter(([x, z]) => {
    for (const b of buildingGrid.query(x, z, 3)) if (pointInPoly(x, z, b.poly)) return false;
    return true;
  });
  const round = ok.filter((_, i) => i % 3 !== 0);
  const cone = ok.filter((_, i) => i % 3 === 0);

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 2, 5).translate(0, 1, 0);
  const blobGeo = new THREE.IcosahedronGeometry(2.1, 0).translate(0, 3.6, 0);
  const coneGeo = new THREE.ConeGeometry(1.8, 5, 6).translate(0, 4, 0);
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#8a6a4f' });
  const leafMat = new THREE.MeshLambertMaterial({ flatShading: true });

  const total = ok.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, total);
  const blobs = new THREE.InstancedMesh(blobGeo, leafMat, round.length);
  const cones = new THREE.InstancedMesh(coneGeo, leafMat, cone.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const greens = ['#7fae63', '#8fbb6a', '#6fa05c', '#9cc376', '#a7c47a'];
  let ti = 0;
  const place = (list, mesh) => list.forEach(([x, z], i) => {
    const k = 0.75 + rand() * 0.6;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI * 2);
    m.compose(p.set(x, 0, z), q, s.set(k, k, k));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, tmpColor.set(greens[Math.floor(rand() * greens.length)]).offsetHSL(0, 0, (rand() - 0.5) * 0.06));
    trunks.setMatrixAt(ti++, m);
  });
  place(round, blobs);
  place(cone, cones);
  for (const mesh of [trunks, blobs, cones]) { mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); }
}
