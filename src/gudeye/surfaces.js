// GudEye G3 Surfaces v2: AAA Pre-Baked 512x512 RGB Distress Atlas (R=Branched Cracks,
// G=Jagged Pothole Heightmap w/ Live Sun-Shadow Walls, B=Crushed Aggregate Grit)
// Faster on PowerVR AND kills fake grid circles & smooth chocolate dirt!
import * as THREE from 'three';
import { hashStr, mulberry32 } from '../projection.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Bake seamless-feel 512x512 RGB distress map once at startup (<8ms CPU)
function bakeRoadDistressAtlas() {
  const S = 512, rng = mulberry32(90210);

  // Offscreen canvases for each channel
  const mkC = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const cCrk = mkC(), xC = cCrk.getContext('2d'); // R: branched hairline/alligator cracks
  const cPot = mkC(), xP = cPot.getContext('2d'); // G: jagged sunken pothole heightmap
  const cGrt = mkC(), xG = cGrt.getContext('2d'); // B: coarse crushed stone aggregate

  xC.fillStyle = '#000'; xC.fillRect(0, 0, S, S);
  xP.fillStyle = '#000'; xP.fillRect(0, 0, S, S);
  xG.fillStyle = '#7c7c7c'; xG.fillRect(0, 0, S, S);

  // Tile-wrapped drawing helper so seams wrap organically
  const drawWrap = (ctx, fn) => {
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      ctx.save(); ctx.translate(ox, oy); fn(ctx); ctx.restore();
    }
  };

  // --- R CHANNEL: Organic branching cracks + alligator web ---
  const traceCrack = (sx, sy, ang, steps, len, lw, depth) => {
    let x = sx, y = sy, a = ang;
    const pts = [[x, y]];
    for (let i = 0; i < steps; i++) {
      a += (rng() - 0.5) * 0.85;
      x += Math.cos(a) * len; y += Math.sin(a) * len;
      pts.push([x, y]);
      if (depth > 0 && rng() < 0.24) traceCrack(x, y, a + (rng() < 0.5 ? -1 : 1) * (0.55 + rng() * 0.7), Math.max(3, steps - 3), len * 0.82, Math.max(0.8, lw * 0.72), depth - 1);
    }
    drawWrap(xC, ctx => {
      ctx.strokeStyle = depth >= 1 ? 'rgba(255,255,255,0.92)' : 'rgba(200,200,200,0.68)';
      ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); pts.forEach(([px, py], idx) => { if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.stroke();
    });
  };
  for (let i = 0; i < 48; i++) traceCrack(rng() * S, rng() * S, rng() * Math.PI * 2, 6 + Math.floor(rng() * 8), 8 + rng() * 9, 1.3 + rng() * 2.0, 1);

  // --- G CHANNEL: Irregular multi-lobed jagged potholes (NOT circles on a grid!) ---
  const drawPothole = (cx, cy, rBase, elong, rot, strength) => {
    const verts = 14 + Math.floor(rng() * 8), pts = [];
    for (let i = 0; i < verts; i++) {
      const th = (i / verts) * Math.PI * 2;
      const rad = rBase * (0.62 + rng() * 0.55 + 0.16 * Math.sin(th * 3 + rot));
      const lx = Math.cos(th) * rad * elong, ly = Math.sin(th) * rad;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      pts.push([cx + lx * cr - ly * sr, cy + lx * sr + ly * cr]);
    }
    drawWrap(xP, ctx => {
      // Soft outer crumbling lip -> deep dark sunken floor
      ctx.beginPath(); pts.forEach(([px, py], i) => { if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.closePath();
      ctx.fillStyle = `rgba(${Math.round(115 * strength)},${Math.round(115 * strength)},${Math.round(115 * strength)},1)`;
      ctx.shadowColor = `rgba(${Math.round(90 * strength)},0,0,1)`; ctx.shadowBlur = 4; ctx.fill();
      ctx.shadowBlur = 0;
      // Deeper inner basin
      ctx.save(); ctx.translate(cx, cy); ctx.scale(0.68, 0.68); ctx.translate(-cx, -cy);
      ctx.beginPath(); pts.forEach(([px, py], i) => { if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.closePath();
      ctx.fillStyle = `rgba(${Math.round(245 * strength)},245,245,1)`; ctx.fill();
      ctx.restore();
    });
  };
  // Sparse varied cluster of real-world elongated craters (never repeating grid!)
  for (let i = 0; i < 16; i++) drawPothole(rng() * S, rng() * S, 13 + rng() * 20, 1.0 + rng() * 0.9, rng() * Math.PI, 0.72 + rng() * 0.28);
  for (let i = 0; i < 10; i++) drawPothole(rng() * S, rng() * S, 7 + rng() * 9, 1.1 + rng() * 0.6, rng() * Math.PI, 0.55 + rng() * 0.35);

  // --- B CHANNEL: Fine & coarse crushed granite/sand aggregate chips ---
  for (let i = 0; i < 24000; i++) {
    const px = rng() * S, py = rng() * S, sz = rng() < 0.85 ? 1.2 : (2.2 + rng() * 1.8);
    const v = rng() < 0.5 ? (42 + Math.floor(rng() * 58)) : (152 + Math.floor(rng() * 88));
    xG.fillStyle = `rgb(${v},${v},${v})`;
    xG.fillRect(px, py, sz, sz);
  }
  // Larger blotches for organic tonal breakup
  for (let i = 0; i < 70; i++) {
    const px = rng() * S, py = rng() * S, rad = 18 + rng() * 44;
    const g = xG.createRadialGradient(px, py, 2, px, py, rad);
    const dark = rng() < 0.55;
    g.addColorStop(0, dark ? 'rgba(40,40,40,0.22)' : 'rgba(215,215,215,0.18)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    xG.fillStyle = g; xG.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }

  // Pack all 3 channels into ONE RGB CanvasTexture (1 GPU bind!)
  const out = mkC(), xo = out.getContext('2d');
  const dC = xC.getImageData(0, 0, S, S).data;
  const dP = xP.getImageData(0, 0, S, S).data;
  const dG = xG.getImageData(0, 0, S, S).data;
  const img = xo.createImageData(S, S), dd = img.data;
  for (let i = 0; i < S * S * 4; i += 4) {
    dd[i] = dC[i]; dd[i + 1] = dP[i]; dd[i + 2] = dG[i]; dd[i + 3] = 255;
  }
  xo.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

let _distressTex = null;

const SURF_VERT = `
  attribute float aPci;
  attribute float aLaterite;
  attribute float aStress;
  varying vec3 vWPos;
  varying vec2 vUv;
  varying float vPci, vLat, vStress;
  void main() {
    vUv = uv; vPci = aPci; vLat = aLaterite; vStress = aStress;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SURF_FRAG = `
  precision mediump float;
  uniform sampler2D uMap;
  uniform sampler2D uDistress;
  uniform vec3 uSkyCol, uFogCol, uSunCol, uSunDir;
  uniform float uFogDensity, uNight, uWetOpen, uPuddle, uDust;
  varying vec3 vWPos;
  varying vec2 vUv;
  varying float vPci, vLat, vStress;

  float h21(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }

  void main() {
    vec3 rawMap = texture2D(uMap, vUv).rgb;
    float edge = abs(vUv.x - 0.5) * 2.0; // 0 center, 1 curb edge
    float decay = clamp(1.0 - vPci, 0.0, 1.0);
    float stressD = clamp(decay * (0.65 + 0.65 * vStress), 0.0, 1.0);
    float nightDim = mix(1.0, 0.44, uNight);

    // 3 crisp pre-baked texture fetches (zero expensive per-pixel noise loops!)
    vec2 wUv1 = vWPos.xz * 0.044;
    vec2 wUv2 = vec2(wUv1.x * 0.72 - wUv1.y * 0.69, wUv1.x * 0.69 + wUv1.y * 0.72) * 1.41 + vec2(0.37, 0.71);
    vec3 d1 = texture2D(uDistress, wUv1).rgb; // R=cracks, G=potholes, B=grit
    vec3 d2 = texture2D(uDistress, wUv2).rgb;
    vec2 sOff = normalize(uSunDir.xz + vec2(0.001, 0.001)) * 0.0075;
    float potSun = texture2D(uDistress, wUv1 + sOff).g;

    float grit = mix(d1.b, d2.b, 0.45);
    float wheelL = (vUv.x - 0.27) * 7.6, wheelR = (vUv.x - 0.73) * 7.6;
    float wheel = clamp(exp(-wheelL * wheelL) + exp(-wheelR * wheelR), 0.0, 1.0);

    // 1. Gritty weathered asphalt base + chipped/faded lane paint when PCI drops!
    float paintAmt = clamp(rawMap.r - rawMap.b, 0.0, 1.0) * 3.0 + step(0.68, rawMap.b);
    vec3 col = rawMap * mix(1.18, 0.56, uNight);
    col *= (0.80 + 0.42 * grit); // real crushed stone asphalt bite!
    if (paintAmt > 0.25 && decay > 0.22) {
      float chip = smoothstep(0.30, 0.66, grit - decay * 0.35);
      col = mix(vec3(0.34, 0.36, 0.40) * nightDim, col, chip);
    }

    // 2. Irregular dark tar seal patches (sparse ASTM D6433 patching!)
    vec2 pc = floor(vWPos.xz * 0.13);
    vec2 pf = fract(vWPos.xz * 0.13);
    float pSeed = h21(pc + vec2(3.1, 7.7));
    float pOn = step(1.0 - decay * 0.46, pSeed);
    float pEdge = (d2.b - 0.5) * 0.08;
    float pBox = step(0.18 + pEdge, pf.x) * step(pf.x, 0.80 + pEdge) * step(0.20 + pEdge, pf.y) * step(pf.y, 0.78 + pEdge);
    col = mix(col, vec3(0.15, 0.16, 0.18) * (0.85 + 0.3 * d1.b) * nightDim, pOn * pBox * (1.0 - vLat * 0.9) * 0.80);

    // 3. Razor-sharp branched cracks (strongest along loaded wheel paths!)
    float crackMask = max(d1.r, d2.r * 0.72) * smoothstep(0.18, 0.65, stressD) * (0.35 + 0.65 * wheel);
    col = mix(col, vec3(0.06, 0.06, 0.07) * nightDim, clamp(crackMask * 1.15, 0.0, 0.92));

    // 4. REAL jagged sunken potholes w/ LIVE sun-shadowed inner crater walls!
    float potThresh = mix(1.05, 0.22, stressD);
    float potH = d1.g;
    float potPit = smoothstep(potThresh - 0.06, potThresh + 0.12, potH);
    float potLip = smoothstep(potThresh - 0.12, potThresh - 0.02, potH) * (1.0 - potPit);
    // Directional inner wall shading (sunlit rim vs deeply shadowed wall!)
    float wallLit = clamp((potSun - potH) * 4.8, -0.58, 0.48);
    vec3 pitGravel = mix(vec3(0.16, 0.15, 0.14), vec3(0.30, 0.20, 0.14), vLat) * (0.62 + 0.95 * grit) * nightDim;
    col = mix(col, col * 1.28 + vec3(0.05) * nightDim, potLip * 0.55);
    col = mix(col, pitGravel * clamp(1.0 + wallLit, 0.38, 1.45), potPit * 0.96);

    // 5. Patchy gritty curb dust ONLY on outer 16% gutter lip
    float curbDust = smoothstep(0.80, 1.0, edge) * smoothstep(0.35, 0.75, d2.b) * clamp(uDust * 0.65 + decay * 0.48, 0.0, 0.90);
    col = mix(col, vec3(0.46, 0.38, 0.30) * (0.72 + 0.55 * d1.b) * nightDim, curbDust * 0.65);

    // 6. Gritty unpaved Nigerian Gidigasu red-earth laterite (WIPES OUT painted lines completely!)
    if (vLat > 0.01) {
      vec3 latDark = vec3(0.34, 0.20, 0.13);
      vec3 latMid  = vec3(0.52, 0.32, 0.20);
      vec3 latChip = vec3(0.62, 0.43, 0.30);
      float rut = 1.0 - 0.34 * wheel;
      vec3 latCol = mix(latDark, latMid, d2.b) * rut;
      latCol = mix(latCol, latChip, smoothstep(0.68, 0.92, d1.b) * 0.75); // loose coarse gravel stones!
      latCol *= (0.76 + 0.48 * d1.r * -0.4 + 0.36 * grit);
      latCol *= nightDim;
      // Add subtle sunlit soil undulation & rocky potholes on dirt too!
      latCol = mix(latCol, pitGravel * clamp(0.95 + wallLit, 0.42, 1.35), potPit * 0.85);
      col = mix(col, latCol, smoothstep(0.05, 0.55, vLat));
    }

    // 7. Wet darkening + curb gutter shadow + sky-reflecting rainwater inside potholes & gutters!
    col *= mix(1.0, mix(0.68, 0.52, vLat), uWetOpen);
    col *= mix(1.0, 0.76, smoothstep(0.86, 1.0, edge));
    float pudN = d2.b * 0.6 + d1.b * 0.4;
    float pThr = mix(0.76, 0.38, uPuddle);
    float gPud = smoothstep(pThr - 0.08, pThr + 0.05, pudN) * smoothstep(0.45 - uPuddle * 0.20, 0.95, edge);
    float pWater = clamp(max(gPud * 0.85, potPit * clamp(uPuddle * 1.45, 0.0, 1.0)), 0.0, 1.0);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = 1.0 - max(V.y, 0.0), fr = inv * inv * inv;
    vec3 envRefl = mix(uSkyCol * 0.94, uSunCol, 0.22);
    col = mix(col, mix(col * 0.58, envRefl, 0.42 + fr * 0.52), pWater * (0.35 + 0.58 * uPuddle));

    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 1.0);
  }
`;

export function createSurfaceAsphaltMaterial(roadTex, wu) {
  if (!_distressTex) _distressTex = bakeRoadDistressAtlas();
  return new THREE.ShaderMaterial({
    vertexShader: SURF_VERT, fragmentShader: SURF_FRAG,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
    uniforms: {
      uMap: { value: roadTex }, uDistress: { value: _distressTex },
      uSkyCol: wu.uSkyCol, uSunCol: wu.uSunCol, uSunDir: wu.uSunDir,
      uFogCol: wu.uFogCol, uFogDensity: wu.uFogDensity, uNight: wu.uNight,
      uWetOpen: wu.uWetOpen, uPuddle: wu.uPuddle, uDust: wu.uDust
    }
  });
}

export function attachRoadSurfaceDNA(roadGeo, field, pciBias = 0) {
  if (!roadGeo?.attributes?.position) return;
  const pos = roadGeo.attributes.position, n = pos.count;
  const pciArr = roadGeo.attributes.aPci ? roadGeo.attributes.aPci.array : new Float32Array(n);
  const latArr = roadGeo.attributes.aLaterite ? roadGeo.attributes.aLaterite.array : new Float32Array(n);
  const strArr = roadGeo.attributes.aStress ? roadGeo.attributes.aStress.array : new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const prof = field ? field.sample(field.prof, x, z) : 0.65;
    const syn  = field ? field.sample(field.integration, x, z) : 0.4;
    const pci = clamp(0.14 + prof * 0.78 + pciBias * 1.45, 0.02, 1.0);
    pciArr[i] = pci;
    latArr[i] = prof < 0.22 ? clamp((0.22 - prof) / 0.14, 0, 1) : (pci < 0.14 ? clamp((0.14 - pci) / 0.12, 0, 1.0) : 0.0);
    strArr[i] = clamp(0.28 + syn * 0.72, 0.15, 1.0);
  }
  if (!roadGeo.attributes.aPci) {
    roadGeo.setAttribute('aPci', new THREE.BufferAttribute(pciArr, 1));
    roadGeo.setAttribute('aLaterite', new THREE.BufferAttribute(latArr, 1));
    roadGeo.setAttribute('aStress', new THREE.BufferAttribute(strArr, 1));
  } else {
    roadGeo.attributes.aPci.needsUpdate = true;
    roadGeo.attributes.aLaterite.needsUpdate = true;
    roadGeo.attributes.aStress.needsUpdate = true;
  }
}

export function buildSurfaceDetails({ roadSegs, autoTrees, field, sample, half, mats }) {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const grates = [], manholes = [], bumps = [], heaves = [];
  const rnd = mulberry32(hashStr('surf-details'));

  let gAcc = 0, bAcc = 12, mAcc = 6;
  for (const sg of roadSegs) {
    if (sg.bridge || sg.w < 4.5) continue;
    const dx = sg.b[0] - sg.a[0], dz = sg.b[1] - sg.a[1], len = Math.hypot(dx, dz);
    if (len < 6) continue;
    const nx = -dz / len, nz = dx / len, ang = Math.atan2(dx, dz);
    const mx = (sg.a[0] + sg.b[0]) * 0.5, mz = (sg.a[1] + sg.b[1]) * 0.5;
    if (Math.abs(mx) > half - 3 || Math.abs(mz) > half - 3) continue;
    const prof = field ? field.sample(field.prof, mx, mz) : 0.6;
    gAcc += len; bAcc += len; mAcc += len;

    if (gAcc >= 48 && grates.length < 75) { gAcc = 0; const side = rnd() < 0.5 ? 1 : -1; grates.push([mx + nx * side * (sg.w * 0.44), mz + nz * side * (sg.w * 0.44), ang]); }
    if (mAcc >= 38 && manholes.length < 60) { mAcc = 0; manholes.push([mx + nx * (rnd() - 0.5) * 1.4, mz + nz * (rnd() - 0.5) * 1.4]); }
    if (bAcc >= 64 && sg.w <= 9.2 && prof < 0.80 && len >= 12 && bumps.length < 30) { bAcc = 0; bumps.push([mx, mz, ang, sg.w * 0.88]); }
  }
  for (const [tx, tz] of autoTrees || []) {
    if (heaves.length >= 65) break;
    const dR = field ? field.sample(field.distRoad, tx, tz) : 99;
    if (dR < 4.5 && rnd() < 0.52) heaves.push([tx + (rnd() - 0.5) * 1.8, tz + (rnd() - 0.5) * 1.8, rnd() * Math.PI, (rnd() - 0.5) * 0.14]);
  }

  if (grates.length) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.06, 0.96), mats.iron, grates.length);
    grates.forEach(([x, z, a], i) => { dummy.position.set(x, sample(x, z) + 0.28, z); dummy.rotation.set(0, a, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (manholes.length) {
    const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.44, 0.44, 0.06, 10), mats.iron, manholes.length);
    manholes.forEach(([x, z], i) => { dummy.position.set(x, sample(x, z) + 0.28, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (bumps.length) {
    const bg = new THREE.CylinderGeometry(0.45, 0.45, 1.0, 7); bg.rotateZ(Math.PI / 2); bg.scale(1, 0.30, 1.0);
    const im = new THREE.InstancedMesh(bg, mats.bump, bumps.length);
    bumps.forEach(([x, z, a, w], i) => { dummy.position.set(x, sample(x, z) + 0.27, z); dummy.rotation.set(0, a, 0); dummy.scale.set(w, 1, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (heaves.length) {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.10, 1.2), mats.heave, heaves.length);
    heaves.forEach(([x, z, a, tilt], i) => { dummy.position.set(x, sample(x, z) + 0.36, z); dummy.rotation.set(tilt, a, tilt * 0.7); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  return group;
}
