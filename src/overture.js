import { lonLatToTile } from './projection.js';

const OVT_BUILDINGS = ['https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/buildings.pmtiles','https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/buildings.pmtiles'];
const OVT_PLACES    = ['https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/places.pmtiles','https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/places.pmtiles'];
const OVT_BASE      = ['https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/base.pmtiles','https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/base.pmtiles'];
const OVT_TRANS     = ['https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/transportation.pmtiles','https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2026-11-18/transportation.pmtiles'];

let libsPromise = null;
async function loadLibs() {
  if (!libsPromise) {
    libsPromise = Promise.all([
      import('https://cdn.jsdelivr.net/npm/pmtiles@3.2.0/+esm'),
      import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@1.3.1/+esm'),
      import('https://cdn.jsdelivr.net/npm/pbf@3.2.1/+esm')
    ]).then(([pm, vt, pbf]) => ({ PMTiles: pm.PMTiles||pm.default?.PMTiles||pm.default, VectorTile: vt.VectorTile||vt.default?.VectorTile||vt.default, Pbf: pbf.default||pbf.Pbf||pbf }));
  }
  return libsPromise;
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
const parseJson = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
function parseSurface(pr) {
  if (typeof pr.surface === 'string' && pr.surface) return pr.surface;
  const rs = parseJson(pr.road_surface);
  if (Array.isArray(rs) && rs[0]?.value) return String(rs[0].value);
  return typeof rs === 'string' ? rs : '';
}
function getTiles(bbox, zoom) {
  const nw=lonLatToTile(bbox.north,bbox.west,zoom), se=lonLatToTile(bbox.south,bbox.east,zoom), out=[];
  for(let ty=Math.floor(nw.y);ty<=Math.floor(se.y);ty++) for(let tx=Math.floor(nw.x);tx<=Math.floor(se.x);tx++) out.push([tx,ty]);
  return out.slice(0,4);
}
async function readLayers(urls, bbox, names, libs, ms = 9000) {
  for (const url of urls) {
    try {
      const ar = new libs.PMTiles(url), hdr = await withTimeout(ar.getHeader(), ms), z = Math.min(14, hdr.maxZoom ?? 14), items = [];
      for (const [tx, ty] of getTiles(bbox, z)) {
        const res = await withTimeout(ar.getZxy(z, tx, ty), ms); if (!res?.data?.byteLength) continue;
        const vt = new libs.VectorTile(new libs.Pbf(new Uint8Array(res.data)));
        for (const nm of names) { const ly = vt.layers[nm]; if (!ly) continue; for (let i=0;i<ly.length;i++){ const gj=ly.feature(i).toGeoJSON(tx,ty,z); if(gj?.geometry)items.push({layer:nm,gj}); } }
      }
      return { ok: true, items };
    } catch {}
  }
  return { ok: false, items: [] };
}
function ringToLocal(ring, proj) {
  const out = []; for (const [lo,la] of ring) { const p=proj.toLocal(la,lo), x=Number(p.x.toFixed(2)), z=Number(p.z.toFixed(2)); if(!out.length||Math.hypot(x-out[out.length-1][0],z-out[out.length-1][1])>=0.3)out.push([x,z]); }
  if (out.length>2&&Math.hypot(out[0][0]-out[out.length-1][0],out[0][1]-out[out.length-1][1])<0.3) out.pop(); return out;
}
function polyArea(pts){let a=0;for(let i=0;i<pts.length;i++){const p=pts[i],q=pts[(i+1)%pts.length];a+=p[0]*q[1]-q[0]*p[1];}return Math.abs(a)*0.5;}
function centroid(pts){let x=0,z=0;for(const p of pts){x+=p[0];z+=p[1];}return[x/pts.length,z/pts.length];}

export async function fetchPMTilesStack(bbox, proj, sizeM, onStatus) {
  const out = { buildings:[], parts:[], places:[], parks:[], waters:[], transportMeta:[], status:{ovtB:'off',ovtP:'off',base:'off',trans:'off'} };
  let libs; try { libs = await withTimeout(loadLibs(), 8000); } catch { return out; }
  onStatus?.('Streaming Overture v2 buildings, parts, places & lanes…');
  const half = sizeM * 0.55;

  const [bRes, pRes, baseRes, tRes] = await Promise.allSettled([
    readLayers(OVT_BUILDINGS, bbox, ['building','building_part'], libs, 10000),
    readLayers(OVT_PLACES, bbox, ['place'], libs, 9000),
    readLayers(OVT_BASE, bbox, ['land_cover','water'], libs, 8500),
    readLayers(OVT_TRANS, bbox, ['segment'], libs, 8000)
  ]);

  if (bRes.status==='fulfilled'&&bRes.value.ok) {
    for (const {layer,gj} of bRes.value.items) {
      const g=gj.geometry, pr=gj.properties||{};
      if (pr.is_underground === true || pr.is_underground === 'true') continue;
      const ring=g.type==='Polygon'?g.coordinates?.[0]:(g.type==='MultiPolygon'?g.coordinates?.[0]?.[0]:null);
      if(!ring||ring.length<4)continue; const pts=ringToLocal(ring,proj); if(pts.length<3)continue;
      const [cx,cz]=centroid(pts); if(Math.abs(cx)>half||Math.abs(cz)>half)continue; const area=polyArea(pts); if(area<10)continue;
      const hRaw=Number(pr.height)||(Number(pr.num_floors)?Number(pr.num_floors)*3.25:0);
      const minH=Number(pr.min_height)||(Number(pr.min_floor)?Number(pr.min_floor)*3.25:0);
      const rec={
        id:`OVT_${pr.id||Math.round(cx*10)}_${Math.round(cz*10)}`, rawId:pr.id||'',
        buildingId:pr.building_id||'', hasParts:!!pr.has_parts,
        pts,cx,cz,area,
        height:hRaw>=2.5&&hRaw<=220?hRaw:0, minHeight:minH>0&&minH<200?minH:0, hasRealH:hRaw>=2.5,
        type:pr.class||pr.subtype||(layer==='building_part'?'commercial':'yes'),
        roof:pr.roof_shape||'', roofHeight:Number(pr.roof_height)||0,
        roofMat:pr.roof_material||'', roofColor:pr.roof_color||'', roofDir:Number(pr.roof_direction)||null,
        wallMat:pr.facade_material||'', wallColor:pr.facade_color||'', colorHint:pr.facade_color||'',
        source:layer==='building_part'?'ovt-part':'ovt'
      };
      if (layer==='building_part') out.parts.push(rec); else out.buildings.push(rec);
    }
    out.buildings.sort((a,b)=>Math.hypot(a.cx,a.cz)-Math.hypot(b.cx,b.cz)); if(out.buildings.length>520)out.buildings.length=520;
    if(out.parts.length>360) out.parts.length=360;
    out.status.ovtB=`ok:${out.buildings.length}+${out.parts.length}p`;
  }
  if (pRes.status==='fulfilled'&&pRes.value.ok) {
    for (const {gj} of pRes.value.items) {
      if(gj.geometry?.type!=='Point')continue; const [lo,la]=gj.geometry.coordinates, p=proj.toLocal(la,lo); if(Math.abs(p.x)>half-4||Math.abs(p.z)>half-4)continue;
      const pr=gj.properties||{}, nm=parseJson(pr.names), name=pr['@name']||nm?.primary||pr.name||'';
      if(name&&name.length>=2)out.places.push({x:Number(p.x.toFixed(2)),z:Number(p.z.toFixed(2)),name:String(name).slice(0,22),cat:String(pr.basic_category||'shop').slice(0,16)});
    }
    out.places.sort((a,b)=>Math.hypot(a.x,a.z)-Math.hypot(b.x,b.z)); if(out.places.length>48)out.places.length=48;
    out.status.ovtP=`ok:${out.places.length}`;
  }
  if (baseRes.status==='fulfilled'&&baseRes.value.ok) {
    for (const {layer,gj} of baseRes.value.items) {
      const g=gj.geometry, pr=gj.properties||{}, ring=g.type==='Polygon'?g.coordinates?.[0]:(g.type==='MultiPolygon'?g.coordinates?.[0]?.[0]:null);
      if(!ring||ring.length<4)continue; const pts=ringToLocal(ring,proj); if(pts.length<3)continue;
      if(layer==='water')out.waters.push({id:'ovt_w',pts,closed:true}); else if(/forest|tree|grass|shrub|park/.test(pr.subtype||pr.class||''))out.parks.push({id:'ovt_lc',pts});
    }
    out.status.base=`ok:${out.parks.length+out.waters.length}`;
  }
  if (tRes.status==='fulfilled'&&tRes.value.ok) {
    for (const {gj} of tRes.value.items) {
      if (gj.geometry?.type !== 'LineString' || gj.geometry.coordinates.length < 2) continue;
      const pr = gj.properties || {};
      if (pr.subtype !== 'road' || out.transportMeta.length >= 220) continue;
      const coords = gj.geometry.coordinates, a = proj.toLocal(coords[0][1], coords[0][0]);
      const midC = coords[Math.floor(coords.length * 0.5)], m = proj.toLocal(midC[1], midC[0]);
      const b = proj.toLocal(coords[coords.length - 1][1], coords[coords.length - 1][0]);
      if (Math.abs(m.x) > half + 15 || Math.abs(m.z) > half + 15) continue;
      out.transportMeta.push({
        cls: pr.class || '', subclass: pr.subclass || '',
        lanes: Number(pr.lanes) || 0, oneway: pr.oneway || '', surface: parseSurface(pr),
        cx: Number(m.x.toFixed(1)), cz: Number(m.z.toFixed(1)),
        ax: Number(a.x.toFixed(1)), az: Number(a.z.toFixed(1)),
        bx: Number(b.x.toFixed(1)), bz: Number(b.z.toFixed(1)),
        len: Number(Math.hypot(b.x - a.x, b.z - a.z).toFixed(1))
      });
    }
    out.status.trans = `ok:${out.transportMeta.length}`;
  }
  return out;
}
