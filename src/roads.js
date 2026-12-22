import * as THREE from 'three';

const lerp = (a, b, t) => a + (b - a) * t;

export function clipSeg(a, b, half) {
  const x0 = a[0], z0 = a[1], dx = b[0] - x0, dz = b[1] - z0;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, x0 + half], [dx, half - x0], [-dz, z0 + half], [dz, half - z0]]) {
    if (Math.abs(p) < 1e-8) { if (q < 0) return null; }
    else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [[x0 + t0 * dx, z0 + t0 * dz], [x0 + t1 * dx, z0 + t1 * dz]];
}

export function clipPolyline(pts, half) {
  const runs = []; let cur = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = clipSeg(pts[i], pts[i + 1], half);
    if (!seg) { if (cur.length >= 2) runs.push(cur); cur = []; continue; }
    if (!cur.length) cur.push(seg[0], seg[1]);
    else if (Math.hypot(cur[cur.length - 1][0] - seg[0][0], cur[cur.length - 1][1] - seg[0][1]) < 0.25) cur.push(seg[1]);
    else { runs.push(cur); cur = [seg[0], seg[1]]; }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

export function subdividePts(pts, maxSeg = 7.0) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// Smooth Miter-Joined Road Ribbon (eliminates overlapping triangular S-curve artifacts!)
export function buildMiterRibbon(pts, width, sample, extraY, bridge, colorHex, withUV = false) {
  const raw = subdividePts(pts, 7.0);
  const dPts = [];
  for (const p of raw) {
    if (!dPts.length || Math.hypot(p[0] - dPts[dPts.length - 1][0], p[1] - dPts[dPts.length - 1][1]) >= 0.35) dPts.push(p);
  }
  if (dPts.length < 2) return null;

  const halfW = width * 0.5, n = dPts.length;
  const left = [], right = [], dists = [0];
  for (let i = 1; i < n; i++) dists.push(dists[i - 1] + Math.hypot(dPts[i][0] - dPts[i - 1][0], dPts[i][1] - dPts[i - 1][1]));

  const segNorm = (i) => {
    const dx = dPts[i + 1][0] - dPts[i][0], dz = dPts[i + 1][1] - dPts[i][1];
    const len = Math.hypot(dx, dz) || 1;
    return [-dz / len, dx / len];
  };

  for (let i = 0; i < n; i++) {
    let mx, mz, scale = 1;
    if (i === 0) { [mx, mz] = segNorm(0); }
    else if (i === n - 1) { [mx, mz] = segNorm(n - 2); }
    else {
      const [n0x, n0z] = segNorm(i - 1);
      const [n1x, n1z] = segNorm(i);
      const bx = n0x + n1x, bz = n0z + n1z, bl = Math.hypot(bx, bz);
      if (bl < 0.05) { mx = n1x; mz = n1z; }
      else {
        mx = bx / bl; mz = bz / bl;
        const dot = mx * n1x + mz * n1z;
        scale = Math.min(2.1, 1 / Math.max(0.45, dot));
      }
    }
    const arc = bridge ? Math.sin((i / (n - 1)) * Math.PI) * 4.2 : 0;
    const y = sample(dPts[i][0], dPts[i][1]) + extraY + arc;
    left.push([dPts[i][0] + mx * halfW * scale, y, dPts[i][1] + mz * halfW * scale]);
    right.push([dPts[i][0] - mx * halfW * scale, y, dPts[i][1] - mz * halfW * scale]);
  }

  const pos = [], nor = [], col = [], uv = [], c = new THREE.Color(colorHex);
  for (let i = 0; i < n - 1; i++) {
    const p0 = left[i], p1 = right[i], p2 = right[i + 1], p3 = left[i + 1];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
    if (withUV) {
      const u0 = dists[i] / 14, u1 = dists[i + 1] / 14;
      uv.push(0, u0, 1, u1, 1, u0, 0, u0, 0, u1, 1, u1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (withUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Smooth flat circular apron disk for intersections & road ends
export function buildDisc(cx, cz, radius, y, colorHex, segs = 12) {
  const pos = [], nor = [], col = [], c = new THREE.Color(colorHex);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    pos.push(cx, y, cz, cx + Math.sin(a1) * radius, y, cz + Math.cos(a1) * radius, cx + Math.sin(a0) * radius, y, cz + Math.cos(a0) * radius);
    for (let k = 0; k < 3; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// Zebra Crosswalk stripes painted across approach arms of busy intersections
export function buildCrosswalk(cx, cz, dirX, dirZ, roadW, y) {
  const len = Math.hypot(dirX, dirZ) || 1, tx = dirX / len, tz = dirZ / len, nx = -tz, nz = tx;
  const pos = [], nor = [], col = [];
  const stripes = Math.max(4, Math.floor(roadW / 1.15));
  const stripeW = 0.48, stripeLen = 2.4;
  for (let s = 0; s < stripes; s++) {
    const off = -roadW * 0.42 + (s / (stripes - 1)) * (roadW * 0.84);
    const sx = cx + nx * off, sz = cz + nz * off;
    const hw = stripeW * 0.5, hl = stripeLen * 0.5;
    const p0 = [sx - tx * hl + nx * hw, y, sz - tz * hl + nz * hw];
    const p1 = [sx - tx * hl - nx * hw, y, sz - tz * hl - nz * hw];
    const p2 = [sx + tx * hl - nx * hw, y, sz + tz * hl - nz * hw];
    const p3 = [sx + tx * hl + nx * hw, y, sz + tz * hl + nz * hw];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(0.95, 0.94, 0.90); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export function buildSteps(pts, width, sample) {
  const pos = [], nor = [], col = [], halfW = width * 0.5, c = new THREE.Color(0xd8cebe);
  const a = pts[0], b = pts[pts.length - 1], ya = sample(a[0], a[1]), yb = sample(b[0], b[1]);
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.5) return null;
  const count = Math.max(4, Math.min(60, Math.round(Math.max(Math.abs(yb - ya) / 0.18, len / 0.45))));
  const nx = -dz / len, nz = dx / len;
  for (let i = 0; i < count; i++) {
    const t0 = i / count, t1 = (i + 1) / count;
    const x0 = lerp(a[0], b[0], t0), z0 = lerp(a[1], b[1], t0), x1 = lerp(a[0], b[0], t1), z1 = lerp(a[1], b[1], t1);
    const y = lerp(ya, yb, t1) + 0.22;
    const p0 = [x0 + nx * halfW, y, z0 + nz * halfW], p1 = [x0 - nx * halfW, y, z0 - nz * halfW];
    const p2 = [x1 - nx * halfW, y, z1 - nz * halfW], p3 = [x1 + nx * halfW, y, z1 + nz * halfW];
    pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2);
    for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// Minimum distance from point (px, pz) to a road segment [a, b]
export function distToSegment(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  if (l2 < 1e-6) return Math.hypot(px - a[0], pz - a[1]);
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz));
}
