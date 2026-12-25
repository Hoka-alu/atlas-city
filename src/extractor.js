import { makeProjection, lonLatToTile, hashStr, mulberry32 } from './projection.js';
import { fetchPMTilesStack } from './overture.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

async function fetchTerrariumGrid(bbox, proj, sizeM, gridRes = 28, onStatus) {
  const zoom = sizeM <= 450 ? 15 : 14;
  const nw = lonLatToTile(bbox.north, bbox.west, zoom), se = lonLatToTile(bbox.south, bbox.east, zoom);
  const x0 = Math.floor(nw.x), x1 = Math.floor(se.x), y0 = Math.floor(nw.y), y1 = Math.floor(se.y);
  const tiles = new Map();
  const loadTile = (tx, ty) => new Promise(res => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); tiles.set(`${tx},${ty}`, ctx.getImageData(0, 0, 256, 256).data); res(true); };
    img.onerror = () => res(false);
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
  });
  onStatus?.(`Fetching elevation tiles (z${zoom})…`);
  const jobs = []; for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(loadTile(tx, ty));
  await Promise.all(jobs);

  const sampleRaw = (lat, lon) => {
    const t = lonLatToTile(lat, lon, zoom), tx = Math.floor(t.x), ty = Math.floor(t.y), d = tiles.get(`${tx},${ty}`);
    if (!d) return 0;
    const px = Math.min(255, Math.max(0, Math.floor((t.x - tx) * 256))), py = Math.min(255, Math.max(0, Math.floor((t.y - ty) * 256))), i = (py * 256 + px) * 4;
    return (d[i] * 256 + d[i + 1] + d[i + 2] / 256) - 32768;
  };
  const baseElev = sampleRaw(proj.centerLat, proj.centerLon), heights = [];
  for (let gz = 0; gz < gridRes; gz++) {
    const lat = bbox.north + (bbox.south - bbox.north) * (gz / (gridRes - 1));
    for (let gx = 0; gx < gridRes; gx++) {
      const lon = bbox.west + (bbox.east - bbox.west) * (gx / (gridRes - 1));
      const h = sampleRaw(lat, lon) - baseElev;
      heights.push(Number.isFinite(h) ? Number(h.toFixed(2)) : 0);
    }
  }
  return { gridRes, sizeM, baseElev: Number(baseElev.toFixed(2)), heights };
}

const parseMeters = v => { if (!v) return null; const m = String(v).match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const polyArea = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) * 0.5; };
const centroid = pts => { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length]; };
const segDist = (px, pz, ax, az, bx, bz) => { const dx=bx-ax, dz=bz-az, l2=dx*dx+dz*dz; if(l2<1e-4)return Math.hypot(px-ax,pz-az); const t=Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/l2)); return Math.hypot(px-(ax+t*dx),pz-(az+t*dz)); };

function inferHeight(tags, area, id) {
  const h = parseMeters(tags.height); if (h && h >= 2.5 && h <= 220) return { h, real: true };
  const lvl = parseMeters(tags['building:levels']); if (lvl && lvl >= 1 && lvl <= 70) return { h: lvl * 3.25 + (tags.building === 'commercial' ? 1.1 : 0), real: true };
  const rnd = mulberry32(hashStr(String(id))), type = tags.building || 'yes';
  if (/^(house|residential|bungalow)$/.test(type)) return { h: 4.5 + rnd() * 3.8, real: false };
  if (/^(apartments|hotel)$/.test(type)) return { h: 14 + rnd() * 18, real: false };
  if (/^(office|commercial)$/.test(type)) return { h: 16 + rnd() * 26, real: false };
  if (/^(retail|warehouse|industrial)$/.test(type)) return { h: 6 + rnd() * 5, real: false };
  if (area > 900) return { h: 14 + rnd() * 20, real: false };
  if (area > 350) return { h: 9 + rnd() * 13, real: false };
  return { h: 5.5 + rnd() * 7.2, real: false };
}

const ROAD_WIDTH = { motorway: 13.5, trunk: 11.5, primary: 9.8, secondary: 8.2, tertiary: 7.0, residential: 5.8, unclassified: 5.4, service: 3.8, living_street: 4.6, pedestrian: 3.6, footway: 2.0, path: 1.6, track: 3.8, cycleway: 2.2, steps: 2.2 };
const ROAD_RANK  = { motorway: 3, trunk: 3, primary: 3, secondary: 2, tertiary: 2, residential: 1, unclassified: 1, living_street: 1, service: 0, track: 0, path: 0, footway: 0 };

async function fetchOverpass(bbox, onStatus) {
  const bb = `${bbox.south.toFixed(6)},${bbox.west.toFixed(6)},${bbox.north.toFixed(6)},${bbox.east.toFixed(6)}`;
  const query = `[out:json][timeout:25];(
    way["building"](${bb});
    way["building:part"](${bb});
    node["entrance"](${bb});
    way["highway"](${bb});
    way["natural"="water"](${bb});
    way["waterway"~"river|canal|stream|riverbank"](${bb});
    way["leisure"="park"](${bb});
    way["amenity"="parking"](${bb});
    way["barrier"~"wall|fence"](${bb});
    node["natural"="tree"](${bb});
  );out tags geom;`;

  let lastErr;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      onStatus?.(`Querying OSM (${new URL(url).hostname})…`);
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      if (txt.trim().startsWith('<')) throw new Error('Overpass busy (XML)');
      return JSON.parse(txt);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Overpass unavailable');
}

function makeBuildingRec(id, pts, cx, cz, area, h, hasRealH, tags, source) {
  const minH = parseMeters(tags.min_height) || (parseMeters(tags['building:min_level']) ? parseMeters(tags['building:min_level']) * 3.25 : 0);
  const roof = tags['roof:shape'] || '';
  const wallMat = tags['building:material'] || '';
  const wallColor = tags['building:colour'] || '';
  return {
    id, rawId: '', pts, cx, cz, area, height: Number(h.toFixed(2)), minHeight: Number((minH || 0).toFixed(2)),
    hasRealH, type: tags.building || tags['building:part'] || 'yes',
    roof, roofHeight: parseMeters(tags['roof:height']) || 0, roofMat: tags['roof:material'] || '',
    roofColor: tags['roof:colour'] || '', roofOrient: tags['roof:orientation'] || '',
    wallMat, wallColor, startDate: tags.start_date || '', heritage: tags.heritage || '',
    amenity: tags.amenity || tags.shop || '', entrances: [], parts: [], source,
    provenance: { h: hasRealH ? source : 'inferred', roof: roof ? source : 'inferred', mat: wallMat ? source : 'inferred', color: wallColor ? source : 'inferred' }
  };
}

export async function extractCitySnapshot(lat, lon, sizeM, onStatus) {
  const proj = makeProjection(lat, lon), bbox = proj.bbox(sizeM * 0.5);
  const [terrain, osm, pm] = await Promise.all([
    fetchTerrariumGrid(bbox, proj, sizeM, 28, onStatus),
    fetchOverpass(bbox, onStatus),
    fetchPMTilesStack(bbox, proj, sizeM, onStatus)
  ]);

  const buildings = [], osmParts = [], entrances = [], roads = [], waters = [], parks = [], lots = [], walls = [], trees = [];
  const toPts = geom => geom.map(g => { const p = proj.toLocal(g.lat, g.lon); return [Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]; });

  for (const el of osm.elements || []) {
    const tags = el.tags || {};
    if (el.type === 'node') {
      if (tags.natural === 'tree') { const p = proj.toLocal(el.lat, el.lon); trees.push([Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]); }
      else if (tags.entrance) { const p = proj.toLocal(el.lat, el.lon); entrances.push({ x: Number(p.x.toFixed(2)), z: Number(p.z.toFixed(2)), type: tags.entrance }); }
      continue;
    }
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const pts = toPts(el.geometry);
    if ((tags.building || tags['building:part']) && pts.length >= 4) {
      const area = polyArea(pts); if (area < 6) continue;
      const [cx, cz] = centroid(pts), inf = inferHeight(tags, area, el.id);
      const rec = makeBuildingRec(el.id, pts, cx, cz, area, inf.h, inf.real, tags, tags.building ? 'osm' : 'osm-part');
      if (tags.building) buildings.push(rec); else osmParts.push(rec);
    } else if (tags.highway) {
      const cls = tags.highway;
      roads.push({
        id: el.id, pts, cls,
        width: parseMeters(tags.width) || ROAD_WIDTH[cls] || 4.8,
        rank: ROAD_RANK[cls] ?? 0,
        lanes: parseInt(tags.lanes || '0', 10) || 0,
        oneway: tags.oneway || '',
        bridge: tags.bridge === 'yes', tunnel: tags.tunnel === 'yes',
        layer: parseInt(tags.layer || '0', 10) || 0,
        steps: cls === 'steps',
        surface: tags.surface || '', smoothness: tags.smoothness || '', tracktype: tags.tracktype || ''
      });
    } else if ((tags.natural === 'water' || tags.waterway) && pts.length >= 3) {
      waters.push({ id: el.id, pts, closed: tags.natural === 'water' || tags.waterway === 'riverbank' });
    } else if (tags.leisure === 'park' && pts.length >= 4) parks.push({ id: el.id, pts });
    else if (tags.amenity === 'parking' && pts.length >= 4) lots.push({ id: el.id, pts });
    else if (tags.barrier === 'wall' || tags.barrier === 'fence') walls.push({ id: el.id, pts, h: tags.barrier === 'wall' ? 2.2 : 1.7 });
  }

  // Q7 Conflation: OSM > Overture > Inferred (enrich matching OSM footprints, append missing!)
  let ovtAdded = 0, partsJoined = 0;
  const byRawId = new Map();
  for (const ob of pm.buildings || []) {
    const match = buildings.find(b => Math.hypot(b.cx - ob.cx, b.cz - ob.cz) < Math.max(6, Math.sqrt(Math.min(b.area, ob.area)) * 0.65));
    if (match) {
      if (ob.rawId) { match.rawId = ob.rawId; byRawId.set(ob.rawId, match); }
      if (!match.hasRealH && ob.hasRealH) { match.height = Number(ob.height.toFixed(2)); match.hasRealH = true; match.provenance.h = 'ovt'; }
      if (!match.roof && ob.roof) { match.roof = ob.roof; match.provenance.roof = 'ovt'; }
      if (!match.roofHeight && ob.roofHeight) match.roofHeight = ob.roofHeight;
      if (!match.roofMat && ob.roofMat) match.roofMat = ob.roofMat;
      if (!match.roofColor && ob.roofColor) match.roofColor = ob.roofColor;
      if (!match.wallMat && ob.wallMat) { match.wallMat = ob.wallMat; match.provenance.mat = 'ovt'; }
      if (!match.wallColor && ob.wallColor) { match.wallColor = ob.wallColor; match.provenance.color = 'ovt'; }
      continue;
    }
    const hVal = ob.height || inferHeight({ building: ob.type }, ob.area, ob.id).h;
    const nb = {
      id: ob.id, rawId: ob.rawId, pts: ob.pts, cx: ob.cx, cz: ob.cz, area: ob.area,
      height: Number(hVal.toFixed(2)), minHeight: ob.minHeight || 0, hasRealH: ob.hasRealH,
      type: ob.type, roof: ob.roof, roofHeight: ob.roofHeight, roofMat: ob.roofMat, roofColor: ob.roofColor,
      wallMat: ob.wallMat, wallColor: ob.wallColor, startDate: '', entrances: [], parts: [], source: 'ovt',
      provenance: { h: ob.hasRealH ? 'ovt' : 'inferred', roof: ob.roof ? 'ovt' : 'inferred', mat: ob.wallMat ? 'ovt' : 'inferred', color: ob.wallColor ? 'ovt' : 'inferred' }
    };
    buildings.push(nb); if (ob.rawId) byRawId.set(ob.rawId, nb); ovtAdded++;
  }

  // Q2: Parent-child building_part join (GERS building_id first, spatial centroid fallback!)
  const attachPart = (pt) => {
    let parent = pt.buildingId ? byRawId.get(pt.buildingId) : null;
    if (!parent) parent = buildings.find(b => b.area >= pt.area * 0.85 && Math.hypot(b.cx - pt.cx, b.cz - pt.cz) < Math.sqrt(b.area) * 0.72);
    if (parent && parent.parts.length < 10) {
      parent.parts.push({ pts: pt.pts, minHeight: pt.minHeight || 0, height: pt.height || parent.height, roof: pt.roof || '', wallColor: pt.wallColor || '', source: pt.source });
      partsJoined++;
    }
  };
  for (const pt of [...osmParts, ...(pm.parts || [])]) attachPart(pt);

  // Q6: Snap real OSM entrance=main / doorway nodes to nearest building!
  let entLinked = 0;
  for (const en of entrances) {
    let best = null, bd = 6.5;
    for (const b of buildings) {
      if (Math.hypot(b.cx - en.x, b.cz - en.z) > Math.sqrt(b.area) + 12) continue;
      for (let i = 0; i < b.pts.length; i++) {
        const a = b.pts[i], c = b.pts[(i + 1) % b.pts.length], d = segDist(en.x, en.z, a[0], a[1], c[0], c[1]);
        if (d < bd) { bd = d; best = b; }
      }
    }
    if (best) { best.entrances.push({ x: en.x, z: en.z, type: en.type }); entLinked++; }
  }

  // Spatial join Overture transportation surface/lanes/oneway onto OSM roads!
  let ovtRoadJoined = 0;
  const tm = pm.transportMeta || [];
  if (tm.length) {
    for (const r of roads) {
      if (r.surface && r.lanes && r.oneway) continue;
      const mid = r.pts[Math.floor(r.pts.length * 0.5)];
      let best = null, bd = 10.5;
      for (const seg of tm) {
        const d = segDist(mid[0], mid[1], seg.ax, seg.az, seg.bx, seg.bz);
        if (d < bd) { bd = d; best = seg; }
      }
      if (best) {
        let hit = false;
        if (!r.surface && best.surface) { r.surface = best.surface; hit = true; }
        if (!r.lanes && best.lanes) { r.lanes = best.lanes; hit = true; }
        if (!r.oneway && best.oneway) { r.oneway = best.oneway; hit = true; }
        if (hit) ovtRoadJoined++;
      }
    }
  }

  parks.push(...(pm.parks || []));
  waters.push(...(pm.waters || []));

  return {
    version: '1.6',
    meta: { centerLat: lat, centerLon: lon, sizeM, createdAt: new Date().toISOString(), ovtAdded, partsJoined, entLinked, ovtRoadJoined, pmStatus: pm.status, transCount: tm.length },
    terrain, buildings, roads, waters, parks, lots, walls, trees, places: pm.places || []
  };
}

export function parseUploadedFile(text) {
  const data = JSON.parse(text);
  if (data.version && data.terrain && data.buildings) return data;
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Upload .city.json or GeoJSON FeatureCollection.');
  let lat0 = 0, lon0 = 0, found = false;
  for (const f of data.features) { const g = f.geometry; if (!g) continue; const c = g.type === 'Point' ? g.coordinates : (g.type === 'LineString' ? g.coordinates[0] : g.coordinates?.[0]?.[0]); if (Array.isArray(c) && c.length >= 2) { lon0 = c[0]; lat0 = c[1]; found = true; break; } }
  if (!found) throw new Error('GeoJSON has no coordinates.');
  const proj = makeProjection(lat0, lon0), buildings = [], roads = [], trees = [];
  for (const f of data.features) {
    const g = f.geometry, tags = f.properties || {}; if (!g) continue;
    if (g.type === 'Polygon' && g.coordinates?.[0]?.length >= 4) {
      const pts = g.coordinates[0].map(([lo, la]) => { const p = proj.toLocal(la, lo); return [Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]; });
      const area = polyArea(pts), [cx, cz] = centroid(pts), inf = inferHeight(tags, area, tags.id || 'x');
      buildings.push(makeBuildingRec(tags.id || Math.random(), pts, cx, cz, area, inf.h, inf.real, tags, 'file'));
    } else if (g.type === 'LineString' && g.coordinates.length >= 2) {
      const pts = g.coordinates.map(([lo, la]) => { const p = proj.toLocal(la, lo); return [Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]; });
      roads.push({ id: tags.id || Math.random(), pts, cls: tags.highway || 'residential', width: ROAD_WIDTH[tags.highway] || 5.5, rank: ROAD_RANK[tags.highway] ?? 1, lanes: 0, oneway: '', bridge: tags.bridge === 'yes', steps: tags.highway === 'steps', layer: 0, surface: tags.surface || '', smoothness: tags.smoothness || '', tracktype: tags.tracktype || '' });
    } else if (g.type === 'Point') { const p = proj.toLocal(g.coordinates[1], g.coordinates[0]); trees.push([Number(p.x.toFixed(2)), Number(p.z.toFixed(2))]); }
  }
  const sizeM = 500;
  return { version: '1.6', meta: { centerLat: lat0, centerLon: lon0, sizeM, createdAt: new Date().toISOString() }, terrain: { gridRes: 2, sizeM, baseElev: 0, heights: [0,0,0,0] }, buildings, roads, waters: [], parks: [], lots: [], walls: [], trees, places: [] };
}
