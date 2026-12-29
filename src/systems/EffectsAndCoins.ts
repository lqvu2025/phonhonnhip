import * as THREE from 'three';

interface CoinEntity {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  value: number;
  age: number;
}

interface FloatingLabel {
  sprite: THREE.Sprite;
  velY: number;
  life: number;
  maxLife: number;
}

interface StarBurst {
  group: THREE.Group;
  particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }>;
  life: number;
  maxLife: number;
}

/**
 * Quản lý tiền xu vàng rơi xoay tròn trên đất, hiệu ứng ngôi sao hoạt hình (không máu me)
 * và chữ nổi hài hước ("BỐP!", "+10 XU", "ĐỔI MÀU!").
 */
export class EffectsAndCoins {
  private scene: THREE.Scene;
  private coins: CoinEntity[] = [];
  private labels: FloatingLabel[] = [];
  private bursts: StarBurst[] = [];

  private coinGeo: THREE.CylinderGeometry;
  private coinMat: THREE.MeshStandardMaterial;
  private starGeo: THREE.OctahedronGeometry;
  private starMat: THREE.MeshBasicMaterial;
  private burstMats = new Map<number, THREE.MeshBasicMaterial>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.07, 16);
    this.coinGeo.rotateZ(Math.PI / 2);
    this.coinMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.45,
      metalness: 0.7,
      roughness: 0.22,
    });
    this.starGeo = new THREE.OctahedronGeometry(0.14, 0);
    this.starMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  }

  public spawnCoins(origin: THREE.Vector3, count: number, valueEach = 5): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.coinGeo, this.coinMat);
      mesh.castShadow = true;
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.6;
      const speed = 2.0 + Math.random() * 2.2;
      const pos = new THREE.Vector3(origin.x, origin.y + 0.9, origin.z);
      const vel = new THREE.Vector3(Math.cos(angle) * speed, 4.2 + Math.random() * 2.0, Math.sin(angle) * speed);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      this.coins.push({ mesh, pos, vel, value: valueEach, age: 0 });
    }
  }

  public spawnComicBurst(origin: THREE.Vector3, colorHex = 0xfef08a, count = 7): void {
    const group = new THREE.Group();
    let mat = colorHex === 0xfef08a ? this.starMat : this.burstMats.get(colorHex);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: colorHex });
      this.burstMats.set(colorHex, mat);
    }
    const particles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];

    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.starGeo, mat);
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const sp = 2.2 + Math.random() * 2.8;
      m.position.copy(origin);
      group.add(m);
      particles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * sp, 2.5 + Math.random() * 2.6, Math.sin(a) * sp),
      });
    }

    this.scene.add(group);
    this.bursts.push({ group, particles, life: 0.58, maxLife: 0.58 });
  }

  public spawnFloatingText(pos: THREE.Vector3, text: string, bgColor = '#ff5fa2'): void {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bgColor;
    ctx.roundRect(10, 14, 340, 68, 22);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Chữ dài thì thu nhỏ cho vừa khung thay vì tràn ra ngoài
    const width = ctx.measureText(text).width;
    if (width > 316) ctx.font = `900 ${Math.floor((40 * 316) / width)}px "Segoe UI", sans-serif`;
    ctx.fillText(text, 180, 50);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(2.1, 0.56, 1);
    this.scene.add(sprite);

    this.labels.push({ sprite, velY: 1.9, life: 0.95, maxLife: 0.95 });
  }

  /**
   * Tạo vòng 3 ngôi sao xoay tròn trên đầu nhân vật khi bị đấm trúng (100% thân thiện trẻ em)
   */
  private static haloMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  private static haloGeo = new THREE.OctahedronGeometry(0.11, 0);

  public static createDizzyHalo(): THREE.Group {
    const halo = new THREE.Group();
    const mat = EffectsAndCoins.haloMat;
    const geo = EffectsAndCoins.haloGeo;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const star = new THREE.Mesh(geo, mat);
      star.position.set(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
      halo.add(star);
    }
    halo.position.y = 2.02;
    halo.visible = false;
    return halo;
  }

  /** Dọn mọi hiệu ứng đang có. */
  public clear(): void {
    for (const c of this.coins) this.scene.remove(c.mesh);
    for (const b of this.bursts) this.scene.remove(b.group);
    for (const l of this.labels) {
      this.scene.remove(l.sprite);
      l.sprite.material.map?.dispose();
      l.sprite.material.dispose();
    }
    this.coins = [];
    this.bursts = [];
    this.labels = [];
  }

  public update(dt: number, playerPos: THREE.Vector3, onCoinCollected: (value: number) => void): void {
    const safeDt = Math.min(dt, 0.05);

    // 1. Tiền xu xoay tròn & tự hút về người chơi khi tới gần
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.age += safeDt;

      // Rơi nảy trên mặt đất
      if (c.pos.y > 0.42 || c.vel.y > 0) {
        c.vel.y -= 15 * safeDt;
        c.pos.addScaledVector(c.vel, safeDt);
        if (c.pos.y <= 0.42) {
          c.pos.y = 0.42;
          c.vel.y = Math.abs(c.vel.y) > 1.8 ? -c.vel.y * 0.35 : 0;
          c.vel.x *= 0.55;
          c.vel.z *= 0.55;
        }
      } else {
        c.pos.y = 0.42 + Math.sin(c.age * 5) * 0.08;
      }

      c.mesh.rotation.y += safeDt * 4.5;

      // Hút tiền xu vào người chơi (cả khi đi bộ lẫn đang lái xe)
      const dx = playerPos.x - c.pos.x;
      const dz = playerPos.z - c.pos.z;
      const distSq = dx * dx + dz * dz;
      if (c.age > 0.22 && distSq < 4.5 * 4.5) {
        const dist = Math.sqrt(distSq) || 0.01;
        if (dist < 1.35) {
          this.scene.remove(c.mesh);
          this.coins.splice(i, 1);
          onCoinCollected(c.value);
          continue;
        }
        const pull = 12 * safeDt;
        c.pos.x += (dx / dist) * pull;
        c.pos.z += (dz / dist) * pull;
      }

      c.mesh.position.copy(c.pos);

      // Xóa xu quá cũ để giữ nhẹ bộ nhớ
      if (c.age > 35) {
        this.scene.remove(c.mesh);
        this.coins.splice(i, 1);
      }
    }

    // 2. Chữ nổi hài hước
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i];
      l.life -= safeDt;
      l.sprite.position.y += l.velY * safeDt;
      (l.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, l.life / l.maxLife);
      if (l.life <= 0) {
        this.scene.remove(l.sprite);
        l.sprite.material.map?.dispose();
        l.sprite.material.dispose();
        this.labels.splice(i, 1);
      }
    }

    // 3. Hạt ngôi sao văng ra khi va chạm / xịt sơn
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life -= safeDt;
      const ratio = Math.max(0, b.life / b.maxLife);
      for (const p of b.particles) {
        p.vel.y -= 10 * safeDt;
        p.mesh.position.addScaledVector(p.vel, safeDt);
        p.mesh.rotation.x += safeDt * 8;
        p.mesh.rotation.y += safeDt * 9;
        p.mesh.scale.setScalar(ratio);
      }
      if (b.life <= 0) {
        this.scene.remove(b.group);
        this.bursts.splice(i, 1);
      }
    }
  }
}
