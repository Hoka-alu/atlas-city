// NREL-inspired Solar Position + Seasonal Turbidity + Hillaire-style 192x64 Sky-View LUT
// Pure sans-IO math module (canvas optional for sky texture baking)

export const SEASONS = {
  dry:       { label: 'Dry',       turbidity: 2.8, dust: 0.14, baseTemp: 29.5, tempAmp: 5.5, baseHum: 0.56, windX:  0.62, windZ: -0.78, windBase: 3.4 },
  harmattan: { label: 'Harmattan', turbidity: 6.2, dust: 0.86, baseTemp: 26.2, tempAmp: 7.4, baseHum: 0.24, windX: -0.72, windZ:  0.69, windBase: 5.6 },
  rainy:     { label: 'Rainy',     turbidity: 4.6, dust: 0.04, baseTemp: 25.5, tempAmp: 3.2, baseHum: 0.88, windX:  0.71, windZ: -0.70, windBase: 6.8 }
};

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

function lerpRGB(a, b, t, out) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

// Accurate (~0.2 deg) solar vector in local world space (+X East, +Y Up, -Z North)
export function computeSolarPosition(latDeg, lonDeg, hourLocal, dayOfYear, outDir) {
  const lat = clamp(latDeg, -89, 89) * DEG;
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hourLocal - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);

  const tzOffset = Math.round(lonDeg / 15);
  const solarMins = hourLocal * 60 + eqTime + 4 * lonDeg - 60 * tzOffset;
  const ha = ((solarMins / 4) - 180) * DEG;

  const sinEl = clamp(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha), -1, 1);
  const el = Math.asin(sinEl);
  const cosEl = Math.max(0.0001, Math.cos(el));

  // Local ENU direction: East (+X), Up (+Y), North (-Z)
  const east = -Math.cos(decl) * Math.sin(ha);
  const north = Math.sin(decl) * Math.cos(lat) - Math.cos(decl) * Math.sin(lat) * Math.cos(ha);
  outDir[0] = east;
  outDir[1] = sinEl;
  outDir[2] = -north;
  const len = Math.hypot(outDir[0], outDir[1], outDir[2]) || 1;
  outDir[0] /= len; outDir[1] /= len; outDir[2] /= len;
  return { elDeg: el / DEG, sinEl, cosEl, decl };
}

// Unified atmosphere lighting + fog evaluation (RDR2-style single source of truth!)
export function evaluateAtmosphere(state, out) {
  const s = SEASONS[state.season] || SEASONS.dry;
  const solar = computeSolarPosition(state.lat, state.lon, state.timeOfDay, state.dayOfYear, out.sunDir);
  const sinEl = solar.sinEl;
  const rain = clamp(state.rain, 0, 1);
  const harm = state.season === 'harmattan' ? 1 : 0;

  // Smooth twilight transitions (no harsh Day->Night snap!)
  const dayF = clamp((sinEl + 0.14) / 0.34, 0, 1);
  const goldenF = clamp(1 - Math.abs(sinEl - 0.11) / 0.25, 0, 1) * clamp((sinEl + 0.18) / 0.18, 0, 1);
  const nightF = 1 - clamp((sinEl + 0.20) / 0.28, 0, 1);

  // Light direction uses moon gently once sun sets
  if (sinEl < -0.06) {
    out.lightDir[0] = -out.sunDir[0];
    out.lightDir[1] = Math.max(0.28, -out.sunDir[1]);
    out.lightDir[2] = -out.sunDir[2];
  } else {
    out.lightDir[0] = out.sunDir[0];
    out.lightDir[1] = Math.max(0.18, out.sunDir[1]);
    out.lightDir[2] = out.sunDir[2];
  }
  const ll = Math.hypot(out.lightDir[0], out.lightDir[1], out.lightDir[2]) || 1;
  out.lightDir[0] /= ll; out.lightDir[1] /= ll; out.lightDir[2] /= ll;

  // Palettes (linear-friendly 0..1 RGB)
  const zDay = harm ? [0.56, 0.57, 0.53] : [0.24, 0.48, 0.78];
  const hDay = harm ? [0.85, 0.74, 0.58] : [0.75, 0.85, 0.94];
  const zGld = harm ? [0.52, 0.42, 0.34] : [0.24, 0.36, 0.50];
  const hGld = harm ? [0.92, 0.68, 0.44] : [0.96, 0.74, 0.50];
  const zNgt = [0.035, 0.068, 0.155];
  const hNgt = [0.105, 0.145, 0.245];

  lerpRGB(zNgt, zDay, dayF, out.zenith);
  lerpRGB(out.zenith, zGld, goldenF * 0.78, out.zenith);
  lerpRGB(hNgt, hDay, dayF, out.horizon);
  lerpRGB(out.horizon, hGld, goldenF * 0.88, out.horizon);

  // Overcast rain cloud desaturation & darkening
  if (rain > 0.01) {
    const ovZ = [0.22, 0.25, 0.29], ovH = [0.42, 0.45, 0.48];
    const rc = rain * (0.45 + 0.55 * dayF);
    lerpRGB(out.zenith, ovZ, rc * 0.78, out.zenith);
    lerpRGB(out.horizon, ovH, rc * 0.72, out.horizon);
  }

  // Sun/moon light color & intensity
  const sunDay = harm ? [1.0, 0.88, 0.72] : [1.0, 0.98, 0.94];
  const sunGld = [1.0, 0.74, 0.44];
  const moonCol = [0.52, 0.68, 0.96];
  lerpRGB(moonCol, sunDay, dayF, out.sunCol);
  lerpRGB(out.sunCol, sunGld, goldenF * 0.82, out.sunCol);
  out.sunIntensity = lerp(0.88, harm ? 1.55 : 1.72, dayF) * (1 - rain * 0.46);

  // Hemisphere sky + ground bounce derived directly from horizon/zenith
  lerpRGB(out.zenith, out.horizon, 0.42, out.hemiSky);
  out.hemiGnd[0] = out.horizon[0] * (harm ? 0.62 : 0.52);
  out.hemiGnd[1] = out.horizon[1] * (harm ? 0.56 : 0.50);
  out.hemiGnd[2] = out.horizon[2] * 0.46;
  out.hemiIntensity = lerp(0.82, 1.22, dayF) * (1 - rain * 0.14);

  // Fog matches lower horizon seamlessly (plus Harmattan/rain thickening!)
  lerpRGB(out.horizon, out.hemiGnd, 0.16, out.fogCol);
  out.fogDensity = 0.00125 + harm * 0.00085 + rain * 0.00105 + nightF * 0.00035;

  // Horizon skirt disc matches fog/ground blend
  lerpRGB(out.fogCol, out.hemiGnd, 0.45, out.groundHorCol);

  out.elDeg = solar.elDeg;
  out.dayFactor = dayF;
  out.goldenFactor = goldenF;
  out.nightFactor = nightF;
  out.turbidity = s.turbidity + rain * 1.4;
  return out;
}

// Hillaire-inspired 192x64 equirectangular Sky-View LUT baked on CPU only when sun shifts > 0.6 deg!
export function bakeSkyViewLUT(canvas, atmo) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H), d = img.data;
  const sdx = atmo.sunDir[0], sdy = atmo.sunDir[1], sdz = atmo.sunDir[2];
  const day = atmo.dayFactor, gld = atmo.goldenFactor;
  const z = atmo.zenith, h = atmo.horizon, g = atmo.groundHorCol;
  const miePow = 6 + (1 - clamp(atmo.turbidity / 8, 0, 1)) * 18;

  for (let py = 0; py < H; py++) {
    const v = py / (H - 1);
    const phi = (0.5 - v) * Math.PI; // +pi/2 zenith .. -pi/2 nadir
    const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
    const upT = sinPhi >= 0 ? Math.pow(sinPhi, 0.56) : Math.min(1, -sinPhi * 2.4);

    for (let px = 0; px < W; px++) {
      const theta = (px / W) * Math.PI * 2;
      const dx = Math.sin(theta) * cosPhi, dy = sinPhi, dz = Math.cos(theta) * cosPhi;

      let r, gr, b;
      if (sinPhi >= 0) {
        r = h[0] + (z[0] - h[0]) * upT;
        gr = h[1] + (z[1] - h[1]) * upT;
        b = h[2] + (z[2] - h[2]) * upT;
        // Solar Mie aureole + crisp soft sun disc
        if (sdy > -0.15) {
          const dot = Math.max(0, dx * sdx + dy * sdy + dz * sdz);
          const aureole = Math.pow(dot, miePow) * (0.28 + gld * 0.42) * clamp((sdy + 0.14) / 0.2, 0, 1);
          const disc = dot > 0.9990 ? 0.85 * day : 0;
          r += (1.0 * aureole + disc);
          gr += ((0.76 + 0.20 * day) * aureole + disc * 0.95);
          b += ((0.44 + 0.40 * day) * aureole + disc * 0.84);
        }
        // Subtle night stars above horizon
        if (atmo.nightFactor > 0.45 && sinPhi > 0.14) {
          const sh = Math.sin(px * 127.1 + py * 311.7) * 43758.5453;
          const st = sh - Math.floor(sh);
          if (st > 0.9965) {
            const sb = (st - 0.9965) / 0.0035 * atmo.nightFactor * 0.75;
            r += sb; gr += sb * 0.98; b += sb * 1.05;
          }
        }
      } else {
        r = h[0] + (g[0] - h[0]) * upT;
        gr = h[1] + (g[1] - h[1]) * upT;
        b = h[2] + (g[2] - h[2]) * upT;
      }

      const i = (py * W + px) * 4;
      d[i] = clamp(r * 255, 0, 255) | 0;
      d[i + 1] = clamp(gr * 255, 0, 255) | 0;
      d[i + 2] = clamp(b * 255, 0, 255) | 0;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
