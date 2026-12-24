// GudEye G3 Surfaces: ASTM D6433-24 PCI Distress Shader (Alligator Cracks, Tar Patches, Potholes),
// Paris-Erdogan Fatigue Stress, Gidigasu Red Laterite Unpaved Roads, Manning Drain Grates,
// Archard Speed Bumps & Wagar-Barker Tree-Root Sidewalk Heaving!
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
    vec3 col = texture2D(uMap, vUv).rgb * mix(1.18, 0.56, uNight);
    float edge = abs(vUv.x - 0.5) * 2.0;
    float decay = clamp(1.0 - vPci, 0.0, 1.0);
    float stressDecay = clamp(decay * (0.45 + 0.85 * vStress), 0.0, 1.0);

    // 1. Wheel-path mask (twin tracks at u=0.27 and u=0.73)
    float wl = (vUv.x - 0.27) * 7.2, wr = (vUv.x - 0.73) * 7.2;
    float wheel = clamp(exp(-wl * wl) + exp(-wr * wr), 0.0, 1.0);

    // 2. Dark rectangular tar repair patches (ASTM D6433 Patching)
    vec2 pCell = floor(vWPos.xz * 0.14);
    vec2 pF = fract(vWPos.xz * 0.14);
    float pOn = step(1.0 - decay * 0.42, h21(pCell + vec2(3.1, 7.7)));
    float pBox = step(0.16, pF.x) * step(pF.x, 0.84) * step(0.20, pF.y) * step(pF.y, 0.78);
    float patchM = pOn * pBox * (1.0 - vLat);
    col = mix(col, vec3(0.20, 0.21, 0.23) * mix(1.0, 0.65, uNight), patchM * 0.72);

    // 3. Alligator / fatigue cracks strictly inside loaded wheel paths (Paris-Erdogan!)
    float cn1 = abs(vnoise(vWPos.xz * 0.95) - 0.5);
    float cn2 = abs(vnoise(vWPos.xz * 1.9 + vec2(4.3, 9.1)) - 0.5);
    float crackLine = (1.0 - smoothstep(0.015, 0.065, cn1)) * 0.7 + (1.0 - smoothstep(0.015, 0.055, cn2)) * 0.5;
    float crackM = clamp(crackLine, 0.0, 1.0) * smoothstep(0.22, 0.72, stressDecay) * (0.28 + 0.72 * wheel);
    col *= mix(1.0, 0.40, crackM * 0.78);

    // 4. Irregular chipped potholes filled w/ gravel & rainwater!
    vec2 hc = floor(vWPos.xz * 0.22);
    vec2 hf = fract(vWPos.xz * 0.22) - vec2(0.5);
    float hR = h21(hc + vec2(11.3, 2.7));
    float hOn = step(1.0 - stressDecay * 0.46, hR);
    vec2 jitter = (vec2(h21(hc + 1.3), h21(hc + 5.9)) - 0.5) * 0.34;
    float hd = length((hf - jitter) * vec2(1.0, 1.35)) + (vnoise(vWPos.xz * 1.6) - 0.5) * 0.14;
    float potRad = 0.15 + stressDecay * 0.14;
    float potIn = hOn * (1.0 - smoothstep(potRad - 0.03, potRad, hd));
    float potRim = hOn * smoothstep(potRad - 0.03, potRad + 0.01, hd) * (1.0 - smoothstep(potRad + 0.01, potRad + 0.06, hd));
    vec3 gravelCol = mix(vec3(0.46, 0.40, 0.32), vec3(0.52, 0.34, 0.24), vLat) * mix(1.0, 0.48, uNight);
    col = mix(col, col * 1.24 + vec3(0.06), potRim * 0.55);
    col = mix(col, gravelCol * 0.66, potIn * 0.88);

    // 5. Gidigasu (1976) Red Laterite Unpaved Earth + Asphalt Shoulder Bleed
    float grn = vnoise(vWPos.xz * 1.8) * 0.5 + vnoise(vWPos.xz * 0.42) * 0.5;
    vec3 latCol = mix(vec3(0.58, 0.31, 0.18), vec3(0.72, 0.44, 0.26), grn) * mix(1.0, 0.45, uNight);
    latCol *= mix(1.0, 0.68, wheel * 0.65); // compacted dark twin tire ruts!
    col = mix(col, latCol, clamp(vLat * 0.94, 0.0, 0.94));
    float shoulderBleed = smoothstep(0.46, 0.98, edge) * clamp(uDust * 0.45 + decay * 0.52, 0.0, 0.85);
    col = mix(col, latCol * 0.95, shoulderBleed * 0.58);

    // 6. Wet darkening + curb gutter AO + sky-reflecting rainwater puddles & pothole pools!
    col *= mix(1.0, mix(0.70, 0.54, vLat), uWetOpen);
    col *= mix(1.0, 0.78, smoothstep(0.84, 1.0, edge));
    float pn = vnoise(vWPos.xz * 0.085) * 0.65 + vnoise(vWPos.xz * 0.21) * 0.35;
    float pThr = mix(0.76, 0.34, uPuddle);
    float gPud = smoothstep(pThr - 0.14, pThr, pn) * smoothstep(0.28 - uPuddle * 0.20, 0.88, edge);
    float pWater = clamp(max(gPud, potIn * clamp(uPuddle * 1.35, 0.0, 1.0)), 0.0, 1.0);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = 1.0 - max(V.y, 0.0), fr = inv * inv * inv;
    vec3 envRefl = mix(uSkyCol * 0.92, uSunCol, 0.20);
    col = mix(col, mix(col * 0.72, envRefl, 0.34 + fr * 0.54), pWater * (0.36 + 0.54 * uPuddle));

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

// Fast <1ms live attribute updater (drag PCI / Prof slider with ZERO geometry rebuild!)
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
    const pci = clamp(0.16 + prof * 0.80 + pciBias, 0.04, 1.0);
    pciArr[i] = pci;
    // Gidigasu laterite auto-engages on very low professionalism roads!
    latArr[i] = prof < 0.27 ? clamp((0.27 - prof) / 0.14, 0, 1) : (pci < 0.16 ? clamp((0.16 - pci) / 0.12, 0, 0.85) : 0.0);
    strArr[i] = clamp(0.22 + syn * 0.78, 0.1, 1.0);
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

// Builds Manning/HEC-22 drain grates, Archard speed bumps, manholes & Wagar root-heaved slabs!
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

    // Manning/HEC-22 storm-drain curb grates (~55m spacing)
    if (gAcc >= 52 && grates.length < 70) {
      gAcc = 0;
      const side = rnd() < 0.5 ? 1 : -1;
      grates.push([mx + nx * side * (sg.w * 0.44), mz + nz * side * (sg.w * 0.44), ang]);
    }
    // Cast-iron manhole lids along road crown
    if (mAcc >= 42 && manholes.length < 55) {
      mAcc = 0;
      manholes.push([mx + nx * (rnd() - 0.5) * 1.4, mz + nz * (rnd() - 0.5) * 1.4]);
    }
    // Concrete speed bumps w/ scuffed white chevrons on mid-rank urban roads
    if (bAcc >= 68 && sg.w <= 9.2 && prof < 0.78 && len >= 14 && bumps.length < 28) {
      bAcc = 0;
      bumps.push([mx, mz, ang, sg.w * 0.88]);
    }
  }

  // Wagar & Barker (1983) root-heaved concrete slabs beside avenue trees!
  for (const [tx, tz] of autoTrees || []) {
    if (heaves.length >= 65) break;
    const dR = field ? field.sample(field.distRoad, tx, tz) : 99;
    if (dR < 4.5 && rnd() < 0.52) {
      heaves.push([tx + (rnd() - 0.5) * 1.8, tz + (rnd() - 0.5) * 1.8, rnd() * Math.PI, (rnd() - 0.5) * 0.14]);
    }
  }

  if (grates.length) {
    const gg = new THREE.BoxGeometry(0.46, 0.05, 0.92);
    const im = new THREE.InstancedMesh(gg, mats.iron, grates.length);
    grates.forEach(([x, z, a], i) => { dummy.position.set(x, sample(x, z) + 0.25, z); dummy.rotation.set(0, a, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (manholes.length) {
    const mg = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 10);
    const im = new THREE.InstancedMesh(mg, mats.iron, manholes.length);
    manholes.forEach(([x, z], i) => { dummy.position.set(x, sample(x, z) + 0.26, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (bumps.length) {
    const bg = new THREE.CylinderGeometry(0.42, 0.42, 1.0, 7); bg.rotateZ(Math.PI / 2); bg.scale(1, 0.28, 1.0);
    const im = new THREE.InstancedMesh(bg, mats.bump, bumps.length);
    bumps.forEach(([x, z, a, w], i) => { dummy.position.set(x, sample(x, z) + 0.24, z); dummy.rotation.set(0, a, 0); dummy.scale.set(w, 1, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  if (heaves.length) {
    const hg = new THREE.BoxGeometry(1.4, 0.10, 1.2);
    const im = new THREE.InstancedMesh(hg, mats.heave, heaves.length);
    heaves.forEach(([x, z, a, tilt], i) => { dummy.position.set(x, sample(x, z) + 0.36, z); dummy.rotation.set(tilt, a, tilt * 0.7); dummy.scale.set(1,1,1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    group.add(im);
  }
  return group;
}
