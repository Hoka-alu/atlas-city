// GudEye G3 Surfaces (Tuned): Sharp ASTM D6433-24 PCI Distress (Tar Patches, Ridged Wheel Cracks,
// Chipped Potholes w/ Rain Pools), Natural Patchy Curb Dust & True Unpaved Gidigasu Laterite!
import * as THREE from 'three';
import { hashStr, mulberry32 } from '../projection.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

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
  uniform vec3 uSkyCol, uFogCol, uSunCol;
  uniform float uFogDensity, uNight, uWetOpen, uPuddle, uDust;
  varying vec3 vWPos;
  varying vec2 vUv;
  varying float vPci, vLat, vStress;

  float h21(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    vec3 col = texture2D(uMap, vUv).rgb * mix(1.22, 0.56, uNight);
    float edge = abs(vUv.x - 0.5) * 2.0; // 0 centerline, 1 curb edge
    float decay = clamp(1.0 - vPci, 0.0, 1.0);
    float stressD = clamp(decay * (0.65 + 0.70 * vStress), 0.0, 1.0);
    float nightDim = mix(1.0, 0.45, uNight);

    // Wheel-path tracks
    float wl = (vUv.x - 0.27) * 7.8, wr = (vUv.x - 0.73) * 7.8;
    float wheel = clamp(exp(-wl * wl) + exp(-wr * wr), 0.0, 1.0);

    // 1. Sharp dark charcoal tar repair patches (ASTM D6433 Patching)
    vec2 pCell = floor(vWPos.xz * 0.16);
    vec2 pF = fract(vWPos.xz * 0.16);
    float pRand = h21(pCell + vec2(3.1, 7.7));
    float pOn = step(1.0 - decay * 0.58, pRand);
    float pw = 0.24 + 0.30 * fract(pRand * 13.7);
    float pBox = step(0.5 - pw, pF.x) * step(pF.x, 0.5 + pw) * step(0.18, pF.y) * step(pF.y, 0.80);
    float patchM = pOn * pBox * (1.0 - vLat * 0.85);
    col = mix(col, vec3(0.16, 0.17, 0.20) * nightDim, patchM * 0.82);

    // 2. Crisp ridged alligator/fatigue cracks inside loaded wheel paths (Paris-Erdogan)
    float n1 = abs(vnoise(vWPos.xz * 0.85) - 0.5);
    float n2 = abs(vnoise(vWPos.xz * 1.85 + vec2(7.3, 4.1)) - 0.5);
    float cr = max(1.0 - smoothstep(0.01, 0.075, n1), 1.0 - smoothstep(0.01, 0.058, n2));
    float crackM = cr * smoothstep(0.18, 0.62, stressD) * (0.28 + 0.72 * wheel);
    col = mix(col, vec3(0.09, 0.09, 0.10) * nightDim, clamp(crackM * 0.90, 0.0, 0.90));

    // 3. Sharp chipped potholes (bright fractured rim + dark gravel pit + water pool!)
    vec2 hc = floor(vWPos.xz * 0.28);
    vec2 hf = fract(vWPos.xz * 0.28) - vec2(0.5);
    float hR = h21(hc + vec2(11.3, 2.7));
    float hOn = step(1.0 - stressD * 0.62, hR);
    vec2 jit = (vec2(h21(hc + 1.3), h21(hc + 5.9)) - 0.5) * 0.28;
    float jag = (vnoise(vWPos.xz * 2.4) - 0.5) * 0.14;
    float hd = length((hf - jit) * vec2(1.0, 1.25)) + jag;
    float potRad = 0.14 + stressD * 0.16;
    float potIn = hOn * (1.0 - smoothstep(potRad - 0.02, potRad, hd));
    float potRim = hOn * smoothstep(potRad - 0.02, potRad + 0.01, hd) * (1.0 - smoothstep(potRad + 0.01, potRad + 0.055, hd));
    float gChip = vnoise(vWPos.xz * 6.0);
    vec3 pitCol = mix(vec3(0.32, 0.29, 0.25), vec3(0.46, 0.31, 0.22), vLat) * (0.72 + 0.45 * gChip) * nightDim;
    col = mix(col, col * 1.35 + vec3(0.11) * nightDim, potRim * 0.72);
    col = mix(col, pitCol, potIn * 0.95);

    // 4. Patchy earthy dust ONLY on outer 18% curb edge (kills fake uniform orange stripe!)
    float dPatch = smoothstep(0.35, 0.78, vnoise(vWPos.xz * 0.25 + 4.2));
    float grit = smoothstep(0.76, 1.0, edge) * dPatch * clamp(uDust * 0.65 + decay * 0.55, 0.0, 0.90);
    vec3 dustCol = vec3(0.54, 0.46, 0.37) * nightDim;
    col = mix(col, dustCol, grit * 0.62);

    // 5. True unpaved Gidigasu red-earth laterite (ONLY when road actually turns unpaved!)
    if (vLat > 0.01) {
      float lg = vnoise(vWPos.xz * 0.38) * 0.55 + vnoise(vWPos.xz * 2.2) * 0.45;
      vec3 latCol = mix(vec3(0.48, 0.30, 0.20), vec3(0.64, 0.42, 0.28), lg) * nightDim;
      latCol *= mix(1.0, 0.66, wheel * 0.72); // darker compacted wheel ruts
      col = mix(col, latCol, clamp(vLat, 0.0, 0.95));
    }

    // 6. Wet darkening + curb gutter shadow + glassy sky-reflecting puddles & pothole water!
    col *= mix(1.0, mix(0.70, 0.54, vLat), uWetOpen);
    col *= mix(1.0, 0.78, smoothstep(0.86, 1.0, edge));
    float pn = vnoise(vWPos.xz * 0.09) * 0.65 + vnoise(vWPos.xz * 0.23) * 0.35;
    float pThr = mix(0.74, 0.38, uPuddle);
    float gPud = smoothstep(pThr - 0.12, pThr, pn) * smoothstep(0.40 - uPuddle * 0.22, 0.92, edge);
    float pWater = clamp(max(gPud, potIn * clamp(uPuddle * 1.4, 0.0, 1.0)), 0.0, 1.0);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = 1.0 - max(V.y, 0.0), fr = inv * inv * inv;
    vec3 envRefl = mix(uSkyCol * 0.92, uSunCol, 0.22);
    col = mix(col, mix(col * 0.70, envRefl, 0.36 + fr * 0.54), pWater * (0.35 + 0.55 * uPuddle));

    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 1.0);
  }
`;

export function createSurfaceAsphaltMaterial(roadTex, wu) {
  return new THREE.ShaderMaterial({
    vertexShader: SURF_VERT, fragmentShader: SURF_FRAG,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
    uniforms: {
      uMap: { value: roadTex }, uSkyCol: wu.uSkyCol, uSunCol: wu.uSunCol, uFogCol: wu.uFogCol,
      uFogDensity: wu.uFogDensity, uNight: wu.uNight, uWetOpen: wu.uWetOpen, uPuddle: wu.uPuddle, uDust: wu.uDust
    }
  });
}

// Fast <1ms live attribute updater — strong PCI slider authority so even VI Lagos decays dramatically!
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
    latArr[i] = prof < 0.24 ? clamp((0.24 - prof) / 0.14, 0, 1) : (pci < 0.16 ? clamp((0.16 - pci) / 0.14, 0, 0.90) : 0.0);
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
