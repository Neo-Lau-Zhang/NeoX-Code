/**
 * NeoX Code Studio renderer application.
 *
 * Keeps the editor, file explorer, run console, debugger session and floating
 * memory visualizer in sync. All privileged work is delegated to the narrow
 * window.neox bridge exposed by the preload script.
 */

import { translate } from './i18n.js';
import {
  createNeoxState,
  createNeoxEditor,
  applySettingsToState,
  getCursorInfo,
  getBreakpoints,
  setBreakpointsEffect,
  setDebugLineEffect,
  setErrorLineEffect
} from './editor.js';
import { MemoryView } from './memory-view.js';
import { renderMarkdown } from './markdown.js';

const api = window.neox;
const MAX_LOG_CHARS = 500000;

function $(selector, root = document) {
  return root.querySelector(selector);
}

function icon(name, className = 'icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function div(className, text) {
  const node = document.createElement('div');
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function span(className, text) {
  const node = document.createElement('span');
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function basename(filePath) {
  const text = String(filePath || '').replace(/[\\/]+$/, '');
  const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  return index >= 0 ? text.slice(index + 1) : text;
}

function dirname(filePath) {
  const text = String(filePath || '').replace(/[\\/]+$/, '');
  const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  if (index < 0) return '';
  if (index === 0) return text[0];
  if (index === 2 && text[1] === ':') return text.slice(0, 3);
  return text.slice(0, index);
}

function pathKey(filePath) {
  return String(filePath || '').replace(/\//g, '\\').toLowerCase();
}

function defaultLanguage() {
  const nav = (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN';
  return nav.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

function sanitizeSettings(raw = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  let language = value.language;
  if (language !== 'zh-CN' && language !== 'en-US') language = defaultLanguage();
  return {
    language,
    indentSize: clampInt(value.indentSize, 1, 8, 4),
    fontSize: clampInt(value.fontSize, 11, 30, 15),
    wordWrap: value.wordWrap !== false,
    recentFiles: Array.isArray(value.recentFiles)
      ? value.recentFiles.filter((item) => typeof item === 'string').slice(0, 12)
      : [],
    lastDirectory: typeof value.lastDirectory === 'string' ? value.lastDirectory : ''
  };
}

let settings = sanitizeSettings({});
let appInfo = null;
const tabs = [];
let activeTabId = null;
let nextTabId = 1;
let editorView = null;
let editorCallbacks = null;
let memoryView = null;
let samples = [];
let samplesLoaded = false;
const folder = { path: '', entries: [], error: false };
const collapsedFolders = new Set();
let diagnosticsTimer = null;
let currentProblem = null;

let logs = [];
let logChars = 0;
let logTruncated = false;
let consoleTab = 'terminal';
let consoleCollapsed = false;

let memoryVisible = false;
let memoryEmptyKey = 'memory.empty';
let memoryDrag = null;
let memoryPlaced = false;

let building = false;
let vmCounter = 1;
let confirmResolver = null;
let tutorialRequestId = 0;

const VM_ACTIVE_STATUSES = new Set([
  'starting', 'running', 'paused', 'stepping', 'waiting_input', 'stopping'
]);

const vmState = {
  sessionId: null,
  tabId: null,
  mode: 'run',
  status: 'idle',
  steps: 0,
  pointer: null,
  value: null,
  width: 0,
  height: 0,
  pausing: false,
  stepping: false,
  awaitingAck: false,
  lastInput: ''
};

let cursorInfo = { line: 1, column: 1, lines: 1 };

function t(key, params = {}) {
  return translate(settings.language, key, params);
}

function activeTab() {
  return tabs.find((tab) => tab.id === activeTabId) || null;
}

function isVmActive() {
  return VM_ACTIVE_STATUSES.has(vmState.status);
}

function isDebuggingTab(tabId) {
  return vmState.mode === 'debug' && isVmActive() && vmState.tabId === tabId;
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

function toast(message, type = 'info', duration = 4200) {
  const stack = $('#toastStack');
  if (!stack) return;
  while (stack.children.length >= 4) stack.removeChild(stack.firstElementChild);
  const node = div(`toast toast-${type}`);
  node.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const glyph = type === 'error' || type === 'warn' ? 'alert' : type === 'success' ? 'check' : 'sparkles';
  node.innerHTML = icon(glyph, 'icon toast-icon');
  node.appendChild(span('toast-text', message));
  stack.appendChild(node);
  requestAnimationFrame(() => node.classList.add('show'));
  const dismiss = () => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 200);
  };
  const timer = setTimeout(dismiss, duration);
  node.addEventListener('click', () => {
    clearTimeout(timer);
    dismiss();
  });
}

/* ------------------------------------------------------------------ */
/* Modals                                                              */
/* ------------------------------------------------------------------ */

function setModalVisible(node, visible) {
  if (!node) return;
  node.hidden = !visible;
  node.classList.toggle('show', visible);
}

function anyModalOpen() {
  return ['#settingsModal', '#tutorialModal', '#confirmModal'].some((selector) => {
    const node = $(selector);
    return node && !node.hidden;
  });
}

function closeTopModal() {
  const confirm = $('#confirmModal');
  if (confirm && !confirm.hidden) {
    resolveConfirm(false);
    return;
  }
  const tutorial = $('#tutorialModal');
  if (tutorial && !tutorial.hidden) {
    closeModal('tutorialModal');
    return;
  }
  const settingsModal = $('#settingsModal');
  if (settingsModal && !settingsModal.hidden) closeModal('settingsModal');
}

function resolveConfirm(value) {
  if (!confirmResolver) return;
  const resolver = confirmResolver;
  confirmResolver = null;
  setModalVisible($('#confirmModal'), false);
  resolver(value);
}

function showConfirm(message) {
  return new Promise((resolve) => {
    if (confirmResolver || anyModalOpen()) {
      resolve(false);
      return;
    }
    confirmResolver = resolve;
    const box = $('#confirmMessage');
    if (box) box.textContent = message;
    setModalVisible($('#confirmModal'), true);
    setTimeout(() => {
      const cancel = $('#confirmCancel');
      if (cancel) cancel.focus();
    }, 0);
  });
}

function closeModal(id) {
  if (id === 'confirmModal') {
    resolveConfirm(false);
    return;
  }
  const node = document.getElementById(id);
  if (!node) return;
  setModalVisible(node, false);
  if (id === 'tutorialModal') tutorialRequestId++;
}

function openSettings() {
  if (anyModalOpen()) {
    toast(t('toast.cannotNest'), 'warn', 1800);
    return;
  }
  syncSettingsInputs();
  setModalVisible($('#settingsModal'), true);
  setTimeout(() => {
    const select = $('#settingLanguage');
    if (select) select.focus();
  }, 0);
}

function openTutorial() {
  if (anyModalOpen()) {
    toast(t('toast.cannotNest'), 'warn', 1800);
    return;
  }
  setModalVisible($('#tutorialModal'), true);
  loadTutorial();
}

async function loadTutorial() {
  const modal = $('#tutorialModal');
  const box = $('#tutorialContent');
  if (!modal || !box || modal.hidden) return;
  const requestId = ++tutorialRequestId;
  box.textContent = '';
  const loading = div('tutorial-loading');
  loading.innerHTML = icon('loader', 'icon spinner');
  loading.appendChild(span('', t('tutorial.loading')));
  box.appendChild(loading);
  try {
    const res = await api.files.tutorialGet(settings.language);
    if (requestId !== tutorialRequestId) return;
    if (res && res.ok) {
      box.innerHTML = renderMarkdown(res.markdown || '');
      box.scrollTop = 0;
    } else {
      box.textContent = '';
      box.appendChild(div('tutorial-error', t('tutorial.loadError')));
    }
  } catch (err) {
    if (requestId !== tutorialRequestId) return;
    box.textContent = '';
    box.appendChild(div('tutorial-error', t('tutorial.loadError')));
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function syncSettingsInputs() {
  const select = $('#settingLanguage');
  if (select) select.value = settings.language;
  const indent = $('#settingIndent');
  if (indent) indent.value = String(settings.indentSize);
  const font = $('#settingFontSize');
  if (font) font.value = String(settings.fontSize);
  const wrap = $('#settingWrap');
  if (wrap) wrap.checked = settings.wordWrap;
}

async function persistSettings(patch) {
  try {
    const res = await api.settings.set(patch);
    if (res && res.ok && res.settings) {
      settings = sanitizeSettings({ ...settings, ...res.settings });
    }
  } catch (err) {
    console.error('Failed to persist settings', err);
  }
  return settings;
}

async function changeSettings(patch) {
  const previousLanguage = settings.language;
  settings = sanitizeSettings({ ...settings, ...patch });
  applySettings();
  syncSettingsInputs();
  if (settings.language !== previousLanguage) applyLanguage();
  const result = await persistSettings(patch);
  settings = sanitizeSettings(result);
  applySettings();
  syncSettingsInputs();
  if (settings.language !== previousLanguage) applyLanguage();
}

function applySettings() {
  document.documentElement.style.setProperty('--editor-font-size', `${settings.fontSize}px`);
  document.documentElement.lang = settings.language;
  if (editorView) {
    const active = activeTab();
    if (active) {
      active.state = applySettingsToState(active.state, settings);
      editorView.setState(active.state);
      cursorInfo = getCursorInfo(active.state);
    }
    for (const tab of tabs) {
      if (tab === active) continue;
      tab.state = applySettingsToState(tab.state, settings);
    }
  }
  updateToolbar();
  updateStatusBar();
}

function adjustSetting(targetId, delta) {
  const target = document.getElementById(targetId);
  if (!target) return;
  const isIndent = targetId === 'settingIndent';
  const key = isIndent ? 'indentSize' : 'fontSize';
  const min = isIndent ? 1 : 11;
  const max = isIndent ? 8 : 30;
  const next = clampInt(Number(target.value) + delta, min, max, settings[key]);
  target.value = String(next);
  if (next !== settings[key]) changeSettings({ [key]: next });
}

function applyLanguage() {
  document.documentElement.lang = settings.language;
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    node.title = t(node.dataset.i18nTitle);
  }
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  }
  for (const button of document.querySelectorAll('[data-action="setLang"]')) {
    button.classList.toggle('active', button.dataset.lang === settings.language);
  }
  const select = $('#settingLanguage');
  if (select) select.value = settings.language;
  const consoleToggle = $('#consoleToggle');
  if (consoleToggle) consoleToggle.title = t('console.title');
  applyMemoryEmptyText();
  renderTabs();
  updateTitle();
  renderProblems();
  renderRecents();
  renderWorkspace();
  renderSamples();
  updateConsoleTabs();
  updateStdinUi();
  updateToolbar();
  updateStatusBar();
}

/* ------------------------------------------------------------------ */
/* Sidebar: samples, recents and folder tree                           */
/* ------------------------------------------------------------------ */

function localized(value) {
  if (value && typeof value === 'object') {
    return value[settings.language === 'en-US' ? 'en' : 'zh'] || value.zh || value.en || '';
  }
  return String(value ?? '');
}

async function loadSamples() {
  try {
    const res = await api.files.samplesList();
    samples = res && res.ok && Array.isArray(res.samples) ? res.samples : [];
  } catch (err) {
    samples = [];
  }
  samplesLoaded = true;
  renderSamples();
}

function renderSamples() {
  const list = $('#samplesList');
  const count = $('#sampleCount');
  if (!list) return;
  list.textContent = '';
  if (count) count.textContent = samplesLoaded ? String(samples.length) : '';
  const glyphs = ['terminal', 'chip', 'sparkles', 'file', 'package', 'book'];
  samples.forEach((sample, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sample-item';
    button.title = sample.fileName || '';
    const badge = span(`sample-badge badge-${index % 6}`);
    badge.innerHTML = icon(glyphs[index % glyphs.length]);
    const copy = div('sample-copy');
    copy.appendChild(div('sample-title', localized(sample.title)));
    copy.appendChild(div('sample-desc', localized(sample.description)));
    button.appendChild(badge);
    button.appendChild(copy);
    button.addEventListener('click', () => openSample(sample));
    list.appendChild(button);
  });
}

async function openSample(sample) {
  try {
    const exists = await api.files.exists(sample.path);
    if (!exists) {
      toast(t('toast.sampleMissing', { message: sample.fileName || sample.id || '' }), 'error');
      return;
    }
  } catch {
    /* fall through to the read error */
  }
  const ok = await openTabForPath(sample.path, { silent: true });
  if (!ok) {
    toast(t('toast.sampleMissing', { message: sample.fileName || sample.id || '' }), 'error');
  }
}

function renderRecents() {
  const list = $('#recentList');
  if (!list) return;
  list.textContent = '';
  if (!settings.recentFiles.length) {
    list.appendChild(div('recent-empty', t('sidebar.noRecent')));
    return;
  }
  for (const filePath of settings.recentFiles) {
    const row = div('recent-item');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'recent-open';
    open.title = filePath;
    open.innerHTML = icon('file');
    open.appendChild(span('recent-name', basename(filePath)));
    open.appendChild(span('recent-path', dirname(filePath)));
    open.addEventListener('click', () => openRecent(filePath));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'recent-remove';
    remove.title = t('sidebar.recent');
    remove.setAttribute('aria-label', t('sidebar.recent'));
    remove.innerHTML = icon('x');
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      removeRecent(filePath);
    });
    row.appendChild(open);
    row.appendChild(remove);
    list.appendChild(row);
  }
}

async function openRecent(filePath) {
  try {
    const exists = await api.files.exists(filePath);
    if (!exists) {
      await removeRecent(filePath);
      toast(t('toast.recentRemoved', { path: filePath }), 'warn', 5000);
      return;
    }
  } catch {
    /* attempt to open anyway */
  }
  await openTabForPath(filePath, { silent: false });
}

async function removeRecent(filePath) {
  const key = pathKey(filePath);
  const recent = settings.recentFiles.filter((item) => pathKey(item) !== key);
  if (recent.length === settings.recentFiles.length) return;
  settings.recentFiles = recent;
  await persistSettings({ recentFiles: recent });
  renderRecents();
}

async function addRecent(filePath) {
  if (!filePath) return;
  const key = pathKey(filePath);
  const recent = [filePath, ...settings.recentFiles.filter((item) => pathKey(item) !== key)].slice(0, 12);
  settings.recentFiles = recent;
  await persistSettings({ recentFiles: recent });
  renderRecents();
}

function renderWorkspace() {
  const card = $('#workspaceCard');
  const tree = $('#folderTree');
  if (!card || !tree) return;
  card.textContent = '';
  if (!folder.path) {
    card.className = 'workspace-card workspace-empty';
    const glyph = div('workspace-glyph');
    glyph.innerHTML = icon('folder');
    card.appendChild(glyph);
    card.appendChild(div('workspace-title', t('sidebar.noFolderTitle')));
    card.appendChild(div('workspace-desc', t('sidebar.noFolderDesc')));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary-soft btn-small';
    button.dataset.action = 'openFolder';
    button.innerHTML = icon('folder-open');
    button.appendChild(span('', t('sidebar.openFolder')));
    card.appendChild(button);
    tree.hidden = true;
    tree.textContent = '';
    return;
  }
  card.className = 'workspace-card workspace-opened';
  const glyph = div('workspace-glyph');
  glyph.innerHTML = icon('folder-open');
  const text = div('workspace-copy');
  text.appendChild(div('workspace-title', basename(folder.path) || folder.path));
  text.appendChild(div('workspace-desc', folder.path));
  card.appendChild(glyph);
  card.appendChild(text);
  tree.hidden = false;
  tree.textContent = '';
  if (folder.error) {
    tree.appendChild(div('folder-note', t('sidebar.folderError')));
    return;
  }
  if (!folder.entries.length) {
    tree.appendChild(div('folder-note', t('sidebar.emptyFolder')));
    return;
  }
  renderFolderEntries(folder.entries, tree, 0);
}

function renderFolderEntries(entries, container, depth) {
  for (const entry of entries) {
    if (entry.type === 'directory') {
      const children = Array.isArray(entry.children) ? entry.children : [];
      if (!children.length) continue;
      const group = div('tree-group');
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tree-row tree-dir-row';
      row.style.paddingLeft = `${8 + depth * 14}px`;
      const collapsed = collapsedFolders.has(entry.path);
      row.innerHTML = icon(collapsed ? 'chevron-right' : 'chevron-down') + icon('folder');
      row.appendChild(span('tree-label', entry.name));
      row.addEventListener('click', () => {
        if (collapsedFolders.has(entry.path)) collapsedFolders.delete(entry.path);
        else collapsedFolders.add(entry.path);
        renderWorkspace();
      });
      group.appendChild(row);
      if (!collapsed) {
        const nested = div('tree-children');
        renderFolderEntries(children, nested, depth + 1);
        group.appendChild(nested);
      }
      container.appendChild(group);
    } else if (entry.type === 'file') {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tree-row tree-file-row';
      row.style.paddingLeft = `${8 + depth * 14 + 16}px`;
      row.title = entry.path;
      row.innerHTML = icon('file');
      row.appendChild(span('tree-label', entry.name));
      row.addEventListener('click', () => openTabForPath(entry.path, { silent: false }));
      container.appendChild(row);
    }
  }
}

async function refreshFolder() {
  if (!folder.path) {
    renderWorkspace();
    return;
  }
  try {
    const res = await api.files.folderList(folder.path);
    folder.error = !(res && res.ok);
    folder.entries = res && res.ok && Array.isArray(res.entries) ? res.entries : [];
  } catch (err) {
    folder.error = true;
    folder.entries = [];
  }
  renderWorkspace();
}

async function chooseFolder() {
  try {
    const res = await api.dialog.openFolder({ lang: settings.language });
    if (!res || !res.ok || !res.path) return;
    folder.path = res.path;
    folder.entries = [];
    folder.error = false;
    collapsedFolders.clear();
    settings.lastDirectory = res.path;
    await persistSettings({ lastDirectory: res.path });
    await refreshFolder();
    toast(t('toast.folderOpened', { name: basename(res.path) || res.path }), 'success', 3000);
  } catch (err) {
    toast(String(err && err.message ? err.message : err), 'error');
  }
}

function toggleSidebar(forceCollapsed) {
  const app = $('#app');
  if (!app) return;
  const collapse = typeof forceCollapsed === 'boolean'
    ? forceCollapsed
    : !app.classList.contains('sidebar-collapsed');
  app.classList.toggle('sidebar-collapsed', collapse);
  if (!collapse) {
    const button = $('#workspaceCard [data-action="openFolder"]') || $('#sidebar [data-action="openFolder"]');
    if (button) button.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ */
/* Tabs and editor state                                               */
/* ------------------------------------------------------------------ */

function createTab(options = {}) {
  const id = nextTabId++;
  const content = options.content ?? '';
  const tab = {
    id,
    path: options.path || null,
    name: options.name || (options.path ? basename(options.path) : 'untitled.nxc'),
    content,
    savedContent: options.savedContent ?? content,
    unsaved: Boolean(options.unsaved),
    state: null,
    breakpoints: [],
    debugLine: null,
    errorLine: null
  };
  tab.state = createNeoxState(tab.content, settings, editorCallbacks);
  return tab;
}

function renderTabs() {
  const container = $('#tabs');
  if (!container) return;
  container.textContent = '';
  if (!tabs.length) {
    container.appendChild(div('tabs-placeholder', 'NeoX Code Studio'));
    return;
  }
  for (const tab of tabs) {
    const node = div('tab');
    node.dataset.tabId = String(tab.id);
    node.setAttribute('role', 'tab');
    node.setAttribute('aria-selected', tab.id === activeTabId ? 'true' : 'false');
    node.tabIndex = 0;
    node.title = tab.path || tab.name;
    node.classList.toggle('active', tab.id === activeTabId);
    node.classList.toggle('is-unsaved', tab.unsaved);
    const glyph = span('tab-glyph');
    glyph.innerHTML = icon('file');
    node.appendChild(glyph);
    node.appendChild(span('tab-name', tab.name));
    const dot = span('tab-dirty', '●');
    dot.title = t('tabs.unsaved');
    dot.hidden = !tab.unsaved;
    node.appendChild(dot);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.title = t('tabs.close');
    close.setAttribute('aria-label', t('tabs.close'));
    close.innerHTML = icon('x');
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      requestCloseTab(tab);
    });
    node.appendChild(close);
    node.addEventListener('click', () => activateTab(tab.id, true));
    node.addEventListener('auxclick', (event) => {
      if (event.button === 1) {
        event.preventDefault();
        requestCloseTab(tab);
      }
    });
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activateTab(tab.id, true);
      }
    });
    container.appendChild(node);
  }
  const activeNode = container.querySelector('.tab.active');
  if (activeNode) activeNode.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function updateTitle() {
  const tab = activeTab();
  const label = tab ? `${tab.name}${tab.unsaved ? ' •' : ''}` : 'NeoX Code Studio';
  const node = $('#titleFilename');
  if (node) node.textContent = label;
  document.title = tab ? `${tab.name}${tab.unsaved ? ' •' : ''} — NeoX Code Studio` : 'NeoX Code Studio';
}

function updateWelcome() {
  const hasTabs = tabs.length > 0;
  const welcome = $('#welcome');
  const host = $('#editorHost');
  if (welcome) welcome.hidden = hasTabs;
  if (host) host.classList.toggle('is-hidden', !hasTabs);
  const wrap = $('#editorWrap');
  if (wrap) wrap.classList.toggle('has-tab', hasTabs);
}

function getActiveEditorState() {
  const tab = activeTab();
  if (tab && editorView) tab.state = editorView.state;
  return tab;
}

function activateTab(id, focusEditor = true) {
  const target = tabs.find((tab) => tab.id === id);
  if (!target) return;
  const previous = activeTab();
  if (previous && editorView) previous.state = editorView.state;
  activeTabId = id;
  updateWelcome();
  if (editorView) {
    editorView.setState(target.state);
    target.state = editorView.state;
    editorView.requestMeasure();
    if (focusEditor) editorView.focus();
  }
  cursorInfo = getCursorInfo(target.state);
  renderTabs();
  updateTitle();
  updateStatusBar();
  updateToolbar();
}

function newFile() {
  const tab = createTab();
  tabs.push(tab);
  activateTab(tab.id, true);
  setConsoleTab(consoleTab);
}

async function openTabForPath(filePath, options = {}) {
  const existing = tabs.find((tab) => tab.path && pathKey(tab.path) === pathKey(filePath));
  if (existing) {
    activateTab(existing.id, true);
    return true;
  }
  let res;
  try {
    res = await api.files.read(filePath, settings.language);
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  if (!res || !res.ok) {
    if (!options.silent) toast(t('toast.openFailed', { message: (res && res.error) || filePath }), 'error');
    return false;
  }
  const content = res.content ?? '';
  const tab = createTab({
    path: filePath,
    name: basename(filePath),
    content,
    savedContent: content,
    unsaved: false
  });
  tabs.push(tab);
  activateTab(tab.id, true);
  settings.lastDirectory = dirname(filePath);
  await addRecent(filePath);
  await persistSettings({ lastDirectory: dirname(filePath) });
  if (!options.silent) toast(t('toast.opened', { name: tab.name }), 'success', 2400);
  return true;
}

async function openFileDialog() {
  try {
    const res = await api.dialog.openFile({ lang: settings.language, defaultDir: settings.lastDirectory || '' });
    if (res && res.ok && res.path) await openTabForPath(res.path, { silent: false });
  } catch (err) {
    toast(t('toast.openFailed', { message: String(err && err.message ? err.message : err) }), 'error');
  }
}

async function saveActiveTab() {
  const tab = activeTab();
  if (!tab) return false;
  let filePath = tab.path;
  if (!filePath) {
    try {
      const chosen = await api.dialog.saveSource({
        lang: settings.language,
        defaultName: tab.name || 'untitled.nxc',
        defaultDir: settings.lastDirectory || ''
      });
      if (!chosen || !chosen.ok || !chosen.path) return false;
      filePath = chosen.path;
    } catch (err) {
      toast(t('toast.saveFailed', { message: String(err && err.message ? err.message : err) }), 'error');
      return false;
    }
  }
  let res;
  try {
    res = await api.files.write(filePath, tab.content, settings.language);
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  if (!res || !res.ok) {
    toast(t('toast.saveFailed', { message: (res && res.error) || filePath }), 'error');
    return false;
  }
  tab.path = filePath;
  tab.name = basename(filePath);
  tab.savedContent = tab.content;
  tab.unsaved = false;
  settings.lastDirectory = dirname(filePath);
  await addRecent(filePath);
  await persistSettings({ lastDirectory: dirname(filePath) });
  renderTabs();
  updateTitle();
  updateStatusBar();
  toast(t('toast.saved', { path: filePath }), 'success', 2600);
  return true;
}

async function requestCloseTab(tab) {
  if (!tab || !tabs.includes(tab)) return;
  if (tab.unsaved) {
    const confirmed = await showConfirm(t('tabs.confirmDiscard', { name: tab.name }));
    if (!confirmed) return;
  }
  closeTabNow(tab.id);
}

function closeTabNow(id) {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  const closing = tabs[index];
  const wasActive = closing.id === activeTabId;
  tabs.splice(index, 1);
  if (!wasActive) {
    renderTabs();
    return;
  }
  const next = tabs[index] || tabs[index - 1] || null;
  if (next) {
    activeTabId = null;
    activateTab(next.id, true);
  } else {
    activeTabId = null;
    updateWelcome();
    renderTabs();
    updateTitle();
    updateStatusBar();
    updateToolbar();
  }
}

function handleDocChanged(content, state) {
  const tab = activeTab();
  if (!tab) return;
  tab.content = content;
  tab.state = state;
  tab.unsaved = content !== tab.savedContent;
  if (tab.breakpoints.length) {
    tab.breakpoints = [];
    notifyBreakpoints(tab);
  }
  renderTabs();
  updateTitle();
  updateStatusBar();
  scheduleDiagnostics(tab);
}

function handleCursorUpdate(cursor, state) {
  const tab = activeTab();
  if (!tab) return;
  tab.state = state;
  cursorInfo = cursor;
  updateStatusBar();
}

function handleViewStateSync(state) {
  const tab = activeTab();
  if (tab) tab.state = state;
}

function handleBreakpointsChanged(lines, state) {
  const tab = activeTab();
  if (!tab) return;
  const previous = tab.breakpoints || [];
  tab.state = state;
  tab.breakpoints = Array.isArray(lines) ? [...lines].sort((a, b) => a - b) : [];
  const added = tab.breakpoints.find((line) => !previous.includes(line));
  const removed = previous.find((line) => !tab.breakpoints.includes(line));
  notifyBreakpoints(tab);
  if (added !== undefined) toast(t('toast.bpOn', { line: added }), 'info', 1600);
  else if (removed !== undefined) toast(t('toast.bpOff', { line: removed }), 'info', 1600);
}

function notifyBreakpoints(tab) {
  if (!api || !isDebuggingTab(tab.id)) return;
  api.vm.send({ type: 'breakpoints', sessionId: vmState.sessionId, lines: tab.breakpoints }).catch(() => {});
}

function toggleBreakpointAtCursor() {
  const tab = activeTab();
  if (!tab || !editorView) return;
  const line = cursorInfo.line;
  if (!line) return;
  const next = new Set(getBreakpoints(editorView.state));
  if (next.has(line)) next.delete(line);
  else next.add(line);
  const lines = [...next].sort((a, b) => a - b);
  editorView.dispatch({ effects: setBreakpointsEffect.of(lines) });
  handleBreakpointsChanged(lines, editorView.state);
}

function applyEffectToTab(tabId, effect) {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  if (tab.id === activeTabId && editorView) {
    editorView.dispatch({ effects: [effect] });
    tab.state = editorView.state;
  } else {
    tab.state = tab.state.update({ effects: [effect] }).state;
  }
}

function setDebugLine(tabId, line) {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  tab.debugLine = line == null ? null : line;
  applyEffectToTab(tab.id, setDebugLineEffect.of(line == null ? null : line));
}

function setErrorLine(tabId, line) {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  tab.errorLine = line == null ? null : line;
  applyEffectToTab(tab.id, setErrorLineEffect.of(line == null ? null : line));
}

function clearAllErrorLines() {
  for (const tab of [...tabs]) {
    if (tab.errorLine != null) setErrorLine(tab.id, null);
  }
}

function jumpToLine(line, column = 1, focus = true) {
  if (!editorView) return;
  const doc = editorView.state.doc;
  const lineNumber = clampInt(line, 1, doc.lines, 1);
  const info = doc.line(lineNumber);
  const position = Math.min(info.to, info.from + Math.max(0, column - 1));
  editorView.dispatch({ selection: { anchor: position }, scrollIntoView: true });
  if (focus) editorView.focus();
}

/* ------------------------------------------------------------------ */
/* Compile diagnostics and Problems panel                              */
/* ------------------------------------------------------------------ */

function setProblem(problem) {
  currentProblem = problem || null;
  renderProblems();
}

function renderProblems() {
  const list = $('#problemsList');
  const count = $('#problemCount');
  if (!list) return;
  if (count) {
    count.textContent = currentProblem ? '1' : '0';
    count.classList.toggle('has-problems', Boolean(currentProblem));
  }
  list.textContent = '';
  if (!currentProblem) {
    const empty = div('problems-empty');
    empty.innerHTML = icon('check');
    empty.appendChild(span('', t('console.noProblems')));
    list.appendChild(empty);
    return;
  }
  const problem = currentProblem;
  const item = div('problem-item');
  const glyph = span('problem-icon');
  glyph.innerHTML = icon('alert');
  const body = div('problem-body');
  const head = div('problem-head');
  const kind = problem.kind === 'runtime'
    ? t('console.runtimeError')
    : (problem.code === 'E_SYNTAX' ? t('console.syntaxError') : t('console.compileProblem'));
  head.appendChild(span('problem-kind', kind));
  if (problem.line) {
    head.appendChild(span('problem-loc', t('console.lineColumn', {
      line: problem.line,
      column: problem.column || 1
    })));
  }
  body.appendChild(head);
  body.appendChild(div('problem-message', problem.message || ''));
  item.appendChild(glyph);
  item.appendChild(body);
  if (problem.tabId && tabs.some((tab) => tab.id === problem.tabId)) {
    item.classList.add('clickable');
    item.addEventListener('click', () => {
      const tab = tabs.find((entry) => entry.id === problem.tabId);
      if (!tab) return;
      if (tab.id !== activeTabId) activateTab(tab.id, false);
      if (problem.line) jumpToLine(problem.line, problem.column || 1, true);
      else if (editorView) editorView.focus();
    });
  }
  list.appendChild(item);
}

function scheduleDiagnostics(tab) {
  if (diagnosticsTimer) clearTimeout(diagnosticsTimer);
  if (!tab) return;
  const tabId = tab.id;
  diagnosticsTimer = setTimeout(() => {
    diagnosticsTimer = null;
    runDiagnostics(tabId);
  }, 380);
}

async function runDiagnostics(tabId) {
  if (isVmActive() || building) return;
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  let res;
  try {
    res = await api.program.compile({ source: tab.content, lang: settings.language });
  } catch (err) {
    return;
  }
  if (!tabs.includes(tab) || isVmActive() || building) return;
  if (res && res.ok) {
    if (tab.errorLine != null) setErrorLine(tab.id, null);
    if (currentProblem && currentProblem.tabId === tab.id) setProblem(null);
  } else {
    const error = (res && res.error) || { message: 'Compile failed', line: null, column: null };
    setProblem({
      kind: 'compile',
      code: error.code,
      message: error.message || 'Compile failed',
      line: error.line ?? null,
      column: error.column ?? null,
      tabId: tab.id
    });
    if (error.line != null && tab.errorLine !== error.line) setErrorLine(tab.id, error.line);
  }
}

async function compileForExecution(tab, toastKey) {
  let res;
  try {
    res = await api.program.compile({ source: tab.content, lang: settings.language });
  } catch (err) {
    res = { ok: false, error: { code: 'E_INTERNAL', message: String(err && err.message ? err.message : err), line: null, column: null } };
  }
  if (res && res.ok) {
    if (tab.errorLine != null) setErrorLine(tab.id, null);
    if (currentProblem && currentProblem.tabId === tab.id) setProblem(null);
    return res;
  }
  const error = (res && res.error) || { code: 'E_INTERNAL', message: 'Compile failed', line: null, column: null };
  setProblem({
    kind: 'compile',
    code: error.code,
    message: error.message || 'Compile failed',
    line: error.line ?? null,
    column: error.column ?? null,
    tabId: tab.id
  });
  if (error.line != null) setErrorLine(tab.id, error.line);
  appendLogEntry('error', error.line
    ? t('console.errorLine', { line: error.line, message: error.message })
    : (error.message || 'Compile failed'));
  setConsoleTab('problems');
  toast(t(toastKey, { message: error.message || 'Compile failed' }), 'error', 5200);
  return null;
}

/* ------------------------------------------------------------------ */
/* Console, logs, stdin and status bar                                 */
/* ------------------------------------------------------------------ */

function updateTerminalEmpty() {
  const empty = $('#terminalEmpty');
  if (empty) empty.hidden = logs.length > 0;
}

function nearLogBottom() {
  const scroller = $('#logScroll');
  if (!scroller) return true;
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
}

function scrollLogBottom() {
  const scroller = $('#logScroll');
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function appendLogEntry(type, text) {
  const box = $('#logEntries');
  if (!box) return;
  const stick = nearLogBottom();
  logs.push({ type, text });
  const line = div(`log-line log-${type}`, text);
  box.appendChild(line);
  updateTerminalEmpty();
  if (stick) requestAnimationFrame(scrollLogBottom);
}

function appendLogChunk(text) {
  if (!text || logTruncated) return;
  const box = $('#logEntries');
  if (!box) return;
  const stick = nearLogBottom();
  let chunk = String(text);
  if (logChars + chunk.length > MAX_LOG_CHARS) {
    chunk = chunk.slice(0, Math.max(0, MAX_LOG_CHARS - logChars));
    logTruncated = true;
  }
  if (chunk) {
    logChars += chunk.length;
    const last = logs[logs.length - 1];
    if (last && last.type === 'stream') {
      last.text += chunk;
      if (last.el) last.el.textContent = last.text;
    } else {
      const entry = { type: 'stream', text: chunk };
      const line = div('log-line log-stream', chunk);
      entry.el = line;
      logs.push(entry);
      box.appendChild(line);
    }
  }
  if (logTruncated) appendLogEntry('muted', t('console.truncated'));
  updateTerminalEmpty();
  if (stick) requestAnimationFrame(scrollLogBottom);
}

function clearLogs() {
  logs = [];
  logChars = 0;
  logTruncated = false;
  const box = $('#logEntries');
  if (box) box.textContent = '';
  updateTerminalEmpty();
}

async function copyConsole() {
  if (!logs.length) {
    toast(t('console.nothingToCopy'), 'info', 1800);
    return;
  }
  const text = logs.map((entry) => entry.text).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    toast(t('console.copied'), 'success', 1800);
  } catch (err) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    toast(t(ok ? 'console.copied' : 'console.nothingToCopy'), ok ? 'success' : 'warn', 1800);
  }
}

function updateConsoleTabs() {
  for (const button of document.querySelectorAll('[data-console-tab]')) {
    button.classList.toggle('active', button.dataset.consoleTab === consoleTab);
  }
  const terminal = $('#terminalView');
  const problems = $('#problemsView');
  if (terminal) terminal.hidden = consoleTab !== 'terminal';
  if (problems) problems.hidden = consoleTab !== 'problems';
}

function setConsoleTab(tab) {
  consoleTab = tab === 'problems' ? 'problems' : 'terminal';
  updateConsoleTabs();
}

function updateStdinUi() {
  const input = $('#stdinInput');
  const send = $('#stdinSend');
  const bar = $('#stdinBar');
  const label = $('#stdinLabel');
  if (!input || !send || !bar) return;
  const waiting = vmState.status === 'waiting_input' && vmState.sessionId !== null;
  const enabled = waiting && !vmState.awaitingAck;
  input.disabled = !enabled;
  send.disabled = !enabled;
  bar.classList.toggle('waiting', waiting);
  if (label) label.textContent = waiting ? t('console.inputLabel') : t('console.inputHint');
}

function focusStdin() {
  setTimeout(() => {
    const input = $('#stdinInput');
    if (input && !input.disabled) {
      input.focus();
      input.select();
    }
  }, 0);
}

async function sendInput() {
  if (vmState.status !== 'waiting_input' || vmState.awaitingAck) return;
  const input = $('#stdinInput');
  if (!input) return;
  const value = input.value;
  if (value.trim() === '') {
    toast(t('errors.inputEmpty'), 'warn', 2200);
    input.focus();
    return;
  }
  vmState.awaitingAck = true;
  vmState.lastInput = value;
  updateStdinUi();
  let res;
  try {
    res = await api.vm.send({ type: 'input', sessionId: vmState.sessionId, input: value });
  } catch (err) {
    res = { ok: false, error: { message: String(err && err.message ? err.message : err) } };
  }
  if (!res || !res.ok) {
    vmState.awaitingAck = false;
    updateStdinUi();
    const message = res && res.error && res.error.message ? res.error.message : String((res && res.error) || 'Input failed');
    appendLogEntry('error', message);
    toast(message, 'error', 3200);
  } else {
    input.value = '';
  }
}

function visualStatus() {
  switch (vmState.status) {
    case 'starting':
    case 'running':
    case 'stepping':
      return 'running';
    case 'paused':
      return 'paused';
    case 'waiting_input':
      return 'waiting';
    case 'done':
      return 'done';
    case 'error':
      return 'error';
    case 'stopping':
    case 'stopped':
      return 'stopped';
    default:
      return 'idle';
  }
}

function updateStatusBar() {
  const keyByStatus = {
    idle: 'status.readyHint',
    running: 'status.running',
    paused: 'status.paused',
    waiting: 'status.waitingInput',
    done: 'status.done',
    error: 'status.error',
    stopped: 'status.stopped'
  };
  const visual = visualStatus();
  const dot = $('#statusDot');
  if (dot) dot.className = `sb-dot st-${visual}`;
  const statusText = $('#statusText');
  if (statusText) statusText.textContent = t(keyByStatus[visual]);
  const hasVm = vmState.sessionId !== null || vmState.status !== 'idle';
  const steps = $('#statusSteps');
  if (steps) {
    steps.hidden = !hasVm;
    steps.textContent = hasVm ? t('status.steps', { steps: vmState.steps }) : '';
  }
  const pointer = $('#statusPointer');
  if (pointer) {
    pointer.hidden = !vmState.pointer;
    pointer.textContent = vmState.pointer
      ? t('status.pointer', { x: vmState.pointer.x, y: vmState.pointer.y })
      : '';
  }
  const value = $('#statusValue');
  if (value) {
    const show = vmState.value !== null && vmState.value !== undefined;
    value.hidden = !show;
    value.textContent = show ? t('status.value', { value: vmState.value.toString() }) : '';
  }
  const indent = $('#statusIndent');
  if (indent) indent.textContent = t('status.indent', { n: settings.indentSize });
  const cursor = $('#statusCursor');
  if (cursor) {
    const tab = activeTab();
    cursor.hidden = !tab;
    cursor.textContent = tab ? t('status.lineCol', { line: cursorInfo.line, col: cursorInfo.column }) : '';
  }
}

/* ------------------------------------------------------------------ */
/* Toolbar and memory window                                           */
/* ------------------------------------------------------------------ */

function setActionDisabled(action, disabled) {
  for (const button of document.querySelectorAll(`[data-action="${action}"]`)) {
    button.disabled = Boolean(disabled);
  }
}

function updateToolbar() {
  const tab = activeTab();
  const active = isVmActive();
  const noTab = !tab;
  setActionDisabled('run', noTab || building || active);
  setActionDisabled('debug', noTab || building || active);
  setActionDisabled('buildExe', noTab || building);
  setActionDisabled('resume', !(vmState.mode === 'debug' && vmState.status === 'paused' && !vmState.pausing));
  setActionDisabled('pause', !(vmState.mode === 'debug' && vmState.status === 'running' && !vmState.pausing));
  setActionDisabled('step', !(vmState.mode === 'debug' && vmState.status === 'paused'));
  setActionDisabled('stop', !active);
  for (const button of document.querySelectorAll('[data-action="buildExe"]')) {
    button.classList.toggle('is-busy', building);
  }
  for (const button of document.querySelectorAll('[data-action="toggleMemory"]')) {
    button.classList.toggle('active', memoryVisible);
  }
}

function placeMemoryPanel() {
  const panel = $('#memoryFloat');
  if (!panel) return;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const width = Math.min(560, Math.max(380, viewportW - 120));
  const height = Math.min(660, Math.max(420, viewportH - 170));
  panel.style.width = `${width}px`;
  panel.style.height = `${height}px`;
  panel.style.left = `${Math.max(76, viewportW - width - 30)}px`;
  panel.style.top = '92px';
  panel.style.right = 'auto';
  panel.style.bottom = 'auto';
  memoryPlaced = true;
}

function clampMemoryPanel() {
  const panel = $('#memoryFloat');
  if (!panel || panel.hidden) return;
  const rect = panel.getBoundingClientRect();
  const maxWidth = window.innerWidth - 16;
  const maxHeight = window.innerHeight - 72;
  if (rect.width > maxWidth) panel.style.width = `${maxWidth}px`;
  if (rect.height > maxHeight) panel.style.height = `${maxHeight}px`;
  const current = panel.getBoundingClientRect();
  const left = Math.min(Math.max(8, current.left), Math.max(8, window.innerWidth - current.width - 8));
  const top = Math.min(Math.max(64, current.top), Math.max(64, window.innerHeight - current.height - 8));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.right = 'auto';
  panel.style.bottom = 'auto';
}

function setMemoryVisible(visible) {
  memoryVisible = Boolean(visible);
  const panel = $('#memoryFloat');
  if (!panel) return;
  panel.hidden = !memoryVisible;
  for (const button of document.querySelectorAll('[data-action="toggleMemory"]')) {
    button.classList.toggle('active', memoryVisible);
  }
  if (memoryVisible) {
    if (!memoryPlaced) placeMemoryPanel();
    clampMemoryPanel();
    if (memoryView) {
      memoryView.refresh();
      requestAnimationFrame(() => memoryView && memoryView.refresh());
    }
  }
}

function applyMemoryEmptyText() {
  const empty = $('#memEmpty');
  if (empty) empty.textContent = t(memoryEmptyKey);
}

function setMemoryEmptyKey(key) {
  memoryEmptyKey = key;
  applyMemoryEmptyText();
}

function toggleMemory() {
  setMemoryVisible(!memoryVisible);
  if (memoryVisible && memoryView) {
    requestAnimationFrame(() => memoryView && memoryView.fit && memoryView.hasData === false && memoryView.refresh());
  }
}

/* ------------------------------------------------------------------ */
/* VM session                                                          */
/* ------------------------------------------------------------------ */

function resetVmState(mode, tabId) {
  vmState.sessionId = null;
  vmState.tabId = tabId;
  vmState.mode = mode;
  vmState.status = 'idle';
  vmState.steps = 0;
  vmState.pointer = null;
  vmState.value = null;
  vmState.width = 0;
  vmState.height = 0;
  vmState.pausing = false;
  vmState.stepping = false;
  vmState.awaitingAck = false;
  vmState.lastInput = '';
}

function handleVmEvent(msg) {
  if (!msg || msg.sessionId !== vmState.sessionId) return;
  switch (msg.type) {
    case 'started':
      break;
    case 'output':
      appendLogChunk(msg.text || '');
      break;
    case 'log': {
      const level = msg.level === 'error' ? 'error'
        : msg.level === 'warn' ? 'warn'
          : msg.level === 'success' ? 'success'
            : msg.level === 'debug' ? 'debug' : 'info';
      appendLogEntry(level, msg.message || '');
      break;
    }
    case 'snapshot':
      handleSnapshot(msg.snapshot);
      break;
    case 'awaiting-input':
      vmState.status = 'waiting_input';
      vmState.pausing = false;
      vmState.stepping = false;
      vmState.awaitingAck = false;
      appendLogEntry('input', t('console.awaiting'));
      updateToolbar();
      updateStatusBar();
      updateStdinUi();
      focusStdin();
      break;
    case 'input-accepted':
      vmState.awaitingAck = false;
      if (vmState.status === 'waiting_input') vmState.status = 'running';
      appendLogEntry('input', t('console.inputSent', { value: vmState.lastInput }));
      vmState.lastInput = '';
      updateToolbar();
      updateStatusBar();
      updateStdinUi();
      break;
    case 'input-error': {
      vmState.awaitingAck = false;
      vmState.status = 'waiting_input';
      const error = msg.error || {};
      appendLogEntry('error', error.message || 'Invalid input');
      updateToolbar();
      updateStatusBar();
      updateStdinUi();
      focusStdin();
      break;
    }
    case 'resumed':
      break;
    case 'end':
      handleVmEnd(msg);
      break;
    default:
      break;
  }
}

function handleSnapshot(snapshot) {
  if (!snapshot || !memoryView) return;
  memoryView.update(snapshot);
  vmState.steps = snapshot.steps || 0;
  vmState.pointer = { x: snapshot.x, y: snapshot.y };
  vmState.width = snapshot.width;
  vmState.height = snapshot.height;
  try {
    vmState.value = memoryView.hasData && memoryView.cells && snapshot.x >= 0 && snapshot.y >= 0
      && snapshot.x < snapshot.width && snapshot.y < snapshot.height
      ? memoryView.cells[snapshot.y * snapshot.width + snapshot.x]
      : null;
  } catch {
    vmState.value = null;
  }
  if (vmState.mode === 'debug') {
    const tab = tabs.find((item) => item.id === vmState.tabId);
    if (snapshot.status === 'paused') {
      vmState.status = 'paused';
      vmState.pausing = false;
      vmState.stepping = false;
      vmState.awaitingAck = false;
      if (tab && snapshot.line != null) {
        tab.debugLine = snapshot.line;
        setDebugLine(tab.id, snapshot.line);
      }
    } else if (snapshot.status === 'done') {
      vmState.status = 'done';
      vmState.pausing = false;
      vmState.stepping = false;
    } else if (snapshot.status === 'error') {
      vmState.status = 'error';
      vmState.pausing = false;
      vmState.stepping = false;
    }
  }
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
}

function handleVmEnd(msg) {
  vmState.status = msg.status === 'done' || msg.status === 'stopped' || msg.status === 'error'
    ? msg.status
    : (msg.status || 'done');
  vmState.steps = typeof msg.steps === 'number' ? msg.steps : vmState.steps;
  vmState.pausing = false;
  vmState.stepping = false;
  vmState.awaitingAck = false;
  const tab = tabs.find((item) => item.id === vmState.tabId);
  if (vmState.tabId != null) setDebugLine(vmState.tabId, null);
  if (msg.status === 'done') {
    appendLogEntry('success', t('console.done', { steps: vmState.steps }));
  } else if (msg.status === 'stopped') {
    appendLogEntry('warn', t('console.stopped', { steps: vmState.steps }));
  } else {
    const error = msg.error || { message: 'Runtime error', line: null, column: null };
    appendLogEntry('error', t('console.failed', { steps: vmState.steps }));
    appendLogEntry('error', error.line != null
      ? t('console.errorLine', { line: error.line, message: error.message })
      : (error.message || 'Runtime error'));
    if (tab) {
      setProblem({
        kind: 'runtime',
        code: error.code,
        message: error.message || 'Runtime error',
        line: error.line ?? null,
        column: error.column ?? null,
        tabId: tab.id
      });
      if (error.line != null) setErrorLine(tab.id, error.line);
      else setErrorLine(tab.id, null);
    }
    toast(t('toast.runError', { message: error.message || 'Runtime error' }), 'error', 5200);
  }
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
  if (msg.status !== 'error' && tab) scheduleDiagnostics(tab);
}

async function startProgram(mode) {
  const tab = activeTab();
  if (!tab) return;
  if (building || isVmActive()) {
    toast(t('toast.busy'), 'warn', 2400);
    return;
  }
  const compiled = await compileForExecution(tab, 'toast.runError');
  if (!compiled) return;
  if (!tabs.includes(tab)) return;
  if (isVmActive() || building) {
    toast(t('toast.busy'), 'warn', 2400);
    return;
  }
  if (diagnosticsTimer) {
    clearTimeout(diagnosticsTimer);
    diagnosticsTimer = null;
  }
  if (vmState.tabId != null) setDebugLine(vmState.tabId, null);
  clearAllErrorLines();
  setProblem(null);
  clearLogs();
  if (mode === 'debug') {
    setMemoryVisible(true);
    memoryView.clear();
    setMemoryEmptyKey('memory.waiting');
  } else {
    memoryView.clear();
    setMemoryEmptyKey('memory.empty');
  }
  const sessionId = vmCounter++;
  const previousTabId = vmState.tabId;
  // resetVmState clears the fields but keeps the just-created session id below.
  resetVmState(mode, tab.id);
  vmState.sessionId = sessionId;
  vmState.status = 'starting';
  appendLogEntry('system', t(mode === 'debug' ? 'console.debugStart' : 'console.runStart', { name: tab.name }));
  setConsoleTab('terminal');
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
  let res;
  try {
    res = await api.vm.start({
      sessionId,
      image: compiled.image,
      mode,
      lang: settings.language,
      filePath: tab.path || '',
      breakpoints: mode === 'debug' ? tab.breakpoints : []
    });
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  if (!res || !res.ok) {
    const message = typeof (res && res.error) === 'string'
      ? res.error
      : (res && res.error && res.error.message) || 'Failed to start';
    if (vmState.sessionId === sessionId) {
      resetVmState('run', null);
      updateToolbar();
      updateStatusBar();
      updateStdinUi();
    }
    appendLogEntry('error', t('toast.runError', { message }));
    toast(t('toast.runError', { message }), 'error', 4200);
  } else {
    // The session may already have completed before this IPC reply arrived.
    void previousTabId;
  }
}

async function pauseProgram() {
  if (vmState.mode !== 'debug' || vmState.status !== 'running' || vmState.pausing) return;
  vmState.pausing = true;
  updateToolbar();
  try {
    const res = await api.vm.send({ type: 'pause', sessionId: vmState.sessionId });
    if (!res || !res.ok) {
      vmState.pausing = false;
      updateToolbar();
      updateStatusBar();
    }
  } catch {
    vmState.pausing = false;
    updateToolbar();
    updateStatusBar();
  }
}

async function resumeProgram() {
  if (vmState.mode !== 'debug' || vmState.status !== 'paused') return;
  let res;
  try {
    res = await api.vm.send({ type: 'resume', sessionId: vmState.sessionId });
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  if (!res || !res.ok) {
    toast(String((res && res.error && res.error.message) || (res && res.error) || 'Unable to resume'), 'error');
    return;
  }
  vmState.status = 'running';
  if (vmState.tabId != null) setDebugLine(vmState.tabId, null);
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
}

async function stepProgram() {
  if (vmState.mode !== 'debug' || vmState.status !== 'paused') return;
  vmState.status = 'stepping';
  vmState.stepping = true;
  if (vmState.tabId != null) setDebugLine(vmState.tabId, null);
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
  let res;
  try {
    res = await api.vm.send({ type: 'step', sessionId: vmState.sessionId });
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  if (!res || !res.ok) {
    vmState.status = 'paused';
    vmState.stepping = false;
    updateToolbar();
    updateStatusBar();
    toast(String((res && res.error && res.error.message) || (res && res.error) || 'Unable to step'), 'error');
  }
}

async function stopProgram() {
  if (!isVmActive()) return;
  vmState.status = 'stopping';
  vmState.pausing = false;
  vmState.stepping = false;
  vmState.awaitingAck = false;
  updateToolbar();
  updateStatusBar();
  updateStdinUi();
  try {
    const res = await api.vm.send({ type: 'stop', sessionId: vmState.sessionId });
    if (!res || !res.ok) {
      if (vmState.status === 'stopping') {
        vmState.status = 'stopped';
        updateToolbar();
        updateStatusBar();
        updateStdinUi();
      }
    }
  } catch {
    if (vmState.status === 'stopping') {
      vmState.status = 'stopped';
      updateToolbar();
      updateStatusBar();
      updateStdinUi();
    }
  }
}

async function buildProgram() {
  const tab = activeTab();
  if (!tab || building) return;
  building = true;
  updateToolbar();
  appendLogEntry('system', t('console.buildStart'));
  setConsoleTab('terminal');
  const compiled = await compileForExecution(tab, 'toast.compileFailed');
  if (!compiled) {
    building = false;
    updateToolbar();
    return;
  }
  try {
    const res = await api.program.buildExe({
      source: tab.content,
      lang: settings.language,
      defaultName: tab.name.replace(/\.nxc$/i, '') || 'NeoX-Program',
      defaultDir: tab.path ? dirname(tab.path) : (settings.lastDirectory || '')
    });
    if (res && res.ok) {
      appendLogEntry('success', t('console.buildDone', { path: res.path, size: res.size }));
      settings.lastDirectory = dirname(res.path);
      await persistSettings({ lastDirectory: dirname(res.path) });
      toast(t('toast.compileSuccess', { path: res.path }), 'success', 6000);
    } else if (res && res.canceled) {
      appendLogEntry('muted', t('console.buildCanceled'));
    } else {
      const error = (res && res.error) || { message: 'Build failed' };
      appendLogEntry('error', error.message || 'Build failed');
      toast(t('toast.compileFailed', { message: error.message || 'Build failed' }), 'error', 5200);
    }
  } catch (err) {
    const message = String(err && err.message ? err.message : err);
    appendLogEntry('error', message);
    toast(t('toast.compileFailed', { message }), 'error', 5200);
  } finally {
    building = false;
    updateToolbar();
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function handleAction(action, element) {
  switch (action) {
    case 'newFile':
      newFile();
      break;
    case 'openFile':
      openFileDialog();
      break;
    case 'openFolder':
      chooseFolder();
      break;
    case 'run':
      startProgram('run');
      break;
    case 'debug':
      startProgram('debug');
      break;
    case 'resume':
      resumeProgram();
      break;
    case 'pause':
      pauseProgram();
      break;
    case 'step':
      stepProgram();
      break;
    case 'stop':
      stopProgram();
      break;
    case 'buildExe':
      buildProgram();
      break;
    case 'toggleMemory':
      toggleMemory();
      break;
    case 'toggleTutorial':
      openTutorial();
      break;
    case 'openSettings':
      openSettings();
      break;
    case 'setLang':
      changeSettings({ language: element.dataset.lang === 'en-US' ? 'en-US' : 'zh-CN' });
      break;
    case 'openUrl': {
      const url = element.dataset.url;
      if (url) {
        api.app.openExternal(url).then((res) => {
          if (!res || !res.ok) toast(t('toast.openFailed', { message: url }), 'error', 3000);
        }).catch(() => toast(t('toast.openFailed', { message: url }), 'error', 3000));
      }
      break;
    }
    case 'focusSidebar':
      if ($('#app').classList.contains('sidebar-collapsed')) toggleSidebar(false);
      else {
        const first = $('#sidebar [data-action="openFolder"]');
        if (first) first.focus({ preventScroll: true });
      }
      break;
    default:
      break;
  }
}

function handleGlobalKeyDown(event) {
  const key = event.key;
  const ctrl = event.ctrlKey || event.metaKey;
  if (key === 'Escape') {
    if (anyModalOpen()) {
      event.preventDefault();
      closeTopModal();
    }
    return;
  }
  if (anyModalOpen()) return;
  if (ctrl && !event.altKey) {
    const lower = key.toLowerCase();
    if (lower === 's') {
      event.preventDefault();
      saveActiveTab();
    } else if (lower === 'o') {
      event.preventDefault();
      openFileDialog();
    } else if (lower === 'n') {
      event.preventDefault();
      newFile();
    } else if (lower === ',') {
      event.preventDefault();
      openSettings();
    }
    return;
  }
  if (event.altKey) return;
  switch (key) {
    case 'F5':
      event.preventDefault();
      if (event.shiftKey) stopProgram();
      else if (vmState.mode === 'debug' && vmState.status === 'paused') resumeProgram();
      else startProgram('run');
      break;
    case 'F6':
      event.preventDefault();
      startProgram('debug');
      break;
    case 'F7':
      event.preventDefault();
      pauseProgram();
      break;
    case 'F8':
      event.preventDefault();
      buildProgram();
      break;
    case 'F9':
      event.preventDefault();
      toggleBreakpointAtCursor();
      break;
    case 'F10':
      event.preventDefault();
      stepProgram();
      break;
    case 'F1':
      event.preventDefault();
      openTutorial();
      break;
    default:
      break;
  }
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const closeButton = target.closest('[data-close-modal]');
    if (closeButton) {
      closeModal(closeButton.dataset.closeModal);
      return;
    }
    const actionButton = target.closest('[data-action]');
    if (actionButton) handleAction(actionButton.dataset.action, actionButton);
  });

  window.addEventListener('keydown', handleGlobalKeyDown, true);

  for (const button of document.querySelectorAll('[data-console-tab]')) {
    button.addEventListener('click', () => setConsoleTab(button.dataset.consoleTab));
  }
  for (const button of document.querySelectorAll('[data-console-action]')) {
    button.addEventListener('click', () => {
      if (button.dataset.consoleAction === 'clear') clearLogs();
      else if (button.dataset.consoleAction === 'copy') copyConsole();
    });
  }
  const consoleToggle = $('#consoleToggle');
  if (consoleToggle) {
    consoleToggle.addEventListener('click', () => {
      consoleCollapsed = !consoleCollapsed;
      const panel = $('#consolePanel');
      if (panel) panel.classList.toggle('collapsed', consoleCollapsed);
      const glyph = $('#consoleToggleIcon');
      if (glyph) glyph.setAttribute('href', consoleCollapsed ? '#i-chevron-up' : '#i-chevron-down');
    });
  }

  const sidebarCollapse = $('#sidebarCollapse');
  if (sidebarCollapse) sidebarCollapse.addEventListener('click', () => toggleSidebar(true));
  const refreshFolderButton = $('#refreshFolder');
  if (refreshFolderButton) refreshFolderButton.addEventListener('click', () => refreshFolder());

  const languageSelect = $('#settingLanguage');
  if (languageSelect) {
    languageSelect.addEventListener('change', () => {
      if (languageSelect.value !== settings.language) changeSettings({ language: languageSelect.value });
    });
  }
  const indentInput = $('#settingIndent');
  if (indentInput) {
    indentInput.addEventListener('change', () => {
      const value = clampInt(indentInput.value, 1, 8, settings.indentSize);
      indentInput.value = String(value);
      if (value !== settings.indentSize) changeSettings({ indentSize: value });
    });
  }
  const fontInput = $('#settingFontSize');
  if (fontInput) {
    fontInput.addEventListener('change', () => {
      const value = clampInt(fontInput.value, 11, 30, settings.fontSize);
      fontInput.value = String(value);
      if (value !== settings.fontSize) changeSettings({ fontSize: value });
    });
  }
  for (const button of document.querySelectorAll('[data-step-target]')) {
    button.addEventListener('click', () => {
      adjustSetting(button.dataset.stepTarget, Number(button.dataset.step) || 0);
    });
  }
  const wrapInput = $('#settingWrap');
  if (wrapInput) {
    wrapInput.addEventListener('change', () => changeSettings({ wordWrap: wrapInput.checked }));
  }
  const resetButton = $('#settingsReset');
  if (resetButton) {
    resetButton.addEventListener('click', async () => {
      await changeSettings({ indentSize: 4, fontSize: 15, wordWrap: true });
      toast(t('settings.resetDone'), 'success', 2000);
    });
  }

  for (const id of ['settingsModal', 'tutorialModal']) {
    const backdrop = document.getElementById(id);
    if (backdrop) {
      backdrop.addEventListener('mousedown', (event) => {
        if (event.target === backdrop) closeModal(id);
      });
    }
  }
  const confirmModal = $('#confirmModal');
  if (confirmModal) {
    confirmModal.addEventListener('mousedown', (event) => {
      if (event.target === confirmModal) resolveConfirm(false);
    });
  }
  const accept = $('#confirmAccept');
  if (accept) accept.addEventListener('click', () => resolveConfirm(true));
  const cancel = $('#confirmCancel');
  if (cancel) cancel.addEventListener('click', () => resolveConfirm(false));

  const stdinInput = $('#stdinInput');
  if (stdinInput) {
    stdinInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        sendInput();
      }
    });
  }
  const stdinSend = $('#stdinSend');
  if (stdinSend) stdinSend.addEventListener('click', () => sendInput());

  const memHeader = $('#memHeader');
  if (memHeader) {
    memHeader.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest('button')) return;
      const panel = $('#memoryFloat');
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      memoryDrag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
      };
      try {
        memHeader.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      event.preventDefault();
      document.body.classList.add('dragging-memory');
    });
    window.addEventListener('pointermove', (event) => {
      if (!memoryDrag) return;
      const panel = $('#memoryFloat');
      if (!panel) return;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const left = Math.min(Math.max(8, event.clientX - memoryDrag.offsetX), Math.max(8, window.innerWidth - width - 8));
      const top = Math.min(Math.max(64, event.clientY - memoryDrag.offsetY), Math.max(64, window.innerHeight - height - 8));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    });
    const endDrag = () => {
      if (!memoryDrag) return;
      memoryDrag = null;
      document.body.classList.remove('dragging-memory');
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    const memFit = $('#memFit');
    if (memFit) memFit.addEventListener('click', () => memoryView && memoryView.fit());
    const memClose = $('#memClose');
    if (memClose) memClose.addEventListener('click', () => setMemoryVisible(false));
  }
  window.addEventListener('resize', () => {
    if (memoryDrag) {
      memoryDrag = null;
      document.body.classList.remove('dragging-memory');
    }
    if (memoryVisible) clampMemoryPanel();
  });
}

/* ------------------------------------------------------------------ */
/* Bootstrap                                                           */
/* ------------------------------------------------------------------ */

function makeEditorCallbacks() {
  return {
    onDocChanged: handleDocChanged,
    onCursorUpdate: handleCursorUpdate,
    onBreakpointsChanged: handleBreakpointsChanged,
    onViewStateSync: handleViewStateSync,
    getSettings: () => settings,
    onRepeatLimit: () => toast(t('toast.repeatTooLarge'), 'warn', 2600)
  };
}

async function init() {
  if (!api) {
    const host = $('#editorHost');
    const welcome = $('#welcome');
    if (welcome) welcome.hidden = true;
    if (host) {
      host.classList.remove('is-hidden');
      const title = document.createElement('h2');
      title.textContent = 'NeoX Code Studio';
      const message = document.createElement('p');
      message.textContent = translate(defaultLanguage(), 'errors.uiMissing');
      const box = div('renderer-fatal');
      box.appendChild(title);
      box.appendChild(message);
      host.appendChild(box);
    }
    return;
  }
  try {
    const stored = await api.settings.get();
    settings = sanitizeSettings(stored && stored.settings ? stored.settings : {});
    try {
      appInfo = await api.app.info();
    } catch {
      appInfo = null;
    }
    editorCallbacks = makeEditorCallbacks();
    memoryView = new MemoryView({
      canvas: $('#memCanvas'),
      stage: $('#memStage'),
      empty: $('#memEmpty'),
      zoomEl: $('#memZoom'),
      pointerEl: $('#memPointer'),
      valueEl: $('#memValue'),
      statsEl: $('#memStats')
    });
    editorView = createNeoxEditor($('#editorHost'), settings, editorCallbacks);
    api.vm.onEvent(handleVmEvent);
    api.app.onOpenFile((payload) => {
      if (payload && payload.path) openTabForPath(payload.path, { silent: false });
    });
    bindEvents();
    syncSettingsInputs();
    applySettings();
    setMemoryVisible(false);
    applyMemoryEmptyText();
    updateWelcome();
    renderTabs();
    updateTitle();
    renderWorkspace();
    renderProblems();
    updateConsoleTabs();
    updateStdinUi();
    updateToolbar();
    updateStatusBar();
    await loadSamples();
    renderRecents();
    applyLanguage();
    await api.app.ready();
  } catch (err) {
    console.error('NeoX Code Studio failed to initialize', err);
    toast(`NeoX Code Studio: ${err && err.message ? err.message : err}`, 'error', 6000);
  }
}

init();
