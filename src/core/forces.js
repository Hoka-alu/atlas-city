// Physical World Forces: Gravity, Taylor-Advected Wind Gusts, Diurnal Temp/Humidity,
// Dual-Channel Wetness (Far Cry 6 split + Washburn capillarity), FAO-56 Evaporation & Dust Film!
import { SEASONS } from './atmosphere.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class ForcesSystem {
  constructor() {
    this.gravity = 9.80665;
    this.windX = 2.0;
    this.windZ = -2.0;
    this.windSpeed = 2.8;
    this.gustFactor = 1.0;
    this.tempC = 29.0;
    this.humidity = 0.56;
    this.evapRate = 0.0;
    this.wetOpen = 0.0;    // sunlit roofs, open asphalt centers (dries fast)
    this.wetShade = 0.0;   // alleys, gutters, porous sandcrete bases (dries slow!)
    this.puddleLevel = 0.0;// curb gutter pooled water depth (0..1)
    this.dustFilm = 0.14;  // Harmattan ochre dust coating (washes off in rain!)
    this._outWind = { x: 0, z: 0, speed: 0 };
  }

  step(dt, simTime, state, atmo) {
    const s = SEASONS[state.season] || SEASONS.dry;

    // 1. Diurnal temperature lagged ~2.5h behind solar noon (coldest ~05:30, hottest ~14:30)
    const thermalPhase = ((state.timeOfDay - 8.5) / 24) * Math.PI * 2;
    const rainCool = state.rain * 4.2;
    this.tempC = s.baseTemp + Math.sin(thermalPhase) * s.tempAmp - rainCool;
    this.humidity = clamp(s.baseHum + state.rain * 0.42 - Math.sin(thermalPhase) * 0.10, 0.12, 0.99);

    // 2. Davenport/Kaimal-inspired multi-octave wind gusts (zero random stutter)
    const stormBoost = 1 + state.rain * 0.85;
    const g1 = Math.sin(simTime * 0.37) * 0.28;
    const g2 = Math.sin(simTime * 0.91 + 1.7) * 0.16;
    const g3 = Math.cos(simTime * 1.83 + 0.6) * 0.08;
    this.gustFactor = clamp(1.0 + g1 + g2 + g3, 0.52, 1.68);
    this.windSpeed = s.windBase * state.windScale * stormBoost * this.gustFactor;
    this.windX = s.windX * this.windSpeed;
    this.windZ = s.windZ * this.windSpeed;

    // 3. FAO-56 Penman-Monteith-inspired evaporation index ET0 (0..1 normalized drying rate)
    // Driven by solar radiation (dayFactor), air temp, wind advection, & vapor-pressure deficit (1 - humidity)
    const radTerm = Math.max(0.08, atmo.dayFactor) * (1 - state.rain * 0.88);
    const vpd = Math.max(0.02, 1.0 - this.humidity);
    const tempTerm = clamp((this.tempC - 8) / 30, 0.1, 1.25);
    const windTerm = 0.65 + clamp(this.windSpeed / 12, 0, 1.0);
    this.evapRate = clamp(radTerm * vpd * tempTerm * windTerm * 0.065, 0.001, 0.085);

    // 4. Dual-Channel Wetness + Washburn Capillary Drying Memory
    if (state.rain > 0.02) {
      const wetIn = state.rain * 0.22 * dt;
      this.wetOpen = clamp(this.wetOpen + wetIn, 0, 1);
      this.wetShade = clamp(this.wetShade + wetIn * 0.78, 0, 1);
      this.puddleLevel = clamp(this.puddleLevel + state.rain * 0.14 * dt, 0, 1);
      // Rain washes Harmattan dust clean off roofs, windows & cars!
      this.dustFilm = clamp(this.dustFilm - state.rain * 0.28 * dt, 0, 1);
    } else {
      // Open surfaces dry fast; shaded alleys/porous bases stay damp ~3.2x longer!
      this.wetOpen = clamp(this.wetOpen - this.evapRate * dt, 0, 1);
      this.wetShade = clamp(this.wetShade - this.evapRate * 0.31 * dt, 0, 1);
      // Gutters drain slowly via Manning outflow + evaporation
      this.puddleLevel = clamp(this.puddleLevel - (0.012 + this.evapRate * 0.45) * dt, 0, 1);
      // Harmattan wind steadily deposits ochre dust film
      const dustTarget = s.dust * (0.4 + 0.6 * clamp(state.windScale, 0, 1.5));
      this.dustFilm = clamp(this.dustFilm + (dustTarget - this.dustFilm) * 0.045 * dt, 0, 1);
    }
  }

  // Taylor's Frozen Turbulence Hypothesis: advect gusts spatially along mean wind!
  sampleWindAt(x, z, simTime) {
    const ax = x - this.windX * simTime * 0.85;
    const az = z - this.windZ * simTime * 0.85;
    const wave = 1.0 + 0.32 * Math.sin(ax * 0.045 + az * 0.032) + 0.16 * Math.cos(az * 0.075 - ax * 0.028);
    this._outWind.x = this.windX * wave;
    this._outWind.z = this.windZ * wave;
    this._outWind.speed = this.windSpeed * wave;
    return this._outWind;
  }
}
