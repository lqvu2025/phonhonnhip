import * as THREE from 'three';
import type { CityZone } from '../types';
import { CollisionWorld } from '../physics/CollisionWorld';
import { mergeStaticMeshes } from '../render/mergeMeshes';

// Lưới 5 đường x 5 đường tạo thành 4x4 ô phố khép kín trong phạm vi 240x240m (-120..+120)
export const ROAD_CENTERS = [-104, -52, 0, 52, 104] as const;
export const BLOCK_CENTERS = [-78, -26, 26, 78] as const;
export const ROAD_WIDTH = 14;
export const SIDEWALK_WIDTH = 3.5;
export const WORLD_HALF_SIZE = 120;

export interface MapBuildingRect {
  x: number;
  z: number;
  w: number;
  d: number;
  color: string;
}

export class CityWorld {
  public readonly group = new THREE.Group();
  public readonly zones: CityZone[] = [];
  public readonly mapBuildings: MapBuildingRect[] = [];
  public readonly payNSprayPadCenter = new THREE.Vector3(-26, 0, 20);
  public readonly payNSprayPadRadius = 4.6;
  public readonly policeRespawnPoint = new THREE.Vector3(26, 0, -9);
  public readonly playerSpawnPoint = new THREE.Vector3(-26, 0, -10);
  public readonly funShopTriggerPoint = new THREE.Vector3(-78, 0, -10);
  public readonly funShopCarSpot = new THREE.Vector3(-68, 0, -9);
  public readonly helipadCenter = new THREE.Vector3(78, 0, -26);

  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;
  private nightMaterials: THREE.MeshStandardMaterial[] = [];
  private lampMaterials: THREE.MeshStandardMaterial[] = [];
  private lampLights: THREE.PointLight[] = [];
  private flatMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private neonMaterials = new Map<number, THREE.MeshStandardMaterial>();
  private sunOffset = new THREE.Vector3(75, 120, 65);
  private shadowHalf = 75;
  private payNSprayRing!: THREE.Mesh;
  private funShopRing!: THREE.Mesh;
  private fountainDrops!: THREE.Group;
  private isNight = false;
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, collision: CollisionWorld) {
    this.scene = scene;
    this.group.name = 'CityWorld';
    scene.add(this.group);

    this.setupLighting();
    this.buildBaseAndOcean();
    this.buildRoadNetwork();
    this.buildCityBlocks(collision);
    this.buildStreetProps(collision);
    this.buildSeasideBorder(collision);

    // Gộp hơn một nghìn mesh đứng yên (vạch đường, cây, nhà) thành vài chục lệnh vẽ
    const moving = new Set<THREE.Object3D>([this.payNSprayRing, this.funShopRing, this.fountainDrops]);
    mergeStaticMeshes(this.group, (o) => moving.has(o));
    this.group.traverse((o) => {
      if (moving.has(o) || moving.has(o.parent as THREE.Object3D)) return;
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });

    this.setNightMode(false);
  }

  /** Đồ hoạ thấp: bóng đổ gần hơn và thô hơn. */
  public setShadowQuality(low: boolean): void {
    this.shadowHalf = low ? 50 : 75;
    const cam = this.sunLight.shadow.camera;
    cam.left = cam.bottom = -this.shadowHalf;
    cam.right = cam.top = this.shadowHalf;
    cam.updateProjectionMatrix();
    const size = low ? 1024 : 2048;
    if (this.sunLight.shadow.mapSize.x !== size) {
      this.sunLight.shadow.mapSize.set(size, size);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  /** Vùng đổ bóng đi theo người chơi: nét hơn và không phải vẽ bóng cho cả thành phố. */
  public followShadow(focus: THREE.Vector3): void {
    const dir = _dir.copy(this.sunOffset).normalize();
    const right = _right.set(dir.z, 0, -dir.x).normalize();
    const up = _up.crossVectors(dir, right);
    // Nhích theo từng điểm ảnh của bản đồ bóng, để mép bóng không rung khi di chuyển
    const texel = (this.shadowHalf * 2) / this.sunLight.shadow.mapSize.x;
    const a = Math.round(focus.dot(right) / texel) * texel;
    const b = Math.round(focus.dot(up) / texel) * texel;
    const c = focus.dot(dir);
    this.sunLight.target.position.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(dir, c);
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
  }

  public isNightMode(): boolean {
    return this.isNight;
  }

  public toggleDayNight(): boolean {
    this.setNightMode(!this.isNight);
    return this.isNight;
  }

  public setNightMode(night: boolean): void {
    this.isNight = night;
    if (night) {
      // Buổi tối đèn Neon phong cách Vice City
      this.scene.background = new THREE.Color(0x120a2a);
      this.scene.fog = new THREE.FogExp2(0x160c35, 0.0055);
      this.sunLight.color.setHex(0x8ea8ff);
      this.sunLight.intensity = 0.72;
      this.sunOffset.set(-60, 95, -50);
      this.hemiLight.color.setHex(0x5b3fa8);
      this.hemiLight.groundColor.setHex(0x1e1336);
      this.hemiLight.intensity = 0.85;
      this.ambientLight.intensity = 0.45;
      for (const m of this.nightMaterials) {
        m.emissiveIntensity = 1.65;
      }
      for (const m of this.lampMaterials) {
        m.emissiveIntensity = 2.0;
      }
      for (const l of this.lampLights) {
        l.intensity = 18;
        l.visible = true;
      }
    } else {
      // Ban ngày nắng đẹp kiểu Miami / Vice City
      this.scene.background = new THREE.Color(0x7fd8ff);
      this.scene.fog = new THREE.FogExp2(0x9ee5ff, 0.0024);
      this.sunLight.color.setHex(0xfff5db);
      this.sunLight.intensity = 2.15;
      this.sunOffset.set(75, 120, 65);
      this.hemiLight.color.setHex(0xbbeeff);
      this.hemiLight.groundColor.setHex(0xe8d5b7);
      this.hemiLight.intensity = 0.95;
      this.ambientLight.intensity = 0.35;
      for (const m of this.nightMaterials) {
        m.emissiveIntensity = 0.25;
      }
      for (const m of this.lampMaterials) {
        m.emissiveIntensity = 0.15;
      }
      for (const l of this.lampLights) {
        l.visible = false; // đèn tắt thì bỏ hẳn, vì shader vẫn tính cả đèn có cường độ 0
      }
    }
  }

  public update(elapsed: number): void {
    // Hiệu ứng vòng phát sáng tại Gara Đổi Màu & Cửa hàng đồ vui
    const pulse = 1 + Math.sin(elapsed * 3.5) * 0.06;
    if (this.payNSprayRing) {
      this.payNSprayRing.scale.set(pulse, pulse, 1);
      this.payNSprayRing.rotation.z = elapsed * 0.8;
    }
    if (this.funShopRing) {
      this.funShopRing.scale.set(pulse, pulse, 1);
      this.funShopRing.rotation.z = -elapsed * 0.9;
    }
    if (this.fountainDrops) {
      this.fountainDrops.rotation.y = elapsed * 1.4;
      this.fountainDrops.position.y = 1.65 + Math.sin(elapsed * 5) * 0.15;
    }
  }

  private setupLighting(): void {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xbbeeff, 0xe8d5b7, 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5db, 2.15);
    this.sunLight.position.set(75, 120, 65);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const d = this.shadowHalf;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 290;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight, this.sunLight.target);
  }

  private buildBaseAndOcean(): void {
    // Biển xanh ngọc bao quanh đảo Vice City
    const oceanGeo = new THREE.PlaneGeometry(1100, 1100);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.25,
      metalness: 0.15,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.position.y = -0.8;
    this.group.add(ocean);

    // Dải cát vàng ven biển
    const sandGeo = new THREE.BoxGeometry(256, 0.8, 256);
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.95 });
    const sand = new THREE.Mesh(sandGeo, sandMat);
    sand.position.y = -0.6;
    sand.receiveShadow = true;
    this.group.add(sand);

    // Mặt nền vỉa hè lát gạch toàn khu phố 240x240m
    const sidewalkTex = createTileTexture('#e2d9c8', '#cfc4b0', 64);
    sidewalkTex.repeat.set(48, 48);
    const baseGeo = new THREE.PlaneGeometry(WORLD_HALF_SIZE * 2, WORLD_HALF_SIZE * 2);
    baseGeo.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshStandardMaterial({
      map: sidewalkTex,
      roughness: 0.88,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = 0.0;
    base.receiveShadow = true;
    this.group.add(base);
  }

  private buildRoadNetwork(): void {
    const asphaltMat = new THREE.MeshStandardMaterial({
      color: 0x2f3542,
      roughness: 0.92,
    });
    const dashMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.6,
    });
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.8,
    });

    const roadLen = 222; // Từ -111 đến +111

    // 5 con đường ngang (theo X) & 5 con đường dọc (theo Z)
    for (const coord of ROAD_CENTERS) {
      // Đường theo trục X
      const hRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadLen, ROAD_WIDTH), asphaltMat);
      hRoad.rotation.x = -Math.PI / 2;
      hRoad.position.set(0, 0.015, coord);
      hRoad.receiveShadow = true;
      this.group.add(hRoad);

      // Đường theo trục Z
      const vRoad = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, roadLen), asphaltMat);
      vRoad.rotation.x = -Math.PI / 2;
      vRoad.position.set(coord, 0.016, 0);
      vRoad.receiveShadow = true;
      this.group.add(vRoad);
    }

    // Kẻ vạch đứt trắng giữa làn đường ở các đoạn nối giữa 2 ngã tư
    const dashGeoX = new THREE.PlaneGeometry(4.2, 0.32);
    dashGeoX.rotateX(-Math.PI / 2);
    const dashGeoZ = new THREE.PlaneGeometry(0.32, 4.2);
    dashGeoZ.rotateX(-Math.PI / 2);

    for (const roadCoord of ROAD_CENTERS) {
      for (const segCenter of BLOCK_CENTERS) {
        for (let offset = -15; offset <= 15; offset += 7.5) {
          const d1 = new THREE.Mesh(dashGeoX, dashMat);
          d1.position.set(segCenter + offset, 0.025, roadCoord);
          this.group.add(d1);

          const d2 = new THREE.Mesh(dashGeoZ, dashMat);
          d2.position.set(roadCoord, 0.025, segCenter + offset);
          this.group.add(d2);
        }
      }
    }

    // Vạch sang đường (zebra crosswalk) tại 25 ngã tư
    const stripeGeoH = new THREE.PlaneGeometry(2.1, 0.75);
    stripeGeoH.rotateX(-Math.PI / 2);
    const stripeGeoV = new THREE.PlaneGeometry(0.75, 2.1);
    stripeGeoV.rotateX(-Math.PI / 2);

    for (const rx of ROAD_CENTERS) {
      for (const rz of ROAD_CENTERS) {
        for (let i = -4.5; i <= 4.5; i += 2.25) {
          if (rx < 104) {
            const s = new THREE.Mesh(stripeGeoH, dashMat);
            s.position.set(rx + ROAD_WIDTH / 2 + 1.4, 0.026, rz + i);
            this.group.add(s);
          }
          if (rx > -104) {
            const s = new THREE.Mesh(stripeGeoH, dashMat);
            s.position.set(rx - ROAD_WIDTH / 2 - 1.4, 0.026, rz + i);
            this.group.add(s);
          }
          if (rz < 104) {
            const s = new THREE.Mesh(stripeGeoV, dashMat);
            s.position.set(rx + i, 0.026, rz + ROAD_WIDTH / 2 + 1.4);
            this.group.add(s);
          }
          if (rz > -104) {
            const s = new THREE.Mesh(stripeGeoV, dashMat);
            s.position.set(rx + i, 0.026, rz - ROAD_WIDTH / 2 - 1.4);
            this.group.add(s);
          }
        }
      }
    }

    // Bó vỉa nhẹ bao quanh từng ô phố 4x4
    const blockPadGeo = new THREE.BoxGeometry(38, 0.08, 38);
    for (const bx of BLOCK_CENTERS) {
      for (const bz of BLOCK_CENTERS) {
        const pad = new THREE.Mesh(blockPadGeo, curbMat);
        pad.position.set(bx, 0.02, bz);
        pad.receiveShadow = true;
        this.group.add(pad);
      }
    }
  }

  private buildCityBlocks(collision: CollisionWorld): void {
    // 5 khu vực chức năng chính + 11 ô phố đa dạng có hẻm nhỏ luồn lách
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const cx = BLOCK_CENTERS[col];
        const cz = BLOCK_CENTERS[row];

        if (col === 1 && row === 1) {
          this.buildCentralPlaza(cx, cz, collision);
        } else if (col === 2 && row === 1) {
          this.buildPoliceStation(cx, cz, collision);
        } else if (col === 1 && row === 2) {
          this.buildPayNSprayGarage(cx, cz, collision);
        } else if (col === 2 && row === 2) {
          this.buildParkBlock(cx, cz, collision);
        } else if (col === 0 && row === 1) {
          this.buildFunShop(cx, cz, collision);
        } else if (col === 3 && row === 1) {
          this.buildHelipadZone(cx, cz, collision);
        } else {
          this.buildNeighborhoodBlock(col, row, cx, cz, collision);
        }
      }
    }
  }

  // 1. Quảng trường trung tâm (-26, -26)
  private buildCentralPlaza(cx: number, cz: number, collision: CollisionWorld): void {
    this.zones.push({
      id: 'plaza',
      name: 'Quảng Trường Trung Tâm',
      shortLabel: 'Quảng Trường',
      icon: '🌴',
      color: '#f59e0b',
      x: cx,
      z: cz,
      radius: 17,
    });

    const tileTex = createTileTexture('#fef3c7', '#f59e0b', 16);
    tileTex.repeat.set(8, 8);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.75 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0.075, cz);
    floor.receiveShadow = true;
    this.group.add(floor);

    // Đài phun nước giữa quảng trường
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.6 });
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.2 });

    const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.85, 20), stoneMat);
    basin.position.set(cx, 0.45, cz);
    basin.castShadow = true;
    basin.receiveShadow = true;
    const water = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.7, 0.7, 20), waterMat);
    water.position.set(cx, 0.56, cz);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.9, 2.0, 14), stoneMat);
    pillar.position.set(cx, 1.1, cz);
    this.group.add(basin, water, pillar);

    this.fountainDrops = new THREE.Group();
    const dropGeo = new THREE.SphereGeometry(0.18, 8, 8);
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.4,
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const drop = new THREE.Mesh(dropGeo, dropMat);
      drop.position.set(Math.cos(a) * 1.1, Math.sin(i) * 0.25, Math.sin(a) * 1.1);
      this.fountainDrops.add(drop);
    }
    this.fountainDrops.position.set(cx, 1.8, cz);
    this.group.add(this.fountainDrops);

    collision.addCenterBox(cx, cz, 8.6, 8.6, 2.4, 'prop');

    // Ghế đá & cây cọ 4 góc
    for (const [ox, oz] of [
      [-11, -11],
      [11, -11],
      [-11, 11],
      [11, 11],
    ]) {
      this.addPalmTree(cx + ox, cz + oz, collision);
    }
    this.addBench(cx - 8, cz, 0);
    this.addBench(cx + 8, cz, Math.PI);
    this.addBench(cx, cz - 8, Math.PI / 2);

    // Biển hiệu 3D nổi bật
    this.addSignboard('🌴 QUẢNG TRƯỜNG TRUNG TÂM', '#ff5fa2', '#fff7ed', cx, 4.4, cz - 14, 11, 2.3, 0);
  }

  // 2. Đồn Cảnh Sát (+26, -26)
  private buildPoliceStation(cx: number, cz: number, collision: CollisionWorld): void {
    this.zones.push({
      id: 'police_station',
      name: 'Đồn Cảnh Sát',
      shortLabel: 'Đồn Cảnh Sát',
      icon: '⭐',
      color: '#2563eb',
      x: cx,
      z: cz,
      radius: 17,
    });

    // Tòa nhà chính lùi về phía Bắc để chừa sân đậu xe cảnh sát phía Nam (hướng z = 0)
    const bW = 24;
    const bD = 16;
    const bH = 11;
    const bz = cz - 5;

    const mainMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(bW, bH, bD), mainMat);
    body.position.set(cx, bH / 2, bz);
    body.castShadow = true;
    body.receiveShadow = true;
    this.group.add(body);

    // Dải xanh cảnh sát & mái
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(bW + 0.3, 1.5, bD + 0.3), blueMat);
    stripe.position.set(cx, 3.6, bz);
    this.group.add(stripe);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(10, 0.7, 4), blueMat);
    canopy.position.set(cx, 3.8, bz + bD / 2 + 1.8);
    canopy.castShadow = true;
    this.group.add(canopy);

    // Cửa kính lớn
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(5.5, 3.2, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.2, metalness: 0.3 })
    );
    door.position.set(cx, 1.6, bz + bD / 2 + 0.05);
    this.group.add(door);

    // Dải đèn neon xanh-đỏ trên nóc
    const neonBlue = this.createNeonMaterial(0x38bdf8);
    const neonStrip = new THREE.Mesh(new THREE.BoxGeometry(bW + 0.4, 0.45, bD + 0.4), neonBlue);
    neonStrip.position.set(cx, bH + 0.2, bz);
    this.group.add(neonStrip);

    // Biển hiệu 3D lớn phía trước
    this.addSignboard('⭐ ĐỒN CẢNH SÁT ⭐', '#1d4ed8', '#facc15', cx, 7.6, bz + bD / 2 + 0.35, 13, 2.8, 0);

    collision.addCenterBox(cx, bz, bW, bD, bH, 'building');
    this.mapBuildings.push({ x: cx, z: bz, w: bW, d: bD, color: '#2563eb' });
  }

  // 3. Gara Đổi Màu - Pay 'n' Spray (-26, +26)
  private buildPayNSprayGarage(cx: number, cz: number, collision: CollisionWorld): void {
    this.zones.push({
      id: 'pay_n_spray',
      name: "Gara Đổi Màu (Pay 'n' Spray)",
      shortLabel: 'Gara Đổi Màu',
      icon: '🎨',
      color: '#ec4899',
      x: cx,
      z: cz,
      radius: 17,
    });

    // Thiết kế gara mở cửa phía Bắc (hướng ra đường z = 0) để lái xe thẳng vào vùng phát sáng!
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.65 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xec4899, roughness: 0.45 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x312e81, roughness: 0.7 });

    const gCenterZ = cz + 2; // +28
    const bayWidth = 14;
    const bayDepth = 16;
    const bayHeight = 6.2;

    // Tường trái, tường phải, tường sau (chừa lối vào rộng phía trước!)
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(2.2, bayHeight, bayDepth), wallMat);
    leftWall.position.set(cx - bayWidth / 2 - 1.1, bayHeight / 2, gCenterZ);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(2.2, bayHeight, bayDepth), wallMat);
    rightWall.position.set(cx + bayWidth / 2 + 1.1, bayHeight / 2, gCenterZ);
    rightWall.castShadow = true;
    rightWall.receiveShadow = true;

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(bayWidth + 4.4, bayHeight, 2.2), wallMat);
    backWall.position.set(cx, bayHeight / 2, gCenterZ + bayDepth / 2 + 1.1);
    backWall.castShadow = true;
    backWall.receiveShadow = true;

    const roof = new THREE.Mesh(new THREE.BoxGeometry(bayWidth + 5.2, 0.9, bayDepth + 3.4), roofMat);
    roof.position.set(cx, bayHeight + 0.45, gCenterZ + 0.6);
    roof.castShadow = true;

    const neonTrim = new THREE.Mesh(
      new THREE.BoxGeometry(bayWidth + 5.4, 0.55, bayDepth + 3.6),
      this.createNeonMaterial(0xff3ea5)
    );
    neonTrim.position.set(cx, bayHeight + 1.0, gCenterZ + 0.6);

    const archBar = new THREE.Mesh(new THREE.BoxGeometry(bayWidth + 4.4, 1.1, 1.2), trimMat);
    archBar.position.set(cx, bayHeight - 0.5, gCenterZ - bayDepth / 2);

    this.group.add(leftWall, rightWall, backWall, roof, neonTrim, archBar);

    // Collider chỉ cho 3 bức tường (bên trong gara hoàn toàn rỗng để lái xe vào!)
    collision.addCenterBox(cx - bayWidth / 2 - 1.1, gCenterZ, 2.2, bayDepth, bayHeight, 'building');
    collision.addCenterBox(cx + bayWidth / 2 + 1.1, gCenterZ, 2.2, bayDepth, bayHeight, 'building');
    collision.addCenterBox(cx, gCenterZ + bayDepth / 2 + 1.1, bayWidth + 4.4, 2.2, bayHeight, 'building');

    this.mapBuildings.push({ x: cx, z: gCenterZ, w: bayWidth + 4, d: bayDepth + 2, color: '#ec4899' });

    // Vùng phát sáng trên sàn để đổi màu & xóa sao truy nã
    this.payNSprayPadCenter.set(cx, 0, gCenterZ - 1.5);
    const padFloor = new THREE.Mesh(
      new THREE.CircleGeometry(this.payNSprayPadRadius, 32),
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.32,
      })
    );
    padFloor.rotation.x = -Math.PI / 2;
    padFloor.position.set(this.payNSprayPadCenter.x, 0.09, this.payNSprayPadCenter.z);
    this.group.add(padFloor);

    this.payNSprayRing = new THREE.Mesh(
      new THREE.RingGeometry(this.payNSprayPadRadius - 0.55, this.payNSprayPadRadius, 32),
      new THREE.MeshBasicMaterial({
        color: 0xff3ea5,
        side: THREE.DoubleSide,
      })
    );
    this.payNSprayRing.rotation.x = -Math.PI / 2;
    this.payNSprayRing.position.set(this.payNSprayPadCenter.x, 0.11, this.payNSprayPadCenter.z);
    this.group.add(this.payNSprayRing);

    // Biển hiệu 3D phía trên cửa gara (quay ra hướng Bắc -Z để nhìn từ đường z = 0)
    this.addSignboard("🎨 GARA ĐỔI MÀU - PAY 'N' SPRAY", '#ec4899', '#fef08a', cx, 8.6, gCenterZ - bayDepth / 2 - 0.4, 15, 2.6, Math.PI);
  }

  // 4. Công viên & đường mòn luồn lách (+26, +26)
  private buildParkBlock(cx: number, cz: number, collision: CollisionWorld): void {
    this.zones.push({
      id: 'park',
      name: 'Công Viên & Hẻm Xanh',
      shortLabel: 'Công Viên',
      icon: '🌳',
      color: '#22c55e',
      x: cx,
      z: cz,
      radius: 17,
    });

    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.92 })
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.set(cx, 0.075, cz);
    grass.receiveShadow = true;
    this.group.add(grass);

    // Đường đi bộ chữ thập trong công viên
    const pathMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.85 });
    const path1 = new THREE.Mesh(new THREE.PlaneGeometry(34, 4.2), pathMat);
    path1.rotation.x = -Math.PI / 2;
    path1.position.set(cx, 0.085, cz);
    const path2 = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 34), pathMat);
    path2.rotation.x = -Math.PI / 2;
    path2.position.set(cx, 0.086, cz);
    this.group.add(path1, path2);

    // Chòi nghỉ giữa công viên (có thể chạy xuyên qua cột để trốn cảnh sát!)
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(4.2, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7 })
    );
    roof.position.set(cx, 4.3, cz);
    roof.castShadow = true;
    this.group.add(roof);

    const postGeo = new THREE.CylinderGeometry(0.18, 0.18, 3.3, 8);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, roughness: 0.7 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(cx + Math.cos(a) * 3.1, 1.65, cz + Math.sin(a) * 3.1);
      post.castShadow = true;
      this.group.add(post);
    }

    // Cây cọ, bụi cây và ghế đá
    for (const [ox, oz] of [
      [-11, -11],
      [11, -11],
      [-11, 11],
      [11, 11],
      [-12, 4],
      [12, -4],
    ]) {
      this.addPalmTree(cx + ox, cz + oz, collision);
    }
    for (const [ox, oz] of [
      [-6, -9],
      [6, -9],
      [-6, 9],
      [6, 9],
      [-9, -5],
      [9, 5],
    ]) {
      this.addBush(cx + ox, cz + oz);
    }
    this.addBench(cx - 6, cz - 3.2, 0);
    this.addBench(cx + 6, cz + 3.2, Math.PI);

    this.addSignboard('🌳 CÔNG VIÊN XANH', '#16a34a', '#ffffff', cx, 4.1, cz - 14.5, 9.5, 2.0, Math.PI);
  }

  // 5. Cửa hàng đồ vui - Fun Shop (-78, -26)
  private buildFunShop(cx: number, cz: number, collision: CollisionWorld): void {
    this.zones.push({
      id: 'fun_shop',
      name: 'Cửa Hàng Đồ Vui (Fun Shop)',
      shortLabel: 'Đồ Vui',
      icon: '🎁',
      color: '#a855f7',
      x: cx,
      z: cz,
      radius: 17,
    });

    const bW = 22;
    const bD = 15;
    const bH = 9;
    const bz = cz - 5;

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xff7eb6, roughness: 0.55 });
    const shop = new THREE.Mesh(new THREE.BoxGeometry(bW, bH, bD), wallMat);
    shop.position.set(cx, bH / 2, bz);
    shop.castShadow = true;
    shop.receiveShadow = true;
    this.group.add(shop);

    // Mái hiên sọc vàng vui mắt
    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(bW - 2, 0.7, 3.8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 })
    );
    awning.position.set(cx, 3.6, bz + bD / 2 + 1.6);
    awning.rotation.x = 0.2;
    awning.castShadow = true;
    this.group.add(awning);

    // Viền neon
    const neon = new THREE.Mesh(
      new THREE.BoxGeometry(bW + 0.4, 0.5, bD + 0.4),
      this.createNeonMaterial(0x00f5d4)
    );
    neon.position.set(cx, bH + 0.2, bz);
    this.group.add(neon);

    // Vòng phát sáng mua đồ trước cửa hàng
    this.funShopTriggerPoint.set(cx, 0, bz + bD / 2 + 5.2);
    this.funShopRing = new THREE.Mesh(
      new THREE.RingGeometry(1.9, 2.4, 28),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
    );
    this.funShopRing.rotation.x = -Math.PI / 2;
    this.funShopRing.position.set(this.funShopTriggerPoint.x, 0.1, this.funShopTriggerPoint.z);
    this.group.add(this.funShopRing);

    this.addSignboard('🎁 CỬA HÀNG ĐỒ VUI', '#a855f7', '#fef08a', cx, 6.8, bz + bD / 2 + 0.35, 13, 2.6, 0);

    collision.addCenterBox(cx, bz, bW, bD, bH, 'building');
    this.mapBuildings.push({ x: cx, z: bz, w: bW, d: bD, color: '#a855f7' });
  }

  // 6. Sân Đáp Trực Thăng (+78, -26) ngay cạnh Đồn Cảnh Sát
  private buildHelipadZone(cx: number, cz: number, collision: CollisionWorld): void {
    this.helipadCenter.set(cx, 0, cz);
    this.zones.push({
      id: 'helipad',
      name: 'Sân Đáp Trực Thăng',
      shortLabel: 'Trực Thăng',
      icon: '🚁',
      color: '#0ea5e9',
      x: cx,
      z: cz,
      radius: 17,
    });

    const tarmac = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
    );
    tarmac.rotation.x = -Math.PI / 2;
    tarmac.position.set(cx, 0.08, cz);
    tarmac.receiveShadow = true;
    this.group.add(tarmac);

    // Vòng tròn chữ H lớn trên mặt sân đáp
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 512, 512);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.arc(256, 256, 224, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.font = '900 280px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', 256, 266);

    const hTex = new THREE.CanvasTexture(canvas);
    hTex.colorSpace = THREE.SRGBColorSpace;
    const hPad = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshBasicMaterial({ map: hTex, transparent: true })
    );
    hPad.rotation.x = -Math.PI / 2;
    hPad.position.set(cx, 0.1, cz);
    this.group.add(hPad);

    // Đèn góc sân đáp phát sáng buổi tối
    const beaconMat = this.createNeonMaterial(0x00f5d4);
    for (const [ox, oz] of [
      [-12, -12],
      [12, -12],
      [-12, 12],
      [12, 12],
    ]) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.38, 0.7, 10), beaconMat);
      cone.position.set(cx + ox, 0.4, cz + oz);
      this.group.add(cone);
    }

    this.addPalmTree(cx + 13, cz - 13, collision);
    this.addSignboard('🚁 SÂN ĐÁP TRỰC THĂNG', '#0284c7', '#fef08a', cx, 4.2, cz - 14.8, 12, 2.3, 0);
  }

  // Các ô phố dân cư & cửa hiệu kiểu Vice City có xen kẽ hẻm nhỏ 4.5m để chạy bộ luồn lách
  private buildNeighborhoodBlock(
    col: number,
    row: number,
    cx: number,
    cz: number,
    collision: CollisionWorld
  ): void {
    const pastelColors = [0xff8fab, 0x72efdd, 0xfde047, 0x93c5fd, 0xfdba74, 0xc4b5fd, 0x86efac, 0xfca5a5];
    const neonColors = [0xff3ea5, 0x00f5d4, 0xfacc15, 0x38bdf8, 0xa855f7];

    const seed = col * 7 + row * 13;
    const hasAlley = (col + row) % 2 === 0; // Tạo hẻm nhỏ chạy xuyên giữa 2 tòa nhà ở nhiều ô phố

    if (hasAlley) {
      // Hai tòa nhà song song chừa con hẻm rộng ~5m ở giữa
      const horizontalSplit = seed % 2 === 0;
      for (const side of [-1, 1]) {
        const w = horizontalSplit ? 25 : 11.5;
        const d = horizontalSplit ? 11.5 : 25;
        const bx = horizontalSplit ? cx : cx + side * 8.5;
        const bz = horizontalSplit ? cz + side * 8.5 : cz;
        const h = 8 + ((seed + (side > 0 ? 5 : 2)) % 10);
        const colorHex = pastelColors[(seed + (side > 0 ? 3 : 0)) % pastelColors.length];
        const neonHex = neonColors[(seed + (side > 0 ? 2 : 1)) % neonColors.length];
        this.addViceBuilding(bx, bz, w, d, h, colorHex, neonHex, collision);
      }
    } else {
      // 1 tòa nhà lớn + sân góc có cây cọ
      const w = 22;
      const d = 20;
      const h = 10 + (seed % 12);
      const colorHex = pastelColors[seed % pastelColors.length];
      const neonHex = neonColors[seed % neonColors.length];
      this.addViceBuilding(cx - 2, cz - 2, w, d, h, colorHex, neonHex, collision);
      this.addPalmTree(cx + 12, cz + 12, collision);
      this.addBush(cx + 12, cz + 7);
    }
  }

  private addViceBuilding(
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    colorHex: number,
    neonHex: number,
    collision: CollisionWorld
  ): void {
    const winTex = createBuildingWindowTexture(colorHex);
    winTex.repeat.set(Math.max(1, Math.round(w / 7)), Math.max(1, Math.round(h / 5)));
    const wallMat = new THREE.MeshStandardMaterial({ map: winTex, roughness: 0.7 });
    const roofMat = this.flat(0xe2e8f0, 0.85);

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
      wallMat,
      wallMat,
      roofMat,
      roofMat,
      wallMat,
      wallMat,
    ]);
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    // Dải đèn neon quanh mái nhà kiểu Vice City
    const neonBand = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.42, d + 0.3), this.createNeonMaterial(neonHex));
    neonBand.position.set(x, h - 0.35, z);
    this.group.add(neonBand);

    collision.addCenterBox(x, z, w, d, h, 'building');
    this.mapBuildings.push({
      x,
      z,
      w,
      d,
      color: `#${colorHex.toString(16).padStart(6, '0')}`,
    });
  }

  private buildStreetProps(collision: CollisionWorld): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.4 });
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 6.2, 8);
    const bulbGeo = new THREE.SphereGeometry(0.32, 10, 10);

    // Cột đèn đường ở các góc ngã tư chính
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfde047,
      emissiveIntensity: 0.15,
    });
    this.lampMaterials.push(lampMat);

    for (const rx of [-52, 0, 52]) {
      for (const rz of [-52, 0, 52]) {
        const lx = rx + ROAD_WIDTH / 2 + 1.5;
        const lz = rz + ROAD_WIDTH / 2 + 1.5;
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.set(lx, 3.1, lz);
        pole.castShadow = true;
        const bulb = new THREE.Mesh(bulbGeo, lampMat);
        bulb.position.set(lx, 6.3, lz);
        this.group.add(pole, bulb);

        // Chỉ gắn PointLight thực cho 4 ngã tư trung tâm để giữ FPS siêu mượt
        if (Math.abs(rx) <= 52 && Math.abs(rz) <= 52 && (rx === 0 || rz === 0)) {
          const light = new THREE.PointLight(0xffdd88, 0, 34, 1.6);
          light.position.set(lx, 6.0, lz);
          this.group.add(light);
          this.lampLights.push(light);
        }
      }
    }

    // Hàng cây cọ dọc đại lộ bờ biển phía ngoài cùng
    for (let p = -105; p <= 105; p += 26) {
      this.addPalmTree(p, -115.5, collision);
      this.addPalmTree(p, 115.5, collision);
      this.addPalmTree(-115.5, p, collision);
      this.addPalmTree(115.5, p, collision);
    }
  }

  private buildSeasideBorder(collision: CollisionWorld): void {
    // Hàng rào bờ biển màu pastel bao quanh bản đồ 240x240m để không bao giờ rơi khỏi đảo
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.4 });
    const len = WORLD_HALF_SIZE * 2;
    const edge = WORLD_HALF_SIZE - 0.8;

    const borders: [number, number, number, number][] = [
      [0, -edge, len, 1.4],
      [0, edge, len, 1.4],
      [-edge, 0, 1.4, len],
      [edge, 0, 1.4, len],
    ];

    for (const [x, z, w, d] of borders) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 1.2, d), wallMat);
      wall.position.set(x, 0.6, z);
      wall.receiveShadow = true;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), railMat);
      topRail.position.set(x, 1.32, z);
      this.group.add(wall, topRail);
      collision.addCenterBox(x, z, w, d, 3, 'boundary');
    }
  }

  private addPalmTree(x: number, z: number, collision: CollisionWorld): void {
    const tree = new THREE.Group();
    const trunkMat = this.flat(0x92400e, 0.9);
    const leafMat = this.flat(0x22c55e, 0.7);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.36, 5.2, 7), trunkMat);
    trunk.position.y = 2.6;
    trunk.rotation.z = 0.06;
    trunk.castShadow = true;
    tree.add(trunk);

    const frondGeo = new THREE.ConeGeometry(0.65, 3.0, 5);
    frondGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const frond = new THREE.Mesh(frondGeo, leafMat);
      frond.position.set(Math.cos(angle) * 1.1 + 0.15, 5.05, Math.sin(angle) * 1.1);
      frond.rotation.y = -angle + Math.PI / 2;
      frond.rotation.x = 0.35;
      frond.castShadow = true;
      tree.add(frond);
    }

    tree.position.set(x, 0, z);
    this.group.add(tree);
    collision.addCenterBox(x, z, 0.85, 0.85, 5.2, 'prop');
  }

  private addBush(x: number, z: number): void {
    const mat = this.flat(0x16a34a, 0.85);
    const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 1), mat);
    bush.position.set(x, 0.75, z);
    bush.scale.set(1.2, 0.85, 1.2);
    bush.castShadow = true;
    this.group.add(bush);
  }

  private addBench(x: number, z: number, rotY: number): void {
    const bench = new THREE.Group();
    const wood = this.flat(0xb45309, 0.8);
    const leg = this.flat(0x334155, 0.6);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 0.7), wood);
    seat.position.y = 0.55;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 0.14), wood);
    back.position.set(0, 0.88, -0.28);
    const l1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.55, 0.6), leg);
    l1.position.set(-0.95, 0.27, 0);
    const l2 = l1.clone();
    l2.position.x = 0.95;
    bench.add(seat, back, l1, l2);
    bench.position.set(x, 0.08, z);
    bench.rotation.y = rotY;
    this.group.add(bench);
  }

  private addSignboard(
    text: string,
    bgColor: string,
    textColor: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    rotY: number
  ): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 220;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

    ctx.fillStyle = textColor;
    ctx.font = 'bold 64px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Tên dài thì thu chữ lại cho nằm gọn trong viền biển hiệu
    const textWidth = ctx.measureText(text).width;
    if (textWidth > 920) ctx.font = `bold ${Math.floor((64 * 920) / textWidth)}px "Segoe UI", sans-serif`;
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;

    const boardMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(bgColor),
      emissiveMap: tex,
      emissiveIntensity: 0.35,
      roughness: 0.4,
    });
    this.nightMaterials.push(boardMat);

    const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.32), boardMat);
    board.position.set(x, y, z);
    board.rotation.y = rotY;
    board.castShadow = true;
    this.group.add(board);
  }

  /** Vật liệu một màu dùng chung, để mọi cây, ghế, mái nhà cùng màu gộp được vào một lệnh vẽ. */
  private flat(color: number, roughness: number): THREE.MeshStandardMaterial {
    const key = `${color}:${roughness}`;
    let mat = this.flatMaterials.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color, roughness });
      this.flatMaterials.set(key, mat);
    }
    return mat;
  }

  private createNeonMaterial(hex: number): THREE.MeshStandardMaterial {
    const cached = this.neonMaterials.get(hex);
    if (cached) return cached;
    const mat = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 0.25,
      roughness: 0.3,
    });
    this.nightMaterials.push(mat);
    this.neonMaterials.set(hex, mat);
    return mat;
  }
}

const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();

function createTileTexture(bg: string, line: string, tileSize: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  for (let i = 0; i <= 256; i += tileSize) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBuildingWindowTexture(baseHex: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = `#${baseHex.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, 256, 256);

  // Vẽ các ô cửa sổ sáng đẹp
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const wx = 18 + col * 60;
      const wy = 18 + row * 60;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(wx - 3, wy - 3, 40, 42);
      ctx.fillStyle = (row + col) % 3 === 0 ? '#fef08a' : '#bae6fd';
      ctx.fillRect(wx, wy, 34, 36);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
