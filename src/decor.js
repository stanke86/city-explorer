import * as THREE from 'three';
import { pointInPoly, segDist2, rng } from './geo.js';

// Grass tufts, flowers and little bushes scattered around the player.
// They're generated per 32 m cell as you move, and swayed by a tiny wind shader.

const CELL = 32, RADIUS = 3; // 7 x 7 cells around you
const PER_CELL = 260;
const MAX = PER_CELL * (RADIUS * 2 + 1) ** 2;

function tuftGeometry() {
  // three crossed blades, each a thin triangle
  const pos = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const cx = Math.cos(a) * 0.14, cz = Math.sin(a) * 0.14;
    const lean = (k - 1) * 0.08;
    pos.push(-cx, 0, -cz, cx, 0, cz, lean, 0.45 + k * 0.08, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // light the blades as if they faced up, so they don't go dark from behind
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

function swayMaterial(params, time) {
  const m = new THREE.MeshLambertMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wpos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sway = sin(uTime * 1.7 + wpos.x * 0.15 + wpos.z * 0.11) * 0.12 + sin(uTime * 3.1 + wpos.x) * 0.03;
        transformed.x += sway * position.y;
        transformed.z += sway * 0.5 * position.y;`);
  };
  return m;
}

export function makeDecor({ scene, terrain, world, player }) {
  const time = { value: 0 };
  const grass = new THREE.InstancedMesh(tuftGeometry(), swayMaterial({ side: THREE.DoubleSide }, time), MAX);
  const flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.09, 0).translate(0, 0.5, 0), swayMaterial({ flatShading: true }, time), MAX / 6);
  const bushes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.7, 1).scale(1, 0.75, 1).translate(0, 0.35, 0), new THREE.MeshLambertMaterial({ flatShading: true }), MAX / 12);
  for (const m of [grass, flowers, bushes]) { m.setColorAt(0, new THREE.Color('#fff')); m.frustumCulled = false; m.count = 0; scene.add(m); }
  bushes.castShadow = true;
  bushes.receiveShadow = true;

  const cache = new Map(); // cell key -> list of [kind, x, y, z, scale, rot, colorIndex]
  const greens = ['#a3c477', '#b3cf86', '#97bb6c', '#bfd894'].map((c) => new THREE.Color(c));
  const petals = ['#f7d6e0', '#f2cc8f', '#ffffff', '#e5989b', '#b8c0ff'].map((c) => new THREE.Color(c));
  const bushCols = ['#6b9a4e', '#7aa85a', '#5f8c47'].map((c) => new THREE.Color(c));

  function onRoadOrBuilding(x, z) {
    for (const s of world.roadGrid.query(x, z, 10)) {
      const hw = s.road.w / 2 + (s.road.w >= 6.5 ? 2.2 : 0.4);
      if (segDist2(x, z, s.a[0], s.a[1], s.b[0], s.b[1]) < hw * hw) return true;
    }
    for (const b of world.buildingGrid.query(x, z, 1)) if (pointInPoly(x, z, b.poly)) return true;
    return false;
  }

  function cell(ix, iz) {
    const key = ix * 100003 + iz;
    let items = cache.get(key);
    if (items) return items;
    items = [];
    const r = rng((ix * 73856093) ^ (iz * 19349663));
    for (let i = 0; i < PER_CELL; i++) {
      const x = (ix + r()) * CELL, z = (iz + r()) * CELL;
      if (onRoadOrBuilding(x, z)) continue;
      const roll = r();
      const kind = roll < 0.04 ? 2 : roll < 0.2 ? 1 : 0;
      items.push([kind, x, terrain.height(x, z), z, 0.5 + r() * 0.6, r() * Math.PI * 2, Math.floor(r() * 5)]);
    }
    cache.set(key, items);
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return items;
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  let lastKey = null;

  function rebuild(cx, cz) {
    let g = 0, f = 0, b = 0;
    for (let dx = -RADIUS; dx <= RADIUS; dx++) for (let dz = -RADIUS; dz <= RADIUS; dz++) {
      for (const [kind, x, y, z, s, rot, ci] of cell(cx + dx, cz + dz)) {
        Q.setFromAxisAngle(Y, rot);
        if (kind === 2 && b < bushes.instanceMatrix.count) {
          M.compose(P.set(x, y - 0.1, z), Q, S.set(s, s, s));
          bushes.setMatrixAt(b, M); bushes.setColorAt(b, bushCols[ci % 3]); b++;
        } else {
          M.compose(P.set(x, y, z), Q, S.set(s, s, s));
          grass.setMatrixAt(g, M); grass.setColorAt(g, greens[ci % 4]); g++;
          if (kind === 1 && f < flowers.instanceMatrix.count) { flowers.setMatrixAt(f, M); flowers.setColorAt(f, petals[ci]); f++; }
        }
      }
    }
    grass.count = g; flowers.count = f; bushes.count = b;
    for (const m of [grass, flowers, bushes]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  return {
    update(dt) {
      time.value += dt;
      const p = player.obj.position;
      const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL);
      const key = cx + ',' + cz;
      if (key !== lastKey) { lastKey = key; rebuild(cx, cz); }
    },
  };
}
