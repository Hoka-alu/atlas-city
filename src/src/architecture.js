import * as THREE from 'three';
import { hashStr, mulberry32 } from './projection.js';
import { distToSegment } from './roads.js';

function signedAreaXZ(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

function aabbOf(pts) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ, w: maxX - minX, d: maxZ - minZ };
}

function aabbOverlapRatio(a, b) {
  const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const oz = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
  const inter = ox * oz;
  const minArea = Math.max(1, Math.min(a.w * a.d, b.w * b.d));
  return inter / minArea;
}

function insetPoly(pts, dist) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
    const d1x = cur[0] - prev[0], d1z = cur[1] - prev[1], l1 = Math.hypot(d1x, d1z) || 1;
    const d2x = next[0] - cur[0], d2z = next[1] - cur[1], l2 = Math.hypot(d2x, d2z) || 1;
    // CCW polygon viewed from +Y => inward normal of edge (a->b) is (+dz, -dx)
    const n1x = d1z / l1, n1z = -d1x / l1;
    const n2x = d2z / l2, n2z = -d2x / l2;
    const bx = n1x + n2x, bz = n1z + n2z, bl = Math.hypot(bx, bz) || 1;
    const mx = bx / bl, mz = bz / bl;
    const scale = Math.min(1.9, 1 / Math.max(0.45, mx * n2x + mz * n2z));
    out.push([cur[0] + mx * dist * scale, cur[1] + mz * dist * scale]);
  }
  return out;
}

// Compute Oriented Minimum Bounding Box from longest edge for crisp Hip/Gable roofs!
function computeOBB(pts) {
  let bestLen = 0, ax = 1, az = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
    const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (l > bestLen) { bestLen = l; ax = (p1[0] - p0[0]) / l; az = (p1[1] - p0[1]) / l; }
  }
  const bx = -az, bz = ax;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ax + z * az, v = x * bx + z * bz;
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  return { ax, az, bx, bz, minU, maxU, minV, maxV, lenU: maxU - minU, lenV: maxV - minV };
}

function pushTri(pos, nor, col, a, b, c, cr, cg, cb, uv = null, uva = null, uvb = null, uvc = null) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let k = 0; k < 3; k++) { nor.push(nx, ny, nz); col.push(cr, cg, cb); }
  if (uv && uva) uv.push(uva[0], uva[1], uvb[0], uvb[1], uvc[0], uvc[1]);
}

function pushBox(pos, nor, col, x, y, z, w, h, d, angY, cr, cg, cb, uv = null) {
  const g = new THREE.BoxGeometry(w, h, d); g.rotateY(angY); g.translate(x, y, z);
  const ni = g.toNonIndexed();
  const p = ni.attributes.position.array, n = ni.attributes.normal.array, u = ni.attributes.uv?.array;
  for (let i = 0; i < p.length; i += 3) { pos.push(p[i], p[i+1], p[i+2]); nor.push(n[i], n[i+1], n[i+2]); col.push(cr, cg, cb); }
  if (uv && u) for (let i = 0; i < u.length; i++) uv.push(u[i]);
  g.dispose(); ni.dispose();
}

export function buildArchitecture({ buildings, roads, parks, waters, lots, places, roadSegs, sample, half, sizeM, centerLat, centerLon, infillOn }) {
  // 1. Strict Deduplication & Sliver Rejection (KILLS OVT/OSM wall z-fighting & thin chimneys!)
  const cleanList = [];
  const acceptedBoxes = [];
  // Prioritize real OSM -> OVT -> VIDA
  const sorted = [...(buildings || [])].sort((a, b) => {
    const rank = s => s === 'osm' ? 0 : (s === 'ovt' ? 1 : (s === 'ovt-part' ? 3 : 2));
    return rank(a.source) - rank(b.source);
  });

  for (const b of sorted) {
    if (!b.pts || b.pts.length < 3) continue;
    const pts = b.pts.map(p => [p[0], p[1]]);
    const sa = signedAreaXZ(pts);
    const area = Math.abs(sa);
    if (area < 16) continue;
    if (sa > 0) pts.reverse(); // GUARANTEE CCW from +Y -> 100% outward wall normals!

    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    if (Math.abs(cx) > half + 8 || Math.abs(cz) > half + 8) continue;

    const bb = aabbOf(pts);
    const minSide = Math.min(bb.w, bb.d);
    if (minSide < 3.2) continue; // Kill razor-thin chimney/wall slivers!

    // Skip OVT/VIDA polygons that collide with already-accepted buildings!
    let overlap = false;
    for (const ab of acceptedBoxes) {
      if (aabbOverlapRatio(bb, ab.bb) > 0.34) { overlap = true; break; }
      if (pointInPoly(cx, cz, ab.pts)) { overlap = true; break; }
    }
    if (overlap) continue;

    const h = (b.height > 75 && area < 120) ? 22 : Math.min(130, b.height);
    const src = b.source === 'ovt' ? 'OVT' : (b.source === 'ovt-part' ? 'OVT-P' : (b.source === 'vida' ? 'VIDA' : '#' + b.id));
    acceptedBoxes.push({ bb, pts });
    cleanList.push({ ...b, pts, cx, cz, area, h, bb, src });
  }

  // 2. Smart Parcel Infill (strictly clears all accepted real buildings, roads, parks, water!)
  let infCount = 0;
  const extraTrees = [];
  if (infillOn) {
    const rndInf = mulberry32(hashStr(`${centerLat}_${centerLon}`));
    const step = sizeM <= 450 ? 28 : 34;
    for (let gx = -half + 20; gx <= half - 20; gx += step) for (let gz = -half + 20; gz <= half - 20; gz += step) {
      if (cleanList.length >= 290) break;
      const x = gx + (rndInf() - 0.5) * 10, z = gz + (rndInf() - 0.5) * 10;
      if ((parks || []).some(p => pointInPoly(x, z, p.pts)) || (waters || []).some(w => w.closed && pointInPoly(x, z, w.pts)) || (lots || []).some(l => pointInPoly(x, z, l.pts))) continue;
      let minD = Infinity, roadAng = 0;
      for (const seg of roadSegs) { const d = distToSegment(x, z, seg.a, seg.b) - seg.w * 0.5; if (d < minD) { minD = d; roadAng = Math.atan2(seg.b[1] - seg.a[1], seg.b[0] - seg.a[0]); } }
      if (minD < 10.5 || rndInf() > 0.72) continue;
      const bw = 9 + rndInf() * 11, bd = 8 + rndInf() * 10, cs = Math.cos(roadAng), sn = Math.sin(roadAng);
      const pts = [[-bw/2,-bd/2],[bw/2,-bd/2],[bw/2,bd/2],[-bw/2,bd/2]].map(([lx, lz]) => [x + lx*cs - lz*sn, z + lx*sn + lz*cs]);
      if (signedAreaXZ(pts) > 0) pts.reverse();
      const bb = aabbOf(pts);
      if (acceptedBoxes.some(ab => aabbOverlapRatio(bb, ab.bb) > 0.08 || pointInPoly(x, z, ab.pts))) continue;
      const h = minD < 26 && rndInf() < 0.28 ? 16 + rndInf() * 20 : 6.2 + rndInf() * 7.5;
      acceptedBoxes.push({ bb, pts });
      cleanList.push({ id: `INF-${cleanList.length}`, pts, cx: x, cz: z, area: bw * bd, h, type: h > 15 ? 'commercial' : 'residential', bb, src: 'Infill' });
      infCount++;
      if (rndInf() < 0.45) extraTrees.push([x + bw * 0.72, z + bd * 0.6]);
    }
  }

  // Output flat typed buffers (1 draw call for ALL Interior Mapping walls!)
  const wPos = [], wNor = [], wCol = [], wUv = [], wTan = [], wStyle = [], wLocH = [];
  const rPos = [], rNor = [], rCol = [], rUv = [];
  const dPos = [], dNor = [], dCol = []; // Detail: AC units, downspouts, balconies, coping, HVAC
  const aPos = [], aNor = [], aCol = [], aUv = []; // Striped Canvas Awnings
  const padGeos = [], aoSkirts = [], meta = [];

  const wallPal = [0xefe6d8, 0xe4d3be, 0xd9bfaa, 0xcfd7de, 0xe6d4be, 0xdcb89d];
  const terraPal = [0xb35d40, 0x9e5138, 0x804f3f, 0x5d646b];
  const awnPal = [0xc2483a, 0x26747e, 0xd49638, 0x354d73];

  for (const b of cleanList) {
    const rnd = mulberry32(hashStr(String(b.id)));
    const pts = b.pts, h = b.h, area = b.area;
    let minY = Infinity, maxY = -Infinity;
    for (const [x, z] of pts) { const y = sample(x, z); if (y < minY) minY = y; if (y > maxY) maxY = y; }
    const baseY = minY - 4.0, topY = maxY + h;
    meta.push({ src: b.src, type: b.type, h, area, cx: b.cx, cz: b.cz });

    // Contact AO ground apron
    const sk = new THREE.Shape();
    pts.forEach(([x, z], i) => { const ox = b.cx + (x - b.cx) * 1.12, oz = b.cz + (z - b.cz) * 1.12; if (i === 0) sk.moveTo(ox, -oz); else sk.lineTo(ox, -oz); });
    const skg = new THREE.ShapeGeometry(sk); skg.rotateX(-Math.PI / 2); skg.translate(0, minY + 0.06, 0); aoSkirts.push(skg.toNonIndexed());

    const isOffice = h >= 22 || /office|commercial|hotel|bank/i.test(b.type);
    const isRes = !isOffice && (area < 360 || /house|residential|apartment/i.test(b.type));
    const styleId = isOffice ? 0 : (isRes ? 1 : 2);
    const bayW = isOffice ? 3.8 : 4.2;
    const flH = isOffice ? 3.4 : 3.2;
    const uvShift = rnd() * 4.0;
    const wt = new THREE.Color(isOffice ? 0xdbe5ee : wallPal[Math.floor(rnd() * wallPal.length)]);

    // Build exact CCW Exterior Walls + Tangent Space + Downspouts + AC Units + Balconies!
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 0.35) continue;
      const tx = dx / len, tz = dz / len;
      const nx = -tz, nz = tx; // verified outward normal for CCW from +Y!
      const angY = -Math.atan2(dz, dx);

      const p0 = [a[0], baseY, a[1]], p1 = [c[0], baseY, c[1]], p2 = [c[0], topY, c[1]], p3 = [a[0], topY, a[1]];
      const u0 = uvShift, u1 = uvShift + len / bayW;
      const v0 = (baseY - maxY) / flH, v1 = (topY - maxY) / flH;
      const aoBot = 0.72, aoTop = 1.0;

      // Two outward CCW triangles
      const verts = [p0, p1, p2, p0, p2, p3];
      const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]];
      const locHs = [baseY - maxY, baseY - maxY, h, baseY - maxY, h, h];
      const aos = [aoBot, aoBot, aoTop, aoBot, aoTop, aoTop];
      for (let k = 0; k < 6; k++) {
        wPos.push(verts[k][0], verts[k][1], verts[k][2]);
        wNor.push(nx, 0, nz);
        wCol.push(wt.r * aos[k], wt.g * aos[k], wt.b * aos[k]);
        wUv.push(uvs[k][0], uvs[k][1]);
        wTan.push(tx, 0, tz);
        wStyle.push(styleId);
        wLocH.push(locHs[k]);
      }

      // Corner vertical rain downspout (every 2nd edge on low/mid buildings)
      if (i % 2 === 0 && h < 45) {
        pushBox(dPos, dNor, dCol, a[0] + nx * 0.08, maxY + h * 0.5, a[1] + nz * 0.08, 0.11, h, 0.11, angY, 0.25, 0.27, 0.30);
      }

      // Ground-floor striped canvas awning flush on storefront walls!
      if (len >= 5.5 && len <= 42 && h >= 5.5 && rnd() > 0.42 && i < 2) {
        const awW = Math.min(len * 0.72, 11.5);
        const mx = (a[0] + c[0]) * 0.5 + nx * 0.68, mz = (a[1] + c[1]) * 0.5 + nz * 0.68;
        const ac = new THREE.Color(awnPal[Math.floor(rnd() * awnPal.length)]);
        const ag = new THREE.BoxGeometry(awW, 0.14, 1.45); ag.rotateX(0.34); ag.rotateY(angY); ag.translate(mx, maxY + 3.65, mz);
        const ni = ag.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array, u = ni.attributes.uv.array;
        for (let k = 0; k < p.length; k += 3) { aPos.push(p[k], p[k+1], p[k+2]); aNor.push(n[k], n[k+1], n[k+2]); aCol.push(ac.r, ac.g, ac.b); }
        for (let k = 0; k < u.length; k++) aUv.push(u[k]);
        ag.dispose(); ni.dispose();
      }

      // Wall-mounted AC condenser cages & Juliet balconies on residential/mid facades!
      if (!isOffice && len >= 6.0 && h >= 6.5 && rnd() > 0.38) {
        const acX = (a[0] + c[0]) * 0.5 + nx * 0.20, acZ = (a[1] + c[1]) * 0.5 + nz * 0.20;
        const floors = Math.min(4, Math.floor(h / 3.4));
        for (let f = 1; f < floors; f++) {
          const fy = maxY + f * 3.3 + 1.25;
          if (rnd() > 0.55) pushBox(dPos, dNor, dCol, acX + tx * (len * 0.22), fy, acZ + tz * (len * 0.22), 0.88, 0.56, 0.38, angY, 0.78, 0.79, 0.77);
          if (isRes && f >= 1 && rnd() > 0.5) pushBox(dPos, dNor, dCol, acX, maxY + f * 3.2 + 0.85, acZ, 2.2, 0.9, 0.42, angY, 0.26, 0.27, 0.30);
        }
      }
    }

    // 3. ROOFS — True Hip/Gable w/ Overhanging Eaves & Soffits OR Raised Parapets + Solar/HVAC!
    const isSmallHouse = area < 360 && h < 14.5;
    if (isSmallHouse) {
      const rc = new THREE.Color(terraPal[Math.floor(rnd() * terraPal.length)]);
      const obb = computeOBB(pts);
      const isRect = pts.length === 4 || (area / Math.max(1, obb.lenU * obb.lenV) > 0.80);

      if (isRect) {
        const e = 0.42; // 42cm overhanging eave!
        const u0 = obb.minU - e, u1 = obb.maxU + e, v0 = obb.minV - e, v1 = obb.maxV + e;
        const um = 0.5 * (u0 + u1), vm = 0.5 * (v0 + v1);
        const ridgeH = Math.min(3.8, Math.min(obb.lenU, obb.lenV) * 0.30);
        const isHip = rnd() < 0.58;
        const inset = isHip ? Math.min((u1 - u0) * 0.42, (v1 - v0) * 0.50) : 0;
        const toW = (u, v, y) => [u * obb.ax + v * obb.bx, y, u * obb.az + v * obb.bz];
        const c0 = toW(u0, v0, topY), c1 = toW(u1, v0, topY), c2 = toW(u1, v1, topY), c3 = toW(u0, v1, topY);
        const r0 = toW(u0 + inset, vm, topY + ridgeH), r1 = toW(u1 - inset, vm, topY + ridgeH);
        // Sloped roof planes with outward normals (+Y)
        pushTri(rPos, rNor, rCol, c0, c1, r1, rc.r, rc.g, rc.b, rUv, [0,0], [2,0], [2,1]);
        pushTri(rPos, rNor, rCol, c0, r1, r0, rc.r, rc.g, rc.b, rUv, [0,0], [2,1], [0,1]);
        pushTri(rPos, rNor, rCol, c2, c3, r0, rc.r, rc.g, rc.b, rUv, [0,0], [2,0], [2,1]);
        pushTri(rPos, rNor, rCol, c2, r0, r1, rc.r, rc.g, rc.b, rUv, [0,0], [2,1], [0,1]);
        // Hip triangles vs Gable stucco end walls!
        const endCol = isHip ? [rc.r, rc.g, rc.b] : [wt.r * 0.92, wt.g * 0.92, wt.b * 0.92];
        pushTri(rPos, rNor, rCol, c3, c0, r0, endCol[0], endCol[1], endCol[2], rUv, [0,0], [1,0], [0.5,1]);
        pushTri(rPos, rNor, rCol, c1, c2, r1, endCol[0], endCol[1], endCol[2], rUv, [0,0], [1,0], [0.5,1]);
        // Dark soffit underside sealing overhanging eaves cleanly!
        pushTri(dPos, dNor, dCol, c0, c2, c1, 0.22, 0.20, 0.18);
        pushTri(dPos, dNor, dCol, c0, c3, c2, 0.22, 0.20, 0.18);
      } else {
        // Concave L/T-shape Straight-Skeleton-Inspired Inset Pitched Roof!
        const outer = insetPoly(pts, -0.36); // overhanging eave ring
        const inner = insetPoly(pts, Math.min(2.2, Math.min(b.bb.w, b.bb.d) * 0.28));
        const rh = Math.min(3.4, Math.sqrt(area) * 0.20);
        for (let i = 0; i < pts.length; i++) {
          const j = (i + 1) % pts.length;
          const a = [outer[i][0], topY, outer[i][1]], c = [outer[j][0], topY, outer[j][1]];
          const d = [inner[j][0], topY + rh, inner[j][1]], e2 = [inner[i][0], topY + rh, inner[i][1]];
          pushTri(rPos, rNor, rCol, a, c, d, rc.r, rc.g, rc.b, rUv, [0,0], [1,0], [1,1]);
          pushTri(rPos, rNor, rCol, a, d, e2, rc.r, rc.g, rc.b, rUv, [0,0], [1,1], [0,1]);
        }
        const capSh = new THREE.Shape(); inner.forEach(([x, z], i) => { if (i === 0) capSh.moveTo(x, -z); else capSh.lineTo(x, -z); });
        try {
          const cg = new THREE.ShapeGeometry(capSh); cg.rotateX(-Math.PI / 2); cg.translate(0, topY + rh, 0);
          const ni = cg.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array;
          for (let k = 0; k < p.length; k += 3) { rPos.push(p[k], p[k+1], p[k+2]); rNor.push(n[k], n[k+1], n[k+2]); rCol.push(rc.r*0.92, rc.g*0.92, rc.b*0.92); }
          for (let k = 0; k < p.length; k += 9) { rUv.push(0,0,1,0,0,1); }
          cg.dispose(); ni.dispose();
        } catch {}
      }
    } else {
      // Flat Commercial/Office Roof + Raised 0.85m Perimeter Parapet Wall + Penthouse/HVAC/Solar!
      const flatCol = new THREE.Color(isOffice ? 0x565e66 : 0x767068);
      const rsh = new THREE.Shape(); pts.forEach(([x, z], i) => { if (i === 0) rsh.moveTo(x, -z); else rsh.lineTo(x, -z); });
      try {
        const rg = new THREE.ShapeGeometry(rsh); rg.rotateX(-Math.PI / 2); rg.translate(0, topY, 0);
        const ni = rg.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array;
        for (let k = 0; k < p.length; k += 3) { rPos.push(p[k], p[k+1], p[k+2]); rNor.push(n[k], n[k+1], n[k+2]); rCol.push(flatCol.r, flatCol.g, flatCol.b); }
        for (let k = 0; k < p.length; k += 9) rUv.push(0,0,1,0,0,1);
        rg.dispose(); ni.dispose();
      } catch {}
      // Raised coping parapet walls around roof perimeter
      for (let i = 0; i < pts.length; i++) {
        const p0 = pts[i], p1 = pts[(i + 1) % pts.length], dx = p1[0] - p0[0], dz = p1[1] - p0[1], len = Math.hypot(dx, dz);
        if (len >= 0.8) pushBox(dPos, dNor, dCol, (p0[0]+p1[0])*0.5, topY + 0.42, (p0[1]+p1[1])*0.5, len, 0.85, 0.36, -Math.atan2(dz, dx), 0.78, 0.75, 0.70);
      }
      if (area > 180) {
        pushBox(dPos, dNor, dCol, b.cx + 1.8, topY + 1.15, b.cz - 1.2, 3.8, 2.3, 3.0, 0, 0.72, 0.70, 0.68); // elevator penthouse
        const tk = new THREE.CylinderGeometry(1.15, 1.15, 2.3, 8); tk.translate(b.cx - 2.4, topY + 1.15, b.cz + 1.8);
        const ni = tk.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array;
        for (let k = 0; k < p.length; k += 3) { dPos.push(p[k], p[k+1], p[k+2]); dNor.push(n[k], n[k+1], n[k+2]); dCol.push(0.84, 0.85, 0.87); }
        tk.dispose(); ni.dispose();
        // Angled blue solar panel array
        pushBox(dPos, dNor, dCol, b.cx, topY + 0.5, b.cz - 3.6, 5.2, 0.14, 2.2, 0, 0.18, 0.30, 0.52);
        if (h >= 24 && area >= 220) { const pd = new THREE.PlaneGeometry(12, 12); pd.rotateX(-Math.PI / 2); pd.translate(b.cx, topY + 0.25, b.cz); padGeos.push(pd.toNonIndexed()); }
      }
    }
  }

  // 4. WALL-SNAPPED Real-World Overture Business Signboards (ZERO floating signs!)
  const signGeos = [];
  if (places && places.length && cleanList.length) {
    places.slice(0, 16).forEach((pl, idx) => {
      // Find exact closest wall edge across nearest buildings
      let best = null, bd = 28;
      for (const b of cleanList) {
        if (Math.hypot(pl.x - b.cx, pl.z - b.cz) > 45) continue;
        for (let i = 0; i < b.pts.length; i++) {
          const a = b.pts[i], c = b.pts[(i + 1) % b.pts.length];
          const dx = c[0] - a[0], dz = c[1] - a[1], l2 = dx * dx + dz * dz; if (l2 < 16) continue;
          const t = Math.max(0.2, Math.min(0.8, ((pl.x - a[0]) * dx + (pl.z - a[1]) * dz) / l2));
          const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(pl.x - px, pl.z - pz);
          if (d < bd) { bd = d; const l = Math.sqrt(l2); best = { px, pz, nx: -dz / l, nz: dx / l, angY: Math.atan2(-dz / l, dx / l) }; }
        }
      }
      if (!best) return;
      const g = new THREE.PlaneGeometry(4.4, 1.1).toNonIndexed();
      const col = idx % 2, row = Math.floor(idx / 2);
      const u0 = col * 0.5, u1 = u0 + 0.5, v1 = 1 - row * 0.125, v0 = v1 - 0.125;
      const uv = g.attributes.uv;
      uv.setXY(0,u0,v1); uv.setXY(1,u0,v0); uv.setXY(2,u1,v1); uv.setXY(3,u0,v0); uv.setXY(4,u1,v0); uv.setXY(5,u1,v1);
      g.rotateY(Math.atan2(best.nx, best.nz));
      g.translate(best.px + best.nx * 0.20, sample(best.px, best.pz) + 4.35, best.pz + best.nz * 0.20);
      signGeos.push(g);
    });
  }

  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
  wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNor, 3));
  wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wCol, 3));
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
  wallGeo.setAttribute('aTangent', new THREE.Float32BufferAttribute(wTan, 3));
  wallGeo.setAttribute('aStyle', new THREE.Float32BufferAttribute(wStyle, 1));
  wallGeo.setAttribute('aLocalH', new THREE.Float32BufferAttribute(wLocH, 1));

  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rNor, 3));
  roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(rCol, 3));
  roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
  detailGeo.setAttribute('normal', new THREE.Float32BufferAttribute(dNor, 3));
  detailGeo.setAttribute('color', new THREE.Float32BufferAttribute(dCol, 3));

  const awningGeo = new THREE.BufferGeometry();
  awningGeo.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3));
  awningGeo.setAttribute('normal', new THREE.Float32BufferAttribute(aNor, 3));
  awningGeo.setAttribute('color', new THREE.Float32BufferAttribute(aCol, 3));
  awningGeo.setAttribute('uv', new THREE.Float32BufferAttribute(aUv, 2));

  return {
    wallGeo, roofGeo, detailGeo, awningGeo,
    padGeos, aoSkirts, signGeos,
    meta, count: cleanList.length, infCount, extraTrees
  };
}
