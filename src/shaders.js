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
    vUv = uv;
    vColor = color;
    vStyle = aStyle;
    vLocalH = aLocalH;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec3 N = normalize(mat3(modelMatrix) * normal);
    vec3 T = normalize(mat3(modelMatrix) * aTangent);
    vec3 B = vec3(0.0, 1.0, 0.0);
    vWorldN = N;
    vec3 viewVec = wp.xyz - cameraPosition;
    vCamRayTS = vec3(dot(viewVec, T), dot(viewVec, B), dot(viewVec, N));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// Bare-metal FP16 Interior Mapping + Storefronts + Granite Plinth + Solar Terraces + Fog!
const INT_FRAG = `
  precision mediump float;
  uniform vec3 uSunDir;
  uniform vec3 uSunCol;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGnd;
  uniform vec3 uFogCol;
  uniform float uFogDensity;
  uniform float uNight;
  uniform float uSolar;
  uniform float uClay;
  varying vec3 vWorldPos;
  varying vec3 vWorldN;
  varying vec3 vCamRayTS;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vStyle;
  varying float vLocalH;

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
    vec3 lightEnv = hemi * 0.72 + uSunCol * ndl * 0.78;
    float dist = length(cameraPosition - vWorldPos);

    if (uClay > 0.5) {
      vec3 clay = vec3(0.92, 0.90, 0.86) * vColor * lightEnv;
      float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
      gl_FragColor = vec4(mix(clay, uFogCol, clamp(f, 0.0, 1.0)), 1.0);
      return;
    }

    float st = floor(vStyle + 0.5); // 0=Office, 1=Res, 2=Mid
    bool isOffice = (st < 0.5);
    bool isRes = (st > 0.5 && st < 1.5);
    bool isStorefront = (vLocalH < 3.9 && vLocalH > 0.55);
    bool isPlinth = (vLocalH <= 0.55);

    // Subtle procedural stucco/concrete micro-grain
    float grain = (hash21(floor(vWorldPos.xz * 2.5 + vWorldPos.y * 3.0)) - 0.5) * 0.045;
    vec3 wallCol = vColor + grain;
    if (uSolar > 0.5) {
      wallCol = mix(vec3(0.95, 0.92, 0.87), vec3(0.76, 0.52, 0.34), step(0.84, fract(vUv.y))) * (0.85 + 0.15 * vColor.r);
    } else if (isOffice) {
      wallCol = mix(vec3(0.22, 0.28, 0.34), wallCol * 0.55, 0.35);
    }

    // Ground-edge dark granite plinth band
    if (isPlinth) {
      vec3 plCol = vec3(0.26, 0.26, 0.28) * lightEnv;
      float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
      gl_FragColor = vec4(mix(plCol, uFogCol, clamp(f, 0.0, 1.0)), 1.0);
      return;
    }

    vec2 cell = floor(vUv);
    vec2 fv = fract(vUv);
    float rnd = hash21(cell + vec2(st * 17.3, isStorefront ? 91.0 : 0.0));

    // Solarpunk emerald sky-terrace planter band every other floor
    bool isGardenBand = (uSolar > 0.5 && !isStorefront && fv.y < 0.14 && mod(cell.y, 2.0) < 0.5);
    if (isGardenBand) {
      vec3 gCol = vec3(0.20, 0.50, 0.26) * (0.85 + hash21(floor(vUv * 12.0)) * 0.3) * lightEnv;
      float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
      gl_FragColor = vec4(mix(gCol, uFogCol, clamp(f, 0.0, 1.0)), 1.0);
      return;
    }

    // Window aperture margins (wider for office towers & street-level storefronts!)
    float fx = isStorefront ? 0.06 : (isOffice ? 0.07 : (isRes ? 0.20 : 0.16));
    float fyBot = isStorefront ? 0.05 : (isOffice ? 0.14 : (isRes ? 0.24 : 0.26));
    float fyTop = isStorefront ? 0.12 : (isOffice ? 0.10 : 0.18);

    bool inWindow = (fv.x > fx && fv.x < 1.0 - fx && fv.y > fyBot && fv.y < 1.0 - fyTop);
    vec3 outCol = wallCol * lightEnv;

    // Floor cornice drip shadow & sill highlight
    if (!inWindow) {
      if (fv.y < 0.06) outCol *= 0.80;
      else if (fv.y > fyBot - 0.05 && fv.y <= fyBot && fv.x > fx - 0.03 && fv.x < 1.0 - fx + 0.03) outCol *= 1.15;
    } else {
      // Normalized position inside the window pane (0..1)
      vec2 wuv = vec2((fv.x - fx) / (1.0 - fx * 2.0), (fv.y - fyBot) / (1.0 - fyBot - fyTop));
      float frame = step(wuv.x, 0.035) + step(0.965, wuv.x) + step(wuv.y, 0.04) + step(0.96, wuv.y);
      float mullion = step(abs(wuv.x - 0.5), isStorefront ? 0.015 : 0.022);
      if (frame > 0.5 || mullion > 0.5) {
        outCol = (uSolar > 0.5 ? vec3(0.68, 0.48, 0.30) : vec3(0.18, 0.20, 0.23)) * lightEnv;
      } else {
        // INTERIOR MAPPING: Ray-box intersection into furnished 3D room!
        vec3 ray = normalize(vCamRayTS);
        ray.z = min(ray.z, -0.08);
        float rx = abs(ray.x) > 0.001 ? ray.x : 0.001;
        float ry = abs(ray.y) > 0.001 ? ray.y : 0.001;
        float depth = isStorefront ? 0.90 : 0.72;
        float tBack = -depth / ray.z;
        float tSide = ((ray.x > 0.0 ? 1.0 : 0.0) - wuv.x) / rx;
        float tFC = ((ray.y > 0.0 ? 1.0 : 0.0) - wuv.y) / ry;
        float tHit = min(tBack, min(tSide, tFC));
        vec3 hp = vec3(wuv.x, wuv.y, 0.0) + ray * tHit;

        // Per-room interior color & occupancy
        float litChance = isStorefront ? 0.68 : (isOffice ? 0.32 : (uSolar > 0.5 ? 0.38 : 0.26));
        bool lit = (rnd < litChance);
        vec3 roomTone = mix(vec3(0.82, 0.75, 0.65), vec3(0.66, 0.74, 0.80), fract(rnd * 7.3));
        if (isStorefront) roomTone = mix(vec3(0.92, 0.82, 0.66), vec3(0.70, 0.88, 0.92), step(0.5, fract(rnd * 13.7)));
        vec3 lampCol = (isOffice || (uSolar > 0.5 && rnd < 0.18)) ? vec3(0.76, 0.94, 1.0) : vec3(1.0, 0.80, 0.48);

        vec3 iCol = roomTone * 0.52;
        if (tHit == tFC && ray.y > 0.0) {
          // Ceiling + recessed glowing light fixture panel
          iCol = vec3(0.88, 0.87, 0.84) * (lit ? 0.9 : 0.35);
          if (hp.x > 0.28 && hp.x < 0.72 && hp.z > -0.58 && hp.z < -0.22) iCol = lit ? lampCol * 1.45 : vec3(0.45);
        } else if (tHit == tFC && ray.y < 0.0) {
          // Floor (warm timber/carpet darkening toward rear)
          iCol = vec3(0.32, 0.24, 0.18) * (0.65 + 0.35 * (1.0 + hp.z / depth));
        } else if (tHit == tSide) {
          // Shaded side walls (strong instant 3D depth cue!)
          iCol = roomTone * (lit ? 0.68 : 0.22);
        } else {
          // Back wall + subtle furniture band + framed art rectangle
          iCol = roomTone * (lit ? 0.88 : 0.26);
          if (hp.y < 0.32 && hp.x > 0.15 && hp.x < 0.85) iCol *= 0.42;
          else if (hp.y > 0.46 && hp.y < 0.74 && hp.x > 0.34 && hp.x < 0.66) iCol *= 0.68;
        }

        // Upper blinds silhouette on ~35% of windows
        if (!isStorefront && fract(rnd * 19.1) > 0.65 && wuv.y > 0.62) {
          iCol = mix(iCol, vec3(0.72, 0.70, 0.65) * lightEnv, 0.65);
        }

        // Combine room interior with crisp glass Fresnel sky reflection!
        float invNV = 1.0 - max(dot(N, V), 0.0);
        float fr = invNV * invNV * invNV;
        vec3 skyRefl = mix(uHemiSky, vec3(1.0, 0.94, 0.84), ndl * 0.45);
        float dayLit = lit ? (isStorefront ? 1.0 : 0.62) : 0.32;
        vec3 visInterior = mix(iCol * dayLit * (uNight > 0.5 ? 0.12 : 0.85), iCol * lampCol * 1.15, (lit && uNight > 0.5) ? 0.95 : (lit && isStorefront ? 0.65 : 0.0));
        outCol = mix(visInterior, skyRefl, clamp(fr * 0.82 + (isOffice ? 0.22 : 0.12), 0.0, 0.85));
      }
    }

    // Distance atmospheric fog
    float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    gl_FragColor = vec4(mix(outCol, uFogCol, clamp(fogF, 0.0, 1.0)), 1.0);
  }
`;

export function createInteriorWallMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: INT_VERT,
    fragmentShader: INT_FRAG,
    vertexColors: true,
    side: THREE.FrontSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-0.5, 0.78, 0.4).normalize() },
      uSunCol: { value: new THREE.Color(0xffe0b0) },
      uHemiSky: { value: new THREE.Color(0xfff0d8) },
      uHemiGnd: { value: new THREE.Color(0x8a8278) },
      uFogCol: { value: new THREE.Color(0xa6947e) },
      uFogDensity: { value: 0.0012 },
      uNight: { value: 0.0 },
      uSolar: { value: 0.0 },
      uClay: { value: 0.0 }
    }
  });
}

// Crisp Striped Canvas Awning Texture (replaces flat colored awning slabs!)
export function makeStripedAwningTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const ctx = c.getContext('2d');
  for (let x = 0; x < 128; x += 16) {
    ctx.fillStyle = (x / 16) % 2 === 0 ? '#ffffff' : '#d2ccc4';
    ctx.fillRect(x, 0, 16, 64);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(0, 56, 128, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  return t;
}

// Crisp Terracotta / Architectural Concrete Roof Tile Texture
export function makeRoofTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d8d2ca'; ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 16) {
    ctx.fillStyle = 'rgba(0,0,0,0.08)'; ctx.fillRect(0, y, S, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fillRect(0, y + 2, S, 2);
  }
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect((i * 173) % S, (i * 281) % S, 3, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
