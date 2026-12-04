import * as THREE from 'three';
import { buildWorld } from './world.js';
import { Terrain } from './terrain.js';
import { pointInPoly, segDist2, Grid } from './geo.js';
import { Player } from './player.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { makeLife } from './life.js';
import { makeDecor } from './decor.js';

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const SKY = new THREE.Color('#f5e6cc');
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 180, 900);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 8000);

scene.add(new THREE.HemisphereLight('#e6f1ff', '#a9b98a', 1.7));
const sun = new THREE.DirectionalLight('#ffdcae', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 500 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const SUN_OFFSET = new THREE.Vector3(-120, 180, 80);

// ---------------------------------------------------------------------------
const [map, terrain] = await Promise.all([fetch('data/map.json').then((r) => r.json()), Terrain.load()]);
const H = (x, z) => terrain.height(x, z);
const world = buildWorld(map, scene, terrain, renderer.capabilities.maxTextureSize);

// ---- Labels ------------------------------------------------------------------
function makeLabel(text, style) {
  const pad = 18, fs = style === 'street' ? 44 : 40;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `700 ${fs}px Nunito, "Segoe UI", system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2, h = fs + pad * 1.4;
  c.width = w; c.height = h;
  ctx.font = `700 ${fs}px Nunito, "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = style === 'street' ? '#2f5d8a' : 'rgba(255,250,240,0.95)';
  ctx.strokeStyle = style === 'street' ? '#f4f1e8' : '#d9825b';
  ctx.lineWidth = 5;
  const r = 14;
  ctx.beginPath();
  ctx.roundRect(3, 3, w - 6, h - 6, r);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = style === 'street' ? '#ffffff' : '#4a3f35';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, fog: false, sizeAttenuation: false });
  const s = new THREE.Sprite(mat);
  const k = style === 'street' ? 0.00042 : 0.00042;
  s.scale.set(w * k, h * k, 1);
  s.renderOrder = style === 'street' ? 10 : 11;
  return s;
}

const labelGroup = new THREE.Group();
scene.add(labelGroup);
// Labels are only turned into sprites when you get near them, and dropped when you leave.
const labelSpots = world.streetLabels.map((l) => ({ n: l.n, x: l.x, z: l.z, y: l.y + 3.2, street: true, major: l.major, range: l.major ? 110 : 60, style: 'street' }));

const LANDMARK_CATS = /^(amenity=(hospital|school|kindergarten|university|college|place_of_worship|library|theatre|cinema|police|post_office|pharmacy|clinic|townhall|community_centre|marketplace|restaurant|cafe|fuel|bank)|shop=(mall|supermarket|department_store)|leisure=(park|stadium|sports_centre|playground)|tourism|historic|healthcare|place=(suburb|neighbourhood|quarter)|landuse=(forest|cemetery)|natural=wood)/;
const landmarks = [];
for (const p of [...map.pois.filter((p) => LANDMARK_CATS.test(p.c)), ...world.landmarks]) {
  if (landmarks.some((q) => q.n === p.n && (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < 200 ** 2)) continue;
  landmarks.push(p);
}
for (const p of landmarks) {
  const big = /^place=|^landuse=|^natural=|^leisure=park/.test(p.c);
  labelSpots.push({ n: p.n, x: p.x, z: p.z, y: p.y ?? H(p.x, p.z) + (big ? 30 : 14), street: false, big, range: big ? 700 : 260, style: 'poi' });
}
const labelGrid = new Grid(250);
for (const l of labelSpots) labelGrid.insertBox(l, { minX: l.x, maxX: l.x, minZ: l.z, maxZ: l.z });
const liveLabels = new Set();

function updateLabels(px, pz, rules, mapMode) {
  const k = mapMode ? 3 : 1;
  const near = labelGrid.query(px, pz, 700 * k);
  for (const l of liveLabels) {
    if (!near.has(l) || Math.hypot(l.x - px, l.z - pz) > l.range * k * 1.2) {
      labelGroup.remove(l.sprite);
      l.sprite.material.map.dispose(); l.sprite.material.dispose();
      l.sprite = null;
      liveLabels.delete(l);
    }
  }
  for (const l of near) {
    const allowed = l.street ? (rules.streets === 'all' || (rules.streets === 'major' && l.major)) : rules.landmarks;
    const r = l.range * k;
    const d = Math.hypot(l.x - px, l.z - pz);
    if (!l.sprite && allowed && d < r) {
      l.sprite = makeLabel(l.n, l.style);
      if (l.big) l.sprite.scale.multiplyScalar(1.4);
      l.sprite.position.set(l.x, l.y, l.z);
      labelGroup.add(l.sprite);
      liveLabels.add(l);
    }
    if (l.sprite) {
      l.sprite.visible = allowed && d < r;
      l.sprite.material.opacity = Math.min(1, (r - d) / (r * 0.3));
    }
  }
}

// ---- Little monuments and fountains, so photo targets have something to look at ----
{
  const stone = new THREE.MeshLambertMaterial({ color: '#d8cfc0', flatShading: true });
  const bronze = new THREE.MeshLambertMaterial({ color: '#7d8f7a', flatShading: true });
  const water = new THREE.MeshLambertMaterial({ color: '#8ec5d6' });
  for (const p of map.pois) {
    const g = new THREE.Group();
    if (p.c === 'historic=memorial') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.6, 1.2), stone); base.position.y = 0.8;
      const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), bronze); head.position.y = 2.3;
      const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 0.6, 8), bronze); chest.position.y = 1.85;
      g.add(base, head, chest);
    } else if (p.c === 'amenity=fountain') {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.2, 0.6, 20), stone); rim.position.y = 0.3;
      const pool = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 0.62, 20), water); pool.position.y = 0.32;
      const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 1.6, 8), stone); spout.position.y = 0.8;
      g.add(rim, pool, spout);
    } else continue;
    g.position.set(p.x, H(p.x, p.z) - 0.3, p.z);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(g);
  }
}

// ---- Player --------------------------------------------------------------------
const player = new Player(scene);
const start = map.pois.find((p) => p.n === 'TC Banjica') || { x: 0, z: 0 };
player.placeNear(start.x, start.z, world);

function blocked(x, z) {
  for (const b of world.buildingGrid.query(x, z, 1)) {
    if (x < b.bb.minX - 0.5 || x > b.bb.maxX + 0.5 || z < b.bb.minZ - 0.5 || z > b.bb.maxZ + 0.5) continue;
    if (pointInPoly(x, z, b.poly)) return true;
  }
  return false;
}

function currentStreet(x, z) {
  let best = null, bestD = 18 ** 2;
  for (const s of world.roadGrid.query(x, z, 18)) {
    const d = segDist2(x, z, s.a[0], s.a[1], s.b[0], s.b[1]);
    const named = s.road.n ? 0 : 60; // prefer named streets when close
    if (d + named < bestD) { bestD = d + named; best = s.road; }
  }
  if (!best) return 'Off the road';
  return best.n || ({ footway: 'Footpath', path: 'Path', service: 'Side lane', steps: 'Steps', track: 'Track' }[best.t] || 'Unnamed street');
}

// ---- A living town: sky, clouds, birds, people, cars ----
const life = makeLife({ scene, terrain, map, player, sunDir: SUN_OFFSET.clone().normalize() });
life.patchScene(scene);
const decor = makeDecor({ scene, terrain, world, player }); // after patchScene: grass has its own wind shader

// ---- Game -----------------------------------------------------------------------
let yaw = 0, pitch = 0.42, dist = 14, mapMode = false, labelsOn = true;
const ui = new UI();
let rules = { streets: 'all', landmarks: true, hud: true };
ui.onRules = (r) => {
  rules = r;
  mapMode = false;
  document.getElementById('street').classList.toggle('hidden', !r.hud);
};
const game = new Game({ map, world, player, ui, scene, getYaw: () => yaw });
ui.onPlay = (lvl) => game.startPlay(lvl);
ui.onExplore = () => game.startExplore();
ui.save = () => game.save;
const mapAllowed = () => game.mode !== 'play' || game.level <= 2;

let wantPhoto = false;
// ---- Input & camera --------------------------------------------------------------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space')) return;
  keys.add(e.code);
  if (e.code === 'KeyM') {
    if (mapAllowed()) mapMode = !mapMode;
    else ui.toast('The map is locked from level 3. Trust your memory!');
  }
  if (e.code === 'KeyL' && game.mode === 'explore') labelsOn = !labelsOn;
  if (e.code === 'KeyF') wantPhoto = true;
  if (e.code === 'KeyQ') game.hint();
  if (e.code === 'Escape' && document.getElementById('overlay').classList.contains('hidden')) {
    if (game.mode === 'play') { game.paused = true; ui.card('<h1>Paused</h1>', [['Resume', () => (game.paused = false), true], ['Menu', () => { game.mode = 'menu'; game.paused = false; ui.menu(); }]]); }
    else if (game.mode === 'explore') ui.menu();
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let dragging = false;
canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => (dragging = false));
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  yaw -= e.movementX * 0.005;
  pitch = Math.min(1.45, Math.max(0.08, pitch + e.movementY * 0.004));
});
canvas.addEventListener('wheel', (e) => { dist = Math.min(80, Math.max(5, dist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: true });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const streetEl = document.getElementById('street-name');
const compassEl = document.getElementById('compass');
const overlayEl = document.getElementById('overlay');
const camPos = new THREE.Vector3();
const clock = new THREE.Clock();
let lastStreet = '', streetTimer = 0, labelTimer = 0;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const frozen = !overlayEl.classList.contains('hidden') || game.paused;

  // movement relative to where the camera looks
  let fx = 0, fz = 0;
  if (!frozen) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) fz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fz -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
  }
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
  let mx = fwdX * fz + rightX * fx, mz = fwdZ * fz + rightZ * fx;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) { mx /= ml; mz /= ml; }
  player.update(dt, mx, mz, run ? 15 : 4.5, blocked, run);
  player.obj.position.y = H(player.obj.position.x, player.obj.position.z);
  if (!frozen) game.update(dt);
  life.update(dt, camera, mapMode);
  decor.update(dt);

  // camera
  const targetDist = mapMode ? 520 : dist;
  const targetPitch = mapMode ? 1.35 : pitch;
  const p = player.obj.position;
  const d = targetDist, cp = Math.cos(targetPitch);
  camPos.set(p.x + Math.sin(yaw) * d * cp, p.y + 1.6 + Math.sin(targetPitch) * d, p.z + Math.cos(yaw) * d * cp);
  camPos.y = Math.max(camPos.y, H(camPos.x, camPos.z) + 1.5); // never dip under a hill
  camera.position.lerp(camPos, 1 - Math.exp(-dt * 8));
  camera.lookAt(p.x, p.y + 1.6, p.z);
  scene.fog.near = mapMode ? 1500 : 260;
  scene.fog.far = mapMode ? 4000 : 1500;

  sun.position.copy(p).add(SUN_OFFSET);
  sun.target.position.copy(p);

  // labels: what the level allows, nearby only, fading with distance
  labelGroup.visible = labelsOn;
  labelTimer -= dt;
  if (labelTimer <= 0) { labelTimer = 0.2; updateLabels(p.x, p.z, rules, mapMode); }

  // HUD
  streetTimer -= dt;
  if (streetTimer <= 0) {
    streetTimer = 0.25;
    const st = currentStreet(p.x, p.z);
    if (st !== lastStreet) { streetEl.textContent = st; lastStreet = st; }
  }
  compassEl.style.transform = `rotate(${yaw}rad)`;

  renderer.render(scene, camera);

  // A photo has to be grabbed right after rendering, while the frame is still in the buffer.
  if (wantPhoto) {
    wantPhoto = false;
    const res = game.photo();
    if (res.ok || !res.quiet) ui.flash();
    if (res.ok) ui.polaroid(renderer.domElement.toDataURL('image/jpeg', 0.8), res.caption);
    else if (res.msg) ui.toast(res.msg);
  }
  requestAnimationFrame(frame);
}

document.getElementById('loading').classList.add('hidden');
window.__game = { player, world, map, game, terrain, life }; // handy for debugging in the console
ui.menu();
requestAnimationFrame(frame);
