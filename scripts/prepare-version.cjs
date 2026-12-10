'use strict';

/**
 * Menyiapkan versi build tanpa mengubah file yang dilacak git.
 *
 * Sumber versi: `.env` (APP_VERSION). State build terakhir juga disimpan di
 * `.env` (LAST_BUILD_VERSION), jadi build tidak mengotori `package.json`,
 * `package-lock.json`, atau working tree.
 *
 * Aturan:
 * - APP_VERSION sama dengan LAST_BUILD_VERSION -> patch dinaikkan
 *   (contoh 1.0.1 -> 1.0.2).
 * - APP_VERSION berbeda dengan LAST_BUILD_VERSION -> dianggap perubahan manual,
 *   versi dipakai apa adanya. Build berikutnya increment dari situ.
 * - `.env` belum ada -> mulai dari versi `package.json` lalu patch dinaikkan,
 *   supaya tidak menabrak rilis terakhir yang tercatat di sana.
 *
 * Versi hasil disuntikkan ke electron-builder lewat `scripts/build.cjs`
 * (extraMetadata.version dan buildVersion), bukan dengan menulis package.json.
 */

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');

function readEnv(file) {
  if (!fs.existsSync(file)) {
    return {};
  }

  const result = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const separator = trimmed.indexOf('=');
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function writeEnv(file, values) {
  const exists = fs.existsSync(file);
  const lines = exists ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const pending = new Set(Object.keys(values));
  const next = [];

  for (const line of lines) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (match && pending.has(match[1])) {
      next.push(`${match[1]}=${values[match[1]]}`);
      pending.delete(match[1]);
    } else {
      next.push(line);
    }
  }

  for (const key of pending) {
    next.push(`${key}=${values[key]}`);
  }

  while (next.length > 0 && next[next.length - 1] === '') {
    next.pop();
  }

  fs.writeFileSync(file, next.join('\n') + '\n');
}

function bumpPatch(version) {
  const parts = String(version).split('.').map(Number);
  if (
    parts.length !== 3 ||
    parts.some((n) => !Number.isInteger(n) || n < 0)
  ) {
    throw new Error(`Format versi tidak valid: ${version}`);
  }
  parts[2] += 1;
  return parts.join('.');
}

function prepare() {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
  );
  const env = readEnv(envPath);
  const base = String(env.APP_VERSION || pkg.version || '').trim();
  const last = String(env.LAST_BUILD_VERSION || '').trim();

  if (!base) {
    throw new Error('Versi tidak ditemukan di .env maupun package.json');
  }

  let version;
  if (!env.APP_VERSION) {
    version = bumpPatch(base);
    console.log(`[version] .env belum ada, mulai dari ${base} -> ${version}`);
  } else if (last && last === base) {
    version = bumpPatch(base);
    console.log(`[version] ${base} -> ${version}`);
  } else if (last) {
    version = base;
    console.log(`[version] Versi diubah manual: ${last} -> ${version}`);
  } else {
    version = base;
    console.log(`[version] Build pertama: ${version}`);
  }

  writeEnv(envPath, {
    APP_VERSION: version,
    LAST_BUILD_VERSION: version,
  });
  console.log(`[version] Build v${version}`);
  return version;
}

module.exports = { prepare };

if (require.main === module) {
  prepare();
}
