import * as THREE from 'three';
import type { Vehicle } from '../entities/Vehicle';

/**
 * Hai đèn dùng chung cho mọi xe hú còi, luôn bám hai xe gần người chơi nhất.
 * Số đèn trong cảnh vì thế không đổi: thêm đèn giữa chừng buộc Three.js dịch lại toàn bộ shader và game đứng hình vài giây.
 */
export class SirenLights {
  private lights: THREE.PointLight[] = [];

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0x2288ff, 0, 15);
      light.position.set(0, -50, 0);
      this.lights.push(light);
      scene.add(light);
    }
  }

  public update(vehicles: Vehicle[], near: THREE.Vector3): void {
    let a: Vehicle | null = null;
    let b: Vehicle | null = null;
    let da = 70 * 70;
    let db = da;
    for (const v of vehicles) {
      if (!v.sirenActive) continue;
      const d = v.position.distanceToSquared(near);
      if (d < da) {
        b = a;
        db = da;
        a = v;
        da = d;
      } else if (d < db) {
        b = v;
        db = d;
      }
    }
    this.attach(this.lights[0], a);
    this.attach(this.lights[1], b);
  }

  private attach(light: THREE.PointLight, v: Vehicle | null): void {
    light.intensity = v ? 16 : 0;
    if (!v) return;
    light.color.setHex(v.sirenColor);
    light.position.set(v.position.x, v.position.y + 2.2, v.position.z);
  }
}
