// Mở chính file exe đã đóng gói và chơi thử: node tests/e2e/exe.mjs <đường dẫn exe>
// Dùng thư mục save tạm, nên không đụng vào tiến trình thật.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve(process.argv[2]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnn-test-'));
const port = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (n, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'ĐẠT ' : 'HỎNG', n, info); };

async function launch() {
  const t0 = Date.now();
  const child = spawn(exe, [`--remote-debugging-port=${port}`, '--game-debug', `--game-user-data=${dir}`], { stdio: 'ignore' });
  const exited = new Promise((r) => child.on('exit', r));
  let browser;
  while (!browser) {
    if (Date.now() - t0 > 50000) { child.kill(); throw new Error('Quá 50 giây mà cửa sổ game chưa mở'); }
    try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }); } catch { await sleep(200); }
  }
  let page;
  while (!page) { page = (await browser.pages()).find((p) => p.url().startsWith('app://')); await sleep(100); }
  const windowMs = Date.now() - t0;
  await page.waitForFunction('window.__g && __g.mode === "char_select"', { timeout: 30000 });
  return { browser, page, exited, windowMs, readyMs: Date.now() - t0 };
}
const quit = async (g) => { await g.page.evaluate(() => { setTimeout(() => __g.hud.rootEl.querySelector('#btnQuit').click(), 50); }); await Promise.race([g.exited, sleep(15000).then(() => { throw new Error('Game không tự thoát'); })]); };

const one = await launch();
check('Mở được', true, `cửa sổ sau ${one.windowMs} ms, vào màn chọn sau ${one.readyMs} ms`);
check('Đủ 12 mô hình thật, không dùng hình thay thế', await one.page.evaluate(() => __g.vehicles.every((v) => !v.instance.isFallback) && __g.npcs.npcs.every((n) => !n.instance.isFallback)));
check('Có cầu nối lưu file', await one.page.evaluate(() => typeof window.desktopGame?.write === 'function'));
await one.page.evaluate(() => { __g.startGame(); __g.coins = 777; __g.handleBuyFunItem('power_gloves'); __g.hud.hideFunShop(); });
await sleep(3000);
check('FPS trong cửa sổ thật', true, await one.page.evaluate(() => new Promise((r) => { __g.hud.setPauseOpen(false); let n = 0; const s = performance.now(); const f = (t) => { n++; t - s < 3000 ? requestAnimationFrame(f) : r(`${Math.round(n / 3)} khung/giây ở ${innerWidth}x${innerHeight}, tỉ lệ ${__g.renderer.getPixelRatio().toFixed(2)}`); }; requestAnimationFrame(f); })));
await quit(one);
check('Bấm "Lưu và thoát" thì ghi file save', JSON.parse(fs.readFileSync(path.join(dir, 'save.json'), 'utf8')).coins === 717);
await sleep(1500);
const two = await launch();
check('Mở lần hai còn nguyên xu và găng tay', await two.page.evaluate(() => __g.coins === 717 && __g.hasPowerGloves), `vào màn chọn sau ${two.readyMs} ms`);
await quit(two);
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(failed ? 1 : 0);
