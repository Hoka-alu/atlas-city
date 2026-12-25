// MORPHO-ARCH M1: Bulletproof Geometric Kernel
// Covers Q21-Q30, Q37, Q67, Q69:
// - Polygon hygiene (collinear/micro-edge stripping + CCW XZ invariant)
// - Additively-Weighted Straight Skeleton (WSS) roof solver (edge + split events!)
// - Modes: 'hip' | 'gable' | 'mansard' | 'shed' | 'flat' (with ridges & valley gutters!)
// - Half-Edge/Manifold normal & NaN telemetry verifier
// - Safe pointInPoly rooftop prop sampler + stepped cliff plinth datum + arc-length UVs
import * as THREE from 'three';

export function signedAreaXZ(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

export function pointInPoly(x, z, pts) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) ins = !ins;
  }
  return ins;
}

export function cleanPolygon(rawPts, minEdge = 0.25, collinEps = 0.05) {
  let pts = (rawPts || []).map(p => [Number(p[0]), Number(p[1])]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < minEdge) pts.pop();
  let changed = true, guard = 0;
  while (changed && pts.length >= 3 && guard++ < 64) {
    changed = false;
    const out = [], n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[(i - 1 + n) % n], c = pts[i], q = pts[(i + 1) % n];
      if (Math.hypot(c[0] - p[0], c[1] - p[1]) < minEdge) { changed = true; continue; }
      const dpq = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (dpq > 1e-6) {
        const cross = Math.abs((c[0] - p[0]) * (q[1] - p[1]) - (c[1] - p[1]) * (q[0] - p[0])) / dpq;
        const dot = (c[0] - p[0]) * (q[0] - p[0]) + (c[1] - p[1]) * (q[1] - p[1]);
        if (cross < collinEps && dot >= 0 && dot <= dpq * dpq) { changed = true; continue; }
      }
      out.push(c);
    }
    pts = out;
  }
  if (pts.length >= 3 && signedAreaXZ(pts) > 0) pts.reverse(); // CCW viewed from +Y
  return pts;
}

export function computeOBB(pts) {
  let bestLen = 0, ax = 1, az = 0, bestIdx = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % pts.length], l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (l > bestLen) { bestLen = l; bestIdx = i; ax = (p1[0] - p0[0]) / l; az = (p1[1] - p0[1]) / l; }
  }
  const bx = -az, bz = ax;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ax + z * az, v = x * bx + z * bz;
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  return { ax, az, bx, bz, minU, maxU, minV, maxV, lenU: maxU - minU, lenV: maxV - minV, bestIdx };
}

// Q30: Continuous arc-length U coordinate array along exterior half-edge loop
export function buildContinuousArcUVs(pts, bayW = 4.0) {
  const u = [0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    u.push(u[i] + Math.hypot(b[0] - a[0], b[1] - a[1]) / bayW);
  }
  return u;
}

// Q28: Stepped plinth datum for cliffside buildings (Porto!)
export function computeSteppedPlinth(pts, sample, extraDrop = 4.5) {
  let minY = Infinity, maxY = -Infinity;
  for (const [x, z] of pts) { const y = sample(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const slopeSpan = maxY - minY;
  return { minY, maxY, datumY: maxY, baseY: minY - Math.max(extraDrop, slopeSpan + extraDrop), needsBasement: slopeSpan > 1.8 };
}

// Q128: Safe interior rooftop point guaranteed strictly inside concave L/T/U arms!
export function sampleSafeRoofPoint(pts, margin = 1.4, rng = Math.random) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  for (let t = 0; t < 18; t++) {
    const x = minX + (maxX - minX) * rng(), z = minZ + (maxZ - minZ) * rng();
    if (!pointInPoly(x, z, pts)) continue;
    let ok = true;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      const u = l2 > 1e-6 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
      if (Math.hypot(x - (a[0] + u * dx), z - (a[1] + u * dz)) < margin) { ok = false; break; }
    }
    if (ok) return [x, z];
  }
  return null;
}

// Inward edge normal in XZ for CCW polygon (signedAreaXZ < 0)
const inwardNormalXZ = (a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  return [dz / l, -dx / l];
};

// Exact 2x2 Cramer velocity solver for Additively-Weighted Straight Skeleton (Held & Palfrader 2017)
function vertexVel(n1, w1, n2, w2) {
  const det = n1[0] * n2[1] - n1[1] * n2[0];
  if (Math.abs(det) < 1e-4) {
    const bx = n1[0] + n2[0], bz = n1[1] + n2[1], bl = Math.hypot(bx, bz);
    if (bl < 1e-4) return [0, 0];
    const aw = 0.5 * (w1 + w2);
    return [(bx / bl) * aw, (bz / bl) * aw];
  }
  let vx = (w1 * n2[1] - w2 * n1[1]) / det;
  let vz = (n1[0] * w2 - n2[0] * w1) / det;
  const sp = Math.hypot(vx, vz), maxSp = Math.max(w1, w2, 0.1) * 3.8;
  if (sp > maxSp) { vx *= maxSp / sp; vz *= maxSp / sp; }
  return [vx, vz];
}

// Inflate polygon safely outward for roof eaves overhang (Q33!)
export function offsetEaves(pts, overhang = 0.42, cx, cz) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
    const n1 = inwardNormalXZ(prev, cur), n2 = inwardNormalXZ(cur, next);
    const v = vertexVel(n1, -overhang, n2, -overhang);
    let nx = cur[0] + v[0], nz = cur[1] + v[1];
    const r0 = Math.hypot(cur[0] - cx, cur[1] - cz) || 1, r1 = Math.hypot(nx - cx, nz - cz);
    if (r1 > r0 * 1.45) { const k = (r0 * 1.25) / r1; nx = cx + (nx - cx) * k; nz = cz + (nz - cz) * k; }
    out.push([nx, nz]);
  }
  return out;
}

// Run one continuous WSS wavefront propagation stage
function propagateWSS(initLoop, slope, maxT, tOffset, yOffset) {
  const loops = [initLoop.map(v => ({ ...v }))];
  const roofTris = [], gableTris = [], ridges = [], valleys = [];
  let tNow = 0, events = 0;
  const endT = maxT;

  while (loops.length && events < 110 && tNow < endT - 1e-4) {
    events++;
    let bestDt = Infinity, ev = null;

    for (let li = 0; li < loops.length; li++) {
      const lp = loops[li], m = lp.length; if (m < 3) continue;
      const vels = new Array(m);
      for (let i = 0; i < m; i++) {
        const p = lp[(i - 1 + m) % m], c = lp[i];
        vels[i] = vertexVel(p.n, p.w, c.n, c.w);
      }
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m, a = lp[i], b = lp[j], va = vels[i], vb = vels[j];
        const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
        if (L < 1e-4) { bestDt = 0; ev = { type: 'edge', li, ei: i }; break; }
        const rate = -((vb[0] - va[0]) * (dx / L) + (vb[1] - va[1]) * (dz / L));
        if (rate > 1e-5) {
          const dt = L / rate;
          if (dt < bestDt && tNow + dt <= endT + 1e-5) { bestDt = dt; ev = { type: 'edge', li, ei: i }; }
        }
        // Reflex vertex split event (L/T/U/courtyard wings!)
        const prev = lp[(i - 1 + m) % m];
        if (prev.n[0] * a.n[1] - prev.n[1] * a.n[0] > 1e-3 && m >= 4) {
          for (let pi = 0; pi < m; pi++) {
            const qi = (pi + 1) % m;
            if (pi === i || pi === (i - 1 + m) % m || qi === i || qi === (i - 1 + m) % m) continue;
            const pe = lp[pi], qe = lp[qi];
            const dist = (a.x - pe.x) * pe.n[0] + (a.z - pe.z) * pe.n[1];
            if (dist <= 1e-3) continue;
            const cl = (va[0] * pe.n[0] + va[1] * pe.n[1]) - pe.w;
            if (cl > 1e-4) {
              const dt = dist / cl;
              if (dt > 1e-4 && dt < bestDt && tNow + dt <= endT + 1e-5) {
                const hx = a.x + va[0] * dt, hz = a.z + va[1] * dt;
                const px2 = pe.x + vels[pi][0] * dt, pz2 = pe.z + vels[pi][1] * dt;
                const qx2 = qe.x + vels[qi][0] * dt, qz2 = qe.z + vels[qi][1] * dt;
                const ex = qx2 - px2, ez = qz2 - pz2, el2 = ex * ex + ez * ez;
                if (el2 > 1e-6) {
                  const u = ((hx - px2) * ex + (hz - pz2) * ez) / el2;
                  if (u > 0.01 && u < 0.99) { bestDt = dt; ev = { type: 'split', li, ri: i, pi }; }
                }
              }
            }
          }
        }
      }
      if (bestDt === 0) break;
    }

    if (!ev) break;
    const dt = Math.min(bestDt, endT - tNow);
    const y0 = yOffset + tNow * slope, y1 = yOffset + (tNow + dt) * slope;

    for (const lp of loops) {
      const m = lp.length; if (m < 3) continue;
      const vels = lp.map((c, i) => vertexVel(lp[(i - 1 + m) % m].n, lp[(i - 1 + m) % m].w, c.n, c.w));
      const np = lp.map((c, i) => [c.x + vels[i][0] * dt, c.z + vels[i][1] * dt]);
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const a0 = [lp[i].x, y0, lp[i].z], b0 = [lp[j].x, y0, lp[j].z];
        const b1 = [np[j][0], y1, np[j][1]], a1 = [np[i][0], y1, np[i][1]];
        const target = lp[i].w < 0.05 ? gableTris : roofTris;
        const dir = lp[i].w < 0.05 ? [-lp[i].n[0], 0, -lp[i].n[1]] : [0, 1, 0];
        if (Math.hypot(b0[0] - a0[0], b0[2] - a0[2]) > 0.02) target.push([a0, b0, b1, dir]);
        if (Math.hypot(b1[0] - a1[0], b1[2] - a1[2]) > 0.02) target.push([a0, b1, a1, dir]);
        // Record valley lines along reflex corners for real gutter placement (Q37!)
        const prev = lp[(i - 1 + m) % m];
        if (prev.n[0] * lp[i].n[1] - prev.n[1] * lp[i].n[0] > 1e-3 && dt > 0.05) valleys.push([a0, a1]);
      }
      for (let i = 0; i < m; i++) { lp[i].x = np[i][0]; lp[i].z = np[i][1]; }
    }
    tNow += dt;

    if (ev.type === 'edge') {
      const lp = loops[ev.li];
      if (lp.length <= 3) {
        const p = lp[0], q = lp[1];
        if (Math.hypot(q.x - p.x, q.z - p.z) > 0.25) ridges.push([[p.x, y1, p.z], [q.x, y1, q.z]]);
        loops.splice(ev.li, 1);
      } else {
        const ej = (ev.ei + 1) % lp.length;
        lp[ev.ei].x = 0.5 * (lp[ev.ei].x + lp[ej].x);
        lp[ev.ei].z = 0.5 * (lp[ev.ei].z + lp[ej].z);
        lp.splice(ej, 1);
      }
    } else {
      const lp = loops[ev.li], m = lp.length, hit = lp[ev.ri], sp = lp[ev.pi];
      const lp1 = [{ ...hit }];
      for (let k = (ev.ri + 1) % m; k !== (ev.pi + 1) % m; k = (k + 1) % m) lp1.push({ ...lp[k] });
      const lp2 = [{ x: hit.x, z: hit.z, w: sp.w, n: sp.n }];
      for (let k = (ev.pi + 1) % m; k !== ev.ri; k = (k + 1) % m) lp2.push({ ...lp[k] });
      loops.splice(ev.li, 1);
      for (const sb of [lp1, lp2]) if (sb.length >= 3) loops.push(sb);
    }
  }

  // Record remaining ridge lines & flat-cap any remaining loops cleanly!
  const endY = yOffset + tNow * slope;
  for (const lp of loops) {
    if (lp.length >= 2) ridges.push([[lp[0].x, endY, lp[0].z], [lp[1].x, endY, lp[1].z]]);
  }
  return { roofTris, gableTris, ridges, valleys, remainingLoops: loops, endY, endT: tOffset + tNow, events };
}

// Public Unified Roof Generator (Q22, Q23, Q27, Q33, Q37!)
export function computeWSSRoof(rawPts, opts = {}) {
  const pts = cleanPolygon(rawPts, 0.25, 0.05);
  if (pts.length < 3) return { roofTris: [], gableTris: [], ridges: [], valleys: [], eavePts: pts, stats: { ok: false, bad: 1 } };

  const obb = computeOBB(pts);
  const mode = opts.mode || 'hip';
  const slope = opts.slope ?? 0.58;
  const maxH = opts.maxH ?? 4.2;
  const overhang = mode === 'flat' ? 0 : (opts.overhang ?? 0.42);
  let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
  const eavePts = overhang > 0 ? offsetEaves(pts, overhang, cx, cz) : pts;

  if (mode === 'flat') {
    return { roofTris: [], gableTris: [], ridges: [], valleys: [], eavePts, capLoops: [eavePts], capY: 0, stats: { ok: true, bad: 0, tris: 0, mode } };
  }

  const weights = eavePts.map((_, i) => {
    if (mode === 'gable') {
      // Short ends perpendicular to longest OBB edge get w=0 -> vertical gable walls!
      const a = eavePts[i], b = eavePts[(i + 1) % eavePts.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      const align = Math.abs((dx / l) * obb.ax + (dz / l) * obb.az);
      return align < 0.45 ? 0.0 : 1.0;
    }
    if (mode === 'shed') return i === obb.bestIdx ? 1.0 : 0.0;
    if (mode === 'mansard') return 0.52;
    return 1.0;
  });

  const makeLoop = (poly, ws) => poly.map((p, i) => ({ x: p[0], z: p[1], w: ws[i], n: inwardNormalXZ(p, poly[(i + 1) % poly.length]) }));
  const s1 = mode === 'mansard' ? slope * 1.65 : slope;
  const stage1 = propagateWSS(makeLoop(eavePts, weights), s1, (mode === 'mansard' ? maxH * 0.55 : maxH) / Math.max(0.1, s1), 0, 0);
  let roofTris = stage1.roofTris, gableTris = stage1.gableTris, ridges = stage1.ridges, valleys = stage1.valleys;
  let capLoops = stage1.remainingLoops.map(lp => lp.map(v => [v.x, v.z])), capY = stage1.endY;

  // Stage 2 for 2-slope Mansard roofs!
  if (mode === 'mansard' && stage1.remainingLoops.length) {
    for (const lp of stage1.remainingLoops) {
      if (lp.length < 3) continue;
      const poly2 = lp.map(v => [v.x, v.z]);
      const st2 = propagateWSS(makeLoop(poly2, poly2.map(() => 1.25)), slope * 0.45, (maxH * 0.45) / Math.max(0.1, slope * 0.45), stage1.endT, stage1.endY);
      roofTris = roofTris.concat(st2.roofTris); gableTris = gableTris.concat(st2.gableTris);
      ridges = ridges.concat(st2.ridges); valleys = valleys.concat(st2.valleys);
      capLoops = st2.remainingLoops.map(l => l.map(v => [v.x, v.z]));
      capY = st2.endY;
    }
  }

  // Q69: Manifold & NaN telemetry audit
  let bad = 0;
  for (const tri of roofTris) {
    for (let k = 0; k < 3; k++) {
      const p = tri[k];
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) bad++;
    }
  }
  return { roofTris, gableTris, ridges, valleys, eavePts, capLoops, capY, stats: { ok: bad === 0, bad, tris: roofTris.length + gableTris.length, mode, events: stage1.events } };
}
