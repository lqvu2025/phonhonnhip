import * as THREE from 'three';
import { assetLibrary, disposeInstance, type AssetInstance } from '../assets/AssetLoader';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { ModelSlotKey } from '../types';
import { ROAD_CENTERS, ROAD_WIDTH, WORLD_HALF_SIZE } from '../world/CityWorld';
import { EffectsAndCoins } from '../systems/EffectsAndCoins';
import type { Vehicle } from './Vehicle';

type NpcState = 'walk' | 'flee' | 'fight' | 'knocked';

export interface NpcAgent {
  id: number;
  slot: ModelSlotKey;
  instance: AssetInstance;
  root: THREE.Group;
  dizzyHalo: THREE.Group;
  angryBadge: THREE.Sprite;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  heading: number;
  state: NpcState;
  isHotHeaded: boolean;
  hp: number;
  stateTimer: number;
  attackCooldown: number;
  targetPoint: THREE.Vector3;
  hitCooldown: number;
}

const NPC_SLOTS: ModelSlotKey[] = ['npc_1', 'npc_2', 'npc_3'];

/**
 * Quản lý 18 người đi đường nam/nữ tự động dạo bộ dọc vỉa hè & Quảng trường:
 * - Bị đấm: bay lùi hài hước, nổi sao xoay trên đầu, rơi 2-5 đồng xu vàng
 * - 20% người "nóng tính" sẽ quay lại đánh tay đôi, 80% bỏ chạy
 * - Bị xe tông: hất văng hài hước lên trời rồi bỏ chạy
 */
export class NpcManager {
  public readonly npcs: NpcAgent[] = [];
  private scene: THREE.Scene;
  private nextId = 1;
  private targetCount = 18;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnInitial(collision: CollisionWorld): void {
    // 6 người gần Quảng trường trung tâm cho nhộn nhịp ngay lúc xuất phát
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const x = -26 + Math.cos(angle) * (8 + Math.random() * 6);
      const z = -26 + Math.sin(angle) * (8 + Math.random() * 6);
      if (!collision.isPointBlocked(x, z, 0.7)) {
        this.spawnNpcAt(x, z);
      }
    }

    while (this.npcs.length < this.targetCount) {
      const pt = this.pickRandomSidewalkPoint(collision);
      this.spawnNpcAt(pt.x, pt.z);
    }
  }

  public spawnFleeingDriver(pos: THREE.Vector3, awayFrom: THREE.Vector3, fx: EffectsAndCoins): void {
    // Nếu đang đủ số lượng, tái sử dụng NPC xa nhất để giữ FPS ổn định
    if (this.npcs.length >= this.targetCount + 4) {
      let far = 0;
      for (let i = 1; i < this.npcs.length; i++) {
        if (this.npcs[i].pos.distanceToSquared(pos) > this.npcs[far].pos.distanceToSquared(pos)) far = i;
      }
      disposeInstance(this.npcs.splice(far, 1)[0].instance);
    }
    const npc = this.spawnNpcAt(pos.x, pos.z);
    npc.state = 'flee';
    npc.stateTimer = 8;
    npc.heading = Math.atan2(pos.x - awayFrom.x, pos.z - awayFrom.z);
    npc.isHotHeaded = false;
    fx.spawnFloatingText(new THREE.Vector3(pos.x, 2.3, pos.z), 'Á! XE CỦA TÔI!', '#f97316');
  }

  private spawnNpcAt(x: number, z: number): NpcAgent {
    const slot = NPC_SLOTS[(this.nextId - 1) % NPC_SLOTS.length];
    const instance = assetLibrary.instantiate(slot);
    const root = instance.root;
    root.position.set(x, 0, z);

    const dizzyHalo = EffectsAndCoins.createDizzyHalo();
    root.add(dizzyHalo);

    const angryBadge = createEmojiSprite('😠');
    angryBadge.position.set(0, 2.25, 0);
    angryBadge.visible = false;
    root.add(angryBadge);

    this.scene.add(root);

    const agent: NpcAgent = {
      id: this.nextId++,
      slot,
      instance,
      root,
      dizzyHalo,
      angryBadge,
      pos: new THREE.Vector3(x, 0, z),
      vel: new THREE.Vector3(),
      heading: Math.random() * Math.PI * 2,
      state: 'walk',
      isHotHeaded: Math.random() < 0.2, // 20% người nóng tính
      hp: 45,
      stateTimer: 0,
      attackCooldown: 0,
      targetPoint: new THREE.Vector3(x, 0, z),
      hitCooldown: 0,
    };
    this.assignNextWaypoint(agent);
    this.npcs.push(agent);
    return agent;
  }

  /**
   * Kiểm tra cú đấm của người chơi trúng NPC nào
   */
  public handlePlayerPunch(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    powerMultiplier: number,
    fx: EffectsAndCoins
  ): { hitAny: boolean; crimePosition: THREE.Vector3 | null } {
    let hitAny = false;
    let crimePos: THREE.Vector3 | null = null;
    const reach = 2.55;

    for (const npc of this.npcs) {
      if (npc.hitCooldown > 0) continue;
      const toNpc = new THREE.Vector3().subVectors(npc.pos, origin);
      toNpc.y = 0;
      const dist = toNpc.length();
      if (dist > reach || dist < 0.01) continue;

      const dir = toNpc.clone().divideScalar(dist);
      if (dir.dot(forward) < 0.2) continue;

      hitAny = true;
      crimePos = npc.pos.clone();
      this.knockNpc(npc, dir, 7.5 * powerMultiplier, 4.4 * Math.min(1.5, powerMultiplier), 22 * powerMultiplier, fx, true);
    }

    return { hitAny, crimePosition: crimePos };
  }

  /**
   * Kiểm tra xe người chơi tông trúng NPC (hất văng lên trời hài hước!)
   */
  public checkVehicleHits(
    playerCar: Vehicle,
    fx: EffectsAndCoins,
    onHit: (pos: THREE.Vector3) => void
  ): void {
    const speedAbs = Math.abs(playerCar.speed);
    if (speedAbs < 3.2 || playerCar.position.y > 2.0) return;

    const hitRad = playerCar.collisionRadius + 0.75;
    for (const npc of this.npcs) {
      if (npc.hitCooldown > 0) continue;
      const dx = npc.pos.x - playerCar.position.x;
      const dz = npc.pos.z - playerCar.position.z;
      if (dx * dx + dz * dz < hitRad * hitRad) {
        const dir = new THREE.Vector3(dx, 0, dz).normalize();
        const boost = Math.min(2.2, speedAbs / 9);
        this.knockNpc(npc, dir, 10.5 * boost, 7.8 * boost, 30, fx, false);
        onHit(npc.pos.clone());
      }
    }
  }

  private knockNpc(
    npc: NpcAgent,
    dir: THREE.Vector3,
    horizSpeed: number,
    upSpeed: number,
    damage: number,
    fx: EffectsAndCoins,
    fromPunch: boolean
  ): void {
    npc.hp -= damage;
    npc.hitCooldown = 0.65;
    npc.state = 'knocked';
    npc.stateTimer = 1.45;
    npc.vel.set(dir.x * horizSpeed, upSpeed, dir.z * horizSpeed);
    npc.dizzyHalo.visible = true;
    npc.instance.animator?.setState('hit');

    // Rơi 2-5 đồng tiền xu vàng xoay tròn trên đất
    const coinCount = 2 + Math.floor(Math.random() * 4);
    fx.spawnCoins(npc.pos, coinCount, 5);
    fx.spawnComicBurst(new THREE.Vector3(npc.pos.x, npc.pos.y + 1.3, npc.pos.z));
    fx.spawnFloatingText(
      new THREE.Vector3(npc.pos.x, npc.pos.y + 2.2, npc.pos.z),
      fromPunch ? 'BỐP! ⭐' : 'BAY LÊN NÀO! ⭐',
      fromPunch ? '#ff5fa2' : '#f59e0b'
    );
  }

  public update(
    dt: number,
    collision: CollisionWorld,
    playerPos: THREE.Vector3,
    playerInVehicle: boolean,
    onPlayerPunchedByNpc: (dmg: number) => void
  ): void {
    const safeDt = Math.min(dt, 0.05);

    for (const npc of this.npcs) {
      npc.hitCooldown = Math.max(0, npc.hitCooldown - safeDt);
      npc.attackCooldown = Math.max(0, npc.attackCooldown - safeDt);

      if (npc.dizzyHalo.visible) {
        npc.dizzyHalo.rotation.y += safeDt * 6.5;
      }

      if (npc.state === 'knocked') {
        npc.stateTimer -= safeDt;
        npc.vel.y -= 17 * safeDt;
        npc.pos.addScaledVector(npc.vel, safeDt);

        if (npc.pos.y <= 0) {
          npc.pos.y = 0;
          npc.vel.y = 0;
          const drag = Math.pow(0.82, safeDt * 60);
          npc.vel.x *= drag;
          npc.vel.z *= drag;
        }
        collision.resolveCircle(npc.pos, 0.45, 1.75);

        if (npc.stateTimer <= 0 && npc.pos.y <= 0.02) {
          npc.dizzyHalo.visible = false;
          if (npc.hp <= 0 || !npc.isHotHeaded || playerInVehicle) {
            npc.state = 'flee';
            npc.stateTimer = 8;
            npc.angryBadge.visible = false;
          } else {
            npc.state = 'fight';
            npc.stateTimer = 10;
            npc.angryBadge.visible = true;
          }
        }
      } else if (npc.state === 'fight') {
        npc.stateTimer -= safeDt;
        const toPlayer = new THREE.Vector3(playerPos.x - npc.pos.x, 0, playerPos.z - npc.pos.z);
        const dist = toPlayer.length();

        if (npc.stateTimer <= 0 || dist > 22 || playerInVehicle) {
          npc.state = 'walk';
          npc.hp = 45;
          npc.angryBadge.visible = false;
        } else if (dist > 1.45) {
          toPlayer.divideScalar(dist);
          npc.pos.x += toPlayer.x * 4.4 * safeDt;
          npc.pos.z += toPlayer.z * 4.4 * safeDt;
          npc.heading = Math.atan2(toPlayer.x, toPlayer.z);
          npc.instance.animator?.setState('run');
        } else {
          npc.heading = Math.atan2(toPlayer.x, toPlayer.z);
          if (npc.attackCooldown <= 0) {
            npc.attackCooldown = 1.15;
            npc.instance.animator?.setState('attack');
            onPlayerPunchedByNpc(6);
          }
        }
        collision.resolveCircle(npc.pos, 0.45, 1.75);
      } else if (npc.state === 'flee') {
        npc.stateTimer -= safeDt;
        const awayX = npc.pos.x - playerPos.x;
        const awayZ = npc.pos.z - playerPos.z;
        const len = Math.hypot(awayX, awayZ) || 1;
        const dirX = awayX / len;
        const dirZ = awayZ / len;
        npc.pos.x += dirX * 5.8 * safeDt;
        npc.pos.z += dirZ * 5.8 * safeDt;
        npc.heading = Math.atan2(dirX, dirZ);
        collision.resolveCircle(npc.pos, 0.45, 1.75);
        npc.instance.animator?.setState('run');

        if (npc.stateTimer <= 0 || len > 36) {
          npc.state = 'walk';
          npc.hp = 45;
          this.assignNextWaypoint(npc);
        }
      } else {
        // Trạng thái đi dạo tự nhiên dọc vỉa hè
        const dx = npc.targetPoint.x - npc.pos.x;
        const dz = npc.targetPoint.z - npc.pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 1.2) {
          this.assignNextWaypoint(npc);
        } else {
          const speed = 1.85;
          npc.pos.x += (dx / dist) * speed * safeDt;
          npc.pos.z += (dz / dist) * speed * safeDt;
          npc.heading = Math.atan2(dx, dz);
          const res = collision.resolveCircle(npc.pos, 0.45, 1.75);
          if (res.hit) {
            this.assignNextWaypoint(npc);
          }
        }
        npc.instance.animator?.setState('walk');
      }

      npc.instance.animator?.updateLod(safeDt, npc.state === 'walk' ? 0.65 : 1, npc.pos.distanceToSquared(playerPos));
      npc.root.position.copy(npc.pos);
      // Xoay người dần, không quay phắt mỗi khi đổi hướng
      let turn = (npc.heading - npc.root.rotation.y) % (Math.PI * 2);
      if (turn > Math.PI) turn -= Math.PI * 2;
      else if (turn < -Math.PI) turn += Math.PI * 2;
      npc.root.rotation.y += turn * Math.min(1, safeDt * 9);
    }
  }

  private assignNextWaypoint(npc: NpcAgent): void {
    // Chọn đường vỉa hè gần nhất và bước dọc theo 1 đoạn 18-45m
    const offset = ROAD_WIDTH / 2 + 1.8;
    const axisX = Math.random() < 0.5;
    if (axisX) {
      const roadZ = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
      const side = Math.random() < 0.5 ? 1 : -1;
      const targetZ = THREE.MathUtils.clamp(roadZ + side * offset, -WORLD_HALF_SIZE + 6, WORLD_HALF_SIZE - 6);
      const targetX = THREE.MathUtils.clamp(npc.pos.x + (Math.random() < 0.5 ? 28 : -28), -108, 108);
      npc.targetPoint.set(targetX, 0, targetZ);
    } else {
      const roadX = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
      const side = Math.random() < 0.5 ? 1 : -1;
      const targetX = THREE.MathUtils.clamp(roadX + side * offset, -WORLD_HALF_SIZE + 6, WORLD_HALF_SIZE - 6);
      const targetZ = THREE.MathUtils.clamp(npc.pos.z + (Math.random() < 0.5 ? 28 : -28), -108, 108);
      npc.targetPoint.set(targetX, 0, targetZ);
    }
  }

  private pickRandomSidewalkPoint(collision: CollisionWorld): THREE.Vector3 {
    const offset = ROAD_WIDTH / 2 + 1.8;
    for (let tries = 0; tries < 25; tries++) {
      const road = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
      const side = Math.random() < 0.5 ? 1 : -1;
      const along = -98 + Math.random() * 196;
      const x = Math.random() < 0.5 ? along : road + side * offset;
      const z = Math.random() < 0.5 ? road + side * offset : along;
      if (!collision.isPointBlocked(x, z, 0.7)) {
        return new THREE.Vector3(x, 0, z);
      }
    }
    return new THREE.Vector3(-20, 0, -14);
  }
}

const emojiMaterials = new Map<string, THREE.SpriteMaterial>();

function createEmojiSprite(emoji: string): THREE.Sprite {
  const cached = emojiMaterials.get(emoji);
  if (cached) {
    const again = new THREE.Sprite(cached);
    again.scale.set(0.6, 0.6, 1);
    return again;
  }
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = '68px "Segoe UI Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 48, 52);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: tex, transparent: true });
  emojiMaterials.set(emoji, material);
  const sp = new THREE.Sprite(material);
  sp.scale.set(0.6, 0.6, 1);
  return sp;
}
