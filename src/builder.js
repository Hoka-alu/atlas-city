import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hashStr, mulberry32 } from './projection.js';
import { clipPolyline, subdividePts, buildMiterRibbon, buildDisc, buildCrosswalk, buildSteps, distToSegment } from './roads.js';
import { buildStreetLife } from './life.js';

function mergeGeos(list, withUV = false) {
  const valid = list.filter(g => g?.attributes?.position?.count > 0);
  let total = 0; for (const g of valid) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  const uv = withUV ? new Float32Array(total * 2) : null;
  let off = 0;
  for (const g of valid) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3); nor.set(g.attributes.normal.array, off * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, off * 3); else for (let i = 0; i < n * 3; i++) col[off * 3 + i] = 1;
    if (withUV && g.attributes.uv) uv.set(g.attributes.uv.array, off * 2); off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3)); if (withUV) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function makeSampler(terrain) {
  const { gridRes, sizeM, heights } = terrain, half = sizeM * 0.5;
  const clean = heights.map(h => (Number.isFinite(h) ? h : 0));
  if (gridRes >= 4) {
    for (let pass = 0; pass < 2; pass++) {
      const cp = clean.slice();
      for (let gz = 0; gz < gridRes; gz++) for (let gx = 0; gx < gridRes; gx++) {
        const idx = gz * gridRes + gx, nb = [];
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dz) continue; const nx = gx + dx, nz = gz + dz; if (nx >= 0 && nx < gridRes && nz >= 0 && nz < gridRes) nb.push(cp[nz * gridRes + nx]); }
        nb.sort((a, b) => a - b); const med = nb[nb.length >> 1]; if (Math.abs(cp[idx] - med) > 15) clean[idx] = med;
      }
    }
  }
  return (x, z) => {
    const fx = Math.max(0, Math.min(1, (x + half) / sizeM)) * (gridRes - 1);
    const fz = Math.max(0, Math.min(1, (z + half) / sizeM)) * (gridRes - 1);
    const x0 = Math.floor(fx), z0 = Math.floor(fz), x1 = Math.min(gridRes - 1, x0 + 1), z1 = Math.min(gridRes - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    return (clean[z0 * gridRes + x0] * (1 - tx) + clean[z0 * gridRes + x1] * tx) * (1 - tz) + (clean[z1 * gridRes + x0] * (1 - tx) + clean[z1 * gridRes + x1] * tx) * tz;
  };
}

function polyArea(pts) { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) * 0.5; }
function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

function makeArchTextures(style) {
  const S = 512;
  const draw = (em) => {
    const c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
    const rnd = mulberry32(style==='office'?101:(style==='res'?202:(style==='mid'?303:404)));
    if (em) { ctx.fillStyle = '#000'; ctx.fillRect(0,0,S,S); }
    else { ctx.fillStyle = style==='office'?'#4f6578':(style==='res'?'#efe3d2':(style==='mid'?'#d4d0c8':'#f7f2ea')); ctx.fillRect(0,0,S,S); for (let i=0;i<3600;i++){ ctx.fillStyle=i%2===0?'rgba(0,0,0,0.025)':'rgba(255,255,255,0.035)'; ctx.fillRect((i*197)%S,(i*313)%S,3,2); } }
    const rows = style==='office'?6:4, cols = style==='office'?8:(style==='res'?4:5), rh = S/rows, cw = S/cols;
    for (let r=0;r<rows;r++){
      const y0=r*rh;
      if(!em){ if(style==='solar'){ctx.fillStyle='#b97e4c';ctx.fillRect(0,y0,S,10);if(r%2===0){ctx.fillStyle='#33834a';ctx.fillRect(0,y0+10,S,14);}} else if(style==='office'){ctx.fillStyle='#293848';ctx.fillRect(0,y0,S,8);} else {ctx.fillStyle='rgba(40,32,26,0.16)';ctx.fillRect(0,y0,S,6);} }
      for (let cl=0;cl<cols;cl++){
        const x0=cl*cw, roll=rnd(), lit=roll<(style==='office'?0.30:(style==='solar'?0.36:0.24));
        const px=style==='office'?4:18, py=style==='office'?12:(style==='solar'?28:22);
        const wx=x0+px, wy=y0+py, ww=cw-px*2, wh=rh-py-(style==='office'?8:20);
        if(em){ if(lit){ ctx.fillStyle=style==='office'?(roll<0.14?'#bfefff':'#ffd889'):(style==='solar'?(roll<0.2?'#8ff7ff':'#ffe29c'):'#ffcc70'); ctx.fillRect(wx+2,wy+2,ww-4,wh-4); ctx.fillStyle='rgba(0,0,0,0.28)'; ctx.fillRect(wx+2,wy+2,ww-4,wh*0.28); ctx.fillStyle='#000'; ctx.fillRect(wx+ww*0.48,wy,3,wh); } }
        else {
          ctx.fillStyle=style==='solar'?'#a57246':(style==='office'?'#1e2c3a':'#32373e'); ctx.fillRect(wx-3,wy-3,ww+6,wh+6);
          const wg=ctx.createLinearGradient(wx,wy,wx,wy+wh);
          if(style==='office'){wg.addColorStop(0,'#78abc9');wg.addColorStop(0.5,'#3b5e78');wg.addColorStop(1,'#23384a');} else if(style==='solar'){wg.addColorStop(0,'#85d0e6');wg.addColorStop(1,'#315e78');} else {wg.addColorStop(0,'#627f96');wg.addColorStop(1,'#283645');}
          ctx.fillStyle=wg; ctx.fillRect(wx,wy,ww,wh); ctx.fillStyle='rgba(255,255,255,0.22)'; ctx.fillRect(wx+4,wy+4,ww*0.26,wh-8);
          if(style==='res'){ctx.fillStyle='#3f3a36';ctx.fillRect(wx-6,wy+wh-12,ww+12,3);ctx.fillStyle='#dfd4c4';ctx.fillRect(wx-7,wy+wh+2,ww+14,7);}
        }
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  };
  return { map: draw(false), em: draw(true) };
}

// Dynamic Real-World POI Shop Signboard Atlas (2 cols x 8 rows = 16 real local businesses!)
function makePoiAtlas(places) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const ctx = c.getContext('2d');
  ctx.fillStyle = '#181e28'; ctx.fillRect(0,0,512,512);
  const cols = ['#c4483a','#2c6f7e','#d49236','#3b568a','#3d7a4f','#6e4785'];
  const list = places.slice(0, 16);
  list.forEach((p, idx) => {
    const cx = (idx % 2) * 256, cy = Math.floor(idx / 2) * 64;
    ctx.fillStyle = cols[idx % cols.length]; ctx.fillRect(cx + 4, cy + 4, 248, 56);
    ctx.strokeStyle = '#ffe9c4'; ctx.lineWidth = 3; ctx.strokeRect(cx + 6, cy + 6, 244, 52);
    ctx.fillStyle = '#fff9eb'; ctx.font = '800 18px "Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.name.toUpperCase(), cx + 128, cy + 33);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function makeGroundTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = '#c8bfb0'; ctx.fillRect(0,0,S,S);
  for (let i=0;i<4200;i++){ ctx.fillStyle=i%3===0?'rgba(84,114,72,0.14)':(i%2===0?'rgba(0,0,0,0.045)':'rgba(255,248,236,0.06)'); ctx.fillRect((i*193)%S,(i*337)%S,4,3); }
  ctx.strokeStyle='rgba(78,72,62,0.12)'; ctx.lineWidth=2; ctx.strokeRect(0,0,128,128); ctx.strokeRect(128,128,128,128);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(14,14); t.anisotropy=4; return t;
}
function makeRoadTexture() {
  const W=256, H=256, c=document.createElement('canvas'); c.width=W; c.height=H; const ctx=c.getContext('2d');
  ctx.fillStyle='#31363f'; ctx.fillRect(0,0,W,H);
  for(let i=0;i<3200;i++){ctx.fillStyle=i%2===0?'rgba(255,255,255,0.03)':'rgba(0,0,0,0.08)';ctx.fillRect((i*157)%W,(i*293)%H,2,2);}
  ctx.fillStyle='rgba(240,235,225,0.65)'; ctx.fillRect(10,0,5,H); ctx.fillRect(W-15,0,5,H);
  ctx.fillStyle='rgba(252,214,124,0.90)'; ctx.fillRect(W/2-4,24,8,86); ctx.fillRect(W/2-4,152,8,86);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.wrapS=t.wrapT=THREE.RepeatWrapping; t.anisotropy=4; return t;
}
function makeSolarPadTex() {
  const c=document.createElement('canvas'); c.width=c.height=128; const ctx=c.getContext('2d');
  ctx.fillStyle='#1d2d3a'; ctx.fillRect(0,0,128,128); ctx.strokeStyle='#67e8f9'; ctx.lineWidth=6; ctx.beginPath(); ctx.arc(64,64,52,0,Math.PI*2); ctx.stroke();
  ctx.fillStyle='#ffd87a'; ctx.fillRect(42,34,11,60); ctx.fillRect(75,34,11,60); ctx.fillRect(42,59,44,10);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t;
}
function makeLampHalo() {
  const c=document.createElement('canvas'); c.width=c.height=64; const ctx=c.getContext('2d'), g=ctx.createRadialGradient(32,32,2,32,32,30);
  g.addColorStop(0,'rgba(255,244,200,0.95)'); g.addColorStop(0.35,'rgba(255,196,95,0.45)'); g.addColorStop(1,'rgba(255,180,80,0)');
  ctx.fillStyle=g; ctx.fillRect(0,0,64,64); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t;
}
function makeSkyDome(moodIdx) {
  const c=document.createElement('canvas'); c.width=16; c.height=128; const ctx=c.getContext('2d'), g=ctx.createLinearGradient(0,0,0,128);
  if(moodIdx===0){g.addColorStop(0,'#3a5d7c');g.addColorStop(0.38,'#ab9e8a');g.addColorStop(0.52,'#f4c58e');g.addColorStop(0.75,'#a28f79');g.addColorStop(1,'#847461');}
  else if(moodIdx===1){g.addColorStop(0,'#4684c4');g.addColorStop(0.45,'#b6d5ed');g.addColorStop(0.58,'#dbe6ed');g.addColorStop(1,'#aeb8be');}
  else{g.addColorStop(0,'#091228');g.addColorStop(0.45,'#192746');g.addColorStop(0.56,'#302b4f');g.addColorStop(1,'#0f1726');}
  ctx.fillStyle=g; ctx.fillRect(0,0,16,128); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t;
}
function makePalmLeafGeo() {
  const parts=[]; for(let i=0;i<7;i++){ const g=new THREE.ConeGeometry(0.65,3.6,4); g.scale(1,1,0.22); g.translate(0,1.8,0); g.rotateX(Math.PI*0.38+(0.25+(i%2)*0.2)*0.4); g.rotateY((i/7)*Math.PI*2); g.translate(0,6.9,0); parts.push(g.toNonIndexed()); }
  return mergeGeos(parts);
}
function makeBroadLeafGeo() {
  const parts=[]; for(const[ox,oy,oz,r] of [[0,4.9,0,2.3],[1.2,4.3,0.8,1.6],[-1.1,4.4,-0.7,1.7]]){ const g=new THREE.IcosahedronGeometry(r,0); g.translate(ox,oy,oz); parts.push(g.toNonIndexed()); }
  return mergeGeos(parts);
}

export class CityEngine3D {
  constructor(canvas, onStats) {
    this.canvas = canvas; this.onStats = onStats;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 1, 2.0, 1900);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.root = new THREE.Group(); this.scene.add(this.root);
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1200, 16, 12), new THREE.MeshBasicMaterial({ map: makeSkyDome(0), side: THREE.BackSide, fog: false }));
    this.scene.add(this.skyMesh);
    this.horizonDisc = new THREE.Mesh(new THREE.CircleGeometry(1180, 32), new THREE.MeshBasicMaterial({ color: 0xa0917e }));
    this.horizonDisc.rotation.x = -Math.PI / 2; this.horizonDisc.position.y = -2.2; this.scene.add(this.horizonDisc);

    this.hemi = new THREE.HemisphereLight(0xfff4e2, 0x868c94, 1.15);
    this.sun = new THREE.DirectionalLight(0xffe1b5, 1.65); this.sun.position.set(-160, 240, 130);
    this.scene.add(this.hemi, this.sun);

    this.roadTex = makeRoadTexture(); this.groundTex = makeGroundTexture();
    this.lampHaloTex = makeLampHalo(); this.solarPadTex = makeSolarPadTex();
    this.texOffice = makeArchTextures('office'); this.texRes = makeArchTextures('res');
    this.texMid = makeArchTextures('mid'); this.texSolar = makeArchTextures('solar');

    const po = (f, u) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u });
    this.tMat = new THREE.MeshLambertMaterial({ map: this.groundTex, vertexColors: true });
    this.overlayMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-1, -2) });
    this.aoSkirtMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.20, depthWrite: false, ...po(-2, -3) });
    this.waterMat = new THREE.MeshLambertMaterial({ color: 0x4298c4, transparent: true, opacity: 0.90, ...po(-1, -2) });
    // FIX #1: Solar cyan LED rail sits BEHIND asphalt (-4,-8) & crosswalks (-5,-10) so only glowing curb edges show!
    this.solarStripMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, ...po(-1, -1) });
    this.curbMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-2, -4) });
    this.roadMat = new THREE.MeshLambertMaterial({ map: this.roadTex, ...po(-4, -8) });
    this.junctionMat = new THREE.MeshLambertMaterial({ color: 0x31363f, ...po(-3, -6) });
    this.crossMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-5, -10) });
    this.stepMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-3, -6) });
    this.pierMat = new THREE.MeshLambertMaterial({ color: 0xa69f92 });
    this.fenceMat = new THREE.MeshLambertMaterial({ color: 0xdcd0c0 });
    this.officeMat = new THREE.MeshLambertMaterial({ map: this.texOffice.map, vertexColors: true });
    this.resMat = new THREE.MeshLambertMaterial({ map: this.texRes.map, vertexColors: true });
    this.midMat = new THREE.MeshLambertMaterial({ map: this.texMid.map, vertexColors: true });
    this.roofMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.awningMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.poiMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.poleMat = new THREE.MeshLambertMaterial({ color: 0x485260 });
    this.lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xebe4da });
    this.poolMat = new THREE.MeshBasicMaterial({ map: this.lampHaloTex, transparent: true, opacity: 0.52, blending: THREE.AdditiveBlending, depthWrite: false });
    this.trMat = new THREE.MeshLambertMaterial({ color: 0x6c4f36 });
    this.lfMat = new THREE.MeshLambertMaterial({ color: 0x3d823b });
    // Soft untextured haze silhouette material for distant skyline (zero floating look!)
    this.skylineMat = new THREE.MeshLambertMaterial({ color: 0x9aa4ae });
    this.padMat = new THREE.MeshBasicMaterial({ map: this.solarPadTex, ...po(-2, -4) });

    this.lifeMats = {
      car: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      headlight: new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
      taillight: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
      pole: new THREE.MeshLambertMaterial({ color: 0x404650 }),
      wire: new THREE.LineBasicMaterial({ color: 0x20252c, transparent: true, opacity: 0.65 }),
      sigGreen: new THREE.MeshBasicMaterial({ color: 0x34f59a }),
      sigRed: new THREE.MeshBasicMaterial({ color: 0xff453a }),
      bench: new THREE.MeshLambertMaterial({ color: 0x7c5c40 }),
      mote: new THREE.PointsMaterial({ color: 0xffe4aa, size: 1.4, transparent: true, opacity: 0.55, depthWrite: false })
    };

    this.mats = [this.tMat, this.overlayMat, this.waterMat, this.curbMat, this.roadMat, this.junctionMat, this.crossMat, this.stepMat, this.pierMat, this.fenceMat, this.officeMat, this.resMat, this.midMat, this.roofMat, this.awningMat, this.poleMat, this.trMat, this.lfMat, this.skylineMat, this.lifeMats.car, this.lifeMats.pole, this.lifeMats.bench];

    this.lampPools = null; this.solarStripMesh = null; this.padMesh = null; this.life = null;
    this.wireOn = false; this.moodIdx = 0; this.moods = ['Golden', 'Noon', 'Night'];
    this.biomeIdx = 0; this.biomes = ['Real', 'Solar', 'Clay'];
    this.infillOn = true; this.lastSnap = null;
    this.walkMode = false; this.walkStart = { x: 0, y: 2, z: 40, ang: 0 }; this.walkMove = 0;
    this.buildingMeta = []; this.pickMeshes = []; this.summaryText = 'No snapshot loaded';

    const pb = document.querySelector('.topbar .badge'); if (pb) pb.textContent = 'PHASE 5.5';
    this.injectUI(); this.bindInspector(); this.applyMood(0);
    this.clock = new THREE.Clock(); this.frames = 0; this.timer = 0; this.smoothMs = 16.6;
    this.resize(); window.addEventListener('resize', () => this.resize());
    this.loop();
  }

  injectUI() {
    const tools = document.querySelector('.hud-tools'); if (!tools || document.getElementById('biomeBtn')) return;
    const mk = (id, txt, fn) => { const b = document.createElement('button'); b.className = 'tool-btn'; b.id = id; b.textContent = txt; b.style.padding = '7px 10px'; b.addEventListener('click', () => fn(b)); return b; };
    const biomeBtn = mk('biomeBtn', 'Real', b => { this.biomeIdx = (this.biomeIdx + 1) % 3; b.textContent = this.biomes[this.biomeIdx]; this.applyBiomeLook(); });
    const infillBtn = mk('infillBtn', 'Fill: On', b => { this.infillOn = !this.infillOn; b.textContent = this.infillOn ? 'Fill: On' : 'Fill: Off'; b.classList.toggle('active', this.infillOn); if (this.lastSnap) this.buildCity(this.lastSnap); });
    infillBtn.classList.add('active');
    const walkBtn = mk('walkBtn', 'Walk', b => this.toggleWalk(b));
    tools.insertBefore(infillBtn, tools.firstChild); tools.insertBefore(biomeBtn, tools.firstChild); tools.appendChild(walkBtn);

    const pad = document.createElement('div'); pad.id = 'walkPad';
    pad.style.cssText = 'position:fixed;bottom:62px;left:50%;transform:translateX(-50%);display:none;gap:10px;z-index:12;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;';
    const mkW = (txt, dir) => {
      const b = document.createElement('button'); b.textContent = txt;
      b.style.cssText = 'background:rgba(13,17,25,0.92);border:1px solid rgba(229,165,103,0.65);color:#ffe2be;font-weight:700;font-size:12px;padding:9px 20px;border-radius:999px;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;';
      b.addEventListener('contextmenu', e => e.preventDefault()); b.addEventListener('pointerdown', e => { e.preventDefault(); this.walkMove = dir; });
      ['pointerup','pointerleave','pointercancel'].forEach(ev => b.addEventListener(ev, () => { this.walkMove = 0; })); return b;
    };
    pad.append(mkW('▲ Fwd', 1), mkW('▼ Back', -1)); document.getElementById('view3D')?.appendChild(pad);

    const pill = document.createElement('div'); pill.id = 'inspectPill';
    pill.style.cssText = 'position:fixed;top:110px;left:50%;transform:translateX(-50%);z-index:15;display:none;background:rgba(11,14,20,0.94);border:1px solid #67e8f9;color:#e6fbff;font-family:monospace;font-size:10.5px;padding:6px 12px;border-radius:999px;pointer-events:none;white-space:nowrap;';
    document.getElementById('view3D')?.appendChild(pill);
  }

  bindInspector() {
    const rc = new THREE.Raycaster(), ptr = new THREE.Vector2(); let dxy = { x: 0, y: 0 };
    this.canvas.addEventListener('pointerdown', e => { dxy = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - dxy.x, e.clientY - dxy.y) > 7 || !this.buildingMeta.length) return;
      const r = this.canvas.getBoundingClientRect();
      ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1; ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      rc.setFromCamera(ptr, this.camera); const hits = rc.intersectObjects(this.pickMeshes, false);
      if (hits.length) {
        const pt = hits[0].point; let best = null, bd = 40;
        for (const bm of this.buildingMeta) { const d = Math.hypot(pt.x - bm.cx, pt.z - bm.cz); if (d < bd) { bd = d; best = bm; } }
        if (best) {
          const pill = document.getElementById('inspectPill');
          if (pill) { pill.textContent = `${best.src} · ${best.type} · ${best.h.toFixed(1)}m · ${Math.round(best.area)}m²`; pill.style.display = 'block'; clearTimeout(this._pt); this._pt = setTimeout(() => { pill.style.display = 'none'; }, 3500); }
        }
      }
    });
  }

  toggleWalk(btn) {
    this.walkMode = !this.walkMode; btn.classList.toggle('active', this.walkMode);
    const pad = document.getElementById('walkPad'); if (pad) pad.style.display = this.walkMode ? 'flex' : 'none';
    if (this.walkMode) {
      this.camera.near = 0.35; this.camera.far = 950; this.camera.updateProjectionMatrix();
      const ws = this.walkStart; this.camera.position.set(ws.x, ws.y + 1.9, ws.z);
      this.controls.target.set(ws.x + Math.sin(ws.ang) * 18, ws.y + 2.0, ws.z + Math.cos(ws.ang) * 18);
      this.controls.maxPolarAngle = Math.PI * 0.85; this.controls.update();
    } else { this.camera.near = 2.0; this.camera.far = 1900; this.camera.updateProjectionMatrix(); this.controls.maxPolarAngle = Math.PI * 0.495; this.resetCamera(); }
  }

  resize() { const r = this.canvas.getBoundingClientRect(); if (!r.width || !r.height) return; this.camera.aspect = r.width / r.height; this.camera.updateProjectionMatrix(); this.renderer.setSize(r.width, r.height, false); }

  applyBiomeLook() {
    const isNight = this.moodIdx === 2, b = this.biomeIdx;
    const setF = (mat, tex) => {
      if (b === 2) { mat.map = null; mat.emissiveMap = null; mat.emissiveIntensity = 0; mat.color.setHex(0xf2efe9); }
      else if (b === 1) { mat.map = this.texSolar.map; mat.color.setHex(isNight ? 0x62728a : 0xffffff); mat.emissiveMap = isNight ? this.texSolar.em : null; mat.emissive.setHex(isNight ? 0xdbfaff : 0); mat.emissiveIntensity = isNight ? 1.85 : 0; }
      else { mat.map = tex.map; mat.color.setHex(isNight ? 0x4b5870 : 0xffffff); mat.emissiveMap = isNight ? tex.em : null; mat.emissive.setHex(isNight ? 0xffd584 : 0); mat.emissiveIntensity = isNight ? 1.75 : 0; }
      mat.needsUpdate = true;
    };
    setF(this.officeMat, this.texOffice); setF(this.resMat, this.texRes); setF(this.midMat, this.texMid);
    this.roofMat.color.setHex(b === 1 ? 0xcde6d0 : (b === 2 ? 0xe5e0d8 : 0xffffff)); this.roofMat.needsUpdate = true;
    if (this.solarStripMesh) this.solarStripMesh.visible = (b === 1);
    if (this.padMesh) this.padMesh.visible = (b === 1);
  }

  applyMood(idx) {
    this.moodIdx = idx % 3;
    const cfg = [
      { bg: 0xa6947e, hor: 0x9b8b77, fog: 0.0012, sc: 0xffe0b0, si: 1.75, hc: 0xfff3de, hgc: 0x86847e, hi: 1.15 },
      { bg: 0xc2d8ea, hor: 0x9fa9b0, fog: 0.0011, sc: 0xffffff, si: 1.65, hc: 0xffffff, hgc: 0x8c969e, hi: 1.20 },
      { bg: 0x10192e, hor: 0x121b30, fog: 0.0016, sc: 0x94c0f4, si: 0.95, hc: 0x45608e, hgc: 0x263248, hi: 0.90 }
    ][this.moodIdx];
    this.skyMesh.material.map?.dispose(); this.skyMesh.material.map = makeSkyDome(this.moodIdx);
    this.horizonDisc.material.color.setHex(cfg.hor);
    this.skylineMat.color.setHex(this.moodIdx === 2 ? 0x1b2842 : (this.moodIdx === 1 ? 0xa3b3c2 : 0x9e8f7b));
    this.scene.fog = new THREE.FogExp2(cfg.bg, cfg.fog);
    this.sun.color.setHex(cfg.sc); this.sun.intensity = cfg.si; this.hemi.color.setHex(cfg.hc); this.hemi.groundColor.setHex(cfg.hgc); this.hemi.intensity = cfg.hi;
    this.applyBiomeLook(); this.lampGlowMat.color.setHex(this.moodIdx === 2 ? 0xffe89e : 0xebe4da);
    if (this.lampPools) this.lampPools.visible = this.moodIdx === 2;
    return this.moods[this.moodIdx];
  }

  toggleWire() { this.wireOn = !this.wireOn; for (const m of this.mats) m.wireframe = this.wireOn; return this.wireOn; }
  resetCamera() { this.camera.position.set(145, 92, 182); this.controls.target.set(0, 8, 0); this.controls.update(); }

  buildCity(snap) {
    this.lastSnap = snap;
    while (this.root.children.length) {
      const o = this.root.children.pop();
      o.traverse?.(ch => { ch.geometry?.dispose?.(); if (ch.isInstancedMesh) ch.dispose(); });
    }
    this.lampPools = null; this.solarStripMesh = null; this.padMesh = null; this.life = null;
    this.buildingMeta = []; this.pickMeshes = [];

    const { terrain, buildings, roads, waters, parks, lots, walls, trees, places, meta } = snap;
    const sample = makeSampler(terrain), { sizeM, gridRes } = terrain, half = sizeM * 0.5;
    const isTropical = Math.abs(meta?.centerLat || 0) < 23;
    this.lfMat.color.setHex(isTropical ? 0x3d823b : 0x487940);

    // 1. Terrain
    const tGeo = new THREE.PlaneGeometry(sizeM, sizeM, gridRes - 1, gridRes - 1); tGeo.rotateX(-Math.PI / 2);
    const tPos = tGeo.attributes.position, tCol = new Float32Array(tPos.count * 3); let minT = Infinity;
    for (let i = 0; i < tPos.count; i++) {
      const y = sample(tPos.getX(i), tPos.getZ(i)); tPos.setY(i, y); if (y < minT) minT = y;
      const t = 0.80 + Math.max(-0.08, Math.min(0.10, y * 0.003));
      tCol[i * 3] = t * 0.96; tCol[i * 3 + 1] = t * 0.92; tCol[i * 3 + 2] = t * 0.85;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3)); tGeo.computeVertexNormals();
    this.horizonDisc.position.y = minT - 0.65; this.root.add(new THREE.Mesh(tGeo, this.tMat));

    // 2. Parks, Lots & Water
    const flatPoly = (items, yOff, hex) => {
      const list = [], c = new THREE.Color(hex);
      for (const it of items || []) {
        try {
          const s = new THREE.Shape();
          it.pts.forEach(([x, z], i) => { const cx = Math.max(-half, Math.min(half, x)), cz = Math.max(-half, Math.min(half, z)); if (i === 0) s.moveTo(cx, -cz); else s.lineTo(cx, -cz); });
          const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
          const p = g.toNonIndexed(), pos = p.attributes.position, col = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) { pos.setY(i, sample(pos.getX(i), pos.getZ(i)) + yOff); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
          p.setAttribute('color', new THREE.BufferAttribute(col, 3)); p.computeVertexNormals(); list.push(p);
        } catch {}
      }
      return list;
    };
    const overlays = [...flatPoly(parks, 0.09, 0x54854a), ...flatPoly(lots, 0.14, 0x565c66)];
    if (overlays.length) this.root.add(new THREE.Mesh(mergeGeos(overlays), this.overlayMat));
    const wGeos = [];
    for (const wt of waters || []) {
      if (!wt.closed) for (const run of clipPolyline(wt.pts, half)) { const wg = buildMiterRibbon(run, 12, sample, -0.05, false, 0x3e92bf); if (wg) wGeos.push(wg); }
      else wGeos.push(...flatPoly([wt], 0.03, 0x3e92bf));
    }
    if (wGeos.length) this.root.add(new THREE.Mesh(mergeGeos(wGeos), this.waterMat));

    // 3. Miter Roads, Sidewalks, Junctions, Crosswalks & Nudged Props
    const roadGeos = [], curbGeos = [], juncGeos = [], crossGeos = [], solarGeos = [], stepGeos = [], pierGeos = [];
    const lampSpots = [], poleSpots = [], propSpots = [], signalNodes = [], trafficPaths = [], roadSegs = [];
    const autoTrees = [...(trees || []).filter(([x, z]) => Math.abs(x) < half && Math.abs(z) < half)];
    const nodeMap = new Map(); let bestWalkLen = 0;

    for (const pk of parks || []) {
      if (pk.pts.length < 3 || autoTrees.length >= 210) continue;
      let cx = 0, cz = 0; pk.pts.forEach(([x, z]) => { cx += x; cz += z; }); cx /= pk.pts.length; cz /= pk.pts.length;
      if (Math.abs(cx) < half - 6 && Math.abs(cz) < half - 6) autoTrees.push([cx, cz], [cx + 7, cz - 5], [cx - 6, cz + 6]);
    }

    for (const r of roads || []) {
      const rank = r.rank ?? 1, isVeh = r.width >= 3.5 && !r.steps, rOff = r.bridge ? 2.0 : (0.34 + rank * 0.024);
      for (const run of clipPolyline(r.pts, half - 1)) {
        if (r.steps) { const sg = buildSteps(run, r.width, sample); if (sg) stepGeos.push(sg); continue; }
        let pathLen = 0;
        for (let i = 0; i < run.length - 1; i++) { roadSegs.push({ a: run[i], b: run[i + 1], w: r.width }); pathLen += Math.hypot(run[i + 1][0] - run[i][0], run[i + 1][1] - run[i][1]); }
        if (isVeh) {
          trafficPaths.push({ pts: run, len: pathLen, w: r.width, bridge: r.bridge });
          const cg = buildMiterRibbon(run, r.width + 2.8, sample, rOff - 0.14, r.bridge, 0xc2b8a8, false);
          const rg = buildMiterRibbon(run, r.width, sample, rOff, r.bridge, 0xffffff, true);
          if (cg) curbGeos.push(cg); if (rg) roadGeos.push(rg);
          // Solar glowing curb rail sits flush BELOW road surface => crisp dark asphalt + glowing cyan edges!
          if (r.width >= 5.2 && !r.bridge) { const sg = buildMiterRibbon(run, r.width + 3.4, sample, rOff - 0.12, false, 0x67e8f9, false); if (sg) solarGeos.push(sg); }
          for (const endIdx of [0, run.length - 1]) {
            const p = run[endIdx], k = `${Math.round(p[0] / 3)},${Math.round(p[1] / 3)}`;
            if (!nodeMap.has(k)) nodeMap.set(k, { x: p[0], z: p[1], w: r.width, y: sample(p[0], p[1]) + rOff, arms: [] });
            const nObj = nodeMap.get(k), other = endIdx === 0 ? run[1] : run[run.length - 2];
            nObj.w = Math.max(nObj.w, r.width); nObj.arms.push([other[0] - p[0], other[1] - p[1], r.width]);
          }
          if (!r.bridge && r.width >= 4.8) {
            let acc = 0, tAcc = 0, pAcc = 0, uAcc = 0;
            for (let i = 0; i < run.length - 1; i++) {
              const a = run[i], b = run[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 1) continue;
              const nx = -dz / len, nz = dx / len, ang = Math.atan2(dx, dz);
              if (len > bestWalkLen && Math.abs(a[0]) < half * 0.5 && Math.abs(a[1]) < half * 0.5) {
                bestWalkLen = len; this.walkStart = { x: a[0] + dx * 0.35 + nx * (r.width * 0.5 + 0.65), y: sample(a[0], a[1]), z: a[1] + dz * 0.35 + nz * (r.width * 0.5 + 0.65), ang };
              }
              acc += len; tAcc += len; pAcc += len; uAcc += len;
              const sx = a[0] + dx * 0.5 + nx * (r.width * 0.5 + 1.45), sz = a[1] + dz * 0.5 + nz * (r.width * 0.5 + 1.45);
              if (Math.abs(sx) < half - 4 && Math.abs(sz) < half - 4) {
                if (acc >= 26 && lampSpots.length < 75) { acc = 0; lampSpots.push([sx, sz, ang]); }
                if (tAcc >= 26 && autoTrees.length < 230) { tAcc = 0; autoTrees.push([sx + nx * 1.5, sz + nz * 1.5]); }
                // FIX #3: Nudged cleanly onto outer sidewalk away from moving traffic!
                if (pAcc >= 22 && propSpots.length < 80) { pAcc = 0; propSpots.push([a[0] + dx * 0.5 - nx * (r.width * 0.5 + 2.15), a[1] + dz * 0.5 - nz * (r.width * 0.5 + 2.15), ang]); }
                if (uAcc >= 32 && poleSpots.length < 60 && r.width <= 8.8) { uAcc = 0; poleSpots.push([a[0] + dx * 0.5 - nx * (r.width * 0.5 + 1.75), a[1] + dz * 0.5 - nz * (r.width * 0.5 + 1.75), ang, r.id]); }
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
        } else { const pg = buildMiterRibbon(run, r.width, sample, 0.22, r.bridge, 0xcdbea8, false); if (pg) curbGeos.push(pg); }
      }
    }

    for (const node of nodeMap.values()) {
      if (node.arms.length >= 2) { juncGeos.push(buildDisc(node.x, node.z, node.w * 0.56, node.y + 0.015, 0x31363f)); curbGeos.push(buildDisc(node.x, node.z, node.w * 0.56 + 1.3, node.y - 0.13, 0xc2b8a8)); }
      if (node.arms.length >= 3) {
        if (signalNodes.length < 24) { const [ax, az] = node.arms[0], l = Math.hypot(ax, az) || 1; signalNodes.push([node.x + (ax / l) * (node.w * 0.65) - (az / l) * 3.5, node.z + (az / l) * (node.w * 0.65) + (ax / l) * 3.5, Math.atan2(ax, az)]); }
        for (const [ax, az, aw] of node.arms.slice(0, 4)) { const l = Math.hypot(ax, az) || 1; crossGeos.push(buildCrosswalk(node.x + (ax / l) * (node.w * 0.62), node.z + (az / l) * (node.w * 0.62), ax, az, Math.min(aw, 9), node.y + 0.04)); }
      }
    }

    if (solarGeos.length) { this.solarStripMesh = new THREE.Mesh(mergeGeos(solarGeos), this.solarStripMat); this.solarStripMesh.visible = this.biomeIdx === 1; this.root.add(this.solarStripMesh); }
    if (curbGeos.length) this.root.add(new THREE.Mesh(mergeGeos(curbGeos), this.curbMat));
    if (roadGeos.length) this.root.add(new THREE.Mesh(mergeGeos(roadGeos, true), this.roadMat));
    if (juncGeos.length) this.root.add(new THREE.Mesh(mergeGeos(juncGeos), this.junctionMat));
    if (crossGeos.length) this.root.add(new THREE.Mesh(mergeGeos(crossGeos), this.crossMat));
    if (stepGeos.length) this.root.add(new THREE.Mesh(mergeGeos(stepGeos), this.stepMat));
    if (pierGeos.length) this.root.add(new THREE.Mesh(mergeGeos(pierGeos), this.pierMat));

    // 4. Compound Walls
    const fenceGeos = [];
    for (const wl of walls || []) for (const run of clipPolyline(wl.pts, half - 1)) for (let i = 0; i < run.length - 1; i++) {
      const a = run[i], b = run[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.8) continue;
      const yc = Math.max(sample(a[0], a[1]), sample(b[0], b[1])), wg = new THREE.BoxGeometry(len, wl.h + 1.0, 0.35);
      wg.rotateY(-Math.atan2(dz, dx)); wg.translate((a[0] + b[0]) * 0.5, yc + wl.h * 0.5 - 0.5, (a[1] + b[1]) * 0.5); fenceGeos.push(wg.toNonIndexed());
    }
    if (fenceGeos.length) this.root.add(new THREE.Mesh(mergeGeos(fenceGeos), this.fenceMat));

    // 5. Real Buildings (OSM + Overture PMTiles + VIDA ML!) + Smart Infill
    const allBuildings = [], occupied = [];
    for (const b of buildings || []) {
      let cx = 0, cz = 0; b.pts.forEach(([x, z]) => { cx += x; cz += z; }); cx /= b.pts.length; cz /= b.pts.length;
      if (Math.abs(cx) > half + 10 || Math.abs(cz) > half + 10) continue;
      const area = polyArea(b.pts), rad = Math.max(4, Math.sqrt(area / Math.PI) * 1.15);
      occupied.push({ x: cx, z: cz, r: rad });
      const tagSrc = b.source === 'ovt' ? 'OVT' : (b.source === 'vida' ? 'VIDA' : '#' + b.id);
      allBuildings.push({ ...b, cx, cz, area, src: tagSrc });
    }
    let infCount = 0;
    if (this.infillOn) {
      const rndInf = mulberry32(hashStr(`${meta?.centerLat}_${meta?.centerLon}`)), step = sizeM <= 450 ? 28 : 34;
      for (let gx = -half + 20; gx <= half - 20; gx += step) for (let gz = -half + 20; gz <= half - 20; gz += step) {
        if (allBuildings.length >= 280) break;
        const x = gx + (rndInf() - 0.5) * 10, z = gz + (rndInf() - 0.5) * 10;
        if ((parks || []).some(p => pointInPoly(x, z, p.pts)) || (waters || []).some(w => w.closed && pointInPoly(x, z, w.pts)) || (lots || []).some(l => pointInPoly(x, z, l.pts))) continue;
        if (occupied.some(o => Math.hypot(x - o.x, z - o.z) < o.r + 10.5)) continue;
        let minD = Infinity, roadAng = 0;
        for (const seg of roadSegs) { const d = distToSegment(x, z, seg.a, seg.b) - seg.w * 0.5; if (d < minD) { minD = d; roadAng = Math.atan2(seg.b[1] - seg.a[1], seg.b[0] - seg.a[0]); } }
        if (minD < 10.5 || rndInf() > 0.72) continue;
        const bw = 9 + rndInf() * 11, bd = 8 + rndInf() * 10, cs = Math.cos(roadAng), sn = Math.sin(roadAng);
        const pts = [[-bw/2,-bd/2],[bw/2,-bd/2],[bw/2,bd/2],[-bw/2,bd/2]].map(([lx, lz]) => [x + lx*cs - lz*sn, z + lx*sn + lz*cs]);
        const h = minD < 26 && rndInf() < 0.28 ? 16 + rndInf() * 20 : 6.2 + rndInf() * 7.5;
        allBuildings.push({ id: `INF-${allBuildings.length}`, pts, height: h, type: h > 15 ? 'commercial' : 'residential', cx: x, cz: z, area: bw * bd, src: 'Infill' });
        occupied.push({ x, z, r: Math.max(bw, bd) * 0.6 }); infCount++;
        if (autoTrees.length < 240 && rndInf() < 0.45) autoTrees.push([x + bw * 0.72, z + bd * 0.6]);
      }
    }

    // 6. Multi-Archetype Facades, AO Skirts, Roofs, Vertipads & Real POI Business Signs!
    const officeGeos = [], resGeos = [], midGeos = [], roofGeos = [], awningGeos = [], padGeos = [], aoSkirtGeos = [];
    const roofPal = [0x8a7e72, 0x766f66, 0xb06848, 0x67727c], awnPal = [0xb94a3c, 0x2e6f78, 0xc98a3b, 0x3b4e6b];
    for (const b of allBuildings) {
      try {
        const h = (b.height > 75 && b.area < 120) ? 24 : Math.min(130, b.height);
        let minY = Infinity, maxY = -Infinity; const s = new THREE.Shape();
        b.pts.forEach(([x, z], i) => { const y = sample(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y; if (i === 0) s.moveTo(x, -z); else s.lineTo(x, -z); });
        this.buildingMeta.push({ src: b.src, type: b.type, h, area: b.area, cx: b.cx, cz: b.cz });

        const sk = new THREE.Shape(); b.pts.forEach(([x, z], i) => { const ox = b.cx + (x - b.cx) * 1.12, oz = b.cz + (z - b.cz) * 1.12; if (i === 0) sk.moveTo(ox, -oz); else sk.lineTo(ox, -oz); });
        const skg = new THREE.ShapeGeometry(sk); skg.rotateX(-Math.PI / 2); skg.translate(0, minY + 0.06, 0); aoSkirtGeos.push(skg.toNonIndexed());

        const baseY = minY - 4.0, totalH = (maxY - baseY) + h, topY = baseY + totalH;
        const raw = new THREE.ExtrudeGeometry(s, { depth: totalH, bevelEnabled: false }); raw.rotateX(-Math.PI / 2); raw.translate(0, baseY, 0);
        const g = raw.toNonIndexed(); g.computeVertexNormals();

        const rnd = mulberry32(hashStr(String(b.id))), uvOff = rnd();
        const isOffice = h >= 22 || /office|commercial|hotel/i.test(b.type);
        const isRes = !isOffice && (b.area < 360 || /house|residential|apartment/i.test(b.type));
        const target = isOffice ? officeGeos : (isRes ? resGeos : midGeos);
        const wTint = new THREE.Color(isOffice ? 0xffffff : (isRes ? [0xf6ece0, 0xead8c0, 0xdfb89f][Math.floor(rnd()*3)] : 0xebe6de));
        const rTint = new THREE.Color(roofPal[Math.floor(rnd() * roofPal.length)]);
        const pos = g.attributes.position.array, nor = g.attributes.normal.array;
        const wp = [], wn = [], wc = [], wu = [], rp = [], rn = [], rc = [];

        for (let i = 0; i < pos.length; i += 9) {
          const ny = (nor[i + 1] + nor[i + 4] + nor[i + 7]) / 3;
          if (ny > 0.65) { for (let k = 0; k < 3; k++) { const o = i + k * 3; rp.push(pos[o], pos[o + 1], pos[o + 2]); rn.push(nor[o], nor[o + 1], nor[o + 2]); rc.push(rTint.r, rTint.g, rTint.b); } }
          else if (ny > -0.65) {
            const useX = Math.abs(nor[i + 2]) > Math.abs(nor[i]);
            for (let k = 0; k < 3; k++) {
              const o = i + k * 3, px = pos[o], py = pos[o + 1], pz = pos[o + 2];
              const ao = 0.72 + 0.28 * Math.min(1, Math.max(0, (py - minY) / 14));
              wp.push(px, py, pz); wn.push(nor[o], nor[o + 1], nor[o + 2]); wc.push(wTint.r * ao, wTint.g * ao, wTint.b * ao);
              wu.push((useX ? px : pz) / (isOffice ? 18 : 13) + uvOff, (py - minY) / (isOffice ? 18 : 12.8));
            }
          }
        }
        if (wp.length) { const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3)); wg.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(wu, 2)); target.push(wg); }
        if (rp.length) { const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3)); rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3)); roofGeos.push(rg); }

        if (b.area < 340 && h < 14) {
          const apexY = topY + Math.min(3.6, Math.sqrt(b.area) * 0.22), hc = new THREE.Color(0xb26245), hp = [], hn = [], hcl = [];
          for (let i = 0; i < b.pts.length; i++) {
            const p0 = b.pts[i], p1 = b.pts[(i + 1) % b.pts.length];
            hp.push(b.cx + (p0[0] - b.cx) * 1.09, topY, b.cz + (p0[1] - b.cz) * 1.09, b.cx + (p1[0] - b.cx) * 1.09, topY, b.cz + (p1[1] - b.cz) * 1.09, b.cx, apexY, b.cz);
            for (let k = 0; k < 3; k++) { hn.push(0, 0.85, 0); hcl.push(hc.r, hc.g, hc.b); }
          }
          const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute('normal', new THREE.Float32BufferAttribute(hn, 3)); hg.setAttribute('color', new THREE.Float32BufferAttribute(hcl, 3)); hg.computeVertexNormals(); roofGeos.push(hg);
        } else if (b.area > 160) {
          const hg = new THREE.BoxGeometry(3.2, 1.8, 2.4); hg.translate(b.cx + 2, topY + 0.9, b.cz - 1);
          const tn = new THREE.CylinderGeometry(1.1, 1.1, 2.2, 8); tn.translate(b.cx - 2.2, topY + 1.1, b.cz + 1.5);
          roofGeos.push(hg.toNonIndexed(), tn.toNonIndexed());
          if (h >= 24) { const pd = new THREE.PlaneGeometry(12, 12); pd.rotateX(-Math.PI / 2); pd.translate(b.cx, topY + 0.25, b.cz); padGeos.push(pd.toNonIndexed()); }
        }
        if (b.pts.length >= 2 && rnd() > 0.35 && h >= 5.5) {
          const p0 = b.pts[0], p1 = b.pts[1], dx = p1[0] - p0[0], dz = p1[1] - p0[1], len = Math.hypot(dx, dz);
          if (len >= 5 && len <= 45) {
            const nx = dz / len, nz = -dx / len, ac = new THREE.Color(awnPal[Math.floor(rnd() * awnPal.length)]);
            const aw = new THREE.BoxGeometry(Math.min(len * 0.72, 12), 0.14, 1.45); aw.rotateX(0.32); aw.rotateY(-Math.atan2(dz, dx));
            aw.translate((p0[0] + p1[0]) * 0.5 + nx * 0.65, maxY + 3.4, (p0[1] + p1[1]) * 0.5 + nz * 0.65);
            const ag = aw.toNonIndexed(), col = new Float32Array(ag.attributes.position.count * 3);
            for (let k = 0; k < col.length; k += 3) { col[k] = ac.r; col[k + 1] = ac.g; col[k + 2] = ac.b; }
            ag.setAttribute('color', new THREE.BufferAttribute(col, 3)); awningGeos.push(ag);
          }
        }
      } catch {}
    }

    if (aoSkirtGeos.length) this.root.add(new THREE.Mesh(mergeGeos(aoSkirtGeos), this.aoSkirtMat));
    if (officeGeos.length) { const m = new THREE.Mesh(mergeGeos(officeGeos, true), this.officeMat); this.root.add(m); this.pickMeshes.push(m); }
    if (resGeos.length) { const m = new THREE.Mesh(mergeGeos(resGeos, true), this.resMat); this.root.add(m); this.pickMeshes.push(m); }
    if (midGeos.length) { const m = new THREE.Mesh(mergeGeos(midGeos, true), this.midMat); this.root.add(m); this.pickMeshes.push(m); }
    if (roofGeos.length) { const rm = new THREE.Mesh(mergeGeos(roofGeos), this.roofMat); this.root.add(rm); this.pickMeshes.push(rm); }
    if (awningGeos.length) this.root.add(new THREE.Mesh(mergeGeos(awningGeos), this.awningMat));
    if (padGeos.length) { this.padMesh = new THREE.Mesh(mergeGeos(padGeos, true), this.padMat); this.padMesh.visible = this.biomeIdx === 1; this.root.add(this.padMesh); }

    // Real-World Overture Places Business Signboards (1 single draw call!)
    if (places && places.length) {
      this.poiMat.map?.dispose(); this.poiMat.map = makePoiAtlas(places); this.poiMat.needsUpdate = true;
      const signGeos = [];
      places.slice(0, 16).forEach((pl, idx) => {
        const g = new THREE.PlaneGeometry(5.6, 1.4).toNonIndexed();
        const col = idx % 2, row = Math.floor(idx / 2);
        const u0 = col * 0.5, u1 = u0 + 0.5, v1 = 1 - row * 0.125, v0 = v1 - 0.125;
        const uv = g.attributes.uv;
        uv.setXY(0,u0,v1); uv.setXY(1,u0,v0); uv.setXY(2,u1,v1); uv.setXY(3,u0,v0); uv.setXY(4,u1,v0); uv.setXY(5,u1,v1);
        g.translate(pl.x, sample(pl.x, pl.z) + 5.6, pl.z);
        signGeos.push(g);
      });
      this.root.add(new THREE.Mesh(mergeGeos(signGeos, true), this.poiMat));
    }

    // 7. Distant Haze Skyline Ring (FIX #2: deeply grounded at minT - 12 => zero floating!)
    const skyBoxG = new THREE.BoxGeometry(1, 1, 1); skyBoxG.translate(0, 0.5, 0);
    const skyInst = new THREE.InstancedMesh(skyBoxG, this.skylineMat, 30);
    const dummy = new THREE.Object3D(), srnd = mulberry32(77);
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2 + (srnd() - 0.5) * 0.14, dist = half + 115 + srnd() * 140;
      dummy.position.set(Math.cos(a) * dist, minT - 12, Math.sin(a) * dist);
      dummy.rotation.set(0, srnd() * Math.PI, 0);
      dummy.scale.set(28 + srnd() * 38, 30 + srnd() * 68, 28 + srnd() * 32);
      dummy.updateMatrix(); skyInst.setMatrixAt(i, dummy.matrix);
    }
    this.root.add(skyInst);

    // 8. Streetlights & Night Pools
    if (lampSpots.length) {
      const poleG = new THREE.CylinderGeometry(0.09, 0.14, 7.2, 6); poleG.translate(0, 3.6, 0);
      const headG = new THREE.BoxGeometry(0.4, 0.2, 0.85); headG.translate(0, 7.2, 0.35);
      const poles = new THREE.InstancedMesh(poleG, this.poleMat, lampSpots.length);
      const heads = new THREE.InstancedMesh(headG, this.lampGlowMat, lampSpots.length);
      const poolG = new THREE.PlaneGeometry(14, 14); poolG.rotateX(-Math.PI / 2);
      this.lampPools = new THREE.InstancedMesh(poolG, this.poolMat, lampSpots.length); this.lampPools.visible = this.moodIdx === 2;
      lampSpots.forEach(([x, z, ang], i) => {
        const y = sample(x, z); dummy.position.set(x, y, z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix); heads.setMatrixAt(i, dummy.matrix);
        dummy.position.set(x, y + 0.40, z); dummy.updateMatrix(); this.lampPools.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(poles, heads, this.lampPools);
    }

    // 9. Palms & Broadleaf Trees
    if (autoTrees.length) {
      const trunkG = new THREE.CylinderGeometry(0.16, 0.30, isTropical ? 7.0 : 3.4, 6); trunkG.translate(0, isTropical ? 3.5 : 1.7, 0);
      const trunks = new THREE.InstancedMesh(trunkG, this.trMat, autoTrees.length);
      const leaves = new THREE.InstancedMesh(isTropical ? makePalmLeafGeo() : makeBroadLeafGeo(), this.lfMat, autoTrees.length);
      autoTrees.forEach(([x, z], i) => {
        const sc = 0.72 + (i % 5) * 0.13; dummy.position.set(x, sample(x, z), z); dummy.rotation.set(0, i * 1.37, 0); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix); leaves.setMatrixAt(i, dummy.matrix);
      });
      this.root.add(trunks, leaves);
    }

    // 10. Alive Street Life
    this.life = buildStreetLife({ paths: trafficPaths, signalNodes, poleSpots, propSpots, sample, half, isTropical, mats: this.lifeMats });
    this.root.add(this.life.group);

    this.applyBiomeLook();
    const ovTag = meta?.pmStatus ? ` · OVT:${meta.ovtAdded||0} VIDA:${meta.vidaAdded||0} POI:${meta.poiCount||0}` : '';
    this.summaryText = `${allBuildings.length} bldgs${ovTag} · ${this.life.count} cars`;
    this.resetCamera();
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    const dt = Math.min(this.clock.getDelta(), 0.05), el = this.clock.elapsedTime;
    if (this.walkMode && this.walkMove !== 0) {
      const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
      const step = fwd.multiplyScalar(this.walkMove * 9.5 * dt);
      this.camera.position.add(step); this.controls.target.add(step);
    }
    this.controls.update();
    this.skyMesh.position.copy(this.camera.position);
    if (this.life) this.life.update(dt, el, this.moodIdx, this.biomeIdx);
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.timer += dt; this.smoothMs += (dt * 1000 - this.smoothMs) * 0.12;
    if (this.timer >= 0.45) {
      const fps = Math.round(this.frames / this.timer); this.frames = 0; this.timer = 0;
      this.onStats?.({ fps, ms: this.smoothMs.toFixed(1), dc: this.renderer.info.render.calls, tri: (this.renderer.info.render.triangles / 1000).toFixed(1) + 'k', summary: this.summaryText });
    }
  }
}
