// MORPHO-ARCH M1 Integration: wires geometry.js WSS roofs (hip/gable/mansard/shed/flat),
// valley flashing (Q37), safe pointInPoly rooftop props (Q128), stepped cliff plinths (Q28),
// arc-length continuous UVs (Q30), & zero-error telemetry (Q69) into the live renderer!
import * as THREE from 'three';
import { hashStr, mulberry32 } from './projection.js';
import { distToSegment } from './roads.js';
import {
  signedAreaXZ, pointInPoly, cleanPolygon, computeOBB,
  computeSteppedPlinth, buildContinuousArcUVs, sampleSafeRoofPoint, computeWSSRoof
} from './gudeye/arch/geometry.js';

function aabbOf(pts) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  return { minX, maxX, minZ, maxZ, w: maxX - minX, d: maxZ - minZ };
}
function aabbOverlapRatio(a, b) {
  const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const oz = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));
  return (ox * oz) / Math.max(1, Math.min(a.w * a.d, b.w * b.d));
}
function pushTriOut(pos, nor, col, a, b, c, cr, cg, cb, uv = null, dirVec = [0, 1, 0]) {
  let v1 = b, v2 = c;
  const ux = v1[0]-a[0], uy = v1[1]-a[1], uz = v1[2]-a[2];
  const vx = v2[0]-a[0], vy = v2[1]-a[1], vz = v2[2]-a[2];
  let nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;
  if (nx*dirVec[0] + ny*dirVec[1] + nz*dirVec[2] < 0) { v1 = c; v2 = b; nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  pos.push(a[0],a[1],a[2], v1[0],v1[1],v1[2], v2[0],v2[1],v2[2]);
  for (let k = 0; k < 3; k++) { nor.push(nx, ny, nz); col.push(cr, cg, cb); }
  if (uv) uv.push(a[0]/8,a[2]/8, v1[0]/8,v1[2]/8, v2[0]/8,v2[2]/8);
}
function pushGeo(pos, nor, col, g, cr, cg, cb, uv = null) {
  const ni = g.toNonIndexed(), p = ni.attributes.position.array, n = ni.attributes.normal.array;
  for (let i = 0; i < p.length; i += 3) { pos.push(p[i],p[i+1],p[i+2]); nor.push(n[i],n[i+1],n[i+2]); col.push(cr,cg,cb); }
  if (uv) for (let i = 0; i < p.length; i += 3) uv.push(p[i]/6, p[i+2]/6);
  g.dispose(); ni.dispose();
}
function pushBox(pos, nor, col, x, y, z, w, h, d, angY, cr, cg, cb) {
  const g = new THREE.BoxGeometry(w, h, d); g.rotateY(angY); g.translate(x, y, z);
  pushGeo(pos, nor, col, g, cr, cg, cb);
}
function pushLineBeam(pos, nor, col, a, b, rad, cr, cg, cb) {
  const dx=b[0]-a[0], dy=b[1]-a[1], dz=b[2]-a[2], len=Math.hypot(dx,dy,dz);
  if (len < 0.2) return;
  const g = new THREE.CylinderGeometry(rad, rad, len, 4);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), new THREE.Vector3(dx/len, dy/len, dz/len)));
  g.translate((a[0]+b[0])*0.5, (a[1]+b[1])*0.5, (a[2]+b[2])*0.5);
  pushGeo(pos, nor, col, g, cr, cg, cb);
}

export function buildArchitecture({ buildings, parks, waters, lots, places, roadSegs, sample, half, sizeM, centerLat, centerLon, infillOn }) {
  const cleanList = [], acceptedBoxes = [];
  const sorted = [...(buildings || [])].sort((a, b) => {
    const r = s => s === 'osm' ? 0 : (s === 'ovt' ? 1 : (s === 'ovt-part' ? 3 : 2));
    return r(a.source) - r(b.source);
  });

  // Q67: Robust polygon hygiene + OBB sliver filter + overlap dedup
  for (const b of sorted) {
    const pts = cleanPolygon(b.pts, 0.25, 0.06);
    if (pts.length < 3) continue;
    const area = Math.abs(signedAreaXZ(pts));
    if (area < 18) continue;
    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    if (Math.abs(cx) > half + 8 || Math.abs(cz) > half + 8) continue;
    const obbPre = computeOBB(pts), minSpan = Math.min(obbPre.lenU, obbPre.lenV), maxSpan = Math.max(obbPre.lenU, obbPre.lenV);
    const h = (b.height > 75 && area < 140) ? 22 : Math.min(130, b.height);
    if (minSpan < 4.2 || (maxSpan / Math.max(0.1, minSpan) > 7.5 && h > 16)) continue;
    const bb = aabbOf(pts);
    let overlap = false;
    for (const ab of acceptedBoxes) { if (aabbOverlapRatio(bb, ab.bb) > 0.34 || pointInPoly(cx, cz, ab.pts)) { overlap = true; break; } }
    if (overlap) continue;
    acceptedBoxes.push({ bb, pts });
    cleanList.push({ ...b, pts, cx, cz, area, h, bb, obb: obbPre, src: b.source === 'ovt' ? 'OVT' : (b.source === 'ovt-part' ? 'OVT-P' : '#' + b.id) });
  }

  let infCount = 0; const extraTrees = [];
  if (infillOn) {
    const rndInf = mulberry32(hashStr(`${centerLat}_${centerLon}`)), step = sizeM <= 450 ? 28 : 34;
    for (let gx = -half + 20; gx <= half - 20; gx += step) for (let gz = -half + 20; gz <= half - 20; gz += step) {
      if (cleanList.length >= 290) break;
      const x = gx + (rndInf() - 0.5) * 10, z = gz + (rndInf() - 0.5) * 10;
      if ((parks||[]).some(p=>pointInPoly(x,z,p.pts)) || (waters||[]).some(w=>w.closed&&pointInPoly(x,z,w.pts)) || (lots||[]).some(l=>pointInPoly(x,z,l.pts))) continue;
      let minD = Infinity, roadAng = 0;
      for (const seg of roadSegs) { const d = distToSegment(x,z,seg.a,seg.b) - seg.w*0.5; if (d < minD) { minD = d; roadAng = Math.atan2(seg.b[1]-seg.a[1], seg.b[0]-seg.a[0]); } }
      if (minD < 11.0 || rndInf() > 0.72) continue;
      const bw = 9 + rndInf()*11, bd = 8 + rndInf()*10, cs = Math.cos(roadAng), sn = Math.sin(roadAng);
      const pts = cleanPolygon([[-bw/2,-bd/2],[bw/2,-bd/2],[bw/2,bd/2],[-bw/2,bd/2]].map(([lx,lz]) => [x+lx*cs-lz*sn, z+lx*sn+lz*cs]));
      const bb = aabbOf(pts); if (acceptedBoxes.some(ab => aabbOverlapRatio(bb, ab.bb) > 0.08 || pointInPoly(x, z, ab.pts))) continue;
      const h = minD < 26 && rndInf() < 0.28 ? 16 + rndInf()*20 : 6.2 + rndInf()*7.5;
      acceptedBoxes.push({ bb, pts });
      cleanList.push({ id: `INF-${cleanList.length}`, pts, cx: x, cz: z, area: bw*bd, h, type: h > 15 ? 'commercial' : 'residential', bb, obb: computeOBB(pts), src: 'Infill' });
      infCount++; if (rndInf() < 0.45) extraTrees.push([x + bw*0.72, z + bd*0.6]);
    }
  }

  const wPos=[],wNor=[],wCol=[],wUv=[],wTan=[],wStyle=[],wLocH=[],wBldgIdx=[];
  const rPos=[],rNor=[],rCol=[],rUv=[], dPos=[],dNor=[],dCol=[];
  const aPos=[],aNor=[],aCol=[],aUv=[], padGeos=[], aoSkirts=[], spillGeos=[], meta=[];
  const wallPal=[0xefe6d8,0xe4d3be,0xd9bfaa,0xcfd7de,0xe6d4be,0xdcb89d];
  const terraPal=[0xb35f42,0xa2543b,0x8a5443,0x626a72];
  const awnPal=[0xc2483a,0x26747e,0xd49638,0x354d73];
  const wssStats = { roofs: 0, bad: 0, ridges: 0, valleys: 0, fallbacks: 0 };

  for (const b of cleanList) {
    const bIdx = meta.length, rnd = mulberry32(hashStr(String(b.id)));
    const pts = b.pts, h = b.h, area = b.area, obb = b.obb || computeOBB(pts);
    const plinth = computeSteppedPlinth(pts, sample, 4.5); // Q28: cliff-safe Porto datum!
    const baseY = plinth.baseY, maxY = plinth.datumY, topY = maxY + h;

    const isOffice = h >= 22 || /office|commercial|hotel|bank/i.test(b.type);
    const isRes = !isOffice && (area < 360 || /house|residential|apartment/i.test(b.type));
    const styleId = isOffice ? 0 : (isRes ? 1 : 2);
    const bayW = isOffice ? 3.8 : 4.2, flH = isOffice ? 3.4 : 3.2;
    const wt = new THREE.Color(isOffice ? 0xdbe5ee : wallPal[Math.floor(rnd()*wallPal.length)]);

    // Pick roof mode (respects real OSM roof:shape when present!)
    let roofMode = 'flat';
    const rs = (b.roof || '').toLowerCase();
    if (h < 15 && area < 420) {
      if (/gable/.test(rs)) roofMode = 'gable';
      else if (/mansard|gambrel/.test(rs)) roofMode = 'mansard';
      else if (/skillion|shed/.test(rs)) roofMode = 'shed';
      else if (/hip|pyramid/.test(rs)) roofMode = 'hip';
      else {
        const pick = rnd();
        roofMode = pick < 0.50 ? 'hip' : (pick < 0.78 ? 'gable' : (pick < 0.90 ? 'mansard' : 'shed'));
      }
    }
    meta.push({ src: b.src, type: b.type, roofMode, h, area, cx: b.cx, cz: b.cz });

    // Ground AO skirt
    const sk = new THREE.Shape(); pts.forEach(([x, z], i) => { const ox=b.cx+(x-b.cx)*1.12, oz=b.cz+(z-b.cz)*1.12; if(i===0)sk.moveTo(ox,-oz);else sk.lineTo(ox,-oz); });
    const skg = new THREE.ShapeGeometry(sk); skg.rotateX(-Math.PI/2); skg.translate(0, plinth.minY + 0.06, 0); aoSkirts.push(skg.toNonIndexed());

    // Q30: Continuous arc-length UVs + integer bay snapping along exterior half-edge loop
    const arcU = buildContinuousArcUVs(pts, bayW);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i+1)%pts.length], dx=c[0]-a[0], dz=c[1]-a[1], len=Math.hypot(dx,dz);
      if (len < 0.35) continue;
      const tx=dx/len, tz=dz/len, nx=-tz, nz=tx, angY=-Math.atan2(dz,dx);
      const bays = Math.max(1, Math.round(len / bayW)), actualBayW = len / bays;
      const u0 = Math.floor(arcU[i]), u1 = u0 + bays;
      const v0 = (baseY - maxY) / flH, v1 = (topY - maxY) / flH;
      const p0=[a[0],baseY,a[1]], p1=[c[0],baseY,c[1]], p2=[c[0],topY,c[1]], p3=[a[0],topY,a[1]];
      const verts=[p0,p1,p2,p0,p2,p3], uvs=[[u0,v0],[u1,v0],[u1,v1],[u0,v0],[u1,v1],[u0,v1]];
      const locHs=[baseY-maxY,baseY-maxY,h,baseY-maxY,h,h], aos=[0.72,0.72,1,0.72,1,1];
      for (let k = 0; k < 6; k++) { wPos.push(verts[k][0],verts[k][1],verts[k][2]); wNor.push(nx,0,nz); wCol.push(wt.r*aos[k],wt.g*aos[k],wt.b*aos[k]); wUv.push(uvs[k][0],uvs[k][1]); wTan.push(tx,0,tz); wStyle.push(styleId); wLocH.push(locHs[k]); wBldgIdx.push(bIdx); }

      if (i % 2 === 0 && h < 45) pushBox(dPos,dNor,dCol, a[0]+nx*0.07, (baseY+topY)*0.5, a[1]+nz*0.07, 0.10, topY-baseY, 0.10, angY, 0.25,0.27,0.30);

      const mx=(a[0]+c[0])*0.5, mz=(a[1]+c[1])*0.5;
      const nearRoad = roadSegs.some(seg => distToSegment(mx,mz,seg.a,seg.b)-seg.w*0.5 < 14);
      if (nearRoad && len >= 5.5 && i < 2) {
        pushBox(dPos,dNor,dCol, mx+nx*0.36, maxY+0.12, mz+nz*0.36, Math.min(2.6,actualBayW*0.72), 0.24, 0.72, angY, 0.62,0.60,0.56);
        const sg=new THREE.PlaneGeometry(Math.min(len*0.7,9),3.4); sg.rotateX(-Math.PI/2); sg.rotateY(angY); sg.translate(mx+nx*1.65,maxY+0.30,mz+nz*1.65); spillGeos.push(sg.toNonIndexed());
      }
      if (nearRoad && len >= 5.5 && len <= 40 && h >= 5.5 && rnd() > 0.38) {
        const awW=Math.min(len*0.68,10.5), ac=new THREE.Color(awnPal[Math.floor(rnd()*awnPal.length)]);
        const ag=new THREE.BoxGeometry(awW,0.13,1.15); ag.rotateX(0.35); ag.rotateY(angY); ag.translate(mx+nx*0.52,maxY+3.65,mz+nz*0.52);
        pushGeo(aPos,aNor,aCol,ag,ac.r,ac.g,ac.b,aUv);
        for(const s of [-awW*0.38,awW*0.38]) pushBox(dPos,dNor,dCol,mx+tx*s+nx*0.32,maxY+3.35,mz+tz*s+nz*0.32,0.08,0.58,0.08,angY,0.20,0.21,0.24);
      }
      if (!isOffice && len >= 6.0 && h >= 6.8 && rnd() > 0.42) {
        const floors = Math.min(4, Math.floor(h / flH));
        for (let bIdxW = 0; bIdxW < bays; bIdxW++) {
          const distAlong = (bIdxW + 0.5)*actualBayW, bx=a[0]+tx*distAlong, bz=a[1]+tz*distAlong;
          for (let f = 1; f < floors; f++) {
            if (isRes && rnd() > 0.62) pushBox(dPos,dNor,dCol, bx+nx*0.20, maxY+f*flH+0.78, bz+nz*0.20, Math.min(2.3,actualBayW*0.62), 0.78, 0.36, angY, 0.28,0.29,0.32);
            else if (rnd() > 0.72) pushBox(dPos,dNor,dCol, bx+nx*0.16, maxY+f*flH+0.36, bz+nz*0.16, 0.68, 0.44, 0.28, angY, 0.80,0.81,0.79);
          }
        }
      }
    }

    // --- MORPHO-ARCH M1: TRUE WEIGHTED STRAIGHT SKELETON (WSS) ROOF! ---
    const rc = new THREE.Color(roofMode === 'flat' ? (isOffice ? 0x5c646d : 0x7a746c) : terraPal[Math.floor(rnd()*terraPal.length)]);
    if (roofMode !== 'flat') {
      let wss = null;
      try {
        wss = computeWSSRoof(pts, { mode: roofMode, slope: roofMode === 'shed' ? 0.28 : 0.60, maxH: roofMode === 'mansard' ? 3.8 : 3.6, overhang: 0.44 });
      } catch { wss = null; }
      if (wss && wss.stats.ok && wss.roofTris.length > 0) {
        wssStats.roofs++; wssStats.bad += wss.stats.bad; wssStats.ridges += wss.ridges.length; wssStats.valleys += wss.valleys.length;
        for (const [p0, p1, p2, dir] of wss.roofTris) {
          pushTriOut(rPos, rNor, rCol, [p0[0], p0[1]+topY, p0[2]], [p1[0], p1[1]+topY, p1[2]], [p2[0], p2[1]+topY, p2[2]], rc.r, rc.g, rc.b, rUv, dir);
        }
        // Upright triangular gable/shed plaster end walls matching building wall tint!
        for (const [p0, p1, p2, dir] of wss.gableTris) {
          pushTriOut(dPos, dNor, dCol, [p0[0], p0[1]+topY, p0[2]], [p1[0], p1[1]+topY, p1[2]], [p2[0], p2[1]+topY, p2[2]], wt.r*0.92, wt.g*0.92, wt.b*0.92, null, dir);
        }
        // Flat-cap any remaining mansard/truncated ridge loop cleanly
        for (const lp of wss.capLoops || []) {
          if (lp.length < 3) continue;
          try {
            const cSh = new THREE.Shape(); lp.forEach(([x,z],i) => { if(i===0)cSh.moveTo(x,-z);else cSh.lineTo(x,-z); });
            const cg = new THREE.ShapeGeometry(cSh); cg.rotateX(-Math.PI/2); cg.translate(0, topY + wss.capY, 0);
            const ni = cg.toNonIndexed(), p = ni.attributes.position.array;
            for (let k = 0; k < p.length; k += 9) pushTriOut(rPos,rNor,rCol,[p[k],p[k+1],p[k+2]],[p[k+3],p[k+4],p[k+5]],[p[k+6],p[k+7],p[k+8]], rc.r*0.90, rc.g*0.90, rc.b*0.90, rUv, [0,1,0]);
            cg.dispose(); ni.dispose();
          } catch {}
        }
        // Eave fascia skirt + dark underside soffit closure!
        const ep = wss.eavePts;
        for (let i = 0; i < ep.length; i++) {
          const e0 = ep[i], e1 = ep[(i+1)%ep.length], dx=e1[0]-e0[0], dz=e1[1]-e0[1], l=Math.hypot(dx,dz)||1;
          const fnx = -dz/l, fnz = dx/l;
          pushTriOut(dPos,dNor,dCol,[e0[0],topY,e0[1]],[e1[0],topY,e1[1]],[e1[0],topY-0.22,e1[1]],0.26,0.24,0.22,null,[fnx,0,fnz]);
          pushTriOut(dPos,dNor,dCol,[e0[0],topY,e0[1]],[e1[0],topY-0.22,e1[1]],[e0[0],topY-0.22,e0[1]],0.26,0.24,0.22,null,[fnx,0,fnz]);
        }
        try {
          const sfSh = new THREE.Shape(); ep.forEach(([x,z],i) => { if(i===0)sfSh.moveTo(x,-z);else sfSh.lineTo(x,-z); });
          const sg = new THREE.ShapeGeometry(sfSh); sg.rotateX(-Math.PI/2); sg.translate(0, topY - 0.21, 0);
          const ni = sg.toNonIndexed(), p = ni.attributes.position.array;
          for (let k = 0; k < p.length; k += 9) pushTriOut(dPos,dNor,dCol,[p[k],p[k+1],p[k+2]],[p[k+3],p[k+4],p[k+5]],[p[k+6],p[k+7],p[k+8]],0.22,0.20,0.18,null,[0,-1,0]);
          sg.dispose(); ni.dispose();
        } catch {}
        // Q37: Dark metallic ridge caps & valley gutter flashing strips!
        for (const [r0, r1] of wss.ridges.slice(0, 6)) pushLineBeam(dPos,dNor,dCol,[r0[0],r0[1]+topY+0.04,r0[2]],[r1[0],r1[1]+topY+0.04,r1[2]],0.09,0.28,0.25,0.23);
        for (const [v0, v1] of wss.valleys.slice(0, 8)) pushLineBeam(dPos,dNor,dCol,[v0[0],v0[1]+topY+0.03,v0[2]],[v1[0],v1[1]+topY+0.03,v1[2]],0.06,0.22,0.24,0.26);
      } else { wssStats.fallbacks++; roofMode = 'flat'; }
    }

    if (roofMode === 'flat') {
      try {
        const rsh = new THREE.Shape(); pts.forEach(([x,z],i) => { if(i===0)rsh.moveTo(x,-z);else rsh.lineTo(x,-z); });
        const rg = new THREE.ShapeGeometry(rsh); rg.rotateX(-Math.PI/2); rg.translate(0, topY, 0);
        const ni = rg.toNonIndexed(), p = ni.attributes.position.array;
        for (let k = 0; k < p.length; k += 9) pushTriOut(rPos,rNor,rCol,[p[k],p[k+1],p[k+2]],[p[k+3],p[k+4],p[k+5]],[p[k+6],p[k+7],p[k+8]],rc.r,rc.g,rc.b,rUv,[0,1,0]);
        rg.dispose(); ni.dispose();
      } catch {}
      for (let i = 0; i < pts.length; i++) {
        const p0=pts[i], p1=pts[(i+1)%pts.length], dx=p1[0]-p0[0], dz=p1[1]-p0[1], len=Math.hypot(dx,dz);
        if (len >= 0.8) pushBox(dPos,dNor,dCol,(p0[0]+p1[0])*0.5,topY+0.42,(p0[1]+p1[1])*0.5,len,0.84,0.34,-Math.atan2(dz,dx),0.78,0.75,0.70);
      }
      // Q128: Guaranteed interior rooftop props (never float off L/T/U arms!)
      if (area > 180) {
        const pPt = sampleSafeRoofPoint(pts, 2.2, rnd);
        if (pPt) pushBox(dPos,dNor,dCol,pPt[0],topY+1.15,pPt[1],3.6,2.3,2.8,0,0.72,0.70,0.68);
        const tPt = sampleSafeRoofPoint(pts, 1.8, rnd);
        if (tPt) { const tk=new THREE.CylinderGeometry(1.1,1.1,2.2,8); tk.translate(tPt[0],topY+1.1,tPt[1]); pushGeo(dPos,dNor,dCol,tk,0.84,0.85,0.87); }
        const sPt = sampleSafeRoofPoint(pts, 2.6, rnd);
        if (sPt) pushBox(dPos,dNor,dCol,sPt[0],topY+0.45,sPt[1],4.8,0.14,2.1,0,0.18,0.30,0.52);
        if (h >= 24 && area >= 220) {
          const vPt = sampleSafeRoofPoint(pts, 5.2, rnd) || [b.cx, b.cz];
          const pd = new THREE.PlaneGeometry(11, 11); pd.rotateX(-Math.PI/2); pd.translate(vPt[0], topY + 0.25, vPt[1]); padGeos.push(pd.toNonIndexed());
        }
      }
    }
  }

  // Wall-snapped real Overture POI signage (zero overlap, FrontSide + 3D metal backing)
  const signGeos = [], usedSigns = [];
  if (places && places.length && cleanList.length) {
    places.slice(0, 16).forEach((pl, idx) => {
      let best = null, bd = 28;
      for (const b of cleanList) {
        if (Math.hypot(pl.x - b.cx, pl.z - b.cz) > 45) continue;
        for (let i = 0; i < b.pts.length; i++) {
          const a=b.pts[i], c=b.pts[(i+1)%b.pts.length], dx=c[0]-a[0], dz=c[1]-a[1], l2=dx*dx+dz*dz; if(l2<25)continue;
          const t=Math.max(0.25,Math.min(0.75,((pl.x-a[0])*dx+(pl.z-a[1])*dz)/l2)), px=a[0]+dx*t, pz=a[1]+dz*t, d=Math.hypot(pl.x-px,pl.z-pz);
          if(d<bd&&!usedSigns.some(u=>Math.hypot(px-u[0],pz-u[1])<6.4)){bd=d;const l=Math.sqrt(l2);best={px,pz,nx:-dz/l,nz:dx/l,angY:Math.atan2(-dz/l,dx/l)};}
        }
      }
      if(!best)return; usedSigns.push([best.px,best.pz]);
      const sy=sample(best.px,best.pz)+4.35;
      pushBox(dPos,dNor,dCol,best.px+best.nx*0.22,sy,best.pz+best.nz*0.22,4.52,1.22,0.14,best.angY,0.14,0.16,0.20);
      pushBox(dPos,dNor,dCol,best.px+best.nx*0.10,sy,best.pz+best.nz*0.10,0.22,0.28,0.24,best.angY,0.30,0.32,0.36);
      const g=new THREE.PlaneGeometry(4.36,1.08).toNonIndexed(), col=idx%2, row=Math.floor(idx/2), u0=col*0.5, u1=u0+0.5, v1=1-row*0.125, v0=v1-0.125;
      const uv=g.attributes.uv; uv.setXY(0,u0,v1); uv.setXY(1,u0,v0); uv.setXY(2,u1,v1); uv.setXY(3,u0,v0); uv.setXY(4,u1,v0); uv.setXY(5,u1,v1);
      g.rotateY(best.angY); g.translate(best.px+best.nx*0.30,sy,best.pz+best.nz*0.30); signGeos.push(g);
    });
  }

  const wallGeo=new THREE.BufferGeometry();
  wallGeo.setAttribute('position',new THREE.Float32BufferAttribute(wPos,3));wallGeo.setAttribute('normal',new THREE.Float32BufferAttribute(wNor,3));wallGeo.setAttribute('color',new THREE.Float32BufferAttribute(wCol,3));wallGeo.setAttribute('uv',new THREE.Float32BufferAttribute(wUv,2));wallGeo.setAttribute('aTangent',new THREE.Float32BufferAttribute(wTan,3));wallGeo.setAttribute('aStyle',new THREE.Float32BufferAttribute(wStyle,1));wallGeo.setAttribute('aLocalH',new THREE.Float32BufferAttribute(wLocH,1));wallGeo.setAttribute('aBldgIdx',new THREE.Float32BufferAttribute(wBldgIdx,1));
  const roofGeo=new THREE.BufferGeometry(); roofGeo.setAttribute('position',new THREE.Float32BufferAttribute(rPos,3));roofGeo.setAttribute('normal',new THREE.Float32BufferAttribute(rNor,3));roofGeo.setAttribute('color',new THREE.Float32BufferAttribute(rCol,3));roofGeo.setAttribute('uv',new THREE.Float32BufferAttribute(rUv,2));
  const detailGeo=new THREE.BufferGeometry(); detailGeo.setAttribute('position',new THREE.Float32BufferAttribute(dPos,3));detailGeo.setAttribute('normal',new THREE.Float32BufferAttribute(dNor,3));detailGeo.setAttribute('color',new THREE.Float32BufferAttribute(dCol,3));
  const awningGeo=new THREE.BufferGeometry(); awningGeo.setAttribute('position',new THREE.Float32BufferAttribute(aPos,3));awningGeo.setAttribute('normal',new THREE.Float32BufferAttribute(aNor,3));awningGeo.setAttribute('color',new THREE.Float32BufferAttribute(aCol,3));awningGeo.setAttribute('uv',new THREE.Float32BufferAttribute(aUv,2));
  return{wallGeo,roofGeo,detailGeo,awningGeo,padGeos,aoSkirts,signGeos,spillGeos,meta,acceptedBoxes,count:cleanList.length,infCount,extraTrees,wssStats};
}
