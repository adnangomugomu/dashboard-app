'use strict';

const { spawn } = require('node:child_process');

const pad = (value) => String(value).padStart(2, '0');

function parseTimePart(value, max, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > max) {
    throw new Error(`${label} tidak valid.`);
  }
  return number;
}

/**
 * Menjalankan perintah matikan PC. `systemctl poweroff` dipakai lebih dulu
 * karena umum di desktop Linux dan memakai polkit; bila tidak tersedia atau
 * gagal, coba `shutdown -h now`.
 */
function defaultExecuteShutdown() {
  const attempts = [
    ['systemctl', ['poweroff']],
    ['shutdown', ['-h', 'now']],
  ];

  return new Promise((resolve) => {
    const tryAttempt = (index) => {
      if (index >= attempts.length) {
        resolve(false);
        return;
      }

      const [command, args] = attempts[index];
      let child;
      try {
        child = spawn(command, args, { detached: true, stdio: 'ignore' });
      } catch {
        tryAttempt(index + 1);
        return;
      }

      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        tryAttempt(index + 1);
      };

      child.once('error', fail);
      child.once('exit', (code) => {
        if (settled) return;
        settled = true;
        if (code === 0) resolve(true);
        else tryAttempt(index + 1);
      });
      child.unref();
    };

    tryAttempt(0);
  });
}

/**
 * Penjadwal shutdown sekali jalan.
 *
 * Jadwal sengaja hanya disimpan di memori proses (tidak ditulis ke config),
 * sehingga saat PC menyala kembali / aplikasi dibuka ulang jadwal otomatis
 * bersih. Setelah timer terpicu, state langsung dikosongkan sebelum perintah
 * shutdown dijalankan agar jadwal tidak pernah dieksekusi dua kali.
 */
class ShutdownScheduler {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : () => new Date();
    this.setTimer =
      typeof options.setTimer === 'function'
        ? options.setTimer
        : (fn, ms) => setTimeout(fn, ms);
    this.clearTimer =
      typeof options.clearTimer === 'function'
        ? options.clearTimer
        : (handle) => clearTimeout(handle);
    this.execute =
      typeof options.execute === 'function'
        ? options.execute
        : defaultExecuteShutdown;
    this.onChange =
      typeof options.onChange === 'function' ? options.onChange : () => {};
    this.logger = options.logger || console;

    this.timer = null;
    this.token = 0;
    this.target = null;
    this.hour = null;
    this.minute = null;
    this.lastFiredAt = null;
    this.lastError = null;
  }

  status() {
    return {
      active: Boolean(this.target),
      hour: this.hour,
      minute: this.minute,
      scheduledAt: this.target ? this.target.toISOString() : null,
      lastFiredAt: this.lastFiredAt,
      lastError: this.lastError,
    };
  }

  emitChange() {
    try {
      this.onChange(this.status());
    } catch {
      /* perubahan state tidak boleh menggagalkan penjadwalan */
    }
  }

  clearTimerHandle() {
    if (this.timer != null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }

  schedule(hour, minute) {
    const h = parseTimePart(hour, 23, 'Jam');
    const m = parseTimePart(minute, 59, 'Menit');

    this.clearTimerHandle();
    this.token += 1;

    const now = this.now();
    const target = new Date(now.getTime());
    target.setHours(h, m, 0, 0);
    // Waktu yang sudah lewat dijadwalkan untuk hari berikutnya.
    if (target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }

    const token = this.token;
    this.hour = h;
    this.minute = m;
    this.target = target;
    this.lastError = null;

    const delay = Math.max(0, target.getTime() - now.getTime());
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.fire(token);
    }, delay);

    this.emitChange();
    return this.status();
  }

  fire(token) {
    if (token !== this.token || !this.target) return;

    // Kunci state lebih dulu supaya eksekusi hanya terjadi satu kali.
    this.token += 1;
    this.target = null;
    this.hour = null;
    this.minute = null;
    this.lastFiredAt = this.now().toISOString();
    this.emitChange();

    try {
      const result = this.execute();
      if (result && typeof result.catch === 'function') {
        result.catch((err) => {
          this.lastError = err && err.message ? err.message : String(err);
          this.logger.error('[shutdown] gagal menjadwalkan shutdown:', err);
          this.emitChange();
        });
      }
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
      this.logger.error('[shutdown] gagal menjalankan shutdown:', err);
      this.emitChange();
    }
  }

  cancel() {
    const wasActive = Boolean(this.target) || this.timer != null;
    this.clearTimerHandle();
    this.token += 1;
    this.target = null;
    this.hour = null;
    this.minute = null;
    if (wasActive) this.emitChange();
    return this.status();
  }
}

function formatShutdownTime(status) {
  if (!status || !status.active || status.hour == null || status.minute == null) {
    return '';
  }
  return `${pad(status.hour)}:${pad(status.minute)}`;
}

module.exports = {
  ShutdownScheduler,
  defaultExecuteShutdown,
  formatShutdownTime,
};
