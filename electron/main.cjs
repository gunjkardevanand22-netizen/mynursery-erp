'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const dotenv = require('dotenv');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const APP_TITLE = 'My Nursery (ANM) — Axiomate Nursery Management';
const DEFAULT_CUSTOMER_ID = 'default';

let mainWindow = null;
let splashWindow = null;
let backendProcess = null;
let backendPort = null;
let isQuitting = false;
let resolvedCustomerId = DEFAULT_CUSTOMER_ID;
let resolvedDataDir = '';

function sanitizeCustomerId(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);
  return cleaned || DEFAULT_CUSTOMER_ID;
}

function readCustomerInstanceId() {
  // 1. CLI flag: --customer-id=<slug>
  const cliArg = process.argv.find((a) => a.startsWith('--customer-id='));
  if (cliArg) {
    return sanitizeCustomerId(cliArg.slice('--customer-id='.length));
  }

  // 2. Environment variable
  if (process.env.NURSERY_CUSTOMER_ID) {
    return sanitizeCustomerId(process.env.NURSERY_CUSTOMER_ID);
  }

  // 3. Optional customer-instance.json placed beside installer executable or resources
  const candidates = [
    path.join(path.dirname(process.execPath), 'customer-instance.json'),
    path.join(process.resourcesPath || __dirname, 'customer-instance.json'),
    path.resolve(__dirname, '..', 'customer-instance.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (parsed && typeof parsed.customerId === 'string' && parsed.customerId.trim()) {
          return sanitizeCustomerId(parsed.customerId);
        }
      }
    } catch {
      // ignore invalid config and continue
    }
  }
  return DEFAULT_CUSTOMER_ID;
}

function resolvePermanentCustomerDataDir(customerId) {
  if (process.env.NURSERY_DATA_DIR && process.env.NURSERY_DATA_DIR.trim()) {
    return path.resolve(process.env.NURSERY_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const base =
      process.env.LOCALAPPDATA ||
      process.env.APPDATA ||
      path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Axiomate', 'MyNursery', 'customers', customerId);
  }
  if (process.platform === 'darwin') {
    return path.join(
      os.homedir(),
      'Library',
      'Application Support',
      'Axiomate',
      'MyNursery',
      'customers',
      customerId
    );
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'axiomate-my-nursery', 'customers', customerId);
}

function findFreeLocalPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function waitForHealth(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (Date.now() > deadline) {
        return reject(new Error('Local My Nursery backend did not start within 25 seconds.'));
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else {
          setTimeout(attempt, 250);
        }
      });
      req.on('error', () => setTimeout(attempt, 250));
      req.setTimeout(2000, () => {
        req.destroy();
        setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

function writePidFile(dataDir, pid) {
  try {
    fs.writeFileSync(path.join(dataDir, 'backend.pid'), String(pid), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore
  }
}

function removePidFile(dataDir) {
  try {
    const pidFile = path.join(dataDir, 'backend.pid');
    if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);
  } catch {
    // ignore
  }
}

function getAppRoot() {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
}

function resolvePublicKeyPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'config', 'license-public-key.pem'),
    path.join(getAppRoot(), 'config', 'license-public-key.pem'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return '';
}

async function startBackendServer() {
  resolvedCustomerId = readCustomerInstanceId();
  resolvedDataDir = resolvePermanentCustomerDataDir(resolvedCustomerId);
  fs.mkdirSync(resolvedDataDir, { recursive: true, mode: 0o700 });
  dotenv.config({ path: path.join(resolvedDataDir, '.env') });

  backendPort = await findFreeLocalPort();
  const appRoot = getAppRoot();
  const bundledServer = path.join(appRoot, 'server-dist', 'server.mjs');
  const devServer = path.join(appRoot, 'server.ts');
  const logFile = path.join(resolvedDataDir, 'backend.log');
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(backendPort),
    DEFAULT_APP_PORT: String(backendPort),
    NGINX_PORT: '0',
    DISABLE_HMR: 'true',
    NURSERY_DESKTOP_MODE: 'true',
    NURSERY_LICENSE_REQUIRED: process.env.NURSERY_LICENSE_REQUIRED || 'true',
    NURSERY_CUSTOMER_ID: resolvedCustomerId,
    NURSERY_DATA_DIR: resolvedDataDir,
  };

  const pubKeyPath = resolvePublicKeyPath();
  if (pubKeyPath && !env.NURSERY_LICENSE_PUBLIC_KEY_PATH) {
    env.NURSERY_LICENSE_PUBLIC_KEY_PATH = pubKeyPath;
  }

  let command = process.execPath;
  let args = [];
  if (fs.existsSync(bundledServer)) {
    env.ELECTRON_RUN_AS_NODE = '1';
    args = [bundledServer];
  } else {
    // Development fallback using system node/tsx
    command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    args = ['tsx', devServer];
  }

  backendProcess = spawn(command, args, {
    cwd: appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  if (backendProcess.pid) {
    writePidFile(resolvedDataDir, backendProcess.pid);
  }

  backendProcess.stdout.pipe(logStream);
  backendProcess.stderr.pipe(logStream);

  backendProcess.on('exit', (code, signal) => {
    removePidFile(resolvedDataDir);
    logStream.end();
    if (!isQuitting) {
      dialog.showErrorBox(
        'My Nursery Backend Stopped',
        `The local database service stopped unexpectedly (code=${code}, signal=${signal}).\n\nCheck log: ${logFile}`
      );
      app.quit();
    }
  });

  await waitForHealth(backendPort);
}

function stopBackendServer() {
  if (!backendProcess || backendProcess.killed) return;
  try {
    backendProcess.kill('SIGTERM');
    const ref = backendProcess;
    setTimeout(() => {
      try {
        if (!ref.killed) ref.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 3500).unref();
  } catch {
    // ignore
  }
  removePidFile(resolvedDataDir);
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 240,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    backgroundColor: '#f8fafc',
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const splashHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin:0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:#f8fafc; color:#0f172a; display:flex; align-items:center; justify-content:center; height:100vh; border:1px solid #cbd5e1; box-sizing:border-box; }
  .card { text-align:center; padding:24px; }
  .badge { display:inline-block; width:44px; height:44px; line-height:44px; border-radius:10px; background:#15803d; color:#fff; font-weight:800; font-size:18px; margin-bottom:12px; }
  h1 { font-size:18px; margin:0 0 6px; }
  p { font-size:12px; color:#475569; margin:0; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">ANM</div>
    <h1>My Nursery (ANM)</h1>
    <p>Starting local database &amp; verifying installation…</p>
  </div>
</body>
</html>`;
  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
}

function createMainWindow() {
  const localOrigin = new URL(`http://127.0.0.1:${backendPort}`).origin;

  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: APP_TITLE,
    backgroundColor: '#f8fafc',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Restrict window navigation strictly to our local ephemeral loopback server
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    let targetOrigin = '';
    try {
      targetOrigin = new URL(targetUrl).origin;
    } catch {
      // Invalid navigation targets are denied.
    }
    if (targetOrigin !== localOrigin) {
      event.preventDefault();
    }
  });

  // Deny arbitrary popup windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:') {
        shell.openExternal(target.href).catch(() => {});
      }
    } catch {
      // Invalid popup targets are denied.
    }
    return { action: 'deny' };
  });

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(localOrigin);
}

function registerIpcHandlers() {
  ipcMain.handle('anm:get-app-info', () => ({
    version: app.getVersion(),
    customerId: resolvedCustomerId,
    dataDir: resolvedDataDir,
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
  }));

  ipcMain.handle('anm:pick-license-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Signed License File (.anmlic)',
      properties: ['openFile'],
      filters: [
        { name: 'ANM License Files', extensions: ['anmlic', 'json', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, filename: null, content: null };
    }
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 128 * 1024) {
      throw new Error('Selected license file is too large (max 128 KB).');
    }
    return {
      canceled: false,
      filename: path.basename(filePath),
      content: fs.readFileSync(filePath, 'utf8'),
    };
  });

  ipcMain.handle('anm:open-data-dir', async () => {
    if (!resolvedDataDir) return false;
    const errMsg = await shell.openPath(resolvedDataDir);
    return errMsg === '';
  });

  ipcMain.handle('anm:restart-app', () => {
    isQuitting = true;
    stopBackendServer();
    app.relaunch();
    app.exit(0);
  });
}

// Enforce single instance per user profile / customer ID
const gotLock = app.requestSingleInstanceLock({
  customerId: readCustomerInstanceId(),
});

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    registerIpcHandlers();
    createSplashWindow();
    try {
      await startBackendServer();
      createMainWindow();
    } catch (err) {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
      }
      dialog.showErrorBox(
        'Failed to Start My Nursery (ANM)',
        err instanceof Error ? err.message : String(err)
      );
      isQuitting = true;
      stopBackendServer();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopBackendServer();
  });

  app.on('window-all-closed', () => {
    isQuitting = true;
    stopBackendServer();
    app.quit();
  });
}
