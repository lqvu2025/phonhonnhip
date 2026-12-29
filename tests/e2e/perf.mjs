// Đo thời gian khung hình, số lệnh vẽ và độ khựng lúc xe cảnh sát xuất hiện. Chạy: node tests/e2e/perf.mjs
import { open, sleep } from './lib.mjs';
const { page, errors, loadMs, close } = await open({ uncapped: true });
console.log('nạp xong sau', loadMs, 'ms |', await page.evaluate(() => {
  const gl = __g.renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info');
  return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : '?';
}));
const sample = (sec) => page.evaluate((sec) => new Promise((done) => {
  const g = __g, t = [], cpu = []; let calls = 0, tris = 0, last = performance.now(); const s = last;
  const r = g.renderer, orig = r.render; r.render = function (a, b) { const q = performance.now(); orig.call(r, a, b); cpu.push(performance.now() - q); calls = r.info.render.calls; tris = r.info.render.triangles; };
  const f = (now) => { t.push(now - last); last = now; g.player.cameraYaw += 0.004; if (now - s < sec * 1000) return requestAnimationFrame(f);
    r.render = orig; t.shift(); t.sort((a, b) => a - b); cpu.sort((a, b) => a - b); const q = (l, p) => +l[Math.floor((l.length - 1) * p)].toFixed(1);
    done({ fps: Math.round(t.length / sec), p50: q(t, .5), p95: q(t, .95), p99: q(t, .99), max: q(t, 1), renderCpu50: q(cpu, .5), calls, tris, programs: r.info.programs.length, tex: r.info.memory.textures, geo: r.info.memory.geometries }); };
  requestAnimationFrame(f);
}), sec);
await sleep(1500);
console.log('ngày     ', JSON.stringify(await sample(6)));
await page.evaluate(() => { __g.player.health = 1e9; __g.police.reportCrime(__g.player.position, 160, true); });
console.log('5 sao    ', JSON.stringify(await sample(6)));
await page.evaluate(() => { __g.police.clearWanted(); __g.handleToggleDayNight(); });
console.log('đổi đêm  ', JSON.stringify(await sample(6)));
console.log('lỗi:', errors.length ? errors.slice(0, 5) : 'không');
await close();
