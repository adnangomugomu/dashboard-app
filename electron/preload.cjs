'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getData: () => ipcRenderer.invoke('data:get'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  securityInfo: () => ipcRenderer.invoke('security:info'),

  addProject: (name) => ipcRenderer.invoke('project:add', name),
  updateProject: (id, patch) => ipcRenderer.invoke('project:update', id, patch),
  deleteProject: (id) => ipcRenderer.invoke('project:delete', id),

  addService: (projectId, data) => ipcRenderer.invoke('service:add', projectId, data),
  updateService: (id, patch) => ipcRenderer.invoke('service:update', id, patch),
  deleteService: (id) => ipcRenderer.invoke('service:delete', id),
  moveService: (id, projectId) =>
    ipcRenderer.invoke('service:move', id, projectId),

  runService: (id) => ipcRenderer.invoke('service:run', id),
  stopService: (id) => ipcRenderer.invoke('service:stop', id),
  restartService: (id) => ipcRenderer.invoke('service:restart', id),
  getLogs: (id) => ipcRenderer.invoke('service:logs', id),
  clearLogs: (id) => ipcRenderer.invoke('service:logs:clear', id),

  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openPath: (target) => ipcRenderer.invoke('shell:open-path', target),

  exportConfig: () => ipcRenderer.invoke('config:export'),
  importConfig: () => ipcRenderer.invoke('config:import'),

  monitorReady: () => ipcRenderer.invoke('monitor:ready'),
  monitorInput: (data) => ipcRenderer.invoke('monitor:input', data),
  monitorResize: (cols, rows) =>
    ipcRenderer.invoke('monitor:resize', cols, rows),
  monitorStatus: () => ipcRenderer.invoke('monitor:status'),

  serverInfo: () => ipcRenderer.invoke('server:info'),
  checkServer: () => ipcRenderer.invoke('server:check'),

  runCommand: (command) => ipcRenderer.invoke('command:run', command),
  runBackgroundCommand: (command) =>
    ipcRenderer.invoke('command:run-background', command),
  backgroundStatus: () => ipcRenderer.invoke('command:background-status'),
  stopBackgroundCommand: (pid) =>
    ipcRenderer.invoke('command:background-stop', pid),
  addCommand: (data) => ipcRenderer.invoke('command:add', data),
  updateCommand: (id, patch) =>
    ipcRenderer.invoke('command:update', id, patch),
  deleteCommand: (id) => ipcRenderer.invoke('command:delete', id),
  stopCommand: () => ipcRenderer.invoke('command:stop'),
  clearCommand: () => ipcRenderer.invoke('command:clear'),
  commandStatus: () => ipcRenderer.invoke('command:status'),

  shutdownStatus: () => ipcRenderer.invoke('shutdown:status'),
  scheduleShutdown: (hour, minute) =>
    ipcRenderer.invoke('shutdown:schedule', hour, minute),
  cancelShutdown: () => ipcRenderer.invoke('shutdown:cancel'),
  onShutdownUpdate: (callback) =>
    ipcRenderer.on('shutdown:update', (_event, payload) => callback(payload)),

  onMonitorData: (callback) =>
    ipcRenderer.on('monitor:data', (_event, payload) => callback(payload)),
  onMonitorExit: (callback) =>
    ipcRenderer.on('monitor:exit', (_event, payload) => callback(payload)),

  onCommandData: (callback) =>
    ipcRenderer.on('command:data', (_event, payload) => callback(payload)),
  onCommandStart: (callback) =>
    ipcRenderer.on('command:start', (_event, payload) => callback(payload)),
  onCommandExit: (callback) =>
    ipcRenderer.on('command:exit', (_event, payload) => callback(payload)),
  onCommandError: (callback) =>
    ipcRenderer.on('command:error', (_event, payload) => callback(payload)),
  onCommandBackgroundExit: (callback) =>
    ipcRenderer.on('command:background-exit', (_event, payload) =>
      callback(payload)
    ),

  onLog: (callback) =>
    ipcRenderer.on('service:log', (_event, payload) => callback(payload)),
  onStatus: (callback) =>
    ipcRenderer.on('service:status', (_event, payload) => callback(payload)),

  testDatabase: (payload) => ipcRenderer.invoke('db:test', payload),
  saveDatabaseConnection: (data) =>
    ipcRenderer.invoke('db:connection:save', data),
  deleteDatabaseConnection: (id) =>
    ipcRenderer.invoke('db:connection:delete', id),
  reorderDatabaseConnections: (ids) =>
    ipcRenderer.invoke('db:connection:reorder', ids),
  listDatabases: (connectionId) =>
    ipcRenderer.invoke('db:databases:list', connectionId),
  saveDbAccount: (data) => ipcRenderer.invoke('db:account:save', data),
  changeDbPassword: (id, password) =>
    ipcRenderer.invoke('db:account:password', id, password),
  deleteDbAccount: (id, options) =>
    ipcRenderer.invoke('db:account:delete', id, options),
  syncDbAccounts: (connectionId) =>
    ipcRenderer.invoke('db:account:sync', connectionId),
});
