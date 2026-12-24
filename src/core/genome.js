// Deterministic 24-Byte Object Genome Store + Weibull & Rosin-Rammler Samplers
// Powers zero-bloat variation & click-to-edit live customization for ALL GudEye subsystems!
import { hashStr, mulberry32 } from '../projection.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Weibull (1951) inverse-CDF failure sampler (missing mirrors, dead bulbs, cracked glass!)
export function sampleWeibull(rng, lambda = 1.0, k = 1.8) {
  const u = clamp(rng(), 1e-6, 0.999999);
  return lambda * Math.pow(-Math.log(1 - u), 1 / Math.max(0.2, k));
}

// Rosin & Rammler (1933) crushed aggregate / pebble / chipping size distribution
export function sampleRosinRammler(rng, xc = 0.08, n = 1.6) {
  const u = clamp(rng(), 1e-6, 0.999999);
  return xc * Math.pow(-Math.log(1 - u), 1 / Math.max(0.3, n));
}

const FINISH_TIERS = ['raw_block', 'sandcrete', 'stucco', 'precast', 'glass'];
const ROOF_TIERS   = ['unfinished', 'zinc', 'hip_tile', 'gable_tile', 'parapet'];

export class GenomeStore {
  constructor() {
    this.base = new Map();
    this.overrides = new Map();
  }

  clear() {
    this.base.clear();
  }

  // Synthesize deterministic building DNA driven directly by SpatialField professionalism!
  registerBuilding(meta, field) {
    const seed = hashStr(String(meta.src || meta.id || `${meta.cx}_${meta.cz}`));
    const rng = mulberry32(seed);
    const prof = field ? field.sample(field.prof, meta.cx, meta.cz) : 0.5;
    const svf  = field ? field.sample(field.svf, meta.cx, meta.cz) : 0.7;
    const syn  = field ? field.sample(field.integration, meta.cx, meta.cz) : 0.3;
    const trap = field ? field.sample(field.windTrap, meta.cx, meta.cz) : 0.2;

    const age = clamp(0.15 + (1 - prof) * 0.55 + rng() * 0.38, 0.05, 0.98);
    const maintenance = clamp(prof * 0.85 + rng() * 0.30 - age * 0.25, 0.05, 0.98);
    const isTall = meta.h >= 20;

    let finish = 'stucco';
    if (isTall && prof > 0.55) finish = 'glass';
    else if (prof < 0.28 && rng() < 0.55) finish = 'raw_block';
    else if (prof < 0.52) finish = rng() < 0.55 ? 'sandcrete' : 'stucco';
    else if (prof > 0.76 && rng() < 0.35) finish = 'precast';

    let roofType = 'parapet';
    if (!isTall && meta.area < 360) {
      if (prof < 0.28 && rng() < 0.30) roofType = 'unfinished';
      else if (prof < 0.50) roofType = rng() < 0.65 ? 'zinc' : 'hip_tile';
      else roofType = rng() < 0.60 ? 'hip_tile' : 'gable_tile';
    }

    const dna = {
      id: meta.src,
      seed,
      prof: Number(prof.toFixed(2)),
      svf: Number(svf.toFixed(2)),
      syn: Number(syn.toFixed(2)),
      trap: Number(trap.toFixed(2)),
      age: Number(age.toFixed(2)),
      maintenance: Number(maintenance.toFixed(2)),
      damp: Number(clamp((1 - svf) * 0.45 + (1 - maintenance) * 0.4 + rng() * 0.2, 0.05, 0.98).toFixed(2)),
      finish,
      roofType,
      hasTank: !isTall && prof < 0.78 && rng() < 0.68,
      hasRebar: roofType === 'unfinished' || (!isTall && prof < 0.36 && rng() < 0.32),
      hasGrilles: !isTall && prof < 0.80 && rng() < 0.72,
      hasDish: rng() < (prof > 0.35 ? 0.52 : 0.20),
      hueShift: Number(((rng() - 0.5) * 0.14).toFixed(3))
    };
    this.base.set(meta.src, dna);
    return this.getEffective(meta.src);
  }

  getEffective(id) {
    const b = this.base.get(id);
    if (!b) return null;
    const ov = this.overrides.get(id);
    return ov ? { ...b, ...ov } : b;
  }

  setOverride(id, patch) {
    const prev = this.overrides.get(id) || {};
    this.overrides.set(id, { ...prev, ...patch });
    return this.getEffective(id);
  }

  exportOverrides() {
    return Object.fromEntries(this.overrides.entries());
  }

  importOverrides(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) this.overrides.set(k, v);
  }
}

export { FINISH_TIERS, ROOF_TIERS };
