const { app, BrowserWindow, Menu, ipcMain, net, protocol } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readSave, writeSave } = require('./saveFile.cjs');

const DIST_DIR = path.join(__dirname, '..', 'dist');
let win = null;

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force_high_performance_gpu');

// Bài test tự động dùng thư mục save riêng, không đụng vào tiến trình thật của người chơi
const testDir = process.argv.find((a) => a.startsWith('--game-user-data='));
if (testDir) app.setPath('userData', testDir.slice('--game-user-data='.length));

// Địa chỉ cố định app://game thay cho máy chủ http với port ngẫu nhiên: không mở cổng mạng nào trên máy người chơi.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function serveDist(request) {
  const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.normalize(path.join(DIST_DIR, rel));
  if (!file.startsWith(DIST_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
  return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('Not found', { status: 404 }));
}

function createMainWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Phố Nhộn Nhịp',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#120a2a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  // Game chạy hoàn toàn trong máy: không cho mở trang web hay cửa sổ khác
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://game/')) event.preventDefault();
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  win.on('closed', () => {
    win = null;
  });

  void win.loadURL(`app://game/index.html${process.argv.includes('--game-debug') ? '?debug' : ''}`);
}

// Bấm mở hai lần thì đưa cửa sổ đang chạy lên, không mở game thứ hai ghi đè save của nhau
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    protocol.handle('app', serveDist);
    const saveDir = app.getPath('userData');
    ipcMain.on('save:load', (e) => {
      e.returnValue = readSave(saveDir);
    });
    ipcMain.on('save:write', (e, json) => {
      try {
        writeSave(saveDir, json);
        e.returnValue = true;
      } catch (err) {
        console.error('[save]', err);
        e.returnValue = false;
      }
    });
    ipcMain.on('game:quit', () => app.quit());
    createMainWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
