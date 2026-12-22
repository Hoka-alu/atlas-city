import * as THREE from 'three';

function mergeSimple(list) {
  const valid = list.filter(g => g?.attributes?.position?.count > 0);
  let tot = 0; for (const g of valid) tot += g.attributes.position.count;
  const pos = new Float32Array(tot * 3), nor = new Float32Array(tot * 3);
  let off = 0;
  for (const g of valid) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    off += n;
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  o.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return o;
}

function makeVehicleGeo() {
  const body = new THREE.BoxGeometry(1.85, 0.68, 4.15); body.translate(0, 0.56, 0);
  const cab = new THREE.BoxGeometry(1.56, 0.56, 2.25); cab.translate(0, 1.12, -0.2);
  return mergeSimple([body.toNonIndexed(), cab.toNonIndexed()]);
}

function makeUmbrellaGeo() {
  const p = new THREE.CylinderGeometry(0.06, 0.08, 2.8, 5); p.translate(0, 1.4, 0);
  const c = new THREE.ConeGeometry(2.1, 0.85, 7); c.translate(0, 2.9, 0);
  return mergeSimple([p.toNonIndexed(), c.toNonIndexed()]);
}

function makeBenchGeo() {
  const seat = new THREE.BoxGeometry(1.8, 0.12, 0.52); seat.translate(0, 0.46, 0);
  const back = new THREE.BoxGeometry(1.8, 0.46, 0.10); back.translate(0, 0.72, -0.24);
  const legL = new THREE.BoxGeometry(0.12, 0.44, 0.46); legL.translate(-0.74, 0.22, 0);
  const legR = new THREE.BoxGeometry(0.12, 0.44, 0.46); legR.translate(0.74, 0.22, 0);
  return mergeSimple([seat.toNonIndexed(), back.toNonIndexed(), legL.toNonIndexed(), legR.toNonIndexed()]);
}

export function buildStreetLife({ paths, signalNodes, poleSpots, propSpots, sample, half, isTropical, mats }) {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();

  // 1. LIVE MOVING TRAFFIC along real OSM road paths (+ yellow Lagos Danfos!)
  const agents = [];
  const eligible = paths.filter(p => p.len >= 35 && p.w >= 4.8 && !p.bridge);
  const targetCount = Math.min(42, eligible.length * 2);
  for (let i = 0; i < targetCount; i++) {
    const p = eligible[i % eligible.length];
    const dir = (i % 2 === 0) ? 1 : -1;
    agents.push({
      path: p,
      t: (i * 0.37) % 1,
      dir,
      speed: (isTropical && i % 5 === 1 ? 6.5 : 8.5 + (i % 4) * 1.4) / p.len,
      laneOff: dir * (p.w * 0.23),
      isBus: isTropical && (i % 5 === 1)
    });
  }

  let carsMesh = null, headMesh = null, tailMesh = null;
  if (agents.length) {
    carsMesh = new THREE.InstancedMesh(makeVehicleGeo(), mats.car, agents.length);
    const hlG = new THREE.BoxGeometry(1.5, 0.16, 0.18); hlG.translate(0, 0.62, 2.08);
    const tlG = new THREE.BoxGeometry(1.5, 0.16, 0.18); tlG.translate(0, 0.62, -2.08);
    headMesh = new THREE.InstancedMesh(hlG, mats.headlight, agents.length);
    tailMesh = new THREE.InstancedMesh(tlG, mats.taillight, agents.length);
    const pal = isTropical ? [0xf5b82e, 0xd8dde4, 0x3b4d63, 0x9b3a3a, 0x2a2e35, 0x4b7b5c] : [0xd8dde4, 0x3b4d63, 0x26292e, 0x8d959e, 0x9b3a3a];
    const c = new THREE.Color();
    agents.forEach((a, i) => { c.setHex(a.isBus ? 0xf5b82e : pal[i % pal.length]); carsMesh.setColorAt(i, c); });
    carsMesh.instanceColor.needsUpdate = true;
    group.add(carsMesh, headMesh, tailMesh);
  }

  // 2. UTILITY POLES + SAGGING CATENARY POWER LINES (1 single LineSegments draw call!)
  const wireGroup = new THREE.Group();
  if (poleSpots.length >= 2) {
    const pG = new THREE.CylinderGeometry(0.11, 0.15, 8.8, 5); pG.translate(0, 4.4, 0);
    const barG = new THREE.BoxGeometry(2.0, 0.14, 0.16); barG.translate(0, 8.4, 0);
    const poleGeo = mergeSimple([pG.toNonIndexed(), barG.toNonIndexed()]);
    const poles = new THREE.InstancedMesh(poleGeo, mats.pole, poleSpots.length);
    const wireVerts = [];
    const seen = new Set();

    poleSpots.forEach(([x, z, ang, roadId], i) => {
      const y = sample(x, z);
      dummy.position.set(x, y, z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      // Connect each pole to its closest neighbor along the SAME road with a sagging curve!
      if (i > 0) {
        const prev = poleSpots[i - 1];
        const d = Math.hypot(x - prev[0], z - prev[1]);
        const key = `${i - 1}_${i}`;
        if (prev[3] === roadId && d > 10 && d < 58 && !seen.has(key)) {
          seen.add(key);
          const py = sample(prev[0], prev[1]);
          const segs = 5;
          for (const side of [-0.75, 0.75]) {
            const oxA = Math.cos(prev[2]) * side, ozA = -Math.sin(prev[2]) * side;
            const oxB = Math.cos(ang) * side, ozB = -Math.sin(ang) * side;
            for (let s = 0; s < segs; s++) {
              const t0 = s / segs, t1 = (s + 1) / segs;
              const sag0 = Math.sin(t0 * Math.PI) * 1.15, sag1 = Math.sin(t1 * Math.PI) * 1.15;
              wireVerts.push(
                prev[0] + oxA + (x + oxB - (prev[0] + oxA)) * t0, py + 8.35 + (y - py) * t0 - sag0, prev[1] + ozA + (z + ozB - (prev[1] + ozA)) * t0,
                prev[0] + oxA + (x + oxB - (prev[0] + oxA)) * t1, py + 8.35 + (y - py) * t1 - sag1, prev[1] + ozA + (z + ozB - (prev[1] + ozA)) * t1
              );
            }
          }
        }
      }
    });
    wireGroup.add(poles);
    if (wireVerts.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));
      wireGroup.add(new THREE.LineSegments(wg, mats.wire));
    }
    group.add(wireGroup);
  }

  // 3. CYCLING TRAFFIC SIGNALS at 3+ way intersections!
  let sigGreen = null, sigRed = null;
  if (signalNodes.length) {
    const mastG = new THREE.CylinderGeometry(0.11, 0.14, 6.0, 5); mastG.translate(0, 3.0, 0);
    const armG = new THREE.BoxGeometry(0.14, 0.14, 3.4); armG.translate(0, 5.8, 1.6);
    const boxG = new THREE.BoxGeometry(0.36, 0.9, 0.36); boxG.translate(0, 5.4, 3.0);
    const masts = new THREE.InstancedMesh(mergeSimple([mastG.toNonIndexed(), armG.toNonIndexed(), boxG.toNonIndexed()]), mats.pole, signalNodes.length);
    const bulbG = new THREE.SphereGeometry(0.16, 6, 5); bulbG.translate(0, 5.4, 3.22);
    sigGreen = new THREE.InstancedMesh(bulbG, mats.sigGreen, signalNodes.length);
    sigRed = new THREE.InstancedMesh(bulbG, mats.sigRed, signalNodes.length);
    signalNodes.forEach(([x, z, ang], i) => {
      dummy.position.set(x, sample(x, z) + 0.2, z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      masts.setMatrixAt(i, dummy.matrix); sigGreen.setMatrixAt(i, dummy.matrix); sigRed.setMatrixAt(i, dummy.matrix);
    });
    group.add(masts, sigGreen, sigRed);
  }

  // 4. LIVED-IN STREET CLUTTER (Colorful Market Umbrellas + Benches + Bollards!)
  const benches = propSpots.filter((_, i) => i % 2 === 0).slice(0, 36);
  const stalls = propSpots.filter((_, i) => i % 3 === 1).slice(0, 26);
  if (benches.length) {
    const bm = new THREE.InstancedMesh(makeBenchGeo(), mats.bench, benches.length);
    benches.forEach(([x, z, ang], i) => { dummy.position.set(x, sample(x, z) + 0.24, z); dummy.rotation.set(0, ang, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); });
    group.add(bm);
  }
  if (stalls.length) {
    const um = new THREE.InstancedMesh(makeUmbrellaGeo(), mats.car, stalls.length);
    const uPal = [0xc4483a, 0x2e8274, 0xd89c36, 0x3b659e, 0xe8e0d0];
    const uc = new THREE.Color();
    stalls.forEach(([x, z, ang], i) => {
      dummy.position.set(x, sample(x, z) + 0.24, z); dummy.rotation.set(0, ang + i, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      um.setMatrixAt(i, dummy.matrix); uc.setHex(uPal[i % uPal.length]); um.setColorAt(i, uc);
    });
    um.instanceColor.needsUpdate = true; group.add(um);
  }

  // 5. Drifting Golden Sun-Motes (Points = 1 draw call!)
  const mCount = 70, mArr = new Float32Array(mCount * 3);
  for (let i = 0; i < mCount; i++) {
    mArr[i * 3] = ((i * 73) % (half * 2)) - half;
    mArr[i * 3 + 1] = 2 + (i % 14) * 2.2;
    mArr[i * 3 + 2] = ((i * 139) % (half * 2)) - half;
  }
  const mGeo = new THREE.BufferGeometry(); mGeo.setAttribute('position', new THREE.BufferAttribute(mArr, 3));
  const motes = new THREE.Points(mGeo, mats.mote);
  group.add(motes);

  // Zero-GC sample helper along polyline
  const samplePath = (path, t) => {
    const target = t * path.len;
    let acc = 0;
    for (let i = 0; i < path.pts.length - 1; i++) {
      const a = path.pts[i], b = path.pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      if (acc + l >= target || i === path.pts.length - 2) {
        const u = Math.max(0, Math.min(1, (target - acc) / l));
        return { x: a[0] + dx * u, z: a[1] + dz * u, dx: dx / l, dz: dz / l };
      }
      acc += l;
    }
    return { x: 0, z: 0, dx: 1, dz: 0 };
  };

  let sigState = true, sigTimer = 0;
  return {
    group,
    count: agents.length,
    update(dt, el, moodIdx, biomeIdx) {
      // Hide utility power cables in futuristic Solar biome (buried underground!)
      wireGroup.visible = biomeIdx !== 1;
      const isNight = moodIdx === 2;
      if (headMesh && tailMesh) { headMesh.visible = isNight; tailMesh.visible = isNight; }
      mats.mote.color.setHex(isNight ? 0x8beeff : (moodIdx === 1 ? 0xffffff : 0xffe4aa));

      // Update live road traffic!
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        a.t += a.speed * a.dir * dt;
        if (a.t > 1) { a.t = 1; a.dir = -1; a.laneOff = -a.path.w * 0.23; }
        else if (a.t < 0) { a.t = 0; a.dir = 1; a.laneOff = a.path.w * 0.23; }
        const sp = samplePath(a.path, a.t);
        const nx = -sp.dz, nz = sp.dx;
        const px = sp.x + nx * a.laneOff, pz = sp.z + nz * a.laneOff;
        const ang = Math.atan2(sp.dx * a.dir, sp.dz * a.dir);
        dummy.position.set(px, sample(px, pz) + 0.36, pz);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(a.isBus ? 1.08 : 0.90, a.isBus ? 1.38 : 0.90, a.isBus ? 1.15 : 0.94);
        dummy.updateMatrix();
        carsMesh.setMatrixAt(i, dummy.matrix);
        if (isNight) { headMesh.setMatrixAt(i, dummy.matrix); tailMesh.setMatrixAt(i, dummy.matrix); }
      }
      if (carsMesh) {
        carsMesh.instanceMatrix.needsUpdate = true;
        if (isNight) { headMesh.instanceMatrix.needsUpdate = true; tailMesh.instanceMatrix.needsUpdate = true; }
      }

      // Cycle traffic lights every 4.5s
      sigTimer += dt;
      if (sigTimer >= 4.5) { sigTimer = 0; sigState = !sigState; }
      if (sigGreen && sigRed) { sigGreen.visible = sigState; sigRed.visible = !sigState; }

      // Gently drift floating dust motes
      motes.position.y = Math.sin(el * 0.45) * 1.4;
      motes.rotation.y = el * 0.015;
    }
  };
}
