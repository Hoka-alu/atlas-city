import { makeProjection } from './projection.js';
import { extractCitySnapshot, parseUploadedFile } from './extractor.js';
import { CityEngine3D } from './builder.js';

const PRESETS = {
  lagos:     { lat: 6.4281,  lon: 3.4219,  size: 400, label: 'Victoria Island, Lagos' },
  abuja:     { lat: 9.0563,  lon: 7.4985,  size: 400, label: 'Abuja CBD' },
  porto:     { lat: 41.1408, lon: -8.6130, size: 400, label: 'Porto Ribeira & Bridge' },
  tokyo:     { lat: 35.6595, lon: 139.7004,size: 400, label: 'Shibuya, Tokyo' },
  stockholm: { lat: 59.3251, lon: 18.0711, size: 400, label: 'Gamla Stan, Stockholm' }
};

const latIn = document.getElementById('latIn');
const lonIn = document.getElementById('lonIn');
const sizeIn = document.getElementById('sizeIn');
const statusLine = document.getElementById('statusLine');
const extractBtn = document.getElementById('extractBtn');
const exportBtn = document.getElementById('exportBtn');
const tabMapBtn = document.getElementById('tabMapBtn');
const tab3DBtn = document.getElementById('tab3DBtn');
const mapView = document.getElementById('mapView');
const view3D = document.getElementById('view3D');

let currentSnapshot = null;
let engine = null;

// Mode A: Leaflet Map Picker
const map = L.map('leafletMap', { zoomControl: false }).setView([6.4281, 3.4219], 16);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© OpenStreetMap'
}).addTo(map);

let bboxRect = null;
function updateRect() {
  const lat = parseFloat(latIn.value) || 0;
  const lon = parseFloat(lonIn.value) || 0;
  const size = parseFloat(sizeIn.value) || 400;
  const bb = makeProjection(lat, lon).bbox(size * 0.5);
  const bounds = [[bb.south, bb.west], [bb.north, bb.east]];
  if (!bboxRect) {
    bboxRect = L.rectangle(bounds, { color: '#e5a567', weight: 2.5, fillOpacity: 0.14 }).addTo(map);
  } else {
    bboxRect.setBounds(bounds);
  }
}
updateRect();

map.on('move', () => {
  const c = map.getCenter();
  latIn.value = c.lat.toFixed(4);
  lonIn.value = c.lng.toFixed(4);
  updateRect();
});
[latIn, lonIn].forEach(el => el.addEventListener('change', () => {
  map.setView([parseFloat(latIn.value), parseFloat(lonIn.value)], map.getZoom());
  updateRect();
}));
sizeIn.addEventListener('change', updateRect);

document.querySelectorAll('#cityPresets .pill').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#cityPresets .pill').forEach(b => b.classList.toggle('active', b === btn));
    const p = PRESETS[btn.dataset.city];
    latIn.value = p.lat.toFixed(4); lonIn.value = p.lon.toFixed(4); sizeIn.value = String(p.size);
    map.setView([p.lat, p.lon], 16);
    updateRect();
    statusLine.textContent = `Selected ${p.label}. Tap Extract & Build 3D.`;
  });
});

function switchTab(is3D) {
  tabMapBtn.classList.toggle('active', !is3D);
  tab3DBtn.classList.toggle('active', is3D);
  mapView.classList.toggle('active', !is3D);
  view3D.classList.toggle('active', is3D);
  if (is3D) {
    if (!engine) {
      engine = new CityEngine3D(document.getElementById('glCanvas'), (st) => {
        document.getElementById('fpsNum').textContent = st.fps;
        document.getElementById('msNum').textContent = st.ms;
        document.getElementById('meshStats').textContent = `${st.summary} · DC ${st.dc} · ${st.tri} tri`;
      });
    }
    engine.resize();
    if (currentSnapshot && !engine._loadedId) {
      engine.buildCity(currentSnapshot);
      engine._loadedId = currentSnapshot.meta.createdAt;
    }
  } else {
    setTimeout(() => map.invalidateSize(), 60);
  }
}

tabMapBtn.addEventListener('click', () => switchTab(false));
tab3DBtn.addEventListener('click', () => switchTab(true));

extractBtn.addEventListener('click', async () => {
  const lat = parseFloat(latIn.value), lon = parseFloat(lonIn.value), size = parseFloat(sizeIn.value);
  extractBtn.disabled = true;
  try {
    currentSnapshot = await extractCitySnapshot(lat, lon, size, (msg) => { statusLine.textContent = msg; });
    exportBtn.disabled = false;
    statusLine.textContent = `Loaded ${currentSnapshot.buildings.length} buildings, ${currentSnapshot.roads.length} roads, ${currentSnapshot.trees.length} trees.`;
    if (engine) engine._loadedId = null;
    switchTab(true);
    engine.buildCity(currentSnapshot);
    engine._loadedId = currentSnapshot.meta.createdAt;
  } catch (err) {
    statusLine.textContent = `Error: ${err.message}. Try another spot or Retry.`;
  } finally {
    extractBtn.disabled = false;
  }
});

// Mode B: Upload .city.json or GeoJSON
document.getElementById('fileIn').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    currentSnapshot = parseUploadedFile(await f.text());
    exportBtn.disabled = false;
    if (engine) engine._loadedId = null;
    switchTab(true);
    engine.buildCity(currentSnapshot);
    engine._loadedId = currentSnapshot.meta.createdAt;
    statusLine.textContent = `Imported ${f.name} (${currentSnapshot.buildings.length} buildings).`;
  } catch (err) {
    statusLine.textContent = `Import error: ${err.message}`;
  }
});

exportBtn.addEventListener('click', () => {
  if (!currentSnapshot) return;
  const blob = new Blob([JSON.stringify(currentSnapshot)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `atlas-${latIn.value}_${lonIn.value}.city.json`;
  a.click();
});

document.getElementById('moodBtn').addEventListener('click', (e) => {
  if (!engine) return;
  e.target.textContent = engine.applyMood(engine.moodIdx + 1);
});
document.getElementById('wireBtn').addEventListener('click', (e) => {
  if (!engine) return;
  e.target.classList.toggle('active', engine.toggleWire());
});
document.getElementById('resetCamBtn').addEventListener('click', () => engine?.resetCamera());
