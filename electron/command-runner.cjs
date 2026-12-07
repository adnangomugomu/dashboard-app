'use strict';

const { spawn, execFile } = require('node:child_process');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const shellEnv = require('./shell-env.cjs');

const MAX_BUFFER = 500_000;

// Subcommand adb yang butuh perangkat terhubung. Subcommand lain (devices,
// start-server, connect, …) tetap boleh dijalankan tanpa perangkat.
const ADB_BUTUH_PERANGKAT = new Set([
  'shell',
  'exec',
  'exec-out',
  'exec-in',
  'screencap',
  'screenrecord',
  'push',
  'pull',
  'install',
  'install-multiple',
  'uninstall',
  'logcat',
  'reverse',
  'forward',
  'reboot',
  'root',
  'unroot',
  'remount',
  'bugreport',
  'backup',
  'restore',
  'tcpip',
  'usb',
  'jdwp',
  'get-state',
  'get-serialno',
  'emu',
  'sync',
  'framebuffer',
  'disable-verity',
  'enable-verity',
]);

// Flag adb yang punya nilai terpisah (bukan subcommand).
const ADB_FLAG_BERNILAI = new Set([
  '-s',
  '-t',
  '-H',
  '-P',
  '-L',
  '--one-device',
]);

/** Pecah command menjadi argumen, menghormati tanda kutip dan escape. */
function pecahArgumen(input) {
  const hasil = [];
  let cur = '';
  let quote = null;
  let adaIsi = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        cur += input[++i];
        adaIsi = true;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      cur += ch;
      adaIsi = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      adaIsi = true;
      continue;
    }
    if (ch === '\\' && i + 1 < input.length) {
      cur += input[++i];
      adaIsi = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (adaIsi || cur) {
        hasil.push(cur);
        cur = '';
        adaIsi = false;
      }
      continue;
    }
    if (ch === '&' || ch === '|' || ch === ';') {
      // Operator shell: argumen setelahnya bukan bagian command yang sama.
      if (adaIsi || cur) {
        hasil.push(cur);
        cur = '';
        adaIsi = false;
      }
      hasil.push(ch === '&' && input[i + 1] === '&' ? '&&' : ch);
      if (ch === '&' && input[i + 1] === '&') i++;
      continue;
    }
    if (ch === '>' || ch === '<') {
      // Redirection: berhenti, sisa teks bukan argumen adb.
      if (adaIsi || cur) {
        hasil.push(cur);
        cur = '';
        adaIsi = false;
      }
      break;
    }
    cur += ch;
    adaIsi = true;
  }

  if (adaIsi || cur) hasil.push(cur);
  return hasil;
}

/**
 * Ambil info perangkat dari command adb.
 * @returns {{ serial: string|null, sub: string } | null}
 */
function bacaAdbCommand(command) {
  const args = pecahArgumen(command);
  const idx = args.findIndex((a) => a === 'adb' || /\/adb$/.test(a));
  if (idx === -1) return null;

  let serial = null;
  let i = idx + 1;

  // Lewati env assignment / flag global adb.
  while (i < args.length) {
    const a = args[i];
    if (a === '-d' || a === '-e') {
      i++;
      continue;
    }
    if (ADB_FLAG_BERNILAI.has(a)) {
      if (a === '-s') serial = args[i + 1] || null;
      i += 2;
      continue;
    }
    if (a.startsWith('-')) {
      i++;
      continue;
    }
    break;
  }

  const sub = (args[i] || '').toLowerCase();
  if (!sub || !ADB_BUTUH_PERANGKAT.has(sub)) return null;
  return { serial, sub };
}

/** Baca `adb devices` dan kembalikan daftar perangkat. null = adb tak bisa dipakai. */
function daftarPerangkat() {
  return new Promise((resolve) => {
    execFile(
      'adb',
      ['devices'],
      { timeout: 5000, env: shellEnv.env() },
      (err, stdout) => {
        if (err && !stdout) {
          resolve(null);
          return;
        }
        const list = [];
        for (const line of String(stdout || '').split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || /^List of devices/i.test(trimmed)) continue;
          const [serial, state] = trimmed.split(/\s+/);
          if (serial) list.push({ serial, state: state || 'unknown' });
        }
        resolve(list);
      }
    );
  });
}

/**
 * Pastikan ada perangkat ADB sebelum command yang butuh perangkat dijalankan.
 * @returns {Promise<string|null>} pesan error, atau null kalau aman.
 */
async function periksaAdb(command) {
  const info = bacaAdbCommand(command);
  if (!info) return null;

  const perangkat = await daftarPerangkat();
  if (perangkat === null) return null; // adb tidak ada; biarkan spawn yang melapor

  const siap = perangkat.filter((d) => d.state === 'device');

  if (info.serial) {
    const target = perangkat.find((d) => d.serial === info.serial);
    if (target && target.state === 'device') return null;
    if (target && target.state === 'unauthorized') {
      return `Perangkat "${info.serial}" belum diizinkan (unauthorized). Terima dialog "Allow USB debugging" di perangkat, lalu coba lagi.`;
    }
    if (target && target.state === 'offline') {
      return `Perangkat "${info.serial}" sedang offline. Cabut-colok ulang kabel atau jalankan ulang emulator.`;
    }
    const tersedia = siap.map((d) => d.serial).join(', ');
    return `Perangkat "${info.serial}" tidak ditemukan.\nPerangkat siap dipakai: ${
      tersedia || 'tidak ada'
    }.\nCek dengan: adb devices`;
  }

  if (siap.length > 0) return null;

  const unauthorized = perangkat.filter((d) => d.state === 'unauthorized');
  if (unauthorized.length > 0) {
    return 'Perangkat ADB belum diizinkan (unauthorized). Terima dialog "Allow USB debugging" di perangkat, lalu coba lagi.';
  }

  const offline = perangkat.filter((d) => d.state === 'offline');
  if (offline.length > 0) {
    return 'Perangkat ADB sedang offline. Cabut-colok ulang kabel atau jalankan ulang emulator.';
  }

  return 'Tidak ada perangkat ADB terhubung.\nNyalakan emulator atau hubungkan HP dengan USB debugging aktif, lalu cek dengan: adb devices';
}

/** Petunjuk tambahan saat command adb gagal karena perangkat bermasalah. */
function petunjukGagal(output) {
  const text = output.toLowerCase();
  if (text.includes('no devices/emulators found') || text.includes('no devices')) {
    return '\n[info] Tidak ada perangkat ADB. Jalankan emulator atau hubungkan HP (USB debugging), lalu cek: adb devices\n';
  }
  if (text.includes('device offline')) {
    return '\n[info] Perangkat ADB offline. Cabut-colok ulang atau jalankan ulang emulator.\n';
  }
  if (text.includes('unauthorized') || text.includes('device unauthorized')) {
    return '\n[info] Perangkat belum diizinkan. Terima dialog "Allow USB debugging" di perangkat.\n';
  }
  if (text.includes('error: closed')) {
    return '\n[info] Koneksi ke perangkat terputus saat command berjalan (emulator mati / kabel lepas). Coba lagi setelah perangkat siap.\n';
  }
  return '';
}

/**
 * Menjalankan satu command Linux sekaligus. Output di-stream ke renderer.
 */
class CommandRunner extends EventEmitter {
  constructor() {
    super();
    this.child = null;
    this.pid = null;
    this.command = null;
    this.buffer = '';
    this.generation = 0;
    this.background = new Map(); // pid -> { child, command }
  }

  async run(command) {
    const cmd = String(command || '').trim();
    if (!cmd) return { ok: false, error: 'Command kosong.' };

    // Periksa perangkat lebih dulu. Kalau tidak ada perangkat, command lama
    // TIDAK dihentikan supaya emulator/btop yang sedang jalan tidak ikut mati.
    const masalah = await periksaAdb(cmd);
    if (masalah) return { ok: false, error: masalah };

    this.stop();

    // Naikkan generasi: handler proses lama tidak boleh mengubah state baru.
    const generasi = ++this.generation;
    this.buffer = '';
    this.command = cmd;
    this.emit('start', { command: cmd });

    let child;
    try {
      child = spawn(cmd, {
        shell: true,
        cwd: os.homedir(),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: shellEnv.env({ FORCE_COLOR: '0' }),
      });
    } catch (err) {
      this.emit('error', { message: err.message });
      return { ok: false, error: err.message };
    }

    this.child = child;
    this.pid = child.pid;

    const aktif = () => this.generation === generasi;

    const onData = (buf) => {
      if (!aktif()) return;
      const text = buf.toString();
      this.buffer += text;
      if (this.buffer.length > MAX_BUFFER) {
        this.buffer = this.buffer.slice(-Math.floor(MAX_BUFFER * 0.8));
      }
      this.emit('data', text);
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    child.on('error', (err) => {
      if (!aktif()) return;
      this.emit('error', { message: err.message });
    });

    child.on('exit', (code, signal) => {
      // Proses lama yang baru mati: jangan sentuh state command yang baru.
      if (!aktif()) return;

      this.child = null;
      this.pid = null;

      const petunjuk = code === 0 ? '' : petunjukGagal(this.buffer);
      if (petunjuk) this.emit('data', petunjuk);

      this.emit('exit', { code, signal, command: this.command });
    });

    return { ok: true, pid: child.pid };
  }

  async runBackground(command) {
    const cmd = String(command || '').trim();
    if (!cmd) return { ok: false, error: 'Command kosong.' };

    const masalah = await periksaAdb(cmd);
    if (masalah) return { ok: false, error: masalah };

    for (const [pid, item] of this.background) {
      if (item.command === cmd) {
        return {
          ok: false,
          error: `Command background ini sudah berjalan (pid ${pid}).`,
        };
      }
    }

    let child;
    try {
      child = spawn(cmd, {
        shell: true,
        cwd: os.homedir(),
        detached: true,
        stdio: 'ignore',
        env: shellEnv.env({ FORCE_COLOR: '0' }),
      });
    } catch (err) {
      return { ok: false, error: err.message };
    }

    const pid = child.pid;
    this.background.set(pid, { child, command: cmd });
    child.unref();

    const bersihkan = () => {
      if (this.background.delete(pid)) {
        this.emit('background-exit', { pid, command: cmd });
      }
    };
    child.on('error', bersihkan);
    child.on('exit', bersihkan);

    return { ok: true, pid, command: cmd };
  }

  stopBackground(pid) {
    const item = this.background.get(Number(pid));
    if (!item) {
      return { ok: false, error: 'Command background tidak ditemukan.' };
    }
    try {
      process.kill(-item.child.pid, 'SIGTERM');
    } catch {
      try {
        item.child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    return { ok: true };
  }

  backgroundStatus() {
    return [...this.background.entries()].map(([pid, item]) => ({
      pid,
      command: item.command,
    }));
  }

  stopAllBackground() {
    for (const pid of [...this.background.keys()]) {
      this.stopBackground(pid);
    }
  }

  stop() {
    const child = this.child;
    if (!child) return { ok: false, error: 'Tidak ada command yang berjalan.' };

    const pid = this.pid;

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }

    const timer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* ignore */
      }
    }, 3000);
    if (typeof timer.unref === 'function') timer.unref();

    return { ok: true };
  }

  clear() {
    this.buffer = '';
  }

  status() {
    return {
      running: Boolean(this.child),
      pid: this.pid,
      command: this.command,
    };
  }
}

module.exports = CommandRunner;
