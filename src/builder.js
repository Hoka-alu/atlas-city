import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hashStr, mulberry32 } from './projection.js';
import { distToSegment, clipPolyline, subdividePts, buildRoadWithCurbs, buildDisc, buildCrosswalk, buildSteps, buildSeawalls } from './roads.js';
import { buildStreetLife } from './life.js';
import { createInteriorWallMaterial, createWaterMaterial, createFoliageMaterial, makePalmFrondTex, makeLeafClusterTex, makeRoadTexV2, makeSidewalkTex, makeGraniteTex, makeStripedAwningTex, makeRoofTex } from './shaders.js';
import { buildArchitecture } from './architecture.js';
import { WorldCore } from './core/world.js';
import { SpatialField } from './core/spatialField.js';
import { GenomeStore } from './core/genome.js';
import { SmartCameraRig } from './core/cameraRig.js';
import { RoadDNAStore, TrackBuffer, DustSystem, createSurfaceAsphaltMaterial, applyRoadDNA, buildSurfaceDetails } from './gudeye/surfaces.js';
import { getWeatheringAtlas, applyBuildingDNA, buildRooftopVernacular } from './gudeye/constructions.js';

function mergeGeos(list, withUV = false, withRoadIdx = false) {
  const valid = list.filter(g => g?.attributes?.position?.count > 0);
  let total = 0; for (const g of valid) total += g.attributes.position.count;
  const pos = new Float32Array(total*3), nor = new Float32Array(total*3), col = new Float32Array(total*3);
  const uv = withUV ? new Float32Array(total*2) : null, rIdx = withRoadIdx ? new Float32Array(total) : null;
  let off = 0;
  for (const g of valid) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off*3); nor.set(g.attributes.normal.array, off*3);
    if (g.attributes.color) col.set(g.attributes.color.array, off*3); else for (let i=0;i<n*3;i++) col[off*3+i]=1;
    if (withUV && g.attributes.uv) uv.set(g.attributes.uv.array, off*2);
    if (withRoadIdx && g.attributes.aRoadIdx) rIdx.set(g.attributes.aRoadIdx.array, off);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (withUV) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (withRoadIdx) out.setAttribute('aRoadIdx', new THREE.BufferAttribute(rIdx, 1));
  return out;
}

function makeSampler(terrain) {
  const { gridRes, sizeM, heights } = terrain, half = sizeM*0.5, clean = heights.map(h => Number.isFinite(h)?h:0);
  if (gridRes >= 4) for (let pass=0;pass<2;pass++) { const cp = clean.slice(); for (let gz=0;gz<gridRes;gz++) for (let gx=0;gx<gridRes;gx++) { const idx=gz*gridRes+gx, nb=[]; for(let dz=-1;dz<=1;dz++) for(let dx=-1;dx<=1;dx++){if(!dx&&!dz)continue;const nx=gx+dx,nz=gz+dz;if(nx>=0&&nx<gridRes&&nz>=0&&nz<gridRes)nb.push(cp[nz*gridRes+nx]);} nb.sort((a,b)=>a-b); const med=nb[nb.length>>1]; if(Math.abs(cp[idx]-med)>15)clean[idx]=med; } }
  return (x,z) => { const fx=Math.max(0,Math.min(1,(x+half)/sizeM))*(gridRes-1), fz=Math.max(0,Math.min(1,(z+half)/sizeM))*(gridRes-1), x0=Math.floor(fx), z0=Math.floor(fz), x1=Math.min(gridRes-1,x0+1), z1=Math.min(gridRes-1,z0+1), tx=fx-x0, tz=fz-z0; return (clean[z0*gridRes+x0]*(1-tx)+clean[z0*gridRes+x1]*tx)*(1-tz)+(clean[z1*gridRes+x0]*(1-tx)+clean[z1*gridRes+x1]*tx)*tz; };
}

function makePoiAtlas(places) {
  const c=document.createElement('canvas'); c.width=c.height=512; const ctx=c.getContext('2d'); ctx.fillStyle='#181e28'; ctx.fillRect(0,0,512,512);
  const cols=['#c4483a','#2c6f7e','#d49236','#3b568a','#3d7a4f','#6e4785'];
  places.slice(0,16).forEach((p,idx)=>{const cx=(idx%2)*256,cy=Math.floor(idx/2)*64;ctx.fillStyle=cols[idx%cols.length];ctx.fillRect(cx+4,cy+4,248,56);ctx.strokeStyle='#ffe9c4';ctx.lineWidth=3;ctx.strokeRect(cx+6,cy+6,244,52);ctx.fillStyle='#fff9eb';ctx.font='800 18px "Segoe UI",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(p.name.toUpperCase(),cx+128,cy+33);});
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4; return t;
}
function makeGroundTexV2() {
  const S=512, c=document.createElement('canvas'); c.width=c.height=S; const ctx=c.getContext('2d'); ctx.fillStyle='#c8beae'; ctx.fillRect(0,0,S,S);
  for(let i=0;i<65;i++){const x=(i*179)%S,y=(i*293)%S,r=34+(i%48),g=ctx.createRadialGradient(x,y,4,x,y,r);g.addColorStop(0,i%3===0?'rgba(116,126,96,0.09)':(i%2===0?'rgba(242,232,216,0.08)':'rgba(104,92,76,0.08)'));g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);}
  for(let i=0;i<9000;i++){ctx.fillStyle=i%2===0?'rgba(0,0,0,0.025)':'rgba(255,248,236,0.03)';ctx.fillRect((i*197)%S,(i*353)%S,1.5,1.5);}
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(16,16); t.anisotropy=4; return t;
}
function makeSolarPadTex() { const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.fillStyle='#1d2d3a';ctx.fillRect(0,0,128,128);ctx.strokeStyle='#67e8f9';ctx.lineWidth=6;ctx.beginPath();ctx.arc(64,64,52,0,Math.PI*2);ctx.stroke();ctx.fillStyle='#ffd87a';ctx.fillRect(42,34,11,60);ctx.fillRect(75,34,11,60);ctx.fillRect(42,59,44,10);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t; }
function makeLampHalo() { const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d'),g=ctx.createRadialGradient(32,32,2,32,32,30);g.addColorStop(0,'rgba(255,244,200,0.95)');g.addColorStop(0.35,'rgba(255,196,95,0.45)');g.addColorStop(1,'rgba(255,180,80,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t; }
function makeBumpTex() { const c=document.createElement('canvas');c.width=128;c.height=64;const ctx=c.getContext('2d');ctx.fillStyle='#5c5b58';ctx.fillRect(0,0,128,64);for(let x=0;x<128;x+=16){ctx.fillStyle=(x/16)%2===0?'rgba(235,230,218,0.82)':'rgba(40,42,46,0.65)';ctx.fillRect(x,8,10,48);}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;return t; }
function makeSetbackTowerGeo() { const b=new THREE.BoxGeometry(1,0.56,0.9);b.translate(0,0.28,0);const m=new THREE.BoxGeometry(0.76,0.3,0.72);m.translate(0,0.71,0);const cr=new THREE.BoxGeometry(0.48,0.14,0.48);cr.translate(0,0.93,0);return mergeGeos([b.toNonIndexed(),m.toNonIndexed(),cr.toNonIndexed()]); }
function makePalmCrownGeo() { const parts=[];for(let i=0;i<10;i++){const tier=i<6?0:1,g=new THREE.PlaneGeometry(1.65,4.4,1,5),p=g.attributes.position;for(let k=0;k<p.count;k++){const y=p.getY(k)+2.2,t=y/4.4;p.setXYZ(k,p.getX(k),y*(tier===0?0.58:0.34)-t*t*(tier===0?1.55:2.15),t*t*(tier===0?1.45:2.1)+t*2.9);}g.computeVertexNormals();g.rotateY((i/(tier===0?6:4))*Math.PI*2+tier*0.65);g.translate(0,tier===0?7.35:7.0,0);parts.push(g.toNonIndexed());}return mergeGeos(parts,true); }
function makePalmTrunkGeo() { const g=new THREE.CylinderGeometry(0.14,0.3,7.2,7,5),p=g.attributes.position;for(let k=0;k<p.count;k++){const t=(p.getY(k)+3.6)/7.2;p.setX(k,p.getX(k)+Math.sin(t*Math.PI*0.65)*0.45);}g.computeVertexNormals();g.translate(0,3.6,0);const parts=[g.toNonIndexed()];for(let c=0;c<3;c++){const nut=new THREE.SphereGeometry(0.18,5,4);nut.translate(0.45+Math.cos(c*2.1)*0.22,6.85,Math.sin(c*2.1)*0.22);parts.push(nut.toNonIndexed());}return mergeGeos(parts); }
function makeBroadCanopyGeo() { const parts=[],cfg=[[0,5.2,0,4.4,4.2,0.12,0],[0,5.2,0,4.4,4.2,-0.12,Math.PI/2],[0.8,4.8,0.6,3.8,3.6,0.24,0.7],[-0.9,4.9,-0.6,3.8,3.6,-0.22,2.3],[0,5.9,0,4.0,4.0,Math.PI/2,0.4],[0.7,4.4,-0.8,3.4,3.2,0.35,1.4],[-0.8,4.5,0.8,3.4,3.2,-0.35,2.8]];for(const[x,y,z,w,h,rx,ry]of cfg){const g=new THREE.PlaneGeometry(w,h);g.rotateX(rx);g.rotateY(ry);g.translate(x,y,z);parts.push(g.toNonIndexed());}return mergeGeos(parts,true); }

const HEAT_MODES = ['off', 'prof', 'spine', 'svf', 'trap', 'retail'];
const HEAT_LABELS = { off: 'Off', prof: 'Prof', spine: 'Spine', svf: 'SVF', trap: 'Trap', retail: 'Shop' };
const FOG_MODES = ['auto', 'clear', 'mist'];
const FOG_LABELS = { auto: 'Auto', clear: 'Clear', mist: 'Mist' };

export class CityEngine3D {
  constructor(canvas, onStats) {
    this.canvas = canvas; this.onStats = onStats;
    this.world = new WorldCore({ lat: 6.4297, lon: 3.4255, timeOfDay: 16.85, season: 'dry' });
    this.field = null; this.genomes = new GenomeStore(); this.dnaStore = new RoadDNAStore();
    this.trackBuf = new TrackBuffer(400); this.dustSys = new DustSystem(120);
    this.weatherTex = getWeatheringAtlas();
    this.heatModeIdx = 0; this.fogModeIdx = 0; this._citySizeM = 400;
    this.heatCanvas = document.createElement('canvas'); this.heatCanvas.width = this.heatCanvas.height = 64;
    this.heatTex = new THREE.CanvasTexture(this.heatCanvas); this.heatTex.colorSpace = THREE.SRGBColorSpace; this.heatTex.magFilter = THREE.LinearFilter;
    this.heatMesh = null; this.roadMesh = null; this.wallMesh = null; this.hlGroup = null; this.roadHlGroup = null;
    this.pciBias = 0; this.selectedGenomeId = null; this.selectedRoadIdx = -1;
    this._sampleFn = () => 0; this.acceptedBoxes = []; this.roadSegs = []; this.carInst = null; this._prevCars = [];
    this._tmpM = new THREE.Matrix4(); this._tmpP = new THREE.Vector3(); this._tmpQ = new THREE.Quaternion(); this._tmpS = new THREE.Vector3(); this._tmpE = new THREE.Euler();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.FogExp2(0xa6947e, 0.0009);
    this.camera = new THREE.PerspectiveCamera(44, 1, 2.0, 2800);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.09; this.controls.maxPolarAngle = Math.PI * 0.495;
    this.camRig = new SmartCameraRig(this.camera, this.controls);

    this.root = new THREE.Group(); this.scene.add(this.root);
    this.scene.add(this.dustSys.points);
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1350, 20, 12), new THREE.MeshBasicMaterial({ map: this.world.skyTex, side: THREE.BackSide, fog: false }));
    this.scene.add(this.skyMesh);
    this.horizonDisc = new THREE.Mesh(new THREE.CircleGeometry(1300, 32), new THREE.MeshBasicMaterial({ color: 0x9b8b77 }));
    this.horizonDisc.rotation.x = -Math.PI / 2; this.horizonDisc.position.y = -2.2; this.scene.add(this.horizonDisc);
    this.hemi = new THREE.HemisphereLight(0xfff4e2, 0x868c94, 1.15); this.sun = new THREE.DirectionalLight(0xffe1b5, 1.65); this.scene.add(this.hemi, this.sun);

    this.roadTex = makeRoadTexV2(); this.sidewalkTex = makeSidewalkTex(); this.graniteTex = makeGraniteTex();
    this.groundTex = makeGroundTexV2(); this.lampHaloTex = makeLampHalo(); this.solarPadTex = makeSolarPadTex();
    this.awningTex = makeStripedAwningTex(); this.roofTex = makeRoofTex(); this.bumpTex = makeBumpTex();
    this.palmFrondTex = makePalmFrondTex(); this.leafClusterTex = makeLeafClusterTex();

    const wu = this.world.u, po = (f, u) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u });
    this.tMat = new THREE.MeshLambertMaterial({ map: this.groundTex, vertexColors: true });
    this.heatMat = new THREE.MeshBasicMaterial({ map: this.heatTex, transparent: true, opacity: 0.72, depthWrite: false, ...po(-8, -16) });
    this.overlayMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(1, 2) });
    this.vergeMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-1, -1) });
    this.aoSkirtMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.20, depthWrite: false, ...po(-1, -2) });
    this.spillMat = new THREE.MeshBasicMaterial({ color: 0xffd180, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, ...po(-3, -6) });
    this.waterMat = createWaterMaterial(wu);
    this.roadMat = createSurfaceAsphaltMaterial(this.roadTex, this.trackBuf.tex, wu, 400);
    this.sidewalkMat = new THREE.MeshLambertMaterial({ map: this.sidewalkTex, vertexColors: true, ...po(-1, -2) });
    this.graniteMat = new THREE.MeshLambertMaterial({ map: this.graniteTex, vertexColors: true });
    this.solarStripMat = new THREE.MeshBasicMaterial({ color: 0x5ef6ff, ...po(-4, -8) });
    this.junctionMat = new THREE.MeshLambertMaterial({ color: 0x5c626d, ...po(-5, -10) });
    this.crossMat = new THREE.MeshLambertMaterial({ vertexColors: true, ...po(-7, -14) });
    this.stepMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.railMat = new THREE.MeshLambertMaterial({ color: 0xc2c9d2 });
    this.pierMat = new THREE.MeshLambertMaterial({ map: this.graniteTex, color: 0xc2bbb0 });
    this.fenceMat = new THREE.MeshLambertMaterial({ color: 0xdcd0c0 });
    this.gateMat = new THREE.MeshLambertMaterial({ color: 0x2d333c });
    this.grateMat = new THREE.MeshLambertMaterial({ color: 0x2a2f36, ...po(-2, -4) });
    this.wallShaderMat = createInteriorWallMaterial(wu, this.weatherTex);
    this.roofMat = new THREE.MeshLambertMaterial({ map: this.roofTex, vertexColors: true });
    this.detailMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.awningMat = new THREE.MeshLambertMaterial({ map: this.awningTex, vertexColors: true });
    this.poiMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.FrontSide });
    this.poleMat = new THREE.MeshLambertMaterial({ color: 0x485260 });
    this.lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xebe4da });
    this.poolMat = new THREE.MeshBasicMaterial({ map: this.lampHaloTex, transparent: true, opacity: 0.52, blending: THREE.AdditiveBlending, depthWrite: false });
    this.trMat = new THREE.MeshLambertMaterial({ color: 0x6b4f37 });
    this.palmLeafMat = createFoliageMaterial(this.palmFrondTex, 5.2, 0xf2ffe8, wu);
    this.broadLeafMat = createFoliageMaterial(this.leafClusterTex, 3.0, 0xffffff, wu);
    this.skylineMat = new THREE.MeshLambertMaterial({ color: 0x9aa4ae });
    this.padMat = new THREE.MeshBasicMaterial({ map: this.solarPadTex, ...po(-2, -4) });
    this.hlLineMat = new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.90 });
    this.hlTickMat = new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.42 });
    this.roadHlMat = new THREE.LineBasicMaterial({ color: 0xffc864, transparent: true, opacity: 0.92 });

    this.roofPropMats = {
      steel: new THREE.MeshLambertMaterial({ color: 0x4b515a }),
      polyTank: new THREE.MeshLambertMaterial({ color: 0x191b1e }),
      rebar: new THREE.MeshLambertMaterial({ color: 0x6a3c28 }),
      dish: new THREE.MeshLambertMaterial({ color: 0xdce1e6 })
    };
    this.surfMats = {
      iron: new THREE.MeshLambertMaterial({ color: 0x2b3038, ...po(-7, -14) }),
      bump: new THREE.MeshLambertMaterial({ map: this.bumpTex, ...po(-7, -14) }),
      heave: new THREE.MeshLambertMaterial({ map: this.sidewalkTex, color: 0xbcb3a4, ...po(-3, -6) }),
      clod: new THREE.MeshLambertMaterial({ color: 0x6d4f3a })
    };
    this.lifeMats = {
      car: new THREE.MeshLambertMaterial({ color: 0xffffff }), headlight: new THREE.MeshBasicMaterial({ color: 0xfff8dc }), taillight: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
      pole: new THREE.MeshLambertMaterial({ color: 0x404650 }), wire: new THREE.LineBasicMaterial({ color: 0x20252c, transparent: true, opacity: 0.65 }),
      sigGreen: new THREE.MeshBasicMaterial({ color: 0x34f59a }), sigRed: new THREE.MeshBasicMaterial({ color: 0xff453a }), bench: new THREE.MeshLambertMaterial({ color: 0x7c5c40 }),
      mote: new THREE.PointsMaterial({ color: 0xffe4aa, size: 1.4, transparent: true, opacity: 0.55, depthWrite: false })
    };
    this.mats = [this.tMat,this.overlayMat,this.vergeMat,this.waterMat,this.roadMat,this.sidewalkMat,this.graniteMat,this.junctionMat,this.crossMat,this.stepMat,this.railMat,this.pierMat,this.fenceMat,this.gateMat,this.wallShaderMat,this.roofMat,this.detailMat,this.awningMat,this.poleMat,this.trMat,this.palmLeafMat,this.broadLeafMat,this.skylineMat,this.roofPropMats.steel,this.roofPropMats.polyTank,this.roofPropMats.rebar,this.roofPropMats.dish,this.surfMats.iron,this.surfMats.bump,this.surfMats.heave,this.surfMats.clod,this.lifeMats.car,this.lifeMats.pole,this.lifeMats.bench];
    this.lampPools=null; this.spillMesh=null; this.solarStripMesh=null; this.padMesh=null; this.life=null;
    this.wireOn=false; this.moodIdx=0; this.moods=['Golden','Noon','Night']; this.biomeIdx=0; this.biomes=['Real','Solar','Clay'];
    this.infillOn=true; this.lastSnap=null; this.walkMode=false; this.walkStart={x:0,y:2,z:40,ang:0}; this.walkMove=0;
    this.buildingMeta=[]; this.pickMeshes=[]; this.summaryText='No snapshot loaded'; this._ctxLost=false;

    const pb=document.querySelector('.topbar .badge'); if(pb) pb.textContent='M2b · DATA';
    WorldCore.attachContextGuard(canvas, () => { this._ctxLost=true; }, () => { this._ctxLost=false; if(this.lastSnap) this.buildCity(this.lastSnap); });
    this.injectUI(); this.bindInspector(); this.syncThreeFromWorld();
    this.clock=new THREE.Clock(); this.frames=0; this.timer=0; this.smoothMs=16.6;
    window.addEventListener('resize', () => this.resize()); this.resize(); this.loop();
  }

  clearHighlight() {
    if (this.hlGroup) { this.hlGroup.traverse(c => c.geometry?.dispose?.()); this.root.remove(this.hlGroup); this.hlGroup = null; }
    if (this.roadHlGroup) { this.roadHlGroup.traverse(c => c.geometry?.dispose?.()); this.root.remove(this.roadHlGroup); this.roadHlGroup = null; }
  }
  highlightBuilding(meta, boxEntry) {
    this.clearHighlight(); if (!meta || !boxEntry?.pts?.length) return;
    const pts = boxEntry.pts; let minY = Infinity, maxY = -Infinity;
    for (const [x, z] of pts) { const y = this._sampleFn(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y; }
    const gY = minY + 0.34, tY = maxY + meta.h + 0.22, botV = [], topV = [], tickV = [];
    for (const [x, z] of pts) {
      const gx = meta.cx+(x-meta.cx)*1.055, gz = meta.cz+(z-meta.cz)*1.055, tx = meta.cx+(x-meta.cx)*1.03, tz = meta.cz+(z-meta.cz)*1.03;
      botV.push(new THREE.Vector3(gx,gY,gz)); topV.push(new THREE.Vector3(tx,tY,tz)); tickV.push(tx,gY,tz,tx,tY,tz);
    }
    const g = new THREE.Group();
    g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(botV), this.hlLineMat));
    g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(topV), this.hlLineMat));
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tickV, 3)); g.add(new THREE.LineSegments(tg, this.hlTickMat));
    this.hlGroup = g; this.root.add(g);
  }
  // Dual outer-edge amber highlight (keeps road center dashes & potholes 100% clear!)
  highlightRoad(dna) {
    this.clearHighlight(); if (!dna?.pts || dna.pts.length < 2) return;
    const hw = dna.width * 0.48, L = [], R = [], pts = dna.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l, nz = dx / l, y = this._sampleFn(pts[i][0], pts[i][1]) + 0.44;
      L.push(new THREE.Vector3(pts[i][0] + nx * hw, y, pts[i][1] + nz * hw));
      R.push(new THREE.Vector3(pts[i][0] - nx * hw, y, pts[i][1] - nz * hw));
    }
    const g = new THREE.Group();
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(L), this.roadHlMat));
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(R), this.roadHlMat));
    this.roadHlGroup = g; this.root.add(g);
  }

  refreshHeatmap() {
    const mode = HEAT_MODES[this.heatModeIdx], hb = document.getElementById('heatBtn');
    if (hb) { hb.textContent = `Heat:${HEAT_LABELS[mode]}`; hb.classList.toggle('active', mode !== 'off'); }
    if (!this.heatMesh) return;
    if (mode === 'off' || !this.field) { this.heatMesh.visible = false; return; }
    this.field.paintDebugCanvas(this.heatCanvas, mode); this.heatTex.needsUpdate = true; this.heatMesh.visible = true;
  }

  showGenomeCard(dna, meta, boxEntry) {
    const card = document.getElementById('genomeCard'), rc = document.getElementById('roadCard'); if (rc) rc.style.display = 'none';
    if (!card || !dna) return; this.selectedGenomeId = dna.id; this.selectedRoadIdx = -1; this.highlightBuilding(meta, boxEntry);
    const flags = [dna.hasTank?'Tank':'', dna.hasRebar?'Rebar':'', dna.hasGrilles?'Grille':'', dna.hasDish?'Dish':''].filter(Boolean).join('·') || 'Minimal';
    document.getElementById('gHead').textContent = `${dna.id} · ${meta.h.toFixed(1)}m · ${Math.round(meta.area)}m² · ${meta.wallMat||dna.finish}/${meta.roofMode||dna.roofType}`;
    document.getElementById('gMeta').textContent = `${meta.region||''} E${meta.epoch||'?'} · Obs:${meta.obsFlags||'Inf'} · P:${meta.partsCount||0} E:${meta.entCount||0} · Prof ${dna.prof} · Age ${dna.age} · ${flags}`;
    document.getElementById('gProf').value = dna.prof; document.getElementById('gAge').value = dna.age; card.style.display = 'flex';
  }

  showRoadCard(idx) {
    const rc = document.getElementById('roadCard'), gc = document.getElementById('genomeCard'); if (gc) gc.style.display = 'none';
    const dna = this.dnaStore.getEffective(idx); if (!rc || !dna) return;
    this.selectedRoadIdx = idx; this.selectedGenomeId = null; this.highlightRoad(dna);
    document.getElementById('rHead').textContent = `Road #${dna.id} · ${dna.cls} · ${dna.width.toFixed(1)}m (${dna.src})`;
    document.getElementById('rMeta').textContent = `Surface: ${dna.surfType.toUpperCase()} · PCI ${Math.round(dna.pci*100)} · Stress ${dna.stress.toFixed(2)}`;
    document.getElementById('rPci').value = dna.pci;
    rc.querySelectorAll('[data-rs]').forEach(b => b.classList.toggle('active', b.dataset.rs === dna.surfType));
    rc.style.display = 'flex';
  }

  injectUI() {
    const tools = document.querySelector('.hud-tools'); if (!tools || document.getElementById('envBtn')) return;
    const oldMood = document.getElementById('moodBtn'); if (oldMood) oldMood.style.display = 'none';
    const mk = (id, txt, fn) => { const b=document.createElement('button'); b.className='tool-btn'; b.id=id; b.textContent=txt; b.style.padding='7px 9px'; b.addEventListener('click',()=>fn(b)); return b; };
    const biomeBtn = mk('biomeBtn','Real', b=>{ this.biomeIdx=(this.biomeIdx+1)%3; b.textContent=this.biomes[this.biomeIdx]; this.applyBiomeLook(); });
    const infillBtn = mk('infillBtn','Fill: On', b=>{ this.infillOn=!this.infillOn; b.textContent=this.infillOn?'Fill: On':'Fill: Off'; b.classList.toggle('active',this.infillOn); if(this.lastSnap)this.buildCity(this.lastSnap); });
    infillBtn.classList.add('active');
    const envBtn = mk('envBtn', this.world.formatClock(), b=>{ const d=document.getElementById('envDrawer'); if(!d)return; const open=d.style.display==='flex'; d.style.display=open?'none':'flex'; b.classList.toggle('active',!open); });
    const walkBtn = mk('walkBtn','Walk', b=>this.toggleWalk(b));
    tools.insertBefore(envBtn, tools.firstChild); tools.insertBefore(infillBtn, tools.firstChild); tools.insertBefore(biomeBtn, tools.firstChild); tools.appendChild(walkBtn);

    const dr = document.createElement('div'); dr.id = 'envDrawer';
    dr.style.cssText = 'position:fixed;left:8px;right:8px;bottom:56px;max-width:440px;margin:0 auto;z-index:16;display:none;flex-direction:column;gap:6px;background:rgba(11,15,23,0.94);backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,0.16);border-radius:12px;padding:9px 11px;font-family:monospace;font-size:10px;color:#e6edf5;';
    dr.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:4px;flex-wrap:wrap;"><span id="envInfo">--°C · Wet 0% · Dust 0%</span><div style="display:flex;gap:3px;"><button class="tool-btn" data-sn="dry" style="padding:3px 6px;font-size:9px">Dry</button><button class="tool-btn" data-sn="harmattan" style="padding:3px 6px;font-size:9px">Harm</button><button class="tool-btn" data-sn="rainy" style="padding:3px 6px;font-size:9px">Rain</button><button class="tool-btn" id="fogBtn" style="padding:3px 6px;font-size:9px">Fog:Auto</button><button class="tool-btn" id="heatBtn" style="padding:3px 6px;font-size:9px">Heat:Off</button><button class="tool-btn" id="envPlayBtn" style="padding:3px 6px;font-size:9px">▶</button></div></div><label style="display:flex;align-items:center;gap:6px;">TOD <input id="envTod" type="range" min="0" max="24" step="0.05" value="16.85" style="flex:1"></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;"><label style="display:flex;align-items:center;gap:3px;">Rain <input id="envRain" type="range" min="0" max="1" step="0.02" value="0" style="width:100%"></label><label style="display:flex;align-items:center;gap:3px;">Wind <input id="envWind" type="range" min="0" max="2.5" step="0.05" value="1" style="width:100%"></label><label style="display:flex;align-items:center;gap:3px;">Prof <input id="envProf" type="range" min="-0.5" max="0.5" step="0.05" value="0" style="width:100%"></label><label style="display:flex;align-items:center;gap:3px;">PCI <input id="envPci" type="range" min="-0.7" max="0.4" step="0.04" value="0" style="width:100%"></label></div>`;
    document.getElementById('view3D')?.appendChild(dr);
    const snBtns = dr.querySelectorAll('[data-sn]'); const syncSn = () => snBtns.forEach(x => x.classList.toggle('active', x.dataset.sn === this.world.state.season)); syncSn();
    snBtns.forEach(b => b.addEventListener('click', () => { const sn = b.dataset.sn; this.world.applyPatch({ season: sn, rain: sn==='rainy'?0.65:0 }); document.getElementById('envRain').value = this.world.state.rain; syncSn(); }));
    document.getElementById('fogBtn').addEventListener('click', e => { this.fogModeIdx = (this.fogModeIdx + 1) % FOG_MODES.length; const m = FOG_MODES[this.fogModeIdx]; e.target.textContent = `Fog:${FOG_LABELS[m]}`; e.target.classList.toggle('active', m === 'clear'); });
    document.getElementById('heatBtn').addEventListener('click', () => { this.heatModeIdx = (this.heatModeIdx + 1) % HEAT_MODES.length; this.refreshHeatmap(); });
    document.getElementById('envTod').addEventListener('input', e => this.world.applyPatch({ timeOfDay: parseFloat(e.target.value) }));
    document.getElementById('envRain').addEventListener('input', e => this.world.applyPatch({ rain: parseFloat(e.target.value) }));
    document.getElementById('envWind').addEventListener('input', e => this.world.applyPatch({ windScale: parseFloat(e.target.value) }));
    document.getElementById('envProf').addEventListener('input', e => {
      if (!this.field) return; this.field.profBias = parseFloat(e.target.value);
      if (this.wallMesh) applyBuildingDNA(this.wallMesh.geometry, this.genomes, this.buildingMeta, this.field.profBias);
      if (this.roadMesh) applyRoadDNA(this.roadMesh.geometry, this.dnaStore, this.pciBias);
      if (HEAT_MODES[this.heatModeIdx] === 'prof') this.refreshHeatmap();
    });
    document.getElementById('envPci').addEventListener('input', e => { this.pciBias = parseFloat(e.target.value); if (this.roadMesh) applyRoadDNA(this.roadMesh.geometry, this.dnaStore, this.pciBias); });
    document.getElementById('envPlayBtn').addEventListener('click', e => { const on = this.world.state.timeSpeed === 0; this.world.applyPatch({ timeSpeed: on ? 600 : 0 }); e.target.textContent = on ? '⏸' : '▶'; e.target.classList.toggle('active', on); });

    const gc = document.createElement('div'); gc.id = 'genomeCard';
    gc.style.cssText = 'position:fixed;top:104px;left:8px;right:8px;max-width:420px;margin:0 auto;z-index:17;display:none;flex-direction:column;gap:4px;background:rgba(10,14,22,0.95);border:1px solid #67e8f9;border-radius:10px;padding:7px 10px;font-family:monospace;font-size:9.5px;color:#e6fbff;';
    gc.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><b id="gHead">Building DNA</b><button id="gClose" style="background:none;border:none;color:#9aa5b5;font-size:13px;padding:0 4px;">✕</button></div><div id="gMeta" style="color:#a8c5d4;">--</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;"><label style="display:flex;align-items:center;gap:4px;">Prof <input id="gProf" type="range" min="0" max="1" step="0.02" style="width:100%"></label><label style="display:flex;align-items:center;gap:4px;">Age <input id="gAge" type="range" min="0" max="1" step="0.02" style="width:100%"></label></div>`;
    document.getElementById('view3D')?.appendChild(gc);
    document.getElementById('gClose').addEventListener('click', () => { gc.style.display = 'none'; this.clearHighlight(); });
    const updG = () => {
      if (!this.selectedGenomeId) return;
      const eff = this.genomes.setOverride(this.selectedGenomeId, { prof: Number(document.getElementById('gProf').value), age: Number(document.getElementById('gAge').value) });
      if (eff) {
        document.getElementById('gMeta').textContent = `Prof ${eff.prof} · Age ${eff.age} · SVF ${eff.svf} · Live updated`;
        if (this.wallMesh) applyBuildingDNA(this.wallMesh.geometry, this.genomes, this.buildingMeta, this.field?.profBias || 0);
      }
    };
    document.getElementById('gProf').addEventListener('input', updG); document.getElementById('gAge').addEventListener('input', updG);

    const rc = document.createElement('div'); rc.id = 'roadCard';
    rc.style.cssText = 'position:fixed;top:104px;left:8px;right:8px;max-width:420px;margin:0 auto;z-index:17;display:none;flex-direction:column;gap:5px;background:rgba(16,13,10,0.95);border:1px solid #ffc864;border-radius:10px;padding:7px 10px;font-family:monospace;font-size:9.5px;color:#fff2d6;';
    rc.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><b id="rHead">Road DNA</b><button id="rClose" style="background:none;border:none;color:#c2b29a;font-size:13px;padding:0 4px;">✕</button></div><div id="rMeta" style="color:#dfc89e;">--</div><div style="display:flex;gap:4px;"><button class="tool-btn" data-rs="asphalt" style="padding:3px 7px;font-size:9px">Asphalt</button><button class="tool-btn" data-rs="laterite" style="padding:3px 7px;font-size:9px">Laterite</button><button class="tool-btn" data-rs="cobble" style="padding:3px 7px;font-size:9px">Cobble</button><button class="tool-btn" data-rs="gravel" style="padding:3px 7px;font-size:9px">Gravel</button></div><label style="display:flex;align-items:center;gap:6px;">Road PCI <input id="rPci" type="range" min="0.04" max="0.98" step="0.02" style="flex:1"></label>`;
    document.getElementById('view3D')?.appendChild(rc);
    document.getElementById('rClose').addEventListener('click', () => { rc.style.display = 'none'; this.clearHighlight(); });
    rc.querySelectorAll('[data-rs]').forEach(b => b.addEventListener('click', () => { if (this.selectedRoadIdx < 0) return; const eff = this.dnaStore.setOverride(this.selectedRoadIdx, { surfType: b.dataset.rs }); rc.querySelectorAll('[data-rs]').forEach(x => x.classList.toggle('active', x === b)); document.getElementById('rMeta').textContent = `Surface: ${eff.surfType.toUpperCase()} · PCI ${Math.round(eff.pci*100)} (edited)`; if (this.roadMesh) applyRoadDNA(this.roadMesh.geometry, this.dnaStore, this.pciBias); }));
    document.getElementById('rPci').addEventListener('input', e => { if (this.selectedRoadIdx < 0) return; const eff = this.dnaStore.setOverride(this.selectedRoadIdx, { pci: parseFloat(e.target.value) }); document.getElementById('rMeta').textContent = `Surface: ${eff.surfType.toUpperCase()} · PCI ${Math.round(eff.pci*100)} (edited)`; if (this.roadMesh) applyRoadDNA(this.roadMesh.geometry, this.dnaStore, this.pciBias); });

    const pad = document.createElement('div'); pad.id = 'walkPad';
    pad.style.cssText = 'position:fixed;bottom:62px;left:50%;transform:translateX(-50%);display:none;gap:8px;z-index:12;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;';
    const mkW = (txt, dir) => { const b=document.createElement('button'); b.textContent=txt; b.style.cssText='background:rgba(13,17,25,0.92);border:1px solid rgba(229,165,103,0.65);color:#ffe2be;font-weight:700;font-size:12px;padding:9px 18px;border-radius:999px;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;'; b.addEventListener('contextmenu',e=>e.preventDefault()); b.addEventListener('pointerdown',e=>{e.preventDefault();this.walkMove=dir;}); ['pointerup','pointerleave','pointercancel'].forEach(ev=>b.addEventListener(ev,()=>{this.walkMove=0;})); return b; };
    const jogBtn = document.createElement('button'); jogBtn.textContent = 'Stroll';
    jogBtn.style.cssText = 'background:rgba(13,17,25,0.92);border:1px solid rgba(103,232,249,0.5);color:#9eefff;font-weight:700;font-size:11px;padding:9px 14px;border-radius:999px;touch-action:none;';
    jogBtn.addEventListener('click', () => { this.camRig.isJogging = !this.camRig.isJogging; jogBtn.textContent = this.camRig.isJogging ? 'Jog' : 'Stroll'; });
    pad.append(mkW('▲ Fwd',1), mkW('▼ Back',-1), jogBtn); document.getElementById('view3D')?.appendChild(pad);
  }

  bindInspector() {
    const rc = new THREE.Raycaster(), ptr = new THREE.Vector2(); let dxy = { x: 0, y: 0 };
    this.canvas.addEventListener('pointerdown', e => { dxy = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - dxy.x, e.clientY - dxy.y) > 7) return;
      const r = this.canvas.getBoundingClientRect(); ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1; ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      rc.setFromCamera(ptr, this.camera);
      const bHits = this.buildingMeta.length ? rc.intersectObjects(this.pickMeshes, false) : [];
      const rHits = this.roadMesh ? rc.intersectObject(this.roadMesh, false) : [];
      const bD = bHits.length ? bHits[0].distance : Infinity, rD = rHits.length ? rHits[0].distance : Infinity;
      if (rD < bD && rHits[0]?.face) { this.showRoadCard(Math.round(this.roadMesh.geometry.attributes.aRoadIdx.getX(rHits[0].face.a))); return; }
      if (bHits.length) {
        let bestIdx = -1;
        if (bHits[0].object === this.wallMesh && bHits[0].face && this.wallMesh.geometry.attributes.aBldgIdx) {
          bestIdx = Math.round(this.wallMesh.geometry.attributes.aBldgIdx.getX(bHits[0].face.a));
        } else {
          const pt = bHits[0].point; let bd = 40;
          for (let i = 0; i < this.buildingMeta.length; i++) { const bm = this.buildingMeta[i], d = Math.hypot(pt.x - bm.cx, pt.z - bm.cz); if (d < bd) { bd = d; bestIdx = i; } }
        }
        if (bestIdx >= 0 && this.buildingMeta[bestIdx]) this.showGenomeCard(this.genomes.getEffective(this.buildingMeta[bestIdx].src), this.buildingMeta[bestIdx], this.acceptedBoxes[bestIdx]);
      }
    });
  }

  toggleWalk(btn) {
    this.walkMode=!this.walkMode; btn.classList.toggle('active',this.walkMode);
    const pad=document.getElementById('walkPad'); if(pad) pad.style.display=this.walkMode?'flex':'none';
    if(this.walkMode){this.camera.near=0.35;this.camera.far=1650;this.camera.updateProjectionMatrix();const ws=this.walkStart;this.camera.position.set(ws.x,ws.y+1.85,ws.z);this.controls.target.set(ws.x+Math.sin(ws.ang)*20,ws.y+1.95,ws.z+Math.cos(ws.ang)*20);this.controls.maxPolarAngle=Math.PI*0.85;this.controls.update();}
    else{this.camera.near=2.0;this.camera.far=2800;this.camera.updateProjectionMatrix();this.controls.maxPolarAngle=Math.PI*0.495;this.resetCamera();}
  }
  resize() { const r=this.canvas.getBoundingClientRect(); if(!r.width||!r.height)return; this.camera.aspect=r.width/r.height; this.camera.updateProjectionMatrix(); this.renderer.setSize(r.width,r.height,false); }
  applyBiomeLook() { const b=this.biomeIdx, u=this.wallShaderMat.uniforms; u.uSolar.value=b===1?1:0; u.uClay.value=b===2?1:0; this.roofMat.color.setHex(b===1?0xcde6d0:(b===2?0xe8e4dc:0xffffff)); this.roofMat.needsUpdate=true; if(this.solarStripMesh)this.solarStripMesh.visible=b===1; if(this.padMesh)this.padMesh.visible=b===1; }
  applyMood(idx) { const p=[16.85,12.6,22.4][idx%3]; this.world.applyPatch({timeOfDay:p}); const tEl=document.getElementById('envTod'); if(tEl)tEl.value=p; return this.moods[idx%3]; }
  syncThreeFromWorld() {
    const a=this.world.atmo, nf=a.nightFactor; this.moodIdx = nf>0.55?2:(a.goldenFactor>0.4?0:1);
    this.sun.position.set(a.lightDir[0]*240,a.lightDir[1]*240,a.lightDir[2]*240); this.sun.color.setRGB(a.sunCol[0],a.sunCol[1],a.sunCol[2]); this.sun.intensity=a.sunIntensity;
    this.hemi.color.setRGB(a.hemiSky[0],a.hemiSky[1],a.hemiSky[2]); this.hemi.groundColor.setRGB(a.hemiGnd[0],a.hemiGnd[1],a.hemiGnd[2]); this.hemi.intensity=a.hemiIntensity;
    // Dynamic size-scaled Fog fix (Clear = 0.00008 crystal vista across 900m, ZERO GPU cost!)
    const fm = FOG_MODES[this.fogModeIdx], szScale = 400 / Math.max(400, this._citySizeM || 400);
    const fogD = fm === 'clear' ? 0.00008 : (fm === 'mist' ? a.fogDensity * 1.45 : a.fogDensity * szScale * 0.78);
    this.scene.fog.color.setRGB(a.fogCol[0],a.fogCol[1],a.fogCol[2]); this.scene.fog.density = fogD;
    this.world.u.uFogDensity.value = fogD;
    this.horizonDisc.material.color.setRGB(a.groundHorCol[0],a.groundHorCol[1],a.groundHorCol[2]);
    this.skylineMat.color.setRGB(a.fogCol[0]*0.92,a.fogCol[1]*0.92,a.fogCol[2]*0.94);
    this.junctionMat.color.setHex(nf>0.55?0x333842:0x5c626d); this.lampGlowMat.color.setHex(nf>0.4?0xffe89e:0xebe4da);
    if(this.lampPools)this.lampPools.visible=nf>0.38; if(this.spillMesh)this.spillMesh.visible=nf>0.38;
    this.lifeMats.mote.color.setHex(this.world.state.season==='harmattan'?0xe0b57c:0xffe4aa); this.lifeMats.mote.opacity=this.world.state.season==='harmattan'?0.78:0.48;
  }
  toggleWire() { this.wireOn=!this.wireOn; for(const m of this.mats)m.wireframe=this.wireOn; return this.wireOn; }
  resetCamera() { this.camera.position.set(145,92,182); this.controls.target.set(0,8,0); this.controls.update(); }

  buildCity(snap) {
    this.lastSnap = snap; this.clearHighlight();
    while (this.root.children.length) { const o=this.root.children.pop(); o.traverse?.(ch=>{ch.geometry?.dispose?.();if(ch.isInstancedMesh)ch.dispose();}); }
    this.lampPools=null; this.spillMesh=null; this.solarStripMesh=null; this.padMesh=null; this.heatMesh=null; this.roadMesh=null; this.wallMesh=null; this.life=null; this.carInst=null; this._prevCars=[]; this.buildingMeta=[]; this.acceptedBoxes=[]; this.roadSegs=[]; this.pickMeshes=[];

    const { terrain, buildings, roads, waters, parks, lots, walls, trees, places, meta } = snap;
    this.world.applyPatch({ lat: meta?.centerLat ?? 6.4297, lon: meta?.centerLon ?? 3.4255 });
    const sample = makeSampler(terrain); this._sampleFn = sample;
    const { sizeM } = terrain; this._citySizeM = sizeM;
    const half = sizeM*0.5, isTropical = Math.abs(meta?.centerLat||0)<23;
    this.trackBuf.reset(sizeM); this.roadMat.uniforms.uSizeM.value = sizeM;

    const tGeo=new THREE.PlaneGeometry(sizeM,sizeM,44,44); tGeo.rotateX(-Math.PI/2);
    const tPos=tGeo.attributes.position, tCol=new Float32Array(tPos.count*3); let minT=Infinity;
    for(let i=0;i<tPos.count;i++){const y=sample(tPos.getX(i),tPos.getZ(i));tPos.setY(i,y);if(y<minT)minT=y;const t=0.86+Math.max(-0.08,Math.min(0.10,y*0.003));tCol[i*3]=t*0.96;tCol[i*3+1]=t*0.92;tCol[i*3+2]=t*0.86;}
    tGeo.setAttribute('color',new THREE.BufferAttribute(tCol,3)); tGeo.computeVertexNormals();
    this.horizonDisc.position.y=minT-0.65; this.root.add(new THREE.Mesh(tGeo,this.tMat));
    const hGeo=tGeo.clone(); hGeo.translate(0,0.72,0); this.heatMesh=new THREE.Mesh(hGeo,this.heatMat); this.heatMesh.visible=false; this.root.add(this.heatMesh);

    const flatPoly=(items,yOff,hex,withUV=false,maxSlope=999,constYFn=null)=>{const list=[],c=new THREE.Color(hex);for(const it of items||[]){try{if(maxSlope<100){let lo=Infinity,hi=-Infinity;for(const[x,z]of it.pts){const y=sample(x,z);if(y<lo)lo=y;if(y>hi)hi=y;}if(hi-lo>maxSlope)continue;}const fy=constYFn?constYFn(it):null,s=new THREE.Shape();it.pts.forEach(([x,z],i)=>{const cx=Math.max(-half,Math.min(half,x)),cz=Math.max(-half,Math.min(half,z));if(i===0)s.moveTo(cx,-cz);else s.lineTo(cx,-cz);});const g=new THREE.ShapeGeometry(s);g.rotateX(-Math.PI/2);const p=g.toNonIndexed(),pos=p.attributes.position,col=new Float32Array(pos.count*3),uvs=withUV?new Float32Array(pos.count*2):null;for(let i=0;i<pos.count;i++){const x=pos.getX(i),z=pos.getZ(i);pos.setY(i,fy!==null?fy:(sample(x,z)+yOff));col[i*3]=c.r;col[i*3+1]=c.g;col[i*3+2]=c.b;if(withUV){uvs[i*2]=x/10;uvs[i*2+1]=z/10;}}p.setAttribute('color',new THREE.BufferAttribute(col,3));if(withUV)p.setAttribute('uv',new THREE.BufferAttribute(uvs,2));p.computeVertexNormals();list.push(p);}catch{}}return list;};
    const waterLevelFn=wt=>{let lo=Infinity;for(const[x,z]of wt.pts){const y=sample(x,z);if(y<lo)lo=y;}return lo+0.05;};
    const overlays=[...flatPoly(parks,0.04,0x54854a,false,14),...flatPoly(lots,0.02,0x5c626d,false,2.2)];
    if(overlays.length)this.root.add(new THREE.Mesh(mergeGeos(overlays),this.overlayMat));
    const wGeos=[]; for(const wt of waters||[]){if(wt.closed)wGeos.push(...flatPoly([wt],0,0x3e92bf,true,999,waterLevelFn));}
    if(wGeos.length)this.root.add(new THREE.Mesh(mergeGeos(wGeos,true),this.waterMat));

    const t0 = performance.now();
    this.field = new SpatialField(sizeM).bake({ buildings, roads, parks, waters, places, sample, windX: this.world.forces.windX, windZ: this.world.forces.windZ });
    this.field.profBias = parseFloat(document.getElementById('envProf')?.value || '0') || 0;
    this.pciBias = parseFloat(document.getElementById('envPci')?.value || '0') || 0;
    this.dnaStore.clear();

    const roadGeos=[],swGeos=[],vergeGeos=[],granGeos=[],solarGeos=[],juncGeos=[],crossGeos=[],stepGeos=[],railGeos=[],pierGeos=[];
    const seaGeo=buildSeawalls(waters,waterLevelFn,half); if(seaGeo) granGeos.push(seaGeo);
    const clippedRuns=[], roadSegs=[], trafficPaths=[], walkCandidates=[];
    const lampSpots=[], poleSpots=[], propSpots=[], signalNodes=[], nodeMap=new Map();
    const autoTrees=[...(trees||[]).filter(([x,z])=>Math.abs(x)<half&&Math.abs(z)<half)];
    for(const pk of parks||[]){if(pk.pts.length<3||autoTrees.length>=190)continue;let cx=0,cz=0;pk.pts.forEach(([x,z])=>{cx+=x;cz+=z;});cx/=pk.pts.length;cz/=pk.pts.length;if(Math.abs(cx)<half-6&&Math.abs(cz)<half-6)autoTrees.push([cx,cz],[cx+7,cz-5],[cx-6,cz+6]);}

    for(const r of roads||[]) for(const run of clipPolyline(r.pts,half-1)){
      const isVeh = !r.steps && r.width >= 3.5;
      const dna = isVeh ? this.dnaStore.register(r, run, this.field) : null;
      clippedRuns.push({ r, run, dna });
      if(isVeh) for(let i=0;i<run.length-1;i++) roadSegs.push({ a:run[i], b:run[i+1], w:r.width, id:r.id, bridge:r.bridge, roadIdx:dna.idx });
    }
    this.roadSegs = roadSegs;

    for(const{r,run,dna}of clippedRuns){
      const rank=r.rank??1, rOff=0.22+rank*0.022;
      if(r.steps){const st=buildSteps(run,r.width,sample);if(st){stepGeos.push(st.stone);railGeos.push(st.rail);}continue;}
      let pathLen=0; for(let i=0;i<run.length-1;i++) pathLen+=Math.hypot(run[i+1][0]-run[i][0],run[i+1][1]-run[i][1]);
      if(dna){
        const isUnpaved = dna.surfType === 'laterite' || dna.surfType === 'gravel';
        trafficPaths.push({pts:run,len:pathLen,w:r.width,bridge:r.bridge});
        const seg=buildRoadWithCurbs(run,r.width,sample,rOff,r.bridge,1.9,true,r.id,roadSegs,dna.idx,isUnpaved);
        if(seg){roadGeos.push(seg.road);if(seg.sidewalk)swGeos.push(seg.sidewalk);if(seg.verge)vergeGeos.push(seg.verge);if(seg.granite)granGeos.push(seg.granite);if(seg.solar)solarGeos.push(seg.solar);}
        for(const endIdx of [0,run.length-1]){const p=run[endIdx],k=`${Math.round(p[0]/3)},${Math.round(p[1]/3)}`;if(!nodeMap.has(k))nodeMap.set(k,{x:p[0],z:p[1],w:r.width,y:sample(p[0],p[1])+(r.bridge?0.35:rOff),arms:[],unpaved:isUnpaved});const nO=nodeMap.get(k),oth=endIdx===0?run[1]:run[run.length-2];nO.w=Math.max(nO.w,r.width);nO.arms.push([oth[0]-p[0],oth[1]-p[1],r.width]);}
        if(!r.bridge&&r.width>=4.8){
          let acc=0,tAcc=0,pAcc=6,uAcc=0;
          for(let i=0;i<run.length-1;i++){
            const a=run[i],b=run[i+1],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);if(len<1)continue;
            const nx=-dz/len,nz=dx/len,ang=Math.atan2(dx,dz);
            if(len>=12&&Math.abs(a[0])<half*0.65&&Math.abs(a[1])<half*0.65)walkCandidates.push({x:a[0]+dx*0.45,y:sample(a[0]+dx*0.45,a[1]+dz*0.45),z:a[1]+dz*0.45,ang,len});
            acc+=len;tAcc+=len;pAcc+=len;uAcc+=len;
            const sx=a[0]+dx*0.5+nx*(r.width*0.5+1.15),sz=a[1]+dz*0.5+nz*(r.width*0.5+1.15);
            if(Math.abs(sx)<half-4&&Math.abs(sz)<half-4){
              if(!isUnpaved&&acc>=26&&lampSpots.length<75){acc=0;lampSpots.push([sx,sz,ang]);}
              if(tAcc>=26&&autoTrees.length<210){tAcc=0;autoTrees.push([sx+nx*1.4,sz+nz*1.4]);}
              const px=a[0]+dx*0.5-nx*(r.width*0.5+2.05), pz=a[1]+dz*0.5-nz*(r.width*0.5+2.05);
              if(!isUnpaved&&pAcc>=24&&propSpots.length<80&&!roadSegs.some(sg=>distToSegment(px,pz,sg.a,sg.b)<sg.w*0.5+1.05)){pAcc=0;propSpots.push([px,pz,ang]);}
              if(uAcc>=34&&poleSpots.length<60&&r.width<=8.8){uAcc=0;poleSpots.push([a[0]+dx*0.5-nx*(r.width*0.5+1.35),a[1]+dz*0.5-nz*(r.width*0.5+1.35),ang,r.id]);}
            }
          }
        }
        if(r.bridge){const dPts=subdividePts(run,18);for(let i=1;i<dPts.length-1;i++){const p=dPts[i],ty=sample(p[0],p[1]),topY=ty+0.35-0.7+Math.sin((i/(dPts.length-1))*Math.PI)*3.6,h=Math.max(1,topY-(ty-2)),pg=new THREE.CylinderGeometry(0.9,1.15,h,8);pg.translate(p[0],ty-2+h*0.5,p[1]);pierGeos.push(pg.toNonIndexed());}}
      } else { const segP=buildRoadWithCurbs(run,r.width,sample,0.20,r.bridge,0,false,r.id,roadSegs,0,true); if(segP)vergeGeos.push(segP.road); }
    }

    for(const node of nodeMap.values()){if(!node.unpaved&&node.arms.length>=2)juncGeos.push(buildDisc(node.x,node.z,node.w*0.56,node.y+0.015,0xffffff));if(!node.unpaved&&node.arms.length>=3){if(signalNodes.length<24){const[ax,az]=node.arms[0],l=Math.hypot(ax,az)||1;signalNodes.push([node.x+(ax/l)*(node.w*0.65)-(az/l)*3.5,node.z+(az/l)*(node.w*0.65)+(ax/l)*3.5,Math.atan2(ax,az)]);}for(const[ax,az,aw]of node.arms.slice(0,4)){const l=Math.hypot(ax,az)||1;crossGeos.push(buildCrosswalk(node.x+(ax/l)*(node.w*0.62),node.z+(az/l)*(node.w*0.62),ax,az,Math.min(aw,9),node.y+0.04));}}}

    if(roadGeos.length){const rGeo=mergeGeos(roadGeos,true,true);applyRoadDNA(rGeo,this.dnaStore,this.pciBias);this.roadMesh=new THREE.Mesh(rGeo,this.roadMat);this.root.add(this.roadMesh);}
    if(swGeos.length)this.root.add(new THREE.Mesh(mergeGeos(swGeos,true),this.sidewalkMat));
    if(vergeGeos.length)this.root.add(new THREE.Mesh(mergeGeos(vergeGeos),this.vergeMat));
    if(granGeos.length)this.root.add(new THREE.Mesh(mergeGeos(granGeos,true),this.graniteMat));
    if(solarGeos.length){this.solarStripMesh=new THREE.Mesh(mergeGeos(solarGeos),this.solarStripMat);this.solarStripMesh.visible=this.biomeIdx===1;this.root.add(this.solarStripMesh);}
    if(juncGeos.length)this.root.add(new THREE.Mesh(mergeGeos(juncGeos),this.junctionMat));
    if(crossGeos.length)this.root.add(new THREE.Mesh(mergeGeos(crossGeos),this.crossMat));
    if(stepGeos.length)this.root.add(new THREE.Mesh(mergeGeos(stepGeos),this.stepMat));
    if(railGeos.length)this.root.add(new THREE.Mesh(mergeGeos(railGeos),this.railMat));
    if(pierGeos.length)this.root.add(new THREE.Mesh(mergeGeos(pierGeos,true),this.pierMat));
    this.root.add(buildSurfaceDetails({ roadSegs, dnaStore: this.dnaStore, autoTrees, field: this.field, sample, half, mats: this.surfMats }));

    const fenceGeos=[], gateGeos=[];
    for(const wl of walls||[])for(const run of clipPolyline(wl.pts,half-1))for(let i=0;i<run.length-1;i++){const a=run[i],b=run[i+1],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);if(len<0.8)continue;const yc=Math.max(sample(a[0],a[1]),sample(b[0],b[1])),ang=-Math.atan2(dz,dx);if(len>=15){const gt=new THREE.BoxGeometry(4.2,wl.h+0.1,0.2);gt.rotateY(ang);gt.translate((a[0]+b[0])*0.5,yc+wl.h*0.5,(a[1]+b[1])*0.5);gateGeos.push(gt.toNonIndexed());const tx=dx/len,tz=dz/len;for(const s of[-2.25,2.25]){const pl=new THREE.BoxGeometry(0.55,wl.h+0.65,0.55);pl.rotateY(ang);pl.translate((a[0]+b[0])*0.5+tx*s,yc+wl.h*0.5+0.2,(a[1]+b[1])*0.5+tz*s);fenceGeos.push(pl.toNonIndexed());}const wing=(len-4.7)*0.5;if(wing>0.6)for(const s of[-1,1]){const wg=new THREE.BoxGeometry(wing,wl.h+1,0.35);wg.rotateY(ang);wg.translate((a[0]+b[0])*0.5+tx*s*(2.35+wing*0.5),yc+wl.h*0.5-0.5,(a[1]+b[1])*0.5+tz*s*(2.35+wing*0.5));fenceGeos.push(wg.toNonIndexed());}}else{const wg=new THREE.BoxGeometry(len,wl.h+1,0.35);wg.rotateY(ang);wg.translate((a[0]+b[0])*0.5,yc+wl.h*0.5-0.5,(a[1]+b[1])*0.5);fenceGeos.push(wg.toNonIndexed());}}
    if(fenceGeos.length)this.root.add(new THREE.Mesh(mergeGeos(fenceGeos),this.fenceMat));
    if(gateGeos.length)this.root.add(new THREE.Mesh(mergeGeos(gateGeos),this.gateMat));

    const arch=buildArchitecture({buildings,parks,waters,lots,places,roadSegs,sample,half,sizeM,centerLat:meta?.centerLat||0,centerLon:meta?.centerLon||0,infillOn:this.infillOn,field:this.field});
    this.buildingMeta=arch.meta; this.acceptedBoxes=arch.acceptedBoxes; autoTrees.push(...arch.extraTrees);
    this.genomes.clear(); for(const bm of arch.meta) this.genomes.registerBuilding(bm, this.field);
    // Attach live GPU Prof / Age / Damp attributes to walls!
    applyBuildingDNA(arch.wallGeo, this.genomes, this.buildingMeta, this.field.profBias);
    const bakeMs = (performance.now() - t0).toFixed(1); this.refreshHeatmap();

    walkCandidates.sort((a,b)=>b.len-a.len);
    const safeSpot=walkCandidates.find(c=>!arch.acceptedBoxes.some(ab=>c.x>=ab.bb.minX-2&&c.x<=ab.bb.maxX+2&&c.z>=ab.bb.minZ-2&&c.z<=ab.bb.maxZ+2));
    if(safeSpot) this.walkStart={x:safeSpot.x,y:safeSpot.y+0.35,z:safeSpot.z,ang:safeSpot.ang};

    if(arch.aoSkirts.length)this.root.add(new THREE.Mesh(mergeGeos(arch.aoSkirts),this.aoSkirtMat));
    if(arch.spillGeos.length){this.spillMesh=new THREE.Mesh(mergeGeos(arch.spillGeos),this.spillMat);this.root.add(this.spillMesh);}
    if(arch.wallGeo.attributes.position.count){this.wallMesh=new THREE.Mesh(arch.wallGeo,this.wallShaderMat);this.root.add(this.wallMesh);this.pickMeshes.push(this.wallMesh);}
    if(arch.roofGeo.attributes.position.count){const rm=new THREE.Mesh(arch.roofGeo,this.roofMat);this.root.add(rm);this.pickMeshes.push(rm);}
    if(arch.detailGeo.attributes.position.count)this.root.add(new THREE.Mesh(arch.detailGeo,this.detailMat));
    if(arch.awningGeo.attributes.position.count)this.root.add(new THREE.Mesh(arch.awningGeo,this.awningMat));
    if(arch.padGeos.length){this.padMesh=new THREE.Mesh(mergeGeos(arch.padGeos,true),this.padMat);this.padMesh.visible=this.biomeIdx===1;this.root.add(this.padMesh);}
    if(arch.signGeos.length&&places?.length){this.poiMat.map?.dispose();this.poiMat.map=makePoiAtlas(places);this.poiMat.needsUpdate=true;this.root.add(new THREE.Mesh(mergeGeos(arch.signGeos,true),this.poiMat));}

    // G4 CONSTRUCTION: Welded GeePee Tank Towers, Exposed Unfinished Rebar & DStv Dishes!
    this.root.add(buildRooftopVernacular({ meta: this.buildingMeta, acceptedBoxes: this.acceptedBoxes, genomes: this.genomes, sample, isTropical, mats: this.roofPropMats }));

    const skyInst=new THREE.InstancedMesh(makeSetbackTowerGeo(),this.skylineMat,34),dummy=new THREE.Object3D(),srnd=mulberry32(77);
    for(let i=0;i<34;i++){const a=(i/34)*Math.PI*2+(srnd()-0.5)*0.14,dist=half+160+srnd()*180;dummy.position.set(Math.cos(a)*dist,minT-10,Math.sin(a)*dist);dummy.rotation.set(0,srnd()*Math.PI,0);dummy.scale.set(14+srnd()*14,22+srnd()*52,14+srnd()*14);dummy.updateMatrix();skyInst.setMatrixAt(i,dummy.matrix);}
    this.root.add(skyInst);

    if(lampSpots.length){const poleG=new THREE.CylinderGeometry(0.09,0.14,7.2,6);poleG.translate(0,3.6,0);const headG=new THREE.BoxGeometry(0.4,0.2,0.85);headG.translate(0,7.2,0.35);const poles=new THREE.InstancedMesh(poleG,this.poleMat,lampSpots.length),heads=new THREE.InstancedMesh(headG,this.lampGlowMat,lampSpots.length);const poolG=new THREE.PlaneGeometry(14,14);poolG.rotateX(-Math.PI/2);this.lampPools=new THREE.InstancedMesh(poolG,this.poolMat,lampSpots.length);lampSpots.forEach(([x,z,ang],i)=>{const y=sample(x,z)+0.28;dummy.position.set(x,y,z);dummy.rotation.set(0,ang,0);dummy.scale.set(1,1,1);dummy.updateMatrix();poles.setMatrixAt(i,dummy.matrix);heads.setMatrixAt(i,dummy.matrix);dummy.position.set(x,y+0.08,z);dummy.updateMatrix();this.lampPools.setMatrixAt(i,dummy.matrix);});this.root.add(poles,heads,this.lampPools);}
    if(autoTrees.length){const tGeo=isTropical?makePalmTrunkGeo():(()=>{const g=new THREE.CylinderGeometry(0.16,0.32,3.8,6);g.translate(0,1.9,0);return g;})();const trunks=new THREE.InstancedMesh(tGeo,this.trMat,autoTrees.length),leaves=new THREE.InstancedMesh(isTropical?makePalmCrownGeo():makeBroadCanopyGeo(),isTropical?this.palmLeafMat:this.broadLeafMat,autoTrees.length);const grateG=new THREE.BoxGeometry(1.3,0.06,1.3);grateG.translate(0,0.04,0);const grates=new THREE.InstancedMesh(grateG,this.grateMat,autoTrees.length);autoTrees.forEach(([x,z],i)=>{const y=sample(x,z)+0.18,sc=0.78+(i%5)*0.12;dummy.position.set(x,y,z);dummy.rotation.set(0,i*1.37,0);dummy.scale.set(sc,sc,sc);dummy.updateMatrix();trunks.setMatrixAt(i,dummy.matrix);leaves.setMatrixAt(i,dummy.matrix);dummy.scale.set(1,1,1);dummy.updateMatrix();grates.setMatrixAt(i,dummy.matrix);});this.root.add(trunks,leaves,grates);}

    this.life=buildStreetLife({paths:trafficPaths,signalNodes,poleSpots,propSpots,sample,half,isTropical,mats:this.lifeMats});
    this.root.add(this.life.group);
    if (this.life.count > 0) this.life.group.traverse(ch => { if (ch.isInstancedMesh && ch.material === this.lifeMats.car && ch.count === this.life.count && !this.carInst) this.carInst = ch; });

    this.applyBiomeLook(); this.syncThreeFromWorld();
    const ws = arch.wssStats ? `WSS:${arch.wssStats.roofs}r/${arch.wssStats.bad}err` : '';
    const m2 = arch.m2Stats ? `P:${arch.m2Stats.partsRendered} E:${arch.m2Stats.realEnts} R+${meta?.ovtRoadJoined||0}` : '';
    this.summaryText=`${arch.count} bldgs · ${ws} · ${m2} · AI:${bakeMs}ms`;
    this.resetCamera();
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    if (this._ctxLost) return;
    const dt = Math.min(this.clock.getDelta(), 0.05), el = this.clock.elapsedTime;
    this.world.update(dt); this.syncThreeFromWorld();

    if (this.carInst && this.field) {
      const f = this.world.forces, onWet = f.wetOpen;
      for (let i = 0; i < this.carInst.count; i++) {
        this.carInst.getMatrixAt(i, this._tmpM); this._tmpM.decompose(this._tmpP, this._tmpQ, this._tmpS); this._tmpE.setFromQuaternion(this._tmpQ, 'YXZ');
        const px = this._tmpP.x, pz = this._tmpP.z, py = this._tmpP.y, prev = this._prevCars[i];
        const moved = prev ? Math.hypot(px - prev[0], pz - prev[1]) : 0; this._prevCars[i] = [px, pz];
        if (moved < 0.05 || moved > 8) continue;
        let rDna = null;
        if (this.roadSegs?.length) {
          let bestD2 = 36, bestR = -1;
          for (let s = 0; s < this.roadSegs.length; s++) {
            const sg = this.roadSegs[s], dx = sg.b[0]-sg.a[0], dz = sg.b[1]-sg.a[1], l2 = dx*dx+dz*dz || 1;
            const t = Math.max(0, Math.min(1, ((px-sg.a[0])*dx+(pz-sg.a[1])*dz)/l2));
            const ex = px-(sg.a[0]+t*dx), ez = pz-(sg.a[1]+t*dz), d2 = ex*ex+ez*ez;
            if (d2 < bestD2) { bestD2 = d2; bestR = sg.roadIdx; }
          }
          if (bestR >= 0) rDna = this.dnaStore.getEffective(bestR);
        }
        const onDirt = rDna ? (rDna.surfType === 'laterite' || rDna.surfType === 'gravel' || (rDna.pci + this.pciBias) < 0.14) : (this.field.sample(this.field.prof, px, pz) < 0.28);
        if (onDirt || onWet > 0.22) this.trackBuf.stampWheel(px, pz, this._tmpE.y, 0.72, onDirt, onWet);
        if ((onDirt || f.dustFilm > 0.45 || onWet > 0.40) && Math.random() < (onDirt ? 0.55 : 0.22)) this.dustSys.emit(px - Math.sin(this._tmpE.y)*1.8, py, pz - Math.cos(this._tmpE.y)*1.8, -Math.sin(this._tmpE.y)*2, -Math.cos(this._tmpE.y)*2, onWet > 0.35);
      }
      this.trackBuf.step(dt, f.windSpeed, this.world.state.rain); this.dustSys.update(dt, f.windX, f.windZ, onWet);
    }

    this.camRig.update(dt, this.walkMode, this.walkMove, this._sampleFn);
    this.controls.update(); this.skyMesh.position.copy(this.camera.position);
    if(this.life) this.life.update(dt, el, this.moodIdx, this.biomeIdx);
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.timer+=dt; this.smoothMs+=(dt*1000-this.smoothMs)*0.12;
    if(this.timer>=0.45){
      const fps=Math.round(this.frames/this.timer); this.frames=0; this.timer=0;
      const eb=document.getElementById('envBtn'); if(eb) eb.textContent=this.world.formatClock();
      const ei=document.getElementById('envInfo'); if(ei) ei.textContent=`${this.world.forces.tempC.toFixed(0)}°C · Wet ${Math.round(this.world.forces.wetOpen*100)}% · Dust ${Math.round(this.world.forces.dustFilm*100)}%`;
      const et=document.getElementById('envTod'); if(et&&this.world.state.timeSpeed>0) et.value=this.world.state.timeOfDay;
      this.onStats?.({ fps, ms:this.smoothMs.toFixed(1), dc:this.renderer.info.render.calls, tri:(this.renderer.info.render.triangles/1000).toFixed(1)+'k', summary:this.summaryText });
    }
  }
}
