import type { CityZone, ModelSlotKey } from '../types';
import type { Quality } from '../save/saveStore';
import { ROAD_CENTERS, ROAD_WIDTH, WORLD_HALF_SIZE, type MapBuildingRect } from '../world/CityWorld';

export interface MinimapState {
  playerX: number;
  playerZ: number;
  playerHeading: number;
  buildings: MapBuildingRect[];
  zones: CityZone[];
  vehicles: Array<{ x: number; z: number; isPolice: boolean }>;
  policeDots: Array<{ x: number; z: number }>;
}

export interface FunShopItemState {
  id: 'speed_shoes' | 'power_gloves' | 'turbo_car' | 'heal_snack';
  name: string;
  desc: string;
  price: number;
  owned: boolean;
  repeatable?: boolean;
}

export class GameHud {
  private container: HTMLElement;
  private rootEl: HTMLDivElement;

  private loadingOverlay!: HTMLDivElement;
  private loadingText!: HTMLDivElement;
  private loadingBarFill!: HTMLDivElement;

  private charSelectOverlay!: HTMLDivElement;
  private hudLayer!: HTMLDivElement;
  private controlsBody!: HTMLDivElement;
  private controlsToggleBtn!: HTMLButtonElement;
  private starsEl!: HTMLDivElement;
  private coinsEl!: HTMLSpanElement;
  private healthFillEl!: HTMLDivElement;
  private healthTextEl!: HTMLSpanElement;
  private zoneBadgeEl!: HTMLDivElement;
  private speedBadgeEl!: HTMLDivElement;
  private promptEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private timeBadgeEl!: HTMLButtonElement;
  private soundBtnEl!: HTMLButtonElement;
  private escapeBannerEl!: HTMLDivElement;
  private arrestWrapEl!: HTMLDivElement;
  private arrestFillEl!: HTMLDivElement;

  // Fun Shop Modal
  private shopOverlay!: HTMLDivElement;
  private shopCoinsEl!: HTMLSpanElement;
  private shopGridEl!: HTMLDivElement;

  // Busted Modal
  private bustedOverlay!: HTMLDivElement;
  private bustedInfoEl!: HTMLParagraphElement;

  // Bảng tạm dừng
  private pauseOverlay!: HTMLDivElement;
  private pauseSoundEl!: HTMLButtonElement;
  private pauseTimeEl!: HTMLButtonElement;
  private qualityBtns!: HTMLButtonElement[];

  private minimapBase: HTMLCanvasElement | null = null;
  private lastText = new Map<HTMLElement, string>();
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;

  private toastTimeout: number | null = null;
  private controlsOpen = true;
  private onBuyItem?: (id: FunShopItemState['id']) => void;
  private onCloseShop?: () => void;
  private onRespawnFromBust?: () => void;

  constructor(container: HTMLElement) {
    this.container = container;
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ui-root';
    this.rootEl.innerHTML = this.buildMarkup();
    this.container.appendChild(this.rootEl);

    this.bindElements();
  }

  private buildMarkup(): string {
    return `
      <!-- Màn hình tải model -->
      <div class="overlay loading-overlay" id="loadingOverlay">
        <div class="glass-card loading-card">
          <div class="game-logo">🌴 PHỐ NHỘN NHỊP</div>
          <div class="loading-subtitle">Mini Sandbox 3D kiểu Vice City</div>
          <div class="progress-track">
            <div class="progress-fill" id="loadingBarFill"></div>
          </div>
          <div class="loading-status" id="loadingText">Đang tải các mô hình 3D...</div>
        </div>
      </div>

      <!-- Màn hình chọn nhân vật Nam / Nữ -->
      <div class="overlay char-select-overlay hidden" id="charSelectOverlay">
        <div class="char-select-header">
          <h1 class="game-logo">🌴 PHỐ NHỘN NHỊP</h1>
          <p class="subtitle">Chọn nhân vật yêu thích — kéo chuột trên sân khấu để xoay xem 3D!</p>
        </div>

        <div class="char-select-footer">
          <div class="char-buttons">
            <button class="btn-choice active" id="btnChooseMale" type="button">
              <span class="emoji">👦</span>
              <span>Nhân vật Nam</span>
            </button>
            <button class="btn-choice" id="btnChooseFemale" type="button">
              <span class="emoji">👧</span>
              <span>Nhân vật Nữ</span>
            </button>
          </div>

          <div class="action-row">
            <button class="btn-primary" id="btnStartGame" type="button">▶ VÀO CHƠI NGAY</button>
            <a class="btn-secondary" href="./preview.html">🎭 Xem 12 Model 3D</a>
          </div>
        </div>
      </div>

      <!-- HUD trong game -->
      <div class="hud-layer hidden" id="hudLayer">
        <!-- Góc trên trái: Hướng dẫn phím tắt -->
        <div class="hud-top-left">
          <div class="glass-panel controls-panel">
            <div class="controls-header">
              <span>🎮 Phím điều khiển</span>
              <button class="btn-mini" id="btnToggleControls" type="button">Ẩn</button>
            </div>
            <div class="controls-body" id="controlsBody">
              <div><kbd>W A S D</kbd> / <kbd>↑↓←→</kbd> Di chuyển / Lái xe</div>
              <div><kbd>Shift</kbd> Chạy nhanh / Tăng tốc</div>
              <div><kbd>Space</kbd> Nhảy / Drift / Bay lên (Trực thăng)</div>
              <div><kbd>C</kbd> Hạ cánh (Trực thăng)</div>
              <div><kbd>Chuột trái</kbd> / <kbd>J</kbd> Đấm / Đá</div>
              <div><kbd>E</kbd> hoặc <kbd>F</kbd> Cướp xe / Lên xe / Mua đồ vui</div>
              <div><kbd>T</kbd> Đổi Ngày / Đêm Neon • <kbd>M</kbd> Âm thanh</div>
              <div><kbd>Esc</kbd> / <kbd>P</kbd> Tạm dừng • <kbd>F11</kbd> Toàn màn hình</div>
              <div class="controls-links">
                <button class="pill-link" id="btnTimeToggle" type="button">☀️ Ban ngày</button>
                <button class="pill-link" id="btnSoundToggle" type="button">🔊 Bật</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Góc trên phải: Sao truy nã, Tiền xu, Thanh máu -->
        <div class="hud-top-right">
          <div class="glass-panel stats-panel">
            <div class="stars-row" id="starsRow" title="Cấp độ truy nã">
              <span class="star">★</span>
              <span class="star">★</span>
              <span class="star">★</span>
              <span class="star">★</span>
              <span class="star">★</span>
            </div>
            <div class="coin-row">
              <span class="coin-icon">🪙</span>
              <span class="coin-value" id="coinsValue">0</span>
              <span class="coin-unit">xu</span>
            </div>
            <div class="health-bar-wrap">
              <div class="health-bar-fill" id="healthFill" style="width: 100%"></div>
              <span class="health-bar-text" id="healthText">❤️ 100 / 100</span>
            </div>
          </div>
          <div class="zone-badge hidden" id="zoneBadge">🌴 Quảng Trường Trung Tâm</div>
        </div>

        <!-- Đếm ngược trốn thoát 15 giây -->
        <div class="escape-banner hidden" id="escapeBanner">🕵️ Đang cắt đuôi cảnh sát: 15.0s</div>

        <!-- Thanh cảnh báo đang bị giữ chân -->
        <div class="arrest-wrap hidden" id="arrestWrap">
          <div class="arrest-title">🚨 CẢNH SÁT ĐANG GIỮ CHÂN! CHẠY MAU!</div>
          <div class="arrest-track">
            <div class="arrest-fill" id="arrestFill" style="width: 0%"></div>
          </div>
        </div>

        <!-- Góc dưới trái: Mini-map hình tròn -->
        <div class="hud-bottom-left">
          <div class="minimap-frame">
            <canvas id="minimapCanvas" width="190" height="190"></canvas>
            <div class="minimap-north">B</div>
          </div>
          <div class="minimap-legend">
            <span>⭐ Đồn CS</span>
            <span>🎨 Gara</span>
            <span>🎁 Đồ vui</span>
            <span>🚁</span>
          </div>
        </div>

        <!-- Góc dưới phải: Tốc độ khi lái xe / độ cao trực thăng -->
        <div class="hud-bottom-right">
          <div class="speed-badge hidden" id="speedBadge">0 km/h</div>
        </div>

        <!-- Gợi ý tương tác giữa dưới -->
        <div class="prompt-banner hidden" id="promptBanner"></div>

        <!-- Thông báo nổi giữa trên -->
        <div class="toast-banner hidden" id="toastBanner"></div>
      </div>

      <!-- Modal Cửa Hàng Đồ Vui (Fun Shop) -->
      <div class="overlay modal-overlay hidden" id="shopOverlay">
        <div class="glass-card modal-card shop-card">
          <div class="modal-head">
            <h2>🎁 CỬA HÀNG ĐỒ VUI</h2>
            <div class="shop-balance">🪙 <span id="shopCoins">0</span> xu</div>
          </div>
          <p class="modal-desc">Nâng cấp vui nhộn — giữ vĩnh viễn kể cả khi bị cảnh sát tóm!</p>
          <div class="shop-grid" id="shopGrid"></div>
          <button class="btn-secondary modal-close-btn" id="btnCloseShop" type="button">✖ Đóng cửa hàng</button>
        </div>
      </div>

      <!-- Bảng tạm dừng -->
      <div class="overlay modal-overlay hidden" id="pauseOverlay">
        <div class="glass-card modal-card pause-card">
          <h2>⏸ TẠM DỪNG</h2>
          <button class="btn-primary" id="btnResume" type="button">▶ CHƠI TIẾP</button>
          <div class="pause-row">
            <button class="pill-link" id="btnPauseSound" type="button">🔊 Bật</button>
            <button class="pill-link" id="btnPauseTime" type="button">☀️ Ban ngày</button>
          </div>
          <div class="pause-row" id="qualityRow">
            <span>Đồ hoạ</span>
            <button class="pill-link" data-quality="auto" type="button">Tự động</button>
            <button class="pill-link" data-quality="low" type="button">Thấp (máy yếu)</button>
            <button class="pill-link" data-quality="high" type="button">Cao</button>
          </div>
          <p class="pause-note">Xu, đồ đã mua và cài đặt được lưu tự động.</p>
          <details class="pause-credits">
            <summary>Nguồn mô hình 3D</summary>
            <ul>
              <li>Nhân vật: Microsoft Rocketbox (MIT), hoạt ảnh Quaternius UAL (CC0)</li>
              <li>Renault Megane, KidBi-Gaming (CC BY 4.0)</li>
              <li>Stylized low-poly retro sports car, Serg_Stark (CC BY 4.0)</li>
              <li>Isuzu Forward truck, wolfoo motors (CC BY 4.0)</li>
              <li>Japanese Ambulance Van, Pavel Gorbachev (CC BY 4.0)</li>
              <li>Rescue Helicopter, spring.razer (CC BY 4.0)</li>
              <li>2016 Police Interceptor Sedan, ActsOfDoge (Sketchfab Free Standard)</li>
            </ul>
            <p>Đã chỉnh cỡ và gộp mesh. Đường dẫn gốc: ASSET_LICENSES.csv.</p>
          </details>
          <button class="btn-secondary modal-close-btn" id="btnQuit" type="button">✖ Lưu và thoát</button>
        </div>
      </div>

      <!-- Modal BỊ TÓM RỒI! -->
      <div class="overlay modal-overlay hidden" id="bustedOverlay">
        <div class="glass-card modal-card busted-card">
          <div class="busted-badge">🚨 BỊ TÓM RỒI! 🚨</div>
          <p class="busted-info" id="bustedInfo">Cảnh sát đã mời bạn về Đồn uống trà đá!</p>
          <p class="busted-note">✅ Toàn bộ đồ đã mua ở Cửa Hàng Đồ Vui vẫn còn nguyên vẹn!</p>
          <button class="btn-primary" id="btnRespawnBust" type="button">▶ RA KHỎI ĐỒN & CHƠI TIẾP</button>
        </div>
      </div>
    `;
  }

  private bindElements(): void {
    this.loadingOverlay = this.rootEl.querySelector('#loadingOverlay')!;
    this.loadingText = this.rootEl.querySelector('#loadingText')!;
    this.loadingBarFill = this.rootEl.querySelector('#loadingBarFill')!;

    this.charSelectOverlay = this.rootEl.querySelector('#charSelectOverlay')!;
    this.hudLayer = this.rootEl.querySelector('#hudLayer')!;
    this.controlsBody = this.rootEl.querySelector('#controlsBody')!;
    this.controlsToggleBtn = this.rootEl.querySelector('#btnToggleControls')!;
    this.starsEl = this.rootEl.querySelector('#starsRow')!;
    this.coinsEl = this.rootEl.querySelector('#coinsValue')!;
    this.healthFillEl = this.rootEl.querySelector('#healthFill')!;
    this.healthTextEl = this.rootEl.querySelector('#healthText')!;
    this.zoneBadgeEl = this.rootEl.querySelector('#zoneBadge')!;
    this.speedBadgeEl = this.rootEl.querySelector('#speedBadge')!;
    this.promptEl = this.rootEl.querySelector('#promptBanner')!;
    this.toastEl = this.rootEl.querySelector('#toastBanner')!;
    this.timeBadgeEl = this.rootEl.querySelector('#btnTimeToggle')!;
    this.soundBtnEl = this.rootEl.querySelector('#btnSoundToggle')!;
    this.escapeBannerEl = this.rootEl.querySelector('#escapeBanner')!;
    this.arrestWrapEl = this.rootEl.querySelector('#arrestWrap')!;
    this.arrestFillEl = this.rootEl.querySelector('#arrestFill')!;

    this.shopOverlay = this.rootEl.querySelector('#shopOverlay')!;
    this.shopCoinsEl = this.rootEl.querySelector('#shopCoins')!;
    this.shopGridEl = this.rootEl.querySelector('#shopGrid')!;

    this.bustedOverlay = this.rootEl.querySelector('#bustedOverlay')!;
    this.bustedInfoEl = this.rootEl.querySelector('#bustedInfo')!;

    this.pauseOverlay = this.rootEl.querySelector('#pauseOverlay')!;
    this.pauseSoundEl = this.rootEl.querySelector('#btnPauseSound')!;
    this.pauseTimeEl = this.rootEl.querySelector('#btnPauseTime')!;
    this.qualityBtns = [...this.rootEl.querySelectorAll<HTMLButtonElement>('[data-quality]')];

    // Bấm chuột xong thì nhả tiêu điểm, nếu không phím Space (nhảy) sẽ bấm lại chính nút đó
    this.rootEl.addEventListener('click', (e) => (e.target as HTMLElement).closest('button')?.blur());

    this.minimapCanvas = this.rootEl.querySelector('#minimapCanvas')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    this.controlsToggleBtn.addEventListener('click', () => {
      this.controlsOpen = !this.controlsOpen;
      this.controlsBody.classList.toggle('hidden', !this.controlsOpen);
      this.controlsToggleBtn.textContent = this.controlsOpen ? 'Ẩn' : 'Hiện';
    });

    this.rootEl.querySelector('#btnCloseShop')!.addEventListener('click', () => {
      this.hideFunShop();
      this.onCloseShop?.();
    });

    this.rootEl.querySelector('#btnRespawnBust')!.addEventListener('click', () => {
      this.hideBustedModal();
      this.onRespawnFromBust?.();
    });
  }

  public bindCallbacks(callbacks: {
    onSelect: (slot: PlayerChoiceSlot) => void;
    onStart: () => void;
    onTimeToggle: () => void;
    onSoundToggle: () => void;
    onBuyItem: (id: FunShopItemState['id']) => void;
    onCloseShop: () => void;
    onRespawnFromBust: () => void;
    onResume: () => void;
    onQuality: (q: Quality) => void;
    onQuit: () => void;
  }): void {
    this.onBuyItem = callbacks.onBuyItem;
    this.onCloseShop = callbacks.onCloseShop;
    this.onRespawnFromBust = callbacks.onRespawnFromBust;

    const btnMale = this.rootEl.querySelector<HTMLButtonElement>('#btnChooseMale')!;
    const btnFemale = this.rootEl.querySelector<HTMLButtonElement>('#btnChooseFemale')!;
    const btnStart = this.rootEl.querySelector<HTMLButtonElement>('#btnStartGame')!;

    btnMale.addEventListener('click', () => {
      btnMale.classList.add('active');
      btnFemale.classList.remove('active');
      callbacks.onSelect('player_male');
    });

    btnFemale.addEventListener('click', () => {
      btnFemale.classList.add('active');
      btnMale.classList.remove('active');
      callbacks.onSelect('player_female');
    });

    btnStart.addEventListener('click', () => callbacks.onStart());
    this.timeBadgeEl.addEventListener('click', () => callbacks.onTimeToggle());
    this.soundBtnEl.addEventListener('click', () => callbacks.onSoundToggle());
    this.pauseTimeEl.addEventListener('click', () => callbacks.onTimeToggle());
    this.pauseSoundEl.addEventListener('click', () => callbacks.onSoundToggle());
    this.rootEl.querySelector('#btnResume')!.addEventListener('click', () => callbacks.onResume());
    this.rootEl.querySelector('#btnQuit')!.addEventListener('click', () => callbacks.onQuit());
    for (const b of this.qualityBtns) {
      b.addEventListener('click', () => callbacks.onQuality(b.dataset.quality as Quality));
    }
  }

  public setLoadingProgress(loaded: number, total: number, label: string): void {
    const pct = Math.round((loaded / Math.max(1, total)) * 100);
    this.loadingBarFill.style.width = `${pct}%`;
    this.loadingText.textContent = `Đang tải (${loaded}/${total}): ${label}...`;
  }

  public showCharacterSelect(): void {
    this.loadingOverlay.classList.add('hidden');
    this.charSelectOverlay.classList.remove('hidden');
    this.hudLayer.classList.add('hidden');
  }

  public showGameplayHud(): void {
    this.loadingOverlay.classList.add('hidden');
    this.charSelectOverlay.classList.add('hidden');
    this.hudLayer.classList.remove('hidden');
  }

  public setDayNightLabel(isNight: boolean): void {
    this.timeBadgeEl.textContent = this.pauseTimeEl.textContent = isNight ? '🌙 Tối Neon' : '☀️ Ban ngày';
  }

  public setSoundLabel(muted: boolean): void {
    this.soundBtnEl.textContent = this.pauseSoundEl.textContent = muted ? '🔇 Tắt' : '🔊 Bật';
  }

  public setQualityLabel(q: Quality): void {
    for (const b of this.qualityBtns) b.classList.toggle('active', b.dataset.quality === q);
  }

  public setSelectedCharacter(slot: PlayerChoiceSlot): void {
    this.rootEl.querySelector('#btnChooseMale')!.classList.toggle('active', slot === 'player_male');
    this.rootEl.querySelector('#btnChooseFemale')!.classList.toggle('active', slot === 'player_female');
  }

  public setPauseOpen(open: boolean): void {
    if (open) document.exitPointerLock?.();
    this.pauseOverlay.classList.toggle('hidden', !open);
  }

  public isPauseOpen(): boolean {
    return !this.pauseOverlay.classList.contains('hidden');
  }

  public showFatalError(message: string): void {
    this.loadingOverlay.classList.remove('hidden');
    this.loadingText.textContent = message;
  }

  /** Chỉ chạm vào trang khi nội dung thật sự đổi: ghi lại chữ cũ mỗi khung hình vẫn bắt trình duyệt dàn trang lại. */
  private text(el: HTMLElement, value: string): void {
    if (this.lastText.get(el) === value) return;
    this.lastText.set(el, value);
    el.textContent = value;
  }

  public showFunShop(coins: number, items: FunShopItemState[]): void {
    document.exitPointerLock?.();
    this.shopCoinsEl.textContent = String(Math.floor(coins));
    this.shopGridEl.innerHTML = '';

    for (const item of items) {
      const canAfford = coins >= item.price;
      const disabled = (item.owned && !item.repeatable) || !canAfford;
      const card = document.createElement('div');
      card.className = `shop-item ${item.owned && !item.repeatable ? 'owned' : ''}`;
      card.innerHTML = `
        <div class="shop-item-name">${item.name}</div>
        <div class="shop-item-desc">${item.desc}</div>
        <button class="btn-buy" type="button" ${disabled ? 'disabled' : ''}>
          ${item.owned && !item.repeatable ? '✅ Đã sở hữu' : `🪙 Mua (${item.price} xu)`}
        </button>
      `;
      const btn = card.querySelector<HTMLButtonElement>('.btn-buy')!;
      btn.addEventListener('click', () => this.onBuyItem?.(item.id));
      this.shopGridEl.appendChild(card);
    }

    this.shopOverlay.classList.remove('hidden');
  }

  public hideFunShop(): void {
    this.shopOverlay.classList.add('hidden');
  }

  public isShopOpen(): boolean {
    return !this.shopOverlay.classList.contains('hidden');
  }

  public showBustedModal(lostCoins: number, reason: string): void {
    document.exitPointerLock?.();
    this.bustedInfoEl.textContent = `${reason} Bạn bị phạt nhẹ ${lostCoins} xu (20%) và được đưa về trước Đồn Cảnh Sát.`;
    this.bustedOverlay.classList.remove('hidden');
  }

  public hideBustedModal(): void {
    this.bustedOverlay.classList.add('hidden');
  }

  public isBustedOpen(): boolean {
    return !this.bustedOverlay.classList.contains('hidden');
  }

  public updateStats(
    coins: number,
    health: number,
    maxHealth: number,
    wantedStars: number,
    escaping = false,
    escapeTimeLeft = 15,
    arrestProgress = 0
  ): void {
    this.text(this.coinsEl, String(Math.floor(coins)));
    const pct = Math.max(0, Math.min(100, (health / maxHealth) * 100));
    this.healthFillEl.style.width = `${pct}%`;
    this.text(this.healthTextEl, `❤️ ${Math.ceil(health)} / ${maxHealth}`);

    const stars = this.starsEl.querySelectorAll('.star');
    stars.forEach((el, idx) => {
      el.classList.toggle('active', idx < wantedStars);
      el.classList.toggle('flashing', idx < wantedStars && (escaping || wantedStars >= 2));
    });

    if (wantedStars > 0 && escaping) {
      this.escapeBannerEl.classList.remove('hidden');
      this.text(this.escapeBannerEl, `🕵️ Mất dấu rồi! Cảnh sát đang lục quanh đây: ${escapeTimeLeft.toFixed(1)}s`);
    } else {
      this.escapeBannerEl.classList.add('hidden');
    }

    if (arrestProgress > 0.05) {
      this.arrestWrapEl.classList.remove('hidden');
      this.arrestFillEl.style.width = `${Math.round(arrestProgress * 100)}%`;
    } else {
      this.arrestWrapEl.classList.add('hidden');
    }
  }

  public setCurrentZone(zone: CityZone | null): void {
    if (!zone) {
      this.zoneBadgeEl.classList.add('hidden');
      return;
    }
    this.zoneBadgeEl.classList.remove('hidden');
    this.text(this.zoneBadgeEl, `${zone.icon} ${zone.name}`);
  }

  public setSpeed(kmh: number | null, altitudeM?: number): void {
    if (kmh === null) {
      this.speedBadgeEl.classList.add('hidden');
    } else if (altitudeM !== undefined) {
      this.speedBadgeEl.classList.remove('hidden');
      this.text(this.speedBadgeEl, `🚁 ${Math.round(kmh)} km/h • Cao ${altitudeM}m`);
    } else {
      this.speedBadgeEl.classList.remove('hidden');
      this.text(this.speedBadgeEl, `🚗 ${Math.round(kmh)} km/h`);
    }
  }

  public setActionPrompt(message: string | null): void {
    if (!message) {
      this.promptEl.classList.add('hidden');
    } else {
      this.promptEl.classList.remove('hidden');
      this.text(this.promptEl, message);
    }
  }

  public showToast(message: string, durationMs = 2800): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, durationMs);
  }

  public updateMinimap(state: MinimapState): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size / 2;
    const scale = size / 2 / WORLD_HALF_SIZE;

    ctx.clearRect(0, 0, size, size);

    const toMapX = (wx: number) => half + wx * scale;
    const toMapY = (wz: number) => half + wz * scale;

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Đường, nhà và biểu tượng không đổi nên chỉ vẽ một lần rồi dán lại
    this.minimapBase ??= this.drawMinimapBase(state, size);
    ctx.drawImage(this.minimapBase, 0, 0);

    for (const v of state.vehicles) {
      ctx.fillStyle = v.isPolice ? '#38bdf8' : '#e2e8f0';
      ctx.fillRect(toMapX(v.x) - 2, toMapY(v.z) - 2, 4, 4);
    }

    for (const p of state.policeDots) {
      ctx.beginPath();
      ctx.arc(toMapX(p.x), toMapY(p.z), 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#3b82f6';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const px = toMapX(state.playerX);
    const py = toMapY(state.playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-state.playerHeading + Math.PI);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5.2, 5.5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5.2, 5.5);
    ctx.closePath();
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawMinimapBase(state: MinimapState, size: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const half = size / 2;
    const scale = half / WORLD_HALF_SIZE;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, size, size);

    const toMapX = (wx: number) => half + wx * scale;
    const toMapY = (wz: number) => half + wz * scale;

    ctx.fillStyle = '#475569';
    const rW = ROAD_WIDTH * scale;
    for (const rc of ROAD_CENTERS) {
      ctx.fillRect(0, toMapY(rc) - rW / 2, size, rW);
      ctx.fillRect(toMapX(rc) - rW / 2, 0, rW, size);
    }

    for (const b of state.buildings) {
      ctx.fillStyle = b.color;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(toMapX(b.x - b.w / 2), toMapY(b.z - b.d / 2), b.w * scale, b.d * scale);
    }
    ctx.globalAlpha = 1;

    ctx.font = '12px "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const z of state.zones) {
      const mx = toMapX(z.x);
      const my = toMapY(z.z);
      ctx.beginPath();
      ctx.arc(mx, my, 8, 0, Math.PI * 2);
      ctx.fillStyle = z.color;
      ctx.fill();
      ctx.fillText(z.icon, mx, my + 0.5);
    }
    return canvas;
  }
}

export type PlayerChoiceSlot = Extract<ModelSlotKey, 'player_male' | 'player_female'>;
