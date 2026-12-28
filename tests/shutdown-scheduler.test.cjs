'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ShutdownScheduler } = require('../electron/shutdown-scheduler.cjs');

function createHarness(initial = '2026-12-28T10:00:00') {
  let now = new Date(initial);
  let nextId = 1;
  const timers = new Map();
  const executed = [];
  const changes = [];

  const scheduler = new ShutdownScheduler({
    now: () => new Date(now.getTime()),
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    execute: () => {
      executed.push(new Date(now.getTime()));
    },
    onChange: (status) => changes.push(status),
    logger: { error() {} },
  });

  return {
    scheduler,
    executed,
    changes,
    get timerCount() {
      return timers.size;
    },
    get now() {
      return new Date(now.getTime());
    },
    setNow(value) {
      now = new Date(value);
    },
    advance(ms) {
      now = new Date(now.getTime() + ms);
      for (const [id, timer] of [...timers]) {
        timer.ms -= ms;
        if (timer.ms <= 0) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
  };
}

test('menjadwalkan waktu hari ini dan menghitung target dengan benar', () => {
  const h = createHarness('2026-12-28T10:00:00');
  const status = h.scheduler.schedule(10, 5);

  assert.equal(status.active, true);
  assert.equal(status.hour, 10);
  assert.equal(status.minute, 5);
  assert.equal(status.scheduledAt, new Date('2026-12-28T10:05:00').toISOString());
  assert.equal(h.timerCount, 1);
  assert.equal(h.executed.length, 0);

  h.advance(5 * 60 * 1000);
  assert.equal(h.executed.length, 1);
  assert.equal(h.executed[0].toISOString(), new Date('2026-12-28T10:05:00').toISOString());
});

test('waktu yang sudah lewat dijadwalkan untuk hari berikutnya', () => {
  const h = createHarness('2026-12-28T10:00:00');
  const status = h.scheduler.schedule(9, 30);

  assert.equal(status.scheduledAt, new Date('2026-12-29T09:30:00').toISOString());
  h.advance(23.5 * 60 * 60 * 1000);
  assert.equal(h.executed.length, 1);
  assert.equal(
    h.executed[0].toISOString(),
    new Date('2026-12-29T09:30:00').toISOString()
  );
});

test('shutdown hanya dieksekusi sekali lalu state langsung reset', () => {
  const h = createHarness('2026-12-28T10:00:00');
  h.scheduler.schedule(10, 5);

  h.advance(5 * 60 * 1000);
  assert.equal(h.executed.length, 1);

  const status = h.scheduler.status();
  assert.equal(status.active, false);
  assert.equal(status.scheduledAt, null);
  assert.equal(status.hour, null);
  assert.equal(status.minute, null);
  assert.ok(status.lastFiredAt);
  assert.equal(h.timerCount, 0);

  // Waktu berjalan jauh setelah target, tidak boleh ada eksekusi ulang.
  h.advance(24 * 60 * 60 * 1000);
  assert.equal(h.executed.length, 1);
});

test('mengganti jadwal membatalkan timer lama', () => {
  const h = createHarness('2026-12-28T10:00:00');
  h.scheduler.schedule(10, 5);
  h.scheduler.schedule(10, 10);

  assert.equal(h.timerCount, 1);
  h.advance(5 * 60 * 1000);
  assert.equal(h.executed.length, 0);

  h.advance(5 * 60 * 1000);
  assert.equal(h.executed.length, 1);
  assert.equal(h.executed[0].toISOString(), new Date('2026-12-28T10:10:00').toISOString());
});

test('membatalkan jadwal mencegah shutdown', () => {
  const h = createHarness('2026-12-28T10:00:00');
  h.scheduler.schedule(10, 5);
  const status = h.scheduler.cancel();

  assert.equal(status.active, false);
  assert.equal(h.timerCount, 0);
  h.advance(60 * 60 * 1000);
  assert.equal(h.executed.length, 0);
});

test('instance baru (PC menyala lagi) selalu mulai tanpa jadwal', () => {
  const first = createHarness('2026-12-28T10:00:00');
  first.scheduler.schedule(10, 5);
  assert.equal(first.scheduler.status().active, true);

  const restarted = createHarness('2026-12-28T10:02:00');
  const status = restarted.scheduler.status();
  assert.equal(status.active, false);
  assert.equal(status.scheduledAt, null);
  assert.equal(restarted.timerCount, 0);
});

test('validasi jam dan menit', () => {
  const h = createHarness();
  assert.throws(() => h.scheduler.schedule(24, 0), /Jam tidak valid/);
  assert.throws(() => h.scheduler.schedule(-1, 0), /Jam tidak valid/);
  assert.throws(() => h.scheduler.schedule(1.5, 0), /Jam tidak valid/);
  assert.throws(() => h.scheduler.schedule(0, 60), /Menit tidak valid/);
  assert.throws(() => h.scheduler.schedule(0, -1), /Menit tidak valid/);
  assert.throws(() => h.scheduler.schedule(0, 'abc'), /Menit tidak valid/);
});

test('onChange mengabarkan jadwal dibuat, dibatalkan, dan dieksekusi', () => {
  const h = createHarness('2026-12-28T10:00:00');
  h.scheduler.schedule(10, 1);
  h.scheduler.cancel();
  h.scheduler.schedule(10, 2);
  h.advance(2 * 60 * 1000);

  assert.equal(h.changes.length, 4);
  assert.equal(h.changes[0].active, true);
  assert.equal(h.changes[1].active, false);
  assert.equal(h.changes[2].active, true);
  assert.equal(h.changes[3].active, false);
  assert.equal(h.executed.length, 1);
});
