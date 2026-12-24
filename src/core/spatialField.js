// Baked 64x64 Urban Intelligence Field (~160 KB RAM, <8ms via AABB-localized stamping!)
// Implements: Hillier-Hanson Space Syntax, Huff Retail Gravity, Kuffer Professionalism,
// Oke Canyon Sky View Factor (SVF), and Bagnold/Shields Wind-Shadow Debris Traps.
import { distToSegment } from '../roads.js';

const RES = 64;
const CELLS = RES * RES;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function pointInPoly(x, z, pts) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) ins = !ins;
  }
  return ins;
}

export class SpatialField {
  constructor(sizeM) {
    this.res = RES;
    this.sizeM = sizeM;
    this.half = sizeM * 0.5;
    this.cellSize = sizeM / RES;

    // Contiguous SoA Float32Arrays (zero GC, ~160 KB total)
    this.distRoad    = new Float32Array(CELLS);
    this.distWall    = new Float32Array(CELLS);
    this.slope       = new Float32Array(CELLS);
    this.svf         = new Float32Array(CELLS);
    this.integration = new Float32Array(CELLS);
    this.retailProb  = new Float32Array(CELLS);
    this.prof        = new Float32Array(CELLS);
    this.windTrap    = new Float32Array(CELLS);
    this.mask        = new Uint8Array(CELLS); // bit0=road, bit1=park, bit2=water, bit3=building
    this.profBias    = 0.0;

    this.distRoad.fill(99);
    this.distWall.fill(99);
    this.svf.fill(1.0);
    this.prof.fill(0.5);
  }

  _toGrid(v) { return clamp(Math.floor(((v + this.half) / this.sizeM) * RES), 0, RES - 1); }
  _wx(gx) { return -this.half + (gx + 0.5) * this.cellSize; }
  _wz(gz) { return -this.half + (gz + 0.5) * this.cellSize; }

  bake({ buildings = [], roads = [], parks = [], waters = [], places = [], sample, windX = 0.7, windZ = -0.7 }) {
    const cs = this.cellSize;
    const wl = Math.hypot(windX, windZ) || 1;
    const wxN = windX / wl, wzN = windZ / wl;

    // 1. Terrain slope (central difference)
    for (let gz = 0; gz < RES; gz++) {
      const z = this._wz(gz);
      for (let gx = 0; gx < RES; gx++) {
        const x = this._wx(gx);
        const dx = (sample(x + cs, z) - sample(x - cs, z)) / (2 * cs);
        const dz = (sample(x, z + cs) - sample(x, z - cs)) / (2 * cs);
        this.slope[gz * RES + gx] = Math.min(1.5, Math.hypot(dx, dz));
      }
    }

    // 2. Space Syntax local integration proxy: road width + intersection degree propagation
    const nodeDeg = new Map();
    for (const r of roads) {
      if (!r.pts || r.pts.length < 2 || r.steps) continue;
      for (const endIdx of [0, r.pts.length - 1]) {
        const p = r.pts[endIdx];
        const k = `${Math.round(p[0] / 8)},${Math.round(p[1] / 8)}`;
        nodeDeg.set(k, (nodeDeg.get(k) || 0) + 1);
      }
    }

    // Stamp road distances & Space Syntax integration inside tight segment AABBs
    const roadPad = 24;
    for (const r of roads) {
      if (!r.pts || r.pts.length < 2 || r.steps) continue;
      const rw = r.width || 5.0;
      const k0 = `${Math.round(r.pts[0][0] / 8)},${Math.round(r.pts[0][1] / 8)}`;
      const k1 = `${Math.round(r.pts[r.pts.length - 1][0] / 8)},${Math.round(r.pts[r.pts.length - 1][1] / 8)}`;
      const deg = ((nodeDeg.get(k0) || 1) + (nodeDeg.get(k1) || 1)) * 0.5;
      const synScore = clamp((rw / 13) * 0.58 + (deg / 5) * 0.42, 0.08, 1.0);

      for (let s = 0; s < r.pts.length - 1; s++) {
        const a = r.pts[s], b = r.pts[s + 1];
        const minX = this._toGrid(Math.min(a[0], b[0]) - roadPad);
        const maxX = this._toGrid(Math.max(a[0], b[0]) + roadPad);
        const minZ = this._toGrid(Math.min(a[1], b[1]) - roadPad);
        const maxZ = this._toGrid(Math.max(a[1], b[1]) + roadPad);
        for (let gz = minZ; gz <= maxZ; gz++) {
          const z = this._wz(gz);
          for (let gx = minX; gx <= maxX; gx++) {
            const x = this._wx(gx), i = gz * RES + gx;
            const d = distToSegment(x, z, a, b);
            const edgeD = Math.max(0, d - rw * 0.5);
            if (edgeD < this.distRoad[i]) this.distRoad[i] = edgeD;
            if (edgeD < 1.2 && rw >= 3.5) this.mask[i] |= 1;
            const decay = synScore * Math.exp(-edgeD / 18);
            if (decay > this.integration[i]) this.integration[i] = decay;
          }
        }
      }
    }

    // 3. Parks & water masks
    const stampPoly = (list, bit) => {
      for (const it of list) {
        if (!it.pts || it.pts.length < 3 || (bit === 4 && !it.closed)) continue;
        let loX = Infinity, hiX = -Infinity, loZ = Infinity, hiZ = -Infinity;
        for (const [x, z] of it.pts) { if (x < loX) loX = x; if (x > hiX) hiX = x; if (z < loZ) loZ = z; if (z > hiZ) hiZ = z; }
        for (let gz = this._toGrid(loZ); gz <= this._toGrid(hiZ); gz++) {
          const z = this._wz(gz);
          for (let gx = this._toGrid(loX); gx <= this._toGrid(hiX); gx++) {
            if (pointInPoly(this._wx(gx), z, it.pts)) this.mask[gz * RES + gx] |= bit;
          }
        }
      }
    };
    stampPoly(parks, 2);
    stampPoly(waters, 4);

    // 4. Buildings: wall distance, Oke SVF octant occlusion, & Kuffer Professionalism!
    const octMax = new Float32Array(CELLS * 8); // max sin(elev) in 8 compass directions
    const profSum = new Float32Array(CELLS);
    const profWt = new Float32Array(CELLS);

    for (const b of buildings) {
      if (!b.pts || b.pts.length < 3) continue;
      let cx = 0, cz = 0, loX = Infinity, hiX = -Infinity, loZ = Infinity, hiZ = -Infinity;
      for (const [x, z] of b.pts) {
        cx += x; cz += z;
        if (x < loX) loX = x; if (x > hiX) hiX = x;
        if (z < loZ) loZ = z; if (z > hiZ) hiZ = z;
      }
      cx /= b.pts.length; cz /= b.pts.length;
      const bw = Math.max(1, hiX - loX), bd = Math.max(1, hiZ - loZ);
      const area = b.area || bw * bd * 0.85;
      const h = b.height || 8;
      const reg = clamp(area / (bw * bd), 0.25, 1.0);
      const rad = Math.hypot(bw, bd) * 0.5;

      // Kuffer et al. (2016) inverted informal-settlement morphology score
      const bProf = clamp(
        0.18 +
        clamp((h - 5) / 28, 0, 0.34) +
        clamp((area - 60) / 380, 0, 0.26) +
        (reg - 0.55) * 0.36 +
        (b.source === 'osm' ? 0.08 : 0) -
        (b.src === 'Infill' ? 0.14 : 0),
        0.05, 0.98
      );

      // Building footprint mask & wall distance
      const mLoX = this._toGrid(loX - 10), mHiX = this._toGrid(hiX + 10);
      const mLoZ = this._toGrid(loZ - 10), mHiZ = this._toGrid(hiZ + 10);
      for (let gz = mLoZ; gz <= mHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = mLoX; gx <= mHiX; gx++) {
          const x = this._wx(gx), i = gz * RES + gx;
          if (pointInPoly(x, z, b.pts)) {
            this.mask[i] |= 8;
            this.distWall[i] = 0;
          } else {
            const boxD = Math.hypot(Math.max(0, loX - x, x - hiX), Math.max(0, loZ - z, z - hiZ));
            if (boxD < this.distWall[i]) this.distWall[i] = boxD;
          }
        }
      }

      // Stamp SVF occlusion + Kuffer professionalism radius (34m neighborhood)
      const sLoX = this._toGrid(cx - 34), sHiX = this._toGrid(cx + 34);
      const sLoZ = this._toGrid(cz - 34), sHiZ = this._toGrid(cz + 34);
      for (let gz = sLoZ; gz <= sHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = sLoX; gx <= sHiX; gx++) {
          const x = this._wx(gx), i = gz * RES + gx;
          const d = Math.hypot(cx - x, cz - z);
          if (d > 34) continue;
          const w = 1 / (d + 8);
          profSum[i] += bProf * w;
          profWt[i] += w;
          const gap = Math.max(3.5, d - rad * 0.75);
          const sinElev = h / Math.hypot(h, gap);
          const oct = ((Math.floor((Math.atan2(cz - z, cx - x) + Math.PI) / (Math.PI * 0.25))) & 7);
          const oi = i * 8 + oct;
          if (sinElev > octMax[oi]) octMax[oi] = sinElev;
        }
      }
    }

    // 5. Huff (1963) retail gravity combining Space Syntax spine + real Overture POIs!
    for (const pl of places) {
      const pLoX = this._toGrid(pl.x - 42), pHiX = this._toGrid(pl.x + 42);
      const pLoZ = this._toGrid(pl.z - 42), pHiZ = this._toGrid(pl.z + 42);
      for (let gz = pLoZ; gz <= pHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = pLoX; gx <= pHiX; gx++) {
          const d = Math.hypot(this._wx(gx) - pl.x, z - pl.z);
          if (d <= 42) this.retailProb[gz * RES + gx] += 0.36 / Math.pow(1 + d / 12, 1.6);
        }
      }
    }

    // 6. Finalize SVF, Professionalism, Retail, & Bagnold/Shields Wind-Shadow Debris Trap Score
    for (let i = 0; i < CELLS; i++) {
      let occ = 0;
      const base = i * 8;
      for (let o = 0; o < 8; o++) occ += octMax[base + o];
      this.svf[i] = clamp(1.0 - (occ / 8) * 0.88, 0.14, 1.0);

      const syn = this.integration[i];
      const baseProf = profWt[i] > 0 ? (profSum[i] / profWt[i]) : 0.38;
      const roadBonus = syn > 0.65 ? 0.12 : (syn < 0.25 ? -0.06 : 0);
      this.prof[i] = clamp(baseProf + roadBonus - Math.min(0.16, this.slope[i] * 0.35), 0.05, 0.98);
      this.retailProb[i] = clamp(this.retailProb[i] + syn * 0.45, 0, 1.0);

      // Bagnold wind-trap: debris piles in curb lips (0..2.8m), wall corners (0..3.2m), & leeward retail zones!
      const curbAff = Math.exp(-Math.pow(this.distRoad[i] - 0.8, 2) / 5.2);
      const wallAff = Math.exp(-Math.pow(this.distWall[i] - 1.0, 2) / 6.5);
      const canyonCalm = 1.0 - this.svf[i] * 0.45;
      const clutterBoost = (1.15 - this.prof[i] * 0.65) * (0.55 + this.retailProb[i] * 0.85);
      const gx = i % RES, gz = (i / RES) | 0;
      const leeBoost = 0.85 + 0.3 * clamp(Math.sin((gx * wxN + gz * wzN) * 0.35), 0, 1);
      const isWater = (this.mask[i] & 4) !== 0;
      this.windTrap[i] = isWater ? 0 : clamp(Math.max(curbAff, wallAff) * canyonCalm * clutterBoost * leeBoost, 0, 1.0);
    }
    return this;
  }

  // O(1) bilinear lookup for any GudEye subsystem
  sample(channelArr, x, z) {
    const fx = clamp((x + this.half) / this.sizeM, 0, 0.9999) * (RES - 1);
    const fz = clamp((z + this.half) / this.sizeM, 0, 0.9999) * (RES - 1);
    const x0 = Math.floor(fx), z0 = Math.floor(fz), x1 = Math.min(RES - 1, x0 + 1), z1 = Math.min(RES - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    const v = (channelArr[z0 * RES + x0] * (1 - tx) + channelArr[z0 * RES + x1] * tx) * (1 - tz)
            + (channelArr[z1 * RES + x0] * (1 - tx) + channelArr[z1 * RES + x1] * tx) * tz;
    return channelArr === this.prof ? clamp(v + this.profBias, 0, 1) : v;
  }

  // Crisp 64x64 heatmap visualizer ('prof' | 'spine' | 'svf' | 'trap' | 'retail')
  paintDebugCanvas(canvas, mode) {
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(RES, RES), d = img.data;
    for (let i = 0; i < CELLS; i++) {
      let r = 0, g = 0, b = 0, a = 155;
      if (mode === 'prof') {
        const v = clamp(this.prof[i] + this.profBias, 0, 1); // red=informal, amber=mid, green/cyan=formal
        r = v < 0.5 ? 235 : (1 - (v - 0.5) * 2) * 235;
        g = v < 0.5 ? v * 2 * 210 : 210 + (v - 0.5) * 45;
        b = v > 0.6 ? (v - 0.6) * 2.5 * 220 : 40;
      } else if (mode === 'spine') {
        const v = this.integration[i]; // deep purple -> cyan -> white
        r = v < 0.5 ? 60 + v * 60 : 90 + (v - 0.5) * 320;
        g = v * 245; b = 120 + v * 135; a = 60 + v * 165;
      } else if (mode === 'svf') {
        const v = this.svf[i]; // dark canyon -> bright open sky
        r = 35 + v * 205; g = 55 + v * 190; b = 95 + v * 155;
      } else if (mode === 'trap') {
        const v = this.windTrap[i]; // transparent -> amber -> blazing red-orange
        r = 255; g = (1 - v * 0.65) * 210; b = 45; a = v < 0.08 ? 0 : (55 + v * 185);
      } else if (mode === 'retail') {
        const v = this.retailProb[i]; // dark -> magenta -> gold
        r = 90 + v * 165; g = v * 215; b = 160 * (1 - v * 0.5); a = 45 + v * 175;
      }
      const k = i * 4;
      d[k] = clamp(r, 0, 255) | 0; d[k + 1] = clamp(g, 0, 255) | 0; d[k + 2] = clamp(b, 0, 255) | 0; d[k + 3] = clamp(a, 0, 255) | 0;
    }
    ctx.putImageData(img, 0, 0);
  }
}
