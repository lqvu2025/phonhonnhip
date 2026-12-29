// Chơi thử tự động các luật chính. Chạy: npm run test:e2e  (cần có bản build trong dist)
import { open, sleep } from './lib.mjs';
const { page, errors, close } = await open();
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'ĐẠT ' : 'HỎNG', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const press = async (k, ms = 60) => { await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); await sleep(120); };

// Lên xuống xe
await ev(() => { const g = __g, v = g.vehicles[0]; g.npcs.npcs.forEach((n) => n.pos.set(100, 0, 100)); g.player.position.set(v.position.x, 0, v.position.z - 2.5); });
await sleep(150);
await page.keyboard.down('KeyE'); await sleep(200);
for (let i = 0; i < 5; i++) await page.keyboard.down('KeyE'); // giữ phím sinh ra nhiều sự kiện lặp
await page.keyboard.up('KeyE');
check('Giữ E chỉ lên xe một lần', await ev(() => !!__g.player.currentVehicle));
const p0 = await ev(() => __g.player.position.toArray());
await page.keyboard.down('KeyW'); await sleep(900);
const speed = await ev(() => __g.player.currentVehicle?.speed ?? 0);
check('Xe chạy khi giữ W', speed > 4, speed.toFixed(1));

// Mất tiêu điểm: tự tạm dừng và nhả phím
await ev(() => window.dispatchEvent(new Event('blur')));
await sleep(150);
check('Rời cửa sổ thì tạm dừng', await ev(() => __g.hud.isPauseOpen()));
const a = await ev(() => __g.player.position.x); await sleep(300);
check('Tạm dừng thì xe đứng yên', a === await ev(() => __g.player.position.x));
await page.keyboard.up('KeyW');
await sleep(200); await press('KeyP');
check('Bấm P chơi tiếp, không kẹt phím W', await ev(() => !__g.hud.isPauseOpen() && __g.player.keys.size === 0));
await press('KeyE');
check('Xuống xe', await ev(() => !__g.player.currentVehicle && __g.player.root.visible), `đi được ${Math.hypot(...(await ev(() => __g.player.position.toArray())).map((v, i) => v - p0[i])).toFixed(1)} m`);

// Đấm rơi xu, nhặt xu
await ev(() => { const g = __g, n = g.npcs.npcs[0]; g.police.officers.forEach((o) => o.pos.set(-100, 0, 100)); g.player.position.set(-26, 0, -12); g.player.heading = 0; n.pos.set(-26, 0, -10.6); n.isHotHeaded = false; n.hitCooldown = 0; g.coinsBefore = g.coins; });
await press('KeyJ'); await sleep(2500);
check('Đấm người thì nhặt được xu', await ev(() => __g.coins > __g.coinsBefore), await ev(() => `${__g.coinsBefore} → ${__g.coins}`));

// Cửa hàng và lưu
await ev(() => { const g = __g; g.police.clearWanted(); g.coins = 500; g.player.position.copy(g.city.funShopTriggerPoint); });
await sleep(150); await press('KeyE');
check('Mở cửa hàng', await ev(() => __g.hud.isShopOpen() && !__g.hud.isPauseOpen()));
await ev(() => { for (const id of ['speed_shoes', 'power_gloves', 'turbo_car']) __g.handleBuyFunItem(id); });
check('Siêu xe nhanh hơn xe thường', await ev(() => __g.unlockedTurboCar.boostSpeed > 34));
await press('Escape');
check('Esc đóng cửa hàng', await ev(() => !__g.hud.isShopOpen()));

// Bị nhiều cảnh sát đánh gục cùng lúc: bản cũ văng lỗi ở đây
await ev(() => { const g = __g; g.police.reportCrime(g.player.position, 160, true); g.player.health = 5; g.police.officers.forEach((o, i) => { o.pos.copy(g.player.position); o.pos.x += Math.cos(i); o.pos.z += Math.sin(i); }); });
await sleep(400);
check('Bị tóm thì hiện bảng, phạt 20%', await ev(() => __g.hud.isBustedOpen() && __g.coins === 240), await ev(() => String(__g.coins)));
await press('Enter');
check('Enter ra khỏi đồn, đầy máu, hết sao', await ev(() => !__g.hud.isBustedOpen() && __g.player.health === 100 && __g.police.wantedStars === 0));

// Trực thăng: đáp lên mái nhà rồi bay tiếp
const heli = await ev(() => { const g = __g, h = g.vehicles.find((v) => v.isHelicopter), b = g.city.mapBuildings.find((m) => m.w === 22 && m.d === 20); g.player.position.copy(h.position); g.player.tryToggleVehicle([h], g.collision); h.position.set(b.x, 40, b.z); return [b.x, b.z]; });
await page.keyboard.down('KeyC'); await sleep(3600); await page.keyboard.up('KeyC');
const h = await ev(() => { const v = __g.player.currentVehicle; return [v.position.x, v.position.y, v.position.z]; });
check('Trực thăng đậu trên mái, không bị hất ra', Math.hypot(h[0] - heli[0], h[2] - heli[1]) < 1 && h[1] > 5, `cao ${h[1].toFixed(1)} m`);

// Giao thông 3 phút mô phỏng: phút cuối xe nào cũng còn chạy
const cars = await ev(() => { const g = __g; g.mode = 'test'; const D = [...g.traffic.drivers.values()].map((d) => ({ v: d.vehicle, m: 0, x: 0, z: 0 })); for (let i = 0; i < 10800; i++) { g.traffic.update(1 / 60, g.collision, g.player.position, g.player.currentVehicle, g.npcs.npcs.map((n) => n.pos)); g.npcs.update(1 / 60, g.collision, g.player.position, false, () => {}); for (const e of D) { const p = e.v.position; if (i > 7200) e.m += Math.hypot(p.x - e.x, p.z - e.z); e.x = p.x; e.z = p.z; } } return D.map((e) => Math.round(e.m)); });
check('Giao thông không kẹt', cars.every((m) => m > 100), cars.join(', '));

// Mở lại game: còn nguyên đồ
await page.reload();
await page.waitForFunction('window.__g && __g.mode === "char_select"', { timeout: 30000 });
check('Mở lại vẫn còn xu và đồ đã mua', await ev(() => __g.coins === 240 && __g.hasSpeedShoes && __g.hasPowerGloves && !!__g.unlockedTurboCar));
check('Không có lỗi trong console', errors.length === 0, errors.slice(0, 3).join(' | '));
await close();
console.log(failed ? `${failed} mục hỏng` : 'Tất cả đều đạt');
process.exit(failed ? 1 : 0);
