// AAA Altitude-Aware Camera Rig (CesiumJS / Google Earth Studio Logarithmic Scaling!)
// Close to the sidewalk -> silky centimeter control; high above Tokyo -> effortless sweeps!
// Walk Mode: realistic 2.6 m/s human stroll (or 5.5 m/s jog) w/ smooth damping & terrain following!
import * as THREE from 'three';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class SmartCameraRig {
  constructor(camera, controls) {
    this.camera = camera;
    this.controls = controls;
    this.walkSpeed = 2.6;     // true brisk human walking speed (was crazy 9.5 m/s!)
    this.jogSpeed = 5.6;
    this.isJogging = false;
    this._vel = 0;            // smoothly damped forward velocity
    this._fwd = new THREE.Vector3();
    this._step = new THREE.Vector3();
  }

  update(dt, walkMode, walkDir, sampleFn) {
    const cam = this.camera, ctl = this.controls;
    const gndY = sampleFn ? sampleFn(cam.position.x, cam.position.z) : 0;
    const agl = Math.max(1.2, cam.position.y - gndY); // Altitude Above Ground Level!

    if (walkMode) {
      // Gentle eye-level touch look (no 180-deg accidental whip on a phone screen!)
      ctl.rotateSpeed = 0.28;
      ctl.panSpeed = 0.16;
      ctl.zoomSpeed = 0.24;

      const targetVel = walkDir * (this.isJogging ? this.jogSpeed : this.walkSpeed);
      this._vel += (targetVel - this._vel) * Math.min(1, dt * 8.5);
      if (Math.abs(this._vel) > 0.01) {
        cam.getWorldDirection(this._fwd);
        this._fwd.y = 0; this._fwd.normalize();
        this._step.copy(this._fwd).multiplyScalar(this._vel * dt);
        cam.position.add(this._step);
        ctl.target.add(this._step);
      }
      // Smoothly hug hills & stairs in Porto at 1.72m eye height!
      const nextGnd = sampleFn ? sampleFn(cam.position.x, cam.position.z) : 0;
      const desiredY = nextGnd + 1.85;
      const dy = (desiredY - cam.position.y) * Math.min(1, dt * 7.0);
      cam.position.y += dy;
      ctl.target.y += dy;
    } else {
      // Logarithmic / linear AGL speed scaling (Google Earth / CesiumJS feel!)
      ctl.rotateSpeed = clamp(0.18 + agl / 135, 0.20, 0.92);
      ctl.panSpeed    = clamp(0.08 + agl / 95,  0.10, 1.25);
      ctl.zoomSpeed   = clamp(0.24 + agl / 150, 0.28, 1.05);
      this._vel = 0;
    }
  }
}
