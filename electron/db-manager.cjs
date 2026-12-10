'use strict';

/**
 * Eksekusi operasi database (MySQL & PostgreSQL) untuk fitur Manajemen Database.
 *
 * Dua mode koneksi:
 * - `ssh`   : menjalankan client `mysql`/`psql` di server lewat SSH.
 * - `direct`: memakai driver Node `mysql2`/`pg` langsung ke host:port.
 *
 * Password admin maupun password akun tidak pernah ditulis ke log. Password
 * dikirim ke server lewat variabel lingkungan (MYSQL_PWD/PGPASSWORD) atau
 * koneksi driver, bukan lewat argumen command line.
 */

const { spawn } = require('node:child_process');
const shellEnv = require('./shell-env.cjs');

const DEFAULT_PORT = { mysql: 3306, postgres: 5432 };
const TIMEOUT_MS = 25000;

const DB_RE = /^[A-Za-z0-9_][A-Za-z0-9_$.-]{0,63}$/;
const MYSQL_USER_RE = /^[A-Za-z0-9_.-]{1,32}$/;
const PG_USER_RE = /^[A-Za-z0-9_.-]{1,63}$/;
const MYSQL_HOST_RE = /^[A-Za-z0-9_.:%*-]{1,255}$/;
const PRIVILEGES_RE = /^[A-Z_]+(?: *, *[A-Z_]+)*$/;

function engineOf(connection) {
  return connection && connection.engine === 'postgres' ? 'postgres' : 'mysql';
}

function portOf(connection) {
  return Number(connection.port) || DEFAULT_PORT[engineOf(connection)];
}

function assertText(value, label, required = true) {
  const text = String(value == null ? '' : value).trim();
  if (required && !text) throw new Error(`${label} wajib diisi.`);
  return text;
}

function assertDatabase(value) {
  const text = assertText(value, 'Nama database');
  if (!DB_RE.test(text)) {
    throw new Error(`Nama database tidak valid: "${text}".`);
  }
  return text;
}

function assertUser(connection, value) {
  const text = assertText(value, 'Username');
  const re = engineOf(connection) === 'postgres' ? PG_USER_RE : MYSQL_USER_RE;
  if (!re.test(text)) {
    throw new Error(`Username tidak valid: "${text}".`);
  }
  return text;
}

function assertMysqlHost(value) {
  const text = assertText(value || '%', 'Host akun');
  if (!MYSQL_HOST_RE.test(text)) {
    throw new Error(`Host akun tidak valid: "${text}".`);
  }
  return text;
}

/** Escape string untuk literal SQL MySQL (backslash ikut di-escape). */
function mysqlLiteral(value) {
  return `'${String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\x1a/g, '\\Z')}'`;
}

/** Escape literal SQL PostgreSQL (standar: kutip tunggal digandakan). */
function pgLiteral(value) {
  return `'${String(value == null ? '' : value).replace(/'/g, "''")}'`;
}

function quoteShell(value) {
  return `'${String(value == null ? '' : value).replace(/'/g, `'\\''`)}'`;
}

function quoteMysqlIdent(value) {
  return `\`${String(value).replace(/`/g, '``')}\``;
}

function quotePgIdent(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function mysqlUser(account) {
  return `${mysqlLiteral(account.username)}@${mysqlLiteral(account.host || '%')}`;
}

function pgRole(account) {
  return quotePgIdent(account.username);
}

function spawnCollect(command, args, input, extraEnv) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: shellEnv.env(extraEnv || {}),
      });
    } catch (err) {
      reject(err);
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* abaikan */
      }
      finish(reject, new Error('Koneksi database timeout.'));
    }, TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 100_000) stderr = stderr.slice(-50_000);
    });
    child.on('error', (err) => finish(reject, err));
    child.on('close', (code) =>
      finish(resolve, { code: code == null ? 1 : code, stdout, stderr })
    );

    if (input != null) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

function cleanError(result, fallback) {
  const message = (result.stderr || result.stdout || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-6)
    .join(' ');
  return message || fallback;
}

function buildRemoteCommand(connection, adminPassword, database) {
  const engine = engineOf(connection);
  const host = String(connection.host || '127.0.0.1').trim();
  const port = portOf(connection);
  const user = assertText(connection.adminUser, 'User admin');
  const client = String(connection.clientPath || (engine === 'mysql' ? 'mysql' : 'psql')).trim();

  if (engine === 'mysql') {
    const env = `MYSQL_PWD=${quoteShell(adminPassword)}`;
    const target = database ? ` -D ${quoteShell(database)}` : '';
    return (
      `${env} ${quoteShell(client)} -h ${quoteShell(host)} -P ${port} ` +
      `-u ${quoteShell(user)} --protocol=TCP --connect-timeout=10 -N -B${target}`
    );
  }

  const env = `PGPASSWORD=${quoteShell(adminPassword)}`;
  return (
    `${env} ${quoteShell(client)} -h ${quoteShell(host)} -p ${port} ` +
    `-U ${quoteShell(user)} -d ${quoteShell(database || 'postgres')} ` +
    `-v ON_ERROR_STOP=1 -X -q -A -t -F "$(printf '\\t')"`
  );
}

async function runSsh(connection, adminPassword, sql, database) {
  const sshHost = assertText(connection.sshHost, 'SSH host');
  const sshUser = assertText(connection.sshUser, 'SSH user');
  const sshPort = Number(connection.sshPort) || 22;
  const remote = buildRemoteCommand(connection, adminPassword, database);

  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'ConnectTimeout=10',
    '-p',
    String(sshPort),
    `${sshUser}@${sshHost}`,
    remote,
  ];

  return spawnCollect('ssh', args, sql);
}

function splitLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0);
}

async function connectedMysql(connection, adminPassword) {
  let mysql;
  try {
    mysql = require('mysql2/promise');
  } catch {
    throw new Error(
      'Driver mysql2 belum terpasang. Jalankan `npm install mysql2` atau pakai mode SSH.'
    );
  }

  const client = await mysql.createConnection({
    host: connection.host || '127.0.0.1',
    port: portOf(connection),
    user: assertText(connection.adminUser, 'User admin'),
    password: adminPassword,
    multipleStatements: true,
    connectTimeout: 10000,
  });
  return client;
}

async function connectedPostgres(connection, adminPassword, database) {
  let pg;
  try {
    pg = require('pg');
  } catch {
    throw new Error(
      'Driver pg belum terpasang. Jalankan `npm install pg` atau pakai mode SSH.'
    );
  }

  const client = new pg.Client({
    host: connection.host || '127.0.0.1',
    port: portOf(connection),
    user: assertText(connection.adminUser, 'User admin'),
    password: adminPassword,
    database: database || 'postgres',
    connectionTimeoutMillis: 10000,
    statement_timeout: TIMEOUT_MS,
  });
  await client.connect();
  return client;
}

/** Jalankan SQL; melempar Error jika gagal. */
async function execute(connection, adminPassword, sql, options = {}) {
  const database = options.database || null;

  if (connection.mode === 'ssh') {
    const result = await runSsh(connection, adminPassword, sql, database);
    if (result.code !== 0) {
      throw new Error(cleanError(result, 'Perintah database gagal.'));
    }
    return result.stdout;
  }

  if (engineOf(connection) === 'mysql') {
    const client = await connectedMysql(connection, adminPassword);
    try {
      await client.query({ sql, timeout: TIMEOUT_MS });
    } finally {
      await client.end().catch(() => {});
    }
    return '';
  }

  const client = await connectedPostgres(connection, adminPassword, database);
  try {
    await client.query(sql);
  } finally {
    await client.end().catch(() => {});
  }
  return '';
}

/** Jalankan query dan kembalikan baris berupa array string. */
async function query(connection, adminPassword, sql, options = {}) {
  const database = options.database || null;

  if (connection.mode === 'ssh') {
    const result = await runSsh(connection, adminPassword, sql, database);
    if (result.code !== 0) {
      throw new Error(cleanError(result, 'Query database gagal.'));
    }
    return splitLines(result.stdout).map((line) => line.split('\t'));
  }

  if (engineOf(connection) === 'mysql') {
    const client = await connectedMysql(connection, adminPassword);
    try {
      const [rows] = await client.query({ sql, timeout: TIMEOUT_MS });
      const list = Array.isArray(rows) ? rows : [];
      return list
        .filter((row) => row && typeof row === 'object')
        .map((row) => Object.values(row).map((value) => String(value)));
    } finally {
      await client.end().catch(() => {});
    }
  }

  const client = await connectedPostgres(connection, adminPassword, database);
  try {
    const result = await client.query(sql);
    return (result.rows || []).map((row) =>
      Object.values(row).map((value) => String(value))
    );
  } finally {
    await client.end().catch(() => {});
  }
}

async function test(connection, adminPassword) {
  const rows = await query(
    connection,
    adminPassword,
    engineOf(connection) === 'mysql' ? 'SELECT VERSION()' : 'SELECT version()',
    { database: engineOf(connection) === 'postgres' ? 'postgres' : null }
  );
  const version = rows.length && rows[0].length ? rows[0][0] : '';
  return { ok: true, version };
}

async function listDatabases(connection, adminPassword) {
  if (engineOf(connection) === 'mysql') {
    const rows = await query(connection, adminPassword, 'SHOW DATABASES');
    const systemDatabases = new Set([
      'information_schema',
      'performance_schema',
      'mysql',
      'sys',
    ]);
    return rows
      .map((row) => row[0])
      .filter((name) => name && !systemDatabases.has(name));
  }

  const rows = await query(
    connection,
    adminPassword,
    'SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname',
    { database: 'postgres' }
  );
  return rows.map((row) => row[0]).filter(Boolean);
}

async function listUsers(connection, adminPassword) {  if (engineOf(connection) === 'mysql') {
    const rows = await query(
      connection,
      adminPassword,
      'SELECT User, Host FROM mysql.user ORDER BY User, Host'
    );
    return rows
      .filter((row) => row.length >= 2)
      .map((row) => ({ username: row[0], host: row[1] }))
      .filter((user) => !/^mysql\./i.test(user.username));
  }

  const rows = await query(
    connection,
    adminPassword,
    'SELECT rolname FROM pg_roles WHERE rolcanlogin ORDER BY rolname',
    { database: 'postgres' }
  );
  return rows
    .filter((row) => row.length >= 1)
    .map((row) => ({ username: row[0], host: null }));
}

function mysqlPrivileges(level, custom) {  switch (level) {
    case 'all':
      return 'ALL PRIVILEGES';
    case 'readwrite':
      return 'SELECT, INSERT, UPDATE, DELETE';
    case 'readonly':
      return 'SELECT';
    case 'custom': {
      const value = String(custom || '')
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .trim();
      if (!PRIVILEGES_RE.test(value)) {
        throw new Error('Hak akses custom tidak valid (contoh: SELECT, INSERT).');
      }
      return value;
    }
    default:
      throw new Error(`Tingkat hak akses tidak dikenal: ${level}`);
  }
}

function normalizePrivileges(privileges) {
  return (Array.isArray(privileges) ? privileges : [])
    .map((row) => ({
      database: assertDatabase(row && row.database),
      level: String((row && row.level) || 'all'),
      custom: String((row && row.custom) || ''),
    }))
    .filter(
      (row, index, list) =>
        list.findIndex((other) => other.database === row.database) === index
    );
}

async function createUser(connection, adminPassword, account, password) {
  const engine = engineOf(connection);

  if (engine === 'mysql') {
    const user = mysqlUser(account);
    const sql =
      `CREATE USER IF NOT EXISTS ${user} IDENTIFIED BY ${mysqlLiteral(password)};`;
    try {
      await execute(connection, adminPassword, sql);
      return;
    } catch (err) {
      // MySQL < 5.7.6 belum mendukung CREATE USER IF NOT EXISTS.
      await execute(
        connection,
        adminPassword,
        `GRANT USAGE ON *.* TO ${user} IDENTIFIED BY ${mysqlLiteral(password)};`
      );
      return;
    }
  }

  const role = pgRole(account);
  try {
    await execute(
      connection,
      adminPassword,
      `CREATE ROLE ${role} LOGIN PASSWORD ${pgLiteral(password)};`,
      { database: 'postgres' }
    );
  } catch (err) {
    const message = err && err.message ? err.message : '';
    if (!/already exists/i.test(message)) throw err;
  }
}

async function setPassword(connection, adminPassword, account, password) {
  const engine = engineOf(connection);

  if (engine === 'mysql') {
    const user = mysqlUser(account);
    try {
      await execute(
        connection,
        adminPassword,
        `ALTER USER ${user} IDENTIFIED BY ${mysqlLiteral(password)};`
      );
      return;
    } catch (err) {
      // MySQL < 5.7.6: ALTER USER ... IDENTIFIED BY belum ada.
      await execute(
        connection,
        adminPassword,
        `SET PASSWORD FOR ${user} = PASSWORD(${mysqlLiteral(password)});`
      );
      return;
    }
  }

  await execute(
    connection,
    adminPassword,
    `ALTER ROLE ${pgRole(account)} WITH LOGIN PASSWORD ${pgLiteral(password)};`,
    { database: 'postgres' }
  );
}

async function dropUser(connection, adminPassword, account) {
  if (engineOf(connection) === 'mysql') {
    await execute(
      connection,
      adminPassword,
      `DROP USER IF EXISTS ${mysqlUser(account)};`
    );
    return;
  }

  // Default privileges membuat role tidak bisa di-DROP (pg_default_acl).
  // Cabut dulu di database yang pernah diatur lewat aplikasi ini.
  const databases = (Array.isArray(account.privileges) ? account.privileges : [])
    .map((row) => {
      try {
        return assertDatabase(row && row.database);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  for (const database of databases) {
    try {
      await execute(
        connection,
        adminPassword,
        [
          `REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${pgRole(account)};`,
          `REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${pgRole(account)};`,
          `REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${pgRole(account)};`,
          `REVOKE USAGE ON SCHEMA public FROM ${pgRole(account)};`,
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${pgRole(account)};`,
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${pgRole(account)};`,
          `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM ${pgRole(account)};`,
          `REVOKE CONNECT, TEMP ON DATABASE ${quotePgIdent(database)} FROM ${pgRole(account)};`,
        ].join('\n'),
        { database }
      );
    } catch {
      /* lanjut; DROP ROLE akan memberi pesan yang jelas bila masih gagal */
    }
  }

  await execute(
    connection,
    adminPassword,
    `DROP ROLE IF EXISTS ${pgRole(account)};`,
    { database: 'postgres' }
  );
}

function pgGrantScript(privilege) {
  const role = pgRole(privilege.account);
  const database = quotePgIdent(privilege.database);
  const level = privilege.level;

  if (level === 'custom') {
    const privs = mysqlPrivileges(level, privilege.custom);
    return [
      `GRANT CONNECT ON DATABASE ${database} TO ${role};`,
      `GRANT USAGE ON SCHEMA public TO ${role};`,
      `GRANT ${privs} ON ALL TABLES IN SCHEMA public TO ${role};`,
      `GRANT ${privs} ON ALL SEQUENCES IN SCHEMA public TO ${role};`,
    ].join('\n');
  }

  if (level === 'readonly') {
    return [
      `GRANT CONNECT ON DATABASE ${database} TO ${role};`,
      `GRANT USAGE ON SCHEMA public TO ${role};`,
      `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role};`,
      `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${role};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO ${role};`,
    ].join('\n');
  }

  if (level === 'readwrite') {
    return [
      `GRANT CONNECT ON DATABASE ${database} TO ${role};`,
      `GRANT USAGE ON SCHEMA public TO ${role};`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role};`,
      `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${role};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${role};`,
    ].join('\n');
  }

  return [
    `GRANT CONNECT, TEMP ON DATABASE ${database} TO ${role};`,
    `GRANT USAGE ON SCHEMA public TO ${role};`,
    `GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${role};`,
    `GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${role};`,
    `GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO ${role};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO ${role};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO ${role};`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON FUNCTIONS TO ${role};`,
  ].join('\n');
}

async function applyPrivileges(
  connection,
  adminPassword,
  account,
  privileges,
  revoked
) {
  const engine = engineOf(connection);
  const rows = normalizePrivileges(privileges);
  const removed = (Array.isArray(revoked) ? revoked : [])
    .map((row) => {
      try {
        return assertDatabase(row && row.database);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const warnings = [];

  const revokeDatabase = async (database, report) => {
    try {
      if (engine === 'mysql') {
        await execute(
          connection,
          adminPassword,
          `REVOKE ALL PRIVILEGES ON ${quoteMysqlIdent(database)}.* FROM ${mysqlUser(account)};`
        );
      } else {
        await execute(
          connection,
          adminPassword,
          [
            `REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${pgRole(account)};`,
            `REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${pgRole(account)};`,
            `REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${pgRole(account)};`,
            `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${pgRole(account)};`,
            `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${pgRole(account)};`,
            `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM ${pgRole(account)};`,
            `REVOKE CONNECT, TEMP ON DATABASE ${quotePgIdent(database)} FROM ${pgRole(account)};`,
          ].join('\n'),
          { database }
        );
      }
    } catch (err) {
      // REVOKE sering gagal bila memang belum ada grant; abaikan kecuali
      // dipakai untuk database yang benar-benar dihapus dari daftar.
      const message = String((err && err.message) || err);
      if (report && !/no such grant/i.test(message)) {
        warnings.push(`Gagal mencabut akses di ${database}: ${message}`);
      }
    }
  };

  for (const database of removed) {
    await revokeDatabase(database, true);
  }

  for (const row of rows) {
    // Jadikan level hak akses sebagai sumber kebenaran: cabut dulu grant lama
    // di database ini, lalu terapkan yang baru. Ini juga menangani perubahan
    // level, mis. dari baca/tulis menjadi hanya baca.
    await revokeDatabase(row.database, false);

    try {
      if (engine === 'mysql') {
        const privs = mysqlPrivileges(row.level, row.custom);
        await execute(
          connection,
          adminPassword,
          `GRANT ${privs} ON ${quoteMysqlIdent(row.database)}.* TO ${mysqlUser(account)};`
        );
      } else {
        await execute(
          connection,
          adminPassword,
          pgGrantScript({
            account,
            database: row.database,
            level: row.level,
            custom: row.custom,
          }),
          { database: row.database }
        );
      }
    } catch (err) {
      warnings.push(
        `Gagal memberi akses ${row.database}: ${err.message || err}`
      );
    }
  }

  if (warnings.length > 0) {
    throw new Error(
      `Sebagian hak akses gagal diterapkan:\n- ${warnings.join('\n- ')}`
    );
  }
}

/**
 * MySQL 8 mengurai `ALL PRIVILEGES` menjadi puluhan nama privilege di SHOW
 * GRANTS. Bila daftarnya sudah seluas itu, tampilkan sebagai satu ringkasan
 * "semua" dan simpan daftar aslinya di `detail` untuk tooltip.
 */
const MYSQL_ALL_PRIVILEGE_LIMIT = 20;

function collapseMysqlPrivileges(entry) {
  if (entry.privileges.length < MYSQL_ALL_PRIVILEGE_LIMIT) return entry;
  return {
    ...entry,
    privileges: ['ALL PRIVILEGES'],
    detail: entry.privileges.join(', '),
  };
}

/** Ubah baris SHOW GRANTS menjadi daftar akses per database. */
function parseMysqlGrants(lines) {
  const entries = new Map();

  for (const line of lines) {
    const text = String(line || '').trim();
    const match = /^GRANT (.+?) ON (.+?) TO /i.exec(text);
    if (!match) continue;

    const privilegeText = match[1].toUpperCase();
    if (/^USAGE$/i.test(privilegeText)) continue;

    let database = null;
    let table = null;
    const target = match[2];

    if (target === '*.*') {
      database = '*';
    } else {
      const parsed = /^`([^`]+)`\.(.+)$/.exec(target);
      if (!parsed) continue;
      database = parsed[1];
      if (parsed[2] !== '*') {
        table = parsed[2].replace(/`/g, '');
      }
    }

    const privileges = privilegeText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    const key = `${database}\u0000${table || ''}`;
    const entry = entries.get(key) || { database, table, privileges: [] };
    for (const privilege of privileges) {
      if (!entry.privileges.includes(privilege)) {
        entry.privileges.push(privilege);
      }
    }
    entries.set(key, entry);
  }

  return [...entries.values()].map(collapseMysqlPrivileges);
}

/**
 * Ambil grant PostgreSQL yang diberikan eksplisit kepada role.
 *
 * `has_database_privilege()` / `has_table_privilege()` tidak dipakai karena
 * ikut menghitung privilege turunan: PostgreSQL memberi CONNECT dan TEMPORARY
 * kepada PUBLIC di setiap database, sehingga semua role terlihat punya akses
 * ke semua database. Di sini ACL dibaca langsung lewat `aclexplode()` dan
 * hanya baris dengan grantee = role itu sendiri yang diambil; PUBLIC
 * (grantee 0) dan privilege warisan role lain sengaja diabaikan.
 */
const PG_PRIVILEGES_SQL = `
SELECT 'database' AS scope, r.rolname, a.privilege_type
FROM pg_database d
CROSS JOIN LATERAL aclexplode(
  coalesce(d.datacl, acldefault('d', d.datdba))
) a
JOIN pg_roles r ON r.oid = a.grantee
WHERE d.datname = current_database()
  AND r.rolcanlogin
  AND a.grantee <> 0
UNION ALL
SELECT 'table' AS scope, r.rolname, a.privilege_type
FROM pg_roles r
JOIN pg_class c
  ON c.relkind IN ('r', 'p', 'v', 'm', 'f')
JOIN pg_namespace n
  ON n.oid = c.relnamespace
 AND n.nspname NOT IN ('pg_catalog', 'information_schema')
CROSS JOIN LATERAL aclexplode(
  coalesce(c.relacl, acldefault('r', c.relowner))
) a
WHERE r.rolcanlogin
  AND a.grantee = r.oid
`;

/** Urutan tampilan privilege PostgreSQL; nama PostgreSQL -> label pendek. */
const PG_PRIVILEGE_LABELS = {
  CONNECT: 'CONNECT',
  TEMPORARY: 'TEMP',
  CREATE: 'CREATE',
  USAGE: 'USAGE',
  SELECT: 'SELECT',
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
  TRUNCATE: 'TRUNCATE',
  REFERENCES: 'REFERENCES',
  TRIGGER: 'TRIGGER',
};

const PG_PRIVILEGE_ORDER = [
  'CONNECT',
  'CREATE',
  'TEMP',
  'USAGE',
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
];

function pgPrivilegeLabel(value) {
  const privilege = String(value || '').toUpperCase();
  if (!privilege) return null;
  return PG_PRIVILEGE_LABELS[privilege] || privilege;
}

function sortPgPrivileges(list) {
  return list.slice().sort((a, b) => {
    const indexA = PG_PRIVILEGE_ORDER.indexOf(a);
    const indexB = PG_PRIVILEGE_ORDER.indexOf(b);
    return (indexA < 0 ? 99 : indexA) - (indexB < 0 ? 99 : indexB);
  });
}

/**
 * Ambil hak akses aktual dari server untuk sekumpulan akun.
 * Mengembalikan Map dengan key `username\0host`.
 */
async function collectPrivileges(connection, adminPassword, accounts) {
  const engine = engineOf(connection);
  const keys = new Set(
    (Array.isArray(accounts) ? accounts : []).map(
      (account) => `${account.username}\u0000${account.host || ''}`
    )
  );
  const result = new Map();

  if (engine === 'mysql') {
    for (const account of accounts) {
      const key = `${account.username}\u0000${account.host || ''}`;
      try {
        const rows = await query(
          connection,
          adminPassword,
          `SHOW GRANTS FOR ${mysqlLiteral(account.username)}@${mysqlLiteral(account.host || '%')};`
        );
        result.set(key, parseMysqlGrants(rows.map((row) => row.join(' '))));
      } catch {
        result.set(key, []);
      }
    }
    return result;
  }

  const databases = (
    await query(
      connection,
      adminPassword,
      'SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname',
      { database: 'postgres' }
    )
  )
    .map((row) => row[0])
    .filter(Boolean);

  for (const database of databases) {
    let rows = [];
    try {
      rows = await query(connection, adminPassword, PG_PRIVILEGES_SQL, {
        database,
      });
    } catch (err) {
      console.warn(
        `[db] Gagal membaca hak akses di database "${database}": ${err.message || err}`
      );
      continue;
    }

    for (const row of rows) {
      const username = row[1];
      const key = `${username}\u0000`;
      if (keys.size > 0 && !keys.has(key)) continue;

      const privilege = pgPrivilegeLabel(row[2]);
      if (!privilege) continue;

      const list = result.get(key) || [];
      let entry = list.find((item) => item.database === database);
      if (!entry) {
        entry = { database, table: null, privileges: [] };
        list.push(entry);
      }
      if (!entry.privileges.includes(privilege)) {
        entry.privileges.push(privilege);
      }
      result.set(key, list);
    }
  }

  for (const list of result.values()) {
    for (const entry of list) {
      entry.privileges = sortPgPrivileges(entry.privileges);
    }
  }

  return result;
}

module.exports = {
  test,
  listDatabases,
  listUsers,
  createUser,
  setPassword,
  dropUser,
  applyPrivileges,
  collectPrivileges,
};
