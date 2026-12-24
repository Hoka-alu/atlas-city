// GudEye G3.5 Surfaces: Height-Lerp Splatting, Washboard Corrugations + Micro-Normals,
// Angstrom Wet-Clay Optics, Per-Road OSM DNA Store, Persistent 256x256 Tire-Track Buffer,
// Bagnold Blown Dust Plumes & Rain Spray, and Rosin-Rammler 3D Loose Clods/Gravel!
import * as THREE from 'three';
import { hashStr, mulberry32 } from '../projection.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const SMOOTH_PCI = { excellent: 0.96, good: 0.82, intermediate: 0.60, bad: 0.36, very_bad: 0.20, horrible: 0.10, impassable: 0.04 };
const TRACK_PCI  = { grade1: 0.80, grade2: 0.56, grade3: 0.38, grade4: 0.22, grade5: 0.10 };
const DIRT_SURF  = /^(unpaved|dirt|earth|ground|sand|mud|laterite|clay)$/;
const GRAV_SURF  = /^(gravel|fine_gravel|pebblestone|compacted)$/;
const COBB_SURF  = /^(cobblestone|sett|paving_stones|unhewn_cobblestone)$/;

export class RoadDNAStore {
  constructor() { this.roads = []; this.overrides = new Map(); }
  clear() { this.roads = []; }
  register(r, run, field) {
    const idx = this.roads.length;
    const mid = run[Math.floor(run.length * 0.5)];
    const prof = field ? field.sample(field.prof, mid[0], mid[1]) : 0.65;
    const syn  = field ? field.sample(field.integration, mid[0], mid[1]) : 0.4;
    const rng  = mulberry32(hashStr(String(r.id || idx)));

    const rawSurf = (r.surface || '').toLowerCase();
    const rawSmth = (r.smoothness || '').toLowerCase();
    const rawTrk  = (r.tracktype || '').toLowerCase();

    let surfType = 'asphalt', src = 'Sim';
    if (rawSurf) {
      src = 'OSM';
      if (DIRT_SURF.test(rawSurf)) surfType = 'laterite';
      else if (GRAV_SURF.test(rawSurf)) surfType = 'gravel';
      else if (COBB_SURF.test(rawSurf)) surfType = 'cobble';
    } else if (rawTrk && rawTrk !== 'grade1') {
      src = 'OSM'; surfType = rawTrk === 'grade2' ? 'gravel' : 'laterite';
    } else if (r.rank === 0 && prof < 0.36 && rng() < 0.55) {
      surfType = 'laterite';
    } else if (prof < 0.26 && rng() < 0.60) {
      surfType = 'laterite';
    }

    let basePci = clamp(0.28 + prof * 0.66 + (rng() - 0.5) * 0.26, 0.08, 0.98);
    if (SMOOTH_PCI[rawSmth] !== undefined) { basePci = SMOOTH_PCI[rawSmth]; src = 'OSM'; }
    else if (TRACK_PCI[rawTrk] !== undefined) { basePci = TRACK_PCI[rawTrk]; src = 'OSM'; }
    else if (surfType === 'laterite') basePci = Math.min(basePci, 0.34);

    // Real-world "1 bad road in a 400m block" variation!
    const entry = { idx, id: r.id, cls: r.cls || 'road', width: r.width || 6, surfType, pci: Number(basePci.toFixed(2)), stress: clamp(0.26 + syn * 0.74, 0.15, 1.0), src, pts: run };
    this.roads.push(entry);
    return this.getEffective(idx);
  }
  getEffective(idx) {
    const b = this.roads[idx]; if (!b) return null;
    const ov = this.overrides.get(String(b.id));
    return ov ? { ...b, ...ov } : b;
  }
  setOverride(idx, patch) {
    const b = this.roads[idx]; if (!b) return null;
    const key = String(b.id);
    this.overrides.set(key, { ...(this.overrides.get(key) || {}), ...patch });
    return this.getEffective(idx);
  }
}

// Persistent 256x256 Dynamic Tire-Track & Harmattan Wind-Erase Buffer (flipY=false -> 1:1 XZ!)
export class TrackBuffer {
  constructor(sizeM = 400) {
    this.sizeM = sizeM; this.S = 256;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = this.S;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, this.S, this.S);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.flipY = false; this.tex.magFilter = THREE.LinearFilter; this.tex.minFilter = THREE.LinearFilter;
    this._acc = 0;
  }
  reset(sizeM) { this.sizeM = sizeM; this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, this.S, this.S); this.tex.needsUpdate = true; }
  stampWheel(wx, wz, yaw, trackHalfW, onDirt, wetAmt) {
    const cx = (wx / this.sizeM + 0.5) * this.S, cz = (wz / this.sizeM + 0.5) * this.S;
    if (cx < 0 || cx >= this.S || cz < 0 || cz >= this.S) return;
    const rx = Math.cos(yaw) * trackHalfW, rz = -Math.sin(yaw) * trackHalfW;
    const rCh = onDirt ? 230 : Math.round(90 + wetAmt * 140);
    const gCh = Math.round(wetAmt * 210);
    this.ctx.fillStyle = `rgba(${rCh},${gCh},0,0.45)`;
    const s = Math.max(1.2, (this.S / this.sizeM) * 0.45);
    this.ctx.fillRect(cx + rx - s * 0.5, cz + rz - s * 0.5, s, s);
    this.ctx.fillRect(cx - rx - s * 0.5, cz - rz - s * 0.5, s, s);
  }
  step(dt, windSpeed, rain) {
    this._acc += dt; if (this._acc < 0.08) return;
    const fadeAmt = clamp(0.014 + windSpeed * 0.004 + rain * 0.045, 0.012, 0.09);
    this.ctx.fillStyle = `rgba(0,0,0,${fadeAmt.toFixed(3)})`;
    this.ctx.fillRect(0, 0, this.S, this.S);
    this.tex.needsUpdate = true; this._acc = 0;
  }
}

// Bagnold (1941) Blown Dust Plumes & Wet Rain Spray behind moving vehicles (1 Points draw call!)
export class DustSystem {
  constructor(maxN = 120) {
    this.maxN = maxN; this.cursor = 0;
    this.pos = new Float32Array(maxN * 3); this.vel = new Float32Array(maxN * 3); this.life = new Float32Array(maxN);
    this.pos.fill(-9999);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
    const gr = x.createRadialGradient(16,16,2,16,16,15); gr.addColorStop(0,'rgba(255,255,255,0.65)'); gr.addColorStop(1,'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0,0,32,32);
    this.mat = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), color: 0xb68a62, size: 3.6, transparent: true, opacity: 0.42, depthWrite: false });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
  }
  emit(x, y, z, vx, vz, isWet) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.maxN;
    this.pos[i*3] = x; this.pos[i*3+1] = y + 0.38; this.pos[i*3+2] = z;
    this.vel[i*3] = vx * 0.25 + (Math.random()-0.5)*0.9;
    this.vel[i*3+1] = 0.65 + Math.random()*0.65;
    this.vel[i*3+2] = vz * 0.25 + (Math.random()-0.5)*0.9;
    this.life[i] = isWet ? 0.55 : 1.35;
  }
  update(dt, windX, windZ, wetAmt) {
    this.mat.color.setHex(wetAmt > 0.35 ? 0xcad6e0 : 0xbd9066);
    this.mat.opacity = wetAmt > 0.35 ? 0.28 : 0.44;
    for (let i = 0; i < this.maxN; i++) {
      if (this.life[i] <= 0) { this.pos[i*3+1] = -9999; continue; }
      this.life[i] -= dt;
      this.pos[i*3]   += (this.vel[i*3] + windX * 0.45) * dt;
      this.pos[i*3+1] += this.vel[i*3+1] * dt;
      this.pos[i*3+2] += (this.vel[i*3+2] + windZ * 0.45) * dt;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

function bakeRoadDistressAtlas() {
  const S = 512, rng = mulberry32(90210);
  const mkC = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const cC = mkC(), xC = cC.getContext('2d'), cP = mkC(), xP = cP.getContext('2d'), cG = mkC(), xG = cG.getContext('2d');
  xC.fillStyle='#000'; xC.fillRect(0,0,S,S); xP.fillStyle='#000'; xP.fillRect(0,0,S,S); xG.fillStyle='#7c7c7c'; xG.fillRect(0,0,S,S);
  const wrap = (ctx, fn) => { for(const ox of[-S,0,S]) for(const oy of[-S,0,S]){ctx.save();ctx.translate(ox,oy);fn(ctx);ctx.restore();} };

  const trace = (sx,sy,ang,steps,len,lw,depth) => {
    let x=sx,y=sy,a=ang; const pts=[[x,y]];
    for(let i=0;i<steps;i++){ a+=(rng()-0.5)*0.85; x+=Math.cos(a)*len; y+=Math.sin(a)*len; pts.push([x,y]); if(depth>0&&rng()<0.24) trace(x,y,a+(rng()<0.5?-1:1)*(0.55+rng()*0.7),Math.max(3,steps-3),len*0.82,Math.max(0.8,lw*0.72),depth-1); }
    wrap(xC, ctx => { ctx.strokeStyle=depth>=1?'rgba(255,255,255,0.92)':'rgba(200,200,200,0.68)'; ctx.lineWidth=lw; ctx.lineCap='round'; ctx.beginPath(); pts.forEach(([px,py],i)=>i?ctx.lineTo(px,py):ctx.moveTo(px,py)); ctx.stroke(); });
  };
  for(let i=0;i<48;i++) trace(rng()*S,rng()*S,rng()*Math.PI*2,6+Math.floor(rng()*8),8+rng()*9,1.3+rng()*2,1);

  const pot = (cx,cy,rB,el,rot,st) => {
    const v=14+Math.floor(rng()*8), pts=[];
    for(let i=0;i<v;i++){const th=(i/v)*Math.PI*2,rad=rB*(0.62+rng()*0.55+0.16*Math.sin(th*3+rot)),lx=Math.cos(th)*rad*el,ly=Math.sin(th)*rad,cr=Math.cos(rot),sr=Math.sin(rot);pts.push([cx+lx*cr-ly*sr,cy+lx*sr+ly*cr]);}
    wrap(xP, ctx => { ctx.beginPath(); pts.forEach(([px,py],i)=>i?ctx.lineTo(px,py):ctx.moveTo(px,py)); ctx.closePath(); ctx.fillStyle=`rgb(${Math.round(115*st)},0,0)`; ctx.fill(); ctx.save(); ctx.translate(cx,cy); ctx.scale(0.68,0.68); ctx.translate(-cx,-cy); ctx.beginPath(); pts.forEach(([px,py],i)=>i?ctx.lineTo(px,py):ctx.moveTo(px,py)); ctx.closePath(); ctx.fillStyle=`rgb(${Math.round(245*st)},0,0)`; ctx.fill(); ctx.restore(); });
  };
  for(let i=0;i<16;i++) pot(rng()*S,rng()*S,13+rng()*20,1+rng()*0.9,rng()*Math.PI,0.72+rng()*0.28);
  for(let i=0;i<10;i++) pot(rng()*S,rng()*S,7+rng()*9,1.1+rng()*0.6,rng()*Math.PI,0.55+rng()*0.35);

  for(let i=0;i<26000;i++){const v=rng()<0.5?(36+Math.floor(rng()*60)):(152+Math.floor(rng()*92));xG.fillStyle=`rgb(${v},${v},${v})`;xG.fillRect(rng()*S,rng()*S,rng()<0.84?1.2:2.4,rng()<0.84?1.2:2.4);}
  for(let i=0;i<72;i++){const px=rng()*S,py=rng()*S,rad=16+rng()*40,g=xG.createRadialGradient(px,py,2,px,py,rad);g.addColorStop(0,rng()<0.55?'rgba(38,38,38,0.26)':'rgba(218,218,218,0.22)');g.addColorStop(1,'rgba(128,128,128,0)');xG.fillStyle=g;xG.fillRect(px-rad,py-rad,rad*2,rad*2);}

  const out=mkC(), xo=out.getContext('2d'), dC=xC.getImageData(0,0,S,S).data, dP=xP.getImageData(0,0,S,S).data, dG=xG.getImageData(0,0,S,S).data;
  const img=xo.createImageData(S,S), dd=img.data;
  for(let i=0;i<S*S*4;i+=4){dd[i]=dC[i];dd[i+1]=dP[i];dd[i+2]=dG[i];dd[i+3]=255;}
  xo.putImageData(img,0,0);
  const t=new THREE.CanvasTexture(out); t.wrapS=t.wrapT=THREE.RepeatWrapping; t.anisotropy=4; return t;
}

let _distressTex = null;

const SURF_VERT = `
  attribute float aPci;
  attribute float aSurfMode; // 0=asphalt, 1=laterite, 2=cobble, 3=gravel
  attribute float aStress;
  varying vec3 vWPos; varying vec2 vUv; varying float vPci, vMode, vStress;
  void main() { vUv = uv; vPci = aPci; vMode = aSurfMode; vStress = aStress; vec4 wp = modelMatrix * vec4(position, 1.0); vWPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }
`;

const SURF_FRAG = `
  precision mediump float;
  uniform sampler2D uMap, uDistress, uTrack;
  uniform vec3 uSkyCol, uFogCol, uSunCol, uSunDir;
  uniform float uFogDensity, uNight, uWetOpen, uPuddle, uDust, uSizeM;
  varying vec3 vWPos; varying vec2 vUv; varying float vPci, vMode, vStress;

  float h21(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.23); return fract(p.x*p.y); }

  void main() {
    vec3 rawMap = texture2D(uMap, vUv).rgb;
    float edge = abs(vUv.x - 0.5) * 2.0;
    float decay = clamp(1.0 - vPci, 0.0, 1.0);
    float stressD = clamp(decay * (0.65 + 0.65 * vStress), 0.0, 1.0);
    float nightDim = mix(1.0, 0.44, uNight);

    vec2 wUv1 = vWPos.xz * 0.044;
    vec2 wUv2 = vec2(wUv1.x*0.72 - wUv1.y*0.69, wUv1.x*0.69 + wUv1.y*0.72) * 1.43 + vec2(0.37, 0.71);
    vec3 d1 = texture2D(uDistress, wUv1).rgb;
    vec3 d2 = texture2D(uDistress, wUv2).rgb;
    vec2 sOff = normalize(uSunDir.xz + vec2(0.001, 0.001)) * 0.008;
    float potSun = texture2D(uDistress, wUv1 + sOff).g;
    float gSun = texture2D(uDistress, wUv2 + sOff * 1.6).b;

    float grit = mix(d1.b, d2.b, 0.45);
    float microBump = clamp((gSun - d2.b) * 2.8, -0.35, 0.35);
    float wheelL = (vUv.x - 0.27) * 7.6, wheelR = (vUv.x - 0.73) * 7.6;
    float wheel = clamp(exp(-wheelL * wheelL) + exp(-wheelR * wheelR), 0.0, 1.0);
    float isDirt = step(0.5, vMode) * step(vMode, 1.5);
    float isCobb = step(1.5, vMode) * step(vMode, 2.5);
    float isGrav = step(2.5, vMode);

    // Track buffer live tire ruts & wet mud transfer (flipY=false -> 1:1 XZ!)
    vec2 tUv = vWPos.xz / uSizeM + 0.5;
    vec2 trk = (tUv.x > 0.0 && tUv.x < 1.0 && tUv.y > 0.0 && tUv.y < 1.0) ? texture2D(uTrack, tUv).rg : vec2(0.0);

    // 1. Gritty Asphalt Base + Chipped Paint Lines
    float paintAmt = clamp(rawMap.r - rawMap.b, 0.0, 1.0) * 3.0 + step(0.68, rawMap.b);
    vec3 col = rawMap * mix(1.18, 0.56, uNight) * (0.80 + 0.42 * grit + microBump * 0.35);
    if (paintAmt > 0.25 && decay > 0.22) col = mix(vec3(0.34,0.36,0.40)*nightDim, col, smoothstep(0.30,0.66,grit - decay*0.35));

    // 2. Dark Tar Patches + Branched Wheel-Path Cracks
    vec2 pc = floor(vWPos.xz * 0.13), pf = fract(vWPos.xz * 0.13);
    float pBox = step(0.18, pf.x)*step(pf.x, 0.80)*step(0.20, pf.y)*step(pf.y, 0.78);
    col = mix(col, vec3(0.15,0.16,0.18)*(0.85+0.3*d1.b)*nightDim, step(1.0-decay*0.44, h21(pc+vec2(3.1,7.7)))*pBox*0.80);
    float cr = max(d1.r, d2.r*0.72)*smoothstep(0.18,0.65,stressD)*(0.35+0.65*wheel);
    col = mix(col, vec3(0.06,0.06,0.07)*nightDim, clamp(cr*1.15,0.0,0.92));

    // 3. Jagged Sun-Shadowed Potholes
    float potThr = mix(1.05, 0.24, stressD), potH = d1.g;
    float potPit = smoothstep(potThr-0.06, potThr+0.12, potH);
    float potLip = smoothstep(potThr-0.12, potThr-0.02, potH)*(1.0-potPit);
    float wallLit = clamp((potSun - potH) * 5.0, -0.58, 0.48);
    vec3 pitGr = mix(vec3(0.16,0.15,0.14), vec3(0.32,0.20,0.13), isDirt)*(0.62+0.95*grit)*nightDim;
    col = mix(col, col*1.28 + vec3(0.05)*nightDim, potLip*0.55);
    col = mix(col, pitGr * clamp(1.0+wallLit,0.38,1.45), potPit*0.95);

    // 4. Height-Lerp Curb Dust (settles in cracks/valleys FIRST, stones poke through!)
    float dStr = smoothstep(0.76, 1.0, edge) * clamp(uDust * 0.72 + decay * 0.48, 0.0, 0.95);
    float hBlendDust = clamp((dStr * 1.45) + (0.52 - grit) - 0.50, 0.0, 1.0);
    vec3 dustC = vec3(0.49, 0.37, 0.26) * (0.76 + 0.45 * d1.b + microBump * 0.5) * nightDim;
    col = mix(col, dustC, hBlendDust * 0.85);

    // 5. Cobblestone (Porto / Stockholm)
    if (isCobb > 0.5) {
      vec2 cv = vWPos.xz * 1.4; vec2 cf = fract(cv); float row = mod(floor(cv.y), 2.0); cf.x = fract(cf.x + row*0.5);
      float stone = step(0.08, cf.x)*step(cf.x, 0.92)*step(0.12, cf.y)*step(cf.y, 0.88);
      vec3 sc = mix(vec3(0.24,0.23,0.21), vec3(0.48,0.45,0.41)*(0.82+0.35*h21(floor(cv))), stone)*nightDim;
      col = mix(col, sc*(0.9+microBump*0.5), 0.95);
    }

    // 6. Gravel / Crushed Chippings
    if (isGrav > 0.5) {
      vec3 gc = mix(vec3(0.32,0.31,0.29), vec3(0.58,0.55,0.50), grit)*(1.0-0.24*wheel)*(0.9+microBump*0.8)*nightDim;
      col = mix(col, gc, 0.96);
    }

    // 7. TRUE Unpaved Laterite w/ Washboard Corrugations, Crown Berm & Angstrom Wet Clay Optics!
    if (isDirt > 0.5) {
      float wash = sin(vUv.y * 58.0 + d1.b * 2.2) * 0.5 + 0.5; // Taber/Beskow transverse ripples!
      float berm = smoothstep(0.0, 0.20, 1.0 - edge) * (1.0 - wheel) * 0.35;
      float latShade = clamp(0.84 + microBump * 1.15 + (wash - 0.5) * 0.26 * wheel + berm * 0.16, 0.48, 1.38);
      vec3 dryClay = mix(vec3(0.44, 0.26, 0.16), vec3(0.64, 0.42, 0.26), d2.b);
      vec3 wetClay = mix(vec3(0.20, 0.10, 0.06), vec3(0.32, 0.15, 0.09), d2.b); // Angstrom crimson-brown mud!
      vec3 soil = mix(dryClay, wetClay, uWetOpen * 0.85) * (1.0 - 0.26 * wheel - trk.r * 0.34);
      soil = mix(soil, vec3(0.62, 0.46, 0.32) * mix(1.0, 0.55, uWetOpen), smoothstep(0.72, 0.92, d1.b) * 0.72);
      col = mix(soil * latShade * nightDim, pitGr * clamp(0.95+wallLit,0.40,1.35), potPit * 0.75);
    } else {
      // Dynamic rubber tracks & wet mud drag-out stamped onto paved asphalt!
      col = mix(col, col * 0.74, trk.r * 0.42);
      col = mix(col, vec3(0.34, 0.22, 0.14) * nightDim, trk.g * 0.40);
    }

    // 8. Rain Darkening + Puddles inside Gutters, Potholes & Muddy Ruts!
    col *= mix(1.0, mix(0.70, 0.62, isDirt), uWetOpen);
    col *= mix(1.0, 0.78, smoothstep(0.86, 1.0, edge));
    float pudN = d2.b*0.6 + d1.b*0.4, pThr = mix(0.76, 0.38, uPuddle);
    float gPud = smoothstep(pThr-0.08, pThr+0.05, pudN) * max(smoothstep(0.42-uPuddle*0.2, 0.95, edge), isDirt*wheel*0.85);
    float pWater = clamp(max(gPud*0.85, potPit*clamp(uPuddle*1.45,0.0,1.0)), 0.0, 1.0);
    vec3 V = normalize(cameraPosition - vWPos); float inv = 1.0 - max(V.y, 0.0), fr = inv*inv*inv;
    vec3 envRefl = mix(uSkyCol*0.94, uSunCol, 0.22);
    col = mix(col, mix(col*0.58, envRefl, 0.42 + fr*0.52), pWater*(0.35 + 0.56*uPuddle));

    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity*uFogDensity*dist*dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 1.0);
  }
`;

export function createSurfaceAsphaltMaterial(roadTex, trackTex, wu, sizeM = 400) {
  if (!_distressTex) _distressTex = bakeRoadDistressAtlas();
  return new THREE.ShaderMaterial({
    vertexShader: SURF_VERT, fragmentShader: SURF_FRAG,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
    uniforms: {
      uMap:{value:roadTex}, uDistress:{value:_distressTex}, uTrack:{value:trackTex},
      uSizeM:{value:sizeM}, uSkyCol:wu.uSkyCol, uSunCol:wu.uSunCol, uSunDir:wu.uSunDir,
      uFogCol:wu.uFogCol, uFogDensity:wu.uFogDensity, uNight:wu.uNight, uWetOpen:wu.uWetOpen, uPuddle:wu.uPuddle, uDust:wu.uDust
    }
  });
}

// Per-segment road DNA updater (0 blurry grid smear!)
export function applyRoadDNA(roadGeo, dnaStore, pciBias = 0) {
  if (!roadGeo?.attributes?.position || !roadGeo.attributes.aRoadIdx) return;
  const idxAttr = roadGeo.attributes.aRoadIdx.array, n = idxAttr.length;
  const pciArr = roadGeo.attributes.aPci ? roadGeo.attributes.aPci.array : new Float32Array(n);
  const modArr = roadGeo.attributes.aSurfMode ? roadGeo.attributes.aSurfMode.array : new Float32Array(n);
  const strArr = roadGeo.attributes.aStress ? roadGeo.attributes.aStress.array : new Float32Array(n);
  const modeOf = s => s === 'laterite' ? 1 : (s === 'cobble' ? 2 : (s === 'gravel' ? 3 : 0));

  for (let i = 0; i < n; i++) {
    const dna = dnaStore.getEffective(Math.round(idxAttr[i]));
    if (!dna) { pciArr[i] = 0.72; modArr[i] = 0; strArr[i] = 0.4; continue; }
    const pci = clamp(dna.pci + pciBias * 1.15, 0.02, 1.0);
    pciArr[i] = pci;
    modArr[i] = dna.surfType !== 'asphalt' ? modeOf(dna.surfType) : (pci < 0.14 ? 1 : 0);
    strArr[i] = dna.stress;
  }
  if (!roadGeo.attributes.aPci) {
    roadGeo.setAttribute('aPci', new THREE.BufferAttribute(pciArr, 1));
    roadGeo.setAttribute('aSurfMode', new THREE.BufferAttribute(modArr, 1));
    roadGeo.setAttribute('aStress', new THREE.BufferAttribute(strArr, 1));
  } else {
    roadGeo.attributes.aPci.needsUpdate = true;
    roadGeo.attributes.aSurfMode.needsUpdate = true;
    roadGeo.attributes.aStress.needsUpdate = true;
  }
}

export function buildSurfaceDetails({ roadSegs, dnaStore, autoTrees, field, sample, half, mats }) {
  const group = new THREE.Group(), dummy = new THREE.Object3D();
  const grates=[], manholes=[], bumps=[], heaves=[], clods=[];
  const rnd = mulberry32(hashStr('surf-details-g35'));

  let gAcc=0, bAcc=12, mAcc=6;
  for (const sg of roadSegs) {
    if (sg.bridge || sg.w < 4.5) continue;
    const dx=sg.b[0]-sg.a[0], dz=sg.b[1]-sg.a[1], len=Math.hypot(dx,dz); if(len<6) continue;
    const nx=-dz/len, nz=dx/len, ang=Math.atan2(dx,dz), mx=(sg.a[0]+sg.b[0])*0.5, mz=(sg.a[1]+sg.b[1])*0.5;
    if (Math.abs(mx)>half-3||Math.abs(mz)>half-3) continue;
    const dna = dnaStore?.getEffective(sg.roadIdx ?? -1);
    const isUnpaved = dna?.surfType === 'laterite' || dna?.surfType === 'gravel';

    // Rosin-Rammler (1933) 3D loose stones, dirt clods & chippings hugging unpaved/decayed verges!
    if ((isUnpaved || (dna && dna.pci < 0.48)) && clods.length < 240) {
      const cnt = isUnpaved ? Math.min(8, Math.floor(len / 3)) : 2;
      for (let c = 0; c < cnt && clods.length < 240; c++) {
        const t = rnd(), side = rnd() < 0.5 ? 1 : -1;
        const off = sg.w * 0.44 + (rnd() - 0.1) * 1.15;
        const sx = sg.a[0] + dx * t + nx * side * off, sz = sg.a[1] + dz * t + nz * side * off;
        const szR = clamp(0.11 * Math.pow(-Math.log(Math.max(0.01, 1 - rnd())), 0.62), 0.08, 0.36);
        clods.push([sx, sz, szR, rnd() * Math.PI]);
      }
    }
    if (isUnpaved) continue;

    gAcc+=len; bAcc+=len; mAcc+=len;
    if (gAcc>=48&&grates.length<75){gAcc=0;const side=rnd()<0.5?1:-1;grates.push([mx+nx*side*(sg.w*0.44),mz+nz*side*(sg.w*0.44),ang]);}
    if (mAcc>=38&&manholes.length<60){mAcc=0;manholes.push([mx+nx*(rnd()-0.5)*1.4,mz+nz*(rnd()-0.5)*1.4]);}
    if (bAcc>=64&&sg.w<=9.2&&dna?.pci<0.82&&len>=12&&bumps.length<30){bAcc=0;bumps.push([mx,mz,ang,sg.w*0.88]);}
  }
  for (const [tx,tz] of autoTrees||[]) {
    if (heaves.length>=65) break;
    if ((field?field.sample(field.distRoad,tx,tz):99)<4.5&&rnd()<0.52) heaves.push([tx+(rnd()-0.5)*1.8,tz+(rnd()-0.5)*1.8,rnd()*Math.PI,(rnd()-0.5)*0.14]);
  }

  if (grates.length){const im=new THREE.InstancedMesh(new THREE.BoxGeometry(0.46,0.06,0.96),mats.iron,grates.length);grates.forEach(([x,z,a],i)=>{dummy.position.set(x,sample(x,z)+0.28,z);dummy.rotation.set(0,a,0);dummy.scale.set(1,1,1);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix);});group.add(im);}
  if (manholes.length){const im=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.44,0.44,0.06,10),mats.iron,manholes.length);manholes.forEach(([x,z],i)=>{dummy.position.set(x,sample(x,z)+0.28,z);dummy.rotation.set(0,0,0);dummy.scale.set(1,1,1);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix);});group.add(im);}
  if (bumps.length){const bg=new THREE.CylinderGeometry(0.45,0.45,1.0,7);bg.rotateZ(Math.PI/2);bg.scale(1,0.30,1.0);const im=new THREE.InstancedMesh(bg,mats.bump,bumps.length);bumps.forEach(([x,z,a,w],i)=>{dummy.position.set(x,sample(x,z)+0.27,z);dummy.rotation.set(0,a,0);dummy.scale.set(w,1,1);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix);});group.add(im);}
  if (heaves.length){const im=new THREE.InstancedMesh(new THREE.BoxGeometry(1.4,0.10,1.2),mats.heave,heaves.length);heaves.forEach(([x,z,a,t],i)=>{dummy.position.set(x,sample(x,z)+0.36,z);dummy.rotation.set(t,a,t*0.7);dummy.scale.set(1,1,1);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix);});group.add(im);}
  if (clods.length){const cg=new THREE.DodecahedronGeometry(1.0,0);cg.scale(1.15,0.55,0.9);const im=new THREE.InstancedMesh(cg,mats.clod,clods.length);clods.forEach(([x,z,sc,a],i)=>{dummy.position.set(x,sample(x,z)+0.20,z);dummy.rotation.set(a*0.3,a,0);dummy.scale.set(sc,sc,sc);dummy.updateMatrix();im.setMatrixAt(i,dummy.matrix);});group.add(im);}
  return group;
}
