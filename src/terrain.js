import * as THREE from 'three';

// Heightmap loaded from data/terrain.bin. height(x, z) uses exactly the same
// triangle split as the terrain mesh, so things placed on it sit flush.
export class Terrain {
  static async load(base = 'data/') {
    const [meta, buf] = await Promise.all([
      fetch(base + 'terrain.json').then((r) => r.json()),
      fetch(base + 'terrain.bin').then((r) => r.arrayBuffer()),
    ]);
    return new Terrain(meta, new Uint16Array(buf));
  }

  constructor(meta, raw) {
    Object.assign(this, meta);
    this.H = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) this.H[i] = raw[i] / 10;
    this.maxX = this.minX + (this.w - 1) * this.step;
    this.maxZ = this.minZ + (this.h - 1) * this.step;
  }

  at(i, j) {
    i = Math.max(0, Math.min(this.w - 1, i));
    j = Math.max(0, Math.min(this.h - 1, j));
    return this.H[j * this.w + i];
  }

  height(x, z) {
    const gx = (x - this.minX) / this.step, gz = (z - this.minZ) / this.step;
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const a = this.at(i, j), b = this.at(i + 1, j), c = this.at(i, j + 1), d = this.at(i + 1, j + 1);
    if (fx + fz < 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }

  // Ground mesh with a painted texture (parks, fields, forests drawn on a canvas).
  mesh(texture) {
    const { w, h, step, minX, minZ } = this;
    const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i;
      pos[k * 3] = minX + i * step; pos[k * 3 + 1] = this.H[k]; pos[k * 3 + 2] = minZ + j * step;
      uv[k * 2] = i / (w - 1); uv[k * 2 + 1] = 1 - j / (h - 1);
    }
    const idx = new Uint32Array((w - 1) * (h - 1) * 6);
    let n = 0;
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx[n++] = a; idx[n++] = c; idx[n++] = b;
      idx[n++] = b; idx[n++] = c; idx[n++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: texture }));
    m.receiveShadow = true;
    return m;
  }

  // Canvas the same shape as the terrain; draw(ctx, toPx) paints onto it.
  canvas(size) {
    const ex = this.maxX - this.minX, ez = this.maxZ - this.minZ;
    const c = document.createElement('canvas');
    const k = size / Math.max(ex, ez);
    c.width = Math.round(ex * k); c.height = Math.round(ez * k);
    const sx = c.width / ex, sz = c.height / ez;
    return { c, ctx: c.getContext('2d'), toPx: (x, z) => [(x - this.minX) * sx, (z - this.minZ) * sz], scale: sx };
  }
}
