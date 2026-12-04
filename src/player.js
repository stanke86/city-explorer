import * as THREE from 'three';
import { pointInPoly } from './geo.js';

// A small, round, friendly walker built from primitives.
export class Player {
  constructor(scene) {
    const g = new THREE.Group();
    const mat = (c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true });
    const coat = mat('#e07a5f'), skin = mat('#f2cfae'), dark = mat('#5b4b43'), hat = mat('#3d5a80'), bag = mat('#f2cc8f');

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.36, 0.55, 4, 8), coat);
    body.position.y = 1.05;
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), skin);
    head.position.y = 1.72;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.31, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), hat);
    cap.position.y = 1.76;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 10), hat);
    brim.position.set(0, 1.78, -0.26); brim.scale.z = 1.3;
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.22), bag);
    pack.position.set(0, 1.12, 0.36);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 4), skin);
    nose.position.set(0, 1.7, -0.3);

    const leg = () => {
      const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.38, 3, 6), dark);
      l.geometry.translate(0, -0.3, 0);
      return l;
    };
    this.legL = leg(); this.legL.position.set(-0.16, 0.66, 0);
    this.legR = leg(); this.legR.position.set(0.16, 0.66, 0);
    const arm = () => {
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.4, 3, 6), coat);
      a.geometry.translate(0, -0.25, 0);
      return a;
    };
    this.armL = arm(); this.armL.position.set(-0.45, 1.35, 0);
    this.armR = arm(); this.armR.position.set(0.45, 1.35, 0);

    this.body = new THREE.Group();
    this.body.add(body, head, cap, brim, pack, nose, this.legL, this.legR, this.armL, this.armR);
    this.body.traverse((m) => { if (m.isMesh) { m.castShadow = true; } });
    g.add(this.body);

    // soft blob shadow so the figure always feels grounded
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.18, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.15;
    g.add(blob);

    // kick scooter ("trotinet"), folded away until you ride
    const sc = new THREE.Group();
    const frame = mat('#81b29a'), black = mat('#3a3a3a'), grip = mat('#e07a5f');
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.8), frame); deck.position.set(0, 0.13, 0.02);
    const wheelGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.06, 12).rotateZ(Math.PI / 2);
    const w1 = new THREE.Mesh(wheelGeo, black); w1.position.set(0, 0.1, -0.44);
    const w2 = new THREE.Mesh(wheelGeo, black); w2.position.set(0, 0.1, 0.44);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 8), frame);
    stem.position.set(0, 0.62, -0.47); stem.rotation.x = -0.12;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 8).rotateZ(Math.PI / 2), frame); bar.position.set(0, 1.13, -0.53);
    const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 8).rotateZ(Math.PI / 2), grip); gl.position.set(-0.27, 1.13, -0.53);
    const gr = gl.clone(); gr.position.x = 0.27;
    sc.add(deck, w1, w2, stem, bar, gl, gr);
    sc.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    sc.scale.setScalar(0.001);
    sc.visible = false;
    g.add(sc);
    this.scooter = sc;
    this.ride = 0;      // 0 = walking, 1 = fully on the scooter
    this.kick = 0;

    scene.add(g);
    this.obj = g;
    this.heading = 0;
    this.phase = 0;
    this.speed = 0;
  }

  // Put the player on the closest road point to (x, z) that isn't inside a building.
  placeNear(x, z, world) {
    let best = [x, z], bestD = Infinity;
    for (const s of world.roadGrid.query(x, z, 200)) {
      for (const [px, pz] of [s.a, s.b]) {
        const d = (px - x) ** 2 + (pz - z) ** 2;
        if (d < bestD && ![...world.buildingGrid.query(px, pz, 1)].some((b) => pointInPoly(px, pz, b.poly))) { bestD = d; best = [px, pz]; }
      }
    }
    this.obj.position.set(best[0], 0, best[1]);
  }

  update(dt, mx, mz, maxSpeed, blocked, riding = false) {
    const moving = mx !== 0 || mz !== 0;
    const target = moving ? maxSpeed : 0;
    // the scooter picks up speed more gently than your legs do
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (riding ? 2.2 : 10)));
    const p = this.obj.position;
    if (moving) {
      const want = Math.atan2(-mx, -mz);
      let diff = want - this.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += diff * (1 - Math.exp(-dt * (riding ? 7 : 14)));
      this.dir = [-Math.sin(this.heading), -Math.cos(this.heading)];
    }
    if (this.speed > 0.05 && this.dir) {
      const step = this.speed * dt;
      const nx = p.x + this.dir[0] * step, nz = p.z + this.dir[1] * step;
      if (!blocked(nx, nz)) { p.x = nx; p.z = nz; }
      else if (!blocked(nx, p.z)) { p.x = nx; this.speed *= 0.9; }   // slide along walls
      else if (!blocked(p.x, nz)) { p.z = nz; this.speed *= 0.9; }
      else this.speed = 0;
    }
    this.body.rotation.y = this.heading;
    this.scooter.rotation.y = this.heading;

    // hop on / off the scooter
    this.ride += ((riding ? 1 : 0) - this.ride) * (1 - Math.exp(-dt * 10));
    const k = Math.max(0.001, this.ride);
    this.scooter.scale.setScalar(k);
    this.scooter.visible = this.ride > 0.02;

    if (this.ride > 0.5) {
      // standing on the deck, hands on the bar, back foot kicking now and then
      const pushing = moving && this.speed < maxSpeed * 0.92;
      this.kick += dt * (pushing ? 6 : 2.2);
      const kickAmt = pushing || Math.sin(this.kick * 0.25) > 0.6 ? Math.max(0, Math.sin(this.kick)) : 0;
      this.legL.rotation.x = 0.05;
      this.legR.rotation.x = -0.7 * kickAmt;
      this.armL.rotation.x = this.armR.rotation.x = 0.95;
      this.body.position.y = 0.17 + Math.sin(this.kick) * 0.02 * kickAmt;
      this.body.rotation.x = 0;
      return;
    }

    // walk cycle
    const s = Math.min(1, this.speed / 4.5);
    this.phase += dt * (4 + this.speed * 1.3);
    const sw = Math.sin(this.phase) * 0.7 * s;
    this.legL.rotation.x = sw; this.legR.rotation.x = -sw;
    this.armL.rotation.x = -sw * 0.8; this.armR.rotation.x = sw * 0.8;
    this.body.position.y = Math.abs(Math.sin(this.phase)) * 0.08 * s;
  }
}
