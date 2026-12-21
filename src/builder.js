import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hashStr, mulberry32 } from './projection.js';

function mergeColoredGeos(list) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    col.set(g.attributes.color.array, off * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function makeSampler(terrain) {
  const { gridRes, sizeM, heights } = terrain;
  const half = sizeM * 0.5;
  return (x, z) => {
    const fx = Math.max(0, Math.min(1, (x + half) / sizeM)) * (gridRes - 1);
    const fz = Math.max(0, Math.min(1, (z + half) / sizeM)) * (gridRes - 1);
    const x0 = Math.floor(fx), z0 = Math.floor(fz);
    const x1 = Math.min(gridRes - 1, x0 + 1), z1 = Math.min(gridRes - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    const h00 = heights[z0 * gridRes + x0], h10 = heights[z0 * gridRes + x1];
    const h01 = heights[z1 * gridRes + x0], h11 = heights[z1 * gridRes + x1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  };
}

function makeRibbonGeo(pts, width, sampleElev, extraY, bridge) {
  const pos = [], nor = [], col = [];
  const halfW = width * 0.5;
  const baseCol = new THREE.Color();
  const cHex = bridge ? 0xb4afa4 : (width <= 2.3 ? 0xc2b098 : 0x3b4048);
  baseCol.setHex(cHex);

  const count = pts.length;
  for (let i = 0; i < count - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len, nz = dx / len;
    const archA = bridge ? Math.sin((i / (count - 1)) * Math.PI) * 3.5 : 0;
    const archB = bridge ? Math.sin(((i + 1) / (count - 1)) * Math.PI) * 3.5 : 0;
    const ya = sampleElev(a[0], a[1]) + extraY + archA;
    const yb = sampleElev(b[0], b[1]) + extraY + archB;

    const p0 = [a[0] + nx * halfW, ya, a[1] + nz * halfW];
    const p1 = [a[0] - nx * halfW, ya, a[1] - nz * halfW];
    const p2 = [b[0] - nx * halfW, yb, b[1] - nz * halfW];
    const p3 = [b[0] + nx * halfW, yb, b[1] + nz * halfW];

    // Two outward (+Y) triangles
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) {
      nor.push(0, 1, 0);
      col.push(baseCol.r, baseCol.g, baseCol.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export class CityEngine3D {
  constructor(canvas, onStats) {
    this.canvas = canvas;
    this.onStats = onStats;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 4000);
    this.camera.position.set(160, 130, 210);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.hemi = new THREE.HemisphereLight(0xfff1dc, 0x3b4048, 0.9);
    this.sun = new THREE.DirectionalLight(0xffdfb0, 1.65);
    this.sun.position.set(-140, 220, 110);
    this.scene.add(this.hemi, this.sun);

    this.mats = [];
    this.wireOn = false;
    this.moodIdx = 0;
    this.moods = ['Golden', 'Noon', 'Night'];
    this.applyMood(0);

    this.clock = new THREE.Clock();
    this.frames = 0; this.timer = 0; this.smoothMs = 16.6;
    this.summaryText = 'No snapshot loaded';
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.loop();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(r.width, r.height, false);
  }

  applyMood(idx) {
    this.moodIdx = idx % 3;
    const cfg = [
      { bg: 0x625648, fog: 0.0014, sc: 0xffd7a3, si: 1.7, hc: 0xfff0d8, hi: 0.9 },
      { bg: 0xbcd4e8, fog: 0.0011, sc: 0xffffff, si: 1.6, hc: 0xffffff, hi: 1.0 },
      { bg: 0x0b1120, fog: 0.0022, sc: 0x7ca6dc, si: 0.75, hc: 0x2a3b5c, hi: 0.55 }
    ][this.moodIdx];
    this.scene.background = new THREE.Color(cfg.bg);
    this.scene.fog = new THREE.FogExp2(cfg.bg, cfg.fog);
    this.sun.color.setHex(cfg.sc); this.sun.intensity = cfg.si;
    this.hemi.color.setHex(cfg.hc); this.hemi.intensity = cfg.hi;
    return this.moods[this.moodIdx];
  }

  toggleWire() {
    this.wireOn = !this.wireOn;
    for (const m of this.mats) m.wireframe = this.wireOn;
    return this.wireOn;
  }

  resetCamera() {
    this.camera.position.set(160, 130, 210);
    this.controls.target.set(0, 6, 0);
    this.controls.update();
  }

  buildCity(snap) {
    while (this.root.children.length) {
      const obj = this.root.children.pop();
      obj.geometry?.dispose?.();
    }
    this.mats = [];

    const { terrain, buildings, roads, waters, parks, trees } = snap;
    const sample = makeSampler(terrain);
    const { sizeM, gridRes, heights } = terrain;

    // 1. Terrain Heightfield (1 draw call)
    const tGeo = new THREE.PlaneGeometry(sizeM, sizeM, gridRes - 1, gridRes - 1);
    tGeo.rotateX(-Math.PI / 2);
    const tPos = tGeo.attributes.position;
    const tCol = new Float32Array(tPos.count * 3);
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i), z = tPos.getZ(i);
      const y = sample(x, z);
      tPos.setY(i, y);
      const tint = 0.50 + Math.max(-0.08, Math.min(0.12, y * 0.004));
      tCol[i * 3] = tint * 0.94; tCol[i * 3 + 1] = tint * 0.90; tCol[i * 3 + 2] = tint * 0.82;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
    tGeo.computeVertexNormals();
    const tMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mats.push(tMat);
    this.root.add(new THREE.Mesh(tGeo, tMat));

    // 2. Parks (merged 1 draw call)
    const parkGeos = [];
    for (const pk of parks || []) {
      try {
        const s = new THREE.Shape();
        pk.pts.forEach(([x, z], idx) => { if (idx === 0) s.moveTo(x, -z); else s.lineTo(x, -z); });
        const g = new THREE.ShapeGeometry(s);
        g.rotateX(-Math.PI / 2);
        const p = g.toNonIndexed(), pos = p.attributes.position;
        const c = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, sample(pos.getX(i), pos.getZ(i)) + 0.08);
          c[i * 3] = 0.34; c[i * 3 + 1] = 0.52; c[i * 3 + 2] = 0.32;
        }
        p.setAttribute('color', new THREE.BufferAttribute(c, 3));
        p.computeVertexNormals(); parkGeos.push(p);
      } catch {}
    }
    if (parkGeos.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true });
      this.mats.push(m); this.root.add(new THREE.Mesh(mergeColoredGeos(parkGeos), m));
    }

    // 3. Water bodies (merged 1 draw call)
    const waterGeos = [];
    for (const wt of waters || []) {
      if (!wt.closed) {
        waterGeos.push(makeRibbonGeo(wt.pts, 12, sample, -0.25, false));
        continue;
      }
      try {
        const s = new THREE.Shape();
        wt.pts.forEach(([x, z], i) => { if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z); });
        const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
        const p = g.toNonIndexed(), pos = p.attributes.position;
        const c = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, sample(pos.getX(i), pos.getZ(i)) - 0.15);
          c[i * 3] = 0.18; c[i * 3 + 1] = 0.42; c[i * 3 + 2] = 0.56;
        }
        p.setAttribute('color', new THREE.BufferAttribute(c, 3));
        p.computeVertexNormals(); waterGeos.push(p);
      } catch {}
    }
    if (waterGeos.length) {
      const m = new THREE.MeshLambertMaterial({ color: 0x3b7ca0, transparent: true, opacity: 0.88 });
      this.mats.push(m); this.root.add(new THREE.Mesh(mergeColoredGeos(waterGeos), m));
    }

    // 4. Roads, Pathways, Steps & Bridges (merged 1 draw call!)
    const roadGeos = [];
    for (const r of roads || []) {
      const extraY = r.bridge ? 1.8 : (r.steps ? 0.25 : 0.16 + Math.min(0.1, r.layer * 0.05));
      const g = makeRibbonGeo(r.pts, r.width, sample, extraY, r.bridge);
      if (g.attributes.position.count > 0) roadGeos.push(g);
    }
    if (roadGeos.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true });
      this.mats.push(m); this.root.add(new THREE.Mesh(mergeColoredGeos(roadGeos), m));
    }

    // 5. Buildings with -4m foundation skirts & baked street-canyon AO (1 draw call!)
    const bGeos = [];
    const palette = [0xe8dfd3, 0xd9cbb8, 0xcab5a0, 0xbfcfdb, 0xd5c4ae, 0xc8a48c];
    for (const b of buildings || []) {
      try {
        let minY = Infinity, maxY = -Infinity;
        const s = new THREE.Shape();
        b.pts.forEach(([x, z], i) => {
          const y = sample(x, z);
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z);
        });
        const baseY = minY - 4.0;
        const totalH = (maxY - baseY) + b.height;
        const raw = new THREE.ExtrudeGeometry(s, { depth: totalH, bevelEnabled: false });
        raw.rotateX(-Math.PI / 2);
        raw.translate(0, baseY, 0);
        const g = raw.toNonIndexed();
        g.computeVertexNormals();

        const rnd = mulberry32(hashStr(String(b.id)));
        const tint = new THREE.Color(palette[Math.floor(rnd() * palette.length)]);
        const pos = g.attributes.position, nor = g.attributes.normal;
        const col = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          const py = pos.getY(i), ny = nor.getY(i);
          const ao = ny > 0.7 ? 1.04 : (0.66 + 0.34 * Math.min(1, Math.max(0, (py - minY) / 14)));
          col[i * 3] = tint.r * ao;
          col[i * 3 + 1] = tint.g * ao;
          col[i * 3 + 2] = tint.b * ao;
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        bGeos.push(g);
      } catch {}
    }
    if (bGeos.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true });
      this.mats.push(m); this.root.add(new THREE.Mesh(mergeColoredGeos(bGeos), m));
    }

    // 6. Instanced Trees (1 draw call for all mapped trees!)
    if (trees && trees.length) {
      const trunkGeo = new THREE.ConeGeometry(1.9, 6.5, 6);
      trunkGeo.translate(0, 4.2, 0);
      const treeMat = new THREE.MeshLambertMaterial({ color: 0x3f7540 });
      this.mats.push(treeMat);
      const inst = new THREE.InstancedMesh(trunkGeo, treeMat, trees.length);
      const dummy = new THREE.Object3D();
      trees.forEach(([x, z], i) => {
        const y = sample(x, z);
        const sc = 0.75 + (i % 5) * 0.14;
        dummy.position.set(x, y, z); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      this.root.add(inst);
    }

    this.summaryText = `${buildings.length} bldgs · ${roads.length} roads · ${trees.length} trees`;
    this.resetCamera();
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    const dt = this.clock.getDelta();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.timer += dt;
    this.smoothMs = this.smoothMs + (dt * 1000 - this.smoothMs) * 0.12;
    if (this.timer >= 0.45) {
      const fps = Math.round(this.frames / this.timer);
      this.frames = 0; this.timer = 0;
      this.onStats?.({
        fps, ms: this.smoothMs.toFixed(1),
        dc: this.renderer.info.render.calls,
        tri: (this.renderer.info.render.triangles / 1000).toFixed(1) + 'k',
        summary: this.summaryText
      });
    }
  }
}
