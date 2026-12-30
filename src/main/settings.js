'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = Object.freeze({
  language: 'zh-CN',
  indentSize: 4,
  fontSize: 15,
  wordWrap: true
});

function systemLanguage(app) {
  try {
    const locale = (app.getLocale() || '').toLowerCase();
    return locale.startsWith('zh') ? 'zh-CN' : 'en-US';
  } catch {
    return 'zh-CN';
  }
}

function sanitize(input, current) {
  const next = { ...current };
  if (!input || typeof input !== 'object') return next;

  if (input.language === 'zh-CN' || input.language === 'en-US') next.language = input.language;
  if (Number.isInteger(input.indentSize) && input.indentSize >= 1 && input.indentSize <= 8) {
    next.indentSize = input.indentSize;
  }
  if (typeof input.fontSize === 'number' && Number.isFinite(input.fontSize)) {
    next.fontSize = Math.min(30, Math.max(11, Math.round(input.fontSize)));
  }
  if (typeof input.wordWrap === 'boolean') next.wordWrap = input.wordWrap;

  if (Array.isArray(input.recentFiles)) {
    const seen = new Set();
    const recent = [];
    for (const item of input.recentFiles) {
      if (typeof item !== 'string' || item.length === 0 || item.length > 2048) continue;
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      recent.push(item);
      if (recent.length >= 12) break;
    }
    next.recentFiles = recent;
  }
  if (typeof input.lastDirectory === 'string' && input.lastDirectory.length <= 2048) {
    next.lastDirectory = input.lastDirectory;
  }
  return next;
}

class SettingsStore {
  constructor(app) {
    this.file = path.join(app.getPath('userData'), 'settings.json');
    this.data = {
      ...DEFAULT_SETTINGS,
      language: systemLanguage(app),
      recentFiles: [],
      lastDirectory: ''
    };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = sanitize(parsed, this.data);
    } catch {
      // Missing or corrupt settings fall back to defaults.
    }
    return this.data;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  get() {
    return { ...this.data, recentFiles: [...(this.data.recentFiles || [])] };
  }

  set(patch) {
    this.data = sanitize(patch, this.data);
    this.save();
    return this.get();
  }
}

module.exports = { SettingsStore, DEFAULT_SETTINGS };
