/**
 * Bộ tổng hợp âm thanh Web Audio API thuần (không phụ thuộc file âm thanh ngoài):
 * - Còi thổi cảnh sát ("TOÉT! TOÉT!")
 * - Còi hú xe cảnh sát (Wail/Yelp)
 * - Tiếng đấm "bốp" hài hước
 * - Tiếng "ting ting" nhặt tiền xu
 * - Tiếng động cơ ô tô / cánh quạt trực thăng
 * - Tiếng phanh kít drift, tiếng xịt sơn Gara, tiếng "Bị tóm rồi!", tiếng trốn thoát
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;

  // Continuous engine loop
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  // Continuous police siren loop
  private sirenOsc: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenActive = false;
  private sirenTimer = 0;

  // Brake screech cooldown
  private lastBrakeTime = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);
      this.initContinuousNodes();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.45, this.ctx.currentTime, 0.03);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private initContinuousNodes(): void {
    if (!this.ctx || !this.masterGain) return;

    // 1. Động cơ xe / trực thăng
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 240;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineOsc.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);
    this.engineOsc.start();

    // 2. Còi hú xe cảnh sát
    this.sirenOsc = this.ctx.createOscillator();
    this.sirenOsc.type = 'triangle';
    this.sirenOsc.frequency.value = 680;

    this.sirenGain = this.ctx.createGain();
    this.sirenGain.gain.value = 0;

    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(this.masterGain);
    this.sirenOsc.start();
  }

  /**
   * Cập nhật âm thanh động cơ & còi hú theo từng khung hình
   */
  public updateLoops(dt: number, inVehicle: boolean, speedAbs: number, isHeli: boolean, policeSirenOn: boolean): void {
    if (!this.ctx || !this.engineOsc || !this.engineGain || !this.engineFilter || !this.sirenOsc || !this.sirenGain) {
      return;
    }
    const now = this.ctx.currentTime;

    // Động cơ
    if (inVehicle) {
      const targetFreq = isHeli ? 42 + speedAbs * 1.4 : 52 + speedAbs * 4.5;
      const targetFilter = isHeli ? 190 + speedAbs * 6 : 220 + speedAbs * 18;
      const targetVol = isHeli ? 0.16 : 0.08 + Math.min(0.11, speedAbs * 0.0045);
      this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.08);
      this.engineFilter.frequency.setTargetAtTime(targetFilter, now, 0.08);
      this.engineGain.gain.setTargetAtTime(targetVol, now, 0.08);
    } else {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
    }

    // Còi hú cảnh sát (lên xuống mượt kiểu Vice City)
    this.sirenActive = policeSirenOn;
    if (this.sirenActive) {
      this.sirenTimer += dt;
      const wave = (Math.sin(this.sirenTimer * 4.8) + 1) * 0.5;
      const sirenFreq = 640 + wave * 560;
      this.sirenOsc.frequency.setTargetAtTime(sirenFreq, now, 0.04);
      this.sirenGain.gain.setTargetAtTime(0.13, now, 0.06);
    } else {
      this.sirenGain.gain.setTargetAtTime(0, now, 0.1);
    }
  }

  /** Tiếng còi thổi cảnh sát "TOÉT! TOÉT!" */
  public playPoliceWhistle(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const makeBlast = (startOffset: number, dur: number) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(2880, now + startOffset);
      osc.frequency.linearRampToValueAtTime(3120, now + startOffset + dur * 0.7);

      lfo.frequency.value = 34; // Hiệu ứng bi còi rung
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.linearRampToValueAtTime(0.32, now + startOffset + 0.02);
      gain.gain.setValueAtTime(0.28, now + startOffset + dur - 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now + startOffset);
      lfo.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
      lfo.stop(now + startOffset + dur + 0.02);
    };

    makeBlast(0, 0.2);
    makeBlast(0.26, 0.28);
  }

  /** Tiếng đấm "BỐP!" hài hước */
  public playPunch(hit = true, superPower = false): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // 1. Tiếng vung tay / va chạm trầm
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = hit ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(hit ? (superPower ? 240 : 190) : 340, now);
    osc.frequency.exponentialRampToValueAtTime(hit ? 46 : 120, now + (hit ? 0.16 : 0.1));

    gain.gain.setValueAtTime(hit ? 0.55 : 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (hit ? 0.18 : 0.11));

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);

    // 2. Pop hoạt hình khi trúng đích
    if (hit) {
      this.playNoiseBurst(0.075, 1100, superPower ? 0.42 : 0.28);
    }
  }

  /** Tiếng "TING TING!" nhặt tiền xu vàng */
  public playCoinPickup(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [987.77, 1318.51]; // B5 -> E6
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.07;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  /** Tiếng phanh drift "kít!" */
  public playBrakeScreech(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBrakeTime < 0.28) return;
    this.lastBrakeTime = now;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.linearRampToValueAtTime(740, now + 0.18);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1350;
    filter.Q.value = 5;

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** Tiếng còi xe vui / báo động cướp xe */
  public playCarHorn(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const freq of [392, 493.88]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.24);
    }
  }

  /** Tiếng xịt sơn + sáng lấp lánh tại Gara Đổi Màu */
  public playSpraySuccess(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    this.playNoiseBurst(0.32, 2600, 0.22);
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + 0.14 + idx * 0.065;
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }

  /** Tiếng mua đồ vui / trốn thoát thành công */
  public playVictoryChime(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.08;
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.25, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    });
  }

  /** Tiếng hài hước "BỊ TÓM RỒI!" (wah-wah-waaah) */
  public playBustedJingle(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [
      { f: 392, dur: 0.22, off: 0 },
      { f: 369.99, dur: 0.22, off: 0.24 },
      { f: 349.23, dur: 0.22, off: 0.48 },
      { f: 311.13, dur: 0.55, off: 0.72 },
    ];
    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 950;
      osc.frequency.setValueAtTime(n.f, now + n.off);
      osc.frequency.linearRampToValueAtTime(n.f * 0.94, now + n.off + n.dur);
      gain.gain.setValueAtTime(0.22, now + n.off);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.off + n.dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + n.off);
      osc.stop(now + n.off + n.dur + 0.03);
    }
  }

  /** Tiếng nhảy vui nhộn */
  public playJump(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  private playNoiseBurst(duration: number, filterFreq: number, volume: number): void {
    if (!this.ctx || !this.masterGain) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;

    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + duration + 0.01);
  }
}
