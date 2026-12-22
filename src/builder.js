import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hashStr, mulberry32 } from './projection.js';

const lerp = (a, b, t) => a + (b - a) * t;

function mergeGeos(list, withUV = false) {
  const valid = list.filter(g => g?.attributes?.position?.count > 0);
  let total = 0;
  for (const g of valid) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const uv = withUV ? new Float32Array(total * 2) : null;
  let off = 0;
  for (const g of valid) {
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
  const safeH = heights.map(h => Math.max(-45, Math.min(120, Number.isFinite(h) ? h : 0)));
  return (x, z) => {
    const fx = Math.max(0, Math.min(1, (x + half) / sizeM)) * (gridRes - 1);
    const fz = Math.max(0, Math.min(1, (z + half) / sizeM)) * (gridRes - 1);
    const x0 = Math.floor(fx), z0 = Math.floor(fz);
    const x1 = Math.min(gridRes - 1, x0 + 1), z1 = Math.min(gridRes - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    return (safeH[z0 * gridRes + x0] * (1 - tx) + safeH[z0 * gridRes + x1] * tx) * (1 - tz)
         + (safeH[z1 * gridRes + x0] * (1 - tx) + safeH[z1 * gridRes + x1] * tx) * tz;
  };
}

// Clip line segments strictly to [-half, +half] so roads NEVER float out past the tile edge!
function clipSeg(a, b, half) {
  let x0 = a[0], z0 = a[1], x1 = b[0], z1 = b[1];
  const dx = x1 - x0, dz = z1 - z0;
  let t0 = 0, t1 = 1;
  const checks = [[-dx, x0 + half], [dx, half - x0], [-dz, z0 + half], [dz, half - z0]];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) { if (q < 0) return null; }
    else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [[x0 + t0 * dx, z0 + t0 * dz], [x0 + t1 * dx, z0 + t1 * dz]];
}

function clipPolyline(pts, half) {
  const runs = [];
  let cur = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = clipSeg(pts[i], pts[i + 1], half);
    if (!seg) {
      if (cur.length >= 2) runs.push(cur);
      cur = [];
      continue;
    }
    if (!cur.length) cur.push(seg[0], seg[1]);
    else if (Math.hypot(cur[cur.length - 1][0] - seg[0][0], cur[cur.length - 1][1] - seg[0][1]) < 0.25) cur.push(seg[1]);
    else { runs.push(cur); cur = [seg[0], seg[1]]; }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

// Day + Night + Glowing Emissive Window Atlas (fixes dark Night mode!)
function makeFacadeTextures() {
  const W = 512, H = 512;
  const makeOne = (mode) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const isEm = mode === 'emissive', isNight = mode === 'night', isSolar = mode === 'solar';
    ctx.fillStyle = isEm ? '#000000' : (isNight ? '#283142' : (isSolar ? '#f4efe7' : '#e8e2d9'));
    ctx.fillRect(0, 0, W, H);
    if (!isEm) {
      for (let i = 0; i < 4200; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.032)' : 'rgba(255,255,255,0.04)';
        ctx.fillRect((i * 197) % W, (i * 317) % H, 3, 2);
      }
    }
    const rows = 4, cols = 4, cw = W / cols, rh = H / rows;
    for (let r = 0; r < rows; r++) {
      const y0 = r * rh;
      if (!isEm) {
        ctx.fillStyle = isSolar ? 'rgba(182,126,78,0.55)' : 'rgba(30,26,22,0.18)';
        ctx.fillRect(0, y0, W, 7);
        if (isSolar && r % 2 === 1) { ctx.fillStyle = '#3b7f48'; ctx.fillRect(0, y0 + 7, W, 10); }
      }
      for (let cl = 0; cl < cols; cl++) {
        const x0 = cl * cw;
        const lit = ((r * 7 + cl * 13) % 3 === 0) || (r === 3 && cl % 2 === 0);
        const wx = x0 + 16, wy = y0 + 22, ww = cw - 32, wh = rh - 44;
        if (!isEm) { ctx.fillStyle = isSolar ? '#a8784e' : '#323840'; ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8); }
        if (isEm) {
          if (lit) {
            ctx.fillStyle = (r + cl) % 4 === 0 ? '#9ceeff' : '#ffd27a';
            ctx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
            ctx.fillStyle = '#000000'; ctx.fillRect(wx + ww * 0.48, wy, 4, wh);
          }
        } else if (isNight) {
          ctx.fillStyle = lit ? '#e8b664' : '#141e30';
          ctx.fillRect(wx, wy, ww, wh);
        } else {
          const wg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
          if (isSolar) { wg.addColorStop(0, '#78bdd4'); wg.addColorStop(1, '#325a70'); }
          else { wg.addColorStop(0, '#62839e'); wg.addColorStop(0.55, '#3b5368'); wg.addColorStop(1, '#253340'); }
          ctx.fillStyle = wg; ctx.fillRect(wx, wy, ww, wh);
          ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(wx + ww * 0.48, wy, 3, wh);
          ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(wx, wy + wh * 0.44, ww, 2);
          ctx.fillStyle = isSolar ? '#efe5d8' : '#d2cbc0'; ctx.fillRect(wx - 6, wy + wh + 2, ww + 12, 6);
        }
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  };
  return { day: makeOne('day'), night: makeOne('night'), solar: makeOne('solar'), emissive: makeOne('emissive') };
}

function makeGroundTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = '#c9bfae'; ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 4500; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(92,110,78,0.10)' : (i % 2 === 0 ? 'rgba(0,0,0,0.05)' : 'rgba(255,248,236,0.06)');
    ctx.fillRect((i * 193) % S, (i * 337) % S, 3, 3);
  }
  ctx.strokeStyle = 'rgba(85,78,68,0.12)'; ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 128, 128); ctx.strokeRect(128, 128, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(14, 14); t.anisotropy = 4; return t;
}

function makeRoadTexture() {
  const W = 256, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
  ctx.fillStyle = '#333840'; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 3200; i++) { ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)'; ctx.fillRect((i * 157) % W, (i * 293) % H, 2, 2); }
  ctx.fillStyle = 'rgba(235,230,220,0.58)'; ctx.fillRect(10, 0, 5, H); ctx.fillRect(W - 15, 0, 5, H);
  ctx.fillStyle = 'rgba(250,214,128,0.86)'; ctx.fillRect(W / 2 - 4, 24, 8, 86); ctx.fillRect(W / 2 - 4, 152, 8, 86);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

function makeLampHalo() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,244,200,0.95)'); g.addColorStop(0.35, 'rgba(255,196,95,0.42)'); g.addColorStop(1, 'rgba(255,180,80,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeSkyDome(moodIdx) {
  const c = document.createElement('canvas'); c.width = 16; c.height = 128; const ctx = c.getContext('2d'), g = ctx.createLinearGradient(0, 0, 0, 128);
  if (moodIdx === 0) { g.addColorStop(0, '#3a5d7c'); g.addColorStop(0.38, '#ab9e8a'); g.addColorStop(0.52, '#f2c38d'); g.addColorStop(0.75, '#7e6a56'); g.addColorStop(1, '#4b3f33'); }
  else if (moodIdx === 1) { g.addColorStop(0, '#4684c4'); g.addColorStop(0.45, '#b6d5ed'); g.addColorStop(0.58, '#dbe6ed'); g.addColorStop(1, '#98a2a8'); }
  else { g.addColorStop(0, '#081024'); g.addColorStop(0.45, '#192642'); g.addColorStop(0.56, '#312b4d'); g.addColorStop(1, '#0c1220'); }
  ctx.fillStyle = g; ctx.fillRect(0, 0, 16, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function subdividePts(pts, maxSeg = 6.0) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < steps; s++) { const t = s / steps; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  out.push(pts[pts.length - 1]); return out;
}

function buildRibbon(pts, width, sample, extraY, bridge, colorHex, withUV = false) {
  const dPts = subdividePts(pts, 6.0);
  const pos = [], nor = [], col = [], uv = [];
  const halfW = width * 0.5, c = new THREE.Color(colorHex);
  let dist = 0;
  for (let i = 0; i < dPts.length - 1; i++) {
    const a = dPts[i], b = dPts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = -dz / len, nz = dx / len;
    const arcA = bridge ? Math.sin((i / (dPts.length - 1)) * Math.PI) * 4.2 : 0;
    const arcB = bridge ? Math.sin(((i + 1) / (dPts.length - 1)) * Math.PI) * 4.2 : 0;
    const ya = sample(a[0], a[1]) + extraY + arcA, yb = sample(b[0], b[1]) + extraY + arcB;
    const p0 = [a[0] + nx * halfW, ya, a[1] + nz * halfW], p1 = [a[0] - nx * halfW, ya, a[1] - nz * halfW];
    const p2 = [b[0] - nx * halfW, yb, b[1] - nz * halfW], p3 = [b[0] + nx * halfW, yb, b[1] + nz * halfW];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
    if (withUV) { const u0 = dist / 14, u1 = (dist + len) / 14; uv.push(0, u0, 1, u1, 1, u0, 0, u0, 0, u1, 1, u1); }
    dist += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (withUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function buildSteps(pts, width, sample) {
  const pos = [], nor = [], col = [], halfW = width * 0.5, c = new THREE.Color(0xd2c8b8);
  const a = pts[0], b = pts[pts.length - 1], ya = sample(a[0], a[1]), yb = sample(b[0], b[1]);
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.5) return null;
  const count = Math.max(4, Math.min(60, Math.round(Math.max(Math.abs(yb - ya) / 0.18, len / 0.45))));
  const nx = -dz / len, nz = dx / len;
  for (let i = 0; i < count; i++) {
    const t0 = i / count, t1 = (i + 1) / count;
    const x0 = lerp(a[0], b[0], t0), z0 = lerp(a[1], b[1], t0), x1 = lerp(a[0], b[0], t1), z1 = lerp(a[1], b[1], t1);
    const y = lerp(ya, yb, t1) + 0.22;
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

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) * 0.5;
}

function makePalmLeafGeo() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    const droop = 0.25 + (i % 2) * 0.2;
    const g = new THREE.ConeGeometry(0.65, 3.6, 4);
    g.scale(1.0, 1.0, 0.22);
    g.translate(0, 1.8, 0);
    g.rotateX(Math.PI * 0.38 + droop * 0.4);
    g.rotateY(ang);
    g.translate(0, 6.9, 0);
    parts.push(g.toNonIndexed());
  }
  return mergeGeos(parts);
}

function makeBroadLeafGeo() {
  const parts = [];
  const off = [[0, 4.9, 0, 2.3], [1.2, 4.3, 0.8, 1.6], [-1.1, 4.4, -0.7, 1.7]];
  for (const [ox, oy, oz, r] of off) {
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.translate(ox, oy, oz);
    parts.push(g.toNonIndexed());
  }
  return mergeGeos(parts);
}

export class CityEngine3D {
  constructor(canvas, onStats) {
    this.canvas = canvas; this.onStats = onStats;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.4, 4800);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2400, 16, 12),
      new THREE.MeshBasicMaterial({ map: makeSkyDome(0), side: THREE.BackSide, fog: false })
    );
    this.scene.add(this.skyMesh);

    this.horizonDisc = new THREE.Mesh(
      new THREE.CircleGeometry(2200, 32),
      new THREE.MeshBasicMaterial({ color: 0x8a7d6a })
    );
    this.horizonDisc.rotation.x = -Math.PI / 2;
    this.horizonDisc.position.y = -2.2;
    this.scene.add(this.horizonDisc);

    this.hemi = new THREE.HemisphereLight(0xfff1dc, 0x3f434a, 0.95);
    this.sun = new THREE.DirectionalLight(0xffdfb0, 1.65);
    this.sun.position.set(-160, 230, 120);
    this.scene.add(this.hemi, this.sun);

    this.roadTex = makeRoadTexture();
    this.groundTex = makeGroundTexture();
    this.lampHaloTex = makeLampHalo();
    this.facades = makeFacadeTextures();
    this.wallMat = null; this.roofMat = null; this.lampGlowMat = null; this.lampPools = null;
    this.mats = []; this.wireOn = false; this.moodIdx = 0; this.moods = ['Golden', 'Noon', 'Night'];
    this.biomeIdx = 0; this.biomes = ['Real', 'Solar', 'Clay'];
    this.walkMode = false; this.walkStart = { x: 0, y: 2, z: 40, ang: 0 }; this.walkMove = 0;
    this.buildingMeta = []; this.pickMeshes = []; this.lastSnap = null;
    this.summaryText = 'No snapshot loaded';

    this.injectPhase3UI();
    this.bindInspector();
    this.applyMood(0);

    this.clock = new THREE.Clock(); this.frames = 0; this.timer = 0; this.smoothMs = 16.6;
    this.resize(); window.addEventListener('resize', () => this.resize());
    this.loop();
  }

  injectPhase3UI() {
    const tools = document.querySelector('.hud-tools');
    if (!tools || document.getElementById('biomeBtn')) return;
    const biomeBtn = document.createElement('button');
    biomeBtn.className = 'tool-btn'; biomeBtn.id = 'biomeBtn'; biomeBtn.textContent = 'Real';
    biomeBtn.addEventListener('click', () => {
      this.biomeIdx = (this.biomeIdx + 1) % 3;
      biomeBtn.textContent = this.biomes[this.biomeIdx];
      this.applyBiomeLook();
    });
    const walkBtn = document.createElement('button');
    walkBtn.className = 'tool-btn'; walkBtn.id = 'walkBtn'; walkBtn.textContent = 'Walk';
    walkBtn.addEventListener('click', () => this.toggleWalk(walkBtn));
    tools.insertBefore(biomeBtn, tools.firstChild);
    tools.appendChild(walkBtn);

    // Compact forward/back thumb pad visible only in Walk Mode
    const pad = document.createElement('div');
    pad.id = 'walkPad';
    pad.style.cssText = 'position:fixed;bottom:62px;left:50%;transform:translateX(-50%);display:none;gap:8px;z-index:12;';
    const mk = (txt, dir) => {
      const b = document.createElement('button'); b.textContent = txt;
      b.style.cssText = 'background:rgba(13,17,25,0.88);border:1px solid rgba(229,165,103,0.6);color:#ffe2be;font-weight:700;font-size:12px;padding:8px 18px;border-radius:999px;touch-action:none;';
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); this.walkMove = dir; });
      ['pointerup','pointerleave','pointercancel'].forEach(ev => b.addEventListener(ev, () => { this.walkMove = 0; }));
      return b;
    };
    pad.append(mk('▲ Fwd', 1), mk('▼ Back', -1));
    document.getElementById('view3D')?.appendChild(pad);

    // Tap-to-inspect popup pill
    const pill = document.createElement('div');
    pill.id = 'inspectPill';
    pill.style.cssText = 'position:fixed;top:110px;left:50%;transform:translateX(-50%);z-index:15;display:none;background:rgba(11,14,20,0.94);border:1px solid #67e8f9;color:#e6fbff;font-family:monospace;font-size:10.5px;padding:6px 12px;border-radius:999px;pointer-events:none;white-space:nowrap;';
    document.getElementById('view3D')?.appendChild(pill);
  }

  bindInspector() {
    const rc = new THREE.Raycaster(), ptr = new THREE.Vector2();
    let dxy = { x: 0, y: 0 };
    this.canvas.addEventListener('pointerdown', e => { dxy = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - dxy.x, e.clientY - dxy.y) > 7 || !this.buildingMeta.length) return;
      const r = this.canvas.getBoundingClientRect();
      ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      rc.setFromCamera(ptr, this.camera);
      const hits = rc.intersectObjects(this.pickMeshes, false);
      if (hits.length) {
        const pt = hits[0].point;
        let best = null, bd = 40;
        for (const bm of this.buildingMeta) {
          const d = Math.hypot(pt.x - bm.cx, pt.z - bm.cz);
          if (d < bd) { bd = d; best = bm; }
        }
        if (best) {
          const pill = document.getElementById('inspectPill');
          if (pill) {
            pill.textContent = `#${best.id} · ${best.type} · ${best.h.toFixed(1)}m · ${Math.round(best.area)}m²`;
            pill.style.display = 'block';
            clearTimeout(this._pillT); this._pillT = setTimeout(() => { pill.style.display = 'none'; }, 3500);
          }
        }
      }
    });
  }

  toggleWalk(btn) {
    this.walkMode = !this.walkMode;
    btn.classList.toggle('active', this.walkMode);
    const pad = document.getElementById('walkPad');
    if (pad) pad.style.display = this.walkMode ? 'flex' : 'none';
    if (this.walkMode) {
      const ws = this.walkStart;
      this.camera.position.set(ws.x, ws.y + 1.85, ws.z);
      this.controls.target.set(ws.x + Math.sin(ws.ang) * 18, ws.y + 2.0, ws.z + Math.cos(ws.ang) * 18);
      this.controls.maxPolarAngle = Math.PI * 0.85;
      this.controls.update();
    } else {
      this.controls.maxPolarAngle = Math.PI * 0.495;
      this.resetCamera();
    }
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(r.width, r.height, false);
  }

  applyBiomeLook() {
    if (!this.wallMat) return;
    const isNight = this.moodIdx === 2;
    const b = this.biomeIdx; // 0 Real, 1 Solar, 2 Clay
    if (b === 2) {
      this.wallMat.map = null; this.wallMat.emissiveMap = null; this.wallMat.emissiveIntensity = 0;
      this.wallMat.color.setHex(0xf2efe9); if (this.roofMat) this.roofMat.color.setHex(0xe5e0d8);
    } else {
      this.wallMat.map = isNight ? this.facades.night : (b === 1 ? this.facades.solar : this.facades.day);
      this.wallMat.color.setHex(0xffffff);
      this.wallMat.emissiveMap = isNight ? this.facades.emissive : null;
      this.wallMat.emissive.setHex(isNight ? 0xffd584 : 0x000000);
      this.wallMat.emissiveIntensity = isNight ? 1.8 : 0;
      if (this.roofMat) this.roofMat.color.setHex(b === 1 ? 0xd9e8d8 : 0xffffff);
    }
    this.wallMat.needsUpdate = true;
    if (this.roofMat) this.roofMat.needsUpdate = true;
  }

  applyMood(idx) {
    this.moodIdx = idx % 3;
    const cfg = [
      { bg: 0x9c8b76, hor: 0x7e6f5d, fog: 0.0011, sc: 0xffd9a8, si: 1.75, hc: 0xfff0d8, hi: 0.95 },
      { bg: 0xc2d8ea, hor: 0x98a2a8, fog: 0.0009, sc: 0xffffff, si: 1.65, hc: 0xffffff, hi: 1.05 },
      { bg: 0x10182b, hor: 0x0e1526, fog: 0.0015, sc: 0x8cb8ef, si: 0.95, hc: 0x3b537e, hi: 0.85 }
    ][this.moodIdx];
    this.skyMesh.material.map?.dispose(); this.skyMesh.material.map = makeSkyDome(this.moodIdx);
    this.horizonDisc.material.color.setHex(cfg.hor);
    this.scene.fog = new THREE.FogExp2(cfg.bg, cfg.fog);
    this.sun.color.setHex(cfg.sc); this.sun.intensity = cfg.si;
    this.hemi.color.setHex(cfg.hc); this.hemi.intensity = cfg.hi;
    this.applyBiomeLook();
    if (this.lampGlowMat) this.lampGlowMat.color.setHex(this.moodIdx === 2 ? 0xffe89e : 0xe5dcd0);
    if (this.lampPools) this.lampPools.visible = this.moodIdx === 2;
    return this.moods[this.moodIdx];
  }

  toggleWire() {
    this.wireOn = !this.wireOn;
    for (const m of this.mats) m.wireframe = this.wireOn;
    return this.wireOn;
  }

  resetCamera() {
    this.camera.position.set(145, 92, 182);
    this.controls.target.set(0, 8, 0);
    this.controls.update();
  }

  buildCity(snap) {
    this.lastSnap = snap;
    while (this.root.children.length) { const o = this.root.children.pop(); o.geometry?.dispose?.(); }
    this.mats = []; this.buildingMeta = []; this.pickMeshes = [];

    const { terrain, buildings, roads, waters, parks, lots, walls, trees, meta } = snap;
    const sample = makeSampler(terrain);
    const { sizeM, gridRes } = terrain;
    const half = sizeM * 0.5;
    const isTropical = Math.abs(meta?.centerLat || 0) < 23;

    // 1. Textured Terrain Heightfield
    const tGeo = new THREE.PlaneGeometry(sizeM, sizeM, gridRes - 1, gridRes - 1);
    tGeo.rotateX(-Math.PI / 2);
    const tPos = tGeo.attributes.position, tCol = new Float32Array(tPos.count * 3);
    let minTerrain = Infinity;
    for (let i = 0; i < tPos.count; i++) {
      const y = sample(tPos.getX(i), tPos.getZ(i)); tPos.setY(i, y); if (y < minTerrain) minTerrain = y;
      const t = 0.72 + Math.max(-0.08, Math.min(0.10, y * 0.004));
      tCol[i * 3] = t * 0.96; tCol[i * 3 + 1] = t * 0.92; tCol[i * 3 + 2] = t * 0.84;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3)); tGeo.computeVertexNormals();
    this.horizonDisc.position.y = minTerrain - 0.65;
    const tMat = new THREE.MeshLambertMaterial({ map: this.groundTex, vertexColors: true }); this.mats.push(tMat);
    this.root.add(new THREE.Mesh(tGeo, tMat));

    // 2. Parks, Parking Lots & Water
    const flatPoly = (items, yOff, hex) => {
      const list = [], c = new THREE.Color(hex);
      for (const it of items || []) {
        try {
          const s = new THREE.Shape();
          it.pts.forEach(([x, z], i) => {
            const cx = Math.max(-half, Math.min(half, x)), cz = Math.max(-half, Math.min(half, z));
            if (i === 0) s.moveTo(cx, -cz); else s.lineTo(cx, -cz);
          });
          const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
          const p = g.toNonIndexed(), pos = p.attributes.position, col = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) { pos.setY(i, sample(pos.getX(i), pos.getZ(i)) + yOff); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
          p.setAttribute('color', new THREE.BufferAttribute(col, 3)); p.computeVertexNormals(); list.push(p);
        } catch {}
      }
      return list;
    };
    const overlays = [...flatPoly(parks, 0.08, 0x4f7d47), ...flatPoly(lots, 0.12, 0x494d54)];
    if (overlays.length) { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(overlays), m)); }
    const wGeos = [];
    for (const wt of waters || []) {
      if (!wt.closed) for (const run of clipPolyline(wt.pts, half)) wGeos.push(buildRibbon(run, 12, sample, -0.18, false, 0x2c6e91));
      else wGeos.push(...flatPoly([wt], -0.12, 0x2c6e91));
    }
    if (wGeos.length) { const m = new THREE.MeshLambertMaterial({ color: 0x3b7ca0, transparent: true, opacity: 0.88 }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(wGeos), m)); }

    // 3. Clipped Roads, Sidewalks/Curbs, Stairs & Bridge Piers (ZERO floating sky highways!)
    const roadGeos = [], curbGeos = [], stepGeos = [], pierGeos = [];
    const lampSpots = [], autoTrees = [...(trees || []).filter(([x, z]) => Math.abs(x) < half && Math.abs(z) < half)];
    let bestWalkLen = 0;

    for (const r of roads || []) {
      const rank = r.rank ?? 1, isVeh = r.width >= 3.5 && !r.steps;
      const rOff = r.bridge ? 2.0 : (0.28 + rank * 0.018);
      for (const run of clipPolyline(r.pts, half - 1)) {
        if (r.steps) { const sg = buildSteps(run, r.width, sample); if (sg) stepGeos.push(sg); continue; }
        if (isVeh) {
          curbGeos.push(buildRibbon(run, r.width + 2.8, sample, rOff - 0.08, r.bridge, 0xbcb3a4, false));
          roadGeos.push(buildRibbon(run, r.width, sample, rOff, r.bridge, 0xffffff, true));
          if (!r.bridge && r.width >= 5.2) {
            let acc = 0, tAcc = 0;
            for (let i = 0; i < run.length - 1; i++) {
              const a = run[i], b = run[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
              if (len < 1) continue;
              const nx = -dz / len, nz = dx / len, ang = Math.atan2(dx, dz);
              if (len > bestWalkLen && Math.abs(a[0]) < half * 0.5 && Math.abs(a[1]) < half * 0.5) {
                bestWalkLen = len; this.walkStart = { x: a[0] + dx * 0.35 + nx * (r.width * 0.5 + 0.9), y: sample(a[0], a[1]), z: a[1] + dz * 0.35 + nz * (r.width * 0.5 + 0.9), ang };
              }
              acc += len; tAcc += len;
              const sx = a[0] + dx * 0.5 + nx * (r.width * 0.5 + 1.1), sz = a[1] + dz * 0.5 + nz * (r.width * 0.5 + 1.1);
              if (Math.abs(sx) < half - 4 && Math.abs(sz) < half - 4) {
                if (acc >= 26 && lampSpots.length < 75) { acc = 0; lampSpots.push([sx, sz, ang]); }
                if (tAcc >= 28 && autoTrees.length < 180) { tAcc = 0; autoTrees.push([sx + nx * 1.4, sz + nz * 1.4]); }
              }
            }
          }
          if (r.bridge) {
            const dPts = subdividePts(run, 18);
            for (let i = 1; i < dPts.length - 1; i++) {
              const p = dPts[i], ty = sample(p[0], p[1]), topY = ty + rOff + Math.sin((i / (dPts.length - 1)) * Math.PI) * 4.2;
              const h = Math.max(1, topY - (ty - 2)), pg = new THREE.CylinderGeometry(0.9, 1.1, h, 8);
              pg.translate(p[0], ty - 2 + h * 0.5, p[1]); pierGeos.push(pg.toNonIndexed());
            }
          }
        } else curbGeos.push(buildRibbon(run, r.width, sample, 0.20, r.bridge, 0xc8b9a3, false));
      }
    }
    if (curbGeos.length) { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(curbGeos), m)); }
    if (roadGeos.length) { const m = new THREE.MeshLambertMaterial({ map: this.roadTex }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(roadGeos, true), m)); }
    if (stepGeos.length) { const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(stepGeos), m)); }
    if (pierGeos.length) { const m = new THREE.MeshLambertMaterial({ color: 0x999286 }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(pierGeos), m)); }

    // 4. Compound Perimeter Walls (`fenceGeos` — zero duplicate name!)
    const fenceGeos = [];
    for (const wl of walls || []) {
      for (const run of clipPolyline(wl.pts, half - 1)) {
        for (let i = 0; i < run.length - 1; i++) {
          const a = run[i], b = run[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
          if (len < 0.8) continue;
          const yc = Math.max(sample(a[0], a[1]), sample(b[0], b[1]));
          const wg = new THREE.BoxGeometry(len, wl.h + 1.0, 0.35);
          wg.rotateY(-Math.atan2(dz, dx)); wg.translate((a[0] + b[0]) * 0.5, yc + wl.h * 0.5 - 0.5, (a[1] + b[1]) * 0.5);
          fenceGeos.push(wg.toNonIndexed());
        }
      }
    }
    if (fenceGeos.length) { const m = new THREE.MeshLambertMaterial({ color: 0xd8ccbc }); this.mats.push(m); this.root.add(new THREE.Mesh(mergeGeos(fenceGeos), m)); }

    // 5. Buildings w/ Window Facades, Pitched Roofs, Awnings & Rooftop HVAC/Parapets!
    const wallGeos = [], roofGeos = [], awningGeos = [];
    const wallPal = [0xf2ece4, 0xe5d6c1, 0xd8c2aa, 0xcbd8e2, 0xe4d0b8, 0xdcb89f];
    const roofPal = [0x82786d, 0x706a62, 0xa86446, 0x626b75];
    const awnPal = [0xb94a3c, 0x2e6f78, 0xc98a3b, 0x3b4e6b];
    let maxH = 0;

    for (const b of buildings || []) {
      try {
        const area = polyArea(b.pts);
        // Clamp suspect ultra-narrow OSM spire glitches unless very wide base
        const h = (b.height > 75 && area < 120) ? 24 : Math.min(130, b.height);
        if (h > maxH) maxH = h;
        let minY = Infinity, maxY = -Infinity, cx = 0, cz = 0;
        const s = new THREE.Shape();
        b.pts.forEach(([x, z], i) => {
          const y = sample(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y;
          cx += x; cz += z;
          if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z);
        });
        cx /= b.pts.length; cz /= b.pts.length;
        this.buildingMeta.push({ id: b.id, type: b.type, h, area, cx, cz });

        const baseY = minY - 4.0, totalH = (maxY - baseY) + h, topY = baseY + totalH;
        const raw = new THREE.ExtrudeGeometry(s, { depth: totalH, bevelEnabled: false });
        raw.rotateX(-Math.PI / 2); raw.translate(0, baseY, 0);
        const g = raw.toNonIndexed(); g.computeVertexNormals();

        const rnd = mulberry32(hashStr(String(b.id)));
        const wTint = new THREE.Color(wallPal[Math.floor(rnd() * wallPal.length)]);
        const rTint = new THREE.Color(roofPal[Math.floor(rnd() * roofPal.length)]);
        const pos = g.attributes.position.array, nor = g.attributes.normal.array;
        const wp = [], wn = [], wc = [], wu = [], rp = [], rn = [], rc = [];
        const isSmallHouse = area < 340 && h < 14;

        for (let i = 0; i < pos.length; i += 9) {
          const ny = (nor[i + 1] + nor[i + 4] + nor[i + 7]) / 3;
          if (ny > 0.65) {
            for (let k = 0; k < 3; k++) { const o = i + k * 3; rp.push(pos[o], pos[o + 1], pos[o + 2]); rn.push(nor[o], nor[o + 1], nor[o + 2]); rc.push(rTint.r, rTint.g, rTint.b); }
          } else if (ny > -0.65) {
            const useX = Math.abs(nor[i + 2]) > Math.abs(nor[i]);
            for (let k = 0; k < 3; k++) {
              const o = i + k * 3, px = pos[o], py = pos[o + 1], pz = pos[o + 2];
              const ao = 0.64 + 0.36 * Math.min(1, Math.max(0, (py - minY) / 14));
              wp.push(px, py, pz); wn.push(nor[o], nor[o + 1], nor[o + 2]); wc.push(wTint.r * ao, wTint.g * ao, wTint.b * ao);
              wu.push((useX ? px : pz) / 12.0, (py - minY) / 12.8);
            }
          }
        }
        if (wp.length) {
          const wg = new THREE.BufferGeometry();
          wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
          wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(wu, 2));
          wallGeos.push(wg);
        }
        if (rp.length) {
          const rg = new THREE.BufferGeometry();
          rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3));
          rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3)); roofGeos.push(rg);
        }

        // Pitched terracotta hip roof for low-rise houses, or HVAC/tank/parapet for tall flat roofs!
        if (isSmallHouse) {
          const apexY = topY + Math.min(3.6, Math.sqrt(area) * 0.22);
          const hc = new THREE.Color(0xa65c42), hp = [], hn = [], hcl = [];
          for (let i = 0; i < b.pts.length; i++) {
            const p0 = b.pts[i], p1 = b.pts[(i + 1) % b.pts.length];
            const ox0 = cx + (p0[0] - cx) * 1.08, oz0 = cz + (p0[1] - cz) * 1.08;
            const ox1 = cx + (p1[0] - cx) * 1.08, oz1 = cz + (p1[1] - cz) * 1.08;
            hp.push(ox0, topY, oz0, ox1, topY, oz1, cx, apexY, cz);
            for (let k = 0; k < 3; k++) { hn.push(0, 0.85, 0); hcl.push(hc.r, hc.g, hc.b); }
          }
          const hg = new THREE.BufferGeometry();
          hg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute('normal', new THREE.Float32BufferAttribute(hn, 3));
          hg.setAttribute('color', new THREE.Float32BufferAttribute(hcl, 3)); hg.computeVertexNormals(); roofGeos.push(hg);
        } else if (area > 160) {
          // Rooftop HVAC unit / cylindrical water tank
          const hg = new THREE.BoxGeometry(3.2, 1.8, 2.4); hg.translate(cx + 2, topY + 0.9, cz - 1);
          const tn = new THREE.CylinderGeometry(1.1, 1.1, 2.2, 8); tn.translate(cx - 2.2, topY + 1.1, cz + 1.5);
          roofGeos.push(hg.toNonIndexed(), tn.toNonIndexed());
        }

        // Ground-floor colorful tilted storefront awning on street-facing segment!
        if (b.pts.length >= 2 && rnd() > 0.35 && h >= 5.5) {
          const p0 = b.pts[0], p1 = b.pts[1], dx = p1[0] - p0[0], dz = p1[1] - p0[1], len = Math.hypot(dx, dz);
          if (len >= 5 && len <= 45) {
            const nx = dz / len, nz = -dx / len, ac = new THREE.Color(awnPal[Math.floor(rnd() * awnPal.length)]);
            const aw = new THREE.BoxGeometry(Math.min(len * 0.72, 12), 0.14, 1.45);
            aw.rotateX(0.32); aw.rotateY(-Math.atan2(dz, dx));
            aw.translate((p0[0] + p1[0]) * 0.5 + nx * 0.65, maxY + 3.4, (p0[1] + p1[1]) * 0.5 + nz * 0.65);
            const ag = aw.toNonIndexed(), col = new Float32Array(ag.attributes.position.count * 3);
            for (let k = 0; k < col.length; k += 3) { col[k] = ac.r; col[k + 1] = ac.g; col[k + 2] = ac.b; }
            ag.setAttribute('color', new THREE.BufferAttribute(col, 3)); awningGeos.push(ag);
          }
        }
      } catch {}
    }

    if (wallGeos.length) {
      this.wallMat = new THREE.MeshLambertMaterial({ map: this.facades.day, vertexColors: true });
      this.mats.push(this.wallMat);
      const wm = new THREE.Mesh(mergeGeos(wallGeos, true), this.wallMat); this.root.add(wm); this.pickMeshes.push(wm);
    }
    if (roofGeos.length) {
      this.roofMat = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(this.roofMat);
      const rm = new THREE.Mesh(mergeGeos(roofGeos), this.roofMat); this.root.add(rm); this.pickMeshes.push(rm);
    }
    if (awningGeos.length) {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true }); this.mats.push(m);
      this.root.add(new THREE.Mesh(mergeGeos(awningGeos), m));
    }

    // 6. Instanced Streetlights + Night Ground Light-Pool Decals!
    if (lampSpots.length) {
      const poleG = new THREE.CylinderGeometry(0.09, 0.14, 7.2, 6); poleG.translate(0, 3.6, 0);
      const headG = new THREE.BoxGeometry(0.4, 0.2, 0.85); headG.translate(0, 7.2, 0.35);
      const pMat = new THREE.MeshLambertMaterial({ color: 0x2c323a });
      this.lampGlowMat = new THREE.MeshBasicMaterial({ color: this.moodIdx === 2 ? 0xffe89e : 0xe5dcd0 });
      this.mats.push(pMat);
      const poles = new THREE.InstancedMesh(poleG, pMat, lampSpots.length);
      const heads = new THREE.InstancedMesh(headG, this.lampGlowMat, lampSpots.length);
      const poolG = new THREE.PlaneGeometry(14, 14); poolG.rotateX(-Math.PI / 2);
      const poolM = new THREE.MeshBasicMaterial({ map: this.lampHaloTex, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
      this.lampPools = new THREE.InstancedMesh(poolG, poolM, lampSpots.length);
      this.lampPools.visible = this.moodIdx === 2;
      const dummy = new THREE.Object3D();
      lampSpots.forEach(([x, z, ang], i) => {
        const y = sample(x, z);
        dummy.position.set(x, y, z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix); heads.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x, y + 0.36, z); dummy.updateMatrix(); this.lampPools.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(poles, heads, this.lampPools);
    }

    // 7. True Multi-Frond Palms (Lagos/Abuja) or Multi-Cluster Broadleaves (Porto/Tokyo/Stockholm)
    if (autoTrees.length) {
      const trunkG = new THREE.CylinderGeometry(0.16, 0.30, isTropical ? 7.0 : 3.4, 6); trunkG.translate(0, isTropical ? 3.5 : 1.7, 0);
      const leafG = isTropical ? makePalmLeafGeo() : makeBroadLeafGeo();
      const trMat = new THREE.MeshLambertMaterial({ color: 0x624933 });
      const lfMat = new THREE.MeshLambertMaterial({ color: isTropical ? 0x3b7d39 : 0x45743e });
      this.mats.push(trMat, lfMat);
      const trunks = new THREE.InstancedMesh(trunkG, trMat, autoTrees.length);
      const leaves = new THREE.InstancedMesh(leafG, lfMat, autoTrees.length);
      const dummy = new THREE.Object3D();
      autoTrees.forEach(([x, z], i) => {
        const sc = 0.72 + (i % 5) * 0.13;
        dummy.position.set(x, sample(x, z), z); dummy.rotation.set(0, i * 1.37, 0); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix); leaves.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(trunks, leaves);
    }

    this.applyBiomeLook();
    this.summaryText = `${buildings.length} bldgs (max ${Math.round(maxH)}m) · ${roads.length} rds · ${autoTrees.length} trees`;
    this.resetCamera();
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (this.walkMode && this.walkMove !== 0) {
      const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
      const step = fwd.multiplyScalar(this.walkMove * 9.5 * dt);
      this.camera.position.add(step); this.controls.target.add(step);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.timer += dt; this.smoothMs += (dt * 1000 - this.smoothMs) * 0.12;
    if (this.timer >= 0.45) {
      const fps = Math.round(this.frames / this.timer); this.frames = 0; this.timer = 0;
      this.onStats?.({ fps, ms: this.smoothMs.toFixed(1), dc: this.renderer.info.render.calls, tri: (this.renderer.info.render.triangles / 1000).toFixed(1) + 'k', summary: this.summaryText });
    }
  }
}
