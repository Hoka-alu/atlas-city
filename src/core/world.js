// WorldCore: Single Source of Truth Simulation Kernel
// - Glenn Fiedler Fixed-Timestep Accumulator (spiral-of-death proof!)
// - IEEE 754 FP16 (mediump) Wrapped Phase Clocks (prevents 17-min PowerVR wave freeze!)
// - Shared GPU Uniform Bundle (0 per-shader spam loops!)
// - webglcontextlost Recovery Guard for 2GB RAM Android
import * as THREE from 'three';
import { evaluateAtmosphere, bakeSkyViewLUT } from './atmosphere.js';
import { ForcesSystem } from './forces.js';

const TWO_PI = Math.PI * 2;
const FIXED_DT = 1 / 30;
const MAX_SUBSTEPS = 3;

export class WorldCore {
  constructor(initial = {}) {
    this.state = {
      lat: initial.lat ?? 6.4297,
      lon: initial.lon ?? 3.4255,
      dayOfYear: initial.dayOfYear ?? 358, // Dec 24
      timeOfDay: initial.timeOfDay ?? 16.85, // Golden afternoon default
      timeSpeed: initial.timeSpeed ?? 0,     // 0=paused, 60=1m/s, 600=10m/s
      season: initial.season ?? 'dry',       // 'dry' | 'harmattan' | 'rainy'
      rain: initial.rain ?? 0.0,             // 0..1 live rainfall intensity
      windScale: initial.windScale ?? 1.0,   // 0..2.5 multiplier
      seed: initial.seed ?? 42
    };

    this.forces = new ForcesSystem();
    this.simTime = 0;
    this.acc = 0;
    this.alpha = 0;

    // Pre-allocated atmosphere output (zero GC per frame)
    this.atmo = {
      sunDir: [0, 1, 0], lightDir: [0, 1, 0],
      zenith: [0.3, 0.5, 0.8], horizon: [0.8, 0.8, 0.8],
      sunCol: [1, 0.9, 0.8], hemiSky: [0.9, 0.9, 0.9], hemiGnd: [0.4, 0.4, 0.4],
      fogCol: [0.7, 0.65, 0.6], groundHorCol: [0.6, 0.55, 0.5],
      sunIntensity: 1.6, hemiIntensity: 1.1, fogDensity: 0.0014,
      elDeg: 35, dayFactor: 1, goldenFactor: 0, nightFactor: 0, turbidity: 2.8
    };

    // Sky-View LUT canvas (192x64 — baked ONLY when sun moves > 0.6 deg or season/rain changes!)
    this.skyCanvas = document.createElement('canvas');
    this.skyCanvas.width = 192; this.skyCanvas.height = 64;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    this.skyTex.mapping = THREE.EquirectangularReflectionMapping;
    this._lastSkyKey = '';

    // Shared Three.js uniform object references (bound directly by ALL shaders!)
    this.u = {
      uSunDir:      { value: new THREE.Vector3(-0.5, 0.78, 0.4) },
      uSunCol:      { value: new THREE.Color(0xffe0b0) },
      uHemiSky:     { value: new THREE.Color(0xfff0d8) },
      uHemiGnd:     { value: new THREE.Color(0x8a8278) },
      uSkyCol:      { value: new THREE.Color(0xf2c896) },
      uFogCol:      { value: new THREE.Color(0xa6947e) },
      uFogDensity:  { value: 0.0014 },
      uNight:       { value: 0.0 },
      uRain:        { value: 0.0 },
      uWetOpen:     { value: 0.0 },
      uWetShade:    { value: 0.0 },
      uPuddle:      { value: 0.22 },
      uDust:        { value: 0.14 },
      uWind:        { value: new THREE.Vector2(2.0, -2.0) },
      // FP16-SAFE wrapped clocks (never overflow 10-bit binary16 mantissa!)
      uPhaseWater:  { value: 0.0 },
      uPhaseWind:   { value: 0.0 },
      uPhaseWind2:  { value: 0.0 }
    };

    this._syncOutputs(true);
  }

  // Clean JSON patch hook for UI sliders & future optional LLM "City Director"!
  applyPatch(patch) {
    if (!patch || typeof patch !== 'object') return;
    if (typeof patch.lat === 'number') this.state.lat = patch.lat;
    if (typeof patch.lon === 'number') this.state.lon = patch.lon;
    if (typeof patch.dayOfYear === 'number') this.state.dayOfYear = ((patch.dayOfYear - 1) % 365 + 365) % 365 + 1;
    if (typeof patch.timeOfDay === 'number') this.state.timeOfDay = ((patch.timeOfDay % 24) + 24) % 24;
    if (typeof patch.timeSpeed === 'number') this.state.timeSpeed = patch.timeSpeed;
    if (typeof patch.season === 'string') this.state.season = patch.season;
    if (typeof patch.rain === 'number') this.state.rain = Math.max(0, Math.min(1, patch.rain));
    if (typeof patch.windScale === 'number') this.state.windScale = Math.max(0, Math.min(2.5, patch.windScale));
    this._syncOutputs(false);
  }

  // Fixed-timestep update called once per animation frame
  update(rawDt) {
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    this.acc += dt;
    let steps = 0;
    while (this.acc >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this._fixedStep(FIXED_DT);
      this.acc -= FIXED_DT;
      steps++;
    }
    this.alpha = this.acc / FIXED_DT;
    this._syncOutputs(false);
  }

  _fixedStep(dt) {
    this.simTime += dt;
    if (this.state.timeSpeed !== 0) {
      this.state.timeOfDay = ((this.state.timeOfDay + (dt * this.state.timeSpeed) / 3600) % 24 + 24) % 24;
    }
    evaluateAtmosphere(this.state, this.atmo);
    this.forces.step(dt, this.simTime, this.state, this.atmo);
  }

  _syncOutputs(forceLUT) {
    evaluateAtmosphere(this.state, this.atmo);
    const a = this.atmo, f = this.forces, u = this.u;

    u.uSunDir.value.set(a.lightDir[0], a.lightDir[1], a.lightDir[2]);
    u.uSunCol.value.setRGB(a.sunCol[0], a.sunCol[1], a.sunCol[2]);
    u.uHemiSky.value.setRGB(a.hemiSky[0], a.hemiSky[1], a.hemiSky[2]);
    u.uHemiGnd.value.setRGB(a.hemiGnd[0], a.hemiGnd[1], a.hemiGnd[2]);
    u.uSkyCol.value.setRGB(a.horizon[0], a.horizon[1], a.horizon[2]);
    u.uFogCol.value.setRGB(a.fogCol[0], a.fogCol[1], a.fogCol[2]);
    u.uFogDensity.value = a.fogDensity;
    u.uNight.value = a.nightFactor;

    u.uRain.value = this.state.rain;
    u.uWetOpen.value = f.wetOpen;
    u.uWetShade.value = f.wetShade;
    u.uPuddle.value = Math.max(0.18, f.puddleLevel);
    u.uDust.value = f.dustFilm;
    u.uWind.value.set(f.windX, f.windZ);

    // FP16-safe periodic phase wrapping (modulo 2π in 64-bit JS!)
    u.uPhaseWater.value = (this.simTime * 1.35) % TWO_PI;
    u.uPhaseWind.value  = (this.simTime * 1.55) % TWO_PI;
    u.uPhaseWind2.value = (this.simTime * 1.15) % TWO_PI;

    // Dirty-key sky LUT re-bake (only when sun moves > 0.6 deg or season/rain steps!)
    const skyKey = `${this.state.season}|${Math.round(a.elDeg * 1.6)}|${Math.round(a.sunDir[0] * 40)}|${Math.round(this.state.rain * 15)}`;
    if (forceLUT || skyKey !== this._lastSkyKey) {
      this._lastSkyKey = skyKey;
      bakeSkyViewLUT(this.skyCanvas, a);
      this.skyTex.needsUpdate = true;
    }
  }

  formatClock() {
    const h = Math.floor(this.state.timeOfDay) % 24;
    const m = Math.floor((this.state.timeOfDay - Math.floor(this.state.timeOfDay)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  // Mandatory low-RAM Android webglcontextlost recovery guard
  static attachContextGuard(canvas, onLost, onRestored) {
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      onLost?.();
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      onRestored?.();
    }, false);
  }
}
