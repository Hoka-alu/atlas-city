// MORPHO-ARCH M2: Zero-bloat (<5 KB) Bayesian Regional & Archaeological Priors
// Sources: Nigeria NBS GHS-Panel Wave 5 (2023/24) + Wave 4 + NLSS 2020 + JRC GHS-OBAT R2024A
import { hashStr } from '../../projection.js';

const OSM_COLORS = {
  white: 0xf0ede6, ivory: 0xeee9da, cream: 0xece1cc, beige: 0xdfd0b8, sand: 0xd9c39e,
  tan: 0xc9ab84, ochre: 0xc49558, yellow: 0xe0c46c, gold: 0xcda450, orange: 0xc97b49,
  terracotta: 0xb25c42, red: 0x9c4238, brick: 0x8f4739, maroon: 0x6b2f2d, brown: 0x76553e,
  pink: 0xd8b1aa, salmon: 0xd6967f, grey: 0x9aa0a6, gray: 0x9aa0a6, lightgrey: 0xc8ccd0,
  lightgray: 0xc8ccd0, darkgrey: 0x565c64, darkgray: 0x565c64, silver: 0xbec4ca,
  charcoal: 0x3b4046, black: 0x26292e, blue: 0x567794, lightblue: 0x9eb8cc,
  green: 0x5c7c60, olive: 0x6d744d, slate: 0x5c6773, copper: 0x789282
};

export function parseColorHex(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase().replace(/[\s_-]/g, '');
  if (/^#[0-9a-f]{6}$/.test(s)) return parseInt(s.slice(1), 16);
  if (/^#[0-9a-f]{3}$/.test(s)) return parseInt(s[1]+s[1]+s[2]+s[2]+s[3]+s[3], 16);
  return OSM_COLORS[s] ?? null;
}

const ROOF_MAP = {
  flat:'flat', dome:'flat', round:'flat', onion:'flat', spherical:'flat',
  gabled:'gable', gable:'gable', saltbox:'gable', 'half-hipped':'hip', half_hipped:'hip',
  hipped:'hip', hip:'hip', pyramidal:'hip', pyramid:'hip', mansard:'mansard',
  gambrel:'mansard', skillion:'shed', shed:'shed', sawtooth:'shed'
};

export function normalizeRoofShape(raw) {
  if (!raw) return '';
  return ROOF_MAP[String(raw).trim().toLowerCase()] || '';
}

// Q8: Physical roof height fallback when OSM/Overture omits roof:height
export function inferRoofHeight(shape, area, minSpan, rawRoofH = 0) {
  if (rawRoofH >= 0.6 && rawRoofH <= 18) return rawRoofH;
  if (!shape || shape === 'flat') return 0;
  const span = Math.max(4, Math.min(20, minSpan || Math.sqrt(Math.max(16, area || 100))));
  const pitch = shape === 'shed' ? 0.22 : (shape === 'mansard' ? 0.42 : 0.34);
  return Number(Math.min(6.2, Math.max(1.6, span * 0.5 * pitch + 0.85)).toFixed(2));
}

// Detect Nigeria 6 geopolitical zones + global benchmark city profiles
export function detectRegion(lat, lon) {
  if (lat >= 4.2 && lat <= 13.9 && lon >= 2.6 && lon <= 14.7) {
    if (lat >= 10.6) return lon >= 9.6 ? 'NG_NE' : 'NG_NW';
    if (lat >= 7.8)  return 'NG_NC';
    if (lon < 5.3)   return 'NG_SW';
    if (lat < 5.9 && lon < 8.4) return 'NG_SS';
    return 'NG_SE';
  }
  if (lat >= 36 && lat <= 44 && lon >= -10 && lon <= 4) return 'IBERIA';
  if (lat >= 54 && lat <= 71 && lon >= 4 && lon <= 32)  return 'NORDIC';
  if (lat >= 24 && lat <= 46 && lon >= 122 && lon <= 146) return 'EAST_ASIA';
  return 'INTL';
}

// NBS GHS-Panel Wave 5 (2023/24) wall/roof distributions + regional palettes
const TABLES = {
  NG_SW: { label:'Nigeria SW', wUrban:[0.90,0.06,0.04], wRural:[0.62,0.34,0.04], rMetal:0.84, rConc:0.06, rAsb:0.05, rThatch:0.05, elecU:0.86, elecR:0.48, wPal:[0xefe6d8,0xe6d4be,0xdcc2a6,0xdfe4e8,0xe8d8c2], rPal:[0x9c553b,0x7d4c3b,0x646a70,0x496570] },
  NG_SE: { label:'Nigeria SE', wUrban:[0.89,0.07,0.04], wRural:[0.68,0.28,0.04], rMetal:0.84, rConc:0.06, rAsb:0.05, rThatch:0.05, elecU:0.84, elecR:0.46, wPal:[0xefe5d6,0xe2d3c0,0xd6beaa,0xe5e5df], rPal:[0x8f4c36,0x5f686d,0x436052,0x7c4a38] },
  NG_SS: { label:'Nigeria SS', wUrban:[0.86,0.10,0.04], wRural:[0.58,0.36,0.06], rMetal:0.85, rConc:0.05, rAsb:0.04, rThatch:0.06, elecU:0.82, elecR:0.42, wPal:[0xeee4d6,0xd9cbb8,0xd7c1ac,0xdde2e5], rPal:[0x8e4c38,0x696d70,0x5c473e,0x4c6270] },
  NG_NC: { label:'Nigeria NC', wUrban:[0.78,0.18,0.04], wRural:[0.44,0.52,0.04], rMetal:0.78, rConc:0.06, rAsb:0.04, rThatch:0.12, elecU:0.80, elecR:0.36, wPal:[0xecdfd0,0xdcc4aa,0xd4b292,0xe1dad0], rPal:[0xa4573e,0x6d5041,0x5d646b,0x854a36] },
  NG_NE: { label:'Nigeria NE', wUrban:[0.56,0.40,0.04], wRural:[0.26,0.68,0.06], rMetal:0.68, rConc:0.05, rAsb:0.03, rThatch:0.24, elecU:0.72, elecR:0.24, wPal:[0xdfc7aa,0xd0ab82,0xc59a70,0xe6d8c4], rPal:[0x7e5f49,0x686a6c,0xa07e54,0x8f563e] },
  NG_NW: { label:'Nigeria NW', wUrban:[0.55,0.41,0.04], wRural:[0.24,0.70,0.06], rMetal:0.64, rConc:0.11, rAsb:0.03, rThatch:0.22, elecU:0.74, elecR:0.26, wPal:[0xdfc2a0,0xcf9f74,0xc29368,0xe6d7c0], rPal:[0x846249,0x6b6d70,0x9e7a52,0x8c5640] },
  IBERIA:    { label:'Iberia',    wUrban:[0.92,0.02,0.06], wRural:[0.85,0.05,0.10], rMetal:0.12, rConc:0.18, rAsb:0.0, rThatch:0.0, elecU:0.99, elecR:0.98, wPal:[0xece3d2,0xd8b494,0xcf9f7d,0xcfd2d4,0xe0c88c], rPal:[0xb85e40,0xa85238,0x984a33,0x7e4c3a] },
  NORDIC:    { label:'Nordic',    wUrban:[0.86,0.00,0.14], wRural:[0.35,0.00,0.65], rMetal:0.46, rConc:0.24, rAsb:0.0, rThatch:0.0, elecU:0.99, elecR:0.99, wPal:[0xe4b878,0xc47e5c,0xdcd4c6,0xb85c4a,0xcfd5da], rPal:[0x5e656a,0x8a483b,0x49615a,0x3f4348] },
  EAST_ASIA: { label:'East Asia', wUrban:[0.94,0.00,0.06], wRural:[0.60,0.00,0.40], rMetal:0.24, rConc:0.68, rAsb:0.0, rThatch:0.0, elecU:0.99, elecR:0.98, wPal:[0xd8dce0,0xc5c9ce,0xded8ce,0xb8c0c8,0xe6e2dc], rPal:[0x555b62,0x646a72,0x4c545e,0x767a7e] },
  INTL:      { label:'Intl',      wUrban:[0.88,0.04,0.08], wRural:[0.70,0.12,0.18], rMetal:0.35, rConc:0.40, rAsb:0.0, rThatch:0.0, elecU:0.96, elecR:0.86, wPal:[0xe8e0d4,0xd9cbb8,0xcfd5dc,0xdec7ae], rPal:[0x9c5940,0x62686e,0x785040] }
};

function parseYear(raw) {
  if (!raw) return 0;
  const m = String(raw).match(/(1[5-9]\d{2}|20[0-2]\d)/);
  return m ? parseInt(m[1], 10) : 0;
}

// Unified Bayesian Building Prior Evaluator (Q3, Q4, Q5, Q8, Q9, Q10)
export function inferBuildingPriors(b, { lat = 6.43, lon = 3.42, field = null, minSpan = 10, rng = null }) {
  const reg = detectRegion(lat, lon), T = TABLES[reg];
  const r = rng || (() => ((hashStr(String(b.id || 'x')) % 1000) / 1000));
  const prof = field ? field.sample(field.prof, b.cx, b.cz) : 0.6;
  const syn = field ? field.sample(field.integration, b.cx, b.cz) : 0.45;
  const isUrban = prof > 0.36 || syn > 0.35 || (b.area || 0) > 160;
  const isOffice = (b.height || 0) >= 22 || /office|commercial|hotel|bank|retail/i.test(b.type || '');
  const use = isOffice ? 'non_res' : (/industrial|warehouse|school|hospital|church|mosque|civic/i.test(b.type || '') ? 'non_res' : 'res');

  // Epoch bucket matching GHS-OBAT R2024A (1=<1980, 2=1980-90, 3=1990-00, 4=2000-10, 5=2010-20)
  const yr = parseYear(b.startDate);
  let epoch = yr ? (yr < 1980 ? 1 : yr < 1990 ? 2 : yr < 2000 ? 3 : yr < 2010 ? 4 : 5) : 0;
  if (!epoch) {
    const p = r();
    epoch = reg.startsWith('NG_') ? (prof > 0.68 ? (p < 0.6 ? 5 : 4) : (p < 0.25 ? 2 : p < 0.58 ? 3 : 4)) : (reg === 'IBERIA' || reg === 'NORDIC' ? (p < 0.55 ? 1 : 2) : (p < 0.4 ? 4 : 5));
  }

  // Wall material & color (Observed OSM/Overture wins over regional prior!)
  const wObs = !!(b.wallMat), wcObs = parseColorHex(b.wallColor) !== null;
  let wallMat = (b.wallMat || '').toLowerCase();
  if (!wallMat) {
    if (isOffice) wallMat = 'glass';
    else {
      const wW = isUrban ? T.wUrban : T.wRural, u = r();
      wallMat = u < wW[0] ? (reg.startsWith('NG_') ? 'sandcrete' : 'plaster') : (u < wW[0] + wW[1] ? 'mud' : (reg === 'NORDIC' ? 'wood' : 'stone'));
    }
  }
  const wallColor = parseColorHex(b.wallColor) ?? (isOffice ? 0xdbe5ee : T.wPal[Math.floor(r() * T.wPal.length)]);

  // Roof shape, height, material & color
  const normR = normalizeRoofShape(b.roof);
  let roofShape = normR;
  if (!roofShape) {
    if ((b.height || 0) >= 15 || (b.area || 0) >= 420) roofShape = 'flat';
    else { const u = r(); roofShape = u < 0.50 ? 'hip' : (u < 0.78 ? 'gable' : (u < 0.90 ? 'mansard' : 'shed')); }
  }
  const roofHeight = inferRoofHeight(roofShape, b.area, minSpan, b.roofHeight || 0);
  let roofMat = (b.roofMat || '').toLowerCase();
  if (!roofMat) {
    if (roofShape === 'flat') roofMat = 'concrete';
    else if (reg.startsWith('NG_')) {
      const u = r();
      roofMat = u < T.rMetal ? 'zinc' : (u < T.rMetal + T.rConc ? 'concrete' : (u < T.rMetal + T.rConc + T.rAsb ? 'asbestos' : 'thatch'));
    } else roofMat = (reg === 'IBERIA') ? 'clay_tile' : (reg === 'NORDIC' ? 'zinc' : 'concrete');
  }
  const roofColor = parseColorHex(b.roofColor) ?? (roofShape === 'flat' ? (isOffice ? 0x5c646d : 0x7a746c) : T.rPal[Math.floor(r() * T.rPal.length)]);

  return {
    region: reg, use, epoch, wallMat, wallColor, roofShape, roofHeight, roofMat, roofColor,
    elecAccess: isUrban ? T.elecU : T.elecR,
    compoundBias: reg.startsWith('NG_') ? (isUrban ? 0.35 : 0.48) : 0.10,
    observed: { height: !!b.hasRealH, wallMat: wObs, wallColor: wcObs, roofShape: !!normR, roofMat: !!b.roofMat, roofColor: parseColorHex(b.roofColor) !== null, entrance: (b.entrances?.length || 0) > 0 }
  };
}
