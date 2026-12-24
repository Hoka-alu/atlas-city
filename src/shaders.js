import * as THREE from 'three';

const INT_VERT = `
  attribute vec3 aTangent;
  attribute float aStyle;
  attribute float aLocalH;
  attribute float aProf;
  attribute float aAge;
  attribute float aDamp;
  varying vec3 vWorldPos, vWorldN, vCamRayTS, vColor;
  varying vec2 vUv;
  varying float vStyle, vLocalH, vProf, vAge, vDamp;
  void main() {
    vUv = uv; vColor = color; vStyle = aStyle; vLocalH = aLocalH;
    vProf = aProf; vAge = aAge; vDamp = aDamp;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec3 N = normalize(normal), T = normalize(aTangent);
    vWorldN = N;
    vec3 vv = wp.xyz - cameraPosition;
    vCamRayTS = vec3(dot(vv, T), dot(vv, vec3(0.0, 1.0, 0.0)), dot(vv, N));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const INT_FRAG = `
  precision mediump float;
  uniform sampler2D uWeather;
  uniform vec3 uSunDir, uSunCol, uHemiSky, uHemiGnd, uFogCol;
  uniform float uFogDensity, uNight, uWetShade, uDust, uSolar, uClay;
  varying vec3 vWorldPos, vWorldN, vCamRayTS, vColor;
  varying vec2 vUv;
  varying float vStyle, vLocalH, vProf, vAge, vDamp;

  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

  void main() {
    vec3 N = normalize(vWorldN);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndl = max(dot(N, normalize(uSunDir)), 0.0);
    vec3 lightEnv = mix(uHemiGnd, uHemiSky, N.y * 0.5 + 0.5) * 0.85 + uSunCol * ndl * 0.92;
    float dist = length(cameraPosition - vWorldPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);

    if (uClay > 0.5) { gl_FragColor = vec4(mix(vec3(0.92, 0.90, 0.86) * vColor * lightEnv, uFogCol, fogF), 1.0); return; }

    float st = floor(vStyle + 0.5);
    bool isOffice = (st < 0.5), isRes = (st > 0.5 && st < 1.5);
    bool isStorefront = (vLocalH < 3.85 && vLocalH > 0.50);
    bool isPlinth = (vLocalH <= 0.50);
    vec2 cell = floor(vUv), fv = fract(vUv);

    // 1 single fetch from our pre-baked 512x512 RGB Weathering Atlas!
    // R = Nigerian Sandcrete Blockwork | G = Peeling Plaster | B = Real Gray-Scott Algae/Streaks
    vec3 wTex = texture2D(uWeather, vec2(vUv.x * 0.52, vUv.y * 0.44)).rgb;
    vec3 wallCol = vColor;
    if (uSolar > 0.5) wallCol = mix(vec3(0.95, 0.92, 0.87), vec3(0.76, 0.52, 0.34), step(0.84, fv.y)) * (0.86 + 0.14 * vColor.r);
    else if (isOffice) wallCol = mix(vec3(0.22, 0.30, 0.38), wallCol * 0.58, 0.32);

    // 1. Paquette Peeling Plaster exposing raw gray NIS-87 sandcrete blockwork (live Prof/Age!)
    float rawF = clamp((0.50 - vProf) * 2.15 + (vAge - 0.50) * 0.72, 0.0, 1.15);
    if (uSolar < 0.5 && (!isOffice || vProf < 0.38)) {
      float peelEdge = clamp(0.92 - rawF * 0.88, -0.05, 0.95);
      float peelMask = smoothstep(peelEdge, peelEdge + 0.11, wTex.g);
      float peelLip  = smoothstep(peelEdge - 0.05, peelEdge, wTex.g) * (1.0 - peelMask);
      if (vProf < 0.22) peelMask = max(peelMask, 0.92); // almost raw unfinished blockwork!
      vec3 rawBlk = mix(vec3(0.28, 0.27, 0.26), vec3(0.55, 0.53, 0.49), wTex.r);
      wallCol = mix(wallCol, wallCol * 1.18 + vec3(0.05), peelLip * 0.55);
      wallCol = mix(wallCol, rawBlk, peelMask * 0.94);
    }

    // 2. Pearson Gray-Scott biological algae / tropical mold blotches on damp/aged walls
    float algaeAmt = wTex.b * clamp((1.0 - vProf * 0.75) * (0.28 + vAge * 0.95) * (0.4 + vDamp * 0.9), 0.0, 1.0);
    wallCol = mix(wallCol, vec3(0.19, 0.23, 0.15), algaeAmt * 0.46);

    // 3. Harmattan ochre dust film
    wallCol = mix(wallCol, vec3(0.76, 0.64, 0.48), uDust * 0.24);

    // 4. Hall & Hoff (2002) Sharp Capillary Rising-Damp Front + Chalky White Salt Efflorescence Rim!
    float dampH = (0.55 + 0.95 * vDamp + 0.65 * uWetShade) * (0.82 + 0.36 * wTex.b) * (1.35 - vProf * 0.65);
    float wetFront = 1.0 - smoothstep(dampH - 0.16, dampH + 0.10, vLocalH);
    float saltRim = smoothstep(dampH - 0.06, dampH + 0.06, vLocalH) * (1.0 - smoothstep(dampH + 0.06, dampH + 0.34, vLocalH));
    wallCol *= mix(1.0, 0.58, max(wetFront * (0.55 + 0.45 * uWetShade), uWetShade * 0.28));
    wallCol = mix(wallCol, vec3(0.84, 0.82, 0.78), saltRim * clamp(vAge * 0.85 * (1.0 - vProf * 0.75), 0.0, 0.44));

    if (isPlinth) { gl_FragColor = vec4(mix(vec3(0.25, 0.25, 0.27) * mix(1.0, 0.60, uWetShade) * lightEnv, uFogCol, fogF), 1.0); return; }

    float rnd = hash21(cell + vec2(st * 17.3, isStorefront ? 91.0 : 0.0));
    if (uSolar > 0.5 && !isStorefront && fv.y < 0.14 && mod(cell.y, 2.0) < 0.5) {
      vec3 gCol = vec3(0.20, 0.52, 0.28) * (0.86 + hash21(floor(vUv * 12.0)) * 0.28) * lightEnv;
      gl_FragColor = vec4(mix(gCol, uFogCol, fogF), 1.0); return;
    }

    bool isDoorBay = (isStorefront && hash21(vec2(cell.x, st + 7.1)) < 0.28);
    float fx = isStorefront ? 0.07 : (isOffice ? 0.06 : (isRes ? 0.19 : 0.15));
    float fyBot = isStorefront ? (isDoorBay ? 0.0 : 0.05) : (isOffice ? 0.13 : (isRes ? 0.24 : 0.25));
    float fyTop = isStorefront ? 0.14 : (isOffice ? 0.10 : 0.17);
    bool inWindow = (fv.x > fx && fv.x < 1.0 - fx && fv.y > fyBot && fv.y < 1.0 - fyTop);
    vec3 outCol = wallCol * lightEnv;

    if (!inWindow) {
      // 5. Chew & Tan (2003) Directed Rainwater Runoff Streaks below window sills & parapet eaves!
      float underSill = step(fv.y, fyBot) * step(fx - 0.04, fv.x) * step(fv.x, 1.0 - fx + 0.04);
      float streak = underSill * (1.0 - smoothstep(0.0, fyBot, fyBot - fv.y)) * wTex.b;
      float eaveDrip = smoothstep(0.78, 1.0, fv.y) * wTex.b;
      float grime = clamp((streak + eaveDrip * 0.75) * (0.35 + vAge * 0.90) * (1.15 - vProf * 0.85), 0.0, 0.72);
      outCol *= mix(1.0, 0.56, grime);
      if (fv.y < 0.055) outCol *= 0.80;
      else if (fv.y > fyBot - 0.045 && fv.y <= fyBot && fv.x > fx - 0.03 && fv.x < 1.0 - fx + 0.03) outCol *= 1.14;
      if (fv.x < 0.025 || fv.x > 0.975) outCol *= 0.90;
    } else {
      vec2 wuv = vec2((fv.x - fx) / (1.0 - fx * 2.0), (fv.y - fyBot) / (1.0 - fyBot - fyTop));
      float frame = step(wuv.x, 0.035) + step(0.965, wuv.x) + step(wuv.y, 0.04) + step(0.96, wuv.y);
      float mullion = step(abs(wuv.x - 0.5), isDoorBay ? 0.028 : (isStorefront ? 0.015 : 0.022));
      float pushBar = isDoorBay ? step(abs(wuv.y - 0.42), 0.022) * step(0.18, wuv.x) * step(wuv.x, 0.82) : 0.0;
      // 6. Nigerian Welded Iron Burglar-Proof Window Security Grilles (0 extra triangles!)
      float grille = 0.0;
      if (!isOffice && !isStorefront && vProf < 0.76 && uSolar < 0.5) {
        float gbH = step(0.88, fract(wuv.y * 4.0));
        float gbV = step(0.90, fract(wuv.x * 5.0));
        grille = max(gbH, gbV) * 0.85;
      }
      if (frame > 0.5 || mullion > 0.5 || pushBar > 0.5 || grille > 0.5) {
        outCol = (pushBar > 0.5 ? vec3(0.76, 0.62, 0.42) : (grille > 0.5 ? vec3(0.12, 0.13, 0.15) : (uSolar > 0.5 ? vec3(0.68, 0.48, 0.30) : vec3(0.18, 0.20, 0.24)))) * lightEnv;
      } else {
        vec3 ray = normalize(vCamRayTS); ray.z = min(ray.z, -0.10);
        float rx = ray.x >= 0.0 ? max(ray.x, 0.025) : min(ray.x, -0.025);
        float ry = ray.y >= 0.0 ? max(ray.y, 0.025) : min(ray.y, -0.025);
        float depth = isStorefront ? 0.92 : 0.74;
        float tBack = -depth / ray.z;
        float tSide = ((ray.x > 0.0 ? 1.0 : 0.0) - wuv.x) / rx;
        float tFC = ((ray.y > 0.0 ? 1.0 : 0.0) - wuv.y) / ry;
        float tHit = min(tBack, min(tSide, tFC));
        vec3 hp = vec3(wuv.x, wuv.y, 0.0) + ray * tHit;

        float litChance = isStorefront ? 0.72 : (isOffice ? 0.34 : (uSolar > 0.5 ? 0.40 : 0.28));
        bool lit = (rnd < litChance);
        vec3 roomTone = mix(vec3(0.84, 0.77, 0.67), vec3(0.68, 0.77, 0.84), fract(rnd * 7.3));
        if (isStorefront) roomTone = mix(vec3(0.95, 0.84, 0.68), vec3(0.74, 0.90, 0.95), step(0.5, fract(rnd * 13.7)));
        vec3 lampCol = (isOffice || (uSolar > 0.5 && rnd < 0.18)) ? vec3(0.78, 0.95, 1.0) : vec3(1.0, 0.81, 0.50);

        vec3 iCol = roomTone * 0.55;
        if (tHit == tFC && ray.y > 0.0) {
          iCol = vec3(0.90, 0.88, 0.85) * (lit ? 0.95 : 0.38);
          if (hp.x > 0.28 && hp.x < 0.72 && hp.z > -0.58 && hp.z < -0.22) iCol = lit ? lampCol * 1.42 : vec3(0.45);
        } else if (tHit == tFC && ray.y < 0.0) {
          iCol = vec3(0.34, 0.25, 0.18) * (0.65 + 0.35 * (1.0 + hp.z / depth));
        } else if (tHit == tSide) {
          iCol = roomTone * (lit ? 0.72 : 0.26);
        } else {
          iCol = roomTone * (lit ? 0.92 : 0.30);
          if (hp.y < 0.32 && hp.x > 0.14 && hp.x < 0.86) iCol *= 0.44;
          else if (hp.y > 0.46 && hp.y < 0.74 && hp.x > 0.34 && hp.x < 0.66) iCol *= 0.70;
        }
        if (!isStorefront && fract(rnd * 19.1) > 0.64 && wuv.y > 0.62) iCol = mix(iCol, vec3(0.74, 0.72, 0.67) * lightEnv, 0.65);

        float inv = 1.0 - max(dot(N, V), 0.0), fr = inv * inv * inv;
        vec3 skyRefl = mix(uHemiSky, uSunCol, ndl * 0.40);
        float nightGlow = lit ? clamp(uNight * 1.25 + (isStorefront ? 0.55 : 0.0), 0.0, 1.0) : 0.0;
        float dayLit = lit ? (isStorefront ? 1.0 : 0.68) : 0.34;
        vec3 visInt = mix(iCol * dayLit * mix(0.90, 0.16, uNight), iCol * lampCol * 1.18, nightGlow);
        outCol = mix(visInt, skyRefl, clamp(fr * 0.80 + (isOffice ? 0.24 : 0.13) + uWetShade * 0.12, 0.0, 0.86));
      }
    }
    gl_FragColor = vec4(mix(outCol, uFogCol, fogF), 1.0);
  }
`;

export function createInteriorWallMaterial(wu, weatherTex) {
  return new THREE.ShaderMaterial({
    vertexShader: INT_VERT, fragmentShader: INT_FRAG, vertexColors: true, side: THREE.FrontSide,
    uniforms: {
      uWeather: { value: weatherTex },
      uSunDir: wu.uSunDir, uSunCol: wu.uSunCol, uHemiSky: wu.uHemiSky, uHemiGnd: wu.uHemiGnd,
      uFogCol: wu.uFogCol, uFogDensity: wu.uFogDensity, uNight: wu.uNight,
      uWetShade: wu.uWetShade, uDust: wu.uDust, uSolar: { value: 0 }, uClay: { value: 0 }
    }
  });
}

const ROAD_VERT = `
  varying vec3 vWPos; varying vec2 vUv;
  void main() { vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }
`;
const WATER_FRAG = `
  precision mediump float;
  uniform float uPhaseWater, uFogDensity, uNight; uniform vec3 uSkyCol, uFogCol, uSunCol;
  varying vec3 vWPos; varying vec2 vUv;
  void main() {
    float rip = (sin(vWPos.x*0.18 + uPhaseWater + vWPos.z*0.08) + cos(vWPos.z*0.24 - uPhaseWater*0.8 + vWPos.x*0.09)) * 0.5;
    vec3 deep = mix(vec3(0.14,0.40,0.56), vec3(0.06,0.13,0.24), uNight);
    vec3 shal = mix(vec3(0.26,0.62,0.72), vec3(0.11,0.24,0.38), uNight);
    vec3 base = mix(deep, shal, 0.35 + rip * 0.25);
    vec3 V = normalize(cameraPosition - vWPos);
    float inv = clamp(1.0 - max(V.y + rip * 0.04, 0.0), 0.0, 1.0), fr = inv * inv * inv;
    float r = max(rip, 0.0), r2 = r * r, glint = r2 * r2 * r2 * mix(0.45, 0.16, uNight);
    vec3 col = mix(base, uSkyCol, fr * 0.62) + uSunCol * glint;
    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(col, uFogCol, fogF), 0.94);
  }
`;
export function createWaterMaterial(wu) {
  return new THREE.ShaderMaterial({
    vertexShader: ROAD_VERT, fragmentShader: WATER_FRAG, transparent: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    uniforms: { uPhaseWater: wu.uPhaseWater, uSkyCol: wu.uSkyCol, uSunCol: wu.uSunCol, uFogCol: wu.uFogCol, uFogDensity: wu.uFogDensity, uNight: wu.uNight }
  });
}

const FOLIAGE_VERT = `
  uniform float uPhaseWind, uPhaseWind2, uBaseY; uniform vec2 uWind;
  varying vec2 vUv; varying vec3 vWPos; varying float vH;
  void main() {
    vUv = uv; vec4 lp = vec4(position, 1.0); vH = clamp(max(0.0, position.y - uBaseY) / 3.8, 0.0, 1.0);
    vec4 baseW = vec4(0.0,0.0,0.0,1.0);
    #ifdef USE_INSTANCING
      baseW = instanceMatrix * baseW;
    #endif
    float gust = 0.03 + 0.025 * min(length(uWind), 12.0), ph = baseW.x*0.09 + baseW.z*0.07;
    lp.x += (sin(uPhaseWind+ph)*gust + uWind.x*0.015)*vH; lp.z += (cos(uPhaseWind2+ph)*gust*0.6 + uWind.y*0.015)*vH;
    #ifdef USE_INSTANCING
      lp = instanceMatrix * lp;
    #endif
    vec4 wp = modelMatrix * lp; vWPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const FOLIAGE_FRAG = `
  precision mediump float;
  uniform sampler2D uMap; uniform vec3 uSunCol, uFogCol, uTint; uniform float uFogDensity, uNight, uDust;
  varying vec2 vUv; varying vec3 vWPos; varying float vH;
  void main() {
    vec4 tex = texture2D(uMap, vUv); if (tex.a < 0.42) discard;
    float ao = 0.62 + 0.44 * vH;
    vec3 base = mix(tex.rgb * uTint, vec3(0.62,0.56,0.42), uDust*0.30);
    vec3 lit = base * ao * mix(mix(vec3(0.84,0.87,0.84), uSunCol, 0.46), vec3(0.28,0.36,0.52), uNight);
    float dist = length(cameraPosition - vWPos);
    float fogF = clamp(1.0 - exp(-uFogDensity*uFogDensity*dist*dist), 0.0, 1.0);
    gl_FragColor = vec4(mix(lit, uFogCol, fogF), 1.0);
  }
`;
export function createFoliageMaterial(map, baseY, tint, wu) {
  return new THREE.ShaderMaterial({
    vertexShader: FOLIAGE_VERT, fragmentShader: FOLIAGE_FRAG, side: THREE.DoubleSide,
    uniforms: { uMap:{value:map}, uPhaseWind:wu.uPhaseWind, uPhaseWind2:wu.uPhaseWind2, uWind:wu.uWind, uBaseY:{value:baseY}, uTint:{value:new THREE.Color(tint)}, uSunCol:wu.uSunCol, uFogCol:wu.uFogCol, uFogDensity:wu.uFogDensity, uNight:wu.uNight, uDust:wu.uDust }
  });
}

export function makePalmFrondTex() { const W=256,H=256,c=document.createElement('canvas');c.width=W;c.height=H;const ctx=c.getContext('2d');ctx.clearRect(0,0,W,H);ctx.strokeStyle='#5a7836';ctx.lineWidth=6;ctx.beginPath();ctx.moveTo(W/2,H);ctx.lineTo(W/2,8);ctx.stroke();for(let i=0;i<14;i++){const t=i/13,y=H-14-t*(H-34),span=Math.sin(Math.pow(t,0.68)*Math.PI)*(W*0.46)+12;for(const s of[-1,1]){ctx.fillStyle=t>0.65?'#5d8e3f':(i%2===0?'#3a6d30':'#4a7d37');ctx.beginPath();ctx.moveTo(W/2,y+5);ctx.quadraticCurveTo(W/2+s*span*0.55,y-14,W/2+s*span,y-22-t*6);ctx.quadraticCurveTo(W/2+s*span*0.5,y-2,W/2,y-5);ctx.closePath();ctx.fill();}}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t; }
export function makeLeafClusterTex() { const S=256,c=document.createElement('canvas');c.width=c.height=S;const ctx=c.getContext('2d');ctx.clearRect(0,0,S,S);const sh=['#2c5928','#386d31','#48823c','#5b9647','#6aa34e'];for(let i=0;i<62;i++){const a=i*2.39996,r=Math.sqrt(i/62)*96,x=S/2+Math.cos(a)*r,y=S/2+Math.sin(a)*r,lr=24+(i%4)*5;ctx.save();ctx.translate(x,y);ctx.rotate(a+(i%3)*0.4);ctx.fillStyle=sh[Math.min(4,Math.floor((r/96)*3.5+(i%2)))];ctx.beginPath();ctx.ellipse(0,0,lr*1.15,lr*0.72,0,0,Math.PI*2);ctx.fill();ctx.restore();}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t; }
export function makeRoadTexV2() { const W=256,H=256,c=document.createElement('canvas');c.width=W;c.height=H;const ctx=c.getContext('2d');ctx.fillStyle='#565c66';ctx.fillRect(0,0,W,H);const wt=ctx.createLinearGradient(0,0,W,0);wt.addColorStop(0,'#464b54');wt.addColorStop(0.24,'#606773');wt.addColorStop(0.38,'#505660');wt.addColorStop(0.50,'#585f6a');wt.addColorStop(0.62,'#505660');wt.addColorStop(0.76,'#606773');wt.addColorStop(1,'#464b54');ctx.fillStyle=wt;ctx.fillRect(0,0,W,H);for(let i=0;i<4200;i++){ctx.fillStyle=i%2===0?'rgba(255,255,255,0.028)':'rgba(0,0,0,0.045)';ctx.fillRect((i*157)%W,(i*293)%H,1.5,1.5);}ctx.fillStyle='rgba(242,238,228,0.72)';ctx.fillRect(9,0,5,H);ctx.fillRect(W-14,0,5,H);ctx.fillStyle='rgba(252,216,128,0.92)';ctx.fillRect(W/2-3.5,22,7,88);ctx.fillRect(W/2-3.5,150,7,88);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t; }
export function makeSidewalkTex() { const S=256,c=document.createElement('canvas');c.width=c.height=S;const ctx=c.getContext('2d');ctx.fillStyle='#cfc7ba';ctx.fillRect(0,0,S,S);for(let y=0;y<S;y+=32){const off=(y/32)%2===0?0:32;ctx.strokeStyle='rgba(65,58,50,0.20)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(S,y);ctx.stroke();for(let x=off;x<S;x+=64){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+32);ctx.stroke();ctx.fillStyle=((x+y)%128===0)?'rgba(255,250,242,0.06)':'rgba(0,0,0,0.035)';ctx.fillRect(x+2,y+2,60,28);}}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t; }
export function makeGraniteTex() { const S=256,c=document.createElement('canvas');c.width=c.height=S;const ctx=c.getContext('2d');ctx.fillStyle='#8b857b';ctx.fillRect(0,0,S,S);for(let r=0;r<8;r++){const y=r*32,off=(r%2)*32;for(let x=-32;x<S+32;x+=64){const sh=126+((x*7+r*31)%34);ctx.fillStyle=`rgb(${sh},${sh-4},${sh-10})`;ctx.fillRect(x+off+2,y+2,60,28);}}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t; }
export function makeStripedAwningTex() { const c=document.createElement('canvas');c.width=128;c.height=64;const ctx=c.getContext('2d');for(let x=0;x<128;x+=16){ctx.fillStyle=(x/16)%2===0?'#ffffff':'#cdc6be';ctx.fillRect(x,0,16,64);}ctx.fillStyle='rgba(0,0,0,0.20)';ctx.fillRect(0,56,128,8);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(2,1);return t; }
export function makeRoofTex() { const S=256,c=document.createElement('canvas');c.width=c.height=S;const ctx=c.getContext('2d');ctx.fillStyle='#ddd7ce';ctx.fillRect(0,0,S,S);for(let y=0;y<S;y+=32){ctx.fillStyle='rgba(0,0,0,0.06)';ctx.fillRect(0,y,S,2);ctx.fillStyle='rgba(255,255,255,0.05)';ctx.fillRect(0,y+2,S,2);}for(let i=0;i<3200;i++){ctx.fillStyle=i%2===0?'rgba(0,0,0,0.03)':'rgba(255,255,255,0.03)';ctx.fillRect((i*173)%S,(i*281)%S,2,2);}const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;return t; }
