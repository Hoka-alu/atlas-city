// Baked 64x64 Urban Intelligence Field (~160 KB RAM) + Q68 Teschner 16x16 Flat Uniform Spatial Hash
// + Exact Scanline Polygon Rasterizer (fixes 2413ms giant-lagoon spike -> ~40-90ms!)
import { distToSegment } from '../roads.js';

const RES = 64, CELLS = RES * RES, HRES = 16, HCELLS = HRES * HRES;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class SpatialField {
  constructor(sizeM) {
    this.res = RES; this.sizeM = sizeM; this.half = sizeM * 0.5; this.cellSize = sizeM / RES;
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

    // Flat zero-GC 16x16 uniform spatial hash for buildings (CSR linked lists!)
    this._bHead = new Int32Array(HCELLS).fill(-1);
    this._bNext = new Int32Array(0);
    this._bData = new Int32Array(0);
    this._seen = new Uint32Array(0);
    this._stamp = 1;
    this.buildingCount = 0;

    this.distRoad.fill(99); this.distWall.fill(99); this.svf.fill(1.0); this.prof.fill(0.5);
  }

  _toGrid(v) { return clamp(Math.floor(((v + this.half) / this.sizeM) * RES), 0, RES - 1); }
  _toHash(v) { return clamp(Math.floor(((v + this.half) / this.sizeM) * HRES), 0, HRES - 1); }
  _wx(gx) { return -this.half + (gx + 0.5) * this.cellSize; }
  _wz(gz) { return -this.half + (gz + 0.5) * this.cellSize; }

  // Exact scanline polygon filler (58x faster than brute-force pointInPoly on giant lagoons!)
  _stampPolyScanline(pts, bit, setZeroWall = false) {
    const n = pts?.length || 0; if (n < 3) return;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) { const z = pts[i][1]; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    if (maxZ < -this.half || minZ > this.half) return;
    const g0 = this._toGrid(minZ), g1 = this._toGrid(maxZ);
    const edges = [];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const zi = pts[i][1], zj = pts[j][1];
      if ((zi < -this.half && zj < -this.half) || (zi > this.half && zj > this.half) || zi === zj) continue;
      edges.push(pts[i][0], zi, pts[j][0], zj);
    }
    const xs = [];
    for (let gz = g0; gz <= g1; gz++) {
      const z = this._wz(gz); xs.length = 0;
      for (let e = 0; e < edges.length; e += 4) {
        const zi = edges[e + 1], zj = edges[e + 3];
        if ((zi > z) !== (zj > z)) xs.push(edges[e] + (z - zi) * (edges[e + 2] - edges[e]) / (zj - zi));
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      const row = gz * RES;
      for (let k = 0; k < xs.length - 1; k += 2) {
        const gx0 = Math.max(0, Math.ceil((xs[k] + this.half) / this.cellSize - 0.5));
        const gx1 = Math.min(RES - 1, Math.floor((xs[k + 1] + this.half) / this.cellSize - 0.5));
        for (let gx = gx0; gx <= gx1; gx++) {
          const i = row + gx; this.mask[i] |= bit;
          if (setZeroWall) this.distWall[i] = 0;
        }
      }
    }
  }

  _buildBuildingHash(boxes) {
    this._bHead.fill(-1); this.buildingCount = boxes.length;
    const nextBuf = [], dataBuf = [];
    for (let idx = 0; idx < boxes.length; idx++) {
      const b = boxes[idx];
      const gx0 = this._toHash(b.loX), gx1 = this._toHash(b.hiX);
      const gz0 = this._toHash(b.loZ), gz1 = this._toHash(b.hiZ);
      for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
        const cell = gz * HRES + gx;
        dataBuf.push(idx); nextBuf.push(this._bHead[cell]); this._bHead[cell] = dataBuf.length - 1;
      }
    }
    this._bNext = Int32Array.from(nextBuf);
    this._bData = Int32Array.from(dataBuf);
    this._seen = new Uint32Array(boxes.length);
  }

  // O(local cells) zero-GC building query ready for M3/M4/G6/G7!
  queryBuildingsNear(x, z, radius, out = []) {
    out.length = 0; if (!this.buildingCount) return out;
    const st = ++this._stamp;
    const gx0 = this._toHash(x - radius), gx1 = this._toHash(x + radius);
    const gz0 = this._toHash(z - radius), gz1 = this._toHash(z + radius);
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      let node = this._bHead[gz * HRES + gx];
      while (node !== -1) {
        const idx = this._bData[node];
        if (this._seen[idx] !== st) { this._seen[idx] = st; out.push(idx); }
        node = this._bNext[node];
      }
    }
    return out;
  }

  bake({ buildings = [], roads = [], parks = [], waters = [], places = [], sample, windX = 0.7, windZ = -0.7 }) {
    const cs = this.cellSize, wl = Math.hypot(windX, windZ) || 1, wxN = windX / wl, wzN = windZ / wl;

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

    // 2. Space Syntax local integration proxy & road distance
    const nodeDeg = new Map();
    for (const r of roads) {
      if (!r.pts || r.pts.length < 2 || r.steps) continue;
      for (const endIdx of [0, r.pts.length - 1]) {
        const p = r.pts[endIdx], k = `${Math.round(p[0] / 8)},${Math.round(p[1] / 8)}`;
        nodeDeg.set(k, (nodeDeg.get(k) || 0) + 1);
      }
    }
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
        const minX = Math.min(a[0], b[0]) - roadPad, maxX = Math.max(a[0], b[0]) + roadPad;
        const minZ = Math.min(a[1], b[1]) - roadPad, maxZ = Math.max(a[1], b[1]) + roadPad;
        if (maxX < -this.half || minX > this.half || maxZ < -this.half || minZ > this.half) continue;
        const gx0 = this._toGrid(minX), gx1 = this._toGrid(maxX), gz0 = this._toGrid(minZ), gz1 = this._toGrid(maxZ);
        for (let gz = gz0; gz <= gz1; gz++) {
          const z = this._wz(gz);
          for (let gx = gx0; gx <= gx1; gx++) {
            const x = this._wx(gx), i = gz * RES + gx, edgeD = Math.max(0, distToSegment(x, z, a, b) - rw * 0.5);
            if (edgeD < this.distRoad[i]) this.distRoad[i] = edgeD;
            if (edgeD < 1.2 && rw >= 3.5) this.mask[i] |= 1;
            const decay = synScore * Math.exp(-edgeD / 18);
            if (decay > this.integration[i]) this.integration[i] = decay;
          }
        }
      }
    }

    // 3. Parks & water masks via fast scanline rasterizer!
    for (const p of parks) this._stampPolyScanline(p.pts, 2, false);
    for (const w of waters) if (w.closed) this._stampPolyScanline(w.pts, 4, false);

    // 4. Buildings: tight scanline mask, flat 16x16 hash, SVF octants & Kuffer Professionalism!
    const octMax = new Float32Array(CELLS * 8), profSum = new Float32Array(CELLS), profWt = new Float32Array(CELLS), boxes = [];
    for (const b of buildings) {
      if (!b.pts || b.pts.length < 3) continue;
      let cx = 0, cz = 0, loX = Infinity, hiX = -Infinity, loZ = Infinity, hiZ = -Infinity;
      for (const [x, z] of b.pts) { cx += x; cz += z; if (x < loX) loX = x; if (x > hiX) hiX = x; if (z < loZ) loZ = z; if (z > hiZ) hiZ = z; }
      cx /= b.pts.length; cz /= b.pts.length;
      const bw = Math.max(1, hiX - loX), bd = Math.max(1, hiZ - loZ), area = b.area || bw * bd * 0.85, h = b.height || 8;
      const reg = clamp(area / (bw * bd), 0.25, 1.0), rad = Math.hypot(bw, bd) * 0.5;
      boxes.push({ loX, hiX, loZ, hiZ });
      const bProf = clamp(0.18 + clamp((h - 5) / 28, 0, 0.34) + clamp((area - 60) / 380, 0, 0.26) + (reg - 0.55) * 0.36 + (b.source === 'osm' ? 0.08 : 0) - (b.src === 'Infill' ? 0.14 : 0), 0.05, 0.98);

      this._stampPolyScanline(b.pts, 8, true);
      const mLoX = this._toGrid(loX - 2), mHiX = this._toGrid(hiX + 2), mLoZ = this._toGrid(loZ - 2), mHiZ = this._toGrid(hiZ + 2);
      for (let gz = mLoZ; gz <= mHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = mLoX; gx <= mHiX; gx++) {
          const i = gz * RES + gx; if (this.distWall[i] === 0) continue;
          const x = this._wx(gx), boxD = Math.hypot(Math.max(0, loX - x, x - hiX), Math.max(0, loZ - z, z - hiZ));
          if (boxD < this.distWall[i]) this.distWall[i] = boxD;
        }
      }

      const sLoX = this._toGrid(cx - 34), sHiX = this._toGrid(cx + 34), sLoZ = this._toGrid(cz - 34), sHiZ = this._toGrid(cz + 34);
      for (let gz = sLoZ; gz <= sHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = sLoX; gx <= sHiX; gx++) {
          const x = this._wx(gx), d = Math.hypot(cx - x, cz - z); if (d > 34) continue;
          const i = gz * RES + gx, w = 1 / (d + 8);
          profSum[i] += bProf * w; profWt[i] += w;
          const sinElev = h / Math.hypot(h, Math.max(3.5, d - rad * 0.75));
          const oct = (Math.floor((Math.atan2(cz - z, cx - x) + Math.PI) / (Math.PI * 0.25))) & 7;
          const oi = i * 8 + oct; if (sinElev > octMax[oi]) octMax[oi] = sinElev;
        }
      }
    }
    this._buildBuildingHash(boxes);

    // 5. Huff (1963) retail gravity
    for (const pl of places) {
      const pLoX = this._toGrid(pl.x - 42), pHiX = this._toGrid(pl.x + 42), pLoZ = this._toGrid(pl.z - 42), pHiZ = this._toGrid(pl.z + 42);
      for (let gz = pLoZ; gz <= pHiZ; gz++) {
        const z = this._wz(gz);
        for (let gx = pLoX; gx <= pHiX; gx++) {
          const d = Math.hypot(this._wx(gx) - pl.x, z - pl.z);
          if (d <= 42) this.retailProb[gz * RES + gx] += 0.36 / Math.pow(1 + d / 12, 1.6);
        }
      }
    }

    // 6. Finalize SVF, Professionalism, Retail & Bagnold/Shields Wind-Shadow Debris Traps
    for (let i = 0; i < CELLS; i++) {
      let occ = 0; const base = i * 8;
      for (let o = 0; o < 8; o++) occ += octMax[base + o];
      this.svf[i] = clamp(1.0 - (occ / 8) * 0.88, 0.14, 1.0);
      const syn = this.integration[i], baseProf = profWt[i] > 0 ? (profSum[i] / profWt[i]) : 0.38;
      this.prof[i] = clamp(baseProf + (syn > 0.65 ? 0.12 : (syn < 0.25 ? -0.06 : 0)) - Math.min(0.16, this.slope[i] * 0.35), 0.05, 0.98);
      this.retailProb[i] = clamp(this.retailProb[i] + syn * 0.45, 0, 1.0);
      const curbAff = Math.exp(-Math.pow(this.distRoad[i] - 0.8, 2) / 5.2);
      const wallAff = Math.exp(-Math.pow(this.distWall[i] - 1.0, 2) / 6.5);
      const gx = i % RES, gz = (i / RES) | 0;
      const leeBoost = 0.85 + 0.3 * clamp(Math.sin((gx * wxN + gz * wzN) * 0.35), 0, 1);
      this.windTrap[i] = (this.mask[i] & 4) ? 0 : clamp(Math.max(curbAff, wallAff) * (1.0 - this.svf[i] * 0.45) * (1.15 - this.prof[i] * 0.65) * (0.55 + this.retailProb[i] * 0.85) * leeBoost, 0, 1.0);
    }
    return this;
  }

  sample(channelArr, x, z) {
    const fx = clamp((x + this.half) / this.sizeM, 0, 0.9999) * (RES - 1);
    const fz = clamp((z + this.half) / this.sizeM, 0, 0.9999) * (RES - 1);
    const x0 = Math.floor(fx), z0 = Math.floor(fz), x1 = Math.min(RES - 1, x0 + 1), z1 = Math.min(RES - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    const v = (channelArr[z0 * RES + x0] * (1 - tx) + channelArr[z0 * RES + x1] * tx) * (1 - tz)
            + (channelArr[z1 * RES + x0] * (1 - tx) + channelArr[z1 * RES + x1] * tx) * tz;
    return channelArr === this.prof ? clamp(v + this.profBias, 0, 1) : v;
  }

  paintDebugCanvas(canvas, mode) {
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(RES, RES), d = img.data;
    for (let i = 0; i < CELLS; i++) {
      let r = 0, g = 0, b = 0, a = 155;
      if (mode === 'prof') {
        const v = clamp(this.prof[i] + this.profBias, 0, 1);
        r = v < 0.5 ? 235 : (1 - (v - 0.5) * 2) * 235; g = v < 0.5 ? v * 2 * 210 : 210 + (v - 0.5) * 45; b = v > 0.6 ? (v - 0.6) * 2.5 * 220 : 40;
      } else if (mode === 'spine') {
        const v = this.integration[i]; r = v < 0.5 ? 60 + v * 60 : 90 + (v - 0.5) * 320; g = v * 245; b = 120 + v * 135; a = 60 + v * 165;
      } else if (mode === 'svf') {
        const v = this.svf[i]; r = 35 + v * 205; g = 55 + v * 190; b = 95 + v * 155;
      } else if (mode === 'trap') {
        const v = this.windTrap[i]; r = 255; g = (1 - v * 0.65) * 210; b = 45; a = v < 0.08 ? 0 : (55 + v * 185);
      } else if (mode === 'retail') {
        const v = this.retailProb[i]; r = 90 + v * 165; g = v * 215; b = 160 * (1 - v * 0.5); a = 45 + v * 175;
      }
      const k = i * 4;
      d[k] = clamp(r, 0, 255) | 0; d[k + 1] = clamp(g, 0, 255) | 0; d[k + 2] = clamp(b, 0, 255) | 0; d[k + 3] = clamp(a, 0, 255) | 0;
    }
    ctx.putImageData(img, 0, 0);
  }
}
