import * as THREE from 'three';
import { assetLibrary, disposeInstance, type AssetInstance } from '../assets/AssetLoader';
import type { CollisionWorld } from '../physics/CollisionWorld';
import { ROAD_CENTERS } from '../world/CityWorld';
import { EffectsAndCoins } from '../systems/EffectsAndCoins';
import { NavGrid, type Point } from '../ai/NavGrid';
import { PathBudget, PathFollower } from '../ai/PathFollower';
import { ROAD_WIDTH } from '../world/CityWorld';
import { Vehicle, type VehicleInput } from './Vehicle';

export interface PoliceOfficer {
  id: number;
  isCaptain: boolean;
  instance: AssetInstance;
  root: THREE.Group;
  dizzyHalo: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  heading: number;
  hp: number;
  maxHp: number;
  state: 'patrol' | 'chase' | 'knocked';
  stateTimer: number;
  hitCooldown: number;
  attackCooldown: number;
  patrolTarget: THREE.Vector3;
  follower: PathFollower;
  /** Chỗ đang đi lục soát; null là chưa được giao. */
  searchPoint: Point | null;
  /** Số giây còn đứng ngó quanh ở chỗ vừa lục. */
  lookAround: number;
  /** Đang đi lục thì phải thấy một lúc mới nhận ra; đủ 1 là nhận ra. */
  notice: number;
  /** Được giao lục xa; người không được giao thì chỉ lục sát quanh chỗ mất dấu. */
  ranges: boolean;
}

/** Phần lái của một xe cảnh sát tự chạy. */
interface CarPilot {
  follower: PathFollower;
  searchPoint: Point | null;
  notice: number;
  stuck: number;
  reverse: number;
}

/** Mất dấu dưới chừng này giây thì vẫn đoán được người chơi vừa rẽ đi đâu. */
const MEMORY = 0.8;
/** Nửa góc nhìn khi đang đi lục: đứng sau lưng họ thì không bị thấy. */
const HALF_VIEW = Math.cos((70 * Math.PI) / 180);
/** Tầm nhìn khi đang đuổi và khi đang đi lục, tính bằng mét. */
const SIGHT = { foot: 30, car: 32, footSearch: 22, carSearch: 22 };

export interface PoliceUpdateResult {
  stars: number;
  escaping: boolean;
  escapeTimeLeft: number;
  arrestProgress: number; // 0..1 (đủ 1 = bị giữ chân 3 giây -> BỊ TÓM!)
  sirenActive: boolean;
  bustedByHold: boolean;
  escapedNow: boolean;
  policeDots: Array<{ x: number; z: number }>;
}

/**
 * Hệ thống Cảnh sát tuần tra & Truy nã 1–5 sao:
 * - 1 sao: 2 cảnh sát gần nhất thổi còi chạy bộ đuổi
 * - 2 sao: 4 cảnh sát chạy nhanh hơn + 1 xe cảnh sát bật đèn hú còi truy đuổi
 * - 3 sao: 6–8 cảnh sát + 2 xe cảnh sát chặn ngã tư & vây bắt
 * - 4–5 sao: 8–9 cảnh sát + 3 xe cảnh sát + 1 Ông Đội trưởng Cảnh sát (to 1.4x, chạy nhanh, trâu máu)
 * - Bị nhà chắn thì tìm đường vòng (NavGrid), không ủi vào tường nữa
 * - Mất dấu: chỉ biết chỗ thấy người chơi lần cuối. Hai người gần nhất chạy tới đó, số còn lại toả ra lục các góc khuất quanh đấy.
 *   Chạy nhanh hoặc lái xe sát bên thì họ nghe thấy
 * - Trốn thoát: khuất tầm nhìn toàn bộ cảnh sát 15 giây -> xóa sạch sao
 */
export class PoliceSystem {
  public readonly officers: PoliceOfficer[] = [];
  public readonly patrolCars: Vehicle[] = [];

  public wantedStars = 0;
  public wantedPoints = 0;
  public escapeTimer = 15;
  public isEscaping = false;
  public arrestHoldTime = 0;

  private scene: THREE.Scene;
  private allVehicles: Vehicle[];
  private stationPos: THREE.Vector3;
  private nextId = 1;
  private spawnCheckTimer = 0;
  private collision: CollisionWorld;
  private walkNav: NavGrid;
  private driveNav: NavGrid;
  private budget = new PathBudget();
  private pilots = new Map<Vehicle, CarPilot>();

  /** Chỗ thấy người chơi lần cuối: thứ duy nhất cảnh sát dựa vào khi đã mất dấu. */
  private lastKnown = new THREE.Vector3();
  private lastDir = new THREE.Vector3();
  private previousPlayer = new THREE.Vector3();
  private unseenFor = 0;
  private searching = false;
  private onStarChanged?: (newStars: number, prevStars: number, isCaptainSpawned: boolean) => void;

  constructor(
    scene: THREE.Scene,
    allVehicles: Vehicle[],
    stationPos: THREE.Vector3,
    collision: CollisionWorld,
    onStarChanged?: (newStars: number, prevStars: number, isCaptainSpawned: boolean) => void
  ) {
    this.scene = scene;
    this.allVehicles = allVehicles;
    this.stationPos = stationPos.clone();
    this.onStarChanged = onStarChanged;
    this.collision = collision;
    this.walkNav = new NavGrid(collision, 0.75);
    // Xe đi được mọi chỗ đủ rộng nhưng chuộng lòng đường, nên không chui hẻm khi có đường cái
    const onRoad = (v: number): boolean => ROAD_CENTERS.some((c) => Math.abs(v - c) < ROAD_WIDTH / 2);
    this.driveNav = new NavGrid(collision, 2.1, 2, (x, z) => (onRoad(x) || onRoad(z) ? 1 : 3));
  }

  public spawnInitialPatrols(collision: CollisionWorld): void {
    // 4 cảnh sát đi tuần tra sẵn quanh Đồn Cảnh Sát & Quảng trường
    const spots: [number, number][] = [
      [22, -4],
      [30, -14],
      [-12, -18],
      [-38, 12],
    ];
    for (const [x, z] of spots) {
      if (!collision.isPointBlocked(x, z, 0.6)) {
        this.spawnOfficer(x, z, false);
      }
    }
  }

  public clearWanted(): void {
    this.wantedStars = 0;
    this.wantedPoints = 0;
    this.isEscaping = false;
    this.escapeTimer = 15;
    this.arrestHoldTime = 0;
    this.unseenFor = 0;
    this.searching = false;

    for (const o of this.officers) {
      if (o.state === 'chase') o.state = 'patrol';
      o.searchPoint = null;
    }
    for (const car of this.patrolCars) {
      if (!car.occupiedByPlayer) {
        car.sirenActive = false;
        car.speed = 0;
      }
    }
    // Cho Đội trưởng và cảnh sát chi viện thừa rút lui gọn gàng
    for (let i = this.officers.length - 1; i >= 0; i--) {
      if (this.officers[i].isCaptain || this.officers.length > 4) {
        disposeInstance(this.officers[i].instance);
        this.officers.splice(i, 1);
      }
    }
  }

  /**
   * Ghi nhận hành vi quậy phá (đánh người, cướp xe, đánh cảnh sát)
   */
  public reportCrime(crimePos: THREE.Vector3, basePoints: number, forceWitness = false): boolean {
    // Kiểm tra xem có cảnh sát trong tầm nhìn hoặc đang truy nã sẵn không
    const witnessed =
      forceWitness ||
      this.wantedStars > 0 ||
      this.officers.some((o) => o.state !== 'knocked' && o.pos.distanceTo(crimePos) < 38) ||
      this.patrolCars.some((c) => c.position.distanceTo(crimePos) < 42);

    const added = witnessed ? basePoints : basePoints * 0.55;
    this.wantedPoints = Math.min(260, this.wantedPoints + added);
    this.escapeTimer = 15;
    this.isEscaping = false;
    // Có người báo: cả đội chạy tới chỗ vừa xảy ra chuyện
    if (witnessed || this.wantedPoints >= 12) {
      this.lastKnown.copy(crimePos).setY(0);
      this.unseenFor = 0;
      this.searching = false;
    }

    const prevStars = this.wantedStars;
    const newStars = this.pointsToStars(this.wantedPoints);
    if (newStars > this.wantedStars) {
      this.wantedStars = newStars;
      const spawnedCaptain = this.ensureReinforcements(crimePos);
      this.onStarChanged?.(newStars, prevStars, spawnedCaptain);
      return true;
    }
    return false;
  }

  private pointsToStars(pts: number): number {
    if (pts >= 150) return 5;
    if (pts >= 100) return 4;
    if (pts >= 60) return 3;
    if (pts >= 30) return 2;
    if (pts >= 12) return 1;
    return 0;
  }

  public handlePlayerPunch(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    powerMultiplier: number,
    fx: EffectsAndCoins
  ): { hitAny: boolean; hitPolice: boolean } {
    let hitAny = false;
    const reach = 2.6;

    for (const o of this.officers) {
      if (o.hitCooldown > 0) continue;
      const toOff = new THREE.Vector3().subVectors(o.pos, origin);
      toOff.y = 0;
      const dist = toOff.length();
      if (dist > reach || dist < 0.01) continue;

      const dir = toOff.clone().divideScalar(dist);
      if (dir.dot(forward) < 0.2) continue;

      hitAny = true;
      this.damageOfficer(o, dir, 7.2 * powerMultiplier, 4.2, 26 * powerMultiplier, fx);
    }

    return { hitAny, hitPolice: hitAny };
  }

  public checkVehicleHits(playerCar: Vehicle, fx: EffectsAndCoins): boolean {
    const speedAbs = Math.abs(playerCar.speed);
    if (speedAbs < 3.5 || playerCar.position.y > 2.0) return false;
    let hitAny = false;
    const hitRad = playerCar.collisionRadius + 0.85;

    for (const o of this.officers) {
      if (o.hitCooldown > 0) continue;
      const dx = o.pos.x - playerCar.position.x;
      const dz = o.pos.z - playerCar.position.z;
      if (dx * dx + dz * dz < hitRad * hitRad) {
        const dir = new THREE.Vector3(dx, 0, dz).normalize();
        const boost = Math.min(2.2, speedAbs / 9);
        this.damageOfficer(o, dir, 10 * boost, 7.4 * boost, 45, fx);
        hitAny = true;
      }
    }
    return hitAny;
  }

  private damageOfficer(
    o: PoliceOfficer,
    dir: THREE.Vector3,
    horizSpeed: number,
    upSpeed: number,
    damage: number,
    fx: EffectsAndCoins
  ): void {
    o.hp -= damage;
    o.hitCooldown = 0.6;
    o.state = 'knocked';
    o.stateTimer = o.hp <= 0 ? 2.4 : 1.05;
    const knockScale = o.isCaptain ? 0.55 : 1.0;
    o.vel.set(dir.x * horizSpeed * knockScale, upSpeed * knockScale, dir.z * horizSpeed * knockScale);
    o.dizzyHalo.visible = true;
    o.instance.animator?.setState('hit');

    fx.spawnComicBurst(new THREE.Vector3(o.pos.x, o.pos.y + 1.4, o.pos.z), 0x38bdf8, 8);

    if (o.hp <= 0) {
      // Hạ gục cảnh sát -> rơi tiền thưởng + tăng điểm truy nã nhanh để gọi chi viện!
      const coins = o.isCaptain ? 14 : 5;
      fx.spawnCoins(o.pos, coins, o.isCaptain ? 10 : 6);
      fx.spawnFloatingText(
        new THREE.Vector3(o.pos.x, o.pos.y + 2.4, o.pos.z),
        o.isCaptain ? 'HẠ ĐỘI TRƯỞNG! +140 XU' : 'HẠ CẢNH SÁT! ⭐',
        '#2563eb'
      );
      this.reportCrime(o.pos, o.isCaptain ? 45 : 22, true);
    } else {
      fx.spawnFloatingText(
        new THREE.Vector3(o.pos.x, o.pos.y + 2.3, o.pos.z),
        o.isCaptain ? 'ĐỘI TRƯỞNG TRÂU QUÁ!' : 'BỐP! CẢNH SÁT!',
        '#3b82f6'
      );
      this.reportCrime(o.pos, 16, true);
    }
  }

  private ensureReinforcements(playerPos: THREE.Vector3): boolean {
    let captainJustSpawned = false;
    const desiredOfficers =
      this.wantedStars >= 5
        ? 9
        : this.wantedStars === 4
          ? 8
          : this.wantedStars === 3
            ? 7
            : this.wantedStars === 2
              ? 4
              : this.wantedStars === 1
                ? 2
                : 4;

    const desiredCars = this.wantedStars >= 4 ? 3 : this.wantedStars === 3 ? 2 : this.wantedStars === 2 ? 1 : 0;

    // 1. Gọi thêm cảnh sát đi bộ ở khoảng cách 26-42m quanh người chơi
    while (this.officers.length < desiredOfficers) {
      const sp = this.findSpawnNearRoad(playerPos, 28, 46);
      this.spawnOfficer(sp.x, sp.z, false);
    }

    // 2. 4-5 sao: triệu hồi Ông Đội Trưởng Cảnh Sát (to 1.4x, chạy nhanh, trâu máu)
    if (this.wantedStars >= 4 && !this.officers.some((o) => o.isCaptain)) {
      const sp = this.findSpawnNearRoad(playerPos, 26, 40);
      this.spawnOfficer(sp.x, sp.z, true);
      captainJustSpawned = true;
    }

    // 3. 2+ sao: gọi xe cảnh sát bật đèn hú còi truy đuổi
    while (this.patrolCars.length < desiredCars) {
      const sp = this.findSpawnNearRoad(playerPos, 38, 60);
      const car = new Vehicle(`police_chase_${this.nextId++}`, 'car_police', sp.x, sp.z, 0);
      car.sirenActive = true;
      this.scene.add(car.root);
      this.allVehicles.push(car);
      this.patrolCars.push(car);
    }

    for (const car of this.patrolCars) {
      if (!car.occupiedByPlayer) car.sirenActive = this.wantedStars >= 2;
    }

    return captainJustSpawned;
  }

  private spawnOfficer(x: number, z: number, isCaptain: boolean): PoliceOfficer {
    const instance = assetLibrary.instantiate('police');
    const root = instance.root;
    if (isCaptain) {
      root.scale.setScalar(1.4); // Ông Đội trưởng to gấp 1.4 lần!
      const crown = createCaptainBadge();
      crown.position.set(0, 2.08, 0);
      root.add(crown);
    }
    root.position.set(x, 0, z);

    const dizzyHalo = EffectsAndCoins.createDizzyHalo();
    root.add(dizzyHalo);
    this.scene.add(root);

    const maxHp = isCaptain ? 240 : 60;
    const officer: PoliceOfficer = {
      id: this.nextId++,
      isCaptain,
      instance,
      root,
      dizzyHalo,
      pos: new THREE.Vector3(x, 0, z),
      vel: new THREE.Vector3(),
      heading: 0,
      hp: maxHp,
      maxHp,
      state: this.wantedStars > 0 ? 'chase' : 'patrol',
      stateTimer: 0,
      hitCooldown: 0,
      attackCooldown: 0,
      patrolTarget: new THREE.Vector3(x, 0, z),
      follower: new PathFollower(this.walkNav, this.collision, this.budget, isCaptain ? 0.65 : 0.52),
      searchPoint: null,
      lookAround: 0,
      notice: 0,
      ranges: false,
    };
    this.assignPatrolPoint(officer);
    this.officers.push(officer);
    return officer;
  }

  public update(
    dt: number,
    collision: CollisionWorld,
    playerPos: THREE.Vector3,
    playerVehicle: Vehicle | null,
    onPlayerDamaged: (dmg: number) => void
  ): PoliceUpdateResult {
    const safeDt = Math.min(dt, 0.05);
    let anySeesPlayer = false;
    let holdingPlayer = false;
    let escapedNow = false;
    // Cộng dồn rồi mới trừ máu sau vòng lặp: trừ ngay có thể gọi clearWanted() và xoá cảnh sát trong lúc đang duyệt
    let damage = 0;

    if (this.wantedStars > 0) {
      this.spawnCheckTimer += safeDt;
      if (this.spawnCheckTimer > 2.2) {
        this.spawnCheckTimer = 0;
        this.ensureReinforcements(this.lastKnown);
      }
    }

    this.budget.refill();
    this.trackPlayer(safeDt, playerPos, playerVehicle);
    const playerEye = new THREE.Vector3(playerPos.x, playerPos.y + 1.35, playerPos.z);
    const chaseSpeed =
      this.wantedStars >= 4 ? 7.6 : this.wantedStars >= 2 ? 6.6 : 5.4;

    // 1. Cập nhật từng cảnh sát đi bộ
    for (let i = this.officers.length - 1; i >= 0; i--) {
      const o = this.officers[i];
      o.hitCooldown = Math.max(0, o.hitCooldown - safeDt);
      o.attackCooldown = Math.max(0, o.attackCooldown - safeDt);

      if (o.dizzyHalo.visible) {
        o.dizzyHalo.rotation.y += safeDt * 7;
      }

      if (o.state === 'knocked') {
        o.stateTimer -= safeDt;
        o.vel.y -= 17 * safeDt;
        o.pos.addScaledVector(o.vel, safeDt);
        if (o.pos.y <= 0) {
          o.pos.y = 0;
          o.vel.y = 0;
          const drag = Math.pow(0.8, safeDt * 60);
          o.vel.x *= drag;
          o.vel.z *= drag;
        }
        collision.resolveCircle(o.pos, 0.48, 1.75);

        if (o.stateTimer <= 0 && o.pos.y <= 0.02) {
          o.dizzyHalo.visible = false;
          if (o.hp <= 0) {
            // Hồi sinh ở đồn nếu còn đang truy nã
            disposeInstance(o.instance);
            this.officers.splice(i, 1);
            continue;
          }
          o.state = this.wantedStars > 0 ? 'chase' : 'patrol';
        }
      } else if (this.wantedStars > 0) {
        o.state = 'chase';
        const dx = playerPos.x - o.pos.x;
        const dz = playerPos.z - o.pos.z;
        const dist = Math.hypot(dx, dz);
        const range = this.searching ? SIGHT.footSearch : SIGHT.foot;
        const inView = playerPos.y < 14 && this.canSee(o.pos, o.heading, dx, dz, dist, range, playerEye, collision);
        const sees = this.recognise(o, inView, dist, safeDt);
        if (sees) anySeesPlayer = true;

        const mySpeed = o.isCaptain ? chaseSpeed + 1.55 : chaseSpeed;
        if (sees && dist <= 1.5) {
          o.heading = Math.atan2(dx, dz);
          // Đang vung tay thì để đánh cho hết động tác
          if (o.attackCooldown < 0.45) o.instance.animator?.setState('idle');
        } else if (sees || !this.searching) {
          o.searchPoint = null;
          o.lookAround = 0;
          this.walkTo(o, sees ? playerPos : this.lastKnown, mySpeed, safeDt);
        } else {
          this.searchOnFoot(o, mySpeed * 0.9, safeDt);
        }
        collision.resolveCircle(o.pos, o.isCaptain ? 0.62 : 0.48, 1.75);

        // Áp sát đánh / giữ chân người chơi (kể cả lôi khỏi xe nếu xe đứng yên!)
        const carStopped = !playerVehicle || (!playerVehicle.isHelicopter && Math.abs(playerVehicle.speed) < 2.6);
        if (sees && dist < (playerVehicle ? 3.2 : 2.35) && playerPos.y < 2.2 && carStopped) {
          holdingPlayer = true;
          if (o.attackCooldown <= 0 && !playerVehicle) {
            o.attackCooldown = o.isCaptain ? 0.85 : 1.1;
            o.instance.animator?.setState('attack');
            damage += o.isCaptain ? 16 : 9;
          }
        }
      } else {
        // Tuần tra bình thường
        o.state = 'patrol';
        const dx = o.patrolTarget.x - o.pos.x;
        const dz = o.patrolTarget.z - o.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.2) {
          this.assignPatrolPoint(o);
        } else {
          const to = o.follower.next(o.pos, o.patrolTarget, safeDt);
          const tx = to.x - o.pos.x;
          const tz = to.z - o.pos.z;
          const len = Math.hypot(tx, tz) || 1;
          o.pos.x += (tx / len) * 2.1 * safeDt;
          o.pos.z += (tz / len) * 2.1 * safeDt;
          o.heading = Math.atan2(tx, tz);
          collision.resolveCircle(o.pos, 0.48, 1.75);
        }
        o.instance.animator?.setState('walk');
      }

      o.instance.animator?.updateLod(safeDt, o.state === 'chase' ? 1 : 0.65, o.pos.distanceToSquared(playerPos));
      o.root.position.copy(o.pos);
      o.root.rotation.y += normalizeAngle(o.heading - o.root.rotation.y) * Math.min(1, safeDt * 12);
    }
    this.keepApart();

    // 2. Cập nhật các xe cảnh sát truy đuổi (2+ sao)
    for (const car of this.patrolCars) {
      if (car.occupiedByPlayer) continue;
      if (this.wantedStars >= 2) {
        car.sirenActive = true;
        const dx = playerPos.x - car.position.x;
        const dz = playerPos.z - car.position.z;
        const dist = Math.hypot(dx, dz);
        const pilot = this.pilotOf(car);
        const range = this.searching ? SIGHT.carSearch : SIGHT.car;
        const inView = playerPos.y < 16 && this.canSee(car.position, car.heading, dx, dz, dist, range, playerEye, collision);
        const sees = this.recognise(pilot, inView, dist, safeDt);
        if (sees) anySeesPlayer = true;
        car.update(safeDt, this.driveCar(car, sees ? playerPos : null, dist, safeDt), collision, this.allVehicles);

        // Nếu xe cảnh sát đuổi sát và người chơi đi bộ hoặc đứng yên -> cũng tính giữ chân
        const carStopped = !playerVehicle || (!playerVehicle.isHelicopter && Math.abs(playerVehicle.speed) < 2.2);
        if (sees && dist < 4.2 && playerPos.y < 2.2 && carStopped) {
          holdingPlayer = true;
        }
      } else {
        car.sirenActive = false;
        car.update(safeDt, { throttle: 0, steer: 0, handbrake: true, boost: false }, collision, this.allVehicles);
      }
    }

    // 3. Thanh giữ chân 3 giây ("Bị tóm rồi!")
    if (this.wantedStars > 0 && holdingPlayer) {
      this.arrestHoldTime += safeDt;
    } else {
      this.arrestHoldTime = Math.max(0, this.arrestHoldTime - safeDt * 1.4);
    }
    const bustedByHold = this.arrestHoldTime >= 3.0;

    // 4. Cơ chế trốn thoát 15 giây khi khuất tầm nhìn toàn bộ cảnh sát
    if (this.wantedStars > 0) {
      if (anySeesPlayer) {
        this.isEscaping = false;
        this.escapeTimer = 15;
        this.unseenFor = 0;
        this.searching = false;
        this.lastKnown.copy(playerPos).setY(0);
      } else {
        this.unseenFor += safeDt;
        // Vừa khuất góc thì còn đoán được hướng rẽ, sau đó chỉ còn nhớ chỗ thấy lần cuối
        if (this.unseenFor < MEMORY) this.lastKnown.copy(playerPos).setY(0);
        else if (!this.searching) this.startSearch();
        this.isEscaping = true;
        this.escapeTimer -= safeDt;
        if (this.escapeTimer <= 0) {
          this.clearWanted();
          escapedNow = true;
        }
      }
    }

    if (damage > 0) onPlayerDamaged(damage);

    const policeDots = [
      ...this.officers.map((o) => ({ x: o.pos.x, z: o.pos.z })),
      ...this.patrolCars.filter((c) => !c.occupiedByPlayer && c.sirenActive).map((c) => ({ x: c.position.x, z: c.position.z })),
    ];

    return {
      stars: this.wantedStars,
      escaping: this.isEscaping,
      escapeTimeLeft: Math.max(0, this.escapeTimer),
      arrestProgress: Math.min(1, this.arrestHoldTime / 3.0),
      sirenActive: this.wantedStars >= 2,
      bustedByHold,
      escapedNow,
      policeDots,
    };
  }

  /** Theo dõi hướng chạy của người chơi, và nghe tiếng chân chạy hay tiếng máy xe ở gần. */
  private trackPlayer(dt: number, playerPos: THREE.Vector3, vehicle: Vehicle | null): void {
    const mx = playerPos.x - this.previousPlayer.x;
    const mz = playerPos.z - this.previousPlayer.z;
    const speed = Math.hypot(mx, mz) / Math.max(dt, 1e-4);
    this.previousPlayer.copy(playerPos);
    // Nhảy vọt là do được đưa về đồn, không phải do chạy
    if (speed > 80) return;
    if (this.unseenFor < MEMORY && speed > 1) this.lastDir.set(mx, 0, mz).normalize();

    if (!this.searching || playerPos.y > 6) return;
    const hearing = vehicle ? (Math.abs(vehicle.speed) > 5 ? 15 : 0) : speed > 8 ? 9 : 0;
    if (hearing === 0) return;
    for (const o of this.officers) {
      if (o.state === 'knocked' || o.pos.distanceTo(playerPos) > hearing) continue;
      this.lastKnown.copy(playerPos).setY(0);
      o.searchPoint = { x: playerPos.x, z: playerPos.z };
      o.lookAround = 0;
    }
  }

  private canSee(
    from: THREE.Vector3,
    heading: number,
    dx: number,
    dz: number,
    dist: number,
    range: number,
    eye: THREE.Vector3,
    collision: CollisionWorld
  ): boolean {
    if (dist > range) return false;
    // Đang đuổi sát hoặc ở ngay bên cạnh thì không cần quay mặt cũng biết
    if (this.searching && dist > 6 && (dx * Math.sin(heading) + dz * Math.cos(heading)) / dist < HALF_VIEW) return false;
    return this.hasLineOfSight(from, eye, collision);
  }

  /** Đang đuổi thì thấy là biết ngay. Đang đi lục thì ở gần nhận ra trong 0,3 giây, ở xa mất hơn một giây, nên lướt qua đầu hẻm vẫn thoát. */
  private recognise(who: { notice: number }, inView: boolean, dist: number, dt: number): boolean {
    if (!this.searching) {
      who.notice = inView ? 1 : 0;
      return inView;
    }
    who.notice = Math.min(1, Math.max(0, who.notice + (inView ? dt / (0.25 + dist * 0.04) : -dt)));
    return inView && who.notice >= 1;
  }

  private walkTo(o: PoliceOfficer, goal: Point, speed: number, dt: number): void {
    const to = o.follower.next(o.pos, goal, dt);
    const dx = to.x - o.pos.x;
    const dz = to.z - o.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;
    const step = Math.min(dist, speed * dt);
    o.pos.x += (dx / dist) * step;
    o.pos.z += (dz / dist) * step;
    o.heading = Math.atan2(dx, dz);
    if (o.attackCooldown < 0.45) o.instance.animator?.setState('run');
  }

  /** Vừa mất dấu: hai người gần nhất tới đúng chỗ đó, số còn lại toả ra xung quanh. */
  private startSearch(): void {
    this.searching = true;
    for (const pilot of this.pilots.values()) pilot.notice = 0;
    const near = [...this.officers].sort(
      (a, b) => a.pos.distanceToSquared(this.lastKnown) - b.pos.distanceToSquared(this.lastKnown)
    );
    near.forEach((o, i) => {
      o.lookAround = 0;
      o.notice = 0;
      // Đông mấy cũng chỉ ba người toả ra xa: cả mười người cùng quét rộng thì 4–5 sao không còn đường thoát
      o.ranges = i >= 2 && i < 5;
      o.searchPoint = i < 2 ? { x: this.lastKnown.x, z: this.lastKnown.z } : null;
    });
    for (const pilot of this.pilots.values()) pilot.searchPoint = null;
  }

  private searchOnFoot(o: PoliceOfficer, speed: number, dt: number): void {
    if (o.lookAround > 0) {
      o.lookAround -= dt;
      // Đứng lại, quay người ngó quanh rồi mới sang chỗ khác
      o.heading += dt * 3.2 * (o.id % 2 === 0 ? 1 : -1);
      o.instance.animator?.setState('idle');
      if (o.lookAround <= 0) o.searchPoint = null;
      return;
    }
    o.searchPoint ??= this.pickSearchPoint(o);
    if (Math.hypot(o.searchPoint.x - o.pos.x, o.searchPoint.z - o.pos.z) < 1.6) {
      o.lookAround = 0.9;
      return;
    }
    this.walkTo(o, o.searchPoint, speed, dt);
  }

  /** Chọn chỗ đáng lục: khuất so với chỗ mất dấu, cùng hướng người chơi vừa chạy, và chưa có đồng đội nào tới. */
  private pickSearchPoint(o: PoliceOfficer): Point {
    const radius = o.ranges ? Math.min(32, 10 + this.unseenFor * 2.4) : 13;
    let best: Point = { x: this.lastKnown.x, z: this.lastKnown.z };
    let bestScore = -Infinity;
    for (let i = 0; i < 12; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = 5 + Math.random() * (radius - 5);
      const p = this.walkNav.nearest(this.lastKnown.x + Math.sin(angle) * r, this.lastKnown.z + Math.cos(angle) * r);
      if (!p) continue;
      let score = Math.random() * 4;
      if (!this.collision.segmentClear(this.lastKnown.x, this.lastKnown.z, p.x, p.z, 0)) score += 9;
      score += (Math.sin(angle) * this.lastDir.x + Math.cos(angle) * this.lastDir.z) * 6;
      score -= Math.hypot(p.x - o.pos.x, p.z - o.pos.z) * 0.25;
      for (const other of this.officers) {
        if (other === o || !other.searchPoint) continue;
        if (Math.hypot(other.searchPoint.x - p.x, other.searchPoint.z - p.z) < 9) score -= 12;
      }
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  /** Cùng đi một đường thì dễ chồng lên nhau thành một người, nên đẩy nhẹ ra hai bên. */
  private keepApart(): void {
    for (let i = 0; i < this.officers.length; i++) {
      const a = this.officers[i];
      if (a.state === 'knocked') continue;
      for (let j = i + 1; j < this.officers.length; j++) {
        const b = this.officers[j];
        if (b.state === 'knocked') continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= 0.95 || d < 1e-4) continue;
        const push = (0.95 - d) * 0.25;
        a.pos.x -= (dx / d) * push;
        a.pos.z -= (dz / d) * push;
        b.pos.x += (dx / d) * push;
        b.pos.z += (dz / d) * push;
      }
    }
  }

  private pilotOf(car: Vehicle): CarPilot {
    let pilot = this.pilots.get(car);
    if (!pilot) {
      pilot = {
        follower: new PathFollower(this.driveNav, this.collision, this.budget, 1.7),
        searchPoint: null,
        notice: 0,
        stuck: 0,
        reverse: 0,
      };
      this.pilots.set(car, pilot);
    }
    return pilot;
  }

  /** Lái xe cảnh sát: thấy thì lao tới, mất dấu thì chạy tới chỗ cuối rồi rảo quanh các con đường gần đó. */
  private driveCar(car: Vehicle, target: Point | null, playerDist: number, dt: number): VehicleInput {
    const pilot = this.pilotOf(car);

    let goal: Point = target ?? this.lastKnown;
    if (!target && this.searching) {
      pilot.searchPoint ??= this.pickRoadPoint();
      if (Math.hypot(pilot.searchPoint.x - car.position.x, pilot.searchPoint.z - car.position.z) < 7) {
        pilot.searchPoint = this.pickRoadPoint();
      }
      goal = pilot.searchPoint;
    }

    const to = pilot.follower.next(car.position, goal, dt);
    const diff = normalizeAngle(Math.atan2(to.x - car.position.x, to.z - car.position.z) - car.heading);

    // Mắc kẹt vào tường hay xe khác thì lùi ra rồi đi tiếp
    if (pilot.reverse > 0) {
      pilot.reverse -= dt;
      return { throttle: -1, steer: diff > 0 ? -1 : 1, handbrake: false, boost: false };
    }
    const arrived = target !== null && playerDist < 7;
    pilot.stuck = !arrived && Math.abs(car.speed) < 0.8 ? pilot.stuck + dt : 0;
    if (pilot.stuck > 1.2) {
      pilot.stuck = 0;
      pilot.reverse = 1;
    }

    const corner = to !== goal ? Math.hypot(to.x - car.position.x, to.z - car.position.z) : Infinity;
    const turn = Math.abs(diff);
    // Đi lục thì chạy chậm lại để ngó hai bên
    const wanted = turn > 0.9 ? 6 : corner < 14 || turn > 0.4 || (this.searching && !target) ? 11 : Infinity;
    let throttle = car.speed < wanted ? 0.85 : -0.5;
    if (target && to === goal) throttle = playerDist > 7 ? throttle : playerDist > 3.8 ? 0.35 : -0.4;

    return {
      throttle,
      steer: THREE.MathUtils.clamp(diff * 2.4, -1, 1),
      handbrake: turn > 1.2 && Math.abs(car.speed) > 8,
      boost: this.wantedStars >= 4 && target !== null && playerDist > 18 && wanted === Infinity,
    };
  }

  private pickRoadPoint(): Point {
    const spots: Point[] = [];
    for (const x of ROAD_CENTERS) {
      for (const z of ROAD_CENTERS) {
        if (Math.hypot(x - this.lastKnown.x, z - this.lastKnown.z) < 58) spots.push({ x, z });
      }
    }
    return spots[Math.floor(Math.random() * spots.length)] ?? { x: 0, z: 0 };
  }

  private hasLineOfSight(fromGround: THREE.Vector3, targetEye: THREE.Vector3, collision: CollisionWorld): boolean {
    const start = new THREE.Vector3(fromGround.x, 1.5, fromGround.z);
    const clipped = collision.clipCameraRay(start, targetEye, 0.1);
    return clipped.distanceToSquared(targetEye) < 1.2 * 1.2;
  }

  private findSpawnNearRoad(around: THREE.Vector3, minDist: number, maxDist: number): THREE.Vector3 {
    for (let tries = 0; tries < 24; tries++) {
      const rx = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
      const rz = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
      const x = rx + (Math.random() - 0.5) * 8;
      const z = rz + (Math.random() - 0.5) * 8;
      const d = Math.hypot(x - around.x, z - around.z);
      if (d >= minDist && d <= maxDist) {
        return new THREE.Vector3(x, 0, z);
      }
    }
    return this.stationPos.clone();
  }

  private assignPatrolPoint(o: PoliceOfficer): void {
    const rx = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
    const rz = ROAD_CENTERS[Math.floor(Math.random() * ROAD_CENTERS.length)];
    o.patrolTarget.set(
      THREE.MathUtils.clamp(rx + (Math.random() < 0.5 ? 9 : -9), -105, 105),
      0,
      THREE.MathUtils.clamp(rz + (Math.random() < 0.5 ? 9 : -9), -105, 105)
    );
  }
}

function createCaptainBadge(): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#eab308';
  ctx.roundRect(10, 14, 300, 68, 22);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.font = '900 32px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('👑 ĐỘI TRƯỞNG', 160, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sp.scale.set(1.9, 0.56, 1);
  return sp;
}

function normalizeAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}
