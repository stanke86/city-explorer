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

// Collects triangles with flat normals, per-vertex colours and UVs into one mesh.
const NO_UV = [0.02, 0.02];
class Batch {
  constructor() { this.pos = []; this.nrm = []; this.col = []; this.uv = []; }
  tri(a, b, c, color, want, uvs) {
    // a, b, c are [x, y, z]. `want` is the direction the face should look.
    let [ua, ub, uc] = uvs || [NO_UV, NO_UV, NO_UV];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) { [b, c] = [c, b]; [ub, uc] = [uc, ub]; nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    const pts = [a, b, c], uvp = [ua, ub, uc];
    for (let i = 0; i < 3; i++) {
      const p = pts[i];
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx / l, ny / l, nz / l);
      this.col.push(color.r, color.g, color.b);
      this.uv.push(uvp[i][0], uvp[i][1]);
    }
  }
  quad(a, b, c, d, color, want, uvs) {
    if (uvs) { this.tri(a, b, c, color, want, [uvs[0], uvs[1], uvs[2]]); this.tri(a, c, d, color, want, [uvs[0], uvs[2], uvs[3]]); }
    else { this.tri(a, b, c, color, want); this.tri(a, c, d, color, want); }
  }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return new THREE.Mesh(g, material);
  }
}

// One window per 3 m x 3 m of wall: white means "keep the wall colour".
function windowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#e9e2d6'; x.fillRect(16, 12, 32, 38);       // frame shadow
  x.fillStyle = '#7f98ad'; x.fillRect(19, 15, 26, 32);       // glass
  x.fillStyle = '#a9c0d1'; x.fillRect(19, 15, 26, 9);        // sky reflection
  x.fillStyle = '#f7f3ea'; x.fillRect(31, 15, 2, 32);        // mullion
  x.fillStyle = '#cfc6b6'; x.fillRect(15, 47, 34, 4);        // sill
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const UP = [0, 1, 0];
const tmpColor = new THREE.Color();
function col(hex, jitter = 0, r = Math.random) {
  const c = new THREE.Color(hex);
  if (jitter) c.offsetHSL(0, 0, (r() - 0.5) * jitter);
  return c;
}

function isHouse(b, area) {
  return ['house', 'detached', 'semidetached_house', 'bungalow', 'farm', 'villa'].includes(b.k) || (b.h <= 8 && area < 160);
}

// Geometry is grouped into square chunks so the renderer can skip what's off screen.
const CHUNK = 400;
class Chunks {
  constructor() { this.map = new Map(); }
  get(x, z) {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let b = this.map.get(k);
    if (!b) this.map.set(k, (b = new Batch()));
    return b;
  }
  addTo(scene, material, { cast = false } = {}) {
    for (const b of this.map.values()) {
      if (!b.pos.length) continue;
      const m = b.mesh(material);
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
    }
  }
}

function paintGround(map, terrain, rand, maxTex) {
  const max = Math.min(4096, maxTex || 4096);
  const { c, ctx, toPx, scale } = terrain.canvas(max);
  ctx.fillStyle = '#c5d79c';
  ctx.fillRect(0, 0, c.width, c.height);
  // gentle speckle so large fields don't look like plastic
  for (let i = 0; i < 60000; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,230,0.08)' : 'rgba(90,110,60,0.07)';
    const r = 1 + rand() * 3;
    ctx.fillRect(rand() * c.width, rand() * c.height, r, r);
  }
  const areas = [...map.areas].sort((a, b) => (AREA_LAYER[a.k] ?? 0) - (AREA_LAYER[b.k] ?? 0));
  for (const a of areas) {
    const poly = openRing(a.p);
    if (poly.length < 3) continue;
    ctx.beginPath();
    poly.forEach(([x, z], i) => { const [px, py] = toPx(x, z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath();
    ctx.fillStyle = AREA_COLORS[a.k] || '#cfd8b0';
    ctx.fill();
    if (['pitch', 'track', 'sport', 'play'].includes(a.k)) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(1, 0.6 * scale);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function buildWorld(map, scene, terrain, maxTex) {
  const rand = rng(42);
  const H = (x, z) => terrain.height(x, z);
  const result = { buildingGrid: new Grid(40), roadGrid: new Grid(40), streetLabels: [], landmarks: [] };

  // ---- Ground: terrain mesh with painted parks/fields, plus a skirt for the horizon ----
  scene.add(terrain.mesh(paintGround(map, terrain, rand, maxTex)));
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000), new THREE.MeshLambertMaterial({ color: '#c5d79c' }));
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.y = -2;
  scene.add(skirt);

  // ---- Tree spots from parks and forests ----
  const treeSpots = [];
  for (const a of map.areas) {
    const density = { forest: 70, park: 260, scrub: 160, cemetery: 220, garden: 300, grass: 900 }[a.k];
    if (!density) continue;
    const poly = openRing(a.p);
    if (poly.length < 3) continue;
    const bb = bbox(poly);
    const count = Math.min(4000, Math.abs(signedArea(poly)) / density);
    for (let i = 0; i < count * 1.6 && i < 8000; i++) {
      const x = bb.minX + rand() * (bb.maxX - bb.minX), z = bb.minZ + rand() * (bb.maxZ - bb.minZ);
      if (pointInPoly(x, z, poly)) treeSpots.push([x, z, a.k]);
    }
  }

  // ---- Roads, draped over the terrain ---------------------------------------------
  const roadChunks = new Chunks();
  const order = (t) => (['footway', 'path', 'cycleway', 'steps', 'track'].includes(t) ? 0 : t === 'service' ? 1 : 2);
  const roads = [...map.roads].filter((r) => !r.tunnel).sort((a, b) => order(a.t) - order(b.t));
  const SIDEWALK = col('#ddd6c9'), CURB = col('#bdb5a8'), LINE = col('#f5f1e6');
  const lamps = [];
  for (const r of roads) {
    let dashPhase = 0, lampAcc = 20;
    const lift = 0.12 + order(r.t) * 0.04;
    const c = col(ROAD_COLORS[r.t.replace('_link', '')] || '#c8bdb0');
    const hw = r.w / 2, p = r.p;
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * hw, nz = (dx / l) * hw;
      const batch = roadChunks.get(ax, az);
      const n = Math.max(1, Math.ceil(l / 5));
      for (let s = 0; s < n; s++) {
        const t0 = s / n, t1 = (s + 1) / n;
        const x0 = ax + dx * t0, z0 = az + dz * t0, x1 = ax + dx * t1, z1 = az + dz * t1;
        const v = (x, z) => [x, H(x, z) + lift, z];
        batch.quad(v(x0 + nx, z0 + nz), v(x1 + nx, z1 + nz), v(x1 - nx, z1 - nz), v(x0 - nx, z0 - nz), c, UP);
      }
      if (r.w >= 6.5 && !['pedestrian', 'footway', 'path', 'track', 'steps', 'cycleway'].includes(r.t)) {
        // sidewalks on both sides, a little raised
        const sw = 1.8, ux = -dz / l, uz = dx / l;
        for (const side of [1, -1]) {
          for (let s = 0; s < n; s++) {
            const t0 = s / n, t1 = (s + 1) / n;
            const x0 = ax + dx * t0, z0 = az + dz * t0, x1 = ax + dx * t1, z1 = az + dz * t1;
            const o1 = side * hw, o2 = side * (hw + sw);
            const v = (x, z, up) => [x, H(x, z) + lift + up, z];
            batch.quad(v(x0 + ux * o1, z0 + uz * o1, 0.18), v(x1 + ux * o1, z1 + uz * o1, 0.18), v(x1 + ux * o2, z1 + uz * o2, 0.18), v(x0 + ux * o2, z0 + uz * o2, 0.18), SIDEWALK, UP);
            batch.quad(v(x0 + ux * o1, z0 + uz * o1, 0), v(x1 + ux * o1, z1 + uz * o1, 0), v(x1 + ux * o1, z1 + uz * o1, 0.18), v(x0 + ux * o1, z0 + uz * o1, 0.18), CURB, [ux * -side, 0, uz * -side]);
          }
        }
        if (['primary', 'secondary', 'tertiary', 'trunk'].includes(r.t)) {
          // dashed centre line
          const dw = 0.09, ux = -dz / l * dw, uz = dx / l * dw;
          for (let d0 = (dashPhase % 6); d0 < l; d0 += 6) {
            const d1 = Math.min(l, d0 + 3);
            const x0 = ax + dx / l * d0, z0 = az + dz / l * d0, x1 = ax + dx / l * d1, z1 = az + dz / l * d1;
            const v = (x, z) => [x, H(x, z) + lift + 0.03, z];
            batch.quad(v(x0 + ux, z0 + uz), v(x1 + ux, z1 + uz), v(x1 - ux, z1 - uz), v(x0 - ux, z0 - uz), LINE, UP);
          }
          dashPhase = (dashPhase + l) % 6;
        }
        // street lamps every ~40 m, alternating sides
        for (lampAcc += l; lampAcc > 40; lampAcc -= 40) {
          const t = 1 - (lampAcc - 40) / l;
          const side = (lamps.length % 2 ? 1 : -1) * (hw + 1.2);
          const lx = ax + dx * t + (-dz / l) * side, lz = az + dz * t + (dx / l) * side;
          lamps.push([lx, H(lx, lz), lz, Math.atan2(dz / l * -Math.sign(side), -dx / l * -Math.sign(side))]);
        }
      }
      if (i > 0) { // round joint
        const seg = 8, y = H(ax, az) + lift;
        for (let s = 0; s < seg; s++) {
          const a0 = (s / seg) * Math.PI * 2, a1 = ((s + 1) / seg) * Math.PI * 2;
          const px = (a) => ax + Math.cos(a) * hw, pz = (a) => az + Math.sin(a) * hw;
          batch.tri([ax, y, az], [px(a0), H(px(a0), pz(a0)) + lift, pz(a0)], [px(a1), H(px(a1), pz(a1)) + lift, pz(a1)], c, UP);
        }
      }
    }
    for (let i = 0; i < p.length - 1; i++) {
      const seg = { road: r, a: p[i], b: p[i + 1] };
      result.roadGrid.insertBox(seg, bbox([p[i], p[i + 1]]));
    }
  }
  roadChunks.addTo(scene, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));

  // ---- Buildings -----------------------------------------------------------------
  const bChunks = new Chunks();
  for (const b of map.buildings) {
    const poly = openRing(b.p);
    if (poly.length < 3) continue;
    const area = Math.abs(signedArea(poly));
    if (area < 6) continue;
    const h = Math.max(3, b.h);
    let base = Infinity, top = -Infinity;
    for (const [x, z] of poly) { const y = H(x, z); base = Math.min(base, y); top = Math.max(top, y); }
    const foot = base - 2;          // sunk into the slope so nothing floats
    const y0 = top, y1 = top + h;   // floors start at the uphill side
    const wall = col(WALLS[Math.floor(rand() * WALLS.length)], 0.04, rand);
    const house = isHouse(b, area);
    const roofCol = col(house ? ROOF_TILE[Math.floor(rand() * ROOF_TILE.length)] : ROOF_FLAT[Math.floor(rand() * ROOF_FLAT.length)], 0.05, rand);
    const plinth = wall.clone().multiplyScalar(0.8);
    let cx = 0, cz = 0;
    for (const [x, z] of poly) { cx += x; cz += z; }
    cx /= poly.length; cz /= poly.length;
    const batch = bChunks.get(cx, cz);

    const [p0, p1] = [poly[0], poly[1]];
    const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
    const ex = p1[0] - p0[0], ez = p1[1] - p0[1], el = Math.hypot(ex, ez) || 1;
    const flip = pointInPoly(mx + (ez / el) * 0.05, mz - (ex / el) * 0.05, poly) ? -1 : 1;

    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
      const out = [flip * dz / l, 0, -flip * dx / l];
      batch.quad([ax, foot, az], [bx, foot, bz], [bx, y0 + 0.8, bz], [ax, y0 + 0.8, az], plinth, out);
      const cols = l > 2.5 ? Math.max(1, Math.round(l / 3.2)) : 0;
      const floors = Math.max(1, Math.round((h - 0.8) / 3));
      const uvs = cols ? [[0, 0], [cols, 0], [cols, floors], [0, floors]] : null;
      batch.quad([ax, y0 + 0.8, az], [bx, y0 + 0.8, bz], [bx, y1, bz], [ax, y1, az], wall, out, uvs);
    }
    if (house && poly.length <= 10) {
      const apex = [cx, y1 + Math.min(3.2, Math.sqrt(area) * 0.35), cz];
      for (let i = 0; i < poly.length; i++) {
        const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
        batch.tri([ax, y1, az], [bx, y1, bz], apex, roofCol, [((ax + bx) / 2 - cx), 2, ((az + bz) / 2 - cz)]);
      }
    } else {
      try {
        const tris = THREE.ShapeUtils.triangulateShape(poly.map(([x, z]) => new THREE.Vector2(x, z)), []);
        for (const [i, j, k] of tris) batch.tri([poly[i][0], y1, poly[i][1]], [poly[j][0], y1, poly[j][1]], [poly[k][0], y1, poly[k][1]], roofCol, UP);
      } catch { /* bad ring */ }
    }

    const bb = bbox(poly);
    result.buildingGrid.insertBox({ poly, bb }, bb);
    if (b.n) result.landmarks.push({ n: b.n, x: cx, z: cz, y: y1 + 4, c: 'building' });
  }
  bChunks.addTo(scene, new THREE.MeshLambertMaterial({ vertexColors: true, map: windowTexture() }), { cast: true });

  addLamps(scene, lamps);

  // ---- Trees ---------------------------------------------------------------------
  addTrees(scene, treeSpots, result.buildingGrid, rand, H);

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
          if (!spots.some(([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 < 140 ** 2)) spots.push([x, z]);
          next += 60;
        }
        acc += l;
      }
    }
    const major = !['footway', 'path', 'service', 'steps'].includes(list[0].t);
    for (const [x, z] of spots) result.streetLabels.push({ n: name, x, z, y: H(x, z), major });
  }

  return result;
}

function addTrees(scene, spots, buildingGrid, rand, H) {
  const ok = spots.filter(([x, z]) => {
    for (const b of buildingGrid.query(x, z, 3)) if (pointInPoly(x, z, b.poly)) return false;
    return true;
  });
  const round = ok.filter((_, i) => i % 3 !== 0);
  const cone = ok.filter((_, i) => i % 3 === 0);

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 2.5, 5).translate(0, 0.75, 0);
  const blobGeo = new THREE.IcosahedronGeometry(2.1, 0).translate(0, 3.6, 0);
  const coneGeo = new THREE.ConeGeometry(1.8, 5, 6).translate(0, 4, 0);
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#8a6a4f' });
  const leafMat = new THREE.MeshLambertMaterial({ flatShading: true });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, ok.length);
  const blobs = new THREE.InstancedMesh(blobGeo, leafMat, round.length);
  const cones = new THREE.InstancedMesh(coneGeo, leafMat, cone.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const greens = ['#7fae63', '#8fbb6a', '#6fa05c', '#9cc376', '#a7c47a'];
  const yAxis = new THREE.Vector3(0, 1, 0);
  let ti = 0;
  const place = (list, mesh) => list.forEach(([x, z], i) => {
    const k = 0.75 + rand() * 0.6;
    q.setFromAxisAngle(yAxis, rand() * Math.PI * 2);
    m.compose(p.set(x, H(x, z) - 0.5, z), q, s.set(k, k, k));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, tmpColor.set(greens[Math.floor(rand() * greens.length)]).offsetHSL(0, 0, (rand() - 0.5) * 0.06));
    trunks.setMatrixAt(ti++, m);
  });
  place(round, blobs);
  place(cone, cones);
  for (const mesh of [trunks, blobs, cones]) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.computeBoundingSphere(); scene.add(mesh); }
}

function addLamps(scene, lamps) {
  if (!lamps.length) return;
  const pole = new THREE.CylinderGeometry(0.07, 0.1, 5, 6).translate(0, 2.5, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.08, 1.1).translate(0, 4.95, -0.5);
  const head = new THREE.BoxGeometry(0.35, 0.16, 0.6).translate(0, 4.88, -1.0);
  const dark = new THREE.MeshLambertMaterial({ color: '#59606b' });
  const glow = new THREE.MeshLambertMaterial({ color: '#fff4d6', emissive: '#ffe2a8', emissiveIntensity: 0.6 });
  const meshes = [new THREE.InstancedMesh(pole, dark, lamps.length), new THREE.InstancedMesh(arm, dark, lamps.length), new THREE.InstancedMesh(head, glow, lamps.length)];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), Y = new THREE.Vector3(0, 1, 0);
  lamps.forEach(([x, y, z, rot], i) => {
    q.setFromAxisAngle(Y, rot);
    m.compose(p.set(x, y, z), q, s);
    for (const mesh of meshes) mesh.setMatrixAt(i, m);
  });
  for (const mesh of meshes) { mesh.castShadow = true; mesh.computeBoundingSphere(); scene.add(mesh); }
}
