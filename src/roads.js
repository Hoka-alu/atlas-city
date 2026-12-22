import * as THREE from 'three';

const lerp = (a, b, t) => a + (b - a) * t;

export function clipSeg(a, b, half) {
  const x0 = a[0], z0 = a[1], dx = b[0] - x0, dz = b[1] - z0;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, x0 + half], [dx, half - x0], [-dz, z0 + half], [dz, half - z0]]) {
    if (Math.abs(p) < 1e-8) { if (q < 0) return null; }
    else { const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; } }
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
    const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < steps; s++) { const t = s / steps; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  out.push(pts[pts.length - 1]); return out;
}

// Guaranteed outward quad winding helper (never backface-culls curbs, seawalls, or parapets!)
function pushQuadDir(pos, nor, col, uv, a, b, c, d, dirX, dirY, dirZ, cr, cg, cb, uvA, uvB, uvC, uvD) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const flip = (nx * dirX + ny * dirY + nz * dirZ) < 0;
  if (flip) { nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  if (flip) {
    pos.push(a[0],a[1],a[2], c[0],c[1],c[2], b[0],b[1],b[2], a[0],a[1],a[2], d[0],d[1],d[2], c[0],c[1],c[2]);
    if (uv) uv.push(uvA[0],uvA[1], uvC[0],uvC[1], uvB[0],uvB[1], uvA[0],uvA[1], uvD[0],uvD[1], uvC[0],uvC[1]);
  } else {
    pos.push(a[0],a[1],a[2], b[0],b[1],b[2], c[0],c[1],c[2], a[0],a[1],a[2], c[0],c[1],c[2], d[0],d[1],d[2]);
    if (uv) uv.push(uvA[0],uvA[1], uvB[0],uvB[1], uvC[0],uvC[1], uvA[0],uvA[1], uvC[0],uvC[1], uvD[0],uvD[1]);
  }
  for (let k = 0; k < 6; k++) { nor.push(nx, ny, nz); col.push(cr, cg, cb); }
}

function makeBuf(pos, nor, col, uv = null) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Compute mitered left/right normal offsets along subdivided polyline
function computeMiterFrames(pts, maxSeg = 7.0) {
  const raw = subdividePts(pts, maxSeg), dPts = [];
  for (const p of raw) if (!dPts.length || Math.hypot(p[0] - dPts[dPts.length - 1][0], p[1] - dPts[dPts.length - 1][1]) >= 0.35) dPts.push(p);
  if (dPts.length < 2) return null;
  const n = dPts.length, miters = [], dists = [0];
  for (let i = 1; i < n; i++) dists.push(dists[i - 1] + Math.hypot(dPts[i][0] - dPts[i - 1][0], dPts[i][1] - dPts[i - 1][1]));
  const sn = i => { const dx = dPts[i + 1][0] - dPts[i][0], dz = dPts[i + 1][1] - dPts[i][1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
  for (let i = 0; i < n; i++) {
    let mx, mz, sc = 1;
    if (i === 0) [mx, mz] = sn(0);
    else if (i === n - 1) [mx, mz] = sn(n - 2);
    else {
      const [n0x, n0z] = sn(i - 1), [n1x, n1z] = sn(i), bx = n0x + n1x, bz = n0z + n1z, bl = Math.hypot(bx, bz);
      if (bl < 0.05) { mx = n1x; mz = n1z; } else { mx = bx / bl; mz = bz / bl; sc = Math.min(2.0, 1 / Math.max(0.48, mx * n1x + mz * n1z)); }
    }
    miters.push([mx, mz, sc]);
  }
  return { dPts, miters, dists, n };
}

export function buildMiterRibbon(pts, width, sample, extraY, bridge, colorHex, withUV = false) {
  const fr = computeMiterFrames(pts, 7.0); if (!fr) return null;
  const { dPts, miters, dists, n } = fr, hw = width * 0.5, c = new THREE.Color(colorHex);
  const pos = [], nor = [], col = [], uv = withUV ? [] : null;
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const [mx, mz, sc] = miters[i], arc = bridge ? Math.sin((i / (n - 1)) * Math.PI) * 4.2 : 0;
    const y = sample(dPts[i][0], dPts[i][1]) + extraY + arc;
    L.push([dPts[i][0] + mx * hw * sc, y, dPts[i][1] + mz * hw * sc]);
    R.push([dPts[i][0] - mx * hw * sc, y, dPts[i][1] - mz * hw * sc]);
  }
  for (let i = 0; i < n - 1; i++) {
    const u0 = dists[i] / 14, u1 = dists[i + 1] / 14;
    pushQuadDir(pos, nor, col, uv, L[i], R[i], R[i + 1], L[i + 1], 0, 1, 0, c.r, c.g, c.b, [0, u0], [1, u0], [1, u1], [0, u1]);
  }
  return makeBuf(pos, nor, col, uv);
}

// NEW Phase 7: TRUE 3D Roadway + Raised +16cm Paved Sidewalks + Vertical Granite Curb Faces + Hillside Retaining Walls + Bridge Decks/Parapets!
export function buildRoadWithCurbs(pts, width, sample, roadOff, bridge, swWidth = 1.9, solarOn = false) {
  const fr = computeMiterFrames(pts, 7.0); if (!fr) return null;
  const { dPts, miters, dists, n } = fr, hw = width * 0.5, swOuter = hw + swWidth, curbH = 0.16;
  const rP=[], rN=[], rC=[], rU=[];       // Asphalt road
  const sP=[], sN=[], sC=[], sU=[];       // Raised concrete paving sidewalk
  const gP=[], gN=[], gC=[], gU=[];       // Granite curbs, retaining walls & bridge parapets
  const slP=[], slN=[], slC=[];           // Solar cyan LED curb rail

  const lRoad=[], rRoad=[], lSwIn=[], lSwOut=[], rSwIn=[], rSwOut=[];
  for (let i = 0; i < n; i++) {
    const [mx, mz, sc] = miters[i], px = dPts[i][0], pz = dPts[i][1];
    const arc = bridge ? Math.sin((i / (n - 1)) * Math.PI) * 4.2 : 0;
    const yr = sample(px, pz) + roadOff + arc;
    const ysw = yr + curbH;
    lRoad.push([px + mx*hw*sc, yr, pz + mz*hw*sc]);
    rRoad.push([px - mx*hw*sc, yr, pz - mz*hw*sc]);
    lSwIn.push([px + mx*hw*sc, ysw, pz + mz*hw*sc]);
    rSwIn.push([px - mx*hw*sc, ysw, pz - mz*hw*sc]);
    lSwOut.push([px + mx*swOuter*sc, ysw, pz + mz*swOuter*sc]);
    rSwOut.push([px - mx*swOuter*sc, ysw, pz - mz*swOuter*sc]);
  }

  // Trim sidewalk ends slightly at junctions so sidewalks don't slash across asphalt intersections!
  const swStart = bridge ? 0 : (n > 3 ? 1 : 0);
  const swEnd = bridge ? n - 1 : (n > 3 ? n - 2 : n - 1);

  for (let i = 0; i < n - 1; i++) {
    const u0 = dists[i] / 14, u1 = dists[i + 1] / 14;
    const [mx, mz] = miters[i];
    // 1. Asphalt roadway
    pushQuadDir(rP, rN, rC, rU, lRoad[i], rRoad[i], rRoad[i+1], lRoad[i+1], 0, 1, 0, 1, 1, 1, [0, u0], [1, u0], [1, u1], [0, u1]);

    // 2. Bridge thick deck soffit & parapet barrier walls
    if (bridge) {
      const lb0=[lRoad[i][0],lRoad[i][1]-0.75,lRoad[i][2]], lb1=[lRoad[i+1][0],lRoad[i+1][1]-0.75,lRoad[i+1][2]];
      const rb0=[rRoad[i][0],rRoad[i][1]-0.75,rRoad[i][2]], rb1=[rRoad[i+1][0],rRoad[i+1][1]-0.75,rRoad[i+1][2]];
      const lp0=[lRoad[i][0],lRoad[i][1]+1.05,lRoad[i][2]], lp1=[lRoad[i+1][0],lRoad[i+1][1]+1.05,lRoad[i+1][2]];
      const rp0=[rRoad[i][0],rRoad[i][1]+1.05,rRoad[i][2]], rp1=[rRoad[i+1][0],rRoad[i+1][1]+1.05,rRoad[i+1][2]];
      pushQuadDir(gP,gN,gC,gU, lb0,rb0,rb1,lb1, 0,-1,0, 0.72,0.70,0.66, [0,u0],[1,u0],[1,u1],[0,u1]);
      pushQuadDir(gP,gN,gC,gU, lb0,lp0,lp1,lb1, mx,0,mz, 0.86,0.83,0.78, [u0,0],[u0,0.6],[u1,0.6],[u1,0]);
      pushQuadDir(gP,gN,gC,gU, rb0,rp0,rp1,rb1, -mx,0,-mz, 0.86,0.83,0.78, [u0,0],[u0,0.6],[u1,0.6],[u1,0]);
      continue;
    }

    // 3. Raised +16cm Paved Sidewalks + Vertical Granite Curb Faces + Hillside Retaining Walls!
    if (i >= swStart && i < swEnd) {
      const su0 = dists[i] / 6, su1 = dists[i + 1] / 6;
      // Left & right raised concrete paving slabs
      pushQuadDir(sP,sN,sC,sU, lSwOut[i], lSwIn[i], lSwIn[i+1], lSwOut[i+1], 0, 1, 0, 1, 1, 1, [0, su0], [1, su0], [1, su1], [0, su1]);
      pushQuadDir(sP,sN,sC,sU, rSwIn[i], rSwOut[i], rSwOut[i+1], rSwIn[i+1], 0, 1, 0, 1, 1, 1, [0, su0], [1, su0], [1, su1], [0, su1]);
      // Real 16cm vertical granite curb faces facing INTO roadway
      pushQuadDir(gP,gN,gC,gU, lRoad[i], lSwIn[i], lSwIn[i+1], lRoad[i+1], -mx, 0, -mz, 0.78, 0.75, 0.70, [su0, 0], [su0, 0.12], [su1, 0.12], [su1, 0]);
      pushQuadDir(gP,gN,gC,gU, rRoad[i], rSwIn[i], rSwIn[i+1], rRoad[i+1],  mx, 0,  mz, 0.78, 0.75, 0.70, [su0, 0], [su0, 0.12], [su1, 0.12], [su1, 0]);

      // Optional Solar glowing cyan LED strip right along the top curb bevel!
      if (solarOn && width >= 5.2) {
        const sTopL0=[lSwIn[i][0],lSwIn[i][1]+0.025,lSwIn[i][2]], sTopL1=[lSwIn[i+1][0],lSwIn[i+1][1]+0.025,lSwIn[i+1][2]];
        const sInL0=[lSwIn[i][0]+mx*0.22,lSwIn[i][1]+0.025,lSwIn[i][2]+mz*0.22], sInL1=[lSwIn[i+1][0]+mx*0.22,lSwIn[i+1][1]+0.025,lSwIn[i+1][2]+mz*0.22];
        const sTopR0=[rSwIn[i][0],rSwIn[i][1]+0.025,rSwIn[i][2]], sTopR1=[rSwIn[i+1][0],rSwIn[i+1][1]+0.025,rSwIn[i+1][2]];
        const sInR0=[rSwIn[i][0]-mx*0.22,rSwIn[i][1]+0.025,rSwIn[i][2]-mz*0.22], sInR1=[rSwIn[i+1][0]-mx*0.22,rSwIn[i+1][1]+0.025,rSwIn[i+1][2]-mz*0.22];
        pushQuadDir(slP,slN,slC,null, sInL0,sTopL0,sTopL1,sInL1, 0,1,0, 0.4,0.95,1.0);
        pushQuadDir(slP,slN,slC,null, sTopR0,sInR0,sInR1,sTopR1, 0,1,0, 0.4,0.95,1.0);
      }

      // Automatic Granite Retaining Wall whenever outer sidewalk sits > 0.22m above terrain (Porto cliffs!)
      const ylT = sample(lSwOut[i][0], lSwOut[i][2]), ylT1 = sample(lSwOut[i+1][0], lSwOut[i+1][2]);
      if (lSwOut[i][1] - ylT > 0.22 || lSwOut[i+1][1] - ylT1 > 0.22) {
        const drop0 = Math.min(ylT - 0.6, lSwOut[i][1] - 0.35), drop1 = Math.min(ylT1 - 0.6, lSwOut[i+1][1] - 0.35);
        pushQuadDir(gP,gN,gC,gU, [lSwOut[i][0],drop0,lSwOut[i][2]], lSwOut[i], lSwOut[i+1], [lSwOut[i+1][0],drop1,lSwOut[i+1][2]], mx, 0, mz, 0.72, 0.69, 0.64, [su0,0],[su0,1],[su1,1],[su1,0]);
      }
      const yrT = sample(rSwOut[i][0], rSwOut[i][2]), yrT1 = sample(rSwOut[i+1][0], rSwOut[i+1][2]);
      if (rSwOut[i][1] - yrT > 0.22 || rSwOut[i+1][1] - yrT1 > 0.22) {
        const drop0 = Math.min(yrT - 0.6, rSwOut[i][1] - 0.35), drop1 = Math.min(yrT1 - 0.6, rSwOut[i+1][1] - 0.35);
        pushQuadDir(gP,gN,gC,gU, [rSwOut[i][0],drop0,rSwOut[i][2]], rSwOut[i], rSwOut[i+1], [rSwOut[i+1][0],drop1,rSwOut[i+1][2]], -mx, 0, -mz, 0.72, 0.69, 0.64, [su0,0],[su0,1],[su1,1],[su1,0]);
      }
    }
  }
  return {
    road: makeBuf(rP, rN, rC, rU),
    sidewalk: sP.length ? makeBuf(sP, sN, sC, sU) : null,
    granite: gP.length ? makeBuf(gP, gN, gC, gU) : null,
    solar: slP.length ? makeBuf(slP, slN, slC, null) : null
  };
}

export function buildDisc(cx, cz, radius, y, colorHex, segs = 12) {
  const pos = [], nor = [], col = [], c = new THREE.Color(colorHex);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    pos.push(cx, y, cz, cx + Math.sin(a1) * radius, y, cz + Math.cos(a1) * radius, cx + Math.sin(a0) * radius, y, cz + Math.cos(a0) * radius);
    for (let k = 0; k < 3; k++) { nor.push(0, 1, 0); col.push(c.r, c.g, c.b); }
  }
  return makeBuf(pos, nor, col);
}

// Zebra Crosswalk + Dropped Yellow Tactile Blister Ramp Strips!
export function buildCrosswalk(cx, cz, dirX, dirZ, roadW, y) {
  const len = Math.hypot(dirX, dirZ) || 1, tx = dirX / len, tz = dirZ / len, nx = -tz, nz = tx;
  const pos = [], nor = [], col = [];
  const stripes = Math.max(4, Math.floor(roadW / 1.15)), hw = 0.24, hl = 1.15;
  for (let s = 0; s < stripes; s++) {
    const off = -roadW * 0.42 + (s / (stripes - 1)) * (roadW * 0.84);
    const sx = cx + nx * off, sz = cz + nz * off;
    pushQuadDir(pos, nor, col, null,
      [sx - tx*hl + nx*hw, y, sz - tz*hl + nz*hw], [sx - tx*hl - nx*hw, y, sz - tz*hl - nz*hw],
      [sx + tx*hl - nx*hw, y, sz + tz*hl - nz*hw], [sx + tx*hl + nx*hw, y, sz + tz*hl + nz*hw],
      0, 1, 0, 0.96, 0.95, 0.92);
  }
  // Yellow tactile paving curb ramps on both sides
  for (const side of [-1, 1]) {
    const rx = cx + nx * side * (roadW * 0.56), rz = cz + nz * side * (roadW * 0.56);
    pushQuadDir(pos, nor, col, null,
      [rx - tx*1.0 + nx*0.32, y+0.04, rz - tz*1.0 + nz*0.32], [rx - tx*1.0 - nx*0.32, y+0.04, rz - tz*1.0 - nz*0.32],
      [rx + tx*1.0 - nx*0.32, y+0.04, rz + tz*1.0 - nz*0.32], [rx + tx*1.0 + nx*0.32, y+0.04, rz + tz*1.0 + nz*0.32],
      0, 1, 0, 0.90, 0.72, 0.22);
  }
  return makeBuf(pos, nor, col);
}

// NEW Phase 7: Solid Stepped Staircases + Granite Cheek Walls + Tubular Brushed-Steel Handrails!
export function buildSteps(pts, width, sample) {
  const sP=[], sN=[], sC=[], mP=[], mN=[], mC=[];
  const a = pts[0], b = pts[pts.length - 1], ya = sample(a[0], a[1]), yb = sample(b[0], b[1]);
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.8) return null;
  const count = Math.max(5, Math.min(54, Math.round(Math.max(Math.abs(yb - ya) / 0.17, len / 0.42))));
  const hw = width * 0.5, nx = -dz / len, nz = dx / len, tx = dx / len, tz = dz / len;

  for (let i = 0; i < count; i++) {
    const t0 = i / count, t1 = (i + 1) / count;
    const x0 = lerp(a[0], b[0], t0), z0 = lerp(a[1], b[1], t0), x1 = lerp(a[0], b[0], t1), z1 = lerp(a[1], b[1], t1);
    const yTop = lerp(ya, yb, t1) + 0.24, yBot = lerp(ya, yb, t0) + 0.04;
    // Horizontal tread
    pushQuadDir(sP,sN,sC,null, [x0+nx*hw,yTop,z0+nz*hw], [x0-nx*hw,yTop,z0-nz*hw], [x1-nx*hw,yTop,z1-nz*hw], [x1+nx*hw,yTop,z1+nz*hw], 0,1,0, 0.84,0.80,0.74);
    // Vertical riser face
    const risDir = yb >= ya ? -1 : 1;
    pushQuadDir(sP,sN,sC,null, [x0+nx*hw,yBot,z0+nz*hw], [x0-nx*hw,yBot,z0-nz*hw], [x0-nx*hw,yTop,z0-nz*hw], [x0+nx*hw,yTop,z0+nz*hw], tx*risDir,0,tz*risDir, 0.68,0.65,0.60);
  }
  // Granite side stringers + brushed-steel tubular handrail beams & posts
  for (const side of [-1, 1]) {
    const ox = nx * side * (hw + 0.14), oz = nz * side * (hw + 0.14);
    pushQuadDir(sP,sN,sC,null, [a[0]+ox,ya-0.4,a[1]+oz], [a[0]+ox,ya+0.48,a[1]+oz], [b[0]+ox,yb+0.48,b[1]+oz], [b[0]+ox,yb-0.4,b[1]+oz], nx*side,0,nz*side, 0.72,0.69,0.64);
    // Handrail top bar
    const rx0=a[0]+ox, rz0=a[1]+oz, rx1=b[0]+ox, rz1=b[1]+oz, ry0=ya+1.16, ry1=yb+1.16;
    const hLen = Math.hypot(rx1-rx0, ry1-ry0, rz1-rz0);
    const bar = new THREE.CylinderGeometry(0.035, 0.035, hLen, 5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), new THREE.Vector3(rx1-rx0, ry1-ry0, rz1-rz0).normalize());
    bar.applyQuaternion(q); bar.translate((rx0+rx1)*0.5, (ry0+ry1)*0.5, (rz0+rz1)*0.5);
    const ni = bar.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array;
    for (let k=0;k<p.length;k+=3){ mP.push(p[k],p[k+1],p[k+2]); mN.push(n[k],n[k+1],n[k+2]); mC.push(0.75,0.78,0.82); }
    bar.dispose(); ni.dispose();
  }
  return { stone: makeBuf(sP, sN, sC), rail: makeBuf(mP, mN, mC) };
}

// NEW Phase 7: Waterfront Coursed Granite Harbor Quay / Seawall!
export function buildSeawalls(waters, sample, half) {
  const pos=[], nor=[], col=[], uv=[];
  for (const wt of waters || []) {
    if (!wt.closed || wt.pts.length < 3) continue;
    for (const run of clipPolyline([...wt.pts, wt.pts[0]], half - 0.5)) {
      for (let i = 0; i < run.length - 1; i++) {
        const a = run[i], b = run[i+1], dx=b[0]-a[0], dz=b[1]-a[1], l=Math.hypot(dx,dz);
        if (l < 1.5) continue;
        const ya = sample(a[0], a[1]), yb = sample(b[0], b[1]);
        const topA = ya + 1.05, topB = yb + 1.05, botA = ya - 1.2, botB = yb - 1.2;
        const nx = -dz / l, nz = dx / l;
        pushQuadDir(pos,nor,col,uv, [a[0],botA,a[1]], [a[0],topA,a[1]], [b[0],topB,b[1]], [b[0],botB,b[1]], nx,0,nz, 0.78,0.76,0.72, [0,0],[0,0.8],[l/6,0.8],[l/6,0]);
        pushQuadDir(pos,nor,col,uv, [a[0]-nx*0.4,topA,a[1]-nz*0.4], [a[0]+nx*0.4,topA,a[1]+nz*0.4], [b[0]+nx*0.4,topB,b[1]+nz*0.4], [b[0]-nx*0.4,topB,b[1]-nz*0.4], 0,1,0, 0.85,0.82,0.76, [0,0],[0.2,0],[0.2,l/6],[0,l/6]);
      }
    }
  }
  return pos.length ? makeBuf(pos, nor, col, uv) : null;
}

export function distToSegment(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  if (l2 < 1e-6) return Math.hypot(px - a[0], pz - a[1]);
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz));
}
