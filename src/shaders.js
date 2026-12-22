import * as THREE from 'three';

const INT_VERT = `
  attribute vec3 aTangent;
  attribute float aStyle;
  attribute float aLocalH;
  varying vec3 vWorldPos;
  varying vec3 vWorldN;
  varying vec3 vCamRayTS;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vStyle;
  varying float vLocalH;
  void main() {
    vUv = uv; vColor = color; vStyle = aStyle; vLocalH = aLocalH;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec3 N = normalize(normal);
    vec3 T = normalize(aTangent);
    vWorldN = N;
    vec3 viewVec = wp.xyz - cameraPosition;
    vCamRayTS = vec3(dot(viewVec, T), dot(viewVec, vec3(0.0, 1.0, 0.0)), dot(viewVec, N));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const INT_FRAG = `
  precision mediump float;
  uniform vec3 uSunDir, uSunCol, uHemiSky, uHemiGnd, uFogCol;
  uniform float uFogDensity, uNight, uSolar, uClay;
  varying vec3 vWorldPos, vWorldN, vCamRayTS, vColor;
  varying vec2 vUv;
  varying float vStyle, vLocalH;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec3 N = normalize(vWorldN);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = max(dot(N, normalize(uSunDir)), 0.0);
    vec3 hemi = mix(uHemiGnd, uHemiSky, N.y * 0.5 + 0.5);
    vec3 lightEnv = hemi * 0.78 + uSunCol * ndl * 0.80;
    float dist = length(cameraPosition - vWorldPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);

    if (uClay > 0.5) {
      gl_FragColor = vec4(mix(vec3(0.92, 0.90, 0.86) * vColor * lightEnv, uFogCol, fogF), 1.0);
      return;
    }

    float st = floor(vStyle + 0.5);
    bool isOffice = (st < 0.5);
    bool isRes = (st > 0.5 && st < 1.5);
    bool isStorefront = (vLocalH < 3.85 && vLocalH > 0.52);
    bool isPlinth = (vLocalH <= 0.52);

    float grain = (hash21(floor(vWorldPos.xz * 4.5 + vWorldPos.y * 4.5)) - 0.5) * 0.04;
    vec3 wallCol = vColor + grain;
    if (uSolar > 0.5) {
      wallCol = mix(vec3(0.95, 0.92, 0.87), vec3(0.76, 0.52, 0.34), step(0.84, fract(vUv.y))) * (0.86 + 0.14 * vColor.r);
    } else if (isOffice) {
      wallCol = mix(vec3(0.22, 0.30, 0.38), wallCol * 0.58, 0.32);
    }

    if (isPlinth) {
      gl_FragColor = vec4(mix(vec3(0.28, 0.28, 0.30) * lightEnv, uFogCol, fogF), 1.0);
      return;
    }

    vec2 cell = floor(vUv);
    vec2 fv = fract(vUv);
    float rnd = hash21(cell + vec2(st * 17.3, isStorefront ? 91.0 : 0.0));

    if (uSolar > 0.5 && !isStorefront && fv.y < 0.14 && mod(cell.y, 2.0) < 0.5) {
      vec3 gCol = vec3(0.20, 0.52, 0.28) * (0.86 + hash21(floor(vUv * 12.0)) * 0.28) * lightEnv;
      gl_FragColor = vec4(mix(gCol, uFogCol, fogF), 1.0);
      return;
    }

    float fx = isStorefront ? 0.07 : (isOffice ? 0.06 : (isRes ? 0.19 : 0.15));
    float fyBot = isStorefront ? 0.04 : (isOffice ? 0.13 : (isRes ? 0.24 : 0.25));
    float fyTop = isStorefront ? 0.14 : (isOffice ? 0.10 : 0.17);
    bool inWindow = (fv.x > fx && fv.x < 1.0 - fx && fv.y > fyBot && fv.y < 1.0 - fyTop);
    vec3 outCol = wallCol * lightEnv;

    if (!inWindow) {
      if (fv.y < 0.055) outCol *= 0.80;
      else if (fv.y > fyBot - 0.045 && fv.y <= fyBot && fv.x > fx - 0.03 && fv.x < 1.0 - fx + 0.03) outCol *= 1.14;
      if (fv.x < 0.025 || fv.x > 0.975) outCol *= 0.91;
    } else {
      vec2 wuv = vec2((fv.x - fx) / (1.0 - fx * 2.0), (fv.y - fyBot) / (1.0 - fyBot - fyTop));
      float frame = step(wuv.x, 0.035) + step(0.965, wuv.x) + step(wuv.y, 0.04) + step(0.96, wuv.y);
      float mullion = step(abs(wuv.x - 0.5), isStorefront ? 0.015 : 0.022);
      if (frame > 0.5 || mullion > 0.5) {
        outCol = (uSolar > 0.5 ? vec3(0.68, 0.48, 0.30) : vec3(0.18, 0.20, 0.24)) * lightEnv;
      } else {
        vec3 ray = normalize(vCamRayTS);
        ray.z = min(ray.z, -0.08);
        float rx = abs(ray.x) > 0.001 ? ray.x : 0.001;
        float ry = abs(ray.y) > 0.001 ? ray.y : 0.001;
        float depth = isStorefront ? 0.92 : 0.74;
        float tBack = -depth / ray.z;
        float tSide = ((ray.x > 0.0 ? 1.0 : 0.0) - wuv.x) / rx;
        float tFC = ((ray.y > 0.0 ? 1.0 : 0.0) - wuv.y) / ry;
        float tHit = min(tBack, min(tSide, tFC));
        vec3 hp = vec3(wuv.x, wuv.y, 0.0) + ray * tHit;

        float litChance = isStorefront ? 0.68 : (isOffice ? 0.34 : (uSolar > 0.5 ? 0.40 : 0.28));
        bool lit = (rnd < litChance);
        vec3 roomTone = mix(vec3(0.84, 0.77, 0.67), vec3(0.68, 0.77, 0.84), fract(rnd * 7.3));
        if (isStorefront) roomTone = mix(vec3(0.94, 0.83, 0.67), vec3(0.72, 0.90, 0.94), step(0.5, fract(rnd * 13.7)));
        vec3 lampCol = (isOffice || (uSolar > 0.5 && rnd < 0.18)) ? vec3(0.78, 0.95, 1.0) : vec3(1.0, 0.81, 0.50);

        vec3 iCol = roomTone * 0.55;
        if (tHit == tFC && ray.y > 0.0) {
          iCol = vec3(0.89, 0.88, 0.85) * (lit ? 0.95 : 0.38);
          if (hp.x > 0.28 && hp.x < 0.72 && hp.z > -0.58 && hp.z < -0.22) iCol = lit ? lampCol * 1.45 : vec3(0.45);
        } else if (tHit == tFC && ray.y < 0.0) {
          iCol = vec3(0.32, 0.24, 0.18) * (0.65 + 0.35 * (1.0 + hp.z / depth));
        } else if (tHit == tSide) {
          iCol = roomTone * (lit ? 0.70 : 0.26);
        } else {
          iCol = roomTone * (lit ? 0.90 : 0.30);
          if (hp.y < 0.32 && hp.x > 0.14 && hp.x < 0.86) iCol *= 0.44;
          else if (hp.y > 0.46 && hp.y < 0.74 && hp.x > 0.34 && hp.x < 0.66) iCol *= 0.70;
        }
        if (!isStorefront && fract(rnd * 19.1) > 0.64 && wuv.y > 0.62) {
          iCol = mix(iCol, vec3(0.74, 0.72, 0.67) * lightEnv, 0.65);
        }

        float invNV = 1.0 - max(dot(N, V), 0.0);
        float fr = invNV * invNV * invNV;
        vec3 skyRefl = mix(uHemiSky, vec3(1.0, 0.95, 0.86), ndl * 0.48);
        float dayLit = lit ? (isStorefront ? 1.0 : 0.66) : 0.34;
        vec3 visInt = mix(iCol * dayLit * (uNight > 0.5 ? 0.14 : 0.88), iCol * lampCol * 1.18, (lit && uNight > 0.5) ? 0.96 : (lit && isStorefront ? 0.65 : 0.0));
        outCol = mix(visInt, skyRefl, clamp(fr * 0.80 + (isOffice ? 0.24 : 0.13), 0.0, 0.84));
      }
    }
    gl_FragColor = vec4(mix(outCol, uFogCol, fogF), 1.0);
  }
`;

export function createInteriorWallMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: INT_VERT, fragmentShader: INT_FRAG, vertexColors: true, side: THREE.FrontSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-0.5, 0.78, 0.4).normalize() },
      uSunCol: { value: new THREE.Color(0xffe0b0) }, uHemiSky: { value: new THREE.Color(0xfff0d8) },
      uHemiGnd: { value: new THREE.Color(0x8a8278) }, uFogCol: { value: new THREE.Color(0xa6947e) },
      uFogDensity: { value: 0.0014 }, uNight: { value: 0.0 }, uSolar: { value: 0.0 }, uClay: { value: 0.0 }
    }
  });
}

// NEW Phase 7: FP16 Asphalt + Curb Gutter Shadow + Sky-Reflecting Rain Puddles!
const ROAD_VERT = `
  varying vec3 vWPos; varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const ROAD_FRAG = `
  precision mediump float;
  uniform sampler2D uMap;
  uniform vec3 uSkyCol, uFogCol, uSunCol;
  uniform float uFogDensity, uNight;
  varying vec3 vWPos; varying vec2 vUv;
  float h21(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.2); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    vec3 col = texture2D(uMap, vUv).rgb;
    float edge = abs(vUv.x - 0.5) * 2.0; // 0 center, 1 curb edge
    // Subtle dark wet curb gutter AO crease
    col *= mix(1.0, 0.72, smoothstep(0.84, 1.0, edge));
    // Smooth organic rain puddles clinging near outer gutters (ZERO extra geometry!)
    float n = vnoise(vWPos.xz * 0.085) * 0.65 + vnoise(vWPos.xz * 0.21) * 0.35;
    float puddle = smoothstep(0.56, 0.72, n) * smoothstep(0.32, 0.88, edge);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = 1.0 - max(V.y, 0.0);
    float fr = inv * inv * inv;
    vec3 envRefl = mix(uSkyCol * 0.85, uSunCol, 0.18);
    col = mix(col * (uNight > 0.5 ? 0.52 : 0.96), mix(col * 0.45, envRefl, 0.38 + fr * 0.48), puddle * 0.82);
    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 1.0);
  }
`;

export function createAsphaltMaterial(roadTex) {
  return new THREE.ShaderMaterial({
    vertexShader: ROAD_VERT, fragmentShader: ROAD_FRAG,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    uniforms: {
      uMap: { value: roadTex }, uSkyCol: { value: new THREE.Color(0xf2c896) },
      uSunCol: { value: new THREE.Color(0xffe0b0) }, uFogCol: { value: new THREE.Color(0xa6947e) },
      uFogDensity: { value: 0.0014 }, uNight: { value: 0.0 }
    }
  });
}

// NEW Phase 7: FP16 Animated Rippling Waterfront Shader!
const WATER_FRAG = `
  precision mediump float;
  uniform float uTime, uFogDensity, uNight;
  uniform vec3 uSkyCol, uFogCol, uSunCol;
  varying vec3 vWPos; varying vec2 vUv;
  void main() {
    float w1 = sin(vWPos.x * 0.18 + uTime * 1.4 + vWPos.z * 0.08);
    float w2 = cos(vWPos.z * 0.24 - uTime * 1.1 + vWPos.x * 0.09);
    float rip = (w1 + w2) * 0.5;
    vec3 deep = uNight > 0.5 ? vec3(0.06, 0.13, 0.24) : vec3(0.14, 0.38, 0.52);
    vec3 shal = uNight > 0.5 ? vec3(0.10, 0.22, 0.36) : vec3(0.24, 0.58, 0.68);
    vec3 base = mix(deep, shal, 0.35 + rip * 0.25);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = 1.0 - max(V.y + rip * 0.04, 0.0);
    float fr = clamp(inv * inv * inv, 0.0, 1.0);
    float glint = pow(max(rip, 0.0), 6.0) * (uNight > 0.5 ? 0.15 : 0.42);
    vec3 col = mix(base, uSkyCol, fr * 0.62) + uSunCol * glint;
    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 0.92);
  }
`;

export function createWaterMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: ROAD_VERT, fragmentShader: WATER_FRAG, transparent: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    uniforms: {
      uTime: { value: 0 }, uSkyCol: { value: new THREE.Color(0xf2c896) },
      uSunCol: { value: new THREE.Color(0xffe0b0) }, uFogCol: { value: new THREE.Color(0xa6947e) },
      uFogDensity: { value: 0.0014 }, uNight: { value: 0.0 }
    }
  });
}

// Clean smooth asphalt texture (zero polka-dot aliasing!)
export function makeRoadTexV2() {
  const W = 256, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d');
  ctx.fillStyle = '#333840'; ctx.fillRect(0, 0, W, H);
  // Subtle wheel-track wear lanes
  const wt = ctx.createLinearGradient(0, 0, W, 0);
  wt.addColorStop(0.00, '#2a2e35'); wt.addColorStop(0.24, '#3a3f48'); wt.addColorStop(0.36, '#323740');
  wt.addColorStop(0.50, '#363b44'); wt.addColorStop(0.64, '#323740'); wt.addColorStop(0.76, '#3a3f48'); wt.addColorStop(1.00, '#2a2e35');
  ctx.fillStyle = wt; ctx.fillRect(0, 0, W, H);
  // Soft fine asphalt aggregate (low alpha 1px so zero stipple dots!)
  for (let i = 0; i < 4800; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect((i * 157) % W, (i * 293) % H, 1.5, 1.5);
  }
  ctx.fillStyle = 'rgba(240,235,225,0.68)'; ctx.fillRect(9, 0, 5, H); ctx.fillRect(W - 14, 0, 5, H);
  ctx.fillStyle = 'rgba(252,214,124,0.92)'; ctx.fillRect(W / 2 - 3.5, 22, 7, 88); ctx.fillRect(W / 2 - 3.5, 150, 7, 88);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// Concrete running-bond paving slabs for raised 3D sidewalks
export function makeSidewalkTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = '#c8c0b3'; ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) {
    const off = (y / 32) % 2 === 0 ? 0 : 32;
    ctx.strokeStyle = 'rgba(65,58,50,0.22)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(S, y); ctx.stroke();
    for (let x = off; x < S; x += 64) {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke();
      ctx.fillStyle = ((x + y) % 128 === 0) ? 'rgba(255,250,242,0.06)' : 'rgba(0,0,0,0.04)';
      ctx.fillRect(x + 2, y + 2, 60, 28);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// Coursed granite masonry blocks for retaining walls, harbor seawalls & bridge piers
export function makeGraniteTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = '#8b857b'; ctx.fillRect(0, 0, S, S);
  for (let r = 0; r < 8; r++) {
    const y = r * 32, off = (r % 2) * 32;
    for (let x = -32; x < S + 32; x += 64) {
      const sh = 122 + ((x * 7 + r * 31) % 36);
      ctx.fillStyle = `rgb(${sh},${sh - 4},${sh - 10})`;
      ctx.fillRect(x + off + 2, y + 2, 60, 28);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

export function makeStripedAwningTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const ctx = c.getContext('2d');
  for (let x = 0; x < 128; x += 16) { ctx.fillStyle = (x / 16) % 2 === 0 ? '#ffffff' : '#cdc6be'; ctx.fillRect(x, 0, 16, 64); }
  ctx.fillStyle = 'rgba(0,0,0,0.20)'; ctx.fillRect(0, 56, 128, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1); return t;
}

export function makeRoofTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d');
  ctx.fillStyle = '#ddd7ce'; ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) { ctx.fillStyle = 'rgba(0,0,0,0.06)'; ctx.fillRect(0, y, S, 2); ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(0, y + 2, S, 2); }
  for (let i = 0; i < 3200; i++) { ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.03)'; ctx.fillRect((i * 173) % S, (i * 281) % S, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
