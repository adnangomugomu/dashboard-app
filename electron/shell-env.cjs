'use strict';

const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const MARKER = '__ADNANDEV_PATH__';
const TIMEOUT_MS = 3000;

let cachedPath = null;
let cachedEnv = null;

/** Direktori bin yang umum dipakai user tapi sering absen dari PATH .desktop. */
function commonDirs() {
  const home = os.homedir();
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.deno', 'bin'),
    path.join(home, '.flutter', 'bin'),
    path.join(home, 'Android', 'Sdk', 'platform-tools'),
    path.join(home, 'Android', 'Sdk', 'emulator'),
    path.join(home, 'Android', 'Sdk', 'cmdline-tools', 'latest', 'bin'),
    '/snap/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
}

function shellPath() {
  const shell =
    process.env.SHELL || (os.userInfo && os.userInfo().shell) || '/bin/bash';

  // Shell interaktif (-i) perlu agar PATH dari ~/.zshrc / ~/.bashrc ikut
  // terbaca, mis. folder Android SDK platform-tools (adb).
  for (const args of [['-ilc', `printf "${MARKER}%s" "$PATH"`], ['-lc', `printf "${MARKER}%s" "$PATH"`]]) {
    try {
      const out = execFileSync(shell, args, {
        timeout: TIMEOUT_MS,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, TERM: 'dumb' },
      });
      const idx = out.lastIndexOf(MARKER);
      if (idx !== -1) {
        const value = out.slice(idx + MARKER.length).trim();
        if (value) return value;
      }
    } catch {
      /* coba cara berikutnya */
    }
  }

  try {
    return execFileSync('/bin/sh', ['-c', 'printf %s "$PATH"'], {
      timeout: TIMEOUT_MS,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/**
 * PATH lengkap: gabungan PATH proses + PATH shell login user + folder umum.
 * Hasil di-cache karena relatif mahal (spawn shell).
 */
function resolvedPath() {
  if (cachedPath) return cachedPath;

  const seen = new Set();
  const parts = [];

  const push = (value) => {
    for (const dir of String(value || '').split(':')) {
      const clean = dir.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      parts.push(clean);
    }
  };

  push(shellPath());
  push(process.env.PATH);
  for (const dir of commonDirs()) {
    if (fs.existsSync(dir)) push(dir);
  }
  push('/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin');

  cachedPath = parts.join(':');
  return cachedPath;
}

/** Env untuk spawn: sama seperti process.env tapi PATH-nya sudah lengkap. */
function env(extra = {}) {
  if (!cachedEnv) {
    cachedEnv = { ...process.env, PATH: resolvedPath() };
  }
  return { ...cachedEnv, ...extra };
}

module.exports = { env, resolvedPath };
