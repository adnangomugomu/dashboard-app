'use strict';

/**
 * Build APP dengan versi dari `.env`, tanpa mengubah file yang dilacak git.
 *
 * Pemakaian:
 *   node scripts/build.cjs            # electron-builder --linux
 *   node scripts/build.cjs AppImage   # electron-builder --linux AppImage
 *   node scripts/build.cjs --dir      # build unpacked untuk uji cepat
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { prepare } = require('./prepare-version.cjs');

const root = path.join(__dirname, '..');
const version = prepare();

const targetArgs = process.argv.slice(2);
const hasPlatformFlag = targetArgs.some((arg) => arg === '--linux' || arg === '-l');
const hasBareTarget = targetArgs.some((arg) => !arg.startsWith('-'));
let args;

if (targetArgs.length === 0) {
  args = ['--linux'];
} else if (hasBareTarget && !hasPlatformFlag) {
  // electron-builder v26 tidak menerima nama target tanpa flag platform.
  args = ['--linux', ...targetArgs];
} else {
  args = [...targetArgs];
}

args.push(
  `--config.extraMetadata.version=${version}`,
  `--config.buildVersion=${version}`,
);

const result = spawnSync(
  path.join(root, 'node_modules', '.bin', 'electron-builder'),
  args,
  { cwd: root, stdio: 'inherit' },
);

if (result.error) {
  console.error(`[build] Gagal menjalankan electron-builder: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
