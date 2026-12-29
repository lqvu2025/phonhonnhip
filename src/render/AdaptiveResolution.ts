import type * as THREE from 'three';
import type { Quality } from '../save/saveStore';

const MAX_DPR: Record<Quality, number> = { auto: 1.5, high: 1.5, low: 0.75 };

/** Hạ độ phân giải từng nấc khi máy không theo kịp 50 khung/giây (chỉ ở chế độ Tự động). */
export class AdaptiveResolution {
  private quality: Quality = 'auto';
  private scale = 1;
  private slow = 0;
  private average = 1 / 60;

  constructor(private renderer: THREE.WebGLRenderer) {}

  public setQuality(q: Quality): void {
    this.quality = q;
    this.scale = 1;
    this.slow = 0;
    this.average = 1 / 60;
    this.apply();
  }

  public apply(): void {
    const dpr = Math.min(window.devicePixelRatio, MAX_DPR[this.quality]) * this.scale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /** `frame` là thời gian thật giữa hai khung hình, tính bằng giây. */
  public update(frame: number): void {
    // Khung quá dài là do chuyển cửa sổ hay máy bận một nhịp, không phải do đồ hoạ nặng
    if (this.quality !== 'auto' || frame > 0.4) return;
    this.average += (frame - this.average) * 0.06;
    this.slow = this.average > 1 / 50 ? this.slow + frame : 0;
    if (this.slow > 1.2 && this.scale > 0.55) {
      this.scale = Math.max(0.55, this.scale - 0.15);
      this.slow = 0;
      this.apply();
    }
  }
}
