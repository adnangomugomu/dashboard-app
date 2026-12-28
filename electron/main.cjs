'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Tray,
  Menu,
  nativeImage,
  Notification,
  safeStorage,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const Store = require('./store.cjs');
const ProcessManager = require('./process-manager.cjs');
const MonitorManager = require('./monitor.cjs');
const CommandRunner = require('./command-runner.cjs');
const MonitorClient = require('./monitor-client.cjs');
const PresenceClient = require('./presence-client.cjs');
const serverConfig = require('./server-config.cjs');
const DbManager = require('./db-manager.cjs');
const dbCrypto = require('./db-crypto.cjs');
const { ShutdownScheduler } = require('./shutdown-scheduler.cjs');

app.setName('ADNANDEV-APP');

// Aplikasi harus tetap hidup saat monitor dimatikan / output X11 hilang.
// Proses GPU Chromium dapat crash jika tidak ada output, sehingga aplikasi
// memakai software rendering agar monitoring layar tetap berjalan.
app.disableHardwareAcceleration();
// Jalankan GPU di proses utama + tanpa sandbox GPU. Dengan monitor mati,
// proses GPU terpisah bisa segfault karena tidak ada output X11.
app.commandLine.appendSwitch('in-process-gpu');
app.commandLine.appendSwitch('disable-gpu-sandbox');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let trayHintShown = false;
let store = null;
let pm = null;
let monitor = null;
let runner = null;
let monitorLayar = null;
let presence = null;
let shutdownScheduler = null;

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;

  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (!icon.isEmpty()) {
    icon = icon.resize({ width: 22, height: 22, quality: 'best' });
  }

  tray = new Tray(icon);
  tray.setToolTip('ADNANDEV-APP — monitoring service');

  const menu = Menu.buildFromTemplate([
    { label: 'Buka ADNANDEV-APP', click: () => showWindow() },
    { type: 'separator' },
    {
      label: 'Keluar',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);

  tray.on('click', () => showWindow());
  tray.on('double-click', () => showWindow());
}

function hideToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();

  if (!trayHintShown) {
    trayHintShown = true;
    try {
      if (Notification.isSupported()) {
        new Notification({
          title: 'ADNANDEV-APP masih berjalan',
          body: 'Aplikasi dipindahkan ke system tray. Klik ikon tray untuk membuka, atau pilih "Keluar" untuk menghentikan.',
          icon: path.join(__dirname, '..', 'assets', 'icon.png'),
        }).show();
      }
    } catch {
      // Notifikasi opsional; abaikan bila desktop tidak mendukung.
    }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: '#0a0d12',
    title: 'ADNANDEV-APP',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, source) => {
    console.log(`[renderer] ${message} (${source}:${line})`);
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('[preload-error]', preloadPath, error);
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, desc, url) => {
    console.error('[did-fail-load]', code, desc, url);
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  // Tombol close = sembunyikan ke tray, bukan keluar.
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    hideToTray();
  });

  // Buka link eksternal di browser, bukan di dalam app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function publicConnection(database) {
  const { adminPassword, ...rest } = database;
  return { ...rest, hasAdminPassword: Boolean(adminPassword) };
}

function publicAccount(account) {
  const { passwordEnc, ...rest } = account;
  return { ...rest, hasPassword: Boolean(passwordEnc) };
}

function publicData() {
  const data = store.getData();
  return {
    ...data,
    databases: (data.databases || []).map(publicConnection),
    dbAccounts: (data.dbAccounts || []).map(publicAccount),
  };
}

function registerIpc() {
  ipcMain.handle('data:get', () => publicData());
  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('security:info', () => {
    let backend = 'unknown';
    try {
      backend = safeStorage.getSelectedStorageBackend
        ? safeStorage.getSelectedStorageBackend()
        : 'unknown';
    } catch {
      /* backend tidak tersedia */
    }
    return {
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      backend,
    };
  });

  ipcMain.handle('project:add', (_e, name) => store.addProject(name));
  ipcMain.handle('project:update', (_e, id, patch) => store.updateProject(id, patch));
  ipcMain.handle('project:delete', (_e, id) => {
    const project = store.getProject(id);
    if (project) {
      for (const service of project.services) pm.stop(service.id);
    }
    return store.deleteProject(id);
  });

  ipcMain.handle('service:add', (_e, projectId, data) => store.addService(projectId, data));
  ipcMain.handle('service:update', (_e, id, patch) => store.updateService(id, patch));
  ipcMain.handle('service:delete', (_e, id) => {
    pm.stop(id);
    pm.clearLogs(id);
    return store.deleteService(id);
  });

  ipcMain.handle('service:move', (_e, id, targetProjectId) => {
    const service = store.moveService(id, targetProjectId);
    if (!service) {
      return { ok: false, error: 'Service atau projek tujuan tidak ditemukan.' };
    }
    return { ok: true, service };
  });

  ipcMain.handle('service:run', (_e, id) => {
    const service = store.findService(id);
    if (!service) return { ok: false, error: 'Service tidak ditemukan.' };
    return pm.run(service);
  });

  ipcMain.handle('service:stop', (_e, id) => pm.stop(id));
  ipcMain.handle('service:restart', (_e, id) => {
    const service = store.findService(id);
    if (!service) return { ok: false, error: 'Service tidak ditemukan.' };
    return pm.restart(service);
  });
  ipcMain.handle('service:logs', (_e, id) => pm.getLogs(id));
  ipcMain.handle('service:logs:clear', (_e, id) => {
    pm.clearLogs(id);
    return true;
  });

  ipcMain.handle('shell:open-external', async (_e, rawUrl) => {
    try {
      const url = new URL(String(rawUrl));
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, error: 'Hanya link http/https yang diizinkan.' };
      }
      await shell.openExternal(url.toString());
      return { ok: true };
    } catch {
      return { ok: false, error: 'Link tidak valid.' };
    }
  });

  ipcMain.handle('shell:open-path', async (_e, rawPath) => {
    const target = String(rawPath || '').trim();
    if (!target) {
      return { ok: false, error: 'Folder service belum diatur.' };
    }
    try {
      const stat = await fs.promises.stat(target);
      if (!stat.isDirectory()) {
        return { ok: false, error: 'Path bukan sebuah folder.' };
      }
    } catch {
      return { ok: false, error: 'Folder tidak ditemukan.' };
    }
    const error = await shell.openPath(target);
    if (error) return { ok: false, error };
    return { ok: true };
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Pilih folder service',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('config:export', async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Simpan backup konfigurasi',
      defaultPath: path.join(
        app.getPath('home'),
        `adnandev-backup-${stamp}.json`
      ),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      fs.writeFileSync(
        result.filePath,
        JSON.stringify(store.getData(), null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      try {
        fs.chmodSync(result.filePath, 0o600);
      } catch {
        /* abaikan */
      }
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('config:import', async () => {
    const startDir = fs.existsSync(store.backupsDir)
      ? store.backupsDir
      : app.getPath('userData');

    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Pulihkan konfigurasi dari backup',
      defaultPath: startDir,
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
      if (!Array.isArray(parsed.projects)) {
        throw new Error('Struktur file tidak valid.');
      }
    } catch (err) {
      return { ok: false, error: `File backup tidak valid: ${err.message}` };
    }

    const confirm = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Batal', 'Ganti data'],
      defaultId: 0,
      cancelId: 0,
      title: 'Restore konfigurasi',
      message: 'Ganti semua projek & service saat ini?',
      detail:
        'Data saat ini akan digantikan oleh isi file backup. Service yang sedang berjalan akan dihentikan.',
    });
    if (confirm.response !== 1) return { ok: false, canceled: true };

    pm.stopAll();
    store.replaceData(parsed);
    return { ok: true };
  });

  ipcMain.handle('monitor:ready', () => monitor.start());
  ipcMain.handle('monitor:input', (_e, data) => {
    monitor.write(String(data));
    return true;
  });
  ipcMain.handle('monitor:resize', (_e, cols, rows) => {
    monitor.resize(Number(cols), Number(rows));
    return true;
  });
  ipcMain.handle('monitor:status', () => monitor.status());

  // Monitoring layar: status untuk ditampilkan di UI, plus kontrol manual.
  ipcMain.handle('monitor-layar:status', () =>
    monitorLayar ? monitorLayar.info() : { aktif: false, backend: 'nonaktif' }
  );
  ipcMain.handle('monitor-layar:start', () => {
    if (monitorLayar) monitorLayar.start();
    return true;
  });
  ipcMain.handle('monitor-layar:stop', () => {
    if (monitorLayar) monitorLayar.stop();
    return true;
  });

  // Info & status koneksi backend (indikator di sidebar).
  ipcMain.handle('server:info', () => {
    const { url, mode, isPackaged } = serverConfig.info();
    return { url, mode, modeLabel: serverConfig.modeLabel(mode), isPackaged };
  });

  ipcMain.handle('server:check', async () => {
    const { url, mode } = serverConfig.info();
    const mulai = Date.now();
    const dasar = {
      url,
      mode,
      modeLabel: serverConfig.modeLabel(mode),
      checkedAt: new Date().toISOString(),
    };

    try {
      const res = await fetch(`${url}/monitor/ping`, {
        signal: AbortSignal.timeout(4000),
      });
      return {
        ...dasar,
        // Hanya balasan sukses (2xx) yang dianggap terhubung; 404/500 berarti
        // backend belum siap atau URL salah.
        ok: res.ok,
        status: res.status,
        latencyMs: Date.now() - mulai,
      };
    } catch (err) {
      return {
        ...dasar,
        ok: false,
        status: 0,
        error: err && err.message ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('command:run', (_e, command) => {
    const cmd = String(command || '').trim();
    if (!cmd) return { ok: false, error: 'Command kosong.' };
    if (cmd.length > 2000) {
      return { ok: false, error: 'Command terlalu panjang.' };
    }
    return runner.run(cmd);
  });
  ipcMain.handle('command:run-background', (_e, command) => {
    const cmd = String(command || '').trim();
    if (!cmd) return { ok: false, error: 'Command kosong.' };
    if (cmd.length > 2000) {
      return { ok: false, error: 'Command terlalu panjang.' };
    }
    return runner.runBackground(cmd);
  });
  ipcMain.handle('command:background-status', () => runner.backgroundStatus());
  ipcMain.handle('command:background-stop', (_e, pid) =>
    runner.stopBackground(pid)
  );
  ipcMain.handle('command:add', (_e, data) => store.addCommand(data));
  ipcMain.handle('command:update', (_e, id, patch) =>
    store.updateCommand(id, patch)
  );
  ipcMain.handle('command:delete', (_e, id) => store.deleteCommand(id));
  ipcMain.handle('command:stop', () => runner.stop());
  ipcMain.handle('command:clear', () => {
    runner.clear();
    return true;
  });
  ipcMain.handle('command:status', () => runner.status());

  // -------------------------------------------------- jadwal shutdown PC

  ipcMain.handle('shutdown:status', () => shutdownScheduler.status());

  ipcMain.handle('shutdown:schedule', (_e, hour, minute) => {
    try {
      return { ok: true, ...shutdownScheduler.schedule(hour, minute) };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : 'Gagal menyimpan jadwal.',
      };
    }
  });

  ipcMain.handle('shutdown:cancel', () => ({
    ok: true,
    ...shutdownScheduler.cancel(),
  }));

  // -------------------------------------------------- manajemen database

  ipcMain.handle('db:test', async (_e, payload) => {
    const data = payload || {};
    const connection = data.connection || data;
    const existing =
      data.id && store ? store.getDatabase(data.id) : null;
    const password = data.password
      ? String(data.password)
      : existing
        ? dbCrypto.decrypt(existing.adminPassword)
        : '';
    return DbManager.test(connection, password);
  });

  ipcMain.handle('db:connection:save', (_e, data) => {
    const input = data || {};
    const existing = input.id ? store.getDatabase(input.id) : null;
    const patch = { ...input };

    if (patch.adminPassword) {
      patch.adminPassword = dbCrypto.encrypt(patch.adminPassword);
    } else if (existing) {
      patch.adminPassword = existing.adminPassword;
    } else {
      patch.adminPassword = '';
    }

    const saved = existing
      ? store.updateDatabase(existing.id, patch)
      : store.addDatabase(patch);
    if (!saved) throw new Error('Koneksi tidak ditemukan.');
    return publicConnection(saved);
  });

  ipcMain.handle('db:connection:delete', (_e, id) => store.deleteDatabase(id));

  ipcMain.handle('db:connection:reorder', (_e, ids) =>
    store.reorderDatabases(ids).map(publicConnection)
  );

  ipcMain.handle('db:databases:list', async (_e, connectionId) => {
    const connection = store.getDatabase(connectionId);
    if (!connection) throw new Error('Koneksi database tidak ditemukan.');
    return DbManager.listDatabases(
      connection,
      dbCrypto.decrypt(connection.adminPassword)
    );
  });

  ipcMain.handle('db:account:save', async (_e, data) => {
    const input = data || {};
    const existing = input.id ? store.findDbAccount(input.id) : null;
    const connectionId = existing ? existing.connectionId : input.connectionId;
    const connection = store.getDatabase(connectionId);
    if (!connection) throw new Error('Koneksi database tidak ditemukan.');

    const username = String(
      existing ? existing.username : input.username
    ).trim();
    const host =
      connection.engine === 'mysql'
        ? String((existing ? existing.host : input.host) || '%').trim()
        : null;
    const account = { username, host };

    const duplicate = store.data.dbAccounts.find(
      (item) =>
        item.connectionId === connection.id &&
        item.username === account.username &&
        (item.host || '') === (account.host || '') &&
        (!existing || item.id !== existing.id)
    );
    if (duplicate) {
      throw new Error(
        `Akun ${username}${host ? `@${host}` : ''} sudah terdaftar di koneksi ini.`
      );
    }

    const privileges = Array.isArray(input.privileges) ? input.privileges : [];
    const revoked = Array.isArray(input.revoked) ? input.revoked : [];
    const password = input.password ? String(input.password) : '';
    const passwordEnc = password ? dbCrypto.encrypt(password) : '';
    const adminPassword = dbCrypto.decrypt(connection.adminPassword);

    if (!existing) {
      if (!password) {
        throw new Error('Password akun wajib diisi untuk akun baru.');
      }
      await DbManager.createUser(
        connection,
        adminPassword,
        account,
        password
      );
    } else if (password) {
      await DbManager.setPassword(
        connection,
        adminPassword,
        account,
        password
      );
    }

    await DbManager.applyPrivileges(
      connection,
      adminPassword,
      account,
      privileges,
      revoked
    );

    let serverPrivileges = [];
    try {
      const accessMap = await DbManager.collectPrivileges(
        connection,
        adminPassword,
        [account]
      );
      serverPrivileges =
        accessMap.get(`${account.username}\u0000${account.host || ''}`) || [];
    } catch {
      /* tampilkan akses server menyusul lewat Sinkron */
    }

    const patch = {
      username: account.username,
      host: account.host,
      privileges: privileges.map((row) => ({
        database: String((row && row.database) || '').trim(),
        level: String((row && row.level) || 'all'),
        custom: String((row && row.custom) || ''),
      })),
      serverPrivileges,
      note: input.note ? String(input.note) : '',
    };
    if (Array.isArray(input.projectIds)) {
      patch.projectIds = input.projectIds;
    }
    if (password) patch.passwordEnc = passwordEnc;

    const saved = existing
      ? store.updateDbAccount(existing.id, patch)
      : store.addDbAccount({ connectionId: connection.id, ...patch });
    return publicAccount(saved);
  });

  ipcMain.handle('db:account:password', async (_e, id, password) => {
    const account = store.findDbAccount(id);
    if (!account) throw new Error('Akun tidak ditemukan.');
    const connection = store.getDatabase(account.connectionId);
    if (!connection) throw new Error('Koneksi database tidak ditemukan.');

    const value = String(password || '');
    if (!value) throw new Error('Password baru wajib diisi.');

    const encrypted = dbCrypto.encrypt(value);

    await DbManager.setPassword(
      connection,
      dbCrypto.decrypt(connection.adminPassword),
      account,
      value
    );
    store.updateDbAccount(id, { passwordEnc: encrypted });
    return true;
  });

  ipcMain.handle('db:account:delete', async (_e, id, options) => {    const account = store.findDbAccount(id);
    if (!account) return false;

    if (!options || options.dropOnServer !== false) {
      const connection = store.getDatabase(account.connectionId);
      if (connection) {
        await DbManager.dropUser(
          connection,
          dbCrypto.decrypt(connection.adminPassword),
          account
        );
      }
    }
    return store.deleteDbAccount(id);
  });

  ipcMain.handle('db:account:sync', async (_e, connectionId) => {
    const connection = store.getDatabase(connectionId);
    if (!connection) throw new Error('Koneksi database tidak ditemukan.');

    const adminPassword = dbCrypto.decrypt(connection.adminPassword);
    const users = await DbManager.listUsers(connection, adminPassword);

    let accessMap = null;
    try {
      accessMap = await DbManager.collectPrivileges(
        connection,
        adminPassword,
        users
      );
    } catch (err) {
      console.warn(
        `[db] Hak akses server tidak terbaca: ${err.message || err}`
      );
      /* daftar user tetap diimpor; akses bisa dicek ulang nanti */
    }

    const keyOf = (user) => `${user.username}\u0000${user.host || ''}`;

    let added = 0;
    for (const user of users) {
      const key = keyOf(user);
      const exists = store.data.dbAccounts.find(
        (item) =>
          item.connectionId === connectionId &&
          item.username === user.username &&
          (item.host || '') === (user.host || '')
      );

      if (exists) {
        if (accessMap) {
          store.updateDbAccount(exists.id, {
            serverPrivileges: accessMap.get(key) || [],
          });
        }
        continue;
      }

      store.addDbAccount({
        connectionId,
        username: user.username,
        host: user.host,
        privileges: [],
        serverPrivileges: accessMap ? accessMap.get(key) || [] : [],
        projectIds: [],
        note: 'Disinkronkan dari server',
      });
      added += 1;
    }

    return { total: users.length, added };
  });
}

// Hanya boleh satu instance. Saat app dibuka lagi, tampilkan window yang ada.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow();
  });

  app.whenReady().then(() => {
    const configPath = process.env.ADNANDEV_CONFIG
      ? path.resolve(process.env.ADNANDEV_CONFIG)
      : path.join(app.getPath('userData'), 'config.json');

    store = new Store(configPath);
    pm = new ProcessManager();
    monitor = new MonitorManager();
    runner = new CommandRunner();
    monitorLayar = new MonitorClient();
    presence = new PresenceClient();
    shutdownScheduler = new ShutdownScheduler({
      onChange: (status) => send('shutdown:update', status),
    });

    monitor.on('data', (data) => send('monitor:data', data));
    monitor.on('exit', (payload) => send('monitor:exit', payload));

    runner.on('data', (data) => send('command:data', data));
    runner.on('start', (payload) => send('command:start', payload));
    runner.on('exit', (payload) => send('command:exit', payload));
    runner.on('error', (payload) => send('command:error', payload));
    runner.on('background-exit', (payload) =>
      send('command:background-exit', payload)
    );

    pm.on('log', ({ id, text }) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('service:log', { id, text });
      }
    });

    pm.on('status', (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('service:status', payload);
      }
    });

    registerIpc();
    createTray();
    createWindow();

    // Monitoring layar berjalan otomatis selama aplikasi hidup (termasuk saat
    // window disembunyikan ke tray).
    const perbaruiTray = () => {
      if (!tray || !monitorLayar) return;
      const info = monitorLayar.info();
      const status = info.backend === 'terhubung' ? 'siap' : 'menunggu backend';
      tray.setToolTip(`ADNANDEV-APP — monitoring layar: ${status}`);
    };

    monitorLayar.on('start', perbaruiTray);
    monitorLayar.on('online', perbaruiTray);
    monitorLayar.on('offline', perbaruiTray);
    monitorLayar.on('captured', (payload) => {
      console.log(
        `[monitor-layar] screenshot #${payload.id} terkirim ${payload.lebar}x${payload.tinggi} (${payload.ukuran} byte, ${payload.metode || 'desktopCapturer'})`
      );
      send('monitor-layar:captured', payload);
      perbaruiTray();
    });
    monitorLayar.on('failed', (payload) => {
      console.warn(`[monitor-layar] job #${payload.id} gagal: ${payload.pesan}`);
      send('monitor-layar:failed', payload);
      perbaruiTray();
    });

    monitorLayar.start();
    perbaruiTray();

    // Ikut terhitung sebagai "pengguna aktif" di aplikasi wedding selama
    // aplikasi desktop ini berjalan (termasuk saat di tray).
    presence.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });
}

// Jangan keluar saat semua window ditutup: aplikasi hidup di system tray.
app.on('window-all-closed', () => {
  // Biarkan tetap berjalan; keluar hanya lewat menu tray "Keluar".
});

// Pastikan semua proses service dimatikan saat aplikasi ditutup.
app.on('before-quit', () => {
  isQuitting = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
  if (pm) pm.stopAll();
  if (monitor) monitor.stop();
  if (runner) {
    runner.stop();
    runner.stopAllBackground();
  }
  if (monitorLayar) monitorLayar.stop();
  if (presence) presence.stop();
  if (shutdownScheduler) shutdownScheduler.cancel();
});

// Bersihkan proses juga saat aplikasi dihentikan lewat sinyal (mis. kill).
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    isQuitting = true;
    if (pm) pm.stopAll();
    if (monitor) monitor.stop();
    if (runner) {
      runner.stop();
      runner.stopAllBackground();
    }
    if (monitorLayar) monitorLayar.stop();
    if (presence) presence.stop();
    if (shutdownScheduler) shutdownScheduler.cancel();
    app.quit();
  });
}
