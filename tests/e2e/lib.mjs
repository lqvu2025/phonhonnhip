// Mở bản build trong Chrome thật (ẩn) để đo và chơi thử. Đường dẫn bản build: biến DIST, mặc định ./dist
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve(process.env.DIST ?? path.join(import.meta.dirname, '../../dist'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary' };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function open({ uncapped = false, w = 1480, h = 900, start = true } = {}) {
  const server = http.createServer((req, res) => {
    const file = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    defaultViewport: { width: w, height: h },
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', `--window-size=${w},${h}`, '--mute-audio',
      ...(uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [])],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  // Khoá chuột giả, để bài test không giam con trỏ thật của người đang dùng máy.
  await page.evaluateOnNewDocument(() => {
    let el = null;
    const set = (v) => { if (el === v) return; el = v; setTimeout(() => document.dispatchEvent(new Event('pointerlockchange'))); };
    Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => el, configurable: true });
    Element.prototype.requestPointerLock = function () { set(this); return Promise.resolve(); };
    Document.prototype.exitPointerLock = () => set(null);
  });
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug`);
  try {
    await page.waitForFunction('window.__g', { timeout: 5000 }); // bản build cũ không có cổng ?debug thì báo ngay
    await page.waitForFunction('__g.mode === "char_select"', { timeout: 30000 });
  } catch (err) {
    await browser.close();
    server.close();
    throw new Error(`Game không vào được màn chọn nhân vật (${DIST}): ${errors[0] ?? err.message}`);
  }
  const loadMs = Date.now() - t0;
  if (start) { await page.click('#btnStartGame'); await sleep(400); }
  return { page, errors, loadMs, close: async () => { await browser.close(); server.closeAllConnections(); server.close(); } };
}
