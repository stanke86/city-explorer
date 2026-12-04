import * as THREE from 'three';
import { Grid, rng } from './geo.js';

// Everything that moves on its own: sky, drifting clouds (with shadows), birds, people and cars.

const N_CLOUDS = 18;
const cloudUniform = { value: Array.from({ length: N_CLOUDS }, () => new THREE.Vector4(0, 0, 1, 0)) };

// Teach a Lambert material to darken under passing clouds.
function patchForCloudShadows(mat) {
  if (mat.userData.cloudPatched) return;
  mat.userData.cloudPatched = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uClouds = cloudUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCloudXZ;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      {
        vec4 cw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cw = instanceMatrix * cw;
        #endif
        vCloudXZ = (modelMatrix * cw).xz;
      }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vCloudXZ;\nuniform vec4 uClouds[${N_CLOUDS}];`)
      .replace('#include <opaque_fragment>', `{
        float shade = 0.0;
        for (int i = 0; i < ${N_CLOUDS}; i++) {
          vec4 c = uClouds[i];
          float d = length(vCloudXZ - c.xy);
          shade = max(shade, (1.0 - smoothstep(c.z * 0.35, c.z, d)) * c.w);
        }
        outgoingLight *= 1.0 - 0.42 * shade;
      }
      #include <opaque_fragment>`);
  };
  mat.needsUpdate = true;
}

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#5d9fd8') }, mid: { value: new THREE.Color('#a8d0f0') }, bottom: { value: new THREE.Color('#e4eff2') } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
      void main(){ float h = vP.y; vec3 c = h < 0.12 ? mix(bottom, mid, smoothstep(-0.02, 0.12, h)) : mix(mid, top, smoothstep(0.12, 0.7, h));
      gl_FragColor = vec4(c, 1.0); }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3500, 32, 16), mat);
  sky.renderOrder = -1;
  return sky;
}

function makeCloud(rand) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#dfe8f0', emissiveIntensity: 0.35, flatShading: true, fog: false });
  const puffs = 5 + Math.floor(rand() * 4);
  let w = 0;
  for (let i = 0; i < puffs; i++) {
    const r = 18 + rand() * 22;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat);
    const x = (i - puffs / 2) * 24 + (rand() - 0.5) * 14;
    m.position.set(x, r * 0.35 + rand() * 8, (rand() - 0.5) * 36);
    m.scale.y = 0.6;
    g.add(m);
    w = Math.max(w, Math.abs(x) + r);
  }
  g.userData.radius = w * 0.9;
  return g;
}

// Road network as a graph so walkers and cars can turn at junctions.
function buildGraph(roads, allow) {
  const nodes = [], index = new Map();
  const id = ([x, z]) => {
    const k = `${Math.round(x * 2)},${Math.round(z * 2)}`;
    let n = index.get(k);
    if (n === undefined) { n = nodes.length; index.set(k, n); nodes.push({ x, z, next: [], w: 0 }); }
    return n;
  };
  for (const r of roads) {
    if (!allow(r)) continue;
    for (let i = 0; i < r.p.length - 1; i++) {
      const a = id(r.p[i]), b = id(r.p[i + 1]);
      if (a === b) continue;
      nodes[a].next.push(b); nodes[b].next.push(a);
      nodes[a].w = Math.max(nodes[a].w, r.w); nodes[b].w = Math.max(nodes[b].w, r.w);
    }
  }
  const grid = new Grid(100);
  nodes.forEach((n, i) => { if (n.next.length) grid.insertBox(i, { minX: n.x, maxX: n.x, minZ: n.z, maxZ: n.z }); });
  return { nodes, grid };
}

const CAR_ROADS = new Set(['primary', 'secondary', 'tertiary', 'trunk', 'residential', 'unclassified', 'living_street',
  'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link']);
const WALK_ROADS = new Set(['footway', 'path', 'pedestrian', 'residential', 'living_street', 'service', 'tertiary', 'secondary', 'primary', 'unclassified', 'steps']);

class Movers {
  constructor(graph, count, opts) {
    this.g = graph; this.opts = opts;
    this.list = Array.from({ length: count }, () => ({ alive: false }));
  }

  spawn(a, px, pz, rand, near = false) {
    const { nodes, grid } = this.g;
    const cands = [...grid.query(px, pz, 380)].filter((i) => {
      const d = Math.hypot(nodes[i].x - px, nodes[i].z - pz);
      return near ? d < 300 : d > 160 && d < 380;
    });
    if (!cands.length) { a.alive = false; return; }
    let from = cands[Math.floor(rand() * cands.length)];
    for (let tries = 0; tries < 8 && this.list.some((b) => b !== a && b.alive && Math.hypot(b.x - nodes[from].x, b.z - nodes[from].z) < 15); tries++) {
      from = cands[Math.floor(rand() * cands.length)];
    }
    const n = nodes[from];
    a.alive = true;
    a.prev = from; a.to = n.next[Math.floor(rand() * n.next.length)];
    a.x = n.x; a.z = n.z;
    a.speed = this.opts.speed[0] + rand() * (this.opts.speed[1] - this.opts.speed[0]);
    a.v = a.speed;
    a.side = rand() < 0.5 ? -1 : 1;
    a.phase = rand() * 10;
    a.heading = 0;
  }

  step(a, dt, rand) {
    const { nodes } = this.g;
    let t = nodes[a.to], dx = t.x - a.x, dz = t.z - a.z, d = Math.hypot(dx, dz);
    let move = a.v * dt;
    while (move >= d) {
      a.x = t.x; a.z = t.z; move -= d;
      const opts = t.next.filter((k) => k !== a.prev);
      const nextId = opts.length ? opts[Math.floor(rand() * opts.length)] : a.prev;
      a.prev = a.to; a.to = nextId;
      t = nodes[a.to]; dx = t.x - a.x; dz = t.z - a.z; d = Math.hypot(dx, dz);
      if (d < 1e-3) break;
    }
    if (d > 1e-3) { a.x += (dx / d) * move; a.z += (dz / d) * move; }
    const want = Math.atan2(-dx, -dz);
    let diff = want - a.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    a.heading += diff * Math.min(1, dt * 8);
    a.dirX = d > 1e-3 ? dx / d : 0; a.dirZ = d > 1e-3 ? dz / d : 0;
    a.halfW = Math.max(nodes[a.prev].w, t.w) / 2;
  }
}

export function makeLife({ scene, terrain, map, player, sunDir }) {
  const rand = rng(7);
  const H = (x, z) => terrain.height(x, z);

  // ---- sky & haze ----
  const sky = makeSky();
  scene.add(sky);
  scene.background = new THREE.Color('#e4eff2');
  scene.fog.color.set('#dde9ee');
  scene.fog.near = 260; scene.fog.far = 1500;

  // ---- clouds ----
  const ext = { minX: terrain.minX - 600, maxX: terrain.maxX + 600, minZ: terrain.minZ - 600, maxZ: terrain.maxZ + 600 };
  const wind = new THREE.Vector2(5.5, 2.0);
  const clouds = [];
  for (let i = 0; i < N_CLOUDS; i++) {
    const c = makeCloud(rand);
    c.position.set(ext.minX + rand() * (ext.maxX - ext.minX), terrain.maxHeight + 140 + rand() * 90, ext.minZ + rand() * (ext.maxZ - ext.minZ));
    c.rotation.y = rand() * Math.PI;
    scene.add(c);
    clouds.push(c);
  }
  // clouds start near the player too, so you see one right away
  const p0 = player.obj.position;
  clouds[0].position.x = p0.x - 150; clouds[0].position.z = p0.z - 100;
  clouds[1].position.x = p0.x + 250; clouds[1].position.z = p0.z + 150;

  // ---- birds ----
  const birdMat = new THREE.MeshLambertMaterial({ color: '#4b4f5c', side: THREE.DoubleSide });
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.25, 0, 0, 0.3, 1.1, 0, 0.1], 3));
  wingGeo.computeVertexNormals();
  const flocks = [];
  for (let f = 0; f < 3; f++) {
    const flock = { birds: [], r: 60 + rand() * 80, speed: 0.12 + rand() * 0.08, t: rand() * 10, h: 35 + rand() * 30, cx: p0.x, cz: p0.z, dir: rand() < 0.5 ? 1 : -1 };
    const n = 5 + Math.floor(rand() * 5);
    for (let b = 0; b < n; b++) {
      const bird = new THREE.Group();
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.8, 5).rotateX(-Math.PI / 2), birdMat);
      const l = new THREE.Mesh(wingGeo, birdMat), r = new THREE.Mesh(wingGeo, birdMat);
      r.scale.x = -1;
      bird.add(body, l, r);
      bird.scale.setScalar(1.6);
      bird.userData = { l, r, off: new THREE.Vector3((rand() - 0.5) * 14, (rand() - 0.5) * 4, (b - n / 2) * 3 + rand() * 2), flap: rand() * 6 };
      scene.add(bird);
      flock.birds.push(bird);
    }
    flocks.push(flock);
  }

  // ---- walkers ----
  const walkGraph = buildGraph(map.roads, (r) => WALK_ROADS.has(r.t) && !r.tunnel);
  const carGraph = buildGraph(map.roads, (r) => CAR_ROADS.has(r.t) && !r.tunnel);
  const N_PEOPLE = 45, N_CARS = 26;
  const people = new Movers(walkGraph, N_PEOPLE, { speed: [1.1, 1.7] });
  const cars = new Movers(carGraph, N_CARS, { speed: [7, 13] });

  const coats = ['#e07a5f', '#3d5a80', '#81b29a', '#f2cc8f', '#9a8c98', '#c9ada7', '#6d9dc5', '#e5989b', '#588157'];
  const bodyIM = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.3, 0.7, 3, 8).translate(0, 0.95, 0), new THREE.MeshLambertMaterial({ flatShading: true }), N_PEOPLE);
  const headIM = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.24, 1).translate(0, 1.75, 0), new THREE.MeshLambertMaterial({ color: '#f0cfae', flatShading: true }), N_PEOPLE);
  const legIM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.55, 0.22).translate(0, 0.28, 0), new THREE.MeshLambertMaterial({ color: '#4f4640' }), N_PEOPLE);
  const tmpC = new THREE.Color();
  for (let i = 0; i < N_PEOPLE; i++) bodyIM.setColorAt(i, tmpC.set(coats[i % coats.length]));

  const carColors = ['#e9c46a', '#e76f51', '#2a9d8f', '#f4f1de', '#8ab17d', '#6d9dc5', '#d4a5a5', '#b5b8c4', '#f2a65a'];
  const carBody = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 0.9, 4.2).translate(0, 0.75, 0), new THREE.MeshLambertMaterial({ flatShading: true }), N_CARS);
  const carCab = new THREE.InstancedMesh(new THREE.BoxGeometry(1.7, 0.75, 2.2).translate(0, 1.55, 0.25), new THREE.MeshLambertMaterial({ color: '#d7e8ef' }), N_CARS);
  const carWheels = new THREE.InstancedMesh(new THREE.BoxGeometry(2.0, 0.6, 3.2).translate(0, 0.3, 0), new THREE.MeshLambertMaterial({ color: '#3a3a3a' }), N_CARS);
  for (let i = 0; i < N_CARS; i++) carBody.setColorAt(i, tmpC.set(carColors[i % carColors.length]));
  for (const m of [bodyIM, headIM, legIM, carBody, carCab, carWheels]) { m.castShadow = true; m.frustumCulled = false; scene.add(m); }

  for (const a of people.list) people.spawn(a, p0.x, p0.z, rand, true);
  for (const a of cars.list) cars.spawn(a, p0.x, p0.z, rand, true);

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1), P = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  let time = 0;

  function update(dt, camera, mapMode = false) {
    time += dt;
    const p = player.obj.position;
    sky.position.copy(camera.position);

    // clouds drift and wrap around the map
    clouds.forEach((c, i) => {
      c.visible = !mapMode;
      c.position.x += wind.x * dt; c.position.z += wind.y * dt;
      if (c.position.x > ext.maxX) c.position.x = ext.minX;
      if (c.position.z > ext.maxZ) c.position.z = ext.minZ;
      // shadow lands where the sun's ray through the cloud hits the ground
      const ground = c.position.y - (p.y || 0);
      const sx = c.position.x - (sunDir.x / sunDir.y) * ground, sz = c.position.z - (sunDir.z / sunDir.y) * ground;
      cloudUniform.value[i].set(sx, sz, c.userData.radius * 1.15, 1);
    });

    // birds circle lazily around wherever you are
    for (const f of flocks) {
      f.t += dt * f.speed * f.dir;
      f.cx += (p.x - f.cx) * dt * 0.05; f.cz += (p.z - f.cz) * dt * 0.05;
      const ang = f.t;
      const fx = f.cx + Math.cos(ang) * f.r, fz = f.cz + Math.sin(ang) * f.r;
      const heading = Math.atan2(-(-Math.sin(ang) * f.dir), -(Math.cos(ang) * f.dir));
      for (const b of f.birds) {
        const u = b.userData;
        const o = u.off.clone().applyAxisAngle(Y, heading);
        b.position.set(fx + o.x, (p.y || 0) + f.h + o.y + Math.sin(time * 1.3 + u.flap) * 0.6, fz + o.z);
        b.rotation.y = heading;
        const flap = Math.sin(time * 9 + u.flap) * 0.6;
        u.l.rotation.z = flap; u.r.rotation.z = -flap;
      }
    }

    // people
    people.list.forEach((a, i) => {
      if (!a.alive || Math.hypot(a.x - p.x, a.z - p.z) > 450) people.spawn(a, p.x, p.z, rand);
      if (!a.alive) { bodyIM.setMatrixAt(i, hidden); headIM.setMatrixAt(i, hidden); legIM.setMatrixAt(i, hidden); return; }
      people.step(a, dt, rand);
      const off = a.halfW > 3 ? a.halfW + 1.2 : 0.6;
      const x = a.x + -a.dirZ * off * a.side, z = a.z + a.dirX * off * a.side;
      a.phase += dt * 8;
      P.set(x, H(x, z) + Math.abs(Math.sin(a.phase)) * 0.06, z);
      Q.setFromAxisAngle(Y, a.heading);
      M.compose(P, Q, S);
      bodyIM.setMatrixAt(i, M); headIM.setMatrixAt(i, M);
      S.set(1, 0.85 + Math.abs(Math.sin(a.phase)) * 0.15, 1); M.compose(P, Q, S); legIM.setMatrixAt(i, M); S.set(1, 1, 1);
    });

    // cars keep to the right and stop for you
    cars.list.forEach((a, i) => {
      if (!a.alive || Math.hypot(a.x - p.x, a.z - p.z) > 500) cars.spawn(a, p.x, p.z, rand);
      if (!a.alive) { carBody.setMatrixAt(i, hidden); carCab.setMatrixAt(i, hidden); carWheels.setMatrixAt(i, hidden); return; }
      const dX = a.dirX || 0, dZ = a.dirZ || 0;
      let target = a.speed;
      // brake for the player standing in the lane ahead
      const pa = (p.x - a.x) * dX + (p.z - a.z) * dZ, pl = Math.abs((p.x - a.x) * dZ - (p.z - a.z) * dX);
      if (pa > 0 && pa < 11 && pl < 3.5) target = 0;
      // keep a gap to the car in front going the same way, so they queue instead of overlapping
      for (const b of cars.list) {
        if (b === a || !b.alive) continue;
        const ax = b.x - a.x, az = b.z - a.z;
        const ahead = ax * dX + az * dZ;
        if (ahead <= 0 || ahead > 14) continue;
        if (Math.abs(ax * dZ - az * dX) > 3) continue;
        if ((b.dirX || 0) * dX + (b.dirZ || 0) * dZ < 0.2) continue;
        target = Math.min(target, ahead < 7 ? 0 : b.v * 0.8);
      }
      a.v += (target - a.v) * Math.min(1, dt * (target < a.v ? 5 : 2));
      cars.step(a, dt, rand);
      const off = Math.min(2, a.halfW / 2);
      const x = a.x + -a.dirZ * off, z = a.z + a.dirX * off;
      P.set(x, H(x, z) + 0.15, z);
      Q.setFromAxisAngle(Y, a.heading);
      M.compose(P, Q, S);
      carBody.setMatrixAt(i, M); carCab.setMatrixAt(i, M); carWheels.setMatrixAt(i, M);
    });
    for (const m of [bodyIM, headIM, legIM, carBody, carCab, carWheels]) m.instanceMatrix.needsUpdate = true;
  }

  return {
    update,
    clouds,
    patchScene(root) {
      root.traverse((o) => {
        if (o.isMesh && o.material?.isMeshLambertMaterial && o.material.fog !== false) patchForCloudShadows(o.material);
      });
    },
  };
}
