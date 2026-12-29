import * as THREE from 'three';
import type { ModelSlotKey } from '../types';
import { assetLibrary, NO_PAINT, ROTOR_ROOT, type AssetInstance } from '../assets/AssetLoader';
import type { CollisionWorld } from '../physics/CollisionWorld';

export interface VehicleInput {
  throttle: number; // -1..1
  steer: number; // -1..1 (+1 = left, -1 = right)
  handbrake: boolean;
  boost: boolean;
  ascend?: boolean; // Dành cho trực thăng (Space)
  descend?: boolean; // Dành cho trực thăng (C / Ctrl / Q)
}

const PAINT_PALETTE = [
  0xff4d94, // Vice Pink
  0x00f5d4, // Tropical Cyan
  0xfacc15, // Sunshine Yellow
  0x38bdf8, // Sky Blue
  0xf97316, // Sunset Orange
  0xa855f7, // Neon Purple
  0x4ade80, // Mint Green
  0xef4444, // Racing Red
  0xf8fafc, // Pearl White
];

/**
 * Vật lý phương tiện Arcade thân thiện với trẻ em:
 * - Hỗ trợ ô tô dân dụng, xe thể thao, xe cảnh sát, xe tải, xe cấp cứu và MÁY BAY TRỰC THĂNG bay tự do!
 * - Tăng tốc mượt, drift vui tay với Space (ô tô) hoặc bay lên/hạ cánh mượt mà (trực thăng)
 * - Không bao giờ lật úp, bay xe hay kẹt tường
 */
export class Vehicle {
  public readonly id: string;
  public readonly slot: ModelSlotKey;
  public readonly isPolice: boolean;
  public readonly isAmbulance: boolean;
  public readonly isTruck: boolean;
  public readonly isHelicopter: boolean;
  public readonly instance: AssetInstance;
  public readonly root: THREE.Group;

  public position = new THREE.Vector3();
  public heading = 0; // Radians, 0 = +Z
  public speed = 0; // m/s (dương = tiến theo +Z)
  public verticalSpeed = 0;
  public steerAngle = 0;
  public health = 100;
  public maxHealth = 100;
  public occupiedByPlayer = false;
  public sirenActive = false;
  public sirenColor = 0x2288ff;

  public maxSpeed: number;
  public boostSpeed: number;
  public readonly collisionRadius: number;

  private paintMaterials: THREE.MeshStandardMaterial[] = [];
  private sirenRed?: THREE.Mesh;
  private sirenBlue?: THREE.Mesh;
  private sirenPhase = 0;
  private rotorObjects: Array<{ obj: THREE.Object3D; axis: 'x' | 'y' | 'z' }> = [];
  private rotorDisc?: THREE.Mesh;
  private rotorSpeed = 0;
  private bodyTiltRoll = 0;
  private bodyTiltPitch = 0;
  private lastPaintIndex = -1;

  constructor(id: string, slot: ModelSlotKey, x: number, z: number, heading = 0) {
    this.id = id;
    this.slot = slot;
    this.isPolice = slot === 'car_police';
    this.isAmbulance = slot === 'car_ambulance';
    this.isTruck = slot === 'car_truck';
    this.isHelicopter = slot === 'helicopter';

    if (this.isHelicopter) {
      this.maxSpeed = 28;
      this.boostSpeed = 40;
      this.collisionRadius = 2.4;
      this.maxHealth = 160;
      this.health = 160;
    } else if (this.isTruck) {
      this.maxSpeed = 17;
      this.boostSpeed = 23;
      this.collisionRadius = 1.9;
      this.maxHealth = 150;
      this.health = 150;
    } else if (this.isAmbulance) {
      this.maxSpeed = 22;
      this.boostSpeed = 30;
      this.collisionRadius = 1.65;
      this.maxHealth = 130;
      this.health = 130;
    } else if (slot === 'car_civilian_2') {
      this.maxSpeed = 25;
      this.boostSpeed = 34;
      this.collisionRadius = 1.45;
    } else if (this.isPolice) {
      this.maxSpeed = 24;
      this.boostSpeed = 33;
      this.collisionRadius = 1.45;
    } else {
      this.maxSpeed = 20;
      this.boostSpeed = 27;
      this.collisionRadius = 1.45;
    }

    this.instance = assetLibrary.instantiate(slot);
    this.root = this.instance.root;
    this.position.set(x, 0, z);
    this.heading = heading;
    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;

    this.collectPaintableMaterials();
    if (this.isPolice || this.isAmbulance) {
      this.attachEmergencyBeacon();
    }
    if (this.isHelicopter) {
      this.setupHelicopterRotors();
    }
  }

  private collectPaintableMaterials(): void {
    this.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.material) return;
      const m = obj.material;
      if (!(m instanceof THREE.MeshStandardMaterial) || NO_PAINT.test(`${obj.name} ${m.name}`)) return;
      const lum = m.color.r * 0.299 + m.color.g * 0.587 + m.color.b * 0.114;
      if (lum < 0.12 && !m.map) return;
      // Chỉ vật liệu sơn được mới cần bản riêng cho từng xe, còn lại dùng chung
      const own = m.clone();
      obj.material = own;
      this.paintMaterials.push(own);
    });
  }

  private attachEmergencyBeacon(): void {
    const box = new THREE.Box3().setFromObject(this.instance.motionRoot);
    const roofY = Math.max(1.3, box.max.y + 0.05);

    const beaconGroup = new THREE.Group();
    beaconGroup.position.set(0, roofY, this.isAmbulance ? 0.6 : 0);

    const colorA = 0xff2244;
    const colorB = this.isAmbulance ? 0xffffff : 0x2288ff;

    const matA = new THREE.MeshStandardMaterial({
      color: colorA,
      emissive: colorA,
      emissiveIntensity: 0.4,
    });
    const matB = new THREE.MeshStandardMaterial({
      color: colorB,
      emissive: colorB,
      emissiveIntensity: 0.4,
    });

    this.sirenRed = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.24), matA);
    this.sirenRed.position.set(-0.28, 0, 0);
    this.sirenBlue = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.24), matB);
    this.sirenBlue.position.set(0.28, 0, 0);

    beaconGroup.add(this.sirenRed, this.sirenBlue);
    this.instance.motionRoot.add(beaconGroup);
  }

  private setupHelicopterRotors(): void {
    this.root.traverse((obj) => {
      if (!ROTOR_ROOT.test(obj.name)) return;
      // Cánh quạt dẹt nên trục quay là chiều mỏng nhất của nó
      const box = new THREE.Box3();
      for (const c of obj.children) {
        const geo = (c as THREE.Mesh).geometry;
        if (!geo) continue;
        geo.computeBoundingBox();
        if (geo.boundingBox) box.union(geo.boundingBox);
      }
      if (box.isEmpty()) return;
      const s = box.getSize(new THREE.Vector3());
      const axis = s.x <= s.y && s.x <= s.z ? 'x' : s.y <= s.z ? 'y' : 'z';
      this.rotorObjects.push({ obj, axis });
    });

    // Thêm đĩa cánh quạt mờ quay tít phía trên khi bay để trực thăng luôn sinh động kể cả khi GLB liền khối
    const box = new THREE.Box3().setFromObject(this.instance.motionRoot);
    const disc = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 3.4, 28),
      new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(0, Math.max(2.2, box.max.y - 0.12), 0.2);
    this.rotorDisc = disc;
    this.instance.motionRoot.add(disc);
  }

  public repaintRandomColor(): string {
    let idx = Math.floor(Math.random() * PAINT_PALETTE.length);
    if (idx === this.lastPaintIndex) {
      idx = (idx + 1) % PAINT_PALETTE.length;
    }
    this.lastPaintIndex = idx;
    const hex = PAINT_PALETTE[idx];
    this.setPaintColor(hex);
    this.health = this.maxHealth;
    return `#${hex.toString(16).padStart(6, '0')}`;
  }

  public setPaintColor(hex: number): void {
    const targetColor = new THREE.Color(hex);
    for (const mat of this.paintMaterials) {
      mat.color.copy(targetColor);
    }
  }

  public getForwardVector(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  public getRightVector(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  public getSafeExitPosition(collision: CollisionWorld): THREE.Vector3 {
    const right = this.getRightVector();
    const forward = this.getForwardVector();
    const sideDist = this.isHelicopter ? 3.2 : this.isTruck ? 2.5 : 2.1;
    const offsets = [
      right.clone().multiplyScalar(sideDist),
      right.clone().multiplyScalar(-sideDist),
      forward.clone().multiplyScalar(-3.2),
      forward.clone().multiplyScalar(3.2),
    ];

    for (const off of offsets) {
      const candidate = this.position.clone().add(off);
      candidate.y = 0;
      if (!collision.isPointBlocked(candidate.x, candidate.z, 0.55)) {
        return candidate;
      }
    }
    return new THREE.Vector3(this.position.x, 0, this.position.z + sideDist);
  }

  public update(dt: number, input: VehicleInput, collision: CollisionWorld, otherVehicles: Vehicle[]): void {
    const safeDt = Math.min(dt, 0.05);

    if (this.isHelicopter) {
      this.updateHelicopter(safeDt, input, collision);
      return;
    }

    const topSpeed = input.boost ? this.boostSpeed : this.maxSpeed;
    const accelRate = this.isTruck ? (input.boost ? 14 : 9.5) : input.boost ? 22 : 14;
    const brakeRate = 24;
    const coastDrag = input.handbrake ? 14 : 6.5;

    // 1. Tăng tốc / Phanh / Lùi
    if (input.throttle > 0.05) {
      if (this.speed < 0) {
        this.speed += brakeRate * safeDt;
      } else {
        this.speed += accelRate * input.throttle * safeDt;
      }
    } else if (input.throttle < -0.05) {
      if (this.speed > 0.5) {
        this.speed -= brakeRate * safeDt;
      } else {
        this.speed += 10 * input.throttle * safeDt;
      }
    } else {
      if (Math.abs(this.speed) < coastDrag * safeDt) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * coastDrag * safeDt;
      }
    }

    if (input.handbrake && Math.abs(this.speed) > 1.5) {
      this.speed *= Math.max(0, 1 - 1.4 * safeDt);
    }

    this.speed = THREE.MathUtils.clamp(this.speed, -9.5, topSpeed);

    // 2. Đánh lái mượt
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, input.steer, Math.min(1, safeDt * 9));
    const speedFactor = Math.min(1, Math.abs(this.speed) / 3.5);
    const baseTurn = this.isTruck ? 1.75 : 2.25;
    const turnRate = (input.handbrake ? baseTurn * 1.35 : baseTurn) * speedFactor;
    const reverseSign = this.speed >= -0.05 ? 1 : -1;
    this.heading += this.steerAngle * turnRate * reverseSign * safeDt;

    // 3. Di chuyển
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.position.x += fx * this.speed * safeDt;
    this.position.z += fz * this.speed * safeDt;
    this.position.y = 0;

    // 4. Va chạm với tường / tòa nhà
    const bumperOff = this.isTruck ? 1.65 : this.isAmbulance ? 1.25 : 0.9;
    const bumperRad = this.isTruck ? 1.35 : 1.15;

    const frontPos = new THREE.Vector3(this.position.x + fx * bumperOff, 0, this.position.z + fz * bumperOff);
    const frontRes = collision.resolveCircle(frontPos, bumperRad, 2.2);
    if (frontRes.hit) {
      this.position.x = frontPos.x - fx * bumperOff;
      this.position.z = frontPos.z - fz * bumperOff;
    }

    const rearPos = new THREE.Vector3(this.position.x - fx * bumperOff, 0, this.position.z - fz * bumperOff);
    const rearRes = collision.resolveCircle(rearPos, bumperRad, 2.2);
    if (rearRes.hit) {
      this.position.x = rearPos.x + fx * bumperOff;
      this.position.z = rearPos.z + fz * bumperOff;
    }

    const centerRes = collision.resolveCircle(this.position, this.collisionRadius, 2.2);
    // Đâm thẳng thì khựng lại, còn quệt dọc tường thì chỉ chậm đi một chút; tính theo thời gian nên máy nào cũng như nhau
    let headOn = -1;
    for (const r of [frontRes, rearRes, centerRes]) {
      if (r.hit) headOn = Math.max(headOn, Math.abs(r.normalX * fx + r.normalZ * fz));
    }
    if (headOn >= 0) {
      this.speed *= Math.pow(1 - 0.4 * headOn, safeDt * 60) * Math.exp(-0.5 * safeDt);
    }

    // 5. Va chạm nhẹ giữa các xe trên mặt đất
    for (const other of otherVehicles) {
      if (other === this || other.position.y > 2.2) continue;
      const dx = this.position.x - other.position.x;
      const dz = this.position.z - other.position.z;
      const minDist = this.collisionRadius + other.collisionRadius;
      const distSq = dx * dx + dz * dz;
      if (distSq > 0.0001 && distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const nz = dz / dist;
        this.position.x += nx * push;
        this.position.z += nz * push;
        other.position.x -= nx * push;
        other.position.z -= nz * push;
        this.speed *= Math.pow(0.78, safeDt * 60);
      }
    }

    // 6. Nghiêng thân xe
    const targetRoll = -this.steerAngle * Math.min(1, Math.abs(this.speed) / 14) * (input.handbrake ? 0.14 : 0.08);
    const targetPitch = -input.throttle * 0.045;
    this.bodyTiltRoll = THREE.MathUtils.lerp(this.bodyTiltRoll, targetRoll, Math.min(1, safeDt * 10));
    this.bodyTiltPitch = THREE.MathUtils.lerp(this.bodyTiltPitch, targetPitch, Math.min(1, safeDt * 10));

    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;
    this.instance.motionRoot.rotation.z = this.bodyTiltRoll;
    this.instance.motionRoot.rotation.x = this.bodyTiltPitch;

    this.updateSirenLights(safeDt);
  }

  private updateHelicopter(dt: number, input: VehicleInput, collision: CollisionWorld): void {
    const active = this.occupiedByPlayer || this.position.y > 0.05;
    const targetRotorSpeed = this.occupiedByPlayer ? 22 : this.position.y > 0.1 ? 14 : 0;
    this.rotorSpeed = THREE.MathUtils.lerp(this.rotorSpeed, targetRotorSpeed, Math.min(1, dt * 3.5));

    for (const r of this.rotorObjects) {
      r.obj.rotation[r.axis] += this.rotorSpeed * dt;
    }
    if (this.rotorDisc) {
      const mat = this.rotorDisc.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.clamp((this.rotorSpeed - 4) / 28, 0, 0.34);
      this.rotorDisc.rotation.z += this.rotorSpeed * dt * 1.4;
    }

    if (!active) {
      this.speed = 0;
      this.verticalSpeed = 0;
      // Xe khác có thể húc trực thăng đang đậu xê dịch
      this.root.position.copy(this.position);
      return;
    }

    // Điều khiển độ cao: Space bay lên, C / Ctrl / Q hạ xuống; nếu không có người lái tự hạ cánh êm
    let targetVY = 0;
    if (this.occupiedByPlayer) {
      if (input.ascend) targetVY = 11.5;
      else if (input.descend) targetVY = -10.5;
    } else if (this.position.y > 0) {
      targetVY = -5.5;
    }

    this.verticalSpeed = THREE.MathUtils.lerp(this.verticalSpeed, targetVY, Math.min(1, dt * 5));
    // Đáp được lên mái nhà, thay vì lọt vào trong rồi bị hất ra rìa toà nhà
    const floor = collision.roofHeight(this.position.x, this.position.z, this.position.y);
    this.position.y = THREE.MathUtils.clamp(this.position.y + this.verticalSpeed * dt, floor, 44);

    // Bay ngang khi đã rời mặt đất (hoặc đang tăng ga)
    const airborne = this.position.y > floor + 0.4;
    const topSpeed = input.boost ? this.boostSpeed : this.maxSpeed;
    const desiredSpeed = airborne ? input.throttle * topSpeed : input.throttle * 4;
    this.speed = THREE.MathUtils.lerp(this.speed, desiredSpeed, Math.min(1, dt * 3.5));

    const yawRate = airborne ? 1.85 : 0.9;
    this.heading += input.steer * yawRate * dt;

    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.position.x += fx * this.speed * dt;
    this.position.z += fz * this.speed * dt;

    // Giữ trong biên bản đồ & tránh xuyên tòa nhà khi bay thấp
    const limit = collision.worldLimit - 4;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -limit, limit);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -limit, limit);
    collision.resolveCircle(this.position, this.collisionRadius, 2.8);

    // Nghiêng mũi chúi tới khi bay nhanh & nghiêng cánh khi lượn
    const targetPitch = airborne ? (this.speed / this.boostSpeed) * 0.28 : 0;
    const targetRoll = airborne ? -input.steer * 0.26 : 0;
    this.bodyTiltPitch = THREE.MathUtils.lerp(this.bodyTiltPitch, targetPitch, Math.min(1, dt * 6));
    this.bodyTiltRoll = THREE.MathUtils.lerp(this.bodyTiltRoll, targetRoll, Math.min(1, dt * 6));

    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;
    this.instance.motionRoot.rotation.x = this.bodyTiltPitch;
    this.instance.motionRoot.rotation.z = this.bodyTiltRoll;
  }

  private updateSirenLights(dt: number): void {
    if (!this.sirenRed || !this.sirenBlue) return;
    const redMat = this.sirenRed.material as THREE.MeshStandardMaterial;
    const blueMat = this.sirenBlue.material as THREE.MeshStandardMaterial;

    if (this.sirenActive) {
      this.sirenPhase += dt * 11;
      const isA = Math.sin(this.sirenPhase) > 0;
      redMat.emissiveIntensity = isA ? 3.2 : 0.2;
      blueMat.emissiveIntensity = isA ? 0.2 : 3.2;
      this.sirenColor = isA ? 0xff2244 : this.isAmbulance ? 0xffffff : 0x2288ff;
    } else {
      redMat.emissiveIntensity = 0.35;
      blueMat.emissiveIntensity = 0.35;
    }
  }
}
