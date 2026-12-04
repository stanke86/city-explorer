import * as THREE from 'three';
import { PLACES, KINDS, AREA } from './places.js';
import { pointInPoly, segDist2, openRing } from './geo.js';

const TASKS_PER_LEVEL = 4;
const SAVE_KEY = 'city-explorer-banjica-v1';

// What the player can see at each level: street signs fade away as you learn.
export function levelRules(level) {
  if (level <= 1) return { streets: 'all', landmarks: true, hud: true, note: 'All street signs are up.' };
  if (level === 2) return { streets: 'major', landmarks: true, hud: true, note: 'Only main street signs from now on.' };
  if (level === 3) return { streets: 'none', landmarks: true, hud: true, note: 'Street signs are gone. Landmarks still show.' };
  return { streets: 'none', landmarks: false, hud: false, note: 'No signs, no labels. All from memory.' };
}

function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch { return {}; }
}
function writeSave(s) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

const inArea = (x, z) => x > AREA.minX && x < AREA.maxX && z > AREA.minZ && z < AREA.maxZ;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export class Game {
  constructor({ map, world, player, ui, getYaw, scene }) {
    Object.assign(this, { map, world, player, ui, getYaw, scene });
    this.save = loadSave();
    this.mode = 'menu'; // menu | play | explore | between | over
    this.level = 1;
    this.used = new Set();
    this.buildPools();
    this.buildArrow();
  }

  // ---------------------------------------------------------------------------
  buildPools() {
    const { map, world } = this;
    const radiusFor = (x, z, c) => {
      if (/^(landuse|leisure|natural=wood)/.test(c)) return 70;
      for (const b of world.buildingGrid.query(x, z, 1)) {
        if (pointInPoly(x, z, b.poly)) {
          let m = 0;
          for (const [px, pz] of b.poly) m = Math.max(m, Math.hypot(px - x, pz - z));
          return Math.min(120, m + 14);
        }
      }
      return 28;
    };

    this.places = [];
    for (const def of PLACES) {
      const p = map.pois.find((q) => q.n === def.n && inArea(q.x, q.z));
      if (p) this.places.push({ ...def, x: p.x, z: p.z, r: radiusFor(p.x, p.z, p.c), label: def.short || def.n });
    }

    this.kinds = KINDS.map((k) => ({
      ...k,
      spots: map.pois.filter((p) => p.c === k.c && inArea(p.x, p.z)).map((p) => ({ x: p.x, z: p.z, n: p.n, r: radiusFor(p.x, p.z, p.c) })),
    })).filter((k) => k.spots.length >= 2);

    // Streets: named, drivable, at least 150 m long inside the area.
    const byName = new Map();
    for (const r of map.roads) {
      if (!r.n || ['footway', 'path', 'steps', 'cycleway', 'track', 'service'].includes(r.t)) continue;
      let e = byName.get(r.n);
      if (!e) byName.set(r.n, (e = { name: r.n, segs: [], len: 0 }));
      for (let i = 0; i < r.p.length - 1; i++) {
        const a = r.p[i], b = r.p[i + 1];
        if (!inArea(a[0], a[1])) continue;
        e.segs.push([a, b]);
        e.len += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    }
    this.streets = [...byName.values()].filter((s) => s.len > 150);
  }

  buildArrow() {
    const g = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: '#f2a65a', transparent: true, opacity: 0.95, depthTest: false });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 12), m);
    cone.rotation.x = -Math.PI / 2; cone.position.z = -1.6;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.8, 8), m);
    stick.rotation.x = -Math.PI / 2; stick.position.z = -0.2;
    g.add(cone, stick);
    g.renderOrder = 20;
    g.visible = false;
    this.arrow = g;
    this.scene.add(g);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), new THREE.MeshBasicMaterial({ color: '#f2a65a', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    this.ring = ring;
    this.scene.add(ring);
  }

  // ---------------------------------------------------------------------------
  startPlay(level = this.save.level || 1) {
    this.mode = 'play';
    this.level = level;
    this.used.clear();
    this.score = level === 1 ? 0 : (this.save.score || 0);
    this.startLevel();
  }

  startExplore() {
    this.mode = 'explore';
    this.task = null;
    this.ui.setRules({ streets: 'all', landmarks: true, hud: true });
    this.ui.showTask(null);
  }

  startLevel() {
    this.taskIndex = 0;
    this.rules = levelRules(this.level);
    this.ui.setRules(this.rules);
    this.factor = Math.max(1.0, 2.0 * 0.86 ** (this.level - 1));
    this.ui.banner(`Level ${this.level}`, this.rules.note);
    this.nextTask();
  }

  nextTask() {
    const p = this.player.obj.position;
    const types = ['street', 'riddle', 'photo', this.level % 2 ? 'street' : 'kind'];
    const want = types[this.taskIndex % types.length];
    let t = null;
    for (const type of [want, 'street', 'riddle', 'kind', 'photo']) {
      t = this.makeTask(type, p.x, p.z);
      if (t) break;
    }
    this.task = t;
    const d = this.distanceTo(t, p.x, p.z);
    t.time = t.total = Math.round(15 + (d * 1.45 / 8) * this.factor);
    this.hintCooldown = 0;
    this.ui.showTask(t, this.taskIndex + 1, TASKS_PER_LEVEL, this.level, this.score);
  }

  makeTask(type, px, pz) {
    const far = (x, z) => { const d = Math.hypot(x - px, z - pz); return d > 140 && d < 900; };
    if (type === 'street') {
      const opts = shuffle(this.streets.filter((s) => !this.used.has('s:' + s.name) && (() => { const d = this.distToStreet(s, px, pz); return d > 140 && d < 900; })()));
      const s = opts[0];
      if (!s) return null;
      this.used.add('s:' + s.name);
      return { type: 'street', street: s, icon: '🧭', title: `Get to ${s.name}`, detail: 'Step onto the street to finish.' };
    }
    if (type === 'riddle' || type === 'photo') {
      const opts = shuffle(this.places.filter((q) => !this.used.has('p:' + q.n) && far(q.x, q.z)));
      const q = opts[0];
      if (!q) return null;
      this.used.add('p:' + q.n);
      if (type === 'riddle') return { type, place: q, icon: '❓', title: 'Riddle', detail: q.riddle };
      return { type, place: q, icon: '📷', title: `Take a photo of ${q.label}`, detail: 'Get close, face it and press F.' };
    }
    if (type === 'kind') {
      const opts = shuffle(this.kinds.filter((k) => !this.used.has('k:' + k.c) && k.spots.some((s) => far(s.x, s.z))));
      const k = opts[0];
      if (!k) return null;
      this.used.add('k:' + k.c);
      // only spots far enough away count, so you can't win by standing still
      return { type, kind: { ...k, spots: k.spots.filter((s) => far(s.x, s.z)) }, icon: '🔎', title: `Find ${k.label}`, detail: 'Any one will do. Get to its door.' };
    }
    return null;
  }

  distToStreet(s, x, z) {
    let best = Infinity;
    for (const [a, b] of s.segs) best = Math.min(best, segDist2(x, z, a[0], a[1], b[0], b[1]));
    return Math.sqrt(best);
  }

  targetPoint(t, x, z) {
    if (t.type === 'street') {
      let best = null, bd = Infinity;
      for (const [a, b] of t.street.segs) {
        const d = segDist2(x, z, a[0], a[1], b[0], b[1]);
        if (d < bd) { bd = d; best = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
      }
      return best;
    }
    if (t.type === 'kind') {
      let best = null, bd = Infinity;
      for (const s of t.kind.spots) { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; best = [s.x, s.z]; } }
      return best;
    }
    return [t.place.x, t.place.z];
  }

  distanceTo(t, x, z) {
    if (t.type === 'street') return this.distToStreet(t.street, x, z);
    const [tx, tz] = this.targetPoint(t, x, z);
    return Math.hypot(tx - x, tz - z);
  }

  // ---------------------------------------------------------------------------
  update(dt) {
    const p = this.player.obj.position;
    this.ringTime = (this.ringTime || 0) - dt;
    this.ring.visible = this.ringTime > 0;
    if (this.ring.visible) {
      const k = 1 + (1.5 - this.ringTime) * 6;
      this.ring.scale.set(k, k, k);
      this.ring.material.opacity = Math.max(0, this.ringTime / 1.5);
    }
    if (this.arrowTime > 0) {
      this.arrowTime -= dt;
      const [tx, tz] = this.targetPoint(this.task, p.x, p.z);
      this.arrow.visible = this.arrowTime > 0;
      this.arrow.position.set(p.x, p.y + 3.2, p.z);
      this.arrow.rotation.y = Math.atan2(-(tx - p.x), -(tz - p.z));
    } else this.arrow.visible = false;

    if (this.mode !== 'play' || !this.task) return;
    const t = this.task;
    t.time -= dt;
    this.ui.tick(t.time, t.total);

    if (t.type === 'street' && this.distToStreet(t.street, p.x, p.z) < 9) return this.complete(t.street.name);
    if (t.type === 'riddle' && Math.hypot(t.place.x - p.x, t.place.z - p.z) < t.place.r) return this.complete(t.place.label);
    if (t.type === 'kind') {
      const s = t.kind.spots.find((s) => Math.hypot(s.x - p.x, s.z - p.z) < s.r);
      if (s) return this.complete(s.n);
    }
    if (t.type === 'photo') {
      const d = Math.hypot(t.place.x - p.x, t.place.z - p.z);
      this.ui.photoReady(d < t.place.r + 70);
    }
    if (t.time <= 0) this.fail();
  }

  // Called when the player presses F. Returns a caption if the photo counts.
  photo() {
    if (this.mode !== 'play' || this.task?.type !== 'photo') return { ok: false, quiet: true };
    const t = this.task, p = this.player.obj.position;
    const dx = t.place.x - p.x, dz = t.place.z - p.z, d = Math.hypot(dx, dz);
    if (d > t.place.r + 70) return { ok: false, msg: 'Too far away for a good photo. Get closer.' };
    const yaw = this.getYaw();
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const ang = Math.acos(Math.max(-1, Math.min(1, (fx * dx + fz * dz) / (d || 1))));
    const allowed = Math.atan2(t.place.r, Math.max(d, 1)) + 0.35;
    if (d > 6 && ang > allowed) return { ok: false, msg: 'Nice shot, but it\'s not in the picture. Turn the camera toward it.' };
    setTimeout(() => this.complete(t.place.label), 600);
    return { ok: true, caption: t.place.label };
  }

  hint() {
    if (this.mode !== 'play' || !this.task || this.arrowTime > 0) return;
    this.task.time -= 15;
    this.arrowTime = 4;
    this.ui.toast('Hint: follow the arrow (−15 s)');
  }

  complete(name) {
    const t = this.task;
    this.task = null;
    const bonus = Math.max(0, Math.round(t.time)) * 10;
    this.score += 100 + bonus;
    const extra = t.type === 'riddle' ? `The answer was ${t.place.label}.` : `${name}. +${100 + bonus} points`;
    this.ui.toast(`✓ ${extra}`);
    this.ringAt();
    this.taskIndex++;
    if (this.taskIndex >= TASKS_PER_LEVEL) {
      this.level++;
      this.save = { level: this.level, score: this.score, best: Math.max(this.save.best || 0, this.score), bestLevel: Math.max(this.save.bestLevel || 1, this.level) };
      writeSave(this.save);
      this.mode = 'between';
      this.ui.levelDone(this.level - 1, this.score, levelRules(this.level).note, () => { this.mode = 'play'; this.startLevel(); });
    } else {
      setTimeout(() => this.mode === 'play' && this.nextTask(), 900);
    }
  }

  ringAt() {
    const p = this.player.obj.position;
    this.ring.position.set(p.x, p.y + 0.3, p.z);
    this.ringTime = 1.5;
  }

  fail() {
    const t = this.task;
    this.task = null;
    this.mode = 'over';
    const answer = t.type === 'street' ? t.street.name : t.type === 'kind' ? t.kind.label : t.place.label;
    this.ui.timeUp(answer, this.level, () => {
      this.used.clear();
      this.mode = 'play';
      this.startLevel();
    }, () => this.ui.menu());
  }
}
