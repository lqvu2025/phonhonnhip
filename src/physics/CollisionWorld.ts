import * as THREE from 'three';
import type { ColliderBox } from '../types';

/**
 * Hệ thống va chạm gọn nhẹ AABB / Circle-Capsule trượt tường mượt mà,
 * không bao giờ kẹt góc hay bay xe, kèm raycast chống camera xuyên tường.
 */
export class CollisionWorld {
  public readonly boxes: ColliderBox[] = [];
  public readonly worldLimit: number;

  constructor(worldLimit = 117) {
    this.worldLimit = worldLimit;
  }

  public addBox(box: ColliderBox): void {
    this.boxes.push(box);
  }

  public addCenterBox(
    cx: number,
    cz: number,
    width: number,
    depth: number,
    height: number,
    tag: ColliderBox['tag'] = 'building'
  ): void {
    this.boxes.push({
      minX: cx - width / 2,
      maxX: cx + width / 2,
      minZ: cz - depth / 2,
      maxZ: cz + depth / 2,
      minY: 0,
      maxY: height,
      tag,
    });
  }

  /**
   * Đẩy hình tròn (nhân vật hoặc xe) ra khỏi tất cả AABB giao cắt, trả về có va chạm hay không.
   */
  public resolveCircle(pos: THREE.Vector3, radius: number, entityHeight = 1.75): { hit: boolean; normalX: number; normalZ: number } {
    let hit = false;
    let totalNX = 0;
    let totalNZ = 0;

    // 1. Giữ trong ranh giới khu phố
    const limit = this.worldLimit - radius;
    if (pos.x < -limit) {
      pos.x = -limit;
      hit = true;
      totalNX += 1;
    } else if (pos.x > limit) {
      pos.x = limit;
      hit = true;
      totalNX -= 1;
    }
    if (pos.z < -limit) {
      pos.z = -limit;
      hit = true;
      totalNZ += 1;
    } else if (pos.z > limit) {
      pos.z = limit;
      hit = true;
      totalNZ -= 1;
    }

    // 2. Giải va chạm với các khối công trình / vật cản (2 lượt để góc vuông không bị giật)
    for (let pass = 0; pass < 2; pass++) {
      for (const box of this.boxes) {
        if (pos.y >= box.maxY || pos.y + entityHeight <= box.minY) continue;

        const closestX = Math.max(box.minX, Math.min(pos.x, box.maxX));
        const closestZ = Math.max(box.minZ, Math.min(pos.z, box.maxZ));

        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          hit = true;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const overlap = radius - dist;
            const nx = dx / dist;
            const nz = dz / dist;
            pos.x += nx * overlap;
            pos.z += nz * overlap;
            totalNX += nx;
            totalNZ += nz;
          } else {
            // Tâm nằm bên trong hộp: đẩy ra cạnh gần nhất
            const left = Math.abs(pos.x - box.minX);
            const right = Math.abs(box.maxX - pos.x);
            const top = Math.abs(pos.z - box.minZ);
            const bottom = Math.abs(box.maxZ - pos.z);
            const minPen = Math.min(left, right, top, bottom);
            if (minPen === left) {
              pos.x = box.minX - radius;
              totalNX -= 1;
            } else if (minPen === right) {
              pos.x = box.maxX + radius;
              totalNX += 1;
            } else if (minPen === top) {
              pos.z = box.minZ - radius;
              totalNZ -= 1;
            } else {
              pos.z = box.maxZ + radius;
              totalNZ += 1;
            }
          }
        }
      }
    }

    const len = Math.hypot(totalNX, totalNZ);
    return {
      hit,
      normalX: len > 0 ? totalNX / len : 0,
      normalZ: len > 0 ? totalNZ / len : 0,
    };
  }

  /**
   * Kiểm tra tia từ mục tiêu (target) tới vị trí camera mong muốn (desired)
   * để kéo camera lại gần nếu bị tường/nhà chắn tầm nhìn.
   */
  public clipCameraRay(origin: THREE.Vector3, desired: THREE.Vector3, margin = 0.45): THREE.Vector3 {
    const dir = new THREE.Vector3().subVectors(desired, origin);
    const maxDist = dir.length();
    if (maxDist < 0.01) return desired.clone();
    dir.divideScalar(maxDist);

    let closestT = maxDist;

    for (const box of this.boxes) {
      if (box.tag === 'prop') continue; // Bỏ qua cột đèn nhỏ để camera không bị giật
      const t = intersectRayAABB(origin, dir, box, closestT);
      if (t !== null && t < closestT) {
        closestT = t;
      }
    }

    const finalDist = Math.max(1.2, closestT - margin);
    const result = origin.clone().addScaledVector(dir, finalDist);
    result.y = Math.max(0.6, result.y);
    return result;
  }

  /** Đi thẳng trên mặt đất từ a tới b có vướng gì không, tính cả bề ngang `padding` mỗi bên. */
  public segmentClear(ax: number, az: number, bx: number, bz: number, padding: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    for (const box of this.boxes) {
      let t0 = 0;
      let t1 = 1;
      if (Math.abs(dx) < 1e-6) {
        if (ax < box.minX - padding || ax > box.maxX + padding) continue;
      } else {
        const a = (box.minX - padding - ax) / dx;
        const b = (box.maxX + padding - ax) / dx;
        t0 = Math.max(t0, Math.min(a, b));
        t1 = Math.min(t1, Math.max(a, b));
        if (t0 > t1) continue;
      }
      if (Math.abs(dz) < 1e-6) {
        if (az < box.minZ - padding || az > box.maxZ + padding) continue;
      } else {
        const a = (box.minZ - padding - az) / dz;
        const b = (box.maxZ + padding - az) / dz;
        t0 = Math.max(t0, Math.min(a, b));
        t1 = Math.min(t1, Math.max(a, b));
        if (t0 > t1) continue;
      }
      return false;
    }
    return true;
  }

  /** Độ cao mái nhà ngay dưới một điểm đang ở độ cao y; 0 nếu bên dưới là mặt đất. */
  public roofHeight(x: number, z: number, y: number): number {
    let top = 0;
    for (const box of this.boxes) {
      if (box.tag !== 'building' || y < box.maxY - 0.6) continue;
      if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) top = Math.max(top, box.maxY);
    }
    return top;
  }

  public isPointBlocked(x: number, z: number, padding = 0.5): boolean {
    if (Math.abs(x) > this.worldLimit - padding || Math.abs(z) > this.worldLimit - padding) return true;
    for (const box of this.boxes) {
      if (
        x >= box.minX - padding &&
        x <= box.maxX + padding &&
        z >= box.minZ - padding &&
        z <= box.maxZ + padding
      ) {
        return true;
      }
    }
    return false;
  }
}

function intersectRayAABB(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  box: ColliderBox,
  maxDist: number
): number | null {
  let tmin = 0;
  let tmax = maxDist;

  // X slab
  if (Math.abs(dir.x) < 1e-6) {
    if (origin.x < box.minX || origin.x > box.maxX) return null;
  } else {
    const inv = 1 / dir.x;
    let t1 = (box.minX - origin.x) * inv;
    let t2 = (box.maxX - origin.x) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Y slab
  if (Math.abs(dir.y) < 1e-6) {
    if (origin.y < box.minY || origin.y > box.maxY) return null;
  } else {
    const inv = 1 / dir.y;
    let t1 = (box.minY - origin.y) * inv;
    let t2 = (box.maxY - origin.y) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Z slab
  if (Math.abs(dir.z) < 1e-6) {
    if (origin.z < box.minZ || origin.z > box.maxZ) return null;
  } else {
    const inv = 1 / dir.z;
    let t1 = (box.minZ - origin.z) * inv;
    let t2 = (box.maxZ - origin.z) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  return tmin > 0 ? tmin : null;
}
