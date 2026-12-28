'use strict';

const bridge = window.api;

const state = {
  data: { projects: [], commands: [], databases: [], dbAccounts: [] },
  view: 'home',
  projectId: null,
  serviceId: null,
  dbConnectionId: null,
  dbDatabaseCache: {},
  shutdown: { active: false },
  security: { encryptionAvailable: true, backend: 'unknown' },
  statuses: {}, // id -> { status, pid }
  logs: {}, // id -> string
};

const COMMANDS = [
  'npm run dev',
  'npm run start:dev',
  'npm run start',
  'npm start',
  'npm run serve',
  'yarn dev',
  'yarn start',
  'pnpm dev',
  'pnpm start',
  'bun dev',
  'php artisan serve',
  'python manage.py runserver',
  'docker compose up',
];

const SERVICE_ICONS = [
  { id: 'globe', emoji: '🌐', label: 'Website' },
  { id: 'server', emoji: '🖥️', label: 'Server / Backend' },
  { id: 'database', emoji: '🗄️', label: 'Database' },
  { id: 'api', emoji: '🔌', label: 'API' },
  { id: 'storage', emoji: '📦', label: 'Storage' },
  { id: 'cloud', emoji: '☁️', label: 'Cloud' },
  { id: 'docker', emoji: '🐳', label: 'Docker' },
  { id: 'terminal', emoji: '⌨️', label: 'Terminal / CLI' },
  { id: 'mobile', emoji: '📱', label: 'Mobile' },
  { id: 'rocket', emoji: '🚀', label: 'Deploy' },
  { id: 'bolt', emoji: '⚡', label: 'Realtime' },
  { id: 'lock', emoji: '🔒', label: 'Auth' },
  { id: 'chart', emoji: '📊', label: 'Monitoring' },
  { id: 'gear', emoji: '⚙️', label: 'Worker' },
  { id: 'fire', emoji: '🔥', label: 'Queue' },
];

const COMMAND_ICONS = [
  { id: 'terminal', emoji: '⌨️', label: 'Terminal' },
  { id: 'android', emoji: '📱', label: 'Android / AVD' },
  { id: 'wipe', emoji: '🧹', label: 'Wipe / Bersihkan' },
  { id: 'rocket', emoji: '🚀', label: 'Jalankan' },
  { id: 'gear', emoji: '⚙️', label: 'Konfigurasi' },
  { id: 'database', emoji: '🗄️', label: 'Database' },
  { id: 'docker', emoji: '🐳', label: 'Docker' },
  { id: 'server', emoji: '🖥️', label: 'Server' },
  { id: 'cloud', emoji: '☁️', label: 'Cloud' },
  { id: 'globe', emoji: '🌐', label: 'Network' },
  { id: 'bolt', emoji: '⚡', label: 'Cepat' },
  { id: 'fire', emoji: '🔥', label: 'Proses' },
  { id: 'chart', emoji: '📊', label: 'Monitoring' },
  { id: 'package', emoji: '📦', label: 'Package' },
  { id: 'tools', emoji: '🛠️', label: 'Tools' },
  { id: 'mobile', emoji: '📲', label: 'Mobile' },
];

let commandBuffer = '';
let commandStatus = 'stopped';
let backgroundCommands = [];
let backgroundSig = '';

let monitorBuffer = '';
let monitorTerm = null;
let monitorFit = null;
let monitorError = null;
let monitorRunning = false;

const STATUS_LABEL = {
  stopped: 'Stopped',
  starting: 'Starting',
  running: 'Running',
  error: 'Error',
};

// ---------------------------------------------------------------- helpers

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
  edit: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z M15 5l4 4',
  trash:
    'M4 7h16 M9 7V5h6v2 M6.5 7l.8 12h9.4l.8-12 M10 11v5 M14 11v5',
  alert:
    'M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3z M12 9v4 M12 17h.01',
};

/** Ikon garis (stroke) supaya tampilannya konsisten, tidak bergantung emoji. */
function icon(name, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICON_PATHS[name] || '');
  svg.append(path);
  return svg;
}

function statusOf(id) {
  return (state.statuses[id] && state.statuses[id].status) || 'stopped';
}

function isActive(id) {
  const status = statusOf(id);
  return status === 'running' || status === 'starting';
}

function currentProject() {
  return state.data.projects.find((p) => p.id === state.projectId) || null;
}

function findService(id) {
  for (const project of state.data.projects) {
    const svc = project.services.find((s) => s.id === id);
    if (svc) return svc;
  }
  return null;
}

function stripAnsi(text) {
  return String(text)
    .replace(/\u001b\]8;;[^\u0007]*\u0007/g, '')
    .replace(/\u001b\][^\u0007]*\u0007/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r(?!\n)/g, '');
}

function prettyLink(link) {
  try {
    const url = new URL(link);
    return url.host + (url.pathname !== '/' ? url.pathname : '');
  } catch {
    return link;
  }
}

let toastTimer = null;
function toast(message, type = 'info') {
  let node = $('toast');
  if (!node) {
    node = el('div', 'toast');
    node.id = 'toast';
    document.body.append(node);
  }
  node.textContent = message;
  node.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.className = `toast ${type}`;
  }, 3200);
}

// ---------------------------------------------------------------- render

function renderAll() {
  renderNav();
  renderProjects();
  renderHeader();
  renderServices();
  renderLogHeader();
  renderLogContent();
  refreshBackground();
}

function renderNav() {
  $('navCommands').classList.toggle('active', state.view === 'commands');
  $('navMonitor').classList.toggle('active', state.view === 'monitor');
  $('navDatabase').classList.toggle('active', state.view === 'database');
  $('navShutdown').classList.toggle('active', state.view === 'shutdown');
  $('app').classList.toggle('db-focus', state.view === 'database');
}

const SWIPE_WIDTH = 110;
let openSwipeId = null;
let dragServiceId = null;

function closeAllSwipes() {
  document
    .querySelectorAll('.project-swipe.open, .project-swipe.swiping')
    .forEach((wrapper) => {
      wrapper.classList.remove('open', 'swiping');
      const panel = wrapper.querySelector('.swipe-actions');
      if (panel) panel.style.transform = '';
    });
  openSwipeId = null;
}

function revealProjectActions(wrapper, item, id) {
  document.querySelectorAll('.project-swipe.open').forEach((other) => {
    if (other === wrapper) return;
    other.classList.remove('open');
    const otherPanel = other.querySelector('.swipe-actions');
    if (otherPanel) otherPanel.style.transform = '';
  });
  wrapper.classList.add('open');
  const panel = wrapper.querySelector('.swipe-actions');
  if (panel) panel.style.transform = '';
  openSwipeId = id;
}

function hideProjectActions(wrapper, item, id) {
  wrapper.classList.remove('open');
  const panel = wrapper.querySelector('.swipe-actions');
  if (panel) panel.style.transform = '';
  if (openSwipeId === id) openSwipeId = null;
}

function bindProjectSwipe(wrapper, item, project) {
  const panel = wrapper.querySelector('.swipe-actions');
  let startX = 0;
  let startY = 0;
  let base = 0;
  let pointerId = null;
  let active = false;
  let axis = null;
  let moved = false;

  item.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    base = wrapper.classList.contains('open') ? -SWIPE_WIDTH : 0;
    active = true;
    axis = null;
    moved = false;
    wrapper.classList.add('swiping');
    try {
      item.setPointerCapture(pointerId);
    } catch {
      /* ignore */
    }
  });

  item.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== pointerId) return;

    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (axis === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';

      if (axis === 'y') {
        // Geser vertikal = scroll sidebar, bukan swipe.
        active = false;
        wrapper.classList.remove('swiping');
        if (panel) panel.style.transform = '';
        try {
          item.releasePointerCapture(pointerId);
        } catch {
          /* ignore */
        }
        return;
      }
      item.classList.add('dragging');
    }

    if (axis !== 'x') return;

    if (Math.abs(dx) > 4) moved = true;
    const offset = Math.max(-SWIPE_WIDTH, Math.min(0, base + dx));
    if (panel) panel.style.transform = `translateX(${SWIPE_WIDTH + offset}px)`;
  });

  const finish = (e) => {
    if (!active) return;
    if (e.pointerId !== undefined && e.pointerId !== pointerId) return;

    active = false;
    wrapper.classList.remove('swiping');
    item.classList.remove('dragging');
    try {
      item.releasePointerCapture(pointerId);
    } catch {
      /* ignore */
    }

    const dx = e.clientX - startX;
    const offset = Math.max(-SWIPE_WIDTH, Math.min(0, base + dx));

    if (offset <= -SWIPE_WIDTH * 0.4) {
      revealProjectActions(wrapper, item, project.id);
    } else {
      hideProjectActions(wrapper, item, project.id);
    }

    if (moved) {
      item.dataset.justDragged = '1';
      setTimeout(() => {
        item.dataset.justDragged = '0';
      }, 350);
    }
  };

  item.addEventListener('pointerup', finish);
  item.addEventListener('pointercancel', finish);
}

function bindProjectDrop(wrapper, project) {
  wrapper.addEventListener('dragover', (e) => {
    if (!dragServiceId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    wrapper.classList.add('drop-target');
  });

  wrapper.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && wrapper.contains(e.relatedTarget)) return;
    wrapper.classList.remove('drop-target');
  });

  wrapper.addEventListener('drop', (e) => {
    if (!dragServiceId) return;
    e.preventDefault();
    wrapper.classList.remove('drop-target');
    const id = e.dataTransfer.getData('text/plain') || dragServiceId;
    moveServiceToProject(id, project.id);
  });
}

function renderProjects() {
  const list = $('projectList');
  list.textContent = '';

  if (openSwipeId && !state.data.projects.some((p) => p.id === openSwipeId)) {
    openSwipeId = null;
  }

  for (const project of state.data.projects) {
    const active = state.view === 'project' && project.id === state.projectId;
    const running = project.services.filter((s) => isActive(s.id)).length;

    const wrapper = el('div', 'project-swipe');
    wrapper.dataset.id = project.id;

    const item = el('div', `project-item${active ? ' active' : ''}`);
    item.setAttribute('role', 'button');
    item.tabIndex = 0;
    item.title = `Buka projek ${project.name}`;

    item.addEventListener('click', () => {
      if (item.dataset.justDragged === '1') return;
      if (wrapper.classList.contains('open')) {
        hideProjectActions(wrapper, item, project.id);
        return;
      }
      selectProject(project.id);
    });

    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (wrapper.classList.contains('open')) {
          hideProjectActions(wrapper, item, project.id);
        } else {
          selectProject(project.id);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        revealProjectActions(wrapper, item, project.id);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        hideProjectActions(wrapper, item, project.id);
      }
    });

    const name = el('span', 'project-name', project.name);
    name.title = project.name;

    const count = el(
      'span',
      `project-count${running > 0 ? '' : ' idle'}`,
      running > 0 ? `${running} on` : String(project.services.length)
    );
    count.title =
      running > 0
        ? `${running} service berjalan`
        : `${project.services.length} service`;

    item.append(name, count);

    const actions = el('div', 'swipe-actions');

    const editBtn = el('button', 'swipe-action edit');
    editBtn.type = 'button';
    editBtn.title = 'Ubah projek';
    editBtn.setAttribute('aria-label', 'Ubah projek');
    editBtn.append(icon('edit'));
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllSwipes();
      openProjectModal(project);
    });

    const delBtn = el('button', 'swipe-action delete');
    delBtn.type = 'button';
    delBtn.title = 'Hapus projek';
    delBtn.setAttribute('aria-label', 'Hapus projek');
    delBtn.append(icon('trash'));
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllSwipes();
      deleteProject(project);
    });

    actions.append(editBtn, delBtn);
    bindProjectSwipe(wrapper, item, project);
    bindProjectDrop(wrapper, project);

    wrapper.append(item, actions);

    if (openSwipeId === project.id) {
      wrapper.classList.add('open');
    }

    list.append(wrapper);
  }
}

function renderHeader() {
  const actions = $('projectActions');

  if (state.view === 'commands') {
    $('projectTitle').textContent = 'Command Linux';
    $('projectSub').textContent =
      'Simpan command Linux-mu, lalu jalankan kapan saja.';
    actions.hidden = true;
    return;
  }

  if (state.view === 'monitor') {
    $('projectTitle').textContent = 'Monitoring Sistem';
    $('projectSub').textContent =
      'btop berjalan otomatis selama aplikasi terbuka.';
    actions.hidden = true;
    return;
  }

  if (state.view === 'database') {
    $('projectTitle').textContent = 'Manajemen Database';
    $('projectSub').textContent =
      'Kelola akun dan koneksi database projek.';
    actions.hidden = true;
    return;
  }

  if (state.view === 'shutdown') {
    $('projectTitle').textContent = 'Jadwal Shutdown PC';
    $('projectSub').textContent =
      'Pilih jam dan menit untuk mematikan PC sekali jalan.';
    actions.hidden = true;
    return;
  }

  if (state.view === 'home') {
    const projects = state.data.projects;
    const services = projects.flatMap((p) => p.services);
    const running = services.filter((s) => isActive(s.id)).length;

    $('projectTitle').textContent = 'Beranda';
    $('projectSub').textContent = `${projects.length} projek · ${services.length} service · ${running} berjalan`;
    actions.hidden = true;
    return;
  }

  const project = currentProject();

  if (!project) {
    $('projectTitle').textContent = 'Belum ada projek';
    $('projectSub').textContent =
      'Tambahkan projek untuk mulai mengelola service.';
    actions.hidden = true;
    return;
  }

  actions.hidden = false;
  const running = project.services.filter((s) => isActive(s.id)).length;
  $('projectTitle').textContent = project.name;
  $('projectSub').textContent = `${project.services.length} service · ${running} berjalan`;
}

function renderServices() {
  const list = $('serviceList');
  const home = $('homeView');
  const logPanel = $('logPanel');
  const projectArea = $('projectArea');
  const commandsView = $('commandsView');
  const monitorView = $('monitorView');
  const databaseView = $('databaseView');
  const shutdownView = $('shutdownView');

  if (state.view === 'commands') {
    projectArea.hidden = true;
    commandsView.hidden = false;
    monitorView.hidden = true;
    databaseView.hidden = true;
    shutdownView.hidden = true;
    logPanel.hidden = true;
    renderCommands();
    return;
  }

  if (state.view === 'monitor') {
    projectArea.hidden = true;
    commandsView.hidden = true;
    monitorView.hidden = false;
    databaseView.hidden = true;
    shutdownView.hidden = true;
    logPanel.hidden = true;
    renderMonitor();
    return;
  }

  if (state.view === 'database') {
    projectArea.hidden = true;
    commandsView.hidden = true;
    monitorView.hidden = true;
    databaseView.hidden = false;
    shutdownView.hidden = true;
    logPanel.hidden = true;
    renderDatabase();
    return;
  }

  if (state.view === 'shutdown') {
    projectArea.hidden = true;
    commandsView.hidden = true;
    monitorView.hidden = true;
    databaseView.hidden = true;
    shutdownView.hidden = false;
    logPanel.hidden = true;
    renderShutdown();
    return;
  }

  projectArea.hidden = false;
  commandsView.hidden = true;
  monitorView.hidden = true;
  databaseView.hidden = true;
  shutdownView.hidden = true;

  if (state.view === 'home') {
    list.textContent = '';
    list.hidden = true;
    $('emptyState').hidden = true;
    logPanel.hidden = true;
    home.hidden = false;
    renderHome();
    return;
  }

  list.hidden = false;
  home.hidden = true;
  logPanel.hidden = false;
  list.textContent = '';

  const project = currentProject();

  if (!project) {
    showEmpty('no-project');
    return;
  }
  if (project.services.length === 0) {
    showEmpty('no-service');
    return;
  }

  $('emptyState').hidden = true;
  for (const service of project.services) {
    list.append(buildServiceCard(service));
  }
}

function renderHome() {
  const projects = state.data.projects;
  const services = projects.flatMap((p) => p.services);
  const running = services.filter((s) => isActive(s.id)).length;
  const errors = services.filter((s) => statusOf(s.id) === 'error').length;

  $('homeAddProjectBtn').hidden = projects.length === 0;
  $('statProjects').textContent = projects.length;
  $('statServices').textContent = services.length;
  $('statRunning').textContent = running;
  $('statErrors').textContent = errors;

  const list = $('homeProjects');
  list.textContent = '';

  if (projects.length === 0) {
    const empty = el('div', 'home-empty');
    empty.append(
      el('p', null, 'Belum ada projek. Tambahkan projek pertama untuk mulai.')
    );
    const btn = el('button', 'btn primary', '+ Tambah Projek');
    btn.title = 'Tambah projek baru';
    btn.addEventListener('click', () => openProjectModal());
    empty.append(btn);
    list.append(empty);
    return;
  }

  for (const project of projects) {
    const runningCount = project.services.filter((s) => isActive(s.id)).length;

    const row = el('div', 'home-project');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.title = `Buka projek ${project.name}`;
    row.addEventListener('click', () => selectProject(project.id));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') selectProject(project.id);
    });

    const main = el('div', 'home-project-main');
    main.append(
      el('span', 'home-project-name', project.name),
      el(
        'span',
        'home-project-meta',
        `${project.services.length} service${
          runningCount > 0 ? ` · ${runningCount} berjalan` : ''
        }`
      )
    );

    row.append(main, el('span', 'home-project-arrow', '→'));
    list.append(row);
  }
}

let emptyAction = () => {};

function showEmpty(mode) {
  const empty = $('emptyState');
  empty.hidden = false;
  const title = $('emptyTitle');
  const text = $('emptyText');
  const btn = $('emptyActionBtn');

  if (mode === 'no-project') {
    title.textContent = 'Belum ada projek';
    text.textContent =
      'Buat projek pertama kamu, lalu tambahkan service-service di dalamnya.';
    btn.textContent = '+ Tambah Projek';
    emptyAction = () => openProjectModal();
  } else {
    title.textContent = 'Belum ada service';
    text.textContent =
      'Tambahkan service pertama (Frontend, Backend, API, Storage, ...) ke projek ini.';
    btn.textContent = '+ Tambah Service';
    emptyAction = () => openServiceModal();
  }
}

function buildServiceCard(service) {
  const status = statusOf(service.id);
  const active = status === 'running' || status === 'starting';

  const card = el(
    'div',
    `service-card${state.serviceId === service.id ? ' selected' : ''}`
  );
  card.dataset.serviceId = service.id;
  card.draggable = true;
  card.title = 'Tarik ke projek lain di sidebar untuk memindahkan service';
  card.addEventListener('click', () => selectService(service.id));
  card.addEventListener('dragstart', (e) => {
    if (e.target.closest('button')) {
      e.preventDefault();
      return;
    }
    dragServiceId = service.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', service.id);
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => {
    dragServiceId = null;
    card.classList.remove('dragging');
    document
      .querySelectorAll('.project-swipe.drop-target')
      .forEach((node) => node.classList.remove('drop-target'));
  });

  const statusWrap = el(
    'div',
    `svc-status${service.icon ? ' has-icon' : ''}`
  );
  if (service.icon) {
    statusWrap.append(el('span', 'svc-icon', service.icon));
  }
  statusWrap.append(el('span', `status-dot ${status}`));

  const info = el('div', 'svc-info');
  const top = el('div', 'svc-top');
  top.append(
    el('span', 'svc-name', service.name),
    el('span', `badge ${status}`, STATUS_LABEL[status] || status)
  );

  const meta = el('div', 'svc-meta');
  const pathEl = el('span', 'svc-path', service.path);
  pathEl.title = service.path;
  meta.append(pathEl, el('code', null, service.command));
  if (service.port) {
    meta.append(el('span', 'port-chip', `:${service.port}`));
  }
  if (service.link) {
    const linkBtn = el('button', 'link-chip', `↗ ${prettyLink(service.link)}`);
    linkBtn.title = `Buka ${service.link}`;
    linkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const result = await bridge.openExternal(service.link);
      if (!result || !result.ok) {
        toast((result && result.error) || 'Gagal membuka link.', 'error');
      }
    });
    meta.append(linkBtn);
  }

  info.append(top, meta);

  const actions = el('div', 'svc-actions');

  const runBtn = el('button', 'btn btn-run', '▶ Run');
  runBtn.disabled = active;
  runBtn.title = 'Jalankan service';
  runBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    runService(service.id);
  });

  const restartBtn = el('button', 'btn btn-restart', '↻ Restart');
  restartBtn.disabled = !active;
  restartBtn.title = 'Restart service';
  restartBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    restartService(service.id);
  });

  const stopBtn = el('button', 'btn btn-stop', '■ Stop');
  stopBtn.disabled = !active;
  stopBtn.title = 'Hentikan service';
  stopBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    stopService(service.id);
  });

  const folderBtn = el('button', 'btn tiny', '📂');
  folderBtn.title = 'Buka folder service';
  folderBtn.disabled = !service.path;
  folderBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const result = await bridge.openPath(service.path);
    if (!result || !result.ok) {
      toast((result && result.error) || 'Gagal membuka folder.', 'error');
    }
  });

  const editBtn = el('button', 'btn tiny', '✎');
  editBtn.title = 'Ubah service';
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openServiceModal(service);
  });

  const delBtn = el('button', 'btn tiny danger', '🗑');
  delBtn.title = 'Hapus service';
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteService(service);
  });

  actions.append(runBtn, restartBtn, stopBtn, folderBtn, editBtn, delBtn);
  card.append(statusWrap, info, actions);
  return card;
}

function renderLogHeader() {
  const service = findService(state.serviceId);
  const status = statusOf(state.serviceId);
  const dot = $('logDot');
  dot.className = `status-dot ${status}`;
  $('logServiceName').textContent = service ? `— ${service.name}` : '';
}

function renderLogContent() {
  const view = $('logView');
  const id = state.serviceId;

  if (!id) {
    view.textContent = 'Pilih service untuk melihat log…';
    return;
  }

  view.textContent =
    state.logs[id] || 'Belum ada log. Klik Run untuk memulai service.';
  view.scrollTop = view.scrollHeight;
}

function appendLog(id, text) {
  const clean = stripAnsi(text);
  if (!clean) return;

  const prev = state.logs[id] || '';
  let next = prev + clean;
  if (next.length > 450000) next = next.slice(next.length - 450000);
  state.logs[id] = next;

  if (state.serviceId !== id) return;

  const view = $('logView');
  const nearBottom =
    view.scrollHeight - view.scrollTop - view.clientHeight < 80;

  if (prev === '') {
    view.textContent = next;
  } else {
    view.appendChild(document.createTextNode(clean));
  }

  if (view.textContent.length > 500000) view.textContent = next;
  if (nearBottom || prev === '') view.scrollTop = view.scrollHeight;
}

// ---------------------------------------------------------------- actions

function goHome() {
  state.view = 'home';
  state.projectId = null;
  state.serviceId = null;
  renderAll();
}

function openCommands() {
  state.view = 'commands';
  renderAll();
}

function openMonitor() {
  state.view = 'monitor';
  renderAll();
}

function openDatabase() {
  state.view = 'database';
  renderAll();
}

async function openShutdown() {
  state.view = 'shutdown';
  renderAll();
  try {
    state.shutdown = await bridge.shutdownStatus();
    renderShutdown();
  } catch {
    /* tampilkan state terakhir bila status gagal diambil */
  }
}

function selectProject(id) {
  state.view = 'project';
  state.projectId = id;
  state.serviceId = null;
  renderProjects();
  renderHeader();
  renderServices();
  renderLogHeader();
  renderLogContent();
}

function selectService(id) {
  state.serviceId = id;
  renderServices();
  renderLogHeader();
  renderLogContent();
}

async function runService(id) {
  const result = await bridge.runService(id);
  if (!result || !result.ok) {
    toast((result && result.error) || 'Gagal menjalankan service.', 'error');
  }
}

async function stopService(id) {
  const result = await bridge.stopService(id);
  if (!result || !result.ok) {
    toast((result && result.error) || 'Gagal menghentikan service.', 'error');
  }
}

async function restartService(id) {
  const result = await bridge.restartService(id);
  if (!result || !result.ok) {
    toast((result && result.error) || 'Gagal me-restart service.', 'error');
  }
}

async function runAll() {
  const project = currentProject();
  if (!project || project.services.length === 0) {
    toast('Belum ada service untuk dijalankan.', 'error');
    return;
  }

  let started = 0;
  let failed = 0;
  for (const service of project.services) {
    if (isActive(service.id)) continue;
    const result = await bridge.runService(service.id);
    if (result && result.ok) started += 1;
    else failed += 1;
  }

  if (failed > 0) {
    toast(`${started} service dijalankan, ${failed} gagal.`, 'error');
  } else if (started > 0) {
    toast(`${started} service dijalankan.`, 'success');
  }
}

async function stopAll() {
  const project = currentProject();
  if (!project) return;

  let stopped = 0;
  for (const service of project.services) {
    if (!isActive(service.id)) continue;
    const result = await bridge.stopService(service.id);
    if (result && result.ok) stopped += 1;
  }
  if (stopped > 0) toast(`${stopped} service dihentikan.`, 'success');
}

async function deleteProject(project) {
  const ok = await confirmDialog({
    title: `Hapus projek "${project.name}"?`,
    subtitle: `${project.services.length} service di dalamnya ikut terhapus.`,
    message:
      'Semua service pada projek ini akan dihentikan lalu dihapus dari aplikasi. Tindakan ini tidak bisa dibatalkan.',
    facts: [
      { label: 'Projek', value: project.name },
      { label: 'Total service', value: String(project.services.length) },
    ],
    confirmLabel: 'Hapus projek',
    icon: icon('alert'),
    tone: 'danger',
  });
  if (!ok) return;

  await bridge.deleteProject(project.id);
  if (state.projectId === project.id) {
    state.view = 'home';
    state.projectId = null;
    state.serviceId = null;
  }
  await reload();
  toast('Projek dihapus.', 'success');
}

async function deleteService(service) {
  const ok = await confirmDialog({
    title: `Hapus service "${service.name}"?`,
    subtitle: 'Service akan dihentikan lalu dihapus dari projek ini.',
    message:
      'Folder projek tidak ikut terhapus — hanya catatan service di aplikasi yang dihapus.',
    facts: [
      { label: 'Folder', value: service.path },
      { label: 'Command', value: service.command },
    ],
    confirmLabel: 'Hapus service',
    icon: icon('alert'),
    tone: 'danger',
  });
  if (!ok) return;

  await bridge.deleteService(service.id);
  if (state.serviceId === service.id) state.serviceId = null;
  delete state.logs[service.id];
  await reload();
  toast('Service dihapus.', 'success');
}

async function moveServiceToProject(serviceId, projectId) {
  if (!serviceId) return;

  const source = state.data.projects.find((p) =>
    p.services.some((s) => s.id === serviceId)
  );
  const target = state.data.projects.find((p) => p.id === projectId);
  if (!source || !target) return;

  const service = source.services.find((s) => s.id === serviceId);

  if (source.id === target.id) {
    toast(`Service "${service.name}" sudah ada di projek "${target.name}".`, 'info');
    return;
  }

  const result = await bridge.moveService(serviceId, projectId);
  if (!result || !result.ok) {
    toast((result && result.error) || 'Gagal memindahkan service.', 'error');
    return;
  }

  if (state.view === 'project' && state.projectId === projectId) {
    state.serviceId = serviceId;
  } else if (state.serviceId === serviceId) {
    state.serviceId = null;
  }

  await reload();
  toast(`"${service.name}" dipindahkan ke "${target.name}".`, 'success');
}

async function reload() {
  state.data = await bridge.getData();
  const projects = state.data.projects;

  if (state.view === 'project') {
    if (!projects.some((p) => p.id === state.projectId)) {
      state.view = 'home';
      state.projectId = null;
      state.serviceId = null;
    }
  }

  if (state.view === 'home') {
    state.projectId = null;
    state.serviceId = null;
  } else {
    const project = currentProject();
    const services = project ? project.services : [];
    if (!services.some((s) => s.id === state.serviceId)) {
      state.serviceId = null;
    }
  }

  renderAll();
}

// ---------------------------------------------------------------- modal

function closeModal() {
  $('modalRoot').textContent = '';
}

/**
 * Dialog konfirmasi bergaya aplikasi (bukan window.confirm).
 *
 * Ditumpuk di atas modal yang sedang terbuka tanpa menutupnya, dan
 * mengembalikan Promise<boolean>: true bila pengguna menyetujui.
 */
function confirmDialog(options = {}) {
  const {
    title = 'Konfirmasi',
    subtitle = '',
    message = '',
    facts = [],
    confirmLabel = 'Lanjutkan',
    cancelLabel = 'Batal',
    icon = '❔',
    tone = 'primary',
  } = options;

  return new Promise((resolve) => {
    const overlay = el('div', 'modal-overlay modal-overlay-confirm');
    const modal = el('div', 'modal modal-confirm');

    const head = el('div', 'confirm-head');
    const iconWrap = el('div', `confirm-icon ${tone}`);
    if (icon && typeof icon === 'object' && icon.nodeType) {
      iconWrap.append(icon);
    } else {
      iconWrap.textContent = icon;
    }
    head.append(
      iconWrap,
      (() => {
        const text = el('div', 'confirm-head-text');
        text.append(el('h2', null, title));
        if (subtitle) text.append(el('p', null, subtitle));
        return text;
      })()
    );

    const body = el('div', 'confirm-body');
    if (message) body.append(el('p', 'confirm-message', message));
    if (facts.length > 0) {
      const list = el('ul', 'confirm-facts');
      for (const fact of facts) {
        const item = el('li');
        item.append(el('span', null, fact.label));
        item.append(el('strong', null, fact.value));
        list.append(item);
      }
      body.append(list);
    }

    const foot = el('div', 'confirm-actions');
    const cancelBtn = el('button', 'btn ghost', cancelLabel);
    cancelBtn.type = 'button';
    cancelBtn.title = 'Batalkan';
    const okBtn = el(
      'button',
      `btn ${tone === 'danger' ? 'danger' : 'primary'} confirm-ok`,
      confirmLabel
    );
    okBtn.type = 'button';
    okBtn.title = confirmLabel;
    foot.append(cancelBtn, okBtn);

    modal.append(head, body, foot);
    overlay.append(modal);

    let settled = false;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    };

    const finish = (value) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(value);
    };

    overlay.addEventListener('mousedown', (event) => {
      if (event.target === overlay) finish(false);
    });
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    document.addEventListener('keydown', onKey);

    document.body.append(overlay);
    setTimeout(() => okBtn.focus(), 30);
  });
}

function makeInput(type, props = {}) {
  const input = document.createElement('input');
  input.type = type;
  Object.assign(input, props);
  return input;
}

function makeField(label, input, hint, extraClass) {
  const wrap = el('label', 'field');
  wrap.append(el('span', null, label), input);
  if (hint) wrap.append(el('small', null, hint));
  if (extraClass) wrap.classList.add(extraClass);
  return wrap;
}

function makeIconField(
  selected,
  onChange,
  icons = SERVICE_ICONS,
  options = {}
) {
  const { allowNone = true, label = 'Ikon service' } = options;

  const wrap = el('div', 'field');
  wrap.append(el('span', null, label));

  const grid = el('div', 'icon-grid');
  const items = allowNone
    ? [{ id: 'none', emoji: '', label: 'Tanpa ikon' }, ...icons]
    : icons;

  for (const option of items) {
    const btn = el(
      'button',
      `icon-option${selected === option.emoji ? ' selected' : ''}`,
      option.emoji || '∅'
    );
    btn.type = 'button';
    btn.title = option.label;
    btn.dataset.icon = option.id;
    btn.addEventListener('click', () => {
      for (const child of grid.children) child.classList.remove('selected');
      btn.classList.add('selected');
      onChange(option.emoji);
    });
    grid.append(btn);
  }

  wrap.append(grid);
  return wrap;
}

function mountModal(form, options) {
  closeModal();

  const overlay = el('div', 'modal-overlay');
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeModal();
  });

  const modal = el('div', 'modal');
  if (options.wide) modal.classList.add('modal-wide');
  const head = el('div', 'modal-head');
  head.append(
    el('h2', null, options.title),
    el('p', null, options.subtitle || '')
  );

  const footer = el('div', 'modal-foot');
  const cancelBtn = el('button', 'btn ghost', 'Batal');
  cancelBtn.type = 'button';
  cancelBtn.title = 'Batalkan dan tutup dialog';
  cancelBtn.addEventListener('click', closeModal);

  const submitBtn = el('button', 'btn primary', options.submitLabel || 'Simpan');
  submitBtn.type = 'submit';
  submitBtn.title = options.submitTitle || 'Simpan perubahan';

  footer.append(cancelBtn, submitBtn);
  form.append(footer);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitBtn.disabled = true;
    try {
      const result = await options.onSubmit();
      if (result !== false) closeModal();
    } catch (err) {
      toast(err && err.message ? err.message : 'Terjadi kesalahan.', 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  modal.append(head, form);
  overlay.append(modal);
  $('modalRoot').append(overlay);

  const firstInput = form.querySelector('input, select, textarea');
  if (firstInput) setTimeout(() => firstInput.focus(), 30);
}

function openProjectModal(project) {
  const isEdit = Boolean(project);

  const nameInput = makeInput('text', {
    placeholder: 'Contoh: Sistem Gudang',
    value: isEdit ? project.name : '',
    required: true,
  });

  const form = el('form', 'modal-form');
  form.append(makeField('Nama projek', nameInput));

  mountModal(form, {
    title: isEdit ? 'Ubah projek' : 'Tambah projek',
    subtitle: 'Kelompokkan service dalam satu projek.',
    submitLabel: isEdit ? 'Simpan perubahan' : 'Tambah projek',
    onSubmit: async () => {
      const name = nameInput.value.trim();
      if (!name) throw new Error('Nama projek wajib diisi.');

      if (isEdit) {
        await bridge.updateProject(project.id, { name });
      } else {
        const created = await bridge.addProject(name);
        state.view = 'project';
        state.projectId = created.id;
        state.serviceId = null;
      }
      await reload();
      return true;
    },
  });
}

function openServiceModal(service) {
  const isEdit = Boolean(service);
  const project = currentProject();
  if (!project) {
    toast('Pilih projek terlebih dahulu.', 'error');
    return;
  }

  const nameInput = makeInput('text', {
    placeholder: 'Contoh: Frontend',
    value: isEdit ? service.name : '',
    required: true,
  });

  const pathInput = makeInput('text', {
    placeholder: '/home/user/projects/app/frontend',
    value: isEdit ? service.path : '',
    required: true,
  });

  const browseBtn = el('button', 'btn ghost', 'Pilih…');
  browseBtn.type = 'button';
  browseBtn.title = 'Pilih folder service';
  browseBtn.addEventListener('click', async () => {
    const folder = await bridge.pickFolder();
    if (!folder) return;
    pathInput.value = folder;
    if (!nameInput.value.trim()) {
      const base = folder.replace(/\/+$/, '').split('/').pop();
      if (base) nameInput.value = base;
    }
  });

  const pathRow = el('div', 'input-row');
  pathRow.append(pathInput, browseBtn);

  const commandInput = makeInput('text', {
    placeholder: 'npm run dev',
    value: isEdit ? service.command : 'npm run dev',
    required: true,
  });
  commandInput.setAttribute('list', 'command-suggestions');

  const datalist = document.createElement('datalist');
  datalist.id = 'command-suggestions';
  for (const command of COMMANDS) {
    const option = document.createElement('option');
    option.value = command;
    datalist.append(option);
  }

  const portInput = makeInput('number', {
    placeholder: '3000',
    min: '1',
    max: '65535',
    value: isEdit && service.port ? String(service.port) : '',
  });

  const linkInput = makeInput('text', {
    placeholder: 'http://localhost:3000',
    value: isEdit && service.link ? service.link : '',
  });

  let selectedIcon = isEdit && service.icon ? service.icon : '';
  const iconField = makeIconField(selectedIcon, (value) => {
    selectedIcon = value;
  });

  const form = el('form', 'modal-form');
  form.append(
    makeField('Nama service', nameInput),
    iconField,
    makeField('Folder service', pathRow, 'Command akan dijalankan di folder ini.'),
    makeField('Command', commandInput, 'Bisa pilih dari daftar atau ketik sendiri.'),
    makeField('Port (opsional)', portInput, 'Contoh: 3000.'),
    makeField(
      'Link (opsional)',
      linkInput,
      'Akan muncul sebagai tombol yang bisa diklik di kartu service.'
    ),
    datalist
  );

  mountModal(form, {
    title: isEdit ? 'Ubah service' : 'Tambah service',
    subtitle: `Projek: ${project.name}`,
    submitLabel: isEdit ? 'Simpan perubahan' : 'Tambah service',
    onSubmit: async () => {
      const name = nameInput.value.trim();
      const servicePath = pathInput.value.trim();
      const command = commandInput.value.trim();

      if (!name) throw new Error('Nama service wajib diisi.');
      if (!servicePath) throw new Error('Folder service wajib diisi.');
      if (!command) throw new Error('Command wajib diisi.');

      let port = null;
      if (portInput.value.trim() !== '') {
        port = Number(portInput.value);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error('Port harus angka 1–65535.');
        }
      }

      let link = linkInput.value.trim();
      if (link) {
        if (!/^https?:\/\//i.test(link)) link = `http://${link}`;
        try {
          new URL(link);
        } catch {
          throw new Error('Link tidak valid.');
        }
      }

      const data = {
        name,
        path: servicePath,
        command,
        port,
        link: link || null,
        icon: selectedIcon || null,
      };

      if (isEdit) {
        await bridge.updateService(service.id, data);
      } else {
        const created = await bridge.addService(project.id, data);
        state.serviceId = created.id;
      }
      await reload();
      return true;
    },
  });
}

// ---------------------------------------------------------------- bind & init

async function restoreConfig() {
  const result = await bridge.importConfig();
  if (!result.ok) {
    if (!result.canceled) {
      toast(result.error || 'Gagal memulihkan konfigurasi.', 'error');
    }
    return;
  }

  state.statuses = {};
  state.view = 'home';
  state.projectId = null;
  state.serviceId = null;
  await reload();
  toast('Konfigurasi berhasil dipulihkan.', 'success');
}

async function backupConfig() {
  const result = await bridge.exportConfig();
  if (result.ok) {
    toast(`Backup disimpan: ${result.path}`, 'success');
  } else if (!result.canceled) {
    toast(result.error || 'Gagal membuat backup.', 'error');
  }
}

// ---------------------------------------------------------------- command linux

function renderCommands() {
  const list = $('commandList');
  const empty = $('commandEmpty');
  const commands = state.data.commands || [];

  list.textContent = '';
  empty.hidden = commands.length > 0;
  list.hidden = commands.length === 0;

  for (const command of commands) {
    list.append(buildSavedCommand(command));
  }

  updateCommandUi();
}

function buildSavedCommand(command) {
  const card = el('div', 'saved-command');
  const iconBox = el('div', 'saved-command-icon', command.icon || '⌨️');

  const info = el('div', 'saved-command-info');
  const title = el('strong', null, command.name);
  if (command.background) title.append(el('span', 'cmd-badge', 'background'));
  info.append(title, el('code', null, command.command));

  const actions = el('div', 'saved-command-actions');

  const bgItem = command.background
    ? backgroundCommands.find((item) => item.command === command.command)
    : null;

  const runBtn = el('button', 'btn btn-run', bgItem ? '■ Stop' : '▶ Run');
  runBtn.type = 'button';
  runBtn.title = bgItem
    ? `Hentikan proses background (pid ${bgItem.pid})`
    : command.background
      ? 'Jalankan di background'
      : 'Jalankan command';
  runBtn.addEventListener('click', () => {
    if (bgItem) {
      stopBackgroundCommand(command, bgItem.pid);
      return;
    }
    if (command.background) {
      runBackgroundCommand(command);
      return;
    }
    runLinuxCommand(command.command);
  });

  const editBtn = el('button', 'saved-command-action');
  editBtn.type = 'button';
  editBtn.title = 'Ubah command';
  editBtn.setAttribute('aria-label', 'Ubah command');
  editBtn.append(icon('edit'));
  editBtn.addEventListener('click', () => openCommandModal(command));

  const delBtn = el('button', 'saved-command-action danger');
  delBtn.type = 'button';
  delBtn.title = 'Hapus command';
  delBtn.setAttribute('aria-label', 'Hapus command');
  delBtn.append(icon('trash'));
  delBtn.addEventListener('click', () => deleteSavedCommand(command));

  const hoverActions = el('div', 'saved-command-hover-actions');
  hoverActions.append(editBtn, delBtn);
  actions.append(runBtn, hoverActions);
  card.append(iconBox, info, actions);
  return card;
}

function openCommandModal(command) {
  const isEdit = Boolean(command);

  const nameInput = makeInput('text', {
    placeholder: 'Contoh: Buka AVD Pixel 7',
    value: isEdit ? command.name : '',
    required: true,
  });

  const commandInput = makeInput('text', {
    placeholder: 'emulator -avd Pixel_7_API_34',
    value: isEdit ? command.command : '',
    required: true,
  });

  let selectedIcon = isEdit && command.icon ? command.icon : '⌨️';
  const iconField = makeIconField(
    selectedIcon,
    (value) => {
      selectedIcon = value;
    },
    COMMAND_ICONS,
    { allowNone: false, label: 'Ikon command' }
  );

  const backgroundInput = makeInput('checkbox');
  backgroundInput.checked = isEdit ? command.background === true : false;

  const backgroundWrap = el('label', 'field-check');
  const backgroundText = el('div');
  backgroundText.append(
    el('strong', null, 'Jalankan di background'),
    el(
      'small',
      null,
      'Untuk proses lama seperti emulator: tetap hidup saat command lain dijalankan. Output tidak ditampilkan.'
    )
  );
  backgroundWrap.append(backgroundInput, backgroundText);

  const form = el('form', 'modal-form');
  form.append(
    makeField('Nama command', nameInput, 'Nama untuk mengenali command ini.'),
    iconField,
    makeField(
      'Command',
      commandInput,
      'Contoh AVD: emulator -avd <nama_avd> · wipe data: emulator -avd <nama_avd> -wipe-data'
    ),
    backgroundWrap
  );

  mountModal(form, {
    title: isEdit ? 'Ubah command' : 'Tambah command',
    subtitle: 'Simpan command untuk dijalankan kapan saja.',
    submitLabel: isEdit ? 'Simpan perubahan' : 'Tambah command',
    onSubmit: async () => {
      const name = nameInput.value.trim();
      const value = commandInput.value.trim();
      if (!name) throw new Error('Nama command wajib diisi.');
      if (!value) throw new Error('Command wajib diisi.');

      if (isEdit) {
        await bridge.updateCommand(command.id, {
          name,
          command: value,
          icon: selectedIcon || null,
          background: backgroundInput.checked === true,
        });
      } else {
        await bridge.addCommand({
          name,
          command: value,
          icon: selectedIcon || '⌨️',
          background: backgroundInput.checked === true,
        });
      }
      await reload();
      return true;
    },
  });
}

async function deleteSavedCommand(command) {
  const ok = await confirmDialog({
    title: `Hapus command "${command.name}"?`,
    subtitle: 'Command akan dihapus dari daftar tersimpan.',
    facts: [{ label: 'Command', value: command.command }],
    confirmLabel: 'Hapus command',
    icon: icon('alert'),
    tone: 'danger',
  });
  if (!ok) return;

  await bridge.deleteCommand(command.id);
  await reload();
  toast('Command dihapus.', 'success');
}

async function refreshBackground() {
  let list = [];
  try {
    list = (await bridge.backgroundStatus()) || [];
  } catch {
    list = [];
  }

  const sig = list
    .map((item) => `${item.pid}:${item.command}`)
    .sort()
    .join('|');
  if (sig === backgroundSig) return;

  backgroundSig = sig;
  backgroundCommands = list;
  renderCommands();
}

async function runBackgroundCommand(command) {
  const result = await bridge.runBackgroundCommand(command.command);
  if (!result || !result.ok) {
    const pesan = (result && result.error) || 'Gagal menjalankan command.';
    toast(pesan, 'error');
    appendCommandOutput(`\n[gagal] ${pesan}\n`);
    return;
  }

  toast(`Berjalan di background (pid ${result.pid}).`, 'success');
  await refreshBackground();
}

async function stopBackgroundCommand(command, pid) {
  const ok = await confirmDialog({
    title: 'Hentikan command background?',
    subtitle: command.name,
    message: `Proses dengan PID ${pid} akan dihentikan.`,
    facts: [{ label: 'PID', value: String(pid) }],
    confirmLabel: 'Hentikan',
    icon: '⏹️',
    tone: 'danger',
  });
  if (!ok) return;

  const result = await bridge.stopBackgroundCommand(pid);
  if (!result || !result.ok) {
    toast((result && result.error) || 'Gagal menghentikan command.', 'error');
  }
  setTimeout(refreshBackground, 500);
}

function updateCommandUi() {
  $('cmdDot').className = `status-dot ${commandStatus}`;
  $('cmdStopBtn').disabled = commandStatus !== 'running';
}

function appendCommandOutput(text) {
  const clean = stripAnsi(text);
  if (!clean) return;

  commandBuffer += clean;
  if (commandBuffer.length > 450000) {
    commandBuffer = commandBuffer.slice(-350000);
  }

  const out = $('cmdOutput');
  const nearBottom =
    out.scrollHeight - out.scrollTop - out.clientHeight < 80;

  out.appendChild(document.createTextNode(clean));
  if (out.textContent.length > 500000) out.textContent = commandBuffer;
  if (nearBottom) out.scrollTop = out.scrollHeight;
}

async function runLinuxCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return;

  // Jangan hentikan command lain tanpa persetujuan (mis. emulator yang sedang
  // berjalan). Command baru memakai slot yang sama dengan command lama.
  const adaYangJalan = commandStatus === 'running';
  if (adaYangJalan) {
    const lanjut = await confirmDialog({
      title: 'Masih ada command berjalan',
      message:
        'Command baru akan menggantikan command yang sedang berjalan. Proses lama akan dihentikan.',
      confirmLabel: 'Hentikan & jalankan',
      icon: icon('alert'),
      tone: 'danger',
    });
    if (!lanjut) return;
  }

  const result = await bridge.runCommand(cmd);
  if (result && result.ok) return;

  const pesan = (result && result.error) || 'Command gagal dijalankan.';
  if (!adaYangJalan) {
    commandStatus = 'error';
    updateCommandUi();
  }
  appendCommandOutput(`\n[gagal] ${pesan}\n`);
  toast(pesan, 'error');
}

async function stopLinuxCommand() {
  await bridge.stopCommand();
}

async function clearCommandOutput() {
  await bridge.clearCommand();
  commandBuffer = '';
  $('cmdOutput').textContent = 'Pilih command untuk dijalankan…';
}

function runCustomCommand() {
  const input = $('cmdInput');
  const value = input.value.trim();
  if (!value) return;
  input.value = '';
  runLinuxCommand(value);
}

// ---------------------------------------------------------------- monitoring

function updateMonitorUi() {
  $('monitorDot').className = `status-dot ${
    monitorRunning ? 'running' : monitorError ? 'error' : 'stopped'
  }`;
  $('monitorLabel').textContent = monitorRunning
    ? 'btop berjalan'
    : monitorError
    ? 'btop error'
    : 'btop berhenti';
}

function ensureMonitorTerminal() {
  if (monitorTerm) {
    try {
      monitorFit.fit();
    } catch {
      /* ignore */
    }
    monitorTerm.focus();
    return;
  }

  const container = $('monitorTerminal');
  if (!container || typeof Terminal === 'undefined') {
    monitorError = 'Terminal (xterm.js) tidak termuat.';
    updateMonitorUi();
    return;
  }

  monitorTerm = new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily:
      '"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", monospace',
    scrollback: 2000,
    theme: {
      background: '#05070a',
      foreground: '#b7c6d8',
      cursor: '#2fd6ff',
      selectionBackground: 'rgba(47, 214, 255, 0.25)',
    },
  });

  monitorFit = new FitAddon.FitAddon();
  monitorTerm.loadAddon(monitorFit);
  monitorTerm.open(container);
  monitorFit.fit();

  if (monitorBuffer) monitorTerm.write(monitorBuffer);
  if (monitorError) {
    monitorTerm.write(`\r\n\x1b[31m[${monitorError}]\x1b[0m\r\n`);
  }

  monitorTerm.onData((data) => bridge.monitorInput(data));

  const observer = new ResizeObserver(() => {
    try {
      monitorFit.fit();
      bridge.monitorResize(monitorTerm.cols, monitorTerm.rows);
    } catch {
      /* ignore */
    }
  });
  observer.observe(container);

  monitorTerm.focus();
  bridge.monitorResize(monitorTerm.cols, monitorTerm.rows);
}

function renderMonitor() {
  ensureMonitorTerminal();
  updateMonitorUi();
}

// ------------------------------------------------------------- database

const DB_LEVEL_LABELS = {
  all: 'semua akses',
  readwrite: 'baca/tulis',
  readonly: 'baca',
  custom: 'custom',
};

function dbConnections() {
  return state.data.databases || [];
}

function dbAccounts() {
  return state.data.dbAccounts || [];
}

function currentDbConnection() {
  return dbConnections().find((item) => item.id === state.dbConnectionId) || null;
}

function dbAccountsFor(connectionId) {
  return dbAccounts().filter((item) => item.connectionId === connectionId);
}

function dbEngineLabel(connection) {
  return connection.engine === 'postgres' ? 'PostgreSQL' : 'MySQL';
}

function dbConnectionMeta(connection) {
  const target =
    connection.mode === 'ssh'
      ? `SSH ${connection.sshUser || '?'}@${connection.sshHost || '?'}`
      : `${connection.host || 'localhost'}:${connection.port || ''}`;
  const bits = [dbEngineLabel(connection)];
  if (connection.versionLabel) bits.push(connection.versionLabel);
  bits.push(target);
  return bits.join(' · ');
}

function renderDatabase() {
  const warning = $('dbSecurityWarning');
  const weakStorage =
    !state.security.encryptionAvailable ||
    state.security.backend === 'basic_text';
  warning.hidden = !weakStorage;
  if (weakStorage) {
    warning.textContent =
      '⚠ Keyring OS tidak aktif. Password tidak bisa disimpan dengan aman. Aktifkan gnome-keyring / KWallet lalu jalankan ulang aplikasi.';
  }

  const connections = dbConnections();
  if (
    state.dbConnectionId &&
    !connections.some((item) => item.id === state.dbConnectionId)
  ) {
    state.dbConnectionId = null;
  }
  if (!state.dbConnectionId && connections.length > 0) {
    state.dbConnectionId = connections[0].id;
  }

  const list = $('dbConnectionList');
  list.textContent = '';

  if (connections.length === 0) {
    list.append(
      el(
        'p',
        'db-connections-empty',
        'Belum ada koneksi. Klik tombol + di kanan atas daftar untuk menambahkan.'
      )
    );
  }

  for (const connection of connections) {
    list.append(buildDbConnectionCard(connection));
  }

  const current = currentDbConnection();
  $('dbDetailEmpty').hidden = Boolean(current);
  $('dbDetail').hidden = !current;
  if (!current) return;

  $('dbConnName').textContent = current.name || '(tanpa nama)';
  $('dbConnMeta').textContent = dbConnectionMeta(current);
  ensureDbDatabases(current.id);
  renderDbDatabaseChips();
  renderDbAccounts(current);
}

async function loadDbDatabases(connectionId, options = {}) {
  const cached = state.dbDatabaseCache[connectionId];
  if (!options.force && cached && cached.status === 'ready') {
    return cached.items;
  }

  state.dbDatabaseCache[connectionId] = {
    status: 'loading',
    items: cached ? cached.items : [],
  };
  if (state.dbConnectionId === connectionId) renderDbDatabaseChips();

  try {
    const items = await bridge.listDatabases(connectionId);
    state.dbDatabaseCache[connectionId] = { status: 'ready', items };
  } catch (err) {
    state.dbDatabaseCache[connectionId] = {
      status: 'error',
      items: [],
      error: err && err.message ? err.message : String(err),
    };
  }

  if (state.dbConnectionId === connectionId) renderDbDatabaseChips();
  const entry = state.dbDatabaseCache[connectionId];
  return entry.status === 'ready' ? entry.items : null;
}

function ensureDbDatabases(connectionId) {
  if (!connectionId) return;
  if (state.dbDatabaseCache[connectionId]) return;
  loadDbDatabases(connectionId);
}

function renderDbDatabaseChips() {
  const list = $('dbDatabaseList');
  const current = currentDbConnection();
  if (!list) return;

  list.textContent = '';
  if (!current) return;

  const cached = state.dbDatabaseCache[current.id];
  if (!cached || cached.status === 'loading') {
    list.append(el('span', 'muted', 'Memuat daftar database…'));
    return;
  }
  if (cached.status === 'error') {
    list.append(el('span', 'db-warn', 'Gagal memuat daftar database.'));
    return;
  }
  if (cached.items.length === 0) {
    list.append(el('span', 'muted', 'Tidak ada database.'));
    return;
  }

  for (const name of cached.items) {
    list.append(el('span', 'db-chip db-chip-db', name));
  }
}

let dbDraggingId = null;
let suppressDbClick = false;

function buildDbConnectionCard(connection) {
  const accounts = dbAccountsFor(connection.id);
  const card = el(
    'div',
    `db-connection${connection.id === state.dbConnectionId ? ' active' : ''}`
  );
  card.draggable = true;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.dataset.connectionId = connection.id;
  card.title = 'Buka koneksi · tarik untuk mengurutkan';

  const iconBox = el(
    'span',
    'db-conn-icon',
    connection.engine === 'postgres' ? '🐘' : '🐬'
  );
  const body = el('span', 'db-conn-body');
  body.append(
    el('strong', null, connection.name || '(tanpa nama)'),
    el('small', null, dbConnectionMeta(connection))
  );
  const badge = el('span', 'badge', String(accounts.length));

  const actions = el('div', 'db-connection-actions');

  const editBtn = el('button', 'icon-btn db-conn-action');
  editBtn.type = 'button';
  editBtn.title = 'Edit koneksi';
  editBtn.setAttribute('aria-label', 'Edit koneksi');
  editBtn.append(icon('edit'));
  editBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    openDbConnectionModal(connection);
  });

  const deleteBtn = el('button', 'icon-btn db-conn-action danger');
  deleteBtn.type = 'button';
  deleteBtn.title = 'Hapus koneksi';
  deleteBtn.setAttribute('aria-label', 'Hapus koneksi');
  deleteBtn.append(icon('trash'));
  deleteBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    deleteCurrentDbConnection(connection);
  });

  actions.append(editBtn, deleteBtn);

  const right = el('div', 'db-conn-right');
  right.append(badge, actions);

  card.append(iconBox, body, right);

  card.addEventListener('dragstart', (event) => {
    dbDraggingId = connection.id;
    suppressDbClick = true;
    card.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', connection.id);
    }
  });

  card.addEventListener('dragend', () => {
    dbDraggingId = null;
    card.classList.remove('dragging');
    document
      .querySelectorAll('.db-connection.drop-target')
      .forEach((node) => node.classList.remove('drop-target'));
    setTimeout(() => {
      suppressDbClick = false;
    }, 80);
  });

  card.addEventListener('dragover', (event) => {
    if (!dbDraggingId || dbDraggingId === connection.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    card.classList.add('drop-target');
  });

  card.addEventListener('dragleave', () => {
    card.classList.remove('drop-target');
  });

  card.addEventListener('drop', (event) => {
    event.preventDefault();
    card.classList.remove('drop-target');
    const draggedId = dbDraggingId;
    dbDraggingId = null;
    if (!draggedId || draggedId === connection.id) return;
    reorderDbConnections(draggedId, connection.id);
  });

  const selectCard = () => {
    if (suppressDbClick) return;
    state.dbConnectionId = connection.id;
    renderDatabase();
  };

  card.addEventListener('click', selectCard);
  card.addEventListener('keydown', (event) => {
    if (event.target !== card) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectCard();
    }
  });

  return card;
}

async function reorderDbConnections(draggedId, targetId) {
  const connections = dbConnections();
  const ids = connections.map((item) => item.id);
  const from = ids.indexOf(draggedId);
  const to = ids.indexOf(targetId);
  if (from === -1 || to === -1 || from === to) return;

  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);

  const byId = new Map(connections.map((item) => [item.id, item]));
  state.data.databases = ids.map((id) => byId.get(id));
  renderDatabase();

  try {
    await bridge.reorderDatabaseConnections(ids);
  } catch (err) {
    toast(
      err && err.message ? err.message : 'Gagal menyimpan urutan koneksi.',
      'error'
    );
    await reload();
  }
}

function renderDbAccounts(connection) {
  const container = $('dbAccountList');
  const empty = $('dbAccountEmpty');
  container.textContent = '';

  const accounts = dbAccountsFor(connection.id);
  empty.hidden = accounts.length > 0;

  for (const account of accounts) {
    container.append(buildDbAccountCard(account, connection));
  }
}

function buildServerPrivilegeChips(entries) {
  const chips = el('div', 'db-chips');
  for (const entry of entries) {
    const database =
      entry.database === '*'
        ? 'semua database'
        : `${entry.database}${entry.table ? `.${entry.table}` : ''}`;
    let privileges = Array.isArray(entry.privileges)
      ? entry.privileges
      : [];
    let detail = entry.detail;
    // Data lama (sebelum ringkasan di backend) masih berisi puluhan privilege.
    if (!detail && privileges.length >= 20) {
      detail = privileges.join(', ');
      privileges = ['ALL PRIVILEGES'];
    }
    const privilegeText = privileges
      .map((privilege) => (privilege === 'ALL PRIVILEGES' ? 'semua' : privilege))
      .join(', ');
    const chip = el(
      'span',
      'db-chip db-chip-server',
      `${database} · ${privilegeText}`
    );
    if (detail) chip.title = detail;
    chips.append(chip);
  }
  return chips;
}

function buildDbAccountCard(account, connection) {
  const card = el('article', 'db-account');

  const head = el('div', 'db-account-head');
  const title = el('div', 'db-account-name');
  title.append(el('strong', null, account.username || '(tanpa nama)'));
  if (connection.engine === 'mysql' && account.host) {
    title.append(el('span', 'muted', `@${account.host}`));
  }
  head.append(title);

  const actions = el('div', 'db-account-actions');

  const passBtn = el('button', 'btn tiny', 'Reset Password');
  passBtn.type = 'button';
  passBtn.title = 'Reset password akun di server database';
  passBtn.addEventListener('click', () => openDbPasswordModal(account));
  actions.append(passBtn);

  const editBtn = el('button', 'btn tiny', 'Edit');
  editBtn.type = 'button';
  editBtn.title = 'Edit akun dan hak akses';
  editBtn.addEventListener('click', () => openDbAccountModal(account));
  actions.append(editBtn);

  const deleteBtn = el('button', 'btn tiny danger', 'Hapus');
  deleteBtn.type = 'button';
  deleteBtn.title = 'Hapus akun dari aplikasi dan server';
  deleteBtn.addEventListener('click', () => deleteDbAccount(account));
  actions.append(deleteBtn);

  head.append(actions);
  card.append(head);

  const meta = el('div', 'db-account-meta');

  const privileges = Array.isArray(account.privileges)
    ? account.privileges
    : [];

  const serverPrivileges = Array.isArray(account.serverPrivileges)
    ? account.serverPrivileges
    : [];

  if (privileges.length > 0) {
    const chips = el('div', 'db-chips');
    for (const privilege of privileges) {
      chips.append(
        el(
          'span',
          'db-chip',
          `${privilege.database} · ${
            DB_LEVEL_LABELS[privilege.level] || privilege.level
          }`
        )
      );
    }
    meta.append(chips);
  } else if (serverPrivileges.length === 0) {
    meta.append(el('span', 'muted', 'Belum ada hak akses.'));
  }

  if (serverPrivileges.length > 0) {
    const serverLabel = el('span', 'db-account-sub', 'Akses di server');
    if (connection.engine === 'postgres') {
      serverLabel.title =
        'Hanya grant eksplisit untuk akun ini. Hak default PUBLIC (CONNECT, TEMP) tidak dihitung.';
    }
    meta.append(serverLabel);
    meta.append(buildServerPrivilegeChips(serverPrivileges));
  }

  if (!account.hasPassword) {
    meta.append(el('span', 'db-warn', 'Password belum tersimpan.'));
  }

  if (account.note) {
    meta.append(el('span', 'db-account-note', account.note));
  }

  card.append(meta);
  return card;
}

function makeSelect(options, value) {
  const select = document.createElement('select');
  for (const option of options) {
    const node = document.createElement('option');
    node.value = option.value;
    node.textContent = option.label;
    select.append(node);
  }
  if (value != null) select.value = value;
  return select;
}

function makeTextarea(props = {}) {
  const area = document.createElement('textarea');
  Object.assign(area, props);
  return area;
}

function makePasswordField(value = '', placeholder = '••••••••') {
  const input = makeInput('password', {
    value,
    placeholder,
    autocomplete: 'new-password',
  });

  const generateBtn = el('button', 'btn tiny', 'Generate');
  generateBtn.type = 'button';
  generateBtn.title = 'Isi password acak (tampil hanya di form ini)';
  generateBtn.addEventListener('click', () => {
    input.value = randomDbPassword();
    input.type = 'text';
    input.focus();
    input.select();
  });

  const copyBtn = el('button', 'btn tiny', 'Salin');
  copyBtn.type = 'button';
  copyBtn.title = 'Salin password dari form (bukan dari data tersimpan)';
  copyBtn.addEventListener('click', async () => {
    if (!input.value) {
      toast('Belum ada password di kolom ini.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(input.value);
      toast('Password dari form disalin. Simpan ke tempat aman.', 'success');
    } catch {
      toast('Gagal menyalin password.', 'error');
    }
  });

  const row = el('div', 'input-row');
  row.append(input, generateBtn, copyBtn);
  return { input, row };
}

function randomDbPassword(length = 20) {
  const chars =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+';
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  let result = '';
  for (let i = 0; i < length; i += 1) {
    result += chars[values[i] % chars.length];
  }
  return result;
}

function makePrivilegeRow(row = {}, databases = null) {
  const wrap = el('div', 'db-priv-row');

  let dbInput;
  if (Array.isArray(databases)) {
    const options = [{ value: '', label: 'Pilih database…' }];
    const known = new Set(databases);
    if (row.database && !known.has(row.database)) {
      options.push({
        value: row.database,
        label: `${row.database} (tidak ada di server)`,
      });
    }
    for (const name of databases) {
      options.push({ value: name, label: name });
    }
    dbInput = makeSelect(options, row.database || '');
  } else {
    dbInput = makeInput('text', {
      placeholder: 'nama_database',
      value: row.database || '',
    });
  }

  const level = makeSelect(
    [
      { value: 'all', label: 'Semua akses' },
      { value: 'readwrite', label: 'Baca/tulis' },
      { value: 'readonly', label: 'Hanya baca' },
      { value: 'custom', label: 'Custom…' },
    ],
    row.level || 'all'
  );

  const custom = makeInput('text', {
    placeholder: 'Contoh: SELECT, INSERT, UPDATE',
    value: row.custom || '',
  });
  custom.hidden = (row.level || 'all') !== 'custom';
  level.addEventListener('change', () => {
    custom.hidden = level.value !== 'custom';
    if (!custom.hidden) custom.focus();
  });

  const removeBtn = el('button', 'btn tiny danger', '✕');
  removeBtn.type = 'button';
  removeBtn.title = 'Hapus hak akses';
  removeBtn.addEventListener('click', () => wrap.remove());

  const main = el('div', 'db-priv-main');
  main.append(dbInput, level, removeBtn);
  wrap.append(main, custom);

  wrap.read = () => ({
    database: dbInput.value.trim(),
    level: level.value,
    custom: custom.value.trim(),
  });

  return wrap;
}

function openDbConnectionModal(connection) {
  const isEdit = Boolean(connection);

  const nameInput = makeInput('text', {
    placeholder: 'Contoh: MySQL 8 Produksi',
    value: isEdit ? connection.name : '',
    required: true,
  });

  const engineSelect = makeSelect(
    [
      { value: 'mysql', label: 'MySQL / MariaDB' },
      { value: 'postgres', label: 'PostgreSQL' },
    ],
    isEdit ? connection.engine : 'mysql'
  );

  const versionInput = makeInput('text', {
    placeholder: 'Contoh: 5.7 / 8.0 / 16',
    value: isEdit ? connection.versionLabel : '',
  });

  const modeSelect = makeSelect(
    [
      { value: 'ssh', label: 'Lewat SSH (client di server)' },
      { value: 'direct', label: 'Langsung host:port (driver lokal)' },
    ],
    isEdit ? connection.mode : 'ssh'
  );

  const hostInput = makeInput('text', {
    placeholder: '127.0.0.1',
    value: isEdit ? connection.host : '127.0.0.1',
  });

  const portInput = makeInput('number', {
    placeholder: '3306',
    value: isEdit && connection.port ? connection.port : '',
  });

  const sshHostInput = makeInput('text', {
    placeholder: 'server.example.com',
    value: isEdit ? connection.sshHost : '',
  });
  const sshPortInput = makeInput('number', {
    placeholder: '22',
    value: isEdit && connection.sshPort ? connection.sshPort : 22,
  });
  const sshUserInput = makeInput('text', {
    placeholder: 'root',
    value: isEdit ? connection.sshUser : '',
  });
  const clientPathInput = makeInput('text', {
    placeholder: 'mysql / psql (kosongkan untuk default)',
    value: isEdit ? connection.clientPath : '',
  });

  const adminUserInput = makeInput('text', {
    placeholder: 'root',
    value: isEdit ? connection.adminUser : '',
  });

  const password = makePasswordField(
    '',
    isEdit ? 'Kosongkan jika tidak diubah' : '••••••••'
  );

  const sshGroup = el('div', 'db-form-group');
  sshGroup.append(
    makeField('SSH host', sshHostInput),
    makeField('SSH port', sshPortInput),
    makeField('SSH user', sshUserInput),
    makeField('Path client di server', clientPathInput, 'Opsional, mis. /usr/bin/mysql')
  );

  const updateVisibility = () => {
    sshGroup.hidden = modeSelect.value !== 'ssh';
    if (!portInput.value) {
      portInput.placeholder = engineSelect.value === 'postgres' ? '5432' : '3306';
    }
  };
  modeSelect.addEventListener('change', updateVisibility);
  engineSelect.addEventListener('change', updateVisibility);
  updateVisibility();

  const collect = () => ({
    name: nameInput.value.trim(),
    engine: engineSelect.value,
    versionLabel: versionInput.value.trim(),
    mode: modeSelect.value,
    host: hostInput.value.trim(),
    port: portInput.value ? Number(portInput.value) : null,
    sshHost: sshHostInput.value.trim(),
    sshPort: sshPortInput.value ? Number(sshPortInput.value) : null,
    sshUser: sshUserInput.value.trim(),
    clientPath: clientPathInput.value.trim(),
    adminUser: adminUserInput.value.trim(),
  });

  const testBtn = el('button', 'btn ghost', 'Test koneksi');
  testBtn.type = 'button';
  testBtn.title = 'Uji kredensial admin sebelum menyimpan';
  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testBtn.textContent = 'Menguji…';
    try {
      const result = await bridge.testDatabase({
        id: isEdit ? connection.id : null,
        password: password.input.value,
        connection: collect(),
      });
      toast(`Terhubung · ${result.version || 'OK'}`, 'success');
    } catch (err) {
      toast(
        err && err.message ? err.message : 'Gagal terhubung ke database.',
        'error'
      );
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = 'Test koneksi';
    }
  });

  const testRow = el('div', 'db-test-row');
  testRow.append(
    testBtn,
    el('span', 'muted', 'Uji kredensial admin sebelum menyimpan.')
  );

  const form = el('form', 'modal-form modal-form-grid');
  sshGroup.classList.add('form-span');
  testRow.classList.add('form-span');
  form.append(
    makeField('Nama koneksi', nameInput),
    makeField('Jenis database', engineSelect),
    makeField('Label versi', versionInput, 'Opsional, hanya untuk catatan.'),
    makeField('Mode koneksi', modeSelect),
    makeField('Host database', hostInput, 'Dari sudut pandang server (mode SSH) atau mesin ini.'),
    makeField('Port database', portInput),
    sshGroup,
    makeField('User admin', adminUserInput),
    makeField(
      'Password admin',
      password.row,
      isEdit
        ? 'Kosongkan jika tidak ingin mengubah. Password tersimpan tidak bisa dilihat lagi.'
        : 'Dipakai untuk membuat akun dan mengatur hak akses. Tidak bisa dilihat lagi setelah disimpan.'
    ),
    testRow
  );

  mountModal(form, {
    title: isEdit ? 'Edit koneksi database' : 'Tambah koneksi database',
    subtitle: 'Simpan kredensial admin untuk mengelola akun database.',
    submitLabel: isEdit ? 'Simpan perubahan' : 'Tambah koneksi',
    wide: true,
    onSubmit: async () => {
      const data = collect();
      if (!data.name) throw new Error('Nama koneksi wajib diisi.');
      if (!data.adminUser) throw new Error('User admin wajib diisi.');
      if (data.mode === 'ssh') {
        if (!data.sshHost) throw new Error('SSH host wajib diisi.');
        if (!data.sshUser) throw new Error('SSH user wajib diisi.');
      } else if (!data.host) {
        throw new Error('Host database wajib diisi.');
      }

      const saved = await bridge.saveDatabaseConnection({
        id: isEdit ? connection.id : undefined,
        ...data,
        adminPassword: password.input.value,
      });

      state.dbConnectionId = saved.id;
      delete state.dbDatabaseCache[saved.id];
      await reload();
      toast(isEdit ? 'Koneksi diperbarui.' : 'Koneksi ditambahkan.', 'success');
      return true;
    },
  });
}

async function openDbAccountModal(account) {
  const connection = currentDbConnection();
  if (!connection) {
    toast('Pilih koneksi terlebih dahulu.', 'error');
    return;
  }
  const isEdit = Boolean(account);

  let databases = null;
  const cached = state.dbDatabaseCache[connection.id];
  if (cached && cached.status === 'ready') {
    databases = cached.items;
  } else {
    databases = await loadDbDatabases(connection.id, { force: true });
  }

  const usernameInput = makeInput('text', {
    placeholder: 'user_aplikasi',
    value: isEdit ? account.username : '',
    disabled: isEdit,
    required: true,
  });

  const hostInput = makeInput('text', {
    placeholder: '%',
    value: isEdit ? account.host || '%' : '%',
    disabled: isEdit,
  });

  const password = makePasswordField('', '••••••••');
  const passwordHint =
    'Wajib diisi. Klik Generate, lalu salin sebelum menyimpan — setelah tersimpan password tidak bisa dilihat lagi.';

  const privilegesWrap = el('div', 'db-priv-list');
  const localPrivileges =
    isEdit && Array.isArray(account.privileges) ? account.privileges : [];
  const serverPrivileges =
    isEdit && Array.isArray(account.serverPrivileges)
      ? account.serverPrivileges
      : [];
  const initialPrivileges =
    localPrivileges.length > 0
      ? localPrivileges
      : [{ database: '', level: 'all', custom: '' }];

  for (const privilege of initialPrivileges) {
    privilegesWrap.append(makePrivilegeRow(privilege, databases));
  }

  const managedHint = el(
    'p',
    'db-priv-hint',
    localPrivileges.length > 0
      ? 'Baris di bawah adalah akses yang diatur aplikasi ini.'
      : 'Akses akun ini belum diatur dari aplikasi. Tambahkan baris hanya jika ingin mengubahnya dari sini.'
  );

  const serverSummary = el('div', 'db-priv-server');
  if (serverPrivileges.length > 0) {
    serverSummary.append(
      el('span', 'db-account-sub', 'Akses saat ini di server'),
      buildServerPrivilegeChips(serverPrivileges)
    );
  }

  const addPrivBtn = el('button', 'btn tiny', '+ Database');
  addPrivBtn.type = 'button';
  addPrivBtn.title = 'Tambah baris hak akses database';
  addPrivBtn.addEventListener('click', () => {
    privilegesWrap.append(
      makePrivilegeRow({ database: '', level: 'all' }, databases)
    );
  });

  const noteInput = makeTextarea({
    placeholder: 'Catatan, mis. dipakai aplikasi apa dan di server mana.',
    value: isEdit ? account.note || '' : '',
  });
  noteInput.rows = 3;

  const form = el('form', 'modal-form modal-form-grid');

  if (connection.engine === 'mysql') {
    form.append(
      makeField('Username', usernameInput, isEdit ? 'Username tidak bisa diubah saat edit.' : ''),
      makeField('Host akun', hostInput, 'Contoh: % (semua host), localhost, atau IP aplikasi.')
    );
  } else {
    form.append(
      makeField('Nama role', usernameInput, isEdit ? 'Role tidak bisa diubah saat edit.' : '')
    );
  }

  if (!isEdit) {
    form.append(
      makeField(
        'Password',
        password.row,
        passwordHint,
        connection.engine === 'mysql' ? 'form-span' : undefined
      )
    );
  }

  const privField = el('div', 'field form-span');
  privField.append(el('span', null, 'Hak akses'));
  if (serverPrivileges.length > 0) {
    privField.append(serverSummary);
  }
  if (isEdit) {
    privField.append(managedHint);
  }
  privField.append(privilegesWrap, addPrivBtn);

  form.append(
    privField,
    makeField('Catatan', noteInput, 'Opsional.', 'form-span')
  );

  mountModal(form, {
    title: isEdit ? `Edit akun ${account.username}` : 'Tambah akun database',
    subtitle: `${dbEngineLabel(connection)} · ${connection.name}`,
    submitLabel: isEdit ? 'Simpan perubahan' : 'Buat akun',
    wide: true,
    onSubmit: async () => {
      const username = usernameInput.value.trim();
      if (!username) throw new Error('Username wajib diisi.');

      const privileges = [...privilegesWrap.children]
        .map((row) => (row.read ? row.read() : null))
        .filter((row) => row && row.database);

      const newDatabases = privileges.map((row) => row.database);
      const revoked =
        isEdit && Array.isArray(account.privileges)
          ? account.privileges
              .filter((row) => !newDatabases.includes(row.database))
              .map((row) => ({ database: row.database }))
          : [];

      const label =
        connection.engine === 'mysql'
          ? `${username}@${hostInput.value.trim() || '%'}`
          : username;
      const aksesValue =
        privileges.length === 0
          ? 'Tanpa akses database'
          : privileges.length <= 2
            ? privileges
                .map(
                  (row) =>
                    `${row.database} (${DB_LEVEL_LABELS[row.level] || row.level})`
                )
                .join(', ')
            : `${privileges.length} database`;
      const facts = [
        { label: 'Akun', value: label },
        {
          label: 'Koneksi',
          value: `${dbEngineLabel(connection)} · ${connection.name}`,
        },
        { label: 'Hak akses', value: aksesValue },
      ];
      if (revoked.length > 0) {
        facts.push({
          label: 'Akses dicabut',
          value: revoked.map((row) => row.database).join(', '),
        });
      }

      const ok = await confirmDialog({
        title: isEdit ? 'Simpan perubahan akun?' : 'Buat akun database baru?',
        subtitle: isEdit
          ? 'Perubahan langsung diterapkan ke server database.'
          : 'Akun akan dibuat di server database.',
        message: isEdit
          ? 'Pastikan nama dan hak akses sudah benar. Password tidak ikut diubah di sini — gunakan menu Reset Password.'
          : 'Salin password akun sebelum menyimpan; setelah tersimpan password tidak bisa dilihat lagi.',
        facts,
        confirmLabel: isEdit ? 'Simpan perubahan' : 'Buat akun',
        icon: isEdit ? '💾' : '✨',
      });
      if (!ok) return false;

      await bridge.saveDbAccount({
        id: isEdit ? account.id : undefined,
        connectionId: connection.id,
        username,
        host: hostInput.value.trim() || '%',
        password: isEdit ? '' : password.input.value,
        privileges,
        revoked,
        note: noteInput.value.trim(),
      });

      await reload();
      toast(
        isEdit ? 'Akun diperbarui.' : `Akun ${username} dibuat.`,
        'success'
      );
      return true;
    },
  });
}

function openDbPasswordModal(account) {
  const connection = currentDbConnection();
  if (!connection) return;

  const password = makePasswordField('', 'Password baru');
  const form = el('form', 'modal-form');
  form.append(
    makeField(
      `Password baru untuk ${account.username}`,
      password.row,
      'Salin sekarang sebelum menyimpan. Setelah tersimpan, password tidak bisa dilihat atau disalin lagi.'
    )
  );

  mountModal(form, {
    title: 'Reset password database',
    subtitle: `${dbEngineLabel(connection)} · ${connection.name}`,
    submitLabel: 'Reset Password',
    onSubmit: async () => {
      const value = password.input.value;
      if (!value) throw new Error('Password baru wajib diisi.');

      await bridge.changeDbPassword(account.id, value);
      await reload();
      toast(
        'Password direset. Jangan lupa perbarui konfigurasi aplikasi terkait.',
        'success'
      );
      return true;
    },
  });
}

async function syncCurrentDbAccounts() {
  const connection = currentDbConnection();
  if (!connection) return;

  try {
    const result = await bridge.syncDbAccounts(connection.id);
    delete state.dbDatabaseCache[connection.id];
    await reload();
    loadDbDatabases(connection.id, { force: true });
    toast(
      `Sinkron selesai: ${result.total} akun di server, ${result.added} baru ditambahkan.`,
      'success'
    );
  } catch (err) {
    toast(
      err && err.message ? err.message : 'Gagal sinkron akun.',
      'error'
    );
  }
}

async function testCurrentDbConnection() {
  const connection = currentDbConnection();
  if (!connection) return;

  try {
    const result = await bridge.testDatabase({
      id: connection.id,
      connection,
    });
    toast(`Terhubung · ${result.version || 'OK'}`, 'success');
  } catch (err) {
    toast(
      err && err.message ? err.message : 'Gagal terhubung ke database.',
      'error'
    );
  }
}

async function deleteDbAccount(account) {
  const label = account.host
    ? `${account.username}@${account.host}`
    : account.username;
  const connection = dbConnections().find(
    (item) => item.id === account.connectionId
  );
  const ok = await confirmDialog({
    title: `Hapus akun "${label}"?`,
    subtitle: connection ? `${dbEngineLabel(connection)} · ${connection.name}` : '',
    message:
      'Akun akan dihapus dari aplikasi dan dijalankan DROP USER/ROLE di server database. Tindakan ini tidak bisa dibatalkan.',
    facts: [
      { label: 'Username', value: label },
      connection
        ? { label: 'Koneksi', value: connection.name }
        : null,
      ...(account.privileges || []).slice(0, 4).map((row) => ({
        label: 'Akses',
        value: row.database,
      })),
    ].filter(Boolean),
    confirmLabel: 'Hapus akun',
    icon: icon('alert'),
    tone: 'danger',
  });
  if (!ok) return;

  try {
    await bridge.deleteDbAccount(account.id, { dropOnServer: true });
    await reload();
    toast('Akun dihapus dari aplikasi dan server.', 'success');
  } catch (err) {
    toast(err && err.message ? err.message : 'Gagal menghapus akun.', 'error');
  }
}

async function deleteCurrentDbConnection(target) {
  const connection = target || currentDbConnection();
  if (!connection) return;

  const ok = await confirmDialog({
    title: `Hapus koneksi "${connection.name}"?`,
    subtitle: dbConnectionMeta(connection),
    message:
      'Semua catatan akun pada koneksi ini dihapus dari aplikasi. Akun di server database tidak diubah.',
    facts: [
      {
        label: 'Akun tercatat',
        value: String(dbAccountsFor(connection.id).length),
      },
    ],
    confirmLabel: 'Hapus koneksi',
    icon: icon('alert'),
    tone: 'danger',
  });
  if (!ok) return;

  try {
    await bridge.deleteDatabaseConnection(connection.id);
    delete state.dbDatabaseCache[connection.id];
    if (state.dbConnectionId === connection.id) state.dbConnectionId = null;
    await reload();
    toast('Koneksi dihapus.', 'success');
  } catch (err) {
    toast(err && err.message ? err.message : 'Gagal menghapus koneksi.', 'error');
  }
}


// ------------------------------------------------------- jadwal shutdown

let shutdownTicker = null;

function pad2(value) {
  return String(value).padStart(2, '0');
}

function populateShutdownSelects() {
  const hourSelect = $('shutdownHour');
  const minuteSelect = $('shutdownMinute');
  if (!hourSelect || !minuteSelect || hourSelect.options.length > 0) return;

  for (let hour = 0; hour < 24; hour += 1) {
    const option = el('option', null, pad2(hour));
    option.value = String(hour);
    hourSelect.append(option);
  }
  for (let minute = 0; minute < 60; minute += 1) {
    const option = el('option', null, pad2(minute));
    option.value = String(minute);
    minuteSelect.append(option);
  }

  // Default: 30 menit dari sekarang, dibulatkan ke atas kelipatan 5 menit.
  const now = new Date();
  let totalMenit = now.getHours() * 60 + now.getMinutes() + 30;
  totalMenit = Math.ceil(totalMenit / 5) * 5;
  totalMenit %= 24 * 60;
  hourSelect.value = String(Math.floor(totalMenit / 60));
  minuteSelect.value = String(totalMenit % 60);
}

function setShutdownSelects(hour, minute) {
  const hourSelect = $('shutdownHour');
  const minuteSelect = $('shutdownMinute');
  if (!hourSelect || !minuteSelect || hour == null || minute == null) return;
  hourSelect.value = String(hour);
  minuteSelect.value = String(minute);
}

function formatShutdownTarget(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const dayDiff = Math.round(
    (new Date(date.getFullYear(), date.getMonth(), date.getDate()) -
      new Date(now.getFullYear(), now.getMonth(), now.getDate())) /
      86400000
  );
  const label =
    dayDiff === 0
      ? 'Hari ini'
      : dayDiff === 1
        ? 'Besok'
        : date.toLocaleDateString('id-ID', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          });
  return `${label}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatShutdownDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

function stopShutdownTicker() {
  if (shutdownTicker) {
    clearInterval(shutdownTicker);
    shutdownTicker = null;
  }
}

function updateShutdownCountdown() {
  const status = state.shutdown;
  const detail = $('shutdownStatusDetail');
  if (!detail || !status || !status.active || !status.scheduledAt) return;

  const targetMs = Date.parse(status.scheduledAt);
  if (!Number.isFinite(targetMs)) return;

  const diff = targetMs - Date.now();
  if (diff <= 0) {
    detail.textContent = 'Menjalankan shutdown…';
    return;
  }
  detail.textContent = `${formatShutdownTarget(status.scheduledAt)} · shutdown dalam ${formatShutdownDuration(diff)}`;
}

function renderShutdown() {
  if (!state.shutdown) state.shutdown = { active: false };
  const status = state.shutdown;
  const active = Boolean(status.active && status.scheduledAt);
  const dot = $('shutdownDot');
  const title = $('shutdownStatusTitle');
  const detail = $('shutdownStatusDetail');
  const cancelBtn = $('cancelShutdownBtn');
  if (!dot || !title || !detail || !cancelBtn) return;

  cancelBtn.hidden = !active;

  if (active) {
    setShutdownSelects(status.hour, status.minute);
    dot.className = 'status-dot starting';
    title.textContent = `Shutdown dijadwalkan pukul ${pad2(status.hour)}:${pad2(status.minute)}`;
    if (!shutdownTicker) {
      shutdownTicker = setInterval(updateShutdownCountdown, 1000);
    }
    updateShutdownCountdown();
    return;
  }

  stopShutdownTicker();
  if (status.lastError) {
    dot.className = 'status-dot error';
    title.textContent = 'Gagal menjalankan shutdown';
    detail.textContent = status.lastError;
  } else if (status.lastFiredAt) {
    dot.className = 'status-dot stopped';
    title.textContent = 'Jadwal shutdown sudah dijalankan';
    detail.textContent =
      'Jadwal direset otomatis dan tidak aktif lagi saat PC menyala kembali.';
  } else {
    dot.className = 'status-dot stopped';
    title.textContent = 'Belum ada jadwal';
    detail.textContent = 'Pilih waktu lalu klik Simpan Jadwal.';
  }
}

async function saveShutdown() {
  const hour = Number($('shutdownHour').value);
  const minute = Number($('shutdownMinute').value);
  const button = $('saveShutdownBtn');
  if (button) button.disabled = true;
  try {
    const result = await bridge.scheduleShutdown(hour, minute);
    if (!result || !result.ok) {
      toast((result && result.error) || 'Gagal menyimpan jadwal shutdown.', 'error');
      return;
    }
    state.shutdown = result;
    renderShutdown();
    toast(
      `Jadwal shutdown disimpan pukul ${pad2(result.hour)}:${pad2(result.minute)}.`,
      'success'
    );
  } catch (err) {
    toast(
      err && err.message ? err.message : 'Gagal menyimpan jadwal shutdown.',
      'error'
    );
  } finally {
    if (button) button.disabled = false;
  }
}

async function cancelShutdown() {
  try {
    const result = await bridge.cancelShutdown();
    if (result && result.ok) state.shutdown = result;
    renderShutdown();
    toast('Jadwal shutdown dibatalkan.', 'success');
  } catch (err) {
    toast(
      err && err.message ? err.message : 'Gagal membatalkan jadwal shutdown.',
      'error'
    );
  }
}

function bindStatic() {
  $('brandHome').addEventListener('click', goHome);
  $('navCommands').addEventListener('click', openCommands);
  $('navMonitor').addEventListener('click', openMonitor);
  $('navDatabase').addEventListener('click', openDatabase);
  $('navShutdown').addEventListener('click', openShutdown);
  $('saveShutdownBtn').addEventListener('click', saveShutdown);
  $('cancelShutdownBtn').addEventListener('click', cancelShutdown);

  $('addDbConnectionBtn').addEventListener('click', () =>
    openDbConnectionModal()
  );
  $('dbBackBtn').addEventListener('click', goHome);
  $('dbRefreshDatabasesBtn').addEventListener('click', () => {
    if (state.dbConnectionId) {
      loadDbDatabases(state.dbConnectionId, { force: true });
    }
  });
  $('dbTestBtn').addEventListener('click', testCurrentDbConnection);
  $('dbSyncBtn').addEventListener('click', syncCurrentDbAccounts);
  $('addDbAccountBtn').addEventListener('click', () => openDbAccountModal());
  $('emptyAddDbAccountBtn').addEventListener('click', () =>
    openDbAccountModal()
  );
  $('homeAddProjectBtn').addEventListener('click', () => openProjectModal());
  $('backupBtn').addEventListener('click', backupConfig);
  $('restoreBtn').addEventListener('click', restoreConfig);
  $('addProjectBtn').addEventListener('click', () => openProjectModal());
  $('addServiceBtn').addEventListener('click', () => openServiceModal());
  $('emptyActionBtn').addEventListener('click', () => emptyAction());
  $('runAllBtn').addEventListener('click', runAll);
  $('stopAllBtn').addEventListener('click', stopAll);

  $('clearLogBtn').addEventListener('click', async () => {
    if (!state.serviceId) {
      toast('Pilih service terlebih dahulu.', 'error');
      return;
    }
    await bridge.clearLogs(state.serviceId);
    state.logs[state.serviceId] = '';
    renderLogContent();
  });

  $('cmdStopBtn').addEventListener('click', stopLinuxCommand);
  $('cmdClearBtn').addEventListener('click', clearCommandOutput);
  $('cmdRunCustomBtn').addEventListener('click', runCustomCommand);
  $('addCommandBtn').addEventListener('click', () => openCommandModal());
  $('emptyAddCommandBtn').addEventListener('click', () => openCommandModal());
  $('cmdInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runCustomCommand();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest || !e.target.closest('.project-swipe')) {
      closeAllSwipes();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Dialog konfirmasi di atas modal menangani Escape sendiri.
    if (document.querySelector('.modal-confirm')) return;
    closeModal();
  });
}

let serverTimer = null;

function tampilkanHost(url) {
  return String(url || '')
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
}

/**
 * Indikator koneksi backend di sidebar.
 *
 * URL mengikuti mode aplikasi (lihat electron/server-config.cjs):
 * development -> URL lokal, build production -> URL API.
 */
async function refreshServerStatus() {
  const kotak = $('serverStatus');
  const dot = $('serverDot');
  const label = $('serverLabel');
  const host = $('serverHost');
  const badge = $('serverBadge');
  if (!kotak || !dot || !label || !host || !badge) return;

  try {
    const hasil = await bridge.checkServer();

    host.textContent = tampilkanHost(hasil.url);
    host.title = hasil.url;

    // Badge hanya informatif untuk mode non-production; build production
    // tidak menampilkan badge apa pun.
    const tampilBadge = hasil.mode !== 'production';
    badge.hidden = !tampilBadge;
    if (tampilBadge) {
      badge.textContent = hasil.mode === 'development' ? 'DEV' : 'CUSTOM';
    }

    if (hasil.ok) {
      dot.className = 'server-dot is-online';
      label.textContent =
        hasil.latencyMs != null
          ? `Terhubung · ${hasil.latencyMs} ms`
          : 'Terhubung';
      kotak.title = `${hasil.url} (${hasil.modeLabel})\nTerhubung — HTTP ${hasil.status}`;
    } else {
      dot.className = 'server-dot is-offline';
      label.textContent = 'Tidak terhubung';
      kotak.title = `${hasil.url} (${hasil.modeLabel})\n${
        hasil.error || `HTTP ${hasil.status}`
      }`;
    }
  } catch (err) {
    dot.className = 'server-dot is-offline';
    label.textContent = 'Tidak terhubung';
    host.textContent = '—';
    kotak.title = err && err.message ? err.message : 'Gagal memeriksa server';
  }
}

async function init() {
  bindStatic();
  populateShutdownSelects();
  state.data = await bridge.getData();

  try {
    state.shutdown = await bridge.shutdownStatus();
  } catch {
    /* abaikan; anggap belum ada jadwal */
  }

  try {
    const version = await bridge.getVersion();
    $('appVersion').textContent = `v${version}`;
  } catch {
    /* abaikan */
  }

  try {
    state.security = await bridge.securityInfo();
  } catch {
    /* abaikan; anggap aman */
  }

  refreshServerStatus();
  if (!serverTimer) {
    serverTimer = setInterval(refreshServerStatus, 15000);
  }

  renderAll();

  bridge.onLog(({ id, text }) => appendLog(id, text));

  bridge.onStatus(({ id, status, pid }) => {
    state.statuses[id] = { status, pid };
    renderProjects();
    renderHeader();
    if (state.view === 'home') {
      renderHome();
    } else {
      renderServices();
      renderLogHeader();
    }
  });

  bridge.onShutdownUpdate((status) => {
    state.shutdown = status || { active: false };
    renderShutdown();
  });

  bridge.onCommandData((text) => appendCommandOutput(text));

  bridge.onCommandStart(({ command }) => {
    commandBuffer = '';
    $('cmdOutput').textContent = `$ ${command}\n\n`;
    $('cmdTitle').textContent = command;
    commandStatus = 'running';
    updateCommandUi();
  });

  bridge.onCommandExit(({ code, signal }) => {
    commandStatus = code === 0 || signal === 'SIGTERM' ? 'stopped' : 'error';
    appendCommandOutput(
      `\n[selesai] ${signal ? `signal ${signal}` : `exit code ${code}`}\n`
    );
    updateCommandUi();
  });

  bridge.onCommandError(({ message }) => {
    commandStatus = 'error';
    appendCommandOutput(`\n[error] ${message}\n`);
    updateCommandUi();
  });

  bridge.onCommandBackgroundExit(() => {
    refreshBackground();
  });

  bridge.onMonitorData((data) => {
    monitorBuffer += data;
    if (monitorBuffer.length > 2000000) {
      monitorBuffer = monitorBuffer.slice(-1500000);
    }
    if (monitorTerm) monitorTerm.write(data);
  });

  bridge.onMonitorExit(({ exitCode, signal }) => {
    monitorRunning = false;
    if (monitorTerm) {
      monitorTerm.write(
        `\r\n\x1b[31m[btop berhenti${
          signal ? ` (signal ${signal})` : ` (exit ${exitCode})`
        }]\x1b[0m\r\n`
      );
    }
    updateMonitorUi();
  });

  bridge
    .monitorReady()
    .then(async (result) => {
      if (result && result.ok) {
        monitorRunning = true;
        monitorError = null;
      } else {
        monitorRunning = false;
        monitorError = (result && result.error) || 'Gagal menjalankan btop.';
      }
      updateMonitorUi();

      // Setelah renderer reload, ambil buffer btop yang sudah berjalan di main.
      if (!monitorBuffer) {
        try {
          const status = await bridge.monitorStatus();
          if (status && status.buffer) monitorBuffer = status.buffer;
          if (monitorTerm && monitorBuffer) monitorTerm.write(monitorBuffer);
          if (monitorTerm && monitorError) {
            monitorTerm.write(
              `\r\n\x1b[31m[${monitorError}]\x1b[0m\r\n`
            );
          }
        } catch {
          /* ignore */
        }
      }
    })
    .catch((err) => {
      monitorRunning = false;
      monitorError = err.message;
      updateMonitorUi();
    });
}

init().catch((err) => {
  console.error(err);
  toast('Gagal memuat aplikasi: ' + err.message, 'error');
});
