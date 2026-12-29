import * as THREE from 'three';
import { assetLibrary, disposeInstance, type AssetInstance } from '../assets/AssetLoader';
import { CollisionWorld } from '../physics/CollisionWorld';
import { CityWorld } from '../world/CityWorld';
import { Vehicle } from '../entities/Vehicle';
import { PlayerController } from '../entities/PlayerController';
import { GameHud, type FunShopItemState, type PlayerChoiceSlot } from '../ui/Hud';
import { SoundEngine } from '../audio/SoundEngine';
import { EffectsAndCoins } from '../systems/EffectsAndCoins';
import { NpcManager } from '../entities/NpcManager';
import { TrafficManager } from '../entities/TrafficManager';
import { PoliceSystem } from '../entities/PoliceSystem';
import type { ModelSlotKey } from '../types';
import { AdaptiveResolution } from '../render/AdaptiveResolution';
import { SirenLights } from '../render/SirenLights';
import { desktop, loadSave, writeSave, type Quality } from '../save/saveStore';

type AppMode = 'loading' | 'char_select' | 'playing';

/**
 * Bộ điều phối chính của game "Phố Nhộn Nhịp" (Full Gameplay Giai đoạn 1–3):
 * - Chọn nhân vật Nam/Nữ tả thực 3D
 * - Bản đồ 4x4 với 6 khu vực chức năng + đổi Ngày/Đêm Neon
 * - 18 NPC đi dạo / bỏ chạy / nóng tính đánh trả + rơi xu vàng
 * - 7 xe dân dụng tuần hoàn (biết phanh nhường đường) + cơ chế cướp xe tài xế nhảy ra chạy
 * - Hệ thống Cảnh sát 1–5 sao, xe cảnh sát hú còi, Đội trưởng 1.4x, trốn thoát 15s, Gara đổi màu xóa sao, bảng "BỊ TÓM RỒI!"
 * - Cửa hàng đồ vui (Fun Shop) + Web Audio API tổng hợp toàn bộ âm thanh
 */
export class GameApp {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();

  private hud: GameHud;
  private sound = new SoundEngine();
  private collision = new CollisionWorld(117);
  private city!: CityWorld;
  private fx!: EffectsAndCoins;
  private npcs!: NpcManager;
  private traffic!: TrafficManager;
  private police!: PoliceSystem;

  private vehicles: Vehicle[] = [];
  private player: PlayerController | null = null;
  private unlockedTurboCar: Vehicle | null = null;

  private mode: AppMode = 'loading';
  private selectedCharacter: PlayerChoiceSlot = 'player_male';

  // Sân khấu xoay xem nhân vật 3D ở màn hình chọn
  private previewGroup = new THREE.Group();
  private previewInstance: AssetInstance | null = null;
  private previewDragActive = false;
  private previewLastX = 0;
  private previewYaw = 0;

  // Kinh tế & Nâng cấp Cửa hàng Đồ Vui (không mất khi bị tóm!)
  private coins = 30; // Tặng sẵn 30 xu khởi đầu cho vui!
  private hasSpeedShoes = false;
  private hasPowerGloves = false;
  private pedPositions: THREE.Vector3[] = [];
  private hasTurboCar = false;
  private payNSprayCooldown = 0;

  private save = loadSave();
  private saveTimer = 0;
  private resolution!: AdaptiveResolution;
  private sirenLights!: SirenLights;
  private minimapTimer = 0;
  private wasPaused = false;
  private pausedAt = 0;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.resolution = new AdaptiveResolution(this.renderer);
    this.resolution.setQuality(this.save.quality);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, 650);

    this.hud = new GameHud(container);
    this.hud.bindCallbacks({
      onSelect: (slot) => this.selectCharacter(slot),
      onStart: () => this.startGame(),
      onTimeToggle: () => this.handleToggleDayNight(),
      onSoundToggle: () => this.handleToggleSound(),
      onBuyItem: (id) => this.handleBuyFunItem(id),
      onCloseShop: () => {},
      onRespawnFromBust: () => this.respawnAfterBust(),
      onResume: () => this.resume(),
      onQuality: (q) => this.applyQuality(q),
      onQuit: () => {
        this.saveNow();
        if (desktop) desktop.quit();
        else location.reload();
      },
    });
    this.coins = this.save.coins;
    this.hasSpeedShoes = this.save.speedShoes;
    this.hasPowerGloves = this.save.powerGloves;
    this.hasTurboCar = this.save.turboCar;
    this.sound.setMuted(this.save.muted);
    this.hud.setSoundLabel(this.save.muted);
    this.hud.setQualityLabel(this.save.quality);

    // Rời cửa sổ hoặc bấm Esc (nhả chuột) thì tự tạm dừng, để không bị cảnh sát tóm lúc vắng mặt
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && !this.isModalOpen()) this.pause();
    });
    window.addEventListener('pagehide', () => this.saveNow());

    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('keydown', (e) => this.onGlobalKeyDown(e));

    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (this.mode !== 'char_select') return;
      this.previewDragActive = true;
      this.previewLastX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (this.mode !== 'char_select' || !this.previewDragActive) return;
      const dx = e.clientX - this.previewLastX;
      this.previewLastX = e.clientX;
      this.previewYaw += dx * 0.012;
    });
    window.addEventListener('pointerup', () => {
      this.previewDragActive = false;
    });

    this.init().catch((err: unknown) => {
      console.error('Không khởi động được game:', err);
      this.hud.showFatalError('Không khởi động được game. Hãy đóng rồi mở lại; nếu vẫn lỗi, cập nhật driver card đồ hoạ.');
    });
  }

  private async init(): Promise<void> {
    this.city = new CityWorld(this.scene, this.collision);
    this.fx = new EffectsAndCoins(this.scene);
    this.sirenLights = new SirenLights(this.scene);
    this.city.setShadowQuality(this.save.quality === 'low');

    await assetLibrary.loadAll((loaded, total, cfg) => {
      this.hud.setLoadingProgress(loaded, total, cfg.label);
    });

    // Xe đậu sẵn quanh phố (có cả xe tải, xe cấp cứu, xe cảnh sát, trực thăng!)
    this.spawnInitialParkedVehicles();

    // Khởi tạo giao thông tuần hoàn, người đi đường và cảnh sát tuần tra
    this.traffic = new TrafficManager(this.scene, this.vehicles);
    this.traffic.spawnInitialTraffic();

    this.npcs = new NpcManager(this.scene);
    this.npcs.spawnInitial(this.collision);

    this.police = new PoliceSystem(
      this.scene,
      this.vehicles,
      this.city.policeRespawnPoint,
      this.collision,
      (newStars, _prevStars, captainSpawned) => {
        this.sound.playPoliceWhistle();
        const starStr = '⭐'.repeat(newStars);
        if (captainSpawned) {
          this.hud.showToast(`🚨 TRUY NÃ ${starStr} — ÔNG ĐỘI TRƯỞNG CẢNH SÁT ĐÃ XUẤT HIỆN!`, 4200);
        } else if (newStars >= 2) {
          this.hud.showToast(`🚨 TOÉT! TOÉT! BỊ TRUY NÃ ${starStr} — Xe cảnh sát đang hú còi lao tới!`, 3600);
        } else {
          this.hud.showToast(`🚨 TOÉT! TOÉT! BỊ TRUY NÃ ${starStr} — Cảnh sát đang đuổi theo!`, 3200);
        }
      }
    );
    this.police.spawnInitialPatrols(this.collision);

    this.setupCharacterPreviewStage();
    if (this.hasTurboCar) this.spawnTurboCar();
    this.hud.setSelectedCharacter(this.save.character);
    this.selectCharacter(this.save.character);
    await this.warmUp();
    this.mode = 'char_select';
    this.hud.showCharacterSelect();

    this.clock.start();
    this.animate();
  }

  /** Dịch sẵn shader cho cả ban ngày lẫn ban đêm lúc còn ở màn hình tải, để vào chơi không bị khựng. */
  private async warmUp(): Promise<void> {
    // Mỗi loại vật thể chỉ xuất hiện giữa trận (xu, chữ nổi, sao) cũng cần có mặt một lần
    const at = new THREE.Vector3(0, -30, 0);
    this.fx.spawnCoins(at, 1, 0);
    this.fx.spawnComicBurst(at);
    this.fx.spawnFloatingText(at, '.');
    // Vẽ hết một lượt, kể cả vật ngoài khung hình, để ảnh bề mặt được nạp sẵn lên card đồ hoạ
    const culled: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.frustumCulled) culled.push(o);
      o.frustumCulled = false;
    });
    for (const night of [!this.save.night, this.save.night]) {
      this.city.setNightMode(night);
      await this.renderer.compileAsync(this.scene, this.camera);
      this.renderer.render(this.scene, this.camera);
    }
    for (const o of culled) o.frustumCulled = true;
    this.fx.clear();
    this.hud.setDayNightLabel(this.save.night);
  }

  private isModalOpen(): boolean {
    return this.hud.isShopOpen() || this.hud.isBustedOpen() || this.hud.isPauseOpen();
  }

  private pause(): void {
    if (this.mode !== 'playing') return;
    this.player?.clearInput();
    if (this.isModalOpen()) return;
    this.hud.setPauseOpen(true);
    this.pausedAt = performance.now();
    this.saveNow();
  }

  private resume(): void {
    this.hud.setPauseOpen(false);
    if (this.player) {
      this.player.inputEnabled = true;
      this.player.lockPointer();
    }
  }

  private applyQuality(q: Quality): void {
    this.save.quality = q;
    this.resolution.setQuality(q);
    this.city.setShadowQuality(q === 'low');
    this.hud.setQualityLabel(q);
    this.saveNow();
  }

  private saveNow(): void {
    this.saveTimer = 0;
    this.save.coins = this.coins;
    this.save.speedShoes = this.hasSpeedShoes;
    this.save.powerGloves = this.hasPowerGloves;
    this.save.turboCar = this.hasTurboCar;
    writeSave(this.save);
  }

  private applySpeedShoes(): void {
    if (!this.player) return;
    this.player.walkSpeed = 9.2;
    this.player.runSpeed = 16.0;
  }

  private spawnTurboCar(): void {
    if (this.unlockedTurboCar) return;
    const spot = this.city.funShopCarSpot;
    const car = new Vehicle('fun_shop_turbo', 'car_civilian_2', spot.x, spot.z, Math.PI / 2);
    car.setPaintColor(0xff3ea5);
    // Trước đây xe mua 100 xu chạy y hệt xe thể thao nhặt ngoài đường
    car.maxSpeed = 30;
    car.boostSpeed = 41;
    this.unlockedTurboCar = car;
    this.vehicles.push(car);
    this.scene.add(car.root);
  }

  private setupCharacterPreviewStage(): void {
    this.previewGroup.position.set(-26, 0.08, -10);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.65, 0.25, 28),
      new THREE.MeshStandardMaterial({ color: 0x312e81, roughness: 0.35, metalness: 0.3 })
    );
    pedestal.position.y = 0.125;
    pedestal.receiveShadow = true;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.48, 0.055, 10, 36),
      new THREE.MeshBasicMaterial({ color: 0xff5fa2 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;

    this.previewGroup.add(pedestal, ring);
    this.scene.add(this.previewGroup);
  }

  private selectCharacter(slot: PlayerChoiceSlot): void {
    this.selectedCharacter = slot;
    if (this.previewInstance) {
      disposeInstance(this.previewInstance);
    }
    this.previewInstance = assetLibrary.instantiate(slot);
    this.previewInstance.root.position.set(0, 0.25, 0);
    this.previewInstance.animator?.setState('idle');
    this.previewGroup.add(this.previewInstance.root);
  }

  private spawnInitialParkedVehicles(): void {
    const spawns: Array<{ slot: ModelSlotKey; x: number; z: number; heading: number; siren?: boolean }> = [
      { slot: 'car_civilian_1', x: -16, z: -6.4, heading: Math.PI / 2 },
      { slot: 'car_civilian_2', x: -34, z: 6.4, heading: -Math.PI / 2 },
      { slot: 'car_truck', x: -45, z: -20, heading: 0 },
      { slot: 'car_ambulance', x: 7, z: 20, heading: Math.PI, siren: true },
      { slot: 'car_police', x: 20, z: -8.5, heading: Math.PI / 2, siren: true },
      { slot: 'car_police', x: 32, z: -8.5, heading: Math.PI / 2, siren: false },
      { slot: 'helicopter', x: this.city.helipadCenter.x, z: this.city.helipadCenter.z, heading: -Math.PI / 2 },
    ];

    spawns.forEach((s, idx) => {
      const car = new Vehicle(`parked_${idx + 1}`, s.slot, s.x, s.z, s.heading);
      if (s.siren) car.sirenActive = true;
      this.vehicles.push(car);
      this.scene.add(car.root);
    });
  }

  private startGame(): void {
    if (this.mode === 'playing') return;
    this.sound.unlock();
    this.scene.remove(this.previewGroup);
    if (this.previewInstance) disposeInstance(this.previewInstance);
    this.previewInstance = null;
    this.save.character = this.selectedCharacter;
    this.saveNow();

    this.player = new PlayerController(
      this.selectedCharacter,
      this.city.playerSpawnPoint.clone(),
      this.renderer.domElement,
      {
        onEnterVehicle: (v) => this.handlePlayerEnterVehicle(v),
        onExitVehicle: () => this.hud.showToast('🚶 Đã xuống xe'),
        onPunch: (origin, forward) => this.handlePlayerPunch(origin, forward),
      }
    );
    this.scene.add(this.player.root);
    if (this.hasSpeedShoes) this.applySpeedShoes();
    this.player.lockPointer();

    this.mode = 'playing';
    this.hud.showGameplayHud();
    this.hud.showToast('🌴 Chào mừng đến Phố Nhộn Nhịp! Đấm người nhặt xu, cướp xe, lái trực thăng & trốn cảnh sát!', 4200);
  }

  private handlePlayerEnterVehicle(v: Vehicle): void {
    // Nếu xe đang có tài xế AI (cướp xe!) -> tài xế nhảy ra la lên bỏ chạy!
    const wasDrivenByAi = this.traffic.ejectDriver(v);
    if (wasDrivenByAi && this.player) {
      const bailPos = v.getSafeExitPosition(this.collision);
      this.npcs.spawnFleeingDriver(bailPos, v.position, this.fx);
      this.sound.playCarHorn();
      this.police.reportCrime(v.position, 18, false);
      this.hud.showToast('🚗💨 Đã cướp xe thành công! Tài xế chạy mất dép!');
      return;
    }

    if (v.isPolice) {
      this.police.reportCrime(v.position, 22, true);
      this.hud.showToast('🚓 Đã nhảy lên Xe Cảnh Sát! Cảnh sát đang báo động!');
    } else if (v.isHelicopter) {
      this.hud.showToast('🚁 Đã lên Trực Thăng! Giữ [Space] bay lên, [C] hạ cánh, [WASD] bay lượn!', 4200);
    } else if (v.isAmbulance) {
      this.hud.showToast('🚑 Đã lên Xe Cấp Cứu! (Shift tăng tốc, Space drift)');
    } else if (v.isTruck) {
      this.hud.showToast('🚚 Đã lên Xe Tải!');
    } else {
      this.hud.showToast('🚗 Đã lên xe! (Shift tăng tốc, Space drift)');
    }
  }

  private handlePlayerPunch(origin: THREE.Vector3, forward: THREE.Vector3): void {
    const power = this.hasPowerGloves ? 2.0 : 1.0;
    const npcHit = this.npcs.handlePlayerPunch(origin, forward, power, this.fx);
    const policeHit = this.police.handlePlayerPunch(origin, forward, power, this.fx);

    const anyHit = npcHit.hitAny || policeHit.hitAny;
    this.sound.playPunch(anyHit, this.hasPowerGloves);

    if (npcHit.crimePosition) {
      this.police.reportCrime(npcHit.crimePosition, 14, false);
    }
  }

  private isNearFunShop(): boolean {
    if (!this.player || this.player.currentVehicle) return false;
    const d = Math.hypot(
      this.player.position.x - this.city.funShopTriggerPoint.x,
      this.player.position.z - this.city.funShopTriggerPoint.z
    );
    return d < 3.4;
  }

  private getFunShopItems(): FunShopItemState[] {
    return [
      {
        id: 'speed_shoes',
        name: '👟 Giày Chạy Siêu Nhanh',
        desc: 'Tăng 55% tốc độ chạy bộ để cắt đuôi cảnh sát dễ như chơi!',
        price: 40,
        owned: this.hasSpeedShoes,
      },
      {
        id: 'power_gloves',
        name: '🥊 Găng Tay Đấm Bay Xa x2',
        desc: 'Cú đấm bay xa gấp đôi và hạ gục cảnh sát nhanh hơn!',
        price: 60,
        owned: this.hasPowerGloves,
      },
      {
        id: 'turbo_car',
        name: '🏎️ Mở Khóa Siêu Xe Thể Thao',
        desc: 'Đậu sẵn Siêu Xe Vice City màu Hồng Neon siêu nhanh trước cửa hàng!',
        price: 100,
        owned: this.hasTurboCar,
      },
      {
        id: 'heal_snack',
        name: '🍔 Bánh Mì Hồi Đầy Máu',
        desc: 'Hồi ngay 100% máu để tiếp tục quậy tưng bừng khu phố!',
        price: 20,
        owned: false,
        repeatable: true,
      },
    ];
  }

  private handleBuyFunItem(id: FunShopItemState['id']): void {
    const item = this.getFunShopItems().find((i) => i.id === id);
    if (!item || this.coins < item.price) return;
    if (item.owned && !item.repeatable) return;

    this.coins -= item.price;
    this.sound.playVictoryChime();

    if (id === 'speed_shoes') {
      this.hasSpeedShoes = true;
      this.applySpeedShoes();
      this.hud.showToast('👟 Đã mang Giày Chạy Siêu Nhanh! Chạy vèo vèo!');
    } else if (id === 'power_gloves') {
      this.hasPowerGloves = true;
      this.hud.showToast('🥊 Đã đeo Găng Tay Đấm Bay Xa Gấp Đôi!');
    } else if (id === 'turbo_car') {
      this.hasTurboCar = true;
      this.spawnTurboCar();
      this.hud.showToast('🏎️ Siêu Xe Thể Thao đã đậu sẵn ngay trước Cửa Hàng Đồ Vui!', 3800);
    } else if (id === 'heal_snack' && this.player) {
      this.player.health = this.player.maxHealth;
      this.hud.showToast('🍔 Ngon tuyệt! Đã hồi đầy 100% máu!');
    }

    this.saveNow();
    this.hud.showFunShop(this.coins, this.getFunShopItems());
  }

  private triggerBusted(reason: string): void {
    if (this.hud.isBustedOpen()) return;
    this.sound.playBustedJingle();
    const lost = Math.floor(this.coins * 0.2);
    this.coins = Math.max(0, this.coins - lost);
    this.police.clearWanted();
    this.saveNow();
    this.hud.showBustedModal(lost, reason);
  }

  private respawnAfterBust(): void {
    if (!this.player) return;
    this.player.teleport(this.city.policeRespawnPoint, 0);
    this.player.health = this.player.maxHealth;
    this.player.lockPointer();
    this.police.clearWanted();
    this.hud.showToast('⭐ Bạn đã ra khỏi Đồn Cảnh Sát! Quậy tiếp nào!');
  }

  private onGlobalKeyDown(e: KeyboardEvent): void {
    if (this.mode !== 'playing' || !this.player) return;
    this.sound.unlock();

    // Giữ phím thì chỉ tính một lần, nếu không giữ E là lên xuống xe liên tục
    if (e.repeat) return;

    if (this.hud.isBustedOpen()) {
      if (e.code === 'Enter') {
        this.hud.hideBustedModal();
        this.respawnAfterBust();
      }
      return;
    }
    if (this.hud.isPauseOpen()) {
      // Một lần bấm Esc vừa nhả chuột (gây tạm dừng) vừa gửi phím: không để nó đóng bảng ngay
      if (performance.now() - this.pausedAt < 300) return;
      if (e.code === 'Escape' || e.code === 'KeyP' || e.code === 'Enter') this.resume();
      return;
    }
    if (e.code === 'Escape' && this.hud.isShopOpen()) {
      this.hud.hideFunShop();
      return;
    }
    if ((e.code === 'Escape' || e.code === 'KeyP') && !this.hud.isShopOpen()) {
      this.pause();
      return;
    }

    if (e.code === 'KeyT') {
      this.handleToggleDayNight();
    } else if (e.code === 'KeyM') {
      this.handleToggleSound();
    } else if (e.code === 'Space' && !this.player.currentVehicle && this.player.isGrounded && !this.hud.isShopOpen()) {
      this.sound.playJump();
    } else if (e.code === 'KeyE' || e.code === 'KeyF') {
      if (this.hud.isShopOpen()) {
        this.hud.hideFunShop();
        this.player.lockPointer();
      } else if (this.isNearFunShop()) {
        this.hud.showFunShop(this.coins, this.getFunShopItems());
      } else {
        this.player.tryToggleVehicle(this.vehicles, this.collision);
      }
    }
  }

  private handleToggleDayNight(): void {
    const isNight = this.city.toggleDayNight();
    this.save.night = isNight;
    this.saveNow();
    this.hud.setDayNightLabel(isNight);
    this.hud.showToast(isNight ? '🌙 Buổi tối đèn Neon Vice City!' : '☀️ Ban ngày nắng đẹp!');
  }

  private handleToggleSound(): void {
    const muted = this.sound.toggleMute();
    this.save.muted = muted;
    this.saveNow();
    this.hud.setSoundLabel(muted);
    this.hud.showToast(muted ? '🔇 Đã tắt âm thanh' : '🔊 Đã bật âm thanh');
  }

  private updatePayNSpray(dt: number): void {
    this.payNSprayCooldown = Math.max(0, this.payNSprayCooldown - dt);
    if (!this.player?.currentVehicle || this.player.currentVehicle.isHelicopter || this.payNSprayCooldown > 0) return;

    const car = this.player.currentVehicle;
    const dist = Math.hypot(
      car.position.x - this.city.payNSprayPadCenter.x,
      car.position.z - this.city.payNSprayPadCenter.z
    );

    if (dist <= this.city.payNSprayPadRadius) {
      car.repaintRandomColor();
      this.police.clearWanted();
      this.payNSprayCooldown = 4.5;
      this.sound.playSpraySuccess();
      this.fx.spawnComicBurst(new THREE.Vector3(car.position.x, 1.8, car.position.z), 0x00f5d4, 14);
      this.fx.spawnFloatingText(new THREE.Vector3(car.position.x, 2.8, car.position.z), '🎨 ĐỔI MÀU & XÓA SAO!', '#ec4899');
      this.hud.showToast('🎨 Gara Đổi Màu: Sơn màu mới, sửa đầy xe & XÓA SẠCH sao truy nã!', 3400);
    }
  }

  private applyPlayerDamage(dmg: number): void {
    if (!this.player || this.hud.isBustedOpen()) return;
    this.player.health = Math.max(0, this.player.health - dmg);
    this.sound.playPunch(true, false);
    if (this.player.health <= 0) {
      this.triggerBusted('Bạn đã hết sức trong màn rượt đuổi!');
    }
  }

  private findCurrentZone(x: number, z: number) {
    for (const zone of this.city.zones) {
      const dist = Math.hypot(x - zone.x, z - zone.z);
      if (dist <= zone.radius) return zone;
    }
    return null;
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const frame = this.clock.getDelta();
    const dt = Math.min(frame, 0.05);
    const elapsed = this.clock.elapsedTime;

    this.city.update(elapsed);

    if (this.mode === 'char_select') {
      if (!this.previewDragActive) {
        this.previewYaw += dt * 0.55;
      }
      if (this.previewInstance) {
        this.previewInstance.root.rotation.y = this.previewYaw;
        this.previewInstance.animator?.update(dt, 0);
      }
      // Người phía sau cũng phải thở, nếu không họ đứng dang tay cứng đờ
      for (const n of this.npcs.npcs) n.instance.animator?.updateLod(dt, 0, 1600);
      for (const o of this.police.officers) o.instance.animator?.updateLod(dt, 0, 1600);
      const base = this.previewGroup.position;
      this.camera.position.set(base.x, base.y + 1.55, base.z + 3.6);
      this.camera.lookAt(base.x, base.y + 1.05, base.z);
      this.city.followShadow(base);
    } else if (this.mode === 'playing' && this.player) {
      const paused = this.isModalOpen();
      this.player.inputEnabled = !paused;
      if (paused && !this.wasPaused) this.player.clearInput();
      this.wasPaused = paused;

      if (!paused) {
        // 1. Cập nhật xe người chơi & xe đậu không do AI lái
        for (const v of this.vehicles) {
          if (v === this.player.currentVehicle) {
            const input = this.player.getVehicleInput();
            if (input.handbrake && !v.isHelicopter && Math.abs(v.speed) > 7) {
              this.sound.playBrakeScreech();
            }
            v.update(dt, input, this.collision, this.vehicles);
          } else if (!this.traffic.hasAiDriver(v) && !this.police.patrolCars.includes(v)) {
            v.update(dt, { throttle: 0, steer: 0, handbrake: false, boost: false }, this.collision, this.vehicles);
          }
        }

        // 2. Cập nhật xe giao thông tuần hoàn (nhường đường cho người đi bộ)
        this.pedPositions.length = 0;
        for (const n of this.npcs.npcs) this.pedPositions.push(n.pos);
        for (const o of this.police.officers) this.pedPositions.push(o.pos);
        this.traffic.update(dt, this.collision, this.player.position, this.player.currentVehicle, this.pedPositions);

        // 3. Cập nhật người chơi & camera
        this.player.update(dt, this.collision, this.vehicles, this.camera);

        // 4. Kiểm tra xe người chơi tông trúng NPC / Cảnh sát
        if (this.player.currentVehicle) {
          this.npcs.checkVehicleHits(this.player.currentVehicle, this.fx, (hitPos) => {
            this.sound.playPunch(true, true);
            this.police.reportCrime(hitPos, 18, false);
          });
          if (this.police.checkVehicleHits(this.player.currentVehicle, this.fx)) {
            this.sound.playPunch(true, true);
          }
        }

        // 5. Cập nhật 18 NPC đi bộ
        this.npcs.update(
          dt,
          this.collision,
          this.player.position,
          Boolean(this.player.currentVehicle),
          (dmg) => this.applyPlayerDamage(dmg)
        );

        // 6. Cập nhật hệ thống Cảnh sát 1-5 sao & Đếm ngược trốn thoát 15s
        const policeState = this.police.update(
          dt,
          this.collision,
          this.player.position,
          this.player.currentVehicle,
          (dmg) => this.applyPlayerDamage(dmg)
        );

        if (policeState.escapedNow) {
          this.sound.playVictoryChime();
          this.fx.spawnFloatingText(
            new THREE.Vector3(this.player.position.x, this.player.position.y + 2.5, this.player.position.z),
            '🎉 TRỐN THOÁT THÀNH CÔNG!',
            '#22c55e'
          );
          this.hud.showToast('🎉 TRỐN THOÁT THÀNH CÔNG! Đã xóa sạch sao truy nã!', 3600);
        }

        if (policeState.bustedByHold) {
          this.triggerBusted('Cảnh sát đã áp sát giữ chân bạn quá 3 giây!');
        }

        // 7. Gara Đổi Màu & Tiền xu / Hiệu ứng
        this.updatePayNSpray(dt);
        this.fx.update(dt, this.player.position, (val) => {
          this.coins += val;
          this.sound.playCoinPickup();
          if (this.saveTimer <= 0) this.saveTimer = 3;
        });
        if (this.saveTimer > 0) {
          this.saveTimer -= dt;
          if (this.saveTimer <= 0) this.saveNow();
        }
        this.city.followShadow(this.player.position);
        this.sirenLights.update(this.vehicles, this.player.position);

        // 8. Âm thanh động cơ & còi hú cảnh sát
        const curV = this.player.currentVehicle;
        this.sound.updateLoops(
          dt,
          Boolean(curV),
          curV ? Math.abs(curV.speed) + Math.abs(curV.verticalSpeed) : 0,
          Boolean(curV?.isHelicopter),
          policeState.sirenActive
        );

        // 9. Cập nhật HUD & Mini-map
        this.hud.updateStats(
          this.coins,
          this.player.health,
          this.player.maxHealth,
          policeState.stars,
          policeState.escaping,
          policeState.escapeTimeLeft,
          policeState.arrestProgress
        );
        this.hud.setCurrentZone(this.findCurrentZone(this.player.position.x, this.player.position.z));

        if (curV) {
          const kmh = Math.abs(curV.speed) * 3.6;
          if (curV.isHelicopter) {
            this.hud.setSpeed(kmh, Math.round(curV.position.y));
            this.hud.setActionPrompt(
              curV.position.y > 2.6
                ? '🚁 [Space] Bay lên • [C] Hạ cánh • Bay lên cao để cắt đuôi cảnh sát!'
                : '🚁 [Space] Cất cánh • [E] / [F] Xuống trực thăng'
            );
          } else {
            this.hud.setSpeed(kmh);
            this.hud.setActionPrompt('Bấm [E]/[F] xuống xe • Lái vào Gara 🎨 để đổi màu & xóa sao!');
          }
        } else {
          this.hud.setSpeed(null);
          if (this.isNearFunShop()) {
            this.hud.setActionPrompt('🎁 Bấm [E] hoặc [F] để mở Cửa Hàng Đồ Vui!');
          } else if (this.player.nearbyVehicle) {
            const nv = this.player.nearbyVehicle;
            const vName = nv.isHelicopter
              ? 'Trực Thăng 🚁'
              : nv.isPolice
                ? 'Xe Cảnh Sát 🚓'
                : nv.isAmbulance
                  ? 'Xe Cấp Cứu 🚑'
                  : nv.isTruck
                    ? 'Xe Tải 🚚'
                    : this.traffic.hasAiDriver(nv)
                      ? 'Cướp xe đang chạy 🚗'
                      : 'Ô tô 🚗';
            this.hud.setActionPrompt(`Bấm [E] hoặc [F] để lên ${vName}!`);
          } else {
            this.hud.setActionPrompt(null);
          }
        }

        // Bản đồ nhỏ 15 lần/giây là đủ mượt
        this.minimapTimer -= dt;
        if (this.minimapTimer <= 0) {
          this.minimapTimer = 1 / 15;
          this.hud.updateMinimap({
            playerX: this.player.position.x,
            playerZ: this.player.position.z,
            playerHeading: this.player.heading,
            buildings: this.city.mapBuildings,
            zones: this.city.zones,
            vehicles: this.vehicles.map((v) => ({ x: v.position.x, z: v.position.z, isPolice: v.isPolice })),
            policeDots: policeState.policeDots,
          });
        }
      } else {
        this.sound.updateLoops(dt, false, 0, false, false);
      }
      this.resolution.update(frame);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.resolution.apply();
  }
}
