import * as THREE from 'three';
import { ROAD_CENTERS } from '../world/CityWorld';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { ModelSlotKey } from '../types';
import { Vehicle, type VehicleInput } from './Vehicle';

interface TrafficDriver {
  vehicle: Vehicle;
  axis: 'x' | 'z';
  dir: 1 | -1;
  roadIndex: number; // 0..4 index into ROAD_CENTERS
  cruiseSpeed: number;
  turnCooldown: number;
  waited: number; // số giây đã đứng chờ sau một xe khác
  passing: number; // số giây còn lại để lách sang bên vượt xe đang chắn
}

const LANE_OFFSET = 3.2;

/**
 * Quản lý 7 xe dân dụng (ô tô sedan, thể thao, xe tải, xe cấp cứu) tự chạy tuần hoàn
 * đúng làn đường trên lưới 5x5 và tự dừng lại nếu có người đi bộ / người chơi chắn mũi xe.
 */
export class TrafficManager {
  private drivers = new Map<Vehicle, TrafficDriver>();
  private scene: THREE.Scene;
  private allVehicles: Vehicle[];
  private nextId = 100;

  constructor(scene: THREE.Scene, allVehicles: Vehicle[]) {
    this.scene = scene;
    this.allVehicles = allVehicles;
  }

  public spawnInitialTraffic(): void {
    const configs: Array<{ slot: ModelSlotKey; axis: 'x' | 'z'; roadIndex: number; dir: 1 | -1; along: number }> = [
      { slot: 'car_civilian_1', axis: 'x', roadIndex: 2, dir: 1, along: -68 },
      { slot: 'car_civilian_2', axis: 'x', roadIndex: 1, dir: -1, along: 64 },
      { slot: 'car_civilian_1', axis: 'x', roadIndex: 3, dir: 1, along: -24 },
      { slot: 'car_truck', axis: 'z', roadIndex: 1, dir: 1, along: -72 },
      { slot: 'car_ambulance', axis: 'z', roadIndex: 2, dir: -1, along: 74 },
      { slot: 'car_civilian_2', axis: 'z', roadIndex: 3, dir: 1, along: -18 },
      { slot: 'car_civilian_1', axis: 'x', roadIndex: 0, dir: 1, along: 15 },
    ];

    for (const cfg of configs) {
      const roadCoord = ROAD_CENTERS[cfg.roadIndex];
      let x = 0;
      let z = 0;
      let heading = 0;

      if (cfg.axis === 'x') {
        x = cfg.along;
        z = roadCoord + (cfg.dir === 1 ? LANE_OFFSET : -LANE_OFFSET);
        heading = cfg.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        z = cfg.along;
        x = roadCoord + (cfg.dir === 1 ? -LANE_OFFSET : LANE_OFFSET);
        heading = cfg.dir === 1 ? 0 : Math.PI;
      }

      const v = new Vehicle(`traffic_${this.nextId++}`, cfg.slot, x, z, heading);
      if (cfg.slot === 'car_ambulance') {
        v.sirenActive = true;
      }
      this.scene.add(v.root);
      this.allVehicles.push(v);

      this.drivers.set(v, {
        vehicle: v,
        axis: cfg.axis,
        dir: cfg.dir,
        roadIndex: cfg.roadIndex,
        cruiseSpeed: cfg.slot === 'car_truck' ? 8.5 : 11.0,
        turnCooldown: 0,
        waited: 0,
        passing: 0,
      });
    }
  }

  public hasAiDriver(vehicle: Vehicle): boolean {
    return this.drivers.has(vehicle);
  }

  /** Khi người chơi cướp xe: loại bỏ tài xế AI khỏi xe */
  public ejectDriver(vehicle: Vehicle): boolean {
    return this.drivers.delete(vehicle);
  }

  public update(
    dt: number,
    collision: CollisionWorld,
    playerPos: THREE.Vector3,
    playerVehicle: Vehicle | null,
    pedestrianPositions: THREE.Vector3[]
  ): void {
    const safeDt = Math.min(dt, 0.05);

    for (const driver of this.drivers.values()) {
      const v = driver.vehicle;
      if (v.occupiedByPlayer) continue;

      driver.turnCooldown = Math.max(0, driver.turnCooldown - safeDt);

      // Rẽ tại ngã tư hoặc quay đầu ở rìa bản đồ
      const coordAlong = driver.axis === 'x' ? v.position.x : v.position.z;
      if (driver.turnCooldown <= 0) {
        for (let i = 0; i < ROAD_CENTERS.length; i++) {
          const rc = ROAD_CENTERS[i];
          if (Math.abs(coordAlong - rc) < 2.2) {
            const atEdge = (i === 0 && driver.dir === -1) || (i === ROAD_CENTERS.length - 1 && driver.dir === 1);
            if (atEdge || Math.random() < 0.38) {
              // Rẽ 90 độ sang đường cắt ngang
              const newAxis = driver.axis === 'x' ? 'z' : 'x';
              const newRoadIndex = i;
              let newDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
              if (driver.roadIndex === 0) newDir = 1;
              else if (driver.roadIndex === ROAD_CENTERS.length - 1) newDir = -1;

              driver.axis = newAxis;
              driver.roadIndex = newRoadIndex;
              driver.dir = newDir;
              driver.turnCooldown = 2.6;
              break;
            } else {
              driver.turnCooldown = 1.6;
            }
          }
        }
      }

      // Tính điểm mục tiêu phía trước trên đúng làn đường
      const roadCoord = ROAD_CENTERS[driver.roadIndex];
      const lookAhead = 14;
      let targetX = v.position.x;
      let targetZ = v.position.z;
      driver.passing = Math.max(0, driver.passing - safeDt);
      // Đang vượt thì đi sang làn bên kia, và nhìn gần hơn để đánh lái dứt khoát
      const lane = driver.passing > 0 ? -LANE_OFFSET : LANE_OFFSET;
      const ahead = driver.passing > 0 ? 7 : lookAhead;
      if (driver.axis === 'x') {
        targetX = v.position.x + driver.dir * ahead;
        targetZ = roadCoord + driver.dir * lane;
      } else {
        targetZ = v.position.z + driver.dir * ahead;
        targetX = roadCoord - driver.dir * lane;
      }

      const desiredHeading = Math.atan2(targetX - v.position.x, targetZ - v.position.z);
      const angleDiff = normalizeAngle(desiredHeading - v.heading);
      const steer = THREE.MathUtils.clamp(angleDiff * 2.2, -1, 1);

      // Kiểm tra chướng ngại vật (người chơi, NPC, xe khác) ngay trước mũi xe để phanh lịch sự
      const person = this.isPersonAhead(v, playerPos, playerVehicle, pedestrianPositions);
      const car = driver.passing <= 0 && this.isVehicleAhead(v);
      const blocked = person || car;

      // Chờ sau xe khác quá lâu (xe bỏ giữa đường, hai xe nhường nhau) thì lách qua, để phố không kẹt cứng
      if (car && !person && Math.abs(v.speed) < 0.6) {
        driver.waited += safeDt;
        if (driver.waited > 2.5 + (driver.roadIndex + (driver.dir === 1 ? 0 : 0.5)) * 0.6) {
          driver.waited = 0;
          driver.passing = 2.6;
        }
      } else if (!car) {
        driver.waited = 0;
      }

      const input: VehicleInput = {
        throttle: blocked ? -0.6 : v.speed < driver.cruiseSpeed ? 0.65 : 0,
        steer,
        handbrake: blocked && Math.abs(v.speed) > 1,
        boost: false,
      };
      if (blocked && v.speed <= 0.4) {
        v.speed = 0;
        input.throttle = 0;
      }

      v.update(safeDt, input, collision, this.allVehicles);
    }
  }

  private isPersonAhead(
    v: Vehicle,
    playerPos: THREE.Vector3,
    playerVehicle: Vehicle | null,
    peds: THREE.Vector3[]
  ): boolean {
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const checkRange = 8.2;

    // 1. Người chơi đi bộ chắn trước xe
    if (!playerVehicle && this.pointInFrontCone(v.position, fx, fz, playerPos, checkRange, 2.3)) {
      return true;
    }

    // 2. NPC đi bộ
    for (const p of peds) {
      if (this.pointInFrontCone(v.position, fx, fz, p, checkRange, 2.1)) {
        return true;
      }
    }

    return false;
  }

  private isVehicleAhead(v: Vehicle): boolean {
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    for (const other of this.allVehicles) {
      if (other === v || other.position.y > 2) continue;
      if (this.pointInFrontCone(v.position, fx, fz, other.position, 9.2, 2.6)) {
        return true;
      }
    }

    return false;
  }

  private pointInFrontCone(
    origin: THREE.Vector3,
    fx: number,
    fz: number,
    pt: THREE.Vector3,
    maxDist: number,
    halfWidth: number
  ): boolean {
    const dx = pt.x - origin.x;
    const dz = pt.z - origin.z;
    const forwardDist = dx * fx + dz * fz;
    if (forwardDist < 1.8 || forwardDist > maxDist) return false;
    const sideDist = Math.abs(dx * -fz + dz * fx);
    return sideDist < halfWidth;
  }
}

function normalizeAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}
