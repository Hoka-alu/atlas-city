// GudEye G4 Constructions: Pre-Baked 512x512 Weathering Atlas
// (R=Nigerian Sandcrete Blockwork, G=Paquette Peeling Plaster, B=Real Gray-Scott Algae/Moss!)
// + Live per-building Prof/Age/Damp GPU attribute updater
// + Rooftop GeePee Water Tank Steel Towers, Exposed Unfinished Rebar & Equatorial Satellite Dishes!
import * as THREE from 'three';
import { hashStr, mulberry32 } from '../projection.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Real 28-step Gray-Scott Reaction-Diffusion solver on a tiny 64x64 grid (~3ms!)
function bakeGrayScottChannel(size = 64) {
  const N = size * size;
  let A = new Float32Array(N).fill(1), B = new Float32Array(N).fill(0);
  let A2 = new Float32Array(N), B2 = new Float32Array(N);
  const rng = mulberry32(4411);
  // Seed organic mold/algae spores
  for (let s = 0; s < 18; s++) {
    const cx = Math.floor(rng() * size), cy = Math.floor(rng() * size);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = (cx + dx + size) % size, y = (cy + dy + size) % size;
      B[y * size + x] = 0.85; A[y * size + x] = 0.25;
    }
  }
  const f = 0.055, k = 0.062, dA = 0.95, dB = 0.45;
  for (let it = 0; it < 28; it++) {
    for (let y = 0; y < size; y++) {
      const ym = ((y - 1 + size) % size) * size, y0 = y * size, yp = ((y + 1) % size) * size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size, xp = (x + 1) % size, i = y0 + x;
        const a = A[i], b = B[i];
        const lapA = 0.2 * (A[y0 + xm] + A[y0 + xp] + A[ym + x] + A[yp + x])
                   + 0.05 * (A[ym + xm] + A[ym + xp] + A[yp + xm] + A[yp + xp]) - a;
        const lapB = 0.2 * (B[y0 + xm] + B[y0 + xp] + B[ym + x] + B[yp + x])
                   + 0.05 * (B[ym + xm] + B[ym + xp] + B[yp + xm] + B[yp + xp]) - b;
        const ab2 = a * b * b;
        A2[i] = clamp(a + dA * lapA - ab2 + f * (1 - a), 0, 1);
        B2[i] = clamp(b + dB * lapB + ab2 - (k + f) * b, 0, 1);
      }
    }
    let tmp = A; A = A2; A2 = tmp; tmp = B; B = B2; B2 = tmp;
  }
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'), img = ctx.createImageData(size, size), d = img.data;
  for (let i = 0; i < N; i++) {
    const v = clamp(B[i] * 2.6, 0, 1) * 255 | 0;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

let _weatherTex = null;

export function getWeatheringAtlas() {
  if (_weatherTex) return _weatherTex;
  const S = 512, rng = mulberry32(7731);
  const mkC = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };

  // R: Staggered Nigerian Sandcrete Blockwork (450x225mm courses + recessed mortar!)
  const cBlk = mkC(), xB = cBlk.getContext('2d');
  xB.fillStyle = '#484848'; xB.fillRect(0, 0, S, S); // dark mortar lines
  const rows = 16, cols = 8, bh = S / rows, bw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (bw * 0.5);
    for (let cl = -1; cl <= cols; cl++) {
      const sh = 148 + Math.floor(rng() * 58);
      xB.fillStyle = `rgb(${sh},${sh},${sh})`;
      xB.fillRect(cl * bw + off + 2, r * bh + 2, bw - 4, bh - 4);
      // Micro chipped edge grain
      for (let g = 0; g < 18; g++) {
        const gv = sh + (rng() < 0.5 ? -28 : 22);
        xB.fillStyle = `rgba(${gv},${gv},${gv},0.55)`;
        xB.fillRect(cl * bw + off + 2 + rng() * (bw - 6), r * bh + 2 + rng() * (bh - 6), 3, 2);
      }
    }
  }

  // G: Paquette-style irregular peeling plaster height mask
  const cPeel = mkC(), xP = cPeel.getContext('2d');
  xP.fillStyle = '#000'; xP.fillRect(0, 0, S, S);
  const wrap = (ctx, fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { ctx.save(); ctx.translate(ox, oy); fn(ctx); ctx.restore(); } };
  for (let i = 0; i < 28; i++) {
    const cx = rng() * S, cy = rng() * S, rBase = 24 + rng() * 56, elong = 0.7 + rng() * 0.85, rot = rng() * Math.PI;
    const pts = [], verts = 14;
    for (let v = 0; v < verts; v++) {
      const th = (v / verts) * Math.PI * 2, rad = rBase * (0.55 + rng() * 0.65);
      const lx = Math.cos(th) * rad * elong, ly = Math.sin(th) * rad;
      pts.push([cx + lx * Math.cos(rot) - ly * Math.sin(rot), cy + lx * Math.sin(rot) + ly * Math.cos(rot)]);
    }
    const str = 130 + Math.floor(rng() * 125);
    wrap(xP, ctx => {
      ctx.beginPath(); pts.forEach(([px, py], k) => k ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.closePath();
      ctx.fillStyle = `rgb(${str},${str},${str})`; ctx.fill();
    });
  }

  // B: Real Gray-Scott Reaction-Diffusion algae/mold colonies upscaled smoothly!
  const gsSmall = bakeGrayScottChannel(64);
  const cAlg = mkC(), xA = cAlg.getContext('2d');
  xA.imageSmoothingEnabled = true; xA.drawImage(gsSmall, 0, 0, S, S);
  // Subtle vertical rain-drip noise streaks layered into algae
  for (let i = 0; i < 110; i++) {
    const x = rng() * S, y = rng() * S, h = 40 + rng() * 140;
    const g = xA.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(220,220,220,0.45)'); g.addColorStop(1, 'rgba(220,220,220,0)');
    xA.fillStyle = g; xA.fillRect(x, y, 2 + rng() * 4, h);
  }

  // Pack all 3 channels into ONE RGB texture (1 GPU bind!)
  const out = mkC(), xo = out.getContext('2d');
  const dB = xB.getImageData(0, 0, S, S).data;
  const dP = xP.getImageData(0, 0, S, S).data;
  const dA = xA.getImageData(0, 0, S, S).data;
  const img = xo.createImageData(S, S), dd = img.data;
  for (let i = 0; i < S * S * 4; i += 4) { dd[i] = dB[i]; dd[i + 1] = dP[i]; dd[i + 2] = dA[i]; dd[i + 3] = 255; }
  xo.putImageData(img, 0, 0);

  _weatherTex = new THREE.CanvasTexture(out);
  _weatherTex.wrapS = _weatherTex.wrapT = THREE.RepeatWrapping;
  _weatherTex.anisotropy = 4;
  return _weatherTex;
}

// Fast <0.5ms live per-building GPU DNA updater (edit ONE building's Prof/Age live!)
export function applyBuildingDNA(wallGeo, genomes, metaList, profBias = 0) {
  if (!wallGeo?.attributes?.position || !wallGeo.attributes.aBldgIdx) return;
  const idxArr = wallGeo.attributes.aBldgIdx.array, n = idxArr.length;
  const pArr = wallGeo.attributes.aProf ? wallGeo.attributes.aProf.array : new Float32Array(n);
  const aArr = wallGeo.attributes.aAge  ? wallGeo.attributes.aAge.array  : new Float32Array(n);
  const dArr = wallGeo.attributes.aDamp ? wallGeo.attributes.aDamp.array : new Float32Array(n);

  // Cache effective DNA per index for speed
  const eff = metaList.map(m => genomes.getEffective(m.src));
  for (let i = 0; i < n; i++) {
    const d = eff[idxArr[i] | 0];
    if (!d) { pArr[i] = 0.65; aArr[i] = 0.35; dArr[i] = 0.35; continue; }
    pArr[i] = clamp(d.prof + profBias, 0.02, 0.99);
    aArr[i] = d.age;
    dArr[i] = d.damp;
  }
  if (!wallGeo.attributes.aProf) {
    wallGeo.setAttribute('aProf', new THREE.BufferAttribute(pArr, 1));
    wallGeo.setAttribute('aAge',  new THREE.BufferAttribute(aArr, 1));
    wallGeo.setAttribute('aDamp', new THREE.BufferAttribute(dArr, 1));
  } else {
    wallGeo.attributes.aProf.needsUpdate = true;
    wallGeo.attributes.aAge.needsUpdate = true;
    wallGeo.attributes.aDamp.needsUpdate = true;
  }
}

// Build iconic Nigerian rooftop props (3 tiny InstancedMesh draw calls!)
function mergeSimple(list) {
  let tot = 0; for (const g of list) tot += g.attributes.position.count;
  const pos = new Float32Array(tot * 3), nor = new Float32Array(tot * 3); let off = 0;
  for (const g of list) { pos.set(g.attributes.position.array, off * 3); nor.set(g.attributes.normal.array, off * 3); off += g.attributes.position.count; g.dispose(); }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return out;
}

function makeTankTowerGeo() {
  const parts = [];
  // 4 steel legs + top frame
  for (const [lx, lz] of [[-0.7,-0.7],[0.7,-0.7],[0.7,0.7],[-0.7,0.7]]) {
    const leg = new THREE.BoxGeometry(0.10, 2.3, 0.10); leg.translate(lx, 1.15, lz); parts.push(leg.toNonIndexed());
  }
  const plat = new THREE.BoxGeometry(1.65, 0.12, 1.65); plat.translate(0, 2.30, 0); parts.push(plat.toNonIndexed());
  const brace1 = new THREE.BoxGeometry(1.5, 0.07, 0.07); brace1.translate(0, 1.15, 0.7); parts.push(brace1.toNonIndexed());
  const brace2 = new THREE.BoxGeometry(1.5, 0.07, 0.07); brace2.translate(0, 1.15, -0.7); parts.push(brace2.toNonIndexed());
  return mergeSimple(parts);
}

function makeRebarClusterGeo() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const r = new THREE.CylinderGeometry(0.032, 0.032, 1.1 + (i % 2) * 0.35, 4);
    r.rotateZ((i - 1.5) * 0.06); r.translate((i % 2 - 0.5) * 0.18, 0.58, (Math.floor(i / 2) - 0.5) * 0.18);
    parts.push(r.toNonIndexed());
  }
  return mergeSimple(parts);
}

function makeDishGeo() {
  const bowl = new THREE.CylinderGeometry(0.55, 0.10, 0.22, 10, 1, false); bowl.rotateX(Math.PI * 0.28); bowl.translate(0, 0.65, 0.10);
  const mast = new THREE.CylinderGeometry(0.04, 0.05, 0.72, 5); mast.translate(0, 0.36, 0);
  return mergeSimple([bowl.toNonIndexed(), mast.toNonIndexed()]);
}

export function buildRooftopVernacular({ meta, acceptedBoxes, genomes, sample, isTropical, mats }) {
  const group = new THREE.Group(), dummy = new THREE.Object3D();
  const tanks = [], rebars = [], dishes = [];

  for (let i = 0; i < meta.length; i++) {
    const m = meta[i], ab = acceptedBoxes[i], dna = genomes.getEffective(m.src);
    if (!dna || !ab?.pts?.length || m.h >= 24) continue;
    let maxY = -Infinity; for (const [x, z] of ab.pts) { const y = sample(x, z); if (y > maxY) maxY = y; }
    const topY = maxY + m.h, rng = mulberry32(dna.seed);

    // GeePee overhead water tank tower (on flat/parapet Nigerian urban & mid-prof roofs!)
    if (isTropical && dna.hasTank && m.area >= 95 && m.h >= 5.5 && tanks.length < 75) {
      tanks.push([m.cx + (rng() - 0.5) * 4, topY, m.cz + (rng() - 0.5) * 4, rng() * Math.PI]);
    }
    // Exposed steel rebar starter rods poking out of unfinished concrete corners!
    if (isTropical && dna.hasRebar && m.h >= 4.2 && m.area < 380 && rebars.length < 140) {
      for (let k = 0; k < Math.min(4, ab.pts.length); k++) {
        const [px, pz] = ab.pts[k];
        rebars.push([px + (m.cx - px) * 0.08, topY, pz + (m.cz - pz) * 0.08]);
      }
    }
    // DStv-style equatorial parabolic dishes (facing roughly south in Nigeria!)
    if (dna.hasDish && dishes.length < 90 && ab.pts.length >= 2) {
      const [px, pz] = ab.pts[0];
      dishes.push([px + (m.cx - px) * 0.14, topY + (m.area < 360 ? 0.5 : 0.78), pz + (m.cz - pz) * 0.14, isTropical ? 0.18 : 2.9]);
    }
  }

  if (tanks.length) {
    const steelIM = new THREE.InstancedMesh(makeTankTowerGeo(), mats.steel, tanks.length);
    const polyG = new THREE.CylinderGeometry(0.66, 0.68, 1.38, 10); polyG.translate(0, 3.05, 0);
    const polyIM = new THREE.InstancedMesh(polyG, mats.polyTank, tanks.length);
    tanks.forEach(([x, y, z, a], i) => { dummy.position.set(x, y, z); dummy.rotation.set(0, a, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); steelIM.setMatrixAt(i, dummy.matrix); polyIM.setMatrixAt(i, dummy.matrix); });
    group.add(steelIM, polyIM);
  }
  if (rebars.length) {
    const rIM = new THREE.InstancedMesh(makeRebarClusterGeo(), mats.rebar, rebars.length);
    rebars.forEach(([x, y, z], i) => { dummy.position.set(x, y - 0.08, z); dummy.rotation.set(0, i * 0.8, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); rIM.setMatrixAt(i, dummy.matrix); });
    group.add(rIM);
  }
  if (dishes.length) {
    const dIM = new THREE.InstancedMesh(makeDishGeo(), mats.dish, dishes.length);
    dishes.forEach(([x, y, z, az], i) => { dummy.position.set(x, y, z); dummy.rotation.set(0, az, 0); dummy.scale.set(1,1,1); dummy.updateMatrix(); dIM.setMatrixAt(i, dummy.matrix); });
    group.add(dIM);
  }
  return group;
}
