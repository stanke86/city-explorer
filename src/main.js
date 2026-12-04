import * as THREE from 'three';
import { buildWorld } from './world.js';
import { pointInPoly, segDist2 } from './geo.js';
import { Player } from './player.js';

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

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 4000);

scene.add(new THREE.HemisphereLight('#fff3df', '#a9b98a', 1.7));
const sun = new THREE.DirectionalLight('#ffdcae', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 1, far: 500 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const SUN_OFFSET = new THREE.Vector3(-120, 180, 80);

// ---------------------------------------------------------------------------
const map = await (await fetch('data/map.json')).json();
const world = buildWorld(map, scene);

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
const streetSprites = world.streetLabels.map((l) => {
  const s = makeLabel(l.n, 'street');
  s.position.set(l.x, 3.2, l.z);
  s.userData = { range: l.major ? 110 : 60 };
  labelGroup.add(s);
  return s;
});

const LANDMARK_CATS = /^(amenity=(hospital|school|kindergarten|university|college|place_of_worship|library|theatre|cinema|police|post_office|pharmacy|clinic|townhall|community_centre|marketplace|restaurant|cafe|fuel|bank)|shop=(mall|supermarket|department_store)|leisure=(park|stadium|sports_centre|playground)|tourism|historic|healthcare|place=(suburb|neighbourhood|quarter)|landuse=(forest|cemetery)|natural=wood)/;
const landmarks = [];
for (const p of [...map.pois.filter((p) => LANDMARK_CATS.test(p.c)), ...world.landmarks]) {
  if (landmarks.some((q) => q.n === p.n && (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < 200 ** 2)) continue;
  landmarks.push(p);
}
const landmarkSprites = landmarks.map((p) => {
  const s = makeLabel(p.n, 'poi');
  const big = /^place=|^landuse=|^natural=|^leisure=park/.test(p.c);
  s.position.set(p.x, p.y ?? (big ? 30 : 14), p.z);
  if (big) s.scale.multiplyScalar(1.4);
  s.userData = { range: big ? 700 : 260 };
  labelGroup.add(s);
  return s;
});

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

// ---- Input & camera --------------------------------------------------------------
const keys = new Set();
let yaw = 0, pitch = 0.42, dist = 14, mapMode = false, labelsOn = true;
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyM') mapMode = !mapMode;
  if (e.code === 'KeyL') labelsOn = !labelsOn;
  if (e.code === 'KeyH') document.getElementById('help').classList.toggle('hidden');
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
const camPos = new THREE.Vector3();
const clock = new THREE.Clock();
let lastStreet = '', streetTimer = 0;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);

  // movement relative to where the camera looks
  let fx = 0, fz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) fz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) fz -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) fx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) fx += 1;
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
  let mx = fwdX * fz + rightX * fx, mz = fwdZ * fz + rightZ * fx;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) { mx /= ml; mz /= ml; }
  player.update(dt, mx, mz, run ? 11 : 4.5, blocked);

  // camera
  const targetDist = mapMode ? 520 : dist;
  const targetPitch = mapMode ? 1.35 : pitch;
  const p = player.obj.position;
  const d = targetDist, cp = Math.cos(targetPitch);
  camPos.set(p.x + Math.sin(yaw) * d * cp, 1.6 + Math.sin(targetPitch) * d, p.z + Math.cos(yaw) * d * cp);
  camera.position.lerp(camPos, 1 - Math.exp(-dt * 8));
  camera.lookAt(p.x, 1.6, p.z);
  scene.fog.near = mapMode ? 1500 : 180;
  scene.fog.far = mapMode ? 4000 : 900;

  sun.position.copy(p).add(SUN_OFFSET);
  sun.target.position.copy(p);

  // labels: show nearby ones, fade with distance
  labelGroup.visible = labelsOn;
  for (const s of [...streetSprites, ...landmarkSprites]) {
    const r = s.userData.range * (mapMode ? 3 : 1);
    const dd = Math.hypot(s.position.x - p.x, s.position.z - p.z);
    s.visible = dd < r;
    if (s.visible) s.material.opacity = Math.min(1, (r - dd) / (r * 0.3));
  }

  // HUD
  streetTimer -= dt;
  if (streetTimer <= 0) {
    streetTimer = 0.25;
    const st = currentStreet(p.x, p.z);
    if (st !== lastStreet) { streetEl.textContent = st; lastStreet = st; }
  }
  compassEl.style.transform = `rotate(${yaw}rad)`;

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

document.getElementById('loading').classList.add('hidden');
window.__game = { player, world, map }; // handy for debugging in the console
requestAnimationFrame(frame);
