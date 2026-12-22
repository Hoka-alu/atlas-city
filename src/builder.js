import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hashStr, mulberry32 } from './projection.js';

function mergeGeos(list, withUV = false) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const uv = withUV ? new Float32Array(total * 2) : null;
  let off = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, off * 3);
    else for (let i = 0; i < n * 3; i++) col[off * 3 + i] = 1;
    if (withUV && g.attributes.uv) uv.set(g.attributes.uv.array, off * 2);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (withUV) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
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
    return (heights[z0 * gridRes + x0] * (1 - tx) + heights[z0 * gridRes + x1] * tx) * (1 - tz)
         + (heights[z1 * gridRes + x0] * (1 - tx) + heights[z1 * gridRes + x1] * tx) * tz;
  };
}

// Procedural Window Facade Texture Atlas (world-space tiled per 12m wide x 12.8m / 4 floors tall!)
function makeFacadeTexture(nightMode = false) {
  const W = 512, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e8e2d9'; ctx.fillRect(0, 0, W, H);

  // Subtle plaster/concrete tonal grain
  for (let i = 0; i < 4500; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect((i * 197) % W, (i * 317) % H, 3, 2);
  }
  // 4 horizontal floor slabs + subtle cornice drip shadows
  const rows = 4, cols = 4;
  const cw = W / cols, rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    ctx.fillStyle = 'rgba(30,26,22,0.16)'; ctx.fillRect(0, y0, W, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(0, y0 + 6, W, 3);
    for (let cl = 0; cl < cols; cl++) {
      const x0 = cl * cw;
      const lit = ((r * 7 + cl * 13) % 5 === 0) || (r === 3 && cl % 2 === 0);
      const wx = x0 + 18, wy = y0 + 22, ww = cw - 36, wh = rh - 44;
      // Window recess frame
      ctx.fillStyle = '#393f46'; ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // Window glazing
      const wg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (nightMode && lit) {
        wg.addColorStop(0, '#ffe4a6'); wg.addColorStop(1, '#c98a3b');
      } else if (nightMode) {
        wg.addColorStop(0, '#182438'); wg.addColorStop(1, '#0e1624');
      } else {
        wg.addColorStop(0, '#5a7890'); wg.addColorStop(0.55, '#3b5368'); wg.addColorStop(1, '#263442');
      }
      ctx.fillStyle = wg; ctx.fillRect(wx, wy, ww, wh);
      // Crisp mullions + interior curtain line
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(wx + ww * 0.48, wy, 3, wh);
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(wx, wy + wh * 0.45, ww, 2);
      // Window sill
      ctx.fillStyle = '#d4cdc2'; ctx.fillRect(wx - 6, wy + wh + 2, ww + 12, 6);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// Procedural Asphalt Road Texture with crisp dashed lane line & edge shoulders
function makeRoadTexture() {
  const W = 256, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#333840'; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect((i * 157) % W, (i * 293) % H, 2, 2);
  }
  // Subtle shoulder edge stripes
  ctx.fillStyle = 'rgba(235,230,220,0.55)';
  ctx.fillRect(10, 0, 5, H); ctx.fillRect(W - 15, 0, 5, H);
  // Crisp dashed center divider
  ctx.fillStyle = 'rgba(248,216,138,0.78)';
  ctx.fillRect(W / 2 - 4, 24, 8, 86);
  ctx.fillRect(W / 2 - 4, 152, 8, 86);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// Gradient Atmospheric Sky Dome
function makeSkyDome(moodIdx) {
  const c = document.createElement('canvas'); c.width = 16; c.height = 128;
  const ctx = c.getContext('2d'), g = ctx.createLinearGradient(0, 0, 0, 128);
  if (moodIdx === 0) { // Golden Hour
    g.addColorStop(0.0, '#3e5e7a'); g.addColorStop(0.38, '#a69a88');
    g.addColorStop(0.54, '#e9be8d'); g.addColorStop(0.75, '#7a6856'); g.addColorStop(1.0, '#463c32');
  } else if (moodIdx === 1) { // Noon
    g.addColorStop(0.0, '#4d88c4'); g.addColorStop(0.45, '#b6d5ed');
    g.addColorStop(0.58, '#dbe6ed'); g.addColorStop(1.0, '#8d969c');
  } else { // Night
    g.addColorStop(0.0, '#070c1a'); g.addColorStop(0.45, '#162138');
    g.addColorStop(0.56, '#28253d'); g.addColorStop(1.0, '#090c14');
  }
  ctx.fillStyle = g; ctx.fillRect(0, 0, 16, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Subdivide every polyline every ~6m so roads hug terrain ridges with ZERO clipping!
function subdividePts(pts, maxSeg = 6.0) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function buildRibbon(pts, width, sample, extraY, bridge, colorHex, withUV = false) {
  const dPts = subdividePts(pts, 6.0);
  const pos = [], nor = [], col = [], uv = [];
  const halfW = width * 0.5, c = new THREE.Color(colorHex);
  let dist = 0;

  for (let i = 0; i < dPts.length - 1; i++) {
    const a = dPts[i], b = dPts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len, nz = dx / len;
    const arcA = bridge ? Math.sin((i / (dPts.length - 1)) * Math.PI) * 4.2 : 0;
    const arcB = bridge ? Math.sin(((i + 1) / (dPts.length - 1)) * Math.PI) * 4.2 : 0;
    const ya = sample(a[0], a[1]) + extraY + arcA;
    const yb = sample(b[0], b[1]) + extraY + arcB;

    const p0 = [a[0] + nx * halfW, ya, a[1] + nz * halfW];
    const p1 = [a[0] - nx * halfW, ya, a[1] - nz * halfW];
    const p2 = [b[0] - nx * halfW, yb, b[1] - nz * halfW];
    const p3 = [b[0] + nx * halfW, yb, b[1] + nz * halfW];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
    if (withUV) {
      const u0 = dist / 14, u1 = (dist + len) / 14;
      uv.push(0, u0, 1, u1, 1, u0, 0, u0, 0, u1, 1, u1);
    }
    dist += len;
  }

  // Smooth circular cap discs at interior/end joints for seamless rounded intersections!
  if (width >= 4.0) {
    const segs = 8;
    for (let i = 0; i < dPts.length; i += Math.max(1, dPts.length - 1)) {
      const p = dPts[i], y = sample(p[0], p[1]) + extraY - 0.004;
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2;
        pos.push(p[0], y, p[1], p[0] + Math.sin(a1) * halfW, y, p[1] + Math.cos(a1) * halfW, p[0] + Math.sin(a0) * halfW, y, p[1] + Math.cos(a0) * halfW);
        for (let k = 0; k < 3; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
        if (withUV) uv.push(0.25, 0.25, 0.25, 0.25, 0.25, 0.25);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (withUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// True stepped stone staircase geometry (amazing on Porto slopes!)
function buildSteps(pts, width, sample) {
  const pos = [], nor = [], col = [];
  const halfW = width * 0.5, c = new THREE.Color(0xc8bfb0);
  const a = pts[0], b = pts[pts.length - 1];
  const ya = sample(a[0], a[1]), yb = sample(b[0], b[1]);
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
  if (len < 0.5) return new THREE.BufferGeometry();
  const count = Math.max(4, Math.min(60, Math.round(Math.max(Math.abs(yb - ya) / 0.18, len / 0.45))));
  const nx = -dz / len, nz = dx / len;
  for (let i = 0; i < count; i++) {
    const t0 = i / count, t1 = (i + 1) / count;
    const x0 = lerp(a[0], b[0], t0), z0 = lerp(a[1], b[1], t0);
    const x1 = lerp(a[0], b[0], t1), z1 = lerp(a[1], b[1], t1);
    const y = lerp(ya, yb, t1) + 0.18;
    const p0 = [x0 + nx * halfW, y, z0 + nz * halfW], p1 = [x0 - nx * halfW, y, z0 - nz * halfW];
    const p2 = [x1 - nx * halfW, y, z1 - nz * halfW], p3 = [x1 + nx * halfW, y, z1 + nz * halfW];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const lerp = (a, b, t) => a + (b - a) * t;

export class CityEngine3D {
  constructor(canvas, onStats) {
    this.canvas = canvas; this.onStats = onStats;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 1, 0.5, 4500);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2200, 16, 12),
      new THREE.MeshBasicMaterial({ map: makeSkyDome(0), side: THREE.BackSide, fog: false })
    );
    this.scene.add(this.skyMesh);

    this.hemi = new THREE.HemisphereLight(0xfff1dc, 0x3f434a, 0.95);
    this.sun = new THREE.DirectionalLight(0xffdfb0, 1.65);
    this.sun.position.set(-160, 230, 120);
    this.scene.add(this.hemi, this.sun);

    this.roadTex = makeRoadTexture();
    this.facadeDay = makeFacadeTexture(false);
    this.facadeNight = makeFacadeTexture(true);
    this.wallMat = null; this.lampGlowMat = null;
    this.mats = []; this.wireOn = false; this.moodIdx = 0; this.moods = ['Golden', 'Noon', 'Night'];
    this.applyMood(0);

    this.clock = new THREE.Clock(); this.frames = 0; this.timer = 0; this.smoothMs = 16.6;
    this.summaryText = 'No snapshot loaded';
    this.resize(); window.addEventListener('resize', () => this.resize());
    this.loop();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(r.width, r.height, false);
  }

  applyMood(idx) {
    this.moodIdx = idx % 3;
    const cfg = [
      { bg: 0x7a6a58, fog: 0.0012, sc: 0xffd7a3, si: 1.75, hc: 0xfff0d8, hi: 0.95, night: false },
      { bg: 0xc2d8ea, fog: 0.0010, sc: 0xffffff, si: 1.65, hc: 0xffffff, hi: 1.05, night: false },
      { bg: 0x0b1222, fog: 0.0018, sc: 0x7ca6dc, si: 0.72, hc: 0x263858, hi: 0.55, night: true }
    ][this.moodIdx];
    this.skyMesh.material.map?.dispose();
    this.skyMesh.material.map = makeSkyDome(this.moodIdx);
    this.scene.fog = new THREE.FogExp2(cfg.bg, cfg.fog);
    this.sun.color.setHex(cfg.sc); this.sun.intensity = cfg.si;
    this.hemi.color.setHex(cfg.hc); this.hemi.intensity = cfg.hi;
    if (this.wallMat) { this.wallMat.map = cfg.night ? this.facadeNight : this.facadeDay; this.wallMat.needsUpdate = true; }
    if (this.lampGlowMat) this.lampGlowMat.color.setHex(cfg.night ? 0xffe49c : 0xe5dcd0);
    return this.moods[this.moodIdx];
  }

  toggleWire() {
    this.wireOn = !this.wireOn;
    for (const m of this.mats) m.wireframe = this.wireOn;
    return this.wireOn;
  }

  resetCamera() {
    this.camera.position.set(145, 95, 185);
    this.controls.target.set(0, 8, 0);
    this.controls.update();
  }

  buildCity(snap) {
    while (this.root.children.length) {
      const o = this.root.children.pop(); o.geometry?.dispose?.();
    }
    this.mats = [];

    const { terrain, buildings, roads, waters, parks, lots, walls, trees, meta } = snap;
    const sample = makeSampler(terrain);
    const { sizeM, gridRes } = terrain;
    const isTropical = Math.abs(meta?.centerLat || 0) < 23;

    // 1. Terrain Heightfield
    const tGeo = new THREE.PlaneGeometry(sizeM, sizeM, gridRes - 1, gridRes - 1);
    tGeo.rotateX(-Math.PI / 2);
    const tPos = tGeo.attributes.position, tCol = new Float32Array(tPos.count * 3);
    for (let i = 0; i < tPos.count; i++) {
      const y = sample(tPos.getX(i), tPos.getZ(i)); tPos.setY(i, y);
      const t = 0.56 + Math.max(-0.06, Math.min(0.10, y * 0.004));
      tCol[i * 3] = t * 0.94; tCol[i * 3 + 1] = t * 0.89; tCol[i * 3 + 2] = t * 0.78;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3)); tGeo.computeVertexNormals();
    const tMat = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(tMat);
    this.root.add(new THREE.Mesh(tGeo, tMat));

    // 2. Parks, Parking Lots & Water
    const flatPoly = (items, yOff, hex) => {
      const list = [], c = new THREE.Color(hex);
      for (const it of items || []) {
        try {
          const s = new THREE.Shape();
          it.pts.forEach(([x, z], i) => { if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z); });
          const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
          const p = g.toNonIndexed(), pos = p.attributes.position, col = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) { pos.setY(i, sample(pos.getX(i), pos.getZ(i)) + yOff); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
          p.setAttribute('color', new THREE.BufferAttribute(col, 3)); p.computeVertexNormals(); list.push(p);
        } catch {}
      }
      return list;
    };
    const groundOverlays = [...flatPoly(parks, 0.07, 0x4f7d47), ...flatPoly(lots, 0.11, 0x494d54)];
    if (groundOverlays.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m);
      this.root.add(new THREE.Mesh(mergeGeos(groundOverlays), m));
    }
    const wGeos = [];
    for (const wt of waters || []) {
      if (!wt.closed) wGeos.push(buildRibbon(wt.pts, 12, sample, -0.18, false, 0x2c6e91));
      else wGeos.push(...flatPoly([wt], -0.12, 0x2c6e91));
    }
    if (wGeos.length) {
      const m = new THREE.MeshLambertMaterial({ color: 0x3b7ca0, transparent: true, opacity: 0.88 }); this.mats.push(m);
      this.root.add(new THREE.Mesh(mergeGeos(wGeos), m));
    }

    // 3. Roads (Textured Asphalt w/ Lanes), Raised Sidewalks/Curbs, Stairs & Bridge Piers!
    const roadGeos = [], curbGeos = [], stepGeos = [], pierGeos = [];
    const lampSpots = [], autoTrees = [...(trees || [])];
    const halfBox = sizeM * 0.48;

    for (const r of roads || []) {
      const rank = r.rank ?? 1;
      const isVehicular = r.width >= 3.5 && !r.steps;
      const rOff = r.bridge ? 2.0 : (0.28 + rank * 0.018);

      if (r.steps) {
        stepGeos.push(buildSteps(r.pts, r.width, sample));
        continue;
      }
      if (isVehicular) {
        // Raised concrete sidewalk & beveled curb apron underneath road!
        curbGeos.push(buildRibbon(r.pts, r.width + 2.8, sample, rOff - 0.08, r.bridge, 0xbab1a3, false));
        roadGeos.push(buildRibbon(r.pts, r.width, sample, rOff, r.bridge, 0xffffff, true));

        // Space streetlights & tropical/avenue trees neatly along primary–residential sidewalks
        if (!r.bridge && r.width >= 5.2) {
          let acc = 0, tAcc = 0;
          for (let i = 0; i < r.pts.length - 1; i++) {
            const a = r.pts[i], b = r.pts[i + 1];
            const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
            if (len < 1) continue;
            const nx = -dz / len, nz = dx / len, ang = Math.atan2(dx, dz);
            acc += len; tAcc += len;
            const sx = a[0] + dx * 0.5 + nx * (r.width * 0.5 + 1.1);
            const sz = a[1] + dz * 0.5 + nz * (r.width * 0.5 + 1.1);
            if (Math.abs(sx) < halfBox && Math.abs(sz) < halfBox) {
              if (acc >= 26 && lampSpots.length < 70) { acc = 0; lampSpots.push([sx, sz, ang]); }
              if (tAcc >= 30 && autoTrees.length < 160) { tAcc = 0; autoTrees.push([sx + nx * 1.4, sz + nz * 1.4]); }
            }
          }
        }
        // Bridge piers dropping straight to terrain
        if (r.bridge && r.pts.length >= 2) {
          const dPts = subdividePts(r.pts, 18);
          for (let i = 1; i < dPts.length - 1; i++) {
            const p = dPts[i], ty = sample(p[0], p[1]);
            const topY = ty + rOff + Math.sin((i / (dPts.length - 1)) * Math.PI) * 4.2;
            const h = Math.max(1, topY - (ty - 2));
            const pg = new THREE.CylinderGeometry(0.9, 1.1, h, 8);
            pg.translate(p[0], ty - 2 + h * 0.5, p[1]);
            pierGeos.push(pg.toNonIndexed());
          }
        }
      } else {
        curbGeos.push(buildRibbon(r.pts, r.width, sample, 0.20, r.bridge, 0xc8b9a3, false));
      }
    }
    if (curbGeos.length) { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(curbGeos), m)); }
    if (roadGeos.length) { const m = new THREE.MeshLambertMaterial({ map: this.roadTex }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(roadGeos, true), m)); }
    if (stepGeos.length) { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(stepGeos), m)); }
    if (pierGeos.length) { const m = new THREE.MeshLambertMaterial({ color: 0x999286 }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(pierGeos), m)); }

    // 4. Lagos/Abuja Compound Perimeter Walls (`barrier=wall/fence`)
    const wallGeos = [];
    for (const wl of walls || []) {
      for (let i = 0; i < wl.pts.length - 1; i++) {
        const a = wl.pts[i], b = wl.pts[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 0.8) continue;
        const ya = sample(a[0], a[1]), yb = sample(b[0], b[1]), yc = Math.max(ya, yb);
        const wg = new THREE.BoxGeometry(len, wl.h + 1.0, 0.35);
        wg.rotateY(-Math.atan2(dz, dx));
        wg.translate((a[0] + b[0]) * 0.5, yc + wl.h * 0.5 - 0.5, (a[1] + b[1]) * 0.5);
        wallGeos.push(wg.toNonIndexed());
      }
    }
    if (wallGeos.length) { const m = new THREE.MeshLambertMaterial({ color: 0xd4c8b8 }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(wallGeos), m)); }

    // 5. Buildings — Split into Textured Window Walls (world-space UVs!) & Clean Roof Caps
    const wallGeos = [], roofGeos = [];
    const wallPal = [0xefe8de, 0xe2d3be, 0xd4bea6, 0xcbd8e2, 0xe0ccb4, 0xd8b49b];
    const roofPal = [0x7e766b, 0x6e6860, 0x9c6e58, 0x646b73];

    for (const b of buildings || []) {
      try {
        let minY = Infinity, maxY = -Infinity;
        const s = new THREE.Shape();
        b.pts.forEach(([x, z], i) => {
          const y = sample(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z);
        });
        const baseY = minY - 4.0, totalH = (maxY - baseY) + b.height;
        const raw = new THREE.ExtrudeGeometry(s, { depth: totalH, bevelEnabled: false });
        raw.rotateX(-Math.PI / 2); raw.translate(0, baseY, 0);
        const g = raw.toNonIndexed(); g.computeVertexNormals();

        const rnd = mulberry32(hashStr(String(b.id)));
        const wTint = new THREE.Color(wallPal[Math.floor(rnd() * wallPal.length)]);
        const rTint = new THREE.Color(roofPal[Math.floor(rnd() * roofPal.length)]);
        const pos = g.attributes.position.array, nor = g.attributes.normal.array;

        const wp = [], wn = [], wc = [], wu = [];
        const rp = [], rn = [], rc = [];
        for (let i = 0; i < pos.length; i += 9) {
          const ny = (nor[i + 1] + nor[i + 4] + nor[i + 7]) / 3;
          if (ny > 0.65) {
            for (let k = 0; k < 3; k++) {
              const o = i + k * 3;
              rp.push(pos[o], pos[o + 1], pos[o + 2]);
              rn.push(nor[o], nor[o + 1], nor[o + 2]);
              rc.push(rTint.r, rTint.g, rTint.b);
            }
          } else if (ny > -0.65) {
            const useX = Math.abs(nor[i + 2]) > Math.abs(nor[i]);
            for (let k = 0; k < 3; k++) {
              const o = i + k * 3;
              const px = pos[o], py = pos[o + 1], pz = pos[o + 2];
              const ao = 0.62 + 0.38 * Math.min(1, Math.max(0, (py - minY) / 14));
              wp.push(px, py, pz); wn.push(nor[o], nor[o + 1], nor[o + 2]);
              wc.push(wTint.r * ao, wTint.g * ao, wTint.b * ao);
              wu.push((useX ? px : pz) / 12.0, (py - minY) / 12.8);
            }
          }
        }
        if (wp.length) {
          const wg = new THREE.BufferGeometry();
          wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
          wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
          wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
          wg.setAttribute('uv', new THREE.Float32BufferAttribute(wu, 2));
          wallGeos.push(wg);
        }
        if (rp.length) {
          const rg = new THREE.BufferGeometry();
          rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
          rg.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3));
          rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3));
          roofGeos.push(rg);
        }
      } catch {}
    }
    if (wallGeos.length) {
      this.wallMat = new THREE.MeshLambertMaterial({ map: this.moodIdx === 2 ? this.facadeNight : this.facadeDay, vertexColors: true });
      this.mats.push(this.wallMat); this.root.add(new THREE.Mesh(mergeGeos(wallGeos, true), this.wallMat));
    }
    if (roofGeos.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m);
      this.root.add(new THREE.Mesh(mergeGeos(roofGeos), m));
    }

    // 6. Instanced Roadside Streetlights (2 draw calls!)
    if (lampSpots.length) {
      const poleG = new THREE.CylinderGeometry(0.09, 0.14, 7.2, 6); poleG.translate(0, 3.6, 0);
      const headG = new THREE.BoxGeometry(0.35, 0.18, 0.75); headG.translate(0, 7.2, 0.35);
      const pMat = new THREE.MeshLambertMaterial({ color: 0x2c323a });
      this.lampGlowMat = new THREE.MeshBasicMaterial({ color: this.moodIdx === 2 ? 0xffe49c : 0xe5dcd0 });
      this.mats.push(pMat);
      const poles = new THREE.InstancedMesh(poleG, pMat, lampSpots.length);
      const heads = new THREE.InstancedMesh(headG, this.lampGlowMat, lampSpots.length);
      const dummy = new THREE.Object3D();
      lampSpots.forEach(([x, z, ang], i) => {
        dummy.position.set(x, sample(x, z), z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix); heads.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(poles, heads);
    }

    // 7. Instanced Trees (Tropical Palms in Lagos/Abuja vs Broadleaves in Europe/Tokyo!)
    if (autoTrees.length) {
      const trunkG = new THREE.CylinderGeometry(0.18, 0.28, isTropical ? 7.0 : 3.2, 6);
      trunkG.translate(0, isTropical ? 3.5 : 1.6, 0);
      const leafG = isTropical ? new THREE.DodecahedronGeometry(2.1, 0) : new THREE.IcosahedronGeometry(2.5, 0);
      if (isTropical) leafG.scale(1.25, 0.55, 1.25);
      leafG.translate(0, isTropical ? 7.0 : 4.6, 0);

      const trMat = new THREE.MeshLambertMaterial({ color: 0x5c4632 });
      const lfMat = new THREE.MeshLambertMaterial({ color: isTropical ? 0x3b7638 : 0x45743e });
      this.mats.push(trMat, lfMat);
      const trunks = new THREE.InstancedMesh(trunkG, trMat, autoTrees.length);
      const leaves = new THREE.InstancedMesh(leafG, lfMat, autoTrees.length);
      const dummy = new THREE.Object3D();
      autoTrees.forEach(([x, z], i) => {
        const sc = 0.72 + (i % 5) * 0.13;
        dummy.position.set(x, sample(x, z), z); dummy.rotation.set(0, i * 1.1, 0); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix); leaves.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(trunks, leaves);
    }

    this.summaryText = `${buildings.length} bldgs · ${roads.length} roads · ${autoTrees.length} trees · ${lampSpots.length} lamps`;
    this.resetCamera();
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    const dt = this.clock.getDelta();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.timer += dt;
    this.smoothMs += (dt * 1000 - this.smoothMs) * 0.12;
    if (this.timer >= 0.45) {
      const fps = Math.round(this.frames / this.timer); this.frames = 0; this.timer = 0;
      this.onStats?.({ fps, ms: this.smoothMs.toFixed(1), dc: this.renderer.info.render.calls, tri: (this.renderer.info.render.triangles / 1000).toFixed(1) + 'k', summary: this.summaryText });
    }
  }
}
