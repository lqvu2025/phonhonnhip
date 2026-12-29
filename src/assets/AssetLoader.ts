import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MODEL_SLOTS, type AnimState, type ModelSlotConfig, type ModelSlotKey } from '../types';
import { createFallbackModel } from './FallbackMeshes';
import { mergeSkinnedMeshes, mergeStaticMeshes } from '../render/mergeMeshes';

/** Cụm cánh quạt gốc của trực thăng, phải giữ riêng để quay được. */
export const ROTOR_ROOT = /^(main|tail)_rotor/i;
/** Bộ phận xe không bao giờ bị sơn màu. */
export const NO_PAINT = /wheel|tire|tyre|glass|window|windshield|light|lamp|chrome|interior|black|dark|rubber|plate|rotor|blade/i;

export interface LoadedAssetTemplate {
  config: ModelSlotConfig;
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  isFallback: boolean;
  normalizedSize: THREE.Vector3;
  animationNames: string[];
  mappedAnimations: Partial<Record<AnimState, string>>;
}

export interface AssetInstance {
  root: THREE.Group;
  motionRoot: THREE.Group;
  config: ModelSlotConfig;
  isFallback: boolean;
  animator: CharacterAnimator | null;
}

const ANIM_PATTERNS: Record<AnimState, RegExp> = {
  idle: /^idle$|idle|stand|breath|wait|rest|pose/i,
  walk: /^walk$|walk|stroll|move|step|patrol/i,
  run: /^sprint$|^run$|^jog$|sprint|run|jog|dash|fast/i,
  attack: /punch|attack|kick|fight|swing|jab|hit_action|strike|^interact$/i,
  hit: /fall|hit|hurt|knock|death|die|stagger|react|damage|^roll$|^kneel$/i,
};

/**
 * Bộ điều khiển hoạt ảnh: tự động dùng AnimationMixer nếu model GLB có xương/clip phù hợp,
 * đồng thời áp dụng chuyển động giả lập mượt mà (procedural bobbing/swaying/attack/hit) làm dự phòng.
 */
export class CharacterAnimator {
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<AnimState, THREE.AnimationAction>> = {};
  private currentState: AnimState = 'idle';
  private motionRoot: THREE.Group;
  private phase = Math.random() * Math.PI * 2;
  private actionTimer = 0;
  private hasClipForState: Partial<Record<AnimState, boolean>> = {};
  private skipped = 0;

  constructor(motionRoot: THREE.Group, animations: THREE.AnimationClip[]) {
    this.motionRoot = motionRoot;

    if (animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(motionRoot);
      const mapped = mapAnimationClips(animations);

      for (const state of Object.keys(mapped) as AnimState[]) {
        const clip = mapped[state];
        if (clip) {
          const action = this.mixer.clipAction(clip);
          if (state === 'attack' || state === 'hit') {
            action.setLoop(THREE.LoopOnce, 1);
            // Giữ tư thế cuối, nếu không nhân vật bật về dáng chữ T khi clip hết trước lúc đổi trạng thái
            action.clampWhenFinished = true;
          }
          this.actions[state] = action;
          this.hasClipForState[state] = true;
        }
      }

      const initial = this.actions.idle ?? this.actions.walk ?? Object.values(this.actions)[0];
      if (initial) {
        initial.play();
      }
    }
  }

  public setState(state: AnimState): void {
    if (this.currentState === state && state !== 'attack' && state !== 'hit') return;

    const prevAction = this.actions[this.currentState];
    const nextAction = this.actions[state];

    this.currentState = state;
    if (state === 'attack' || state === 'hit') {
      this.actionTimer = 0;
    }

    if (nextAction) {
      nextAction.reset();
      nextAction.enabled = true;
      nextAction.setEffectiveWeight(1);
      if (prevAction && prevAction !== nextAction) {
        prevAction.crossFadeTo(nextAction, 0.16, false);
      }
      nextAction.play();
    }
  }

  public getState(): AnimState {
    return this.currentState;
  }

  /** Người ở xa thì cập nhật xương thưa hơn: dưới 30 m mỗi khung, dưới 60 m khoảng 20 lần/giây, xa hơn khoảng 8 lần/giây. */
  public updateLod(dt: number, speedRatio: number, distSq: number): void {
    this.skipped += dt;
    const interval = distSq < 900 ? 0 : distSq < 3600 ? 0.05 : 0.12;
    if (this.skipped < interval) return;
    const step = this.skipped;
    this.skipped = 0;
    this.update(step, speedRatio);
  }

  public update(dt: number, speedRatio = 0): void {
    const safeDt = Math.min(dt, 0.2);
    // Hệ số nội suy quy về 60 khung/giây, để máy 30 hay 144 Hz đều mượt như nhau
    const ease = 1 - Math.pow(0.65, safeDt * 60);

    if (this.mixer) {
      this.mixer.update(safeDt);
    }

    this.phase += safeDt * (this.currentState === 'run' ? 12 : this.currentState === 'walk' ? 8 : 2.6);
    this.actionTimer += safeDt;

    const hasNative = Boolean(this.hasClipForState[this.currentState]);

    // Reset mềm trước khi áp dụng procedural offset
    let posY = 0;
    let posZ = 0;
    let rotX = 0;
    let rotY = 0;
    let rotZ = 0;
    let scaleY = 1;

    if (!hasNative) {
      switch (this.currentState) {
        case 'idle': {
          scaleY = 1 + Math.sin(this.phase) * 0.015;
          break;
        }
        case 'walk': {
          const amp = Math.max(0.45, Math.min(1, speedRatio || 0.7));
          posY = Math.abs(Math.sin(this.phase)) * 0.09 * amp;
          rotZ = Math.sin(this.phase) * 0.07 * amp;
          rotX = 0.05 * amp;
          break;
        }
        case 'run': {
          posY = Math.abs(Math.sin(this.phase)) * 0.15;
          rotZ = Math.sin(this.phase) * 0.11;
          rotX = 0.14;
          break;
        }
        case 'attack': {
          const t = Math.min(this.actionTimer / 0.34, 1);
          const punchCurve = Math.sin(t * Math.PI);
          posZ = punchCurve * 0.32;
          rotX = punchCurve * 0.28;
          rotY = -punchCurve * 0.55;
          scaleY = 1 + punchCurve * 0.06;
          break;
        }
        case 'hit': {
          const t = Math.min(this.actionTimer / 0.55, 1);
          const knock = Math.sin(t * Math.PI);
          posY = knock * 0.35;
          posZ = -knock * 0.28;
          rotX = -knock * 0.75;
          rotZ = Math.sin(t * Math.PI * 3) * 0.25;
          break;
        }
      }
    } else if (this.currentState === 'attack') {
      // Thêm chút độ nảy vui nhộn khi đấm kể cả khi có animation xương
      const t = Math.min(this.actionTimer / 0.34, 1);
      posZ = Math.sin(t * Math.PI) * 0.18;
    }

    this.motionRoot.position.y = THREE.MathUtils.lerp(this.motionRoot.position.y, posY, ease);
    this.motionRoot.position.z = THREE.MathUtils.lerp(this.motionRoot.position.z, posZ, ease);
    this.motionRoot.rotation.x = THREE.MathUtils.lerp(this.motionRoot.rotation.x, rotX, ease);
    this.motionRoot.rotation.y = THREE.MathUtils.lerp(this.motionRoot.rotation.y, rotY, ease);
    this.motionRoot.rotation.z = THREE.MathUtils.lerp(this.motionRoot.rotation.z, rotZ, ease);
    this.motionRoot.scale.y = THREE.MathUtils.lerp(this.motionRoot.scale.y, scaleY, ease);
  }
}

export function mapAnimationClips(clips: THREE.AnimationClip[]): Partial<Record<AnimState, THREE.AnimationClip>> {
  const result: Partial<Record<AnimState, THREE.AnimationClip>> = {};
  for (const state of Object.keys(ANIM_PATTERNS) as AnimState[]) {
    const pattern = ANIM_PATTERNS[state];
    const match = clips.find((c) => pattern.test(c.name));
    if (match) {
      result[state] = match;
    }
  }
  // Nếu model có animation nhưng không khớp từ khóa nào, gán clip đầu cho walk/idle nếu có tên chung chung
  if (!result.idle && clips.length > 0) {
    result.idle = clips[0];
  }
  if (!result.walk && clips.length > 1) {
    result.walk = clips[1];
  } else if (!result.walk && result.idle) {
    // Chỉ dùng idle làm fallback khi không có clip đi bộ riêng -> để procedural bổ sung nếu chỉ có 1 clip đứng yên
  }
  if (!result.run && result.walk) {
    result.run = result.walk;
  }
  return result;
}

/**
 * Đổi vật liệu "vật lý" (kính khúc xạ, sơn phủ bóng) của model tải về sang loại chuẩn.
 * Chỉ một tấm kính khúc xạ trong khung hình cũng bắt Three.js vẽ lại cả cảnh thêm một lần.
 */
function simplifyMaterial(src: THREE.Material, cache: Map<THREE.Material, THREE.Material>): THREE.Material {
  if (!(src instanceof THREE.MeshPhysicalMaterial)) return src;
  const done = cache.get(src);
  if (done) return done;
  const mat = new THREE.MeshStandardMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(mat, src);
  if (src.transmission > 0) {
    mat.transparent = true;
    mat.opacity = 0.65;
    mat.color.multiplyScalar(0.3); // kính sẫm màu, nếu không ô cửa trông như lỗ thủng
    mat.depthWrite = false;
  }
  cache.set(src, mat);
  return mat;
}

/**
 * Chuẩn hóa bất kỳ model 3D nào (từ Sketchfab .glb hoặc fallback) bằng Box3:
 * - Nhân vật: chiều cao chuẩn 1.75 đơn vị
 * - Ô tô: chiều dài chuẩn 4.2 đơn vị (tự động xoay 90 độ nếu xe nằm ngang theo trục X)
 * - Đưa chân / bánh xe chạm đúng mặt đất y = 0, tâm (x, z) = (0, 0)
 * - Chuẩn hóa hướng mặt về +Z
 */
function normalizeModelScene(
  rawScene: THREE.Object3D,
  config: ModelSlotConfig
): { wrapper: THREE.Group; size: THREE.Vector3 } {
  const wrapper = new THREE.Group();
  wrapper.name = `normalized_${config.key}`;

  // Đảm bảo bóng đổ, tóc alpha và vật liệu rõ nét trên mọi GPU
  const simplified = new Map<THREE.Material, THREE.Material>();
  rawScene.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (!Array.isArray(child.material)) child.material = simplifyMaterial(child.material, simplified);
      child.castShadow = true;
      child.receiveShadow = true;
      if (child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            const matName = (mat.name || '').toLowerCase();
            if (matName.includes('opacity') || matName.includes('hair')) {
              mat.alphaTest = 0.35;
              mat.side = THREE.DoubleSide;
              mat.roughness = 0.55;
            }
            // Tránh model quá tối khi không dùng HDRI envMap nặng
            if (mat.metalness > 0.75) mat.metalness = 0.45;
            if (mat.roughness < 0.2) mat.roughness = 0.25;
            mat.needsUpdate = true;
          }
        }
      }
    }
  });

  if (config.category === 'vehicle') {
    mergeStaticMeshes(
      rawScene,
      (o) => ROTOR_ROOT.test(o.name),
      (m) => (NO_PAINT.test(m.name) ? 'wheel_merged' : 'body_merged')
    );
    rawScene.traverse((o) => {
      if (ROTOR_ROOT.test(o.name)) mergeStaticMeshes(o);
    });
  } else {
    mergeSkinnedMeshes(rawScene);
  }

  // 1. Đo Box3 ban đầu
  rawScene.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(rawScene);
  let size = new THREE.Vector3();
  box.getSize(size);

  // Bảo vệ chống model rỗng / NaN
  if (!Number.isFinite(size.y) || size.lengthSq() < 1e-6) {
    const fb = createFallbackModel(config.key);
    wrapper.add(fb);
    return { wrapper, size: new THREE.Vector3(1, config.targetSize, 1) };
  }

  // 2. Với ô tô: nếu chiều rộng (X) dài hơn chiều dài (Z) đáng kể, xoay 90° quanh trục Y để đầu xe thẳng trục Z
  const orientGroup = new THREE.Group();
  orientGroup.add(rawScene);
  if (config.category === 'vehicle' && size.x > size.z * 1.15) {
    orientGroup.rotation.y = Math.PI / 2;
    orientGroup.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(orientGroup);
    box.getSize(size);
  }

  // 3. Tính hệ số scale chuẩn
  let scaleFactor = 1;
  if (config.category === 'character') {
    scaleFactor = size.y > 1e-4 ? config.targetSize / size.y : 1;
  } else {
    const currentLength = Math.max(size.z, size.x, 1e-4);
    scaleFactor = config.targetSize / currentLength;
  }

  orientGroup.scale.setScalar(scaleFactor);
  orientGroup.updateMatrixWorld(true);

  // 4. Căn tâm (x, z) = (0, 0) và đặt đáy chạm chính xác y = 0
  box = new THREE.Box3().setFromObject(orientGroup);
  const center = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  orientGroup.position.set(-center.x, -box.min.y, -center.z);
  wrapper.add(orientGroup);
  wrapper.updateMatrixWorld(true);

  // Quả cầu bao nới rộng 1,6 lần để mọi động tác vẫn nằm trong, nhờ đó GPU bỏ qua được người ngoài khung hình
  wrapper.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    sm.computeBoundingSphere();
    if (sm.boundingSphere) sm.boundingSphere.radius *= 1.6;
  });

  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  return { wrapper, size: finalSize };
}

export class AssetLibrary {
  private loader = new GLTFLoader();
  private templates = new Map<ModelSlotKey, LoadedAssetTemplate>();
  private loadingPromises = new Map<ModelSlotKey, Promise<LoadedAssetTemplate>>();

  public getSlotConfig(key: ModelSlotKey): ModelSlotConfig {
    const cfg = MODEL_SLOTS.find((s) => s.key === key);
    if (!cfg) throw new Error(`Unknown model slot: ${key}`);
    return cfg;
  }

  public async loadSlot(key: ModelSlotKey): Promise<LoadedAssetTemplate> {
    const cached = this.templates.get(key);
    if (cached) return cached;

    const inflight = this.loadingPromises.get(key);
    if (inflight) return inflight;

    const config = this.getSlotConfig(key);
    const promise = this.loadSlotInternal(config);
    this.loadingPromises.set(key, promise);

    const template = await promise;
    this.templates.set(key, template);
    return template;
  }

  public async loadAll(onProgress?: (loaded: number, total: number, current: ModelSlotConfig) => void): Promise<LoadedAssetTemplate[]> {
    let count = 0;
    return Promise.all(
      MODEL_SLOTS.map(async (slot) => {
        const tpl = await this.loadSlot(slot.key);
        onProgress?.(++count, MODEL_SLOTS.length, slot);
        return tpl;
      })
    );
  }

  private async loadSlotInternal(config: ModelSlotConfig): Promise<LoadedAssetTemplate> {
    const url = `./assets/models/${config.file}`;
    try {
      const gltf = await this.loader.loadAsync(url);
      const { wrapper, size } = normalizeModelScene(gltf.scene, config);
      const clips = gltf.animations ?? [];
      const mapped = mapAnimationClips(clips);
      const mappedNames: Partial<Record<AnimState, string>> = {};
      for (const [k, clip] of Object.entries(mapped)) {
        if (clip) mappedNames[k as AnimState] = clip.name;
      }

      return {
        config,
        scene: wrapper,
        animations: clips,
        isFallback: false,
        normalizedSize: size,
        animationNames: clips.map((c) => c.name || 'unnamed'),
        mappedAnimations: mappedNames,
      };
    } catch (err) {
      console.warn(`[AssetLibrary] Không tải được ${url}, tự động dùng mesh dự phòng:`, err);
      const fallback = createFallbackModel(config.key);
      const { wrapper, size } = normalizeModelScene(fallback, config);
      return {
        config,
        scene: wrapper,
        animations: [],
        isFallback: true,
        normalizedSize: size,
        animationNames: [],
        mappedAnimations: {},
      };
    }
  }

  /**
   * Nhân bản an toàn (hỗ trợ cả SkinnedMesh có xương bằng SkeletonUtils.clone)
   */
  public instantiate(key: ModelSlotKey): AssetInstance {
    const template = this.templates.get(key);
    if (!template) {
      // Dự phòng khẩn cấp nếu gọi trước khi load xong
      const config = this.getSlotConfig(key);
      const fallback = createFallbackModel(key);
      const root = new THREE.Group();
      const motionRoot = new THREE.Group();
      motionRoot.add(fallback);
      root.add(motionRoot);
      return {
        root,
        motionRoot,
        config,
        isFallback: true,
        animator: config.category === 'character' ? new CharacterAnimator(motionRoot, []) : null,
      };
    }

    const cloned = SkeletonUtils.clone(template.scene) as THREE.Group;
    shareClonedSkeletons(cloned);
    const root = new THREE.Group();
    root.name = `instance_${key}`;
    const motionRoot = new THREE.Group();
    motionRoot.name = `motion_${key}`;
    motionRoot.add(cloned);
    root.add(motionRoot);

    const animator =
      template.config.category === 'character' ? new CharacterAnimator(motionRoot, template.animations) : null;

    return {
      root,
      motionRoot,
      config: template.config,
      isFallback: template.isFallback,
      animator,
    };
  }
}

export const assetLibrary = new AssetLibrary();

/** Trả lại bộ nhớ GPU của riêng một nhân vật bị bỏ khỏi cảnh (texture xương); hình và vật liệu là đồ dùng chung nên giữ. */
export function disposeInstance(instance: AssetInstance): void {
  instance.root.removeFromParent();
  instance.root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) sm.skeleton.dispose();
  });
}

/**
 * Gộp các Skeleton trùng khớp trên cùng 1 bản sao nhân vật (đặc biệt hữu ích cho Microsoft Rocketbox
 * có nhiều mesh đầu/thân/tóc dùng chung bộ xương Bip01), giúp tăng tốc GPU khi hiển thị 20+ NPC.
 */
function shareClonedSkeletons(root: THREE.Object3D): void {
  const seen: THREE.Skeleton[] = [];
  root.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.skeleton) return;
    const sk = sm.skeleton;
    const match = seen.find(
      (s) =>
        s.bones.length === sk.bones.length &&
        s.bones.every((b, i) => b === sk.bones[i]) &&
        s.boneInverses.every((m, i) => m.equals(sk.boneInverses[i]))
    );
    if (match) {
      sm.skeleton = match;
    } else {
      seen.push(sk);
    }
  });
}
