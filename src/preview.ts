import './preview.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { assetLibrary, type AssetInstance, type LoadedAssetTemplate } from './assets/AssetLoader';
import { MODEL_SLOTS, type AnimState } from './types';

interface StageEntry {
  template: LoadedAssetTemplate;
  instance: AssetInstance;
  pos: THREE.Vector3;
  cardEl?: HTMLDivElement;
}

async function bootPreview(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#preview-app')!;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1e1b4b);

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 220);
  camera.position.set(0, 9.5, 21.5);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 1.2, -2.5);

  // Ánh sáng sân khấu
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x312e81, 1.0);
  const dir = new THREE.DirectionalLight(0xfff7ed, 2.0);
  dir.position.set(14, 22, 16);
  dir.castShadow = true;
  dir.shadow.mapSize.set(2048, 2048);
  scene.add(hemi, dir, new THREE.AmbientLight(0xffffff, 0.45));

  // Mặt sàn sân khấu + lưới đo chuẩn mét
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 30),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const grid = new THREE.GridHelper(40, 40, 0xff5fa2, 0x334155);
  grid.position.y = 0.01;
  scene.add(grid);

  // Đường vạch ngang chuẩn chiều cao 1.75m cho hàng nhân vật
  const rulerMat = new THREE.LineBasicMaterial({ color: 0x00f5d4 });
  const rulerGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-10, 1.75, 3.2),
    new THREE.Vector3(10, 1.75, 3.2),
  ]);
  scene.add(new THREE.Line(rulerGeo, rulerMat));

  // UI Overlay
  const ui = document.createElement('div');
  ui.className = 'preview-ui';
  ui.innerHTML = `
    <div class="topbar">
      <div class="topbar-card">
        <h1>🎭 Sân Khấu Duyệt 12 Model 3D</h1>
        <a class="btn btn-game" href="./index.html">◀ Quay lại Game</a>
        <button class="btn" id="btnViewAll" type="button">👁️ Xem toàn bộ</button>
        <button class="btn" id="btnSpin" type="button">🔄 Tự xoay: TẮT</button>
        <button class="btn" id="btnTheme" type="button">🌙 Nền: Tối</button>
      </div>
      <div class="topbar-card" id="animBar">
        <span style="font-size:0.84rem;color:#cbd5e1;font-weight:700;">Thử chuyển động:</span>
        <button class="btn active" data-anim="idle" type="button">Đứng yên</button>
        <button class="btn" data-anim="walk" type="button">Đi bộ</button>
        <button class="btn" data-anim="run" type="button">Chạy</button>
        <button class="btn" data-anim="attack" type="button">Đấm</button>
        <button class="btn" data-anim="hit" type="button">Trúng đòn</button>
      </div>
    </div>
    <div class="sidebar" id="modelList">
      <div class="model-card">Đang tải & chuẩn hóa 12 model 3D...</div>
    </div>
    <div class="hint-bar">
      📏 Vạch xanh ngang = <b>1.75m</b> (chuẩn chiều cao nhân vật) • Mũi tên vàng dưới chân = hướng <b>+Z</b> • Kéo chuột trái để xoay, cuộn để zoom.
    </div>
  `;
  container.appendChild(ui);

  const modelListEl = ui.querySelector<HTMLDivElement>('#modelList')!;
  const templates = await assetLibrary.loadAll();

  const entries: StageEntry[] = [];
  let charIdx = 0;
  let carIdx = 0;

  // Bố trí 6 nhân vật hàng trước (z = +3.2), 5 ô tô hàng giữa (z = -2.5), trực thăng hàng sau (z = -10.0)
  for (const tpl of templates) {
    const inst = assetLibrary.instantiate(tpl.config.key);
    let x = 0;
    let z = 0;
    if (tpl.config.category === 'character') {
      x = -6.25 + charIdx * 2.5;
      z = 3.2;
      charIdx++;
    } else if (tpl.config.key === 'helicopter') {
      x = 0;
      z = -10.0;
    } else {
      x = -11.6 + carIdx * 5.8;
      z = -2.6;
      carIdx++;
    }

    const pos = new THREE.Vector3(x, 0, z);
    inst.root.position.copy(pos);
    scene.add(inst.root);

    // Mũi tên hướng +Z và bệ tròn dưới mỗi model
    const padRadius = tpl.config.key === 'helicopter' ? 4.4 : tpl.config.category === 'character' ? 0.72 : 2.5;
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(padRadius - 0.07, padRadius, 28),
      new THREE.MeshBasicMaterial({ color: tpl.isFallback ? 0xf97316 : 0x00f5d4, side: THREE.DoubleSide })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(x, 0.02, z);
    scene.add(pad);

    const arrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(x, 0.05, z),
      tpl.config.category === 'character' ? 1.1 : 2.7,
      0xfacc15,
      0.35,
      0.24
    );
    scene.add(arrow);

    // Bảng tên nổi trên đầu
    const labelSprite = createNameLabel(`${tpl.config.label} (${tpl.config.key})`);
    labelSprite.position.set(x, tpl.config.category === 'character' ? 2.25 : 2.5, z);
    scene.add(labelSprite);

    entries.push({ template: tpl, instance: inst, pos });
  }

  // Render danh sách thẻ kiểm tra bên phải
  modelListEl.innerHTML = '';
  let focusTarget = new THREE.Vector3(0, 1.1, 0);
  let desiredCamPos: THREE.Vector3 | null = null;

  for (const entry of entries) {
    const { template, pos } = entry;
    const s = template.normalizedSize;
    const animInfo =
      template.animationNames.length > 0
        ? `🎬 GLB Anims (${template.animationNames.length}): ${template.animationNames.slice(0, 4).join(', ')}`
        : template.config.category === 'character'
          ? '⚙️ Chuyển động giả lập (Procedural Fallback)'
          : '🚗 Xe (không cần xương)';

    const card = document.createElement('div');
    card.className = 'model-card';
    card.innerHTML = `
      <div class="model-card-head">
        <span>${template.config.label}</span>
        <span class="badge ${template.isFallback ? 'badge-fb' : 'badge-ok'}">
          ${template.isFallback ? 'FALLBACK' : 'SKETCHFAB GLB'}
        </span>
      </div>
      <div class="model-meta">
        <div>📄 <b>${template.config.file}</b></div>
        <div>📐 Chuẩn hóa: ${s.x.toFixed(2)}m × <b>${s.y.toFixed(2)}m</b> × <b>${s.z.toFixed(2)}m</b></div>
        <div>${animInfo}</div>
      </div>
    `;
    card.addEventListener('click', () => {
      entries.forEach((e) => e.cardEl?.classList.remove('selected'));
      card.classList.add('selected');
      const isCar = template.config.category === 'vehicle';
      focusTarget = new THREE.Vector3(pos.x, isCar ? 0.9 : 0.95, pos.z);
      desiredCamPos = new THREE.Vector3(pos.x + (isCar ? 3.2 : 1.4), isCar ? 2.4 : 1.65, pos.z + (isCar ? 5.6 : 3.2));
    });
    entry.cardEl = card;
    modelListEl.appendChild(card);
  }

  // Nút chuyển trạng thái animation
  const animBar = ui.querySelector('#animBar')!;
  animBar.querySelectorAll<HTMLButtonElement>('button[data-anim]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = btn.dataset.anim as AnimState;
      animBar.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      for (const e of entries) {
        e.instance.animator?.setState(state);
      }
    });
  });

  let autoSpin = false;
  let isLightBg = false;

  ui.querySelector('#btnViewAll')!.addEventListener('click', () => {
    entries.forEach((e) => e.cardEl?.classList.remove('selected'));
    focusTarget = new THREE.Vector3(0, 1.1, 0);
    desiredCamPos = new THREE.Vector3(0, 6.2, 16.5);
  });

  const btnSpin = ui.querySelector<HTMLButtonElement>('#btnSpin')!;
  btnSpin.addEventListener('click', () => {
    autoSpin = !autoSpin;
    btnSpin.textContent = autoSpin ? '🔄 Tự xoay: BẬT' : '🔄 Tự xoay: TẮT';
    btnSpin.classList.toggle('active', autoSpin);
  });

  const btnTheme = ui.querySelector<HTMLButtonElement>('#btnTheme')!;
  btnTheme.addEventListener('click', () => {
    isLightBg = !isLightBg;
    scene.background = new THREE.Color(isLightBg ? 0x93c5fd : 0x1e1b4b);
    btnTheme.textContent = isLightBg ? '☀️ Nền: Sáng' : '🌙 Nền: Tối';
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const clock = new THREE.Clock();
  function animate(): void {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);

    for (const e of entries) {
      if (autoSpin) {
        e.instance.root.rotation.y += dt * 0.85;
      }
      e.instance.animator?.update(dt, 0.85);
    }

    if (desiredCamPos) {
      camera.position.lerp(desiredCamPos, Math.min(1, dt * 6));
      controls.target.lerp(focusTarget, Math.min(1, dt * 6));
      if (camera.position.distanceTo(desiredCamPos) < 0.05) {
        desiredCamPos = null;
      }
    }

    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  // Ghi nhận tổng số slot hợp lệ
  console.log(`[Preview] Đã hiển thị ${entries.length}/${MODEL_SLOTS.length} model.`);
}

function createNameLabel(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.roundRect(8, 10, 496, 76, 18);
  ctx.fill();
  ctx.strokeStyle = '#ff5fa2';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.4, 0.45, 1);
  return sprite;
}

bootPreview();
