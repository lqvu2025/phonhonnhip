import * as THREE from 'three';
import type { ModelSlotKey } from '../types';
import { assetLibrary, type AssetInstance } from '../assets/AssetLoader';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { Vehicle, VehicleInput } from './Vehicle';

export interface PlayerActionsCallbacks {
  onPunch?: (origin: THREE.Vector3, forward: THREE.Vector3) => void;
  onEnterVehicle?: (vehicle: Vehicle) => void;
  onExitVehicle?: (vehicle: Vehicle) => void;
}

/**
 * Điều khiển nhân vật đi bộ, nhảy, đấm, lên/xuống lái xe và camera góc nhìn thứ 3 mượt mà (chống xuyên tường).
 */
export class PlayerController {
  public readonly slot: ModelSlotKey;
  public readonly instance: AssetInstance;
  public readonly root: THREE.Group;

  public position = new THREE.Vector3();
  public heading = 0;
  public velocityY = 0;
  public isGrounded = true;
  public currentVehicle: Vehicle | null = null;
  public nearbyVehicle: Vehicle | null = null;

  public health = 100;
  public maxHealth = 100;
  public walkSpeed = 6.2;
  public runSpeed = 10.6;
  public punchCooldown = 0;

  // Camera 3rd-person orbit
  public cameraYaw = Math.PI; // Nhìn từ phía sau nhân vật
  public cameraPitch = 0.32;
  public cameraDistance = 6.6;

  private keys = new Set<string>();
  private isRightDragging = false;
  private isPointerLocked = false;
  private attackTimer = 0;
  private punchWaveMesh: THREE.Mesh;
  private callbacks: PlayerActionsCallbacks;
  private canvas: HTMLCanvasElement;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseMoveBound: (e: MouseEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onMouseUpBound: (e: MouseEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onContextMenuBound: (e: MouseEvent) => void;
  private onPointerLockChangeBound: () => void;
  private onBlurBound: () => void;
  private lastLookAt = 0;
  /** Khi mở bảng cửa hàng, tạm dừng hay bị tóm thì nhân vật không nhận phím và chuột. */
  public inputEnabled = true;

  constructor(
    slot: ModelSlotKey,
    spawnPos: THREE.Vector3,
    canvas: HTMLCanvasElement,
    callbacks: PlayerActionsCallbacks = {}
  ) {
    this.slot = slot;
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.instance = assetLibrary.instantiate(slot);
    this.root = this.instance.root;
    this.position.copy(spawnPos);
    this.root.position.copy(this.position);

    // Vòng sáng hiệu ứng vung tay đấm vui nhộn (không máu me)
    this.punchWaveMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.72, 18),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.punchWaveMesh.position.set(0, 1.15, 0.9);
    this.root.add(this.punchWaveMesh);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = (e) => e.preventDefault();
    this.onPointerLockChangeBound = () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
    };

    this.onBlurBound = () => this.clearInput();
    window.addEventListener('blur', this.onBlurBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    canvas.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    canvas.addEventListener('wheel', this.onWheelBound, { passive: true });
    canvas.addEventListener('contextmenu', this.onContextMenuBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }

  public dispose(): void {
    window.removeEventListener('blur', this.onBlurBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.canvas.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }

  /** Nhả hết phím: nếu không, chuyển cửa sổ giữa lúc giữ W thì nhân vật cứ chạy mãi. */
  public clearInput(): void {
    this.keys.clear();
    this.isRightDragging = false;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.inputEnabled) return;
    const code = e.code;
    this.keys.add(code);

    if (code === 'Space' && !this.currentVehicle && this.isGrounded) {
      this.velocityY = 7.4;
      this.isGrounded = false;
    }

    if (code === 'KeyJ' && !this.currentVehicle) {
      this.triggerPunch();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (!this.inputEnabled) return;
    if (e.button === 2) {
      this.isRightDragging = true;
      return;
    }
    if (e.button === 0) {
      if (!this.isPointerLocked) {
        this.lockPointer();
      } else if (!this.currentVehicle) {
        this.triggerPunch();
      }
    }
  }

  /** Trình duyệt từ chối khoá chuột trong khoảng một giây sau khi bấm Esc; bỏ qua, lần bấm sau sẽ được. */
  public lockPointer(): void {
    const r = this.canvas.requestPointerLock?.() as unknown;
    if (r instanceof Promise) r.catch(() => {});
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 2) {
      this.isRightDragging = false;
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.inputEnabled || (!this.isPointerLocked && !this.isRightDragging)) return;
    if (Math.abs(e.movementX) + Math.abs(e.movementY) > 1) this.lastLookAt = performance.now();
    const sensitivity = 0.0032;
    this.cameraYaw -= e.movementX * sensitivity;
    this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + e.movementY * sensitivity, 0.08, 1.15);
  }

  private handleWheel(e: WheelEvent): void {
    this.cameraDistance = THREE.MathUtils.clamp(this.cameraDistance + e.deltaY * 0.004, 4.2, 13);
  }

  public triggerPunch(): void {
    if (this.punchCooldown > 0 || this.currentVehicle) return;
    this.punchCooldown = 0.42;
    this.attackTimer = 0.34;
    this.instance.animator?.setState('attack');

    const forward = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.callbacks.onPunch?.(this.position.clone(), forward);
  }

  public tryToggleVehicle(vehicles: Vehicle[], collision: CollisionWorld): void {
    if (this.currentVehicle) {
      const car = this.currentVehicle;
      if (car.isHelicopter && car.position.y > 2.6) {
        return; // Phải hạ cánh gần mặt đất trước khi nhảy ra khỏi trực thăng
      }
      car.occupiedByPlayer = false;
      this.currentVehicle = null;
      this.position.copy(car.getSafeExitPosition(collision));
      this.velocityY = 0;
      this.isGrounded = true;
      this.heading = car.heading;
      this.root.position.copy(this.position);
      this.root.rotation.y = this.heading;
      this.root.visible = true;
      this.callbacks.onExitVehicle?.(car);
      return;
    }

    const nearest = this.findNearestVehicle(vehicles, 5.2);
    if (nearest) {
      this.currentVehicle = nearest;
      nearest.occupiedByPlayer = true;
      this.root.visible = false;
      this.cameraYaw = nearest.heading + Math.PI;
      this.callbacks.onEnterVehicle?.(nearest);
    }
  }

  /** Đưa nhân vật về một chỗ, đứng trên mặt đất và không còn ngồi trong xe. */
  public teleport(to: THREE.Vector3, heading: number): void {
    if (this.currentVehicle) this.currentVehicle.occupiedByPlayer = false;
    this.currentVehicle = null;
    this.position.copy(to);
    this.heading = heading;
    this.cameraYaw = heading + Math.PI;
    this.velocityY = 0;
    this.isGrounded = true;
    this.clearInput();
    this.root.visible = true;
    this.root.position.copy(this.position);
    this.root.rotation.y = heading;
  }

  public findNearestVehicle(vehicles: Vehicle[], maxDist: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const v of vehicles) {
      if (Math.abs(v.position.y - this.position.y) > 3) continue;
      const dx = v.position.x - this.position.x;
      const dz = v.position.z - this.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = v;
      }
    }
    return best;
  }

  public getVehicleInput(): VehicleInput {
    const forward = this.isPressed('KeyW', 'ArrowUp') ? 1 : 0;
    const backward = this.isPressed('KeyS', 'ArrowDown') ? 1 : 0;
    const left = this.isPressed('KeyA', 'ArrowLeft') ? 1 : 0;
    const right = this.isPressed('KeyD', 'ArrowRight') ? 1 : 0;

    return {
      throttle: forward - backward,
      steer: left - right,
      handbrake: this.keys.has('Space'),
      boost: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      ascend: this.keys.has('Space'),
      descend: this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.keys.has('KeyQ'),
    };
  }

  public update(dt: number, collision: CollisionWorld, vehicles: Vehicle[], camera: THREE.PerspectiveCamera): void {
    const safeDt = Math.min(dt, 0.05);
    this.punchCooldown = Math.max(0, this.punchCooldown - safeDt);
    this.attackTimer = Math.max(0, this.attackTimer - safeDt);

    if (this.currentVehicle) {
      this.nearbyVehicle = null;
      this.position.copy(this.currentVehicle.position);
      this.heading = this.currentVehicle.heading;

      // Nhẹ nhàng xoay camera theo đuôi xe khi người chơi không tự xoay chuột
      if (performance.now() - this.lastLookAt > 1400 && Math.abs(this.currentVehicle.speed) > 1.5) {
        const desiredYaw = this.currentVehicle.heading + Math.PI;
        this.cameraYaw = lerpAngle(this.cameraYaw, desiredYaw, safeDt * 2.2);
      }
    } else {
      this.updateOnFoot(safeDt, collision, vehicles);
      this.nearbyVehicle = this.findNearestVehicle(vehicles, 5.2);
    }

    this.updatePunchVisual();
    this.updateCamera(safeDt, collision, camera);
  }

  private updateOnFoot(dt: number, collision: CollisionWorld, vehicles: Vehicle[]): void {
    const inputForward = (this.isPressed('KeyW', 'ArrowUp') ? 1 : 0) - (this.isPressed('KeyS', 'ArrowDown') ? 1 : 0);
    const inputRight = (this.isPressed('KeyD', 'ArrowRight') ? 1 : 0) - (this.isPressed('KeyA', 'ArrowLeft') ? 1 : 0);

    const isMoving = inputForward !== 0 || inputRight !== 0;
    const isSprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (isMoving) {
      // Hướng nhìn của camera trên mặt phẳng XZ
      const camForwardX = -Math.sin(this.cameraYaw);
      const camForwardZ = -Math.cos(this.cameraYaw);
      const camRightX = Math.cos(this.cameraYaw);
      const camRightZ = -Math.sin(this.cameraYaw);

      let moveX = camForwardX * inputForward + camRightX * inputRight;
      let moveZ = camForwardZ * inputForward + camRightZ * inputRight;
      const len = Math.hypot(moveX, moveZ) || 1;
      moveX /= len;
      moveZ /= len;

      const speed = isSprinting ? this.runSpeed : this.walkSpeed;
      this.position.x += moveX * speed * dt;
      this.position.z += moveZ * speed * dt;

      const targetHeading = Math.atan2(moveX, moveZ);
      this.heading = lerpAngle(this.heading, targetHeading, Math.min(1, dt * 13));
    }

    // Trọng lực & nhảy
    if (!this.isGrounded || this.velocityY !== 0) {
      this.velocityY -= 21 * dt;
      this.position.y += this.velocityY * dt;
      if (this.position.y <= 0) {
        this.position.y = 0;
        this.velocityY = 0;
        this.isGrounded = true;
      }
    }

    // Va chạm tường/nhà
    collision.resolveCircle(this.position, 0.45, 1.75);

    // Không đi xuyên qua xe đang đậu
    for (const v of vehicles) {
      const dx = this.position.x - v.position.x;
      const dz = this.position.z - v.position.z;
      if (v.position.y > 2.2) continue;
      const minD = 1.7;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.0001 && d2 < minD * minD) {
        const d = Math.sqrt(d2);
        const push = minD - d;
        this.position.x += (dx / d) * push;
        this.position.z += (dz / d) * push;
      }
    }

    // Cập nhật animation
    if (this.attackTimer <= 0) {
      this.instance.animator?.setState(isMoving ? (isSprinting ? 'run' : 'walk') : 'idle');
    }
    this.instance.animator?.update(dt, isSprinting ? 1 : isMoving ? 0.7 : 0);

    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;
  }

  private updatePunchVisual(): void {
    const mat = this.punchWaveMesh.material as THREE.MeshBasicMaterial;
    if (this.attackTimer > 0) {
      const progress = 1 - this.attackTimer / 0.34;
      mat.opacity = (1 - progress) * 0.85;
      const s = 0.6 + progress * 1.4;
      this.punchWaveMesh.scale.setScalar(s);
    } else {
      mat.opacity = 0;
    }
  }

  private updateCamera(dt: number, collision: CollisionWorld, camera: THREE.PerspectiveCamera): void {
    const inCar = Boolean(this.currentVehicle);
    const inHeli = Boolean(this.currentVehicle?.isHelicopter);
    const targetHeight = inHeli ? 2.2 : inCar ? 1.55 : 1.45;
    const dist = inHeli ? Math.max(this.cameraDistance, 13.5) : inCar ? Math.max(this.cameraDistance, 8.2) : this.cameraDistance;

    const focusPoint = new THREE.Vector3(this.position.x, this.position.y + targetHeight, this.position.z);

    const horiz = Math.cos(this.cameraPitch) * dist;
    const vert = Math.sin(this.cameraPitch) * dist;

    const desiredPos = new THREE.Vector3(
      focusPoint.x + Math.sin(this.cameraYaw) * horiz,
      focusPoint.y + vert,
      focusPoint.z + Math.cos(this.cameraYaw) * horiz
    );

    const safePos = collision.clipCameraRay(focusPoint, desiredPos, 0.5);
    camera.position.lerp(safePos, 1 - Math.exp(-dt * 13));
    camera.lookAt(focusPoint);
  }

  private isPressed(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
