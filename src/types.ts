export type ModelSlotKey =
  | 'player_male'
  | 'player_female'
  | 'police'
  | 'npc_1'
  | 'npc_2'
  | 'npc_3'
  | 'car_civilian_1'
  | 'car_civilian_2'
  | 'car_police'
  | 'car_truck'
  | 'car_ambulance'
  | 'helicopter';

export type AssetCategory = 'character' | 'vehicle';

export type AnimState = 'idle' | 'walk' | 'run' | 'attack' | 'hit';

export interface ModelSlotConfig {
  key: ModelSlotKey;
  label: string;
  file: string;
  category: AssetCategory;
  targetSize: number; // 1.75m height for characters, length in meters for vehicles
}

export const MODEL_SLOTS: ModelSlotConfig[] = [
  { key: 'player_male', label: 'Nhân vật Nam', file: 'player_male.glb', category: 'character', targetSize: 1.75 },
  { key: 'player_female', label: 'Nhân vật Nữ', file: 'player_female.glb', category: 'character', targetSize: 1.75 },
  { key: 'police', label: 'Cảnh sát', file: 'police.glb', category: 'character', targetSize: 1.75 },
  { key: 'npc_1', label: 'Người đi đường 1', file: 'npc_1.glb', category: 'character', targetSize: 1.75 },
  { key: 'npc_2', label: 'Người đi đường 2', file: 'npc_2.glb', category: 'character', targetSize: 1.75 },
  { key: 'npc_3', label: 'Người đi đường 3', file: 'npc_3.glb', category: 'character', targetSize: 1.75 },
  { key: 'car_civilian_1', label: 'Ô tô dân dụng 1', file: 'car_civilian_1.glb', category: 'vehicle', targetSize: 4.2 },
  { key: 'car_civilian_2', label: 'Ô tô thể thao 2', file: 'car_civilian_2.glb', category: 'vehicle', targetSize: 4.2 },
  { key: 'car_police', label: 'Xe cảnh sát', file: 'car_police.glb', category: 'vehicle', targetSize: 4.4 },
  { key: 'car_truck', label: 'Xe tải', file: 'car_truck.glb', category: 'vehicle', targetSize: 6.2 },
  { key: 'car_ambulance', label: 'Xe cấp cứu', file: 'car_ambulance.glb', category: 'vehicle', targetSize: 5.0 },
  { key: 'helicopter', label: 'Trực thăng', file: 'helicopter.glb', category: 'vehicle', targetSize: 8.5 },
];

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  tag: 'building' | 'prop' | 'boundary';
}

export interface CityZone {
  id: 'plaza' | 'police_station' | 'pay_n_spray' | 'park' | 'fun_shop' | 'helipad';
  name: string;
  shortLabel: string;
  icon: string;
  color: string;
  x: number;
  z: number;
  radius: number;
}
