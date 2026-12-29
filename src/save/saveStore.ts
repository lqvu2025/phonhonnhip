import type { ModelSlotKey } from '../types';

export type Quality = 'auto' | 'low' | 'high';

export interface SaveData {
  coins: number;
  speedShoes: boolean;
  powerGloves: boolean;
  turboCar: boolean;
  character: Extract<ModelSlotKey, 'player_male' | 'player_female'>;
  muted: boolean;
  night: boolean;
  quality: Quality;
}

interface DesktopBridge {
  load(): string | null;
  write(json: string): boolean;
  quit(): void;
}

const KEY = 'pho-nhon-nhip-save';
export const desktop = (window as unknown as { desktopGame?: DesktopBridge }).desktopGame;

export const DEFAULT_SAVE: SaveData = {
  coins: 30,
  speedShoes: false,
  powerGloves: false,
  turboCar: false,
  character: 'player_male',
  muted: false,
  night: false,
  quality: 'auto',
};

/** Đọc save; trường nào thiếu hoặc sai kiểu thì lấy mặc định, nên save cũ hay hỏng không làm treo game. */
export function parseSave(raw: string | null): SaveData {
  const d = DEFAULT_SAVE;
  let p: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(raw ?? '{}');
    if (v && typeof v === 'object') p = v as Record<string, unknown>;
  } catch {
    /* save hỏng: dùng mặc định */
  }
  const coins = Number(p.coins);
  return {
    coins: p.coins !== null && p.coins !== undefined && Number.isFinite(coins) ? Math.max(0, Math.floor(coins)) : d.coins,
    speedShoes: p.speedShoes === true,
    powerGloves: p.powerGloves === true,
    turboCar: p.turboCar === true,
    character: p.character === 'player_female' ? 'player_female' : 'player_male',
    muted: p.muted === true,
    night: p.night === true,
    quality: p.quality === 'low' || p.quality === 'high' ? p.quality : 'auto',
  };
}

export function loadSave(): SaveData {
  try {
    return parseSave(desktop ? desktop.load() : localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_SAVE };
  }
}

export function writeSave(data: SaveData): void {
  const json = JSON.stringify(data);
  try {
    if (desktop) desktop.write(json);
    else localStorage.setItem(KEY, json);
  } catch (err) {
    console.warn('[save] Không ghi được tiến trình:', err);
  }
}
