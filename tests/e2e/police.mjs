// Đo và kiểm tra cảnh sát: đi vòng nhà, lục chỗ mất dấu, tỉ lệ thoát. Chạy: npm run test:police
// Mô phỏng nhanh hơn thời gian thật nên không cần chờ game chạy.
import { open } from './lib.mjs';
const { page, errors, close } = await open();
const r = await page.evaluate(() => {
  const g = __g, P = g.police, C = g.collision, dt = 1 / 60;
  g.mode = 'test';
  const p = g.player.position;
  const V = p.constructor;
  let hurt = 0;
  const tick = () => P.update(dt, C, p, null, (d) => { hurt += d; });
  const park = () => { P.clearWanted(); while (P.officers.length > 1) P.scene.remove(P.officers.pop().root); if (!P.officers.length) P.spawnOfficer(0, 0, false); P.ensureReinforcements = () => false; return P.officers[0]; };
  const keepSpawn = P.ensureReinforcements;
  const clear = (a, b) => P.hasLineOfSight(a, new V(b.x, 1.35, b.z), C);
  const out = { around: [], search: null, bots: {} };

  // 1. Người chơi đứng yên sau lưng một toà nhà, một cảnh sát ở mặt đối diện và đã được báo chỗ
  for (const b of g.city.mapBuildings) {
    const o = park();
    const z = b.d / 2 + 3;
    p.set(b.x, 0, b.z + z);
    if (C.isPointBlocked(p.x, p.z, 0.8) || C.isPointBlocked(b.x, b.z - z, 0.8)) continue;
    o.pos.set(b.x, 0, b.z - z); o.state = 'patrol';
    P.reportCrime(p, 20, true);
    let t = 0;
    for (; t < 14; t += dt) { tick(); if (Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 2.3) break; }
    out.around.push(t < 14 ? +t.toFixed(1) : null);
  }

  // Xe cảnh sát ở mặt đường này, người chơi đứng ở mặt đường bên kia dãy nhà
  out.cars = [];
  for (const [x, z] of [[-78, -78], [26, -78], [78, 26], [-78, 26], [26, 78], [-26, 78], [78, 78], [78, -78]]) {
    park(); P.reportCrime(p, 35, true); P.ensureReinforcements = keepSpawn;
    P.ensureReinforcements(p); P.ensureReinforcements = () => false;
    P.officers.forEach((o) => o.pos.set(-110, 0, -110));
    const car = P.patrolCars[0]; car.position.set(x, 0, z - 26); car.speed = 0; car.heading = 1.57;
    p.set(x + 3, 0, z + 21); P.lastKnown.copy(p); P.unseenFor = 0; P.searching = false;
    let t = 0;
    for (; t < 16; t += dt) { P.unseenFor = Math.min(P.unseenFor, 0.5); tick(); if (Math.hypot(car.position.x - p.x, car.position.z - p.z) < 8) break; }
    out.cars.push(t < 16 ? +t.toFixed(1) : null);
  }

  // Thời gian tính của cả đội mỗi khung hình lúc 5 sao, khi đang đuổi vòng quanh nhà
  P.clearWanted(); P.ensureReinforcements = keepSpawn; p.set(-78, 0, -57); P.reportCrime(p, 160, true);
  const cost = []; let inside = 0;
  for (let i = 0; i < 1500; i++) {
    p.set(-78 + Math.cos(i / 160) * 21, 0, -78 + Math.sin(i / 160) * 21);
    const q = performance.now(); tick(); cost.push(performance.now() - q);
    for (const o of P.officers) if (o.pos.y < 0.1 && C.boxes.some((b) => b.tag === 'building' && o.pos.x > b.minX && o.pos.x < b.maxX && o.pos.z > b.minZ && o.pos.z < b.maxZ)) inside++;
  }
  cost.sort((a, b) => a - b);
  out.cost = { giua: +cost[750].toFixed(2), p99: +cost[1485].toFixed(2), max: +cost[1499].toFixed(2) }; out.inside = inside;

  // 2. Bot chạy trốn: chạy theo các ngã tư, né về phía xa cảnh sát nhất, chạy nhanh (Shift) như người chơi thật
  P.ensureReinforcements = keepSpawn;
  const R = [-104, -52, 0, 52, 104];
  const { walkNav } = P;
  // Bot khôn: chọn chỗ khuất mắt cảnh sát và xa họ nhất, không chạy ngang mặt họ, tới nơi hoặc bị thấy lại mới đổi chỗ
  const smart = (points, speed) => {
    P.clearWanted(); hurt = 0; p.set(0, 0, 9); P.reportCrime(p, points, true);
    let path = [], k = 0, think = 0, t = 0, hiddenBefore = false;
    const eyes = () => [...P.officers.map((o) => o.pos), ...P.patrolCars.map((c) => c.position)];
    for (; t < 75; t += dt) {
      think -= dt;
      const hidden = P.isEscaping;
      if (think <= 0 || (k >= path.length && !hidden) || (hiddenBefore && !hidden)) {
        think = hidden ? 4 : 2.2; let best = -1e9; const all = eyes();
        for (let i = 0; i < 24; i++) {
          const a = Math.random() * 6.283, r = 14 + Math.random() * 34, q = walkNav.nearest(p.x + Math.sin(a) * r, p.z + Math.cos(a) * r);
          if (!q) continue;
          let s = Math.random() * 3; let near = 99;
          const L = Math.hypot(q.x - p.x, q.z - p.z) || 1;
          for (const e of all) { const ex = e.x - p.x, ez = e.z - p.z, el = Math.hypot(ex, ez) || 1; if (el < 30 && (ex * (q.x - p.x) + ez * (q.z - p.z)) / el / L > 0.5) s -= 6; const d = Math.hypot(e.x - q.x, e.z - q.z); near = Math.min(near, d); if (d < 38 && C.segmentClear(e.x, e.z, q.x, q.z, 0)) s -= 5; }
          s += Math.min(near, 40) * 0.5;
          if (s > best) { const w = walkNav.path(p.x, p.z, q.x, q.z); if (w) { best = s; path = w; k = 0; } }
        }
      }
      hiddenBefore = hidden;
      const q = path[k];
      if (q) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < 0.6) k++; else { p.x += ((q.x - p.x) / d) * speed * dt; p.z += ((q.z - p.z) / d) * speed * dt; C.resolveCircle(p, 0.45, 1.75); } }
      const res = tick();
      if (res.bustedByHold || hurt >= 100) return { end: 'tóm', t };
      if (res.escapedNow) return { end: 'thoát', t };
    }
    return { end: 'hết giờ', t };
  };
  const run = (points, speed, hide) => {
    P.clearWanted(); hurt = 0;
    p.set(0, 0, 9); P.reportCrime(p, points, true);
    let goal = [2, 2], from = [2, 2], t = 0, seen = 0, idle = 0;
    for (; t < 75; t += dt) {
      const s = P.lastResult ?? null;
      const gx = R[goal[0]] + 5, gz = R[goal[1]] + 5, d = Math.hypot(gx - p.x, gz - p.z);
      const unseen = P.isEscaping;
      if (!(hide && unseen && idle++ > 90)) {
        if (!unseen) idle = 0;
        if (d < 1) {
          const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [goal[0] + a, goal[1] + b]).filter(([a, b]) => R[a] !== undefined && R[b] !== undefined && !(a === from[0] && b === from[1]));
          const near = (q) => Math.min(...P.officers.map((o) => Math.hypot(o.pos.x - R[q[0]], o.pos.z - R[q[1]])), ...P.patrolCars.map((o) => Math.hypot(o.position.x - R[q[0]], o.position.z - R[q[1]])));
          opts.sort((a, b) => near(b) - near(a)); from = goal; goal = opts[0];
        } else { p.x += ((gx - p.x) / d) * speed * dt; p.z += ((gz - p.z) / d) * speed * dt; C.resolveCircle(p, 0.45, 1.75); }
      }
      const res = tick();
      if (!res.escaping) seen += dt;
      if (res.bustedByHold || hurt >= 100) return { end: 'tóm', t, seen };
      if (res.escapedNow) return { end: 'thoát', t, seen };
    }
    return { end: 'hết giờ', t, seen };
  };
  const batch = (name, points, speed, hide, n = 12) => {
    const l = Array.from({ length: n }, () => (hide === 'khôn' ? smart(points, speed) : run(points, speed, hide)));
    const c = (e) => l.filter((x) => x.end === e).length;
    out.bots[name] = { thoat: c('thoát'), tom: c('tóm'), hetGio: c('hết giờ'), giay: +(l.reduce((s, x) => s + x.t, 0) / n).toFixed(0) };
  };
  batch('1 sao, chạy ngoài đường', 13, 10.6, false);
  batch('3 sao, chạy ngoài đường', 70, 10.6, false);
  for (const [n, pts] of [[1, 13], [2, 35], [3, 70], [4, 110], [5, 160]]) batch(`${n} sao, biết trốn sau nhà`, pts, 10.6, 'khôn', n >= 4 ? 28 : 16);
  batch('5 sao, khôn, có giày chạy', 160, 16, 'khôn', 16);
  batch('3 sao, chỉ đi bộ', 70, 6.2, false);
  return out;
});
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'ĐẠT ' : 'HỎNG', name, info); };
const got = (l) => l.filter((x) => x !== null).length;
for (const [k, v] of Object.entries(r.bots)) console.log('     ', k.padEnd(28), JSON.stringify(v));
check('Cảnh sát đi vòng ra sau nhà', got(r.around) === r.around.length, `${got(r.around)}/${r.around.length}`);
check('Xe cảnh sát đi vòng qua dãy nhà', got(r.cars) >= r.cars.length - 1, `${got(r.cars)}/${r.cars.length}: ${r.cars.join(' ')}`);
check('Không ai đi xuyên nhà', r.inside === 0, String(r.inside));
check('Tính toán không làm giật hình', r.cost.p99 < 4, JSON.stringify(r.cost));
const b = r.bots;
check('1 sao dễ thoát', b['1 sao, biết trốn sau nhà'].thoat >= 13);
check('3 sao thoát được nếu biết trốn', b['3 sao, biết trốn sau nhà'].thoat >= 5);
check('5 sao khó nhưng vẫn có đường thoát', b['5 sao, biết trốn sau nhà'].thoat >= 2 && b['5 sao, biết trốn sau nhà'].thoat <= 22);
check('Đi bộ thong thả thì bị tóm', b['3 sao, chỉ đi bộ'].tom >= 7);
check('Không có lỗi trong console', errors.length === 0, errors.slice(0, 3).join(' | '));
await close();
process.exit(failed ? 1 : 0);
