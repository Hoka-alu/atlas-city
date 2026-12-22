import { makeProjection, lonLatToTile, hashStr, mulberry32 } from './projection.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

// TUM GlobalBuildingAtlas (2.75B ML 3D buildings, GeoServer WFS)
const GBA_WFS = 'https://tubvsig-so2sat-vm1.srv.mwn.de/geoserver/ows';

function medianOf(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

async function fetchTerrariumGrid(bbox, proj, sizeM, gridRes = 28, onStatus) {
  const zoom = sizeM <= 450 ? 15 : 14;
  const nw = lonLatToTile(bbox.north, bbox.west, zoom), se = lonLatToTile(bbox.south, bbox.east, zoom);
  const x0 = Math.floor(nw.x), x1 = Math.floor(se.x), y0 = Math.floor(nw.y), y1 = Math.floor(se.y);
  const tiles = new Map();
  const loadTile = (tx, ty) => new Promise((resolve) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); tiles.set(`${tx},${ty}`, ctx.getImageData(0, 0, 256, 256).data); resolve(true); };
    img.onerror = () => resolve(false);
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
  });
  onStatus?.(`Fetching elevation tiles (z${zoom})…`);
  const jobs = []; for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(loadTile(tx, ty));
  await Promise.all(jobs);

  const decodePx = (data, px, py) => {
    const x = Math.min(255, Math.max(0, px)), y = Math.min(255, Math.max(0, py)), i = (y * 256 + x) * 4;
    return (data[i] * 256 + data[i + 1] + data[i + 2] / 256) - 32768;
  };
  const sampleRaw = (lat, lon) => {
    const t = lonLatToTile(lat, lon, zoom), tx = Math.floor(t.x), ty = Math.floor(t.y), data = tiles.get(`${tx},${ty}`);
    if (!data) return 0;
    const px = Math.floor((t.x - tx) * 256), py = Math.floor((t.y - ty) * 256), vals = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) vals.push(decodePx(data, px + dx, py + dy));
    return medianOf(vals);
  };

  const rawGrid = [];
  for (let gz = 0; gz < gridRes; gz++) {
    const lat = bbox.north + (bbox.south - bbox.north) * (gz / (gridRes - 1));
    for (let gx = 0; gx < gridRes; gx++) {
      const lon = bbox.west + (bbox.east - bbox.west) * (gx / (gridRes - 1));
      const h = sampleRaw(lat, lon); rawGrid.push(Number.isFinite(h) ? h : 0);
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const cp = rawGrid.slice();
    for (let gz = 0; gz < gridRes; gz++) for (let gx = 0; gx < gridRes; gx++) {
      const idx = gz * gridRes + gx, nb = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue; const nx = gx + dx, nz = gz + dz;
        if (nx >= 0 && nx < gridRes && nz >= 0 && nz < gridRes) nb.push(cp[nz * gridRes + nx]);
      }
      const med = medianOf(nb); if (Math.abs(cp[idx] - med) > 15) rawGrid[idx] = med;
    }
  }
  const baseElev = medianOf(rawGrid);
  const heights = rawGrid.map(h => Number(Math.max(-60, Math.min(120, h - baseElev)).toFixed(2)));
  return { gridRes, sizeM, baseElev: Number(baseElev.toFixed(2)), heights };
}

function parseMeters(val) { if (!val) return null; const m = String(val).match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; }
function cleanRing(pts, close = true) {
  const out = [];
  for (const p of pts) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) >= 0.3) out.push(p);
  if (close && out.length > 2) { const f = out[0], l = out[out.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.3) out.pop(); }
  return out;
}
function polygonArea(pts) { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) * 0.5; }
function centroidOf(pts) { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length]; }

function inferHeight(tags, area, id) {
  const h = parseMeters(tags.height || tags.h || tags.rel_height || tags.Height);
  if (h && h >= 2.5 && h <= 200) {
    const isTower = /tower|church|cathedral|mosque|minaret/i.test(tags.building || tags.man_made || '');
    return (area < 55 && h > 26 && !isTower) ? 14 : h;
  }
  const lvl = parseMeters(tags['building:levels']);
  if (lvl && lvl >= 1 && lvl <= 65) return lvl * 3.25 + (tags.building === 'commercial' ? 1.2 : 0);
  const rnd = mulberry32(hashStr(String(id))), t = tags.building || 'yes';
  if (/house|residential|bungalow|hut|shed|garage/.test(t)) return 3.8 + rnd() * 4.2;
  if (/apartments|hotel/.test(t)) return 14 + rnd() * 20;
  if (/office|commercial/.test(t)) return 14 + rnd() * 26;
  if (/retail|warehouse|industrial|school|church/.test(t)) return 6.5 + rnd() * 6.5;
  if (area > 1200) return 14 + rnd() * 22;
  if (area > 450) return 9.5 + rnd() * 14;
  return 6.0 + rnd() * 8.5;
}

const ROAD_WIDTH = { motorway:14, trunk:12, primary:10.5, secondary:8.6, tertiary:7.2, residential:5.8, unclassified:5.4, service:3.8, living_street:4.5, pedestrian:3.8, footway:2.0, path:1.6, cycleway:2.2, steps:2.4 };
const ROAD_RANK = { motorway:6, trunk:5, primary:4, secondary:3, tertiary:2, residential:1, unclassified:1, living_street:1, service:0, pedestrian:0, footway:0, path:0, cycleway:0, steps:2 };

async function fetchOverpass(bbox, sizeM, onStatus) {
  const bb = `${bbox.south.toFixed(6)},${bbox.west.toFixed(6)},${bbox.north.toFixed(6)},${bbox.east.toFixed(6)}`;
  const relBlock = sizeM <= 650 ? `relation["building"](${bb});` : '';
  const query = `[out:json][timeout:35];(
    way["building"](${bb}); way["building:part"](${bb}); ${relBlock}
    way["highway"](${bb}); way["barrier"="wall"](${bb}); way["barrier"="fence"](${bb});
    way["amenity"="parking"](${bb}); way["natural"="water"](${bb});
    way["waterway"~"river|canal|stream|riverbank"](${bb});
    way["leisure"~"park|garden"](${bb}); node["natural"="tree"](${bb});
  );out tags geom;`;
  let lastErr;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      onStatus?.(`Querying OSM (${new URL(url).hostname})…`);
      const res = await fetch(url, { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:'data='+encodeURIComponent(query) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.trim().startsWith('<')) throw new Error('Server busy (XML)');
      return JSON.parse(text);
    } catch (e) { lastErr = e; }
  }
  throw new Error(sizeM > 600 ? 'OSM busy on large area — try 400m or 600m.' : (lastErr?.message || 'Overpass unavailable'));
}

// Optional live GlobalBuildingAtlas ML footprint + height fusion (6s abort if CORS/slow!)
async function fetchGBA(bbox, proj, sizeM) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6000);
  try {
    const url = `${GBA_WFS}?service=WFS&version=2.0.0&request=GetFeature&typeNames=global3D:lod1_global&outputFormat=application/json&srsName=EPSG:4326&bbox=${bbox.south.toFixed(5)},${bbox.west.toFixed(5)},${bbox.north.toFixed(5)},${bbox.east.toFixed(5)},EPSG:4326&count=280`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return { ok: false, features: [] };
    const text = await res.text();
    if (text.trim().startsWith('<')) return { ok: false, features: [] };
    const json = JSON.parse(text);
    const out = [], half = sizeM * 0.56;
    for (const f of json.features || []) {
      const g = f.geometry, props = f.properties || {};
      if (!g) continue;
      const ring = g.type === 'Polygon' ? g.coordinates?.[0] : (g.type === 'MultiPolygon' ? g.coordinates?.[0]?.[0] : null);
      if (!ring || ring.length < 4) continue;
      const pts = cleanRing(ring.map(([lo, la]) => { const p = proj.toLocal(la, lo); return [Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]; }), true);
      if (pts.length < 3) continue;
      const [cx, cz] = centroidOf(pts);
      if (Math.abs(cx) > half || Math.abs(cz) > half) continue;
      const area = polygonArea(pts);
      if (area < 12) continue;
      out.push({ id: `GBA_${f.id || Math.round(cx * 10)}_${Math.round(cz * 10)}`, pts, height: Number(inferHeight(props, area, f.id || 'gba').toFixed(2)), type: area > 500 ? 'commercial' : 'residential', roof: 'flat', source: 'gba' });
    }
    return { ok: true, features: out };
  } catch {
    return { ok: false, features: [] };
  } finally {
    clearTimeout(tid);
  }
}

export async function extractCitySnapshot(lat, lon, sizeM, onStatus) {
  const proj = makeProjection(lat, lon), bbox = proj.bbox(sizeM * 0.5);
  const [terrain, osm, gba] = await Promise.all([
    fetchTerrariumGrid(bbox, proj, sizeM, 28, onStatus),
    fetchOverpass(bbox, sizeM, onStatus),
    fetchGBA(bbox, proj, sizeM)
  ]);

  const buildings = [], roads = [], waters = [], parks = [], lots = [], walls = [], trees = [];
  const osmCenters = [];
  const toPts = geom => geom.map(g => { const p = proj.toLocal(g.lat, g.lon); return [Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]; });

  for (const el of osm.elements || []) {
    const tags = el.tags || {};
    if (el.type === 'node' && tags.natural === 'tree') { const p = proj.toLocal(el.lat, el.lon); trees.push([Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]); continue; }
    if (el.type === 'relation' && tags.building && Array.isArray(el.members)) {
      for (const m of el.members) {
        if (m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 4) {
          const pts = cleanRing(toPts(m.geometry), true), area = polygonArea(pts);
          if (pts.length >= 3 && area >= 10) {
            const [cx, cz] = centroidOf(pts); osmCenters.push([cx, cz, Math.sqrt(area / Math.PI)]);
            buildings.push({ id:`${el.id}_${m.ref}`, pts, height:Number(inferHeight(tags,area,el.id).toFixed(2)), type:tags.building, roof:tags['roof:shape']||'flat', source:'osm' });
          }
        }
      }
      continue;
    }
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const rawPts = toPts(el.geometry);
    if (tags.building || tags['building:part']) {
      const pts = cleanRing(rawPts, true), area = polygonArea(pts);
      if (pts.length >= 3 && area >= 8) {
        const [cx, cz] = centroidOf(pts); osmCenters.push([cx, cz, Math.sqrt(area / Math.PI)]);
        buildings.push({ id:el.id, pts, height:Number(inferHeight(tags,area,el.id).toFixed(2)), type:tags.building||tags['building:part'], roof:tags['roof:shape']||'flat', source:'osm' });
      }
    } else if (tags.highway) {
      const cls = tags.highway, pts = cleanRing(rawPts, false); if (pts.length < 2) continue;
      roads.push({ id:el.id, pts, cls, rank:ROAD_RANK[cls]??1, width:parseMeters(tags.width)||ROAD_WIDTH[cls]||4.8, bridge:tags.bridge==='yes', tunnel:tags.tunnel==='yes', layer:parseInt(tags.layer||'0',10)||0, steps:cls==='steps' });
    } else if (tags.barrier === 'wall' || tags.barrier === 'fence') {
      const pts = cleanRing(rawPts, false); if (pts.length >= 2) walls.push({ id:el.id, pts, h:tags.barrier==='wall'?2.2:1.7 });
    } else if (tags.amenity === 'parking' && rawPts.length >= 4) lots.push({ id:el.id, pts:cleanRing(rawPts, true) });
    else if ((tags.natural === 'water' || tags.waterway) && rawPts.length >= 3) waters.push({ id:el.id, pts:cleanRing(rawPts, tags.natural==='water'||tags.waterway==='riverbank'), closed:tags.natural==='water'||tags.waterway==='riverbank' });
    else if ((tags.leisure === 'park' || tags.leisure === 'garden') && rawPts.length >= 4) parks.push({ id:el.id, pts:cleanRing(rawPts, true) });
  }

  // Fuse non-overlapping GlobalBuildingAtlas ML footprints!
  let gbaAdded = 0;
  if (gba.ok && gba.features.length) {
    for (const gb of gba.features) {
      const [cx, cz] = centroidOf(gb.pts);
      const dup = osmCenters.some(([ox, oz, r]) => Math.hypot(cx - ox, cz - oz) < Math.max(8, r * 0.95));
      if (!dup) { buildings.push(gb); gbaAdded++; }
    }
  }
  const gbaTag = gbaAdded > 0 ? `+${gbaAdded} GBA ML` : 'OSM only';
  onStatus?.(`Loaded ${buildings.length} bldgs (${gbaTag}), ${roads.length} rds.`);

  return { version:'1.3', meta:{ centerLat:lat, centerLon:lon, sizeM, gbaAdded, createdAt:new Date().toISOString() }, terrain, buildings, roads, waters, parks, lots, walls, trees };
}

export function parseUploadedFile(text) {
  const data = JSON.parse(text);
  if (data.version && data.terrain && data.buildings) return data;
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Upload .city.json or GeoJSON.');
  let lat0 = 0, lon0 = 0, found = false;
  for (const f of data.features) {
    const g = f.geometry; if (!g) continue;
    const c = g.type === 'Point' ? g.coordinates : (g.type === 'LineString' ? g.coordinates[0] : g.coordinates?.[0]?.[0]);
    if (Array.isArray(c) && c.length >= 2) { lon0 = c[0]; lat0 = c[1]; found = true; break; }
  }
  if (!found) throw new Error('GeoJSON has no coordinates.');
  const proj = makeProjection(lat0, lon0), buildings = [], roads = [], trees = [];
  for (const f of data.features) {
    const g = f.geometry, tags = f.properties || {}; if (!g) continue;
    if (g.type === 'Polygon' && g.coordinates?.[0]?.length >= 4) {
      const pts = cleanRing(g.coordinates[0].map(([lo,la])=>{const p=proj.toLocal(la,lo);return[Number(p.x.toFixed(2)),Number(p.z.toFixed(2))];}),true);
      if (pts.length >= 3) buildings.push({ id:tags.id||Math.random(), pts, height:inferHeight(tags,polygonArea(pts),tags.id||'x'), type:tags.building||'yes', roof:'flat', source:'file' });
    } else if (g.type === 'LineString' && g.coordinates.length >= 2) {
      const pts = cleanRing(g.coordinates.map(([lo,la])=>{const p=proj.toLocal(la,lo);return[Number(p.x.toFixed(2)),Number(p.z.toFixed(2))];}),false);
      roads.push({ id:tags.id||Math.random(), pts, cls:tags.highway||'residential', rank:1, width:ROAD_WIDTH[tags.highway]||5.5, bridge:tags.bridge==='yes', steps:tags.highway==='steps', layer:0 });
    } else if (g.type === 'Point') { const p = proj.toLocal(g.coordinates[1], g.coordinates[0]); trees.push([Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]); }
  }
  return { version:'1.3', meta:{ centerLat:lat0, centerLon:lon0, sizeM:500, gbaAdded:0, createdAt:new Date().toISOString() }, terrain:{ gridRes:2, sizeM:500, baseElev:0, heights:[0,0,0,0] }, buildings, roads, waters:[], parks:[], lots:[], walls:[], trees };
}
