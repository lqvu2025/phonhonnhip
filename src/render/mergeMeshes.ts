import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface Bucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  name: string;
  geometries: THREE.BufferGeometry[];
  meshes: THREE.Mesh[];
}

/** Đổi attribute nén (int8/int16) sang float để gộp được các mesh lưu khác kiểu với nhau. */
function toFloat(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const n = attr.itemSize;
  const out = new Float32Array(attr.count * n);
  for (let i = 0; i < attr.count; i++) {
    for (let k = 0; k < n; k++) out[i * n + k] = attr.getComponent(i, k);
  }
  return new THREE.BufferAttribute(out, n);
}

function bakeGeometry(source: THREE.BufferGeometry, matrix: THREE.Matrix4 | null): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(source.attributes)) {
    geo.setAttribute(name, toFloat(attr as THREE.BufferAttribute));
  }
  const count = geo.attributes.position.count;
  const index = source.index ? Array.from(source.index.array) : Array.from({ length: count }, (_, i) => i);
  if (matrix) {
    geo.applyMatrix4(matrix);
    // Ma trận lật gương làm mặt tam giác quay ngược, phải đảo lại thứ tự đỉnh
    if (matrix.determinant() < 0) {
      for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
    }
  }
  geo.setIndex(index);
  return geo;
}

/** Tách mesh nhiều vật liệu (tường riêng, mái riêng) thành các mesh con một vật liệu, để gộp tiếp được. */
function splitGroups(mesh: THREE.Mesh): void {
  const materials = mesh.material as THREE.Material[];
  const geo = mesh.geometry;
  if (!geo.index || geo.groups.length === 0 || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
  const all = Array.from(geo.index.array);
  const byMaterial = new Map<THREE.Material, number[]>();
  for (const g of geo.groups) {
    const m = materials[g.materialIndex ?? 0];
    byMaterial.set(m, (byMaterial.get(m) ?? []).concat(all.slice(g.start, g.start + g.count)));
  }
  let first = true;
  for (const [material, index] of byMaterial) {
    const part = new THREE.BufferGeometry();
    for (const [n, a] of Object.entries(geo.attributes)) part.setAttribute(n, a);
    part.setIndex(index);
    if (first) {
      mesh.geometry = part;
      mesh.material = material;
      first = false;
      continue;
    }
    const extra = new THREE.Mesh(part, material);
    extra.name = mesh.name;
    extra.castShadow = mesh.castShadow;
    extra.receiveShadow = mesh.receiveShadow;
    mesh.add(extra);
    extra.updateWorldMatrix(true, false);
  }
}

/**
 * Gộp các mesh đứng yên dùng chung vật liệu trong `root` thành một mesh, để giảm số lệnh vẽ.
 * `skip` trả về true cho nhánh phải giữ nguyên (cánh quạt, vật chuyển động).
 * `label` tách mesh thành nhóm riêng theo tên (ví dụ bánh xe không được sơn màu).
 */
export function mergeStaticMeshes(
  root: THREE.Object3D,
  skip: (obj: THREE.Object3D) => boolean = () => false,
  label: (mesh: THREE.Mesh) => string = () => 'merged'
): void {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<string, Bucket>();

  const visit = (obj: THREE.Object3D): void => {
    if (obj !== root && skip(obj)) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && Array.isArray(mesh.material)) splitGroups(mesh);
    if (mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh && !Array.isArray(mesh.material)) {
      const name = label(mesh);
      const attrs = Object.keys(mesh.geometry.attributes).sort().join(',');
      const key = [mesh.material.uuid, mesh.castShadow, mesh.receiveShadow, name, attrs].join('|');
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: mesh.material,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          name,
          geometries: [],
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      const matrix = new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld);
      bucket.geometries.push(bakeGeometry(mesh.geometry, matrix));
      bucket.meshes.push(mesh);
    }
    for (const child of obj.children) visit(child);
  };
  visit(root);

  for (const b of buckets.values()) {
    if (b.meshes.length < 2) continue;
    const merged = mergeGeometries(b.geometries, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.material);
    mesh.name = b.name;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    for (const old of b.meshes) {
      // Mesh có con thì giữ lại node rỗng thay chỗ để không mất nhánh con
      if (old.children.length > 0) {
        const holder = new THREE.Group();
        holder.position.copy(old.position);
        holder.quaternion.copy(old.quaternion);
        holder.scale.copy(old.scale);
        holder.add(...old.children);
        old.parent?.add(holder);
      }
      old.removeFromParent();
    }
    root.add(mesh);
  }
  pruneEmpty(root, skip);
}

/** Bỏ các node rỗng còn lại sau khi gộp, để không phải tính ma trận cho chúng ở mỗi khung hình. */
function pruneEmpty(obj: THREE.Object3D, skip: (o: THREE.Object3D) => boolean): void {
  for (const child of [...obj.children]) {
    if (skip(child)) continue;
    pruneEmpty(child, skip);
    const plain = child.type === 'Object3D' || child.type === 'Group';
    if (plain && child.children.length === 0) child.removeFromParent();
  }
}

/** Gộp các SkinnedMesh cùng xương, cùng vật liệu, cùng cha (một nhân vật tách làm 7–11 mảnh còn 3). */
export function mergeSkinnedMeshes(root: THREE.Object3D): void {
  const buckets = new Map<string, THREE.SkinnedMesh[]>();
  root.traverse((obj) => {
    const m = obj as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || Array.isArray(m.material) || Object.keys(m.geometry.morphAttributes).length > 0) return;
    const attrs = Object.keys(m.geometry.attributes).sort().join(',');
    const key = [m.material.uuid, m.skeleton.uuid, m.parent?.uuid, m.matrix.elements.join(), attrs].join('|');
    const list = buckets.get(key);
    if (list) list.push(m);
    else buckets.set(key, [m]);
  });

  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const merged = mergeGeometries(list.map((m) => bakeGeometry(m.geometry, null)), false);
    if (!merged) continue;
    const first = list[0];
    first.geometry = merged;
    for (const m of list.slice(1)) m.removeFromParent();
  }
}
