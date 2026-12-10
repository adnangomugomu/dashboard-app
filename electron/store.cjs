'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_BACKUPS = 20;

/**
 * Penyimpanan konfigurasi projek & service dalam satu file JSON.
 * Struktur: { projects: [ { id, name, createdAt, services: [ ... ] } ] }
 *
 * Setiap kali menyimpan, isi file lama otomatis dibackup ke folder `backups/`
 * (maksimal MAX_BACKUPS file terakhir). Jika file utama rusak, backup terbaru
 * dipakai sebagai fallback.
 */
class Store {
  constructor(file) {
    this.file = file;
    this.data = { projects: [], commands: [], databases: [], dbAccounts: [] };
    this.load();
    // File berisi kredensial terenkripsi: hanya boleh dibaca pemiliknya.
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      /* abaikan */
    }
  }

  get backupsDir() {
    return path.join(path.dirname(this.file), 'backups');
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = {
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        commands: Array.isArray(parsed.commands) ? parsed.commands : [],
        databases: Array.isArray(parsed.databases) ? parsed.databases : [],
        dbAccounts: Array.isArray(parsed.dbAccounts) ? parsed.dbAccounts : [],
      };
    } catch {
      const recovered = this.loadLatestBackup();
      if (recovered) {
        this.data = recovered;
        this.write();
        console.log('[store] config rusak, dipulihkan dari backup terbaru');
      } else {
        this.data = { projects: [], commands: [], databases: [], dbAccounts: [] };
        this.write();
      }
    }
  }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* abaikan */
    }
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      /* abaikan */
    }
  }

  save() {
    this.backupCurrent();
    this.write();
  }

  backupCurrent() {
    try {
      if (!fs.existsSync(this.file)) return;
      const current = fs.readFileSync(this.file, 'utf8');
      if (!current.trim()) return;

      // Jangan backup file yang rusak.
      try {
        JSON.parse(current);
      } catch {
        return;
      }

      fs.mkdirSync(this.backupsDir, { recursive: true, mode: 0o700 });
      const files = this.listBackups();

      const latest = files[files.length - 1];
      if (latest) {
        const latestContent = fs.readFileSync(
          path.join(this.backupsDir, latest),
          'utf8'
        );
        if (latestContent === current) return;
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFile = path.join(this.backupsDir, `config-${stamp}.json`);
      fs.writeFileSync(backupFile, current, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(backupFile, 0o600);
      } catch {
        /* abaikan */
      }

      const all = this.listBackups();
      for (const name of all.slice(0, Math.max(0, all.length - MAX_BACKUPS))) {
        fs.rmSync(path.join(this.backupsDir, name), { force: true });
      }
    } catch (err) {
      console.error('[store] gagal membuat backup:', err.message);
    }
  }

  listBackups() {
    try {
      return fs
        .readdirSync(this.backupsDir)
        .filter((name) => /^config-.*\.json$/.test(name))
        .sort();
    } catch {
      return [];
    }
  }

  loadLatestBackup() {
    for (const name of this.listBackups().reverse()) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(this.backupsDir, name), 'utf8')
        );
        if (Array.isArray(parsed.projects)) {
          return {
            projects: parsed.projects,
            commands: Array.isArray(parsed.commands) ? parsed.commands : [],
            databases: Array.isArray(parsed.databases) ? parsed.databases : [],
            dbAccounts: Array.isArray(parsed.dbAccounts)
              ? parsed.dbAccounts
              : [],
          };
        }
      } catch {
        /* coba backup berikutnya */
      }
    }
    return null;
  }

  getData() {
    return this.data;
  }

  getProject(id) {
    return this.data.projects.find((p) => p.id === id) || null;
  }

  addProject(name) {
    const project = {
      id: randomUUID(),
      name: String(name).trim(),
      createdAt: new Date().toISOString(),
      services: [],
    };
    this.data.projects.push(project);
    this.save();
    return project;
  }

  updateProject(id, patch) {
    const project = this.getProject(id);
    if (!project) return null;
    if (patch.name != null) project.name = String(patch.name).trim();
    this.save();
    return project;
  }

  deleteProject(id) {
    const idx = this.data.projects.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.data.projects.splice(idx, 1);
    this.save();
    return true;
  }

  findService(id) {
    for (const project of this.data.projects) {
      const service = project.services.find((s) => s.id === id);
      if (service) return { ...service, projectId: project.id };
    }
    return null;
  }

  addService(projectId, data) {
    const project = this.getProject(projectId);
    if (!project) return null;

    const service = {
      id: randomUUID(),
      name: String(data.name).trim(),
      path: String(data.path).trim(),
      command: String(data.command).trim(),
      port: data.port ? Number(data.port) : null,
      link: data.link ? String(data.link).trim() : null,
      icon: data.icon ? String(data.icon).slice(0, 16) : null,
      createdAt: new Date().toISOString(),
    };
    project.services.push(service);
    this.save();
    return service;
  }

  updateService(id, patch) {
    const found = this.findService(id);
    if (!found) return null;
    const project = this.getProject(found.projectId);
    const service = project.services.find((s) => s.id === id);
    if (patch.name != null) service.name = String(patch.name).trim();
    if (patch.path != null) service.path = String(patch.path).trim();
    if (patch.command != null) service.command = String(patch.command).trim();
    if (patch.port !== undefined) {
      service.port = patch.port ? Number(patch.port) : null;
    }
    if (patch.link !== undefined) {
      service.link = patch.link ? String(patch.link).trim() : null;
    }
    if (patch.icon !== undefined) {
      service.icon = patch.icon ? String(patch.icon).slice(0, 16) : null;
    }
    this.save();
    return service;
  }

  deleteService(id) {
    const found = this.findService(id);
    if (!found) return false;
    const project = this.getProject(found.projectId);
    project.services = project.services.filter((s) => s.id !== id);
    this.save();
    return true;
  }

  moveService(id, targetProjectId) {
    const found = this.findService(id);
    if (!found) return null;

    const target = this.getProject(targetProjectId);
    if (!target) return null;
    if (found.projectId === targetProjectId) return found;

    const source = this.getProject(found.projectId);
    const idx = source.services.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    const [service] = source.services.splice(idx, 1);
    target.services.push(service);
    this.save();
    return service;
  }

  addCommand(data) {
    const command = {
      id: randomUUID(),
      name: String(data.name).trim(),
      command: String(data.command).trim(),
      icon: data.icon ? String(data.icon).slice(0, 16) : null,
      background: data.background === true,
      createdAt: new Date().toISOString(),
    };
    this.data.commands.push(command);
    this.save();
    return command;
  }

  updateCommand(id, patch) {
    const command = this.data.commands.find((c) => c.id === id);
    if (!command) return null;
    if (patch.name != null) command.name = String(patch.name).trim();
    if (patch.command != null) {
      command.command = String(patch.command).trim();
    }
    if (patch.icon !== undefined) {
      command.icon = patch.icon ? String(patch.icon).slice(0, 16) : null;
    }
    if (patch.background !== undefined) {
      command.background = patch.background === true;
    }
    this.save();
    return command;
  }

  deleteCommand(id) {
    const idx = this.data.commands.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.data.commands.splice(idx, 1);
    this.save();
    return true;
  }

  // ------------------------------------------------------------- database

  getDatabase(id) {
    return this.data.databases.find((db) => db.id === id) || null;
  }

  addDatabase(data) {
    const database = {
      id: randomUUID(),
      name: String(data.name || '').trim(),
      engine: data.engine === 'postgres' ? 'postgres' : 'mysql',
      versionLabel: data.versionLabel ? String(data.versionLabel).trim() : '',
      mode: data.mode === 'direct' ? 'direct' : 'ssh',
      host: String(data.host || '').trim(),
      port: data.port ? Number(data.port) : null,
      sshHost: String(data.sshHost || '').trim(),
      sshPort: data.sshPort ? Number(data.sshPort) : null,
      sshUser: String(data.sshUser || '').trim(),
      clientPath: data.clientPath ? String(data.clientPath).trim() : '',
      adminUser: String(data.adminUser || '').trim(),
      adminPassword: data.adminPassword ? String(data.adminPassword) : '',
      createdAt: new Date().toISOString(),
    };
    this.data.databases.push(database);
    this.save();
    return database;
  }

  updateDatabase(id, patch) {
    const database = this.getDatabase(id);
    if (!database) return null;

    for (const key of [
      'name',
      'versionLabel',
      'host',
      'sshHost',
      'sshUser',
      'clientPath',
      'adminUser',
    ]) {
      if (patch[key] != null) database[key] = String(patch[key]).trim();
    }
    if (patch.engine != null) {
      database.engine = patch.engine === 'postgres' ? 'postgres' : 'mysql';
    }
    if (patch.mode != null) {
      database.mode = patch.mode === 'direct' ? 'direct' : 'ssh';
    }
    if (patch.port !== undefined) {
      database.port = patch.port ? Number(patch.port) : null;
    }
    if (patch.sshPort !== undefined) {
      database.sshPort = patch.sshPort ? Number(patch.sshPort) : null;
    }
    if (patch.adminPassword != null) {
      database.adminPassword = String(patch.adminPassword);
    }

    this.save();
    return database;
  }

  deleteDatabase(id) {
    const idx = this.data.databases.findIndex((db) => db.id === id);
    if (idx === -1) return false;
    this.data.databases.splice(idx, 1);
    this.data.dbAccounts = this.data.dbAccounts.filter(
      (account) => account.connectionId !== id
    );
    this.save();
    return true;
  }

  reorderDatabases(ids) {
    const byId = new Map(this.data.databases.map((db) => [db.id, db]));
    const next = [];
    const seen = new Set();

    for (const rawId of Array.isArray(ids) ? ids : []) {
      const id = String(rawId);
      if (seen.has(id)) continue;
      const database = byId.get(id);
      if (!database) continue;
      next.push(database);
      seen.add(id);
    }

    for (const database of this.data.databases) {
      if (!seen.has(database.id)) next.push(database);
    }

    this.data.databases = next;
    this.save();
    return this.data.databases;
  }

  getDbAccounts(connectionId) {
    return this.data.dbAccounts.filter(
      (account) => account.connectionId === connectionId
    );
  }

  findDbAccount(id) {
    return this.data.dbAccounts.find((account) => account.id === id) || null;
  }

  addDbAccount(data) {
    const account = {
      id: randomUUID(),
      connectionId: String(data.connectionId || ''),
      username: String(data.username || '').trim(),
      host: data.host ? String(data.host).trim() : null,
      passwordEnc: data.passwordEnc ? String(data.passwordEnc) : '',
      privileges: Array.isArray(data.privileges) ? data.privileges : [],
      serverPrivileges: Array.isArray(data.serverPrivileges)
        ? data.serverPrivileges
        : [],
      projectIds: Array.isArray(data.projectIds) ? data.projectIds : [],
      note: data.note ? String(data.note) : '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.data.dbAccounts.push(account);
    this.save();
    return account;
  }

  updateDbAccount(id, patch) {
    const account = this.findDbAccount(id);
    if (!account) return null;

    if (patch.username != null) account.username = String(patch.username).trim();
    if (patch.host !== undefined) {
      account.host = patch.host ? String(patch.host).trim() : null;
    }
    if (patch.passwordEnc != null) {
      account.passwordEnc = String(patch.passwordEnc);
    }
    if (patch.privileges !== undefined) {
      account.privileges = Array.isArray(patch.privileges)
        ? patch.privileges
        : [];
    }
    if (patch.serverPrivileges !== undefined) {
      account.serverPrivileges = Array.isArray(patch.serverPrivileges)
        ? patch.serverPrivileges
        : [];
    }
    if (patch.projectIds !== undefined) {
      account.projectIds = Array.isArray(patch.projectIds)
        ? patch.projectIds
        : [];
    }
    if (patch.note !== undefined) {
      account.note = patch.note ? String(patch.note) : '';
    }
    account.updatedAt = new Date().toISOString();

    this.save();
    return account;
  }

  deleteDbAccount(id) {
    const idx = this.data.dbAccounts.findIndex((account) => account.id === id);
    if (idx === -1) return false;
    this.data.dbAccounts.splice(idx, 1);
    this.save();
    return true;
  }

  replaceData(parsed) {
    this.data = {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      commands: Array.isArray(parsed.commands) ? parsed.commands : [],
      databases: Array.isArray(parsed.databases) ? parsed.databases : [],
      dbAccounts: Array.isArray(parsed.dbAccounts) ? parsed.dbAccounts : [],
    };
    this.save();
    return this.data;
  }
}

module.exports = Store;
