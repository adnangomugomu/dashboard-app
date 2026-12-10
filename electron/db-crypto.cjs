'use strict';

/**
 * Enkripsi password database memakai safeStorage Electron (keyring OS).
 *
 * Format yang disimpan di config:
 * - `enc:v1:<base64>`  -> dienkripsi safeStorage (utama).
 * - `plain:<base64>`   -> fallback bila OS tidak menyediakan keyring.
 * - teks lain          -> data lama/plaintext, tetap bisa dibaca.
 */

const { safeStorage } = require('electron');

const ENC_PREFIX = 'enc:v1:';
const PLAIN_PREFIX = 'plain:';

function isAvailable() {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function encrypt(value) {
  const text = String(value == null ? '' : value);
  if (!text) return '';

  if (!isAvailable()) {
    throw new Error(
      'Keyring OS tidak aktif, jadi password tidak disimpan agar tidak bocor. ' +
        'Aktifkan gnome-keyring/KWallet lalu jalankan ulang aplikasi.'
    );
  }

  return ENC_PREFIX + safeStorage.encryptString(text).toString('base64');
}

function decrypt(value) {
  const token = String(value == null ? '' : value);
  if (!token) return '';

  if (token.startsWith(ENC_PREFIX)) {
    try {
      return safeStorage.decryptString(
        Buffer.from(token.slice(ENC_PREFIX.length), 'base64')
      );
    } catch {
      return '';
    }
  }

  if (token.startsWith(PLAIN_PREFIX)) {
    try {
      return Buffer.from(token.slice(PLAIN_PREFIX.length), 'base64').toString(
        'utf8'
      );
    } catch {
      return '';
    }
  }

  return token;
}

module.exports = { encrypt, decrypt };
