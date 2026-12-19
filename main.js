import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const win = getCurrentWindow();
const STORAGE_KEYS = { settings: 'orbit.settings.v1', favorites: 'orbit.favorites.v1', recent: 'orbit.recent.v1' };

const defaultSettings = {
  theme: 'dark', effect: 'acrylic', accent: '#6c8cff', opacity: 82,
  blur: 26, density: 'comfortable', showHidden: false, confirmDelete: true,
  previewOnSelect: true, startAtHome: true
};

const state = {
  homes: null, drives: [], currentPath: '', page: 'home', entries: [],
  history: [], historyIndex: -1, tabs: [], activeTab: 0,
  selection: new Set(), anchorIndex: -1, favorites: loadJSON(STORAGE_KEYS.favorites, []),
  recent: loadJSON(STORAGE_KEYS.recent, []), settings: { ...defaultSettings, ...loadJSON(STORAGE_KEYS.settings, {}) },
  view: 'list', searchQuery: '', searchResults: null, clipboard: null,
  previewOpen: false, splitOpen: false, splitPath: '', splitEntries: [], splitSelection: new Set(), contextEntry: null,
  sort: { key: 'name', direction: 1 }
};

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
function saveJSON(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function formatBytes(bytes) {
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
}
function formatDate(seconds) {
  if (!seconds) return '—';
  return new Date(seconds * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
function basename(path = '') { return path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).at(-1) || path; }
function parentPath(path = '') {
  const clean = path.replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(clean)) return '';
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (idx < 0) return '';
  if (idx === 0) return clean.slice(0, 1);
  if (idx === 2 && clean[1] === ':') return clean.slice(0, 3);
  return clean.slice(0, idx);
}
function joinPath(a, b) { return `${a.replace(/[\\/]+$/, '')}${a.includes('\\') ? '\\' : '/'}${b}`; }
function isImage(ext) { return ['png','jpg','jpeg','gif','webp','bmp','svg','ico','avif'].includes(ext); }
function isVideo(ext) { return ['mp4','webm','m4v','mov','mkv','ogv'].includes(ext); }
function isAudio(ext) { return ['mp3','wav','ogg','m4a','flac','aac'].includes(ext); }
function isText(ext) { return ['txt','md','markdown','json','js','ts','jsx','tsx','css','html','htm','xml','yml','yaml','toml','ini','log','csv','rs','py','java','c','cpp','h','hpp','bat','ps1','sh','sql'].includes(ext); }
function iconFor(entry) {
  if (entry.is_dir) return '▰';
  const ext = entry.extension;
  if (isImage(ext)) return '▧';
  if (isVideo(ext)) return '▷';
  if (isAudio(ext)) return '♫';
  if (ext === 'pdf') return 'P';
  if (['zip','7z','rar','tar','gz'].includes(ext)) return '▤';
  if (['exe','msi','appx'].includes(ext)) return '◇';
  if (['doc','docx','odt','rtf'].includes(ext)) return 'W';
  if (['xls','xlsx','csv'].includes(ext)) return '▦';
  if (['ppt','pptx'].includes(ext)) return '▱';
  if (['html','htm','js','ts','jsx','tsx','css','rs','py'].includes(ext)) return '‹›';
  return '·';
}
function setStatus(message) { $('#status-text').textContent = message; }
function toast(message, type = 'normal') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toast-region').append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, 2800);
}
function persistState() {
  saveJSON(STORAGE_KEYS.favorites, state.favorites);
  saveJSON(STORAGE_KEYS.recent, state.recent.slice(0, 80));
  saveJSON(STORAGE_KEYS.settings, state.settings);
}

async function initialize() {
  let startPath = null;
  bindWindowControls();
  bindUI();
  applySettings();
  try {
    state.homes = await invoke('get_home_locations');
    state.drives = await invoke('get_drives');
    state.tabs = [{ path: '', title: 'Início' }];
    startPath = await invoke('get_start_path').catch(() => null);
  } catch (error) {
    toast(`Não foi possível consultar o sistema: ${error}`, 'error');
  }
  renderSidebar();
  renderDrives();
  if (startPath && startPath !== '.' && startPath !== state.homes?.home) await navigate(startPath);
  else if (state.settings.startAtHome || !state.homes) showHome();
  else await navigate(state.homes.home);
  await applyNativeEffect();
}

function bindWindowControls() {
  $('#minimize-window').addEventListener('click', () => win.minimize());
  $('#maximize-window').addEventListener('click', () => win.toggleMaximize());
  $('#close-window').addEventListener('click', () => win.close());
}

function bindUI() {
  $('#back-btn').addEventListener('click', () => goHistory(-1));
  $('#forward-btn').addEventListener('click', () => goHistory(1));
  $('#up-btn').addEventListener('click', () => { if (state.currentPath) navigate(parentPath(state.currentPath)); });
  $('#refresh-btn').addEventListener('click', refreshCurrent);
  $('#address-input').addEventListener('keydown', e => { if (e.key === 'Enter') commitAddress(); if (e.key === 'Escape') renderAddress(); });
  $('#address-go').addEventListener('click', commitAddress);
  $('#search-input').addEventListener('input', debounce(onSearchInput, 280));
  $('#view-toggle').addEventListener('click', cycleView);
  $('#preview-toggle').addEventListener('click', togglePreview);
  $('#close-preview').addEventListener('click', togglePreview);
  $('#new-folder-btn').addEventListener('click', () => openCreateModal('folder'));
  $('#add-favorite').addEventListener('click', addCurrentFavorite);
  $('#refresh-drives').addEventListener('click', refreshDrives);
  $('#open-settings').addEventListener('click', openSettings);
  $('#more-actions').addEventListener('click', e => { e.stopPropagation(); $('#more-menu').classList.toggle('open'); });
  $('#more-menu').addEventListener('click', onMoreAction);
  $('#file-list').addEventListener('click', onListClick);
  $('#file-list').addEventListener('dblclick', onListDoubleClick);
  $('#file-list').addEventListener('contextmenu', onListContextMenu);
  $('#file-view').addEventListener('contextmenu', onBlankContextMenu);
  $('#home-view').addEventListener('click', onHomeClick);
  $('#quick-access').addEventListener('click', onQuickAccessClick);
  $('#drive-list').addEventListener('click', onDriveClick);
  $('#tabs-row').addEventListener('click', onTabsClick);
  $('#context-menu').addEventListener('click', onContextAction);
  $('#context-menu').addEventListener('contextmenu', e => e.preventDefault());
  $('#split-close').addEventListener('click', () => { state.splitOpen = false; $('#split-pane').classList.add('hidden'); });
  $('#split-up').addEventListener('click', async () => { if (state.splitPath) await loadSplit(parentPath(state.splitPath)); });
  $('#split-copy').addEventListener('click', () => transferFromSplit('copy'));
  $('#split-move').addEventListener('click', () => transferFromSplit('move'));
  $('#split-list').addEventListener('click', onSplitClick);
  $('#split-list').addEventListener('dblclick', onSplitDoubleClick);
  $('#modal-root').addEventListener('click', e => { if (e.target.classList.contains('modal-backdrop')) closeModal(); });
  document.addEventListener('click', e => {
    if (!e.target.closest('.dropdown-wrap')) $('#more-menu').classList.remove('open');
    if (!e.target.closest('.context-menu')) hideContextMenu();
  });
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', hideContextMenu);
}

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

function renderSidebar() {
  const places = state.homes ? [
    ['Desktop', state.homes.desktop, '▣'], ['Downloads', state.homes.downloads, '↓'],
    ['Documentos', state.homes.documents, '▤'], ['Imagens', state.homes.pictures, '▧'],
    ['Vídeos', state.homes.videos, '▷'], ['Músicas', state.homes.music, '♫']
  ] : [];
  $('#quick-access').innerHTML = places.map(([name, path, icon]) => `
    <button class="nav-item quick-item" data-path="${escapeHtml(path)}"><span class="nav-icon">${icon}</span><span>${name}</span></button>
  `).join('') + state.favorites.map(fav => `
    <button class="nav-item quick-item favorite-item" data-path="${escapeHtml(fav.path)}" title="${escapeHtml(fav.path)}"><span class="nav-icon">☆</span><span>${escapeHtml(fav.name)}</span><span class="fav-remove" data-remove-fav="${escapeHtml(fav.path)}">×</span></button>
  `).join('');
  $$('.nav-item[data-nav]').forEach(button => button.addEventListener('click', () => {
    $$('.nav-item[data-nav]').forEach(el => el.classList.toggle('active', el === button));
    const nav = button.dataset.nav;
    if (nav === 'home') showHome();
    if (nav === 'recent') showSpecialPage('recent');
    if (nav === 'favorites') showSpecialPage('favorites');
  }));
}

function renderDrives() {
  if (!state.drives.length) {
    $('#drive-list').innerHTML = '<div class="nav-placeholder">Nenhuma unidade encontrada</div>';
    return;
  }
  $('#drive-list').innerHTML = state.drives.map(drive => {
    const used = Math.max(0, drive.totalSpace - drive.availableSpace);
    const percent = drive.totalSpace ? Math.round(used / drive.totalSpace * 100) : 0;
    return `<button class="drive-nav" data-path="${escapeHtml(drive.path)}">
      <span class="drive-icon">▱</span><span class="drive-label"><b>${escapeHtml(drive.name || drive.path)}</b><small>${formatBytes(drive.availableSpace)} livres</small><i><em style="width:${percent}%"></em></i></span>
    </button>`;
  }).join('');
}
function onQuickAccessClick(event) {
  const remove = event.target.closest('[data-remove-fav]');
  if (remove) {
    event.stopPropagation();
    state.favorites = state.favorites.filter(f => f.path !== remove.dataset.removeFav);
    persistState(); renderSidebar(); return;
  }
  const button = event.target.closest('[data-path]');
  if (button) navigate(button.dataset.path);
}
function onDriveClick(event) { const button = event.target.closest('[data-path]'); if (button) navigate(button.dataset.path); }

async function navigate(path, push = true) {
  if (!path) return;
  setStatus('Abrindo pasta…');
  try {
    const entries = await invoke('list_directory', { path, showHidden: state.settings.showHidden });
    state.currentPath = path;
    state.page = 'folder';
    state.entries = entries;
    state.searchQuery = '';
    state.searchResults = null;
    $('#search-input').value = '';
    state.selection.clear();
    if (push) {
      state.history = state.history.slice(0, state.historyIndex + 1);
      state.history.push(path);
      state.historyIndex = state.history.length - 1;
    }
    const tab = state.tabs[state.activeTab];
    if (tab) { tab.path = path; tab.title = basename(path); }
    else state.tabs.push({ path, title: basename(path) });
    addRecent(path);
    renderAll();
    setStatus('Pronto');
  } catch (error) {
    setStatus('Falha ao abrir');
    toast(String(error), 'error');
  }
}

function addRecent(path) {
  const existing = state.recent.filter(item => item.path !== path);
  state.recent = [{ path, name: basename(path), usedAt: Date.now() }, ...existing].slice(0, 80);
  persistState();
}

function showHome(recordHistory = true) {
  if (recordHistory) {
    state.history = state.history.slice(0, state.historyIndex + 1);
    if (state.history.at(-1) !== 'home') state.history.push('home');
    state.historyIndex = state.history.length - 1;
  }
  state.page = 'home'; state.currentPath = ''; state.entries = []; state.selection.clear();
  if (state.tabs[state.activeTab]) { state.tabs[state.activeTab].path = ''; state.tabs[state.activeTab].title = 'Início'; }
  $('#page-title').textContent = 'Início';
  $('#item-count').textContent = 'Seus arquivos em um só lugar';
  $('#footer-count').textContent = 'Início';
  $('#current-path-label').textContent = 'Início';
  $('#home-view').classList.remove('hidden'); $('#file-view').classList.add('hidden');
  $('#home-view').innerHTML = buildHomeHTML();
  renderAddress(); renderSelection(); renderTabs(); updateNavigationButtons();
  $('#current-path-label').textContent = 'Início';
}

function buildHomeHTML() {
  const folders = state.homes ? [
    ['Área de Trabalho', state.homes.desktop, '▣', 'Atalhos e arquivos da área de trabalho'],
    ['Downloads', state.homes.downloads, '↓', 'Arquivos recebidos da internet'],
    ['Documentos', state.homes.documents, '▤', 'Documentos e projetos'],
    ['Imagens', state.homes.pictures, '▧', 'Fotos e imagens'],
    ['Vídeos', state.homes.videos, '▷', 'Vídeos e gravações'],
    ['Músicas', state.homes.music, '♫', 'Sua biblioteca de áudio']
  ] : [];
  const drives = state.drives.map(drive => {
    const used = Math.max(0, drive.totalSpace - drive.availableSpace);
    const percent = drive.totalSpace ? Math.round(used / drive.totalSpace * 100) : 0;
    return `<button class="drive-card" data-open-path="${escapeHtml(drive.path)}"><div class="drive-card-top"><span class="drive-card-icon">▱</span><span class="drive-card-arrow">↗</span></div><b>${escapeHtml(drive.name || drive.path)}</b><small>${escapeHtml(drive.path)} · ${escapeHtml(drive.fileSystem)}</small><div class="storage-track"><i style="width:${percent}%"></i></div><div class="storage-info"><span>${formatBytes(used)} usados</span><span>${formatBytes(drive.availableSpace)} livres</span></div></button>`;
  }).join('');
  const recent = state.recent.slice(0, 5).map(item => `<button class="recent-line" data-open-path="${escapeHtml(item.path)}"><span class="recent-symbol">◷</span><span><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.path)}</small></span><time>${new Date(item.usedAt).toLocaleDateString('pt-BR')}</time></button>`).join('');
  return `<div class="welcome-row"><div><div class="eyebrow">SEU ESPAÇO DE TRABALHO</div><h2>Bem-vindo ao Orbit.</h2><p>Seus arquivos, do seu jeito.</p></div><div class="welcome-orbit"><span></span><i></i></div></div>
    <section class="home-section"><div class="home-section-heading"><div><h3>Pastas frequentes</h3><p>Acesso rápido aos seus diretórios pessoais</p></div></div><div class="folder-cards">${folders.map(([name, path, icon, desc]) => `<button class="folder-card" data-open-path="${escapeHtml(path)}"><span class="folder-card-icon">${icon}</span><b>${name}</b><small>${desc}</small></button>`).join('')}</div></section>
    <section class="home-section"><div class="home-section-heading"><div><h3>Unidades e dispositivos</h3><p>Armazenamento conectado ao computador</p></div><button class="text-action" id="home-refresh-drives">Atualizar unidades ↻</button></div><div class="drive-cards">${drives || '<div class="empty-inline">Nenhuma unidade encontrada.</div>'}</div></section>
    <section class="home-section recent-section"><div class="home-section-heading"><div><h3>Acessados recentemente</h3><p>Continue de onde você parou</p></div><button class="text-action" data-open-special="recent">Ver tudo →</button></div><div class="recent-list">${recent || '<div class="empty-inline">Seus diretórios visitados aparecerão aqui.</div>'}</div></section>`;
}
function onHomeClick(event) {
  const refresh = event.target.closest('#home-refresh-drives');
  if (refresh) { refreshDrives(); return; }
  const special = event.target.closest('[data-open-special]');
  if (special) { showSpecialPage(special.dataset.openSpecial); return; }
  const path = event.target.closest('[data-open-path]');
  if (path) navigate(path.dataset.openPath);
}

function showSpecialPage(page) {
  state.page = page; state.currentPath = ''; state.selection.clear();
  const items = page === 'favorites' ? state.favorites : state.recent;
  const title = page === 'favorites' ? 'Favoritos' : 'Recentes';
  $('#page-title').textContent = title;
  $('#empty-state').classList.add('hidden');
  $('#item-count').textContent = `${items.length} ${items.length === 1 ? 'local' : 'locais'}`;
  $('#home-view').classList.add('hidden'); $('#file-view').classList.remove('hidden');
  $('#file-list').className = 'file-list';
  $('#file-list').innerHTML = items.length ? items.map((item, index) => `<div class="file-row special-row" data-special-path="${escapeHtml(item.path)}" data-index="${index}"><div class="name-cell"><span class="file-icon">${page === 'favorites' ? '☆' : '◷'}</span><span class="file-name-group"><b>${escapeHtml(item.name || basename(item.path))}</b><small>${escapeHtml(item.path)}</small></span></div><span class="file-meta">${page === 'recent' && item.usedAt ? new Date(item.usedAt).toLocaleString('pt-BR') : 'Local fixado'}</span></div>`).join('') : `<div class="empty-state"><div class="empty-icon">${page === 'favorites' ? '☆' : '◷'}</div><h3>${page === 'favorites' ? 'Nenhum favorito ainda' : 'Sem histórico recente'}</h3><p>${page === 'favorites' ? 'Fixe pastas importantes para acessá-las rapidamente.' : 'As pastas que você abrir aparecerão aqui.'}</p></div>`;
  renderAddress(); renderTabs(); renderSelection(); updateNavigationButtons();
}

function renderAll() {
  if (state.page === 'home') { showHome(); return; }
  if (state.page === 'favorites' || state.page === 'recent') { showSpecialPage(state.page); return; }
  $('#home-view').classList.add('hidden'); $('#file-view').classList.remove('hidden');
  $('#page-title').textContent = basename(state.currentPath) || state.currentPath;
  const entries = state.searchResults ?? state.entries;
  $('#item-count').textContent = `${entries.length} ${entries.length === 1 ? 'item' : 'itens'}`;
  $('#file-list').className = `file-list view-${state.view} density-${state.settings.density}`;
  const header = state.view === 'grid' ? '' : '<div class="file-header"><span>Nome</span><span>Tipo</span><span>Tamanho</span><span>Modificado</span><span></span></div>';
  $('#file-list').innerHTML = header + entries.map((entry, index) => renderFileRow(entry, index)).join('');
  $('#empty-state').classList.toggle('hidden', entries.length > 0);
  renderAddress(); renderTabs(); renderSelection(); updateNavigationButtons();
  $('#current-path-label').textContent = state.currentPath;
  $('#footer-count').textContent = `${entries.length} itens`;
}

function renderFileRow(entry, index) {
  const selected = state.selection.has(entry.path);
  const type = entry.is_dir ? 'Pasta de arquivos' : (entry.extension ? `${entry.extension.toUpperCase()} · Arquivo` : 'Arquivo');
  return `<div class="file-row ${selected ? 'selected' : ''}" data-path="${escapeHtml(entry.path)}" data-index="${index}" tabindex="0">
    <div class="name-cell"><span class="file-icon ${entry.is_dir ? 'folder' : ''}">${iconFor(entry)}</span><span class="file-name-group"><b>${escapeHtml(entry.name)}</b>${entry.hidden ? '<small>Oculto</small>' : ''}</span></div>
    <span class="file-meta type-cell">${escapeHtml(type)}</span><span class="file-meta size-cell">${entry.is_dir ? '—' : formatBytes(entry.size)}</span><span class="file-meta date-cell">${formatDate(entry.modified)}</span>
    <button class="row-more" title="Mais opções" data-row-menu="${escapeHtml(entry.path)}">•••</button>
  </div>`;
}

function renderAddress() {
  const input = $('#address-input');
  const breadcrumbs = $('#breadcrumbs');
  if (!state.currentPath) {
    breadcrumbs.innerHTML = `<button class="crumb" data-crumb="home">${state.page === 'home' ? 'Início' : state.page === 'recent' ? 'Recentes' : 'Favoritos'}</button>`;
    input.value = '';
    return;
  }
  input.value = '';
  const parts = state.currentPath.split(/[\\/]/).filter(Boolean);
  let accumulated = state.currentPath.startsWith('\\\\') ? '\\\\' : (state.currentPath.match(/^[A-Za-z]:/)?.[0] || '');
  let crumbs = [];
  if (accumulated) crumbs.push({ name: accumulated, path: accumulated + (accumulated.endsWith(':') ? '\\' : '') });
  parts.forEach((part, i) => {
    if (accumulated && (accumulated.endsWith('\\') || accumulated.endsWith('/'))) accumulated += part;
    else accumulated = accumulated ? joinPath(accumulated, part) : part;
    crumbs.push({ name: part, path: accumulated });
  });
  breadcrumbs.innerHTML = crumbs.map((crumb, i) => `<button class="crumb ${i === crumbs.length - 1 ? 'current' : ''}" data-crumb-path="${escapeHtml(crumb.path)}">${escapeHtml(crumb.name)}</button>${i < crumbs.length - 1 ? '<span class="crumb-sep">›</span>' : ''}`).join('');
  breadcrumbs.onclick = e => { const btn = e.target.closest('[data-crumb-path]'); if (btn) navigate(btn.dataset.crumbPath); };
}
function renderTabs() {
  $('#tabs-row').innerHTML = state.tabs.map((tab, index) => `<button class="tab ${index === state.activeTab ? 'active' : ''}" data-tab-index="${index}"><span class="tab-icon">▱</span><span>${escapeHtml(tab.title || 'Nova aba')}</span><i data-close-tab="${index}">×</i></button>`).join('') + '<button class="new-tab" id="new-tab" title="Nova aba (Ctrl+T)">＋</button>';
  $('#new-tab').addEventListener('click', newTab);
}
function onTabsClick(event) {
  const close = event.target.closest('[data-close-tab]');
  if (close) {
    event.stopPropagation(); const index = Number(close.dataset.closeTab);
    if (state.tabs.length === 1) { state.tabs[0] = { path: state.homes?.home || '', title: 'Início' }; state.activeTab = 0; showHome(); }
    else { state.tabs.splice(index, 1); if (state.activeTab >= state.tabs.length) state.activeTab = state.tabs.length - 1; const tab = state.tabs[state.activeTab]; tab?.path ? navigate(tab.path, false) : showHome(); }
    renderTabs(); return;
  }
  const tab = event.target.closest('[data-tab-index]');
  if (tab) { state.activeTab = Number(tab.dataset.tabIndex); const item = state.tabs[state.activeTab]; item?.path ? navigate(item.path, false) : showHome(); }
}
function newTab() {
  state.tabs.push({ path: state.currentPath || state.homes?.home || '', title: state.currentPath ? basename(state.currentPath) : 'Início' });
  state.activeTab = state.tabs.length - 1;
  const path = state.tabs[state.activeTab].path;
  path ? navigate(path, false) : showHome();
}
function updateNavigationButtons() {
  $('#back-btn').disabled = state.historyIndex <= 0;
  $('#forward-btn').disabled = state.historyIndex >= state.history.length - 1;
  $('#up-btn').disabled = !state.currentPath || !parentPath(state.currentPath);
}
async function goHistory(delta) {
  const next = state.historyIndex + delta;
  if (next < 0 || next >= state.history.length) return;
  state.historyIndex = next;
  const destination = state.history[next];
  if (destination === 'home') showHome(false);
  else await navigate(destination, false);
}
async function refreshCurrent() {
  if (state.page === 'folder' && state.currentPath) await navigate(state.currentPath, false);
  else if (state.page === 'home') { await refreshDrives(); showHome(); }
  else showSpecialPage(state.page);
}
async function refreshDrives() {
  try { state.drives = await invoke('get_drives'); renderDrives(); if (state.page === 'home') showHome(); toast('Unidades atualizadas'); }
  catch (error) { toast(String(error), 'error'); }
}
async function commitAddress() {
  const value = $('#address-input').value.trim();
  if (!value) return;
  await navigate(value);
}

function onListClick(event) {
  const menuButton = event.target.closest('[data-row-menu]');
  if (menuButton) {
    const entry = findEntry(menuButton.dataset.rowMenu);
    showContextMenu(event, entry);
    return;
  }
  const row = event.target.closest('[data-path]');
  if (!row) return;
  const path = row.dataset.path;
  const entries = state.searchResults ?? state.entries;
  const index = Number(row.dataset.index);
  if (event.ctrlKey || event.metaKey) {
    state.selection.has(path) ? state.selection.delete(path) : state.selection.add(path);
    state.anchorIndex = index;
  } else if (event.shiftKey && state.anchorIndex >= 0) {
    const start = Math.min(state.anchorIndex, index), end = Math.max(state.anchorIndex, index);
    state.selection.clear(); entries.slice(start, end + 1).forEach(item => state.selection.add(item.path));
  } else {
    state.selection.clear(); state.selection.add(path); state.anchorIndex = index;
  }
  renderSelection();
  const entry = findEntry(path);
  if (entry && !entry.is_dir && state.settings.previewOnSelect) showPreview(entry);
  else if (entry?.is_dir) clearPreview();
  $$('.file-row', $('#file-list')).forEach(el => el.classList.toggle('selected', state.selection.has(el.dataset.path)));
}
async function onListDoubleClick(event) {
  const specialRow = event.target.closest('[data-special-path]');
  if (specialRow) {
    const path = specialRow.dataset.specialPath;
    try { await invoke('list_directory', { path, showHidden: state.settings.showHidden }); await navigate(path); }
    catch { await invoke('open_path', { path }).catch(error => toast(String(error), 'error')); }
    return;
  }
  const row = event.target.closest('[data-path]');
  if (!row) return;
  const path = row.dataset.path;
  const entry = findEntry(path);
  if (entry?.is_dir) await navigate(path);
  else if (entry) {
    const ext = entry.extension;
    if ((isImage(ext) || isVideo(ext) || isAudio(ext) || isText(ext) || ext === 'pdf') && state.previewOpen) await showPreview(entry);
    else await invoke('open_path', { path }).catch(error => toast(String(error), 'error'));
  }
}
function findEntry(path) { return (state.searchResults ?? state.entries).find(entry => entry.path === path) || null; }
function onListContextMenu(event) {
  const row = event.target.closest('[data-path]');
  if (!row) return;
  event.preventDefault();
  const entry = findEntry(row.dataset.path);
  if (!state.selection.has(row.dataset.path)) { state.selection.clear(); state.selection.add(row.dataset.path); renderAll(); }
  showContextMenu(event, entry);
}
function onBlankContextMenu(event) {
  if (event.target.closest('.file-row')) return;
  event.preventDefault(); showContextMenu(event, null);
}
function renderSelection() {
  const count = state.selection.size;
  $('#selected-count').textContent = count ? `${count} selecionado${count > 1 ? 's' : ''}` : 'Nenhum item selecionado';
}

function hideContextMenu() { $('#context-menu').classList.add('hidden'); }
function showContextMenu(event, entry) {
  event.preventDefault();
  state.contextEntry = entry;
  const hasSelection = state.selection.size > 0;
  const isZip = entry?.extension === 'zip';
  const menuItems = entry ? [
    ['open', entry.is_dir ? 'Abrir' : 'Abrir arquivo'], ['preview', 'Pré-visualizar'], 'sep',
    ['copy', 'Copiar', 'Ctrl+C'], ['cut', 'Recortar', 'Ctrl+X'], ['rename', 'Renomear', 'F2'],
    ['favorite', state.favorites.some(f => f.path === entry.path) ? 'Remover dos favoritos' : 'Adicionar aos favoritos'],
    ['zip', 'Compactar em ZIP'], ...(isZip ? [['extract', 'Extrair aqui']] : []), 'sep',
    ['reveal', 'Mostrar no Explorador'], ['properties', 'Propriedades'], ['delete', 'Mover para Lixeira', 'Del'], ['delete-permanent', 'Excluir permanentemente', 'Shift+Del']
  ] : [
    ['new-folder', 'Nova pasta'], ['new-file', 'Novo arquivo'], 'sep',
    ['paste', `Colar${state.clipboard ? ` (${state.clipboard.paths.length})` : ''}`, 'Ctrl+V'], ['refresh', 'Atualizar', 'F5'],
    ['split', 'Abrir segundo painel']
  ];
  const menu = $('#context-menu');
  menu.innerHTML = menuItems.map(item => item === 'sep' ? '<div class="menu-separator"></div>' : `<button data-context-action="${item[0]}"><span>${escapeHtml(item[1])}</span><small>${item[2] || ''}</small></button>`).join('');
  menu.classList.remove('hidden');
  const x = Math.min(event.clientX, window.innerWidth - 238), y = Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 14);
  menu.style.left = `${Math.max(8, x)}px`; menu.style.top = `${Math.max(8, y)}px`;
}
async function onContextAction(event) {
  const button = event.target.closest('[data-context-action]');
  if (!button) return;
  const action = button.dataset.contextAction;
  hideContextMenu();
  const entry = state.contextEntry;
  const paths = entry && !state.selection.has(entry.path) ? [entry.path] : [...state.selection];
  try {
    if (action === 'open' && entry) entry.is_dir ? await navigate(entry.path) : await invoke('open_path', { path: entry.path });
    if (action === 'preview' && entry) await showPreview(entry);
    if (action === 'copy' || action === 'cut') { state.clipboard = { paths, operation: action }; toast(`${paths.length} item(ns) ${action === 'copy' ? 'copiado(s)' : 'recortado(s)'}`); }
    if (action === 'rename' && entry) openRenameModal(entry);
    if (action === 'favorite' && entry) toggleFavorite(entry.path, entry.name);
    if (action === 'zip') await compressSelection(paths);
    if (action === 'extract' && entry) await extractZip(entry.path);
    if (action === 'reveal' && entry) await invoke('reveal_in_explorer', { path: entry.path });
    if (action === 'properties' && entry) showProperties(entry);
    if (action === 'delete') await deleteSelection(paths, false);
    if (action === 'delete-permanent') await deleteSelection(paths, true);
    if (action === 'new-folder') openCreateModal('folder');
    if (action === 'new-file') openCreateModal('file');
    if (action === 'paste') await pasteClipboard();
    if (action === 'refresh') await refreshCurrent();
    if (action === 'split') await openSplitPane();
  } catch (error) { toast(String(error), 'error'); }
}

function onMoreAction(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  $('#more-menu').classList.remove('open');
  const action = button.dataset.action;
  if (action === 'new-file') openCreateModal('file');
  if (action === 'split') openSplitPane();
  if (action === 'show-hidden') {
    state.settings.showHidden = !state.settings.showHidden; persistState();
    button.textContent = state.settings.showHidden ? 'Ocultar arquivos ocultos' : 'Mostrar arquivos ocultos';
    refreshCurrent();
  }
  if (action === 'zip') compressSelection([...state.selection]);
  if (action === 'extract') {
    const zip = [...state.selection].map(findEntry).find(e => e?.extension === 'zip');
    if (zip) extractZip(zip.path); else toast('Selecione um arquivo ZIP primeiro.');
  }
}

function toggleFavorite(path, name) {
  const exists = state.favorites.some(f => f.path === path);
  state.favorites = exists ? state.favorites.filter(f => f.path !== path) : [{ path, name }, ...state.favorites];
  persistState(); renderSidebar();
  toast(exists ? 'Removido dos favoritos' : 'Adicionado aos favoritos');
}
function addCurrentFavorite() {
  if (!state.currentPath) { toast('Abra uma pasta antes de favoritar.'); return; }
  toggleFavorite(state.currentPath, basename(state.currentPath));
}
async function pasteClipboard() {
  if (!state.clipboard || !state.currentPath) return;
  const clip = state.clipboard;
  const count = clip.operation === 'copy'
    ? await invoke('copy_items', { paths: clip.paths, destination: state.currentPath })
    : await invoke('move_items', { paths: clip.paths, destination: state.currentPath });
  if (clip.operation === 'cut') state.clipboard = null;
  await refreshCurrent(); toast(`${count} item(ns) ${clip.operation === 'copy' ? 'copiado(s)' : 'movido(s)'} com sucesso.`, 'success');
}
async function deleteSelection(paths, permanent) {
  if (!paths.length) return;
  const confirmed = !state.settings.confirmDelete || await confirmModal(permanent ? 'Excluir permanentemente?' : 'Mover para a Lixeira?', permanent
    ? `Isso excluirá ${paths.length} item(ns) sem possibilidade fácil de recuperação.`
    : `${paths.length} item(ns) serão enviados para a Lixeira do Windows.`);
  if (!confirmed) return;
  const count = await invoke('delete_items', { paths, permanent });
  state.selection.clear();
  await refreshCurrent(); clearPreview();
  toast(`${count} item(ns) ${permanent ? 'excluído(s)' : 'movido(s) para a Lixeira'}.`, 'success');
}

async function compressSelection(paths) {
  if (!paths.length) { toast('Selecione os arquivos que deseja compactar.'); return; }
  const name = await inputModal('Criar arquivo ZIP', 'Nome do arquivo', 'arquivo.zip', 'Compactar');
  if (!name) return;
  const filename = name.toLowerCase().endsWith('.zip') ? name : `${name}.zip`;
  const output = joinPath(state.currentPath, filename);
  const result = await invoke('zip_items', { paths, destination: output });
  await refreshCurrent(); toast(`Arquivo criado: ${basename(result)}`, 'success');
}
async function extractZip(path) {
  const folderName = basename(path).replace(/\.zip$/i, '') || 'Extraído';
  const destination = joinPath(state.currentPath || parentPath(path), folderName);
  const ok = await confirmModal('Extrair arquivo ZIP', `O conteúdo será extraído para:\n${destination}`);
  if (!ok) return;
  const count = await invoke('unzip_archive', { archivePath: path, destination });
  await refreshCurrent(); toast(`${count} item(ns) extraído(s).`, 'success');
}

function openModal(html, focusSelector = 'input') {
  $('#modal-root').innerHTML = `<div class="modal-backdrop"><div class="modal-card">${html}</div></div>`;
  const focus = $(focusSelector, $('#modal-root'));
  if (focus) setTimeout(() => focus.focus(), 20);
}
function closeModal() { $('#modal-root').innerHTML = ''; }
function openCreateModal(kind) {
  if (!state.currentPath) { toast('Abra uma pasta primeiro.'); return; }
  const title = kind === 'folder' ? 'Criar nova pasta' : 'Criar novo arquivo';
  openModal(`<div class="modal-kicker">ORGANIZAÇÃO</div><h2>${title}</h2><p>O item será criado em <b>${escapeHtml(state.currentPath)}</b>.</p><form id="create-form"><label>Nome<input id="modal-name" placeholder="${kind === 'folder' ? 'Nova pasta' : 'novo-arquivo.txt'}" required maxlength="180" /></label><div class="modal-actions"><button type="button" class="secondary-btn" data-modal-cancel>Cancelar</button><button class="primary-btn" type="submit">Criar</button></div></form>`);
  $('#create-form').addEventListener('submit', async event => {
    event.preventDefault();
    try { await invoke('create_item', { parent: state.currentPath, name: $('#modal-name').value, kind }); closeModal(); await refreshCurrent(); toast(kind === 'folder' ? 'Pasta criada.' : 'Arquivo criado.', 'success'); }
    catch (error) { toast(String(error), 'error'); }
  });
  $('[data-modal-cancel]').addEventListener('click', closeModal);
}
function openRenameModal(entry) {
  openModal(`<div class="modal-kicker">ORGANIZAÇÃO</div><h2>Renomear item</h2><p>Escolha um novo nome para <b>${escapeHtml(entry.name)}</b>.</p><form id="rename-form"><label>Novo nome<input id="modal-name" value="${escapeHtml(entry.name)}" required maxlength="180" /></label><div class="modal-actions"><button type="button" class="secondary-btn" data-modal-cancel>Cancelar</button><button class="primary-btn" type="submit">Salvar</button></div></form>`);
  $('#rename-form').addEventListener('submit', async event => {
    event.preventDefault();
    try { await invoke('rename_item', { path: entry.path, newName: $('#modal-name').value }); closeModal(); await refreshCurrent(); toast('Item renomeado.', 'success'); }
    catch (error) { toast(String(error), 'error'); }
  });
  $('[data-modal-cancel]').addEventListener('click', closeModal);
}
function confirmModal(title, message) {
  return new Promise(resolve => {
    openModal(`<div class="modal-kicker">CONFIRMAÇÃO</div><h2>${escapeHtml(title)}</h2><p class="confirm-message">${escapeHtml(message).replace(/\n/g, '<br>')}</p><div class="modal-actions"><button type="button" class="secondary-btn" id="confirm-no">Cancelar</button><button type="button" class="primary-btn" id="confirm-yes">Confirmar</button></div>`, 'button');
    $('#confirm-no').addEventListener('click', () => { closeModal(); resolve(false); });
    $('#confirm-yes').addEventListener('click', () => { closeModal(); resolve(true); });
  });
}
function inputModal(title, label, placeholder, action) {
  return new Promise(resolve => {
    openModal(`<div class="modal-kicker">ARQUIVO</div><h2>${escapeHtml(title)}</h2><form id="input-form"><label>${escapeHtml(label)}<input id="modal-name" placeholder="${escapeHtml(placeholder)}" required maxlength="180" /></label><div class="modal-actions"><button type="button" class="secondary-btn" id="input-cancel">Cancelar</button><button class="primary-btn" type="submit">${escapeHtml(action)}</button></div></form>`);
    $('#input-cancel').addEventListener('click', () => { closeModal(); resolve(null); });
    $('#input-form').addEventListener('submit', event => { event.preventDefault(); const value = $('#modal-name').value.trim(); closeModal(); resolve(value || null); });
  });
}
function showProperties(entry) {
  openModal(`<div class="modal-kicker">DETALHES DO ITEM</div><h2>${escapeHtml(entry.name)}</h2><div class="properties-list"><div><small>Tipo</small><b>${entry.is_dir ? 'Pasta' : escapeHtml(entry.extension.toUpperCase() || 'Arquivo')}</b></div><div><small>Tamanho</small><b>${entry.is_dir ? 'Calculado sob demanda' : formatBytes(entry.size)}</b></div><div><small>Modificado</small><b>${formatDate(entry.modified)}</b></div><div><small>Atributos</small><b>${entry.readonly ? 'Somente leitura' : 'Leitura e gravação'}${entry.hidden ? ' · Oculto' : ''}</b></div><div class="property-path"><small>Local</small><b>${escapeHtml(entry.path)}</b></div></div><div class="modal-actions"><button class="primary-btn" id="properties-close">Fechar</button></div>`, 'button');
  $('#properties-close').addEventListener('click', closeModal);
}

async function showPreview(entry) {
  state.previewOpen = true; $('#preview-pane').classList.remove('hidden'); $('#preview-toggle').classList.add('active');
  const area = $('#preview-content');
  area.innerHTML = `<div class="preview-loading">Carregando prévia…</div>`;
  const ext = entry.extension;
  let preview = '';
  try {
    if (entry.is_dir) {
      preview = `<div class="preview-file-icon folder-preview">▰</div><h3>${escapeHtml(entry.name)}</h3><p>Pasta</p>`;
    } else if (isImage(ext)) {
      preview = `<img class="image-preview" src="${convertFileSrc(entry.path)}" alt="${escapeHtml(entry.name)}" />`;
    } else if (isVideo(ext)) {
      preview = `<video class="media-preview" src="${convertFileSrc(entry.path)}" controls></video>`;
    } else if (isAudio(ext)) {
      preview = `<div class="media-art">♫</div><audio class="audio-preview" src="${convertFileSrc(entry.path)}" controls></audio>`;
    } else if (ext === 'pdf') {
      preview = `<iframe class="pdf-preview" src="${convertFileSrc(entry.path)}#toolbar=0" title="${escapeHtml(entry.name)}"></iframe>`;
    } else if (isText(ext)) {
      const text = await invoke('read_text_preview', { path: entry.path, maxBytes: 240000 });
      preview = `<pre class="text-preview">${escapeHtml(text)}</pre>`;
    } else {
      preview = `<div class="preview-file-icon">${iconFor(entry)}</div><h3>${escapeHtml(entry.name)}</h3><p>Não há pré-visualização para este tipo de arquivo.</p><button class="secondary-btn" id="preview-open-file">Abrir arquivo</button>`;
    }
    area.innerHTML = `<div class="preview-summary"><div class="preview-name">${escapeHtml(entry.name)}</div><div class="preview-subtitle">${entry.is_dir ? 'Pasta' : `${escapeHtml(entry.extension.toUpperCase() || 'Arquivo')} · ${formatBytes(entry.size)}`}</div></div><div class="preview-media">${preview}</div><div class="preview-facts"><div><small>Modificado</small><b>${formatDate(entry.modified)}</b></div><div><small>Local</small><b>${escapeHtml(parentPath(entry.path))}</b></div></div>`;
    $('#preview-open-file')?.addEventListener('click', () => invoke('open_path', { path: entry.path }));
  } catch (error) {
    area.innerHTML = `<div class="preview-empty"><div>!</div><p>${escapeHtml(String(error))}</p></div>`;
  }
}
function clearPreview() {
  $('#preview-content').innerHTML = '<div class="preview-empty"><div>▧</div><p>Selecione um arquivo para ver detalhes e prévia.</p></div>';
}
function togglePreview() {
  state.previewOpen = !state.previewOpen;
  $('#preview-pane').classList.toggle('hidden', !state.previewOpen);
  $('#preview-toggle').classList.toggle('active', state.previewOpen);
}
function cycleView() {
  const options = ['list', 'details', 'grid'];
  state.view = options[(options.indexOf(state.view) + 1) % options.length];
  $('#view-toggle').textContent = state.view === 'grid' ? '▦' : state.view === 'details' ? '☷' : '☰';
  renderAll();
}

async function onSearchInput() {
  const query = $('#search-input').value.trim();
  state.searchQuery = query;
  if (!query) { state.searchResults = null; if (state.page === 'folder') renderAll(); return; }
  if (!state.currentPath) { toast('Abra uma pasta para pesquisar.'); return; }
  setStatus('Pesquisando…');
  try {
    state.searchResults = await invoke('search_files', { path: state.currentPath, query, maxResults: 500, showHidden: state.settings.showHidden });
    renderAll(); setStatus('Pesquisa concluída');
  } catch (error) { toast(String(error), 'error'); setStatus('Erro na pesquisa'); }
}

async function openSplitPane() {
  if (!state.currentPath) { toast('Abra uma pasta primeiro.'); return; }
  state.splitOpen = true;
  $('#split-pane').classList.remove('hidden');
  await loadSplit(state.homes?.home || state.currentPath);
}
async function loadSplit(path) {
  try {
    state.splitPath = path;
    state.splitEntries = await invoke('list_directory', { path, showHidden: state.settings.showHidden });
    $('#split-path').textContent = path;
    state.splitSelection.clear();
    $('#split-list').innerHTML = state.splitEntries.map((entry, index) => `<div class="file-row split-row" data-split-path="${escapeHtml(entry.path)}" data-index="${index}"><div class="name-cell"><span class="file-icon ${entry.is_dir ? 'folder' : ''}">${iconFor(entry)}</span><span class="file-name-group"><b>${escapeHtml(entry.name)}</b></span></div><span class="file-meta">${entry.is_dir ? 'Pasta' : formatBytes(entry.size)}</span></div>`).join('');
  } catch (error) { toast(String(error), 'error'); }
}
function onSplitClick(event) {
  const row = event.target.closest('[data-split-path]');
  if (!row) return;
  if (event.ctrlKey) { state.splitSelection.has(row.dataset.splitPath) ? state.splitSelection.delete(row.dataset.splitPath) : state.splitSelection.add(row.dataset.splitPath); }
  else { state.splitSelection.clear(); state.splitSelection.add(row.dataset.splitPath); }
  $$('.split-row', $('#split-list')).forEach(el => el.classList.toggle('selected', state.splitSelection.has(el.dataset.splitPath)));
}
async function transferFromSplit(mode) {
  if (!state.currentPath || !state.splitSelection.size) { toast('Selecione itens no segundo painel.'); return; }
  const paths = [...state.splitSelection];
  try {
    const count = mode === 'copy'
      ? await invoke('copy_items', { paths, destination: state.currentPath })
      : await invoke('move_items', { paths, destination: state.currentPath });
    await refreshCurrent(); await loadSplit(state.splitPath);
    toast(`${count} item(ns) ${mode === 'copy' ? 'copiado(s)' : 'movido(s)'} para o painel principal.`, 'success');
  } catch (error) { toast(String(error), 'error'); }
}
async function onSplitDoubleClick(event) {
  const row = event.target.closest('[data-split-path]');
  if (!row) return;
  const item = state.splitEntries.find(entry => entry.path === row.dataset.splitPath);
  if (item?.is_dir) loadSplit(item.path); else if (item) invoke('open_path', { path: item.path });
}

function openSettings() {
  const s = state.settings;
  openModal(`<div class="settings-modal"><div class="modal-kicker">PREFERÊNCIAS</div><h2>Personalizar Orbit</h2><p>Deixe o gerenciador com a sua cara.</p>
    <div class="settings-grid">
      <label>Tema<select id="setting-theme"><option value="dark">Escuro</option><option value="light">Claro</option><option value="system">Automático</option></select></label>
      <label>Efeito da janela<select id="setting-effect"><option value="acrylic">Acrylic</option><option value="mica">Mica (Windows 11)</option><option value="solid">Sólido</option></select></label>
      <label>Cor de destaque<div class="color-input-wrap"><input type="color" id="setting-accent" value="${s.accent}" /><span>${escapeHtml(s.accent)}</span></div></label>
      <label>Transparência <output id="opacity-output">${s.opacity}%</output><input type="range" id="setting-opacity" min="35" max="96" value="${s.opacity}" /></label>
      <label>Desfoque <output id="blur-output">${s.blur}px</output><input type="range" id="setting-blur" min="0" max="40" value="${s.blur}" /></label>
      <label>Densidade<select id="setting-density"><option value="comfortable">Confortável</option><option value="compact">Compacta</option></select></label>
    </div>
    <div class="settings-checks"><label><input type="checkbox" id="setting-hidden" ${s.showHidden ? 'checked' : ''}/> Mostrar arquivos ocultos</label><label><input type="checkbox" id="setting-confirm" ${s.confirmDelete ? 'checked' : ''}/> Confirmar exclusões</label><label><input type="checkbox" id="setting-preview" ${s.previewOnSelect ? 'checked' : ''}/> Pré-visualizar ao selecionar</label></div>
    <div class="modal-actions"><button class="secondary-btn" id="settings-reset">Restaurar padrão</button><button class="secondary-btn" id="settings-cancel">Cancelar</button><button class="primary-btn" id="settings-save">Aplicar alterações</button></div></div>`, 'select');
  $('#setting-theme').value = s.theme; $('#setting-effect').value = s.effect; $('#setting-density').value = s.density;
  $('#setting-opacity').addEventListener('input', e => $('#opacity-output').textContent = `${e.target.value}%`);
  $('#setting-blur').addEventListener('input', e => $('#blur-output').textContent = `${e.target.value}px`);
  $('#setting-accent').addEventListener('input', e => e.target.nextElementSibling.textContent = e.target.value);
  $('#settings-cancel').addEventListener('click', closeModal);
  $('#settings-reset').addEventListener('click', () => { state.settings = { ...defaultSettings }; persistState(); closeModal(); applySettings(); refreshCurrent(); applyNativeEffect(); toast('Preferências restauradas.'); });
  $('#settings-save').addEventListener('click', async () => {
    state.settings = {
      theme: $('#setting-theme').value, effect: $('#setting-effect').value, accent: $('#setting-accent').value,
      opacity: Number($('#setting-opacity').value), blur: Number($('#setting-blur').value), density: $('#setting-density').value,
      showHidden: $('#setting-hidden').checked, confirmDelete: $('#setting-confirm').checked,
      previewOnSelect: $('#setting-preview').checked, startAtHome: s.startAtHome
    };
    persistState(); closeModal(); applySettings(); await applyNativeEffect(); await refreshCurrent(); toast('Personalização aplicada.', 'success');
  });
}
function applySettings() {
  const s = state.settings;
  document.documentElement.dataset.theme = s.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : s.theme;
  document.documentElement.dataset.density = s.density;
  document.documentElement.style.setProperty('--accent', s.accent);
  document.documentElement.style.setProperty('--window-opacity', String((s.effect === 'solid' ? 100 : s.opacity) / 100));
  document.documentElement.style.setProperty('--acrylic-blur', `${s.effect === 'solid' ? 0 : s.blur}px`);
  document.documentElement.style.setProperty('--panel-opacity', String(Math.max(.72, s.opacity / 100)));
}
async function applyNativeEffect() {
  const dark = state.settings.theme === 'dark' || (state.settings.theme === 'system' && !matchMedia('(prefers-color-scheme: light)').matches);
  try { await invoke('set_window_effect', { effect: state.settings.effect, dark, alpha: Math.round((state.settings.opacity / 100) * 220) }); }
  catch (error) { console.warn('Efeito nativo indisponível:', error); }
}

function onKeyDown(event) {
  const target = event.target;
  const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
  if (event.key === 'Escape') { closeModal(); hideContextMenu(); $('#more-menu').classList.remove('open'); }
  if (event.ctrlKey && event.key.toLowerCase() === 'l') { event.preventDefault(); $('#address-input').focus(); $('#address-input').value = state.currentPath; }
  if (event.ctrlKey && event.key.toLowerCase() === 't') { event.preventDefault(); newTab(); }
  if (event.ctrlKey && event.key.toLowerCase() === 'w') { event.preventDefault(); if (state.tabs.length > 1) { state.tabs.splice(state.activeTab, 1); state.activeTab = Math.max(0, state.activeTab - 1); const tab = state.tabs[state.activeTab]; tab?.path ? navigate(tab.path, false) : showHome(); } }
  if (event.ctrlKey && event.key.toLowerCase() === 'f') { event.preventDefault(); $('#search-input').focus(); }
  if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); goHistory(-1); }
  if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); goHistory(1); }
  if (event.key === 'F5' && !typing) { event.preventDefault(); refreshCurrent(); }
  if (typing) return;
  if (event.key === 'F2' && state.selection.size === 1) { const entry = findEntry([...state.selection][0]); if (entry) openRenameModal(entry); }
  if (event.key === 'Delete' && state.selection.size) deleteSelection([...state.selection], event.shiftKey);
  if (event.ctrlKey && event.key.toLowerCase() === 'c' && state.selection.size) { state.clipboard = { paths: [...state.selection], operation: 'copy' }; toast('Copiado.'); }
  if (event.ctrlKey && event.key.toLowerCase() === 'x' && state.selection.size) { state.clipboard = { paths: [...state.selection], operation: 'cut' }; toast('Recortado.'); }
  if (event.ctrlKey && event.key.toLowerCase() === 'v') pasteClipboard();
  if (event.key === 'Enter' && state.selection.size === 1) { const entry = findEntry([...state.selection][0]); if (entry) entry.is_dir ? navigate(entry.path) : invoke('open_path', { path: entry.path }); }
}

initialize();
