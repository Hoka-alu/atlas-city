import { lonLatToTile } from './projection.js';

const OVT_BUILDINGS_URLS = [
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/buildings.pmtiles',
  'https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/buildings.pmtiles'
];
const OVT_PLACES_URLS = [
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/places.pmtiles',
  'https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/places.pmtiles'
];
const VIDA_URL = 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/pmtiles/goog_msft_osm.pmtiles';

let libsPromise = null;
async function loadLibs() {
  if (!libsPromise) {
    libsPromise = Promise.all([
      import('https://cdn.jsdelivr.net/npm/pmtiles@3.2.0/+esm'),
      import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@1.3.1/+esm'),
      import('https://cdn.jsdelivr.net/npm/pbf@3.2.1/+esm')
    ]).then(([pm, vt, pbf]) => ({
      PMTiles: pm.PMTiles || pm.default?.PMTiles || pm.default,
      VectorTile: vt.VectorTile || vt.default?.VectorTile || vt.default,
      Pbf: pbf.default || pbf.Pbf || pbf
    }));
  }
  return libsPromise;
}

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
]);

function parseJsonSafe(v) {
  if (!v) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return null; }
}

function getTilesForBbox(bbox, zoom) {
  const nw = lonLatToTile(bbox.north, bbox.west, zoom);
  const se = lonLatToTile(bbox.south, bbox.east, zoom);
  const tiles = [];
  for (let ty = Math.floor(nw.y); ty <= Math.floor(se.y); ty++) {
    for (let tx = Math.floor(nw.x); tx <= Math.floor(se.x); tx++) tiles.push([tx, ty]);
  }
  return tiles.slice(0, 4);
}

async function readArchiveLayers(urls, bbox, layerNames, libs, timeoutMs = 9500) {
  let lastErr = null;
  for (const url of urls) {
    try {
      const archive = new libs.PMTiles(url);
      const header = await withTimeout(archive.getHeader(), timeoutMs);
      const z = Math.min(14, header.maxZoom ?? 14);
      const tileCoords = getTilesForBbox(bbox, z);
      const results = [];
      for (const [tx, ty] of tileCoords) {
        const res = await withTimeout(archive.getZxy(z, tx, ty), timeoutMs);
        if (!res || !res.data || res.data.byteLength === 0) continue;
        const vt = new libs.VectorTile(new libs.Pbf(new Uint8Array(res.data)));
        for (const lname of layerNames) {
          const layer = vt.layers[lname];
          if (!layer) continue;
          for (let i = 0; i < layer.length; i++) {
            const gj = layer.feature(i).toGeoJSON(tx, ty, z);
            if (gj?.geometry) results.push({ layer: lname, gj });
          }
        }
      }
      return { ok: true, items: results, url };
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: false, items: [], error: lastErr?.message || 'CORS/network' };
}

function ringToLocal(ring, proj) {
  const out = [];
  for (const [lo, la] of ring) {
    const p = proj.toLocal(la, lo);
    const x = Number(p.x.toFixed(2)), z = Number(p.z.toFixed(2));
    if (!out.length || Math.hypot(x - out[out.length - 1][0], z - out[out.length - 1][1]) >= 0.3) out.push([x, z]);
  }
  if (out.length > 2) {
    const f = out[0], l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.3) out.pop();
  }
  return out;
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) * 0.5;
}

function centroid(pts) {
  let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; }
  return [x / pts.length, z / pts.length];
}

export async function fetchPMTilesStack(bbox, proj, sizeM, onStatus) {
  const out = { buildings: [], places: [], vida: [], status: { ovtB: 'off', ovtP: 'off', vida: 'off' } };
  let libs;
  try {
    libs = await withTimeout(loadLibs(), 8000);
  } catch (e) {
    out.status.ovtB = out.status.ovtP = out.status.vida = 'lib-err';
    return out;
  }

  onStatus?.('Streaming Overture PMTiles + Places + VIDA…');
  const half = sizeM * 0.55;

  const [bRes, pRes, vRes] = await Promise.allSettled([
    readArchiveLayers(OVT_BUILDINGS_URLS, bbox, ['building', 'building_part'], libs, 10000),
    readArchiveLayers(OVT_PLACES_URLS, bbox, ['place'], libs, 9000),
    readArchiveLayers([VIDA_URL], bbox, ['buildings', 'building'], libs, 10000)
  ]);

  // 1. Overture Buildings & Parts (real heights, num_floors, roof_shape, facade_color!)
  if (bRes.status === 'fulfilled' && bRes.value.ok) {
    for (const { layer, gj } of bRes.value.items) {
      const g = gj.geometry, pr = gj.properties || {};
      const ring = g.type === 'Polygon' ? g.coordinates?.[0] : (g.type === 'MultiPolygon' ? g.coordinates?.[0]?.[0] : null);
      if (!ring || ring.length < 4) continue;
      const pts = ringToLocal(ring, proj); if (pts.length < 3) continue;
      const [cx, cz] = centroid(pts); if (Math.abs(cx) > half || Math.abs(cz) > half) continue;
      const area = polyArea(pts); if (area < 8) continue;
      const hRaw = Number(pr.height) || (Number(pr.num_floors) ? Number(pr.num_floors) * 3.25 : 0);
      out.buildings.push({
        id: `OVT_${pr.id || Math.round(cx * 10)}_${Math.round(cz * 10)}`,
        pts, cx, cz, area,
        height: hRaw >= 2.5 && hRaw <= 220 ? hRaw : 0,
        hasRealH: hRaw >= 2.5,
        type: pr.class || pr.subtype || (layer === 'building_part' ? 'commercial' : 'yes'),
        roof: pr.roof_shape || 'flat',
        colorHint: pr.facade_color || '',
        source: layer === 'building_part' ? 'ovt-part' : 'ovt'
      });
    }
    out.buildings.sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
    if (out.buildings.length > 520) out.buildings.length = 520;
    out.status.ovtB = `ok:${out.buildings.length}`;
  } else {
    out.status.ovtB = bRes.status === 'fulfilled' ? bRes.value.error : 'err';
  }

  // 2. Overture Places POIs (real business names & categories for street signs!)
  if (pRes.status === 'fulfilled' && pRes.value.ok) {
    for (const { gj } of pRes.value.items) {
      if (gj.geometry?.type !== 'Point') continue;
      const [lo, la] = gj.geometry.coordinates;
      const p = proj.toLocal(la, lo);
      if (Math.abs(p.x) > half - 4 || Math.abs(p.z) > half - 4) continue;
      const pr = gj.properties || {};
      const namesObj = parseJsonSafe(pr.names);
      const name = pr['@name'] || namesObj?.primary || pr.name || '';
      const taxObj = parseJsonSafe(pr.taxonomy);
      const cat = pr.basic_category || taxObj?.primary || pr.category || 'shop';
      if (name && name.length >= 2) {
        out.places.push({
          x: Number(p.x.toFixed(2)), z: Number(p.z.toFixed(2)),
          name: String(name).slice(0, 22),
          cat: String(cat).slice(0, 16)
        });
      }
    }
    out.places.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    if (out.places.length > 48) out.places.length = 48;
    out.status.ovtP = `ok:${out.places.length}`;
  } else {
    out.status.ovtP = pRes.status === 'fulfilled' ? pRes.value.error : 'err';
  }

  // 3. VIDA Google + Microsoft + OSM Open Buildings (African/Global South density!)
  if (vRes.status === 'fulfilled' && vRes.value.ok) {
    for (const { gj } of vRes.value.items) {
      const g = gj.geometry, pr = gj.properties || {};
      const ring = g.type === 'Polygon' ? g.coordinates?.[0] : (g.type === 'MultiPolygon' ? g.coordinates?.[0]?.[0] : null);
      if (!ring || ring.length < 4) continue;
      const pts = ringToLocal(ring, proj); if (pts.length < 3) continue;
      const [cx, cz] = centroid(pts); if (Math.abs(cx) > half || Math.abs(cz) > half) continue;
      const area = polyArea(pts); if (area < 10) continue;
      out.vida.push({
        id: `VIDA_${Math.round(cx * 10)}_${Math.round(cz * 10)}`,
        pts, cx, cz, area, height: 0, hasRealH: false,
        type: area > 450 ? 'commercial' : 'residential',
        roof: 'flat', colorHint: '', source: 'vida'
      });
    }
    out.vida.sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
    if (out.vida.length > 450) out.vida.length = 450;
    out.status.vida = `ok:${out.vida.length}`;
  } else {
    out.status.vida = vRes.status === 'fulfilled' ? vRes.value.error : 'err';
  }

  return out;
}
