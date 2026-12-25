// AAA Altitude-Aware Camera Rig (Google Earth scaling + fixed Two-Finger Ground Pan!)
import * as THREE from 'three';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class SmartCameraRig {
  constructor(camera, controls) {
    this.camera = camera;
    this.controls = controls;
    // Horizontal ground-plane pan (Google Maps feel) + explicit 2-finger touch gesture
    this.controls.screenSpacePanning = false;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.walkSpeed = 2.6;
    this.jogSpeed = 5.6;
    this.isJogging = false;
    this._vel = 0;
    this._fwd = new THREE.Vector3();
    this._step = new THREE.Vector3();
  }

  update(dt, walkMode, walkDir, sampleFn) {
    const cam = this.camera, ctl = this.controls;
    const gndY = sampleFn ? sampleFn(cam.position.x, cam.position.z) : 0;
    const agl = Math.max(1.2, cam.position.y - gndY);

    if (walkMode) {
      ctl.rotateSpeed = 0.30;
      ctl.panSpeed = 0.55;
      ctl.zoomSpeed = 0.35;
      const targetVel = walkDir * (this.isJogging ? this.jogSpeed : this.walkSpeed);
      this._vel += (targetVel - this._vel) * Math.min(1, dt * 8.5);
      if (Math.abs(this._vel) > 0.01) {
        cam.getWorldDirection(this._fwd);
        this._fwd.y = 0; this._fwd.normalize();
        this._step.copy(this._fwd).multiplyScalar(this._vel * dt);
        cam.position.add(this._step);
        ctl.target.add(this._step);
      }
      const nextGnd = sampleFn ? sampleFn(cam.position.x, cam.position.z) : 0;
      const dy = (nextGnd + 1.85 - cam.position.y) * Math.min(1, dt * 7.0);
      cam.position.y += dy;
      ctl.target.y += dy;
    } else {
      ctl.rotateSpeed = clamp(0.22 + agl / 135, 0.24, 0.92);
      ctl.panSpeed    = clamp(0.72 + agl / 110, 0.75, 1.45);
      ctl.zoomSpeed   = clamp(0.45 + agl / 140, 0.50, 1.20);
      this._vel = 0;
    }
  }
}
