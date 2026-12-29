#!/usr/bin/env node
/**
 * Sketchfab Asset Fetcher for "Phố Nhộn Nhịp"
 *
 * Cách dùng:
 *   npm run fetch-assets                          # Tải theo assets-manifest.json (hoặc tự tìm nếu chưa có)
 *   npm run fetch-assets:force                    # Tải lại tất cả model từ UID hiện có
 *   npm run fetch-assets:research                 # Tìm mới lại toàn bộ model trên Sketchfab
 *   node scripts/fetch-sketchfab.mjs --slot=police --research  # Chỉ tìm lại 1 slot cụ thể
 *
 * Để tự đổi model: mở `assets-manifest.json`, thay đổi trường `uid` của slot muốn đổi,
 * rồi chạy lại `npm run fetch-assets`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const MANIFEST_PATH = path.join(ROOT_DIR, 'assets-manifest.json');
const MODELS_DIR = path.join(ROOT_DIR, 'public', 'assets', 'models');
const STATE_PATH = path.join(MODELS_DIR, '.download-state.json');

const API_BASE = 'https://api.sketchfab.com/v3';
const MAX_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
const MIN_SIZE_BYTES = 15 * 1024; // 15 KB (loại file lỗi/rỗng)

// Các từ khóa cần tránh để đảm bảo thân thiện trẻ em & đúng 1 đối tượng hoàn chỉnh
const GLOBAL_BANNED_TERMS = [
  'blood',
  'gore',
  'zombie',
  'corpse',
  'dead',
  'monster',
  'demon',
  'skeleton',
  'skull',
  'nsfw',
  'nude',
  'naked',
  'bikini',
  'lingerie',
  'sexy',
  'erotic',
  'weapon',
  'gun',
  'rifle',
  'pistol',
  'sword',
  'knife',
  'pack',
  'bundle',
  'collection',
  'kit',
  'diorama',
  'scene',
  'city',
  'street',
  'station',
  'building',
  'interior',
  'wreck',
  'wrecked',
  'destroyed',
  'damaged',
  'burnt',
  'crashed',
  'rusty',
  'abandoned',
  'characters',
  'cars',
  'vehicles',
  'people',
  'npcs',
  'crowd',
  'multiple',
  'set',
  'assets',
];

const CHARACTER_BANNED_TERMS = [
  'head',
  'bust',
  'face',
  'portrait',
  'hat',
  'helmet',
  'cap',
  'badge',
  'uniform only',
  'shirt',
  'jacket',
  'shoes',
  'hand',
  'arm',
  'leg',
  'car',
  'truck',
  'bike',
  'motorcycle',
  'van',
  'helicopter',
  'robot',
  'mech',
  'alien',
  'anime',
  'chibi',
  'lego',
  'minecraft',
  'roblox',
  'statue',
  'mannequin',
  'armor',
  'knight',
  'soldier',
  'military',
  'swat',
  'fox',
  'pig',
  'cat',
  'dog',
  'wolf',
  'bear',
  'bunny',
  'rabbit',
  'cow',
  'animal',
  'furry',
  'warrior',
  'goblin',
  'slayer',
  'elf',
  'orc',
  'witch',
  'wizard',
  'fairy',
  'dragon',
  'cyberpunk',
  'scifi',
  'sci-fi',
  'fantasy',
  'superhero',
  'doll',
  'plush',
  'mascot',
  'clown',
  'pirate',
  'ninja',
  'samurai',
  'astronaut',
  'vampire',
  'ghost',
  'mummy',
];

const VEHICLE_BANNED_TERMS = [
  'wheel',
  'tire',
  'tyre',
  'rim',
  'engine',
  'seat',
  'steering',
  'dashboard',
  'cockpit',
  'siren',
  'lightbar',
  'logo',
  'emblem',
  'garage',
  'parking',
  'road',
  'sign',
  'toy',
  'rc ',
  'lego',
  'minecraft',
  'chassis',
  'frame',
  'door',
  'bumper',
  'mirror',
  'tank',
  'bus',
  'train',
  'plane',
  'boat',
  'ship',
  'motorcycle',
  'bicycle',
  'character',
  'officer',
  'cybertruck',
  'monster truck',
  'military',
  'apache',
  'gunship',
  'war',
  'missile',
];

/**
 * Định nghĩa 9 slot model bắt buộc theo yêu cầu
 */
const MODEL_SLOTS = [
  {
    key: 'player_male',
    file: 'player_male.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Nhân vật nam tả thực tầm trung, trang phục đời thường (ưu tiên có xương/animation)',
    preferAnimated: true,
    queries: [
      { q: 'casual man character rigged', animated: true },
      { q: 'male character walk idle', animated: true },
      { q: 'boy casual character', animated: true },
      { q: 'casual man character low poly', animated: false },
      { q: 'young man casual 3d character', animated: false },
    ],
    positiveTerms: ['man', 'male', 'boy', 'guy', 'casual', 'character', 'human', 'rigged', 'walk', 'idle'],
  },
  {
    key: 'player_female',
    file: 'player_female.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Nhân vật nữ tả thực tầm trung, trang phục đời thường (ưu tiên có xương/animation)',
    preferAnimated: true,
    queries: [
      { q: 'casual woman character rigged', animated: true },
      { q: 'female character walk idle', animated: true },
      { q: 'girl casual character', animated: true },
      { q: 'casual woman character low poly', animated: false },
      { q: 'young woman casual 3d character', animated: false },
    ],
    positiveTerms: ['woman', 'female', 'girl', 'lady', 'casual', 'character', 'human', 'rigged', 'walk', 'idle'],
  },
  {
    key: 'police',
    file: 'police.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Nhân vật cảnh sát mặc đồng phục',
    preferAnimated: true,
    queries: [
      { q: 'police officer character', animated: true },
      { q: 'policeman character', animated: true },
      { q: 'police officer character', animated: false },
      { q: 'policeman low poly', animated: false },
      { q: 'cop character', animated: false },
    ],
    positiveTerms: ['police', 'policeman', 'officer', 'cop', 'uniform', 'character', 'guard'],
  },
  {
    key: 'npc_1',
    file: 'npc_1.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Người đi đường #1 (nam/nữ đời thường)',
    preferAnimated: true,
    queries: [
      { q: 'pedestrian character', animated: true },
      { q: 'citizen character', animated: true },
      { q: 'casual person character', animated: true },
      { q: 'pedestrian man low poly', animated: false },
      { q: 'civilian character', animated: false },
    ],
    positiveTerms: ['pedestrian', 'citizen', 'civilian', 'person', 'man', 'casual', 'human', 'character'],
  },
  {
    key: 'npc_2',
    file: 'npc_2.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Người đi đường #2 (nữ đời thường)',
    preferAnimated: true,
    queries: [
      { q: 'woman walking character', animated: true },
      { q: 'female citizen character', animated: true },
      { q: 'girl character rigged', animated: true },
      { q: 'woman casual low poly', animated: false },
      { q: 'female pedestrian', animated: false },
    ],
    positiveTerms: ['woman', 'female', 'girl', 'lady', 'casual', 'walking', 'citizen', 'character'],
  },
  {
    key: 'npc_3',
    file: 'npc_3.glb',
    category: 'character',
    targetHeight: 1.75,
    description: 'Người đi đường #3 (nam/nữ phong cách khác)',
    preferAnimated: true,
    queries: [
      { q: 'businessman character', animated: true },
      { q: 'tourist character', animated: true },
      { q: 'worker character', animated: true },
      { q: 'businessman low poly', animated: false },
      { q: 'man hoodie character', animated: false },
    ],
    positiveTerms: ['businessman', 'worker', 'tourist', 'hoodie', 'man', 'woman', 'character', 'person'],
  },
  {
    key: 'car_civilian_1',
    file: 'car_civilian_1.glb',
    category: 'vehicle',
    targetLength: 4.2,
    description: 'Ô tô dân dụng #1 (sedan/hatchback)',
    preferAnimated: false,
    queries: [
      { q: 'sedan car low poly', animated: false },
      { q: 'city car low poly', animated: false },
      { q: 'compact car game ready', animated: false },
    ],
    positiveTerms: ['sedan', 'car', 'hatchback', 'city', 'coupe', 'vehicle', 'auto', 'low poly'],
  },
  {
    key: 'car_civilian_2',
    file: 'car_civilian_2.glb',
    category: 'vehicle',
    targetLength: 4.2,
    description: 'Ô tô dân dụng #2 (convertible / thể thao / SUV kiểu Vice City)',
    preferAnimated: false,
    queries: [
      { q: 'retro sports car low poly', animated: false },
      { q: 'convertible car low poly', animated: false },
      { q: 'suv car low poly', animated: false },
      { q: 'sports car game ready', animated: false },
    ],
    positiveTerms: ['sports', 'convertible', 'retro', 'suv', 'coupe', 'car', 'vehicle', 'muscle'],
  },
  {
    key: 'car_police',
    file: 'car_police.glb',
    category: 'vehicle',
    targetLength: 4.4,
    description: 'Xe cảnh sát tuần tra (mô hình chi tiết, kiểu sedan/cruiser chuẩn)',
    preferAnimated: false,
    excludeUids: ['987ac49f178d4fdb82ded6988a9e96e6'],
    minFaces: 4000,
    queries: [
      { q: 'police cruiser car', animated: false },
      { q: 'police interceptor sedan', animated: false },
      { q: 'american police car', animated: false },
      { q: 'police patrol car 3d', animated: false },
    ],
    positiveTerms: ['police', 'patrol', 'cruiser', 'interceptor', 'crown', 'sedan', 'car', 'nypd', 'lapd'],
  },
  {
    key: 'car_truck',
    file: 'car_truck.glb',
    category: 'vehicle',
    targetLength: 6.2,
    description: 'Xe tải thùng chở hàng dân dụng',
    preferAnimated: false,
    minFaces: 2000,
    queries: [
      { q: 'box truck delivery', animated: false },
      { q: 'cargo truck 3d', animated: false },
      { q: 'freight delivery truck', animated: false },
      { q: 'isuzu truck', animated: false },
    ],
    positiveTerms: ['box', 'cargo', 'delivery', 'freight', 'lorry', 'isuzu', 'truck'],
  },
  {
    key: 'car_ambulance',
    file: 'car_ambulance.glb',
    category: 'vehicle',
    targetLength: 5.0,
    description: 'Xe cấp cứu (Ambulance)',
    preferAnimated: false,
    minFaces: 2500,
    queries: [
      { q: 'ambulance vehicle', animated: false },
      { q: 'ambulance van 3d', animated: false },
      { q: 'emergency ambulance car', animated: false },
    ],
    positiveTerms: ['ambulance', 'emergency', 'ems', 'medical', 'van', 'rescue', 'vehicle'],
  },
  {
    key: 'helicopter',
    file: 'helicopter.glb',
    category: 'vehicle',
    targetLength: 8.5,
    description: 'Máy bay trực thăng dân dụng / cảnh sát',
    preferAnimated: false,
    minFaces: 2500,
    queries: [
      { q: 'police helicopter', animated: false },
      { q: 'civilian helicopter', animated: false },
      { q: 'rescue helicopter', animated: false },
      { q: 'bell helicopter 3d', animated: false },
    ],
    positiveTerms: ['helicopter', 'chopper', 'heli', 'police', 'rescue', 'bell', 'civilian', 'aircraft'],
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatMB(bytes) {
  if (!bytes || Number.isNaN(bytes)) return '? MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function fetchJson(url, token, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: `Token ${token}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 429) {
      const waitMs = 2000 * attempt;
      console.warn(`  ⏳ Sketchfab giới hạn tốc độ (429), đợi ${waitMs}ms rồi thử lại...`);
      await sleep(waitMs);
      continue;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} (${url}): ${text.slice(0, 200)}`);
    }

    return res.json();
  }
  throw new Error(`Quá số lần thử lại cho URL: ${url}`);
}

function parseArgs(argv) {
  const flags = {
    force: false,
    research: false,
    dryRun: false,
    slot: null,
  };
  for (const arg of argv.slice(2)) {
    if (arg === '--force') flags.force = true;
    else if (arg === '--research') flags.research = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg.startsWith('--slot=')) flags.slot = arg.slice('--slot='.length).trim();
  }
  return flags;
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return {
      _comment:
        'Danh sách model Sketchfab đã chọn cho Phố Nhộn Nhịp. Bạn có thể đổi bất kỳ `uid` nào rồi chạy `npm run fetch-assets` để tải model mới.',
      updatedAt: new Date().toISOString(),
      models: {},
    };
  }
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch (err) {
    console.warn(`⚠️ Không đọc được ${MANIFEST_PATH}, sẽ tạo mới:`, err.message);
    return {
      _comment:
        'Danh sách model Sketchfab đã chọn cho Phố Nhộn Nhịp. Bạn có thể đổi bất kỳ `uid` nào rồi chạy `npm run fetch-assets` để tải model mới.',
      updatedAt: new Date().toISOString(),
      models: {},
    };
  }
}

function saveManifest(manifest) {
  manifest.updatedAt = new Date().toISOString();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

function loadDownloadState() {
  if (!fs.existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveDownloadState(state) {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function containsBannedTerm(text, extraTerms) {
  const lower = ` ${text.toLowerCase()} `;
  for (const term of [...GLOBAL_BANNED_TERMS, ...extraTerms]) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i');
    if (regex.test(lower)) return term;
  }
  return null;
}

function scoreCandidate(model, slot) {
  if (!model || !model.uid || !model.isDownloadable || model.isAgeRestricted) {
    return -Infinity;
  }
  if (slot.excludeUids?.includes(model.uid)) {
    return -Infinity;
  }

  const name = model.name || '';
  const tags = Array.isArray(model.tags) ? model.tags.map((t) => t.name || t.slug || '').join(' ') : '';
  const combined = `${name} ${tags}`;

  const extraBanned = slot.category === 'character' ? CHARACTER_BANNED_TERMS : VEHICLE_BANNED_TERMS;
  const banned = containsBannedTerm(name, extraBanned);
  if (banned) return -Infinity;

  // Cho phép một số từ trong tag rộng hơn, chỉ loại từ nhạy cảm toàn cục trong tags
  if (containsBannedTerm(tags, ['nsfw', 'nude', 'blood', 'gore', 'zombie', 'pack', 'bundle'])) {
    return -Infinity;
  }

  const faceCount = model.faceCount ?? 0;
  const minFaces = slot.minFaces ?? 50;
  if (faceCount <= minFaces || faceCount > 95000) {
    return -Infinity;
  }

  // Kiểm tra dung lượng GLB trong metadata search (nếu API trả về archives)
  const glbArchiveSize = model.archives?.glb?.size;
  if (glbArchiveSize && (glbArchiveSize > MAX_SIZE_BYTES || glbArchiveSize < MIN_SIZE_BYTES)) {
    return -Infinity;
  }

  let score = 0;

  // Điểm khớp từ khóa tích cực trong tên
  const lowerName = name.toLowerCase();
  for (const term of slot.positiveTerms) {
    if (lowerName.includes(term)) score += 18;
    else if (combined.toLowerCase().includes(term)) score += 5;
  }

  // Đặc thù từng loại phương tiện bắt buộc khớp đúng tên
  if (slot.key === 'car_police' && !/(police|cop|patrol|cruiser|interceptor|nypd|lapd)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'car_police' && /(helicopter|heli|truck|van|bus|bike|motorcycle|station)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'car_truck' && !/(truck|lorry|cargo|delivery|freight|isuzu)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'car_truck' && /(pickup|fire|garbage|tow|cement|crane|tank)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'car_ambulance' && !/(ambulance|ems)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'helicopter' && !/(helicopter|chopper|heli|bell|ec135|uh-?1|r44|as350|s-?76)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key === 'police' && !/(police|policeman|officer|cop|guard)/i.test(lowerName)) {
    return -Infinity;
  }
  if (slot.key.startsWith('car_civilian') && /(police|ambulance|fire|taxi|truck|helicopter)/i.test(lowerName)) {
    return -Infinity;
  }

  // Đảm bảo đúng giới tính cho nhân vật chính
  if (slot.key === 'player_male') {
    if (/\b(woman|female|girl|lady|mom|mother|hijab|sister|princess)\b/i.test(lowerName)) {
      return -Infinity;
    }
    if (!/\b(man|male|boy|guy|dude|mr|gentleman|mens|he)\b/i.test(lowerName)) {
      score -= 30;
    }
  }
  if (slot.key === 'player_female') {
    if (/\b(man|male|boy|guy|dude|dad|father|gentleman)\b/i.test(lowerName)) {
      return -Infinity;
    }
    if (!/\b(woman|female|girl|lady|ms|miss|she|sara|anna|lisa|emma|mia|kate|claire)\b/i.test(lowerName)) {
      score -= 30;
    }
  }

  // Ưu tiên animation cho nhân vật
  const animCount = model.animationCount ?? 0;
  if (slot.preferAnimated && animCount > 0) {
    score += 45 + Math.min(animCount, 8) * 5;
  }

  // Ưu tiên số lượng polygon vừa phải (low/mid-poly mượt trên PC)
  if (faceCount >= 800 && faceCount <= 25000) score += 25;
  else if (faceCount <= 50000) score += 12;
  else score -= 10;

  // Ưu tiên dung lượng nhẹ nếu có thông tin
  if (glbArchiveSize) {
    if (glbArchiveSize <= 5 * 1024 * 1024) score += 20;
    else if (glbArchiveSize <= 10 * 1024 * 1024) score += 10;
  }

  // Điểm cộng chất lượng cộng đồng nhẹ
  score += Math.min(Math.log10((model.likeCount ?? 0) + 1) * 8, 20);
  if (model.staffpickedAt) score += 10;

  return score;
}

async function searchCandidates(slot, token, usedUids) {
  const seen = new Set();
  const candidates = [];

  for (const queryObj of slot.queries) {
    const params = new URLSearchParams({
      type: 'models',
      downloadable: 'true',
      file_format: 'glb',
      q: queryObj.q,
      count: '24',
      max_face_count: '80000',
    });
    if (queryObj.animated) {
      params.set('animated', 'true');
    }

    const url = `${API_BASE}/search?${params.toString()}`;
    try {
      const data = await fetchJson(url, token);
      const results = Array.isArray(data.results) ? data.results : [];
      for (const m of results) {
        if (!m?.uid || seen.has(m.uid) || usedUids.has(m.uid)) continue;
        seen.add(m.uid);
        const score = scoreCandidate(m, slot);
        if (score > -Infinity) {
          candidates.push({ model: m, score, query: queryObj.q });
        }
      }
    } catch (err) {
      const detail = err?.cause?.message ? `${err.message} (${err.cause.message})` : err.message;
      console.warn(`  ⚠️ Lỗi tìm kiếm "${queryObj.q}": ${detail}`);
    }

    await sleep(300);

    // Nếu đã có đủ ứng viên tốt (đặc biệt có animation cho nhân vật), dừng tìm thêm query phụ
    const strongMatches = candidates.filter((c) => c.score >= 60);
    if (strongMatches.length >= 6) break;
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

async function getModelDetails(uid, token) {
  return fetchJson(`${API_BASE}/models/${uid}`, token);
}

async function getDownloadInfo(uid, token) {
  return fetchJson(`${API_BASE}/models/${uid}/download`, token);
}

function isValidGlbBuffer(buf) {
  // GLB header bắt đầu bằng 4 byte ASCII "glTF" (0x67 0x6C 0x54 0x46)
  return buf.length >= 12 && buf[0] === 0x67 && buf[1] === 0x6c && buf[2] === 0x54 && buf[3] === 0x46;
}

async function downloadGlbForUid(uid, destPath, token) {
  const dlInfo = await getDownloadInfo(uid, token);
  const glbEntry = dlInfo.glb;

  if (!glbEntry || !glbEntry.url) {
    throw new Error(`Model ${uid} không có định dạng GLB tải trực tiếp.`);
  }

  if (glbEntry.size && glbEntry.size > MAX_SIZE_BYTES) {
    throw new Error(`Model ${uid} quá nặng (${formatMB(glbEntry.size)} > 15 MB).`);
  }

  if (glbEntry.size && glbEntry.size < MIN_SIZE_BYTES) {
    throw new Error(`Model ${uid} quá nhỏ/không hợp lệ (${glbEntry.size} bytes).`);
  }

  const res = await fetch(glbEntry.url);
  if (!res.ok) {
    throw new Error(`Tải file GLB thất bại (HTTP ${res.status})`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length > MAX_SIZE_BYTES) {
    throw new Error(`File tải về vượt quá 15 MB (${formatMB(buffer.length)}).`);
  }

  if (!isValidGlbBuffer(buffer)) {
    throw new Error(`File tải về không phải định dạng nhị phân .glb hợp lệ.`);
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, destPath);

  return {
    sizeBytes: buffer.length,
    expires: glbEntry.expires ?? null,
  };
}

function buildManifestEntry(slot, model, sizeBytes, query) {
  return {
    uid: model.uid,
    file: slot.file,
    category: slot.category,
    description: slot.description,
    name: model.name || slot.key,
    author: model.user?.displayName || model.user?.username || 'Unknown',
    license: model.license?.label || model.license?.slug || 'Unknown',
    viewerUrl: model.viewerUrl || `https://sketchfab.com/3d-models/${model.uid}`,
    sizeBytes,
    sizeMB: Number((sizeBytes / (1024 * 1024)).toFixed(2)),
    faceCount: model.faceCount ?? null,
    vertexCount: model.vertexCount ?? null,
    animationCount: model.animationCount ?? 0,
    query: query || 'manual-uid',
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  loadEnv(ENV_PATH);
  const flags = parseArgs(process.argv);

  const token = process.env.SKETCHFAB_API_TOKEN?.trim();
  if (!token || token === 'your_token_here') {
    console.error('❌ Thiếu SKETCHFAB_API_TOKEN trong file .env!');
    console.error('   Hãy sao chép .env.example thành .env và điền token Sketchfab của bạn.');
    process.exit(1);
  }

  console.log('🚀 Phố Nhộn Nhịp — Công cụ tải Model 3D từ Sketchfab API v3');
  console.log(`   Thư mục lưu model: ${path.relative(ROOT_DIR, MODELS_DIR)}`);
  console.log(`   Giới hạn dung lượng: < ${formatMB(MAX_SIZE_BYTES)} / model\n`);

  const manifest = loadManifest();
  const downloadState = loadDownloadState();

  const slotsToProcess = flags.slot
    ? MODEL_SLOTS.filter((s) => s.key === flags.slot)
    : MODEL_SLOTS;

  if (slotsToProcess.length === 0) {
    console.error(`❌ Không tìm thấy slot "${flags.slot}". Các slot hợp lệ: ${MODEL_SLOTS.map((s) => s.key).join(', ')}`);
    process.exit(1);
  }

  // Ghi nhận các UID đang dùng bởi các slot khác để tránh trùng lặp
  const usedUids = new Set();
  for (const s of MODEL_SLOTS) {
    const existing = manifest.models?.[s.key];
    if (existing?.uid && (!flags.research || (flags.slot && s.key !== flags.slot))) {
      usedUids.add(existing.uid);
    }
  }

  const summary = [];

  for (const slot of slotsToProcess) {
    const destPath = path.join(MODELS_DIR, slot.file);
    const existingEntry = manifest.models?.[slot.key];
    const cachedUid = downloadState[slot.key]?.uid;

    console.log(`📦 [${slot.key}] → ${slot.file} (${slot.description})`);

    // Trường hợp 0: Slot dùng nguồn local / Microsoft Rocketbox đã cài sẵn
    if (!flags.research && existingEntry?.source === 'microsoft-rocketbox' && fs.existsSync(destPath)) {
      const size = fs.statSync(destPath).size;
      console.log(`   ✅ Đang dùng model tả thực ${existingEntry.name} (${formatMB(size)}, anim: ${existingEntry.animationCount ?? 0}) — giữ nguyên.\n`);
      summary.push({ key: slot.key, status: 'cached', entry: existingEntry });
      continue;
    }

    // Trường hợp 1: Đã có UID trong assets-manifest.json và không yêu cầu --research
    if (!flags.research && existingEntry?.uid) {
      const fileExists = fs.existsSync(destPath);
      const uidUnchanged = cachedUid === existingEntry.uid;

      if (fileExists && uidUnchanged && !flags.force) {
        const size = fs.statSync(destPath).size;
        console.log(`   ✅ Đã có sẵn (${existingEntry.name} | ${formatMB(size)} | anim: ${existingEntry.animationCount ?? 0}) — bỏ qua.\n`);
        summary.push({ key: slot.key, status: 'cached', entry: existingEntry });
        continue;
      }

      if (flags.dryRun) {
        console.log(`   🔎 [dry-run] Sẽ tải từ UID đã cấu hình: ${existingEntry.uid}\n`);
        continue;
      }

      console.log(`   ⬇️  Đang tải từ UID trong manifest: ${existingEntry.uid}...`);
      try {
        const modelDetails = await getModelDetails(existingEntry.uid, token);
        const { sizeBytes } = await downloadGlbForUid(existingEntry.uid, destPath, token);
        const updatedEntry = buildManifestEntry(slot, modelDetails, sizeBytes, existingEntry.query);
        manifest.models[slot.key] = updatedEntry;
        downloadState[slot.key] = { uid: updatedEntry.uid, downloadedAt: new Date().toISOString() };
        saveManifest(manifest);
        saveDownloadState(downloadState);
        console.log(
          `   ✅ Đã tải: "${updatedEntry.name}" (${formatMB(sizeBytes)}, ${updatedEntry.faceCount ?? '?'} faces, ${updatedEntry.animationCount} anims)\n`
        );
        summary.push({ key: slot.key, status: 'downloaded', entry: updatedEntry });
        await sleep(400);
        continue;
      } catch (err) {
        console.error(`   ❌ Tải UID ${existingEntry.uid} thất bại: ${err.message}`);
        console.log(`   🔄 Chuyển sang tự động tìm model thay thế trên Sketchfab...`);
      }
    }

    // Trường hợp 2: Tìm mới trên Sketchfab API v3
    console.log(`   🔍 Đang tìm model phù hợp trên Sketchfab...`);
    const candidates = await searchCandidates(slot, token, usedUids);

    if (candidates.length === 0) {
      console.error(`   ❌ Không tìm thấy model phù hợp cho ${slot.key} (game sẽ dùng mesh dự phòng).\n`);
      summary.push({ key: slot.key, status: 'failed', entry: null });
      continue;
    }

    if (flags.dryRun) {
      const top = candidates.slice(0, 3);
      for (const c of top) {
        console.log(
          `   🔎 [dry-run] score=${c.score.toFixed(1)} | ${c.model.uid} | "${c.model.name}" | faces=${c.model.faceCount} | anim=${c.model.animationCount ?? 0}`
        );
      }
      console.log('');
      continue;
    }

    let downloaded = false;
    for (const candidate of candidates.slice(0, 8)) {
      const m = candidate.model;
      console.log(
        `   ⬇️  Thử tải: "${m.name}" (uid=${m.uid}, faces=${m.faceCount}, anim=${m.animationCount ?? 0})...`
      );
      try {
        const { sizeBytes } = await downloadGlbForUid(m.uid, destPath, token);
        const entry = buildManifestEntry(slot, m, sizeBytes, candidate.query);
        manifest.models[slot.key] = entry;
        downloadState[slot.key] = { uid: m.uid, downloadedAt: new Date().toISOString() };
        usedUids.add(m.uid);
        saveManifest(manifest);
        saveDownloadState(downloadState);
        console.log(
          `   ✅ Thành công! ${slot.file} (${formatMB(sizeBytes)}, ${entry.faceCount} faces, ${entry.animationCount} anims) — ${entry.viewerUrl}\n`
        );
        summary.push({ key: slot.key, status: 'downloaded', entry });
        downloaded = true;
        break;
      } catch (err) {
        console.warn(`   ⚠️ Bỏ qua ${m.uid}: ${err.message}`);
      }
      await sleep(350);
    }

    if (!downloaded) {
      console.error(`   ❌ Không tải được ứng viên nào cho ${slot.key}.\n`);
      summary.push({ key: slot.key, status: 'failed', entry: null });
    }

    await sleep(400);
  }

  console.log('============================================================');
  console.log('📋 TỔNG KẾT TẢI MODEL SKETCHFAB:');
  for (const item of summary) {
    if (item.entry) {
      const e = item.entry;
      console.log(
        `  • ${item.key.padEnd(15)} | ${item.status.padEnd(10)} | ${String(e.sizeMB).padStart(5)} MB | anim:${String(e.animationCount).padStart(2)} | ${e.name}`
      );
    } else {
      console.log(`  • ${item.key.padEnd(15)} | FAILED     | (sẽ dùng Fallback mesh)`);
    }
  }
  console.log(`\n📄 Manifest đã lưu tại: ${path.relative(ROOT_DIR, MANIFEST_PATH)}`);
}

main().catch((err) => {
  console.error('💥 Lỗi không mong muốn:', err);
  process.exit(1);
});
