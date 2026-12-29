import * as THREE from 'three';
import type { ModelSlotKey } from '../types';

/**
 * Tạo mesh 3D dự phòng thân thiện, màu sắc tươi sáng (đã chuẩn hóa chiều cao 1.75m hoặc dài 4.2m,
 * đặt chân/bánh chạm mặt đất y = 0 và hướng mặt về trục +Z).
 */
export function createFallbackModel(slot: ModelSlotKey): THREE.Group {
  if (slot === 'helicopter') {
    return createFallbackHelicopter();
  }
  if (slot.startsWith('car_')) {
    return createFallbackVehicle(slot);
  }
  return createFallbackCharacter(slot);
}

function createFallbackCharacter(slot: ModelSlotKey): THREE.Group {
  const root = new THREE.Group();
  root.name = `fallback_${slot}`;

  const palette: Record<string, { shirt: number; pants: number; hair: number; skin: number; hat?: number }> = {
    player_male: { shirt: 0x00d2ff, pants: 0x264653, hair: 0x2b1d0e, skin: 0xf4c29f },
    player_female: { shirt: 0xff5fa2, pants: 0x3d348b, hair: 0x3a2010, skin: 0xf7cbb2 },
    police: { shirt: 0x1d4ed8, pants: 0x1e293b, hair: 0x1f2937, skin: 0xf0be9b, hat: 0x1e3a8a },
    npc_1: { shirt: 0xff9f1c, pants: 0x374151, hair: 0x3b2615, skin: 0xeeb992 },
    npc_2: { shirt: 0x2ec4b6, pants: 0x4c1d95, hair: 0x6b3e26, skin: 0xf8d0b8 },
    npc_3: { shirt: 0xa855f7, pants: 0x334155, hair: 0x111827, skin: 0xdca57c },
  };
  const colors = palette[slot] ?? palette.npc_1;

  const skinMat = new THREE.MeshStandardMaterial({ color: colors.skin, roughness: 0.7 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: colors.shirt, roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: colors.pants, roughness: 0.75 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: colors.hair, roughness: 0.8 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 });

  // Chân (0.0 -> 0.78)
  const legGeo = new THREE.CapsuleGeometry(0.1, 0.48, 6, 10);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.14, 0.42, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.14, 0.42, 0);

  // Giày chạm y = 0
  const shoeGeo = new THREE.BoxGeometry(0.18, 0.12, 0.3);
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(-0.14, 0.06, 0.05);
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0.14, 0.06, 0.05);

  // Thân (0.76 -> 1.34)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.56, 0.28), shirtMat);
  torso.position.set(0, 1.06, 0);

  // Tay
  const armGeo = new THREE.CapsuleGeometry(0.08, 0.4, 6, 8);
  const leftArm = new THREE.Mesh(armGeo, shirtMat);
  leftArm.position.set(-0.33, 1.04, 0);
  const rightArm = new THREE.Mesh(armGeo, shirtMat);
  rightArm.position.set(0.33, 1.04, 0);

  // Đầu (1.34 -> 1.75)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 14), skinMat);
  head.position.set(0, 1.54, 0);

  // Mắt hướng về +Z
  const eyeGeo = new THREE.SphereGeometry(0.028, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.07, 1.56, 0.17);
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.07, 1.56, 0.17);

  // Tóc / mũ
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
  hair.position.set(0, 1.56, -0.01);

  root.add(leftLeg, rightLeg, leftShoe, rightShoe, torso, leftArm, rightArm, head, leftEye, rightEye, hair);

  if (colors.hat) {
    const hatMat = new THREE.MeshStandardMaterial({ color: colors.hat, roughness: 0.5 });
    const hatTop = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.18, 0.11, 14), hatMat);
    hatTop.position.set(0, 1.72, 0);
    const hatBrim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.22), hatMat);
    hatBrim.position.set(0, 1.67, 0.11);
    const badge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.02, 8),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.7, roughness: 0.2 })
    );
    badge.rotation.x = Math.PI / 2;
    badge.position.set(0.11, 1.15, 0.15);
    root.add(hatTop, hatBrim, badge);
  }

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  return root;
}

function createFallbackVehicle(slot: ModelSlotKey): THREE.Group {
  const root = new THREE.Group();
  root.name = `fallback_${slot}`;

  const isPolice = slot === 'car_police';
  const isSports = slot === 'car_civilian_2';

  const bodyColor = isPolice ? 0x1e293b : isSports ? 0xff4d94 : 0x38bdf8;
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.35,
    metalness: 0.25,
    name: 'car_paint',
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.5 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.6, roughness: 0.3 });

  // Thân dưới dài 4.2m theo trục Z, rộng 1.85m
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.62, 4.2), bodyMat);
  chassis.position.set(0, 0.62, 0);
  root.add(chassis);

  // Cabin trên
  const cabinHeight = isSports ? 0.48 : 0.58;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.56, cabinHeight, 2.05), isPolice ? trimMat : bodyMat);
  cabin.position.set(0, 0.93 + cabinHeight / 2 - 0.04, -0.15);
  root.add(cabin);

  // Kính chắn gió
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.48, cabinHeight - 0.1, 2.12), glassMat);
  windshield.position.set(0, 0.93 + cabinHeight / 2 - 0.04, -0.15);
  root.add(windshield);

  // 4 bánh xe chạm y = 0 (bán kính 0.36)
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.3, 10);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelPositions: [number, number, number][] = [
    [-0.9, 0.36, 1.32],
    [0.9, 0.36, 1.32],
    [-0.9, 0.36, -1.32],
    [0.9, 0.36, -1.32],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.position.set(wx, wy, wz);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, wz);
    root.add(wheel, rim);
  }

  // Đèn pha (+Z) & đèn hậu (-Z)
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfef08a,
    emissiveIntensity: 0.7,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.6,
  });
  const lightGeo = new THREE.BoxGeometry(0.35, 0.16, 0.08);
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(lightGeo, headMat);
    hl.position.set(sx, 0.68, 2.1);
    const tl = new THREE.Mesh(lightGeo, tailMat);
    tl.position.set(sx, 0.68, -2.1);
    root.add(hl, tl);
  }

  if (isPolice) {
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.28), wheelMat);
    barBase.position.set(0, 1.52, -0.1);
    const redLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.12, 0.24),
      new THREE.MeshStandardMaterial({ color: 0xff2244, emissive: 0xff2244, emissiveIntensity: 1.5 })
    );
    redLight.position.set(-0.28, 1.58, -0.1);
    const blueLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.12, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x2288ff, emissive: 0x2288ff, emissiveIntensity: 1.5 })
    );
    blueLight.position.set(0.28, 1.58, -0.1);
    root.add(barBase, redLight, blueLight);
  }

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  return root;
}

function createFallbackHelicopter(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'fallback_helicopter';

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35, metalness: 0.25 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.5 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

  // Càng đáp chạm y = 0
  const skidGeo = new THREE.CylinderGeometry(0.06, 0.06, 3.6, 8);
  skidGeo.rotateX(Math.PI / 2);
  for (const sx of [-0.95, 0.95]) {
    const skid = new THREE.Mesh(skidGeo, darkMat);
    skid.position.set(sx, 0.06, 0.4);
    root.add(skid);
  }

  // Thân chính
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.5, 4.2), bodyMat);
  fuselage.position.set(0, 1.35, 0.6);
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.0, 1.5), glassMat);
  cockpit.position.set(0, 1.45, 2.2);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.32, 4.25), stripeMat);
  stripe.position.set(0, 1.15, 0.6);

  // Đuôi
  const tailBoom = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, 4.3), bodyMat);
  tailBoom.position.set(0, 1.55, -2.9);
  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.3, 0.9), stripeMat);
  tailFin.position.set(0, 2.0, -4.7);

  // Cánh quạt chính
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 10), darkMat);
  mast.position.set(0, 2.4, 0.5);
  const mainRotor = new THREE.Group();
  mainRotor.name = 'main_rotor';
  mainRotor.position.set(0, 2.75, 0.5);
  const blade1 = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.06, 0.28), darkMat);
  const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 6.8), darkMat);
  mainRotor.add(blade1, blade2);

  root.add(fuselage, cockpit, stripe, tailBoom, tailFin, mast, mainRotor);
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return root;
}
