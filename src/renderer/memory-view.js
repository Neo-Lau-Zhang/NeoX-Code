/**
 * Floating debug memory visualizer.
 *
 * - Renders an arbitrarily sized row-major int64 matrix on a canvas.
 * - Highlights the current pointer cell, culling cells outside the viewport.
 * - Ctrl + mouse wheel zooms around the cursor.
 * - Middle-button (or ordinary left-button) drag pans the matrix.
 * - ResizeObserver keeps the backing store sharp on HiDPI displays.
 */

const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;
const MIN_CELL = 4;
const MAX_CELL = 220;
const FIT_PADDING = 26;

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

export class MemoryView {
  constructor(elements) {
    this.canvas = elements.canvas;
    this.stage = elements.stage;
    this.empty = elements.empty;
    this.zoomEl = elements.zoomEl;
    this.pointerEl = elements.pointerEl;
    this.valueEl = elements.valueEl;
    this.statsEl = elements.statsEl;
    this.ctx = this.canvas.getContext('2d');

    this.width = 0;
    this.height = 0;
    this.cells = null;
    this.hasData = false;
    this.x = 0;
    this.y = 0;
    this.steps = 0;
    this.status = 'idle';

    this.cellSize = 42;
    this.fitCell = 42;
    this.pan = { x: 0, y: 0 };
    this.viewW = 0;
    this.viewH = 0;
    this.dpr = window.devicePixelRatio || 1;
    this._needsFit = true;
    this._raf = null;
    this._dragging = null;
    this._labelCache = new Map();
    this._visible = true;

    this._bindEvents();
    this._observer = new ResizeObserver(() => this.refresh());
    this._observer.observe(this.stage);
    this.refresh();
  }

  /* ---------------------------------------------------------------- */
  /* Events                                                            */
  /* ---------------------------------------------------------------- */

  _bindEvents() {
    const canvas = this.canvas;

    canvas.addEventListener('pointerdown', (event) => {
      // Middle button is the documented pan gesture; left drag is a friendly alias.
      if (event.button !== 1 && event.button !== 0) return;
      if (!this.hasData) return;
      event.preventDefault();
      this._dragging = {
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY
      };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      this.stage.classList.add('panning');
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!this._dragging || event.pointerId !== this._dragging.pointerId) return;
      const dx = event.clientX - this._dragging.lastX;
      const dy = event.clientY - this._dragging.lastY;
      this._dragging.lastX = event.clientX;
      this._dragging.lastY = event.clientY;
      if (dx === 0 && dy === 0) return;
      this.pan.x += dx;
      this.pan.y += dy;
      this._clampPan();
      this._scheduleDraw();
    });

    const finishDrag = (event) => {
      if (!this._dragging) return;
      if (event.pointerId !== undefined && event.pointerId !== this._dragging.pointerId) return;
      this._dragging = null;
      this.stage.classList.remove('panning');
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };
    canvas.addEventListener('pointerup', finishDrag);
    canvas.addEventListener('pointercancel', finishDrag);
    canvas.addEventListener('auxclick', (event) => {
      if (event.button === 1) event.preventDefault();
    });

    canvas.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey || !this.hasData) return;
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const sx = event.clientX - rect.left;
        const sy = event.clientY - rect.top;
        const oldSize = this.cellSize;
        const factor = Math.exp(-event.deltaY * 0.0014);
        const newSize = clamp(oldSize * factor, MIN_CELL, MAX_CELL);
        if (newSize === oldSize) return;
        const ratio = newSize / oldSize;
        this.pan.x = sx - this.viewW / 2 - (sx - this.viewW / 2 - this.pan.x) * ratio;
        this.pan.y = sy - this.viewH / 2 - (sy - this.viewH / 2 - this.pan.y) * ratio;
        this.cellSize = newSize;
        this._needsFit = false;
        this._clampPan();
        this._updateZoomLabel();
        this._scheduleDraw();
      },
      { passive: false }
    );
  }

  /* ---------------------------------------------------------------- */
  /* Sizing                                                            */
  /* ---------------------------------------------------------------- */

  refresh() {
    const rect = this.stage.getBoundingClientRect();
    const width = Math.max(0, Math.floor(rect.width));
    const height = Math.max(0, Math.floor(rect.height));
    const visible = width > 2 && height > 2;
    this._visible = visible;
    if (!visible) return;
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.viewW = width;
    this.viewH = height;
    const pixelW = Math.max(1, Math.round(width * dpr));
    const pixelH = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW;
      this.canvas.height = pixelH;
    }
    if (this.hasData && this._needsFit) this.fit();
    else this._scheduleDraw();
  }

  _fitCellSize() {
    if (!this.width || !this.height || !this.viewW || !this.viewH) return 42;
    const byWidth = (this.viewW - FIT_PADDING * 2) / this.width;
    const byHeight = (this.viewH - FIT_PADDING * 2) / this.height;
    return clamp(Math.min(byWidth, byHeight), MIN_CELL, 110);
  }

  fit() {
    if (!this.hasData || !this.viewW || !this.viewH) {
      this._needsFit = true;
      return;
    }
    this.fitCell = this._fitCellSize();
    this.cellSize = this.fitCell;
    this.pan.x = 0;
    this.pan.y = 0;
    this._needsFit = false;
    this._updateZoomLabel();
    this._scheduleDraw();
  }

  _updateZoomLabel() {
    if (!this.zoomEl) return;
    const base = this.fitCell || 42;
    const percent = Math.round((this.cellSize / base) * 100);
    this.zoomEl.textContent = `${percent}%`;
  }

  _geometry() {
    const gridW = this.width * this.cellSize;
    const gridH = this.height * this.cellSize;
    return {
      gridW,
      gridH,
      originX: this.viewW / 2 + this.pan.x - gridW / 2,
      originY: this.viewH / 2 + this.pan.y - gridH / 2
    };
  }

  _clampPan() {
    const gridW = this.width * this.cellSize;
    const gridH = this.height * this.cellSize;
    const limitX = gridW / 2 + this.viewW / 2 + 40;
    const limitY = gridH / 2 + this.viewH / 2 + 40;
    this.pan.x = clamp(this.pan.x, -limitX, limitX);
    this.pan.y = clamp(this.pan.y, -limitY, limitY);
  }

  /* ---------------------------------------------------------------- */
  /* Data                                                              */
  /* ---------------------------------------------------------------- */

  setProgram(width, height) {
    if (this.width === width && this.height === height && this.hasData) return;
    this.width = width;
    this.height = height;
    this.cells = null;
    this.hasData = false;
    this._needsFit = true;
    this._labelCache.clear();
    this._setEmptyVisible(true);
    this._setFooter(null);
  }

  clear() {
    this.cells = null;
    this.hasData = false;
    this.x = 0;
    this.y = 0;
    this.steps = 0;
    this.status = 'idle';
    this._labelCache.clear();
    this._needsFit = true;
    this.pan.x = 0;
    this.pan.y = 0;
    this._setEmptyVisible(true);
    this._setFooter(null);
    this._scheduleDraw();
  }

  _setEmptyVisible(visible) {
    if (this.empty) this.empty.hidden = !visible;
  }

  _setFooter(value) {
    if (this.pointerEl) this.pointerEl.textContent = value ? `(${this.x}, ${this.y})` : '—';
    if (this.valueEl) this.valueEl.textContent = value === null || value === undefined ? '—' : value;
    if (this.statsEl) {
      this.statsEl.textContent = this.hasData || this.width ? `${this.width} × ${this.height}` : '';
    }
  }

  /**
   * snapshot: { x, y, width, height, cells (Int32Array words in little-endian
   * memory order), steps, status }
   */
  update(snapshot) {
    if (!snapshot || !snapshot.cells) return;
    const width = Number(snapshot.width) || 0;
    const height = Number(snapshot.height) || 0;
    const words = snapshot.cells;
    if (width <= 0 || height <= 0) return;
    const count = width * height;

    if (this.width !== width || this.height !== height) {
      this.width = width;
      this.height = height;
      this._needsFit = true;
      this.pan.x = 0;
      this.pan.y = 0;
      this._labelCache.clear();
    }

    let cells;
    if (words instanceof BigInt64Array) {
      cells = new BigInt64Array(words);
    } else if (words instanceof Int32Array && words.length >= count * 2) {
      cells = new BigInt64Array(count);
      const view = new DataView(words.buffer, words.byteOffset, count * 8);
      for (let i = 0; i < count; i++) cells[i] = view.getBigInt64(i * 8, true);
    } else {
      // Unit test fallback: array of BigInt values or numbers.
      cells = new BigInt64Array(count);
      for (let i = 0; i < count; i++) cells[i] = BigInt(words[i] ?? 0);
    }

    this.cells = cells;
    this.hasData = true;
    this.x = clamp(Number(snapshot.x) || 0, 0, width - 1);
    this.y = clamp(Number(snapshot.y) || 0, 0, height - 1);
    this.steps = Number(snapshot.steps) || 0;
    this.status = snapshot.status || 'paused';
    this._setEmptyVisible(false);
    this._setFooter(cells[this.y * this.width + this.x].toString());

    if (!this.viewW || !this.viewH) this.refresh();
    if (this._needsFit) {
      this.fit();
      return;
    }
    this._ensurePointerVisible();
    this._updateZoomLabel();
    this._scheduleDraw();
  }

  _ensurePointerVisible() {
    if (!this.hasData || !this.viewW || !this.viewH) return;
    const { originX, originY } = this._geometry();
    const px = originX + this.x * this.cellSize;
    const py = originY + this.y * this.cellSize;
    const margin = 10;
    const out =
      px < margin ||
      py < margin ||
      px + this.cellSize > this.viewW - margin ||
      py + this.cellSize > this.viewH - margin;
    if (!out) return;
    this.pan.x += this.viewW / 2 - (px + this.cellSize / 2);
    this.pan.y += this.viewH / 2 - (py + this.cellSize / 2);
    this._clampPan();
  }

  /* ---------------------------------------------------------------- */
  /* Drawing                                                           */
  /* ---------------------------------------------------------------- */

  _scheduleDraw() {
    if (this._raf !== null) return;
    this._raf = window.requestAnimationFrame(() => {
      this._raf = null;
      this._draw();
    });
  }

  _label(value) {
    if (value === INT64_MAX) return 'MAX';
    if (value === INT64_MIN) return 'MIN';
    if (value === 0n) return '0';
    return value.toString();
  }

  _shortLabel(value, maxWidth, fontSize) {
    let label = this._label(value);
    if (label === 'MAX' || label === 'MIN' || label.length <= 7) return label;
    // Approximate: one em is roughly the width of a digit in monospace.
    const fits = maxWidth / fontSize;
    if (label.length <= fits) return label;
    try {
      const abs = value < 0n ? -value : value;
      if (abs >= 100000n) {
        const exp = Number(value).toExponential(1); // e.g. 9.2e+18
        const compact = exp.replace('e+', 'e');
        if (compact.length <= fits + 1) return compact;
      }
    } catch {
      /* fall through to ellipsis */
    }
    return '…';
  }

  _draw() {
    if (!this._visible || !this.viewW || !this.viewH) return;
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // Soft backdrop glow.
    const bg = ctx.createRadialGradient(
      this.viewW * 0.5,
      this.viewH * 0.36,
      10,
      this.viewW * 0.5,
      this.viewH * 0.5,
      Math.max(this.viewW, this.viewH) * 0.75
    );
    bg.addColorStop(0, 'rgba(18, 45, 78, 0.55)');
    bg.addColorStop(1, 'rgba(4, 10, 19, 0.1)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    if (!this.hasData || !this.cells) return;

    const cell = this.cellSize;
    const { originX, originY, gridW, gridH } = this._geometry();
    const colStart = Math.max(0, Math.floor((0 - originX) / cell));
    const colEnd = Math.min(this.width - 1, Math.ceil((this.viewW - originX) / cell));
    const rowStart = Math.max(0, Math.floor((0 - originY) / cell));
    const rowEnd = Math.min(this.height - 1, Math.ceil((this.viewH - originY) / cell));

    if (colEnd < colStart || rowEnd < rowStart) {
      this._drawOffscreenHint(gridW, gridH);
      return;
    }

    const tiny = cell < 12;
    const showText = cell >= 18;
    const gap = tiny ? Math.max(0.5, cell * 0.06) : Math.max(2, Math.min(7, cell * 0.055));
    const radius = tiny ? 0 : clamp(cell * 0.14, 3, 16);
    const fontSize = Math.min(20, Math.max(8, cell * 0.245));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${fontSize}px "Cascadia Code", "JetBrains Mono", Consolas, monospace`;

    // Grid frame for small matrices.
    if (!tiny) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.lineWidth = 1;
      const frameX = originX - 8;
      const frameY = originY - 8;
      const frameW = clamp(gridW + 16, 0, 1e6);
      const frameH = clamp(gridH + 16, 0, 1e6);
      if (frameW < 2000000 && frameH < 2000000) {
        this._roundRect(ctx, frameX, frameY, frameW, frameH, clamp(cell * 0.18, 6, 20));
        ctx.stroke();
      }
      ctx.restore();
    }

    for (let row = rowStart; row <= rowEnd; row++) {
      for (let col = colStart; col <= colEnd; col++) {
        const index = row * this.width + col;
        if (row === this.y && col === this.x) continue;
        const value = this.cells[index];
        const x = originX + col * cell + gap / 2;
        const y = originY + row * cell + gap / 2;
        const size = cell - gap;

        if (tiny) {
          // Fast path for very large matrices: simple flat blocks.
          let color;
          if (value === 0n) color = '#0b1a2d';
          else if (value === INT64_MAX) color = '#12253f';
          else if (value > 0n) color = '#0e3a4a';
          else color = '#3a1d3b';
          ctx.fillStyle = color;
          ctx.fillRect(x, y, size, size);
          continue;
        }

        let fill;
        let stroke;
        let text;
        if (value === 0n) {
          fill = '#0a1728';
          stroke = 'rgba(71, 103, 138, 0.28)';
          text = '#4d6684';
        } else if (value === INT64_MAX) {
          fill = '#0e2038';
          stroke = 'rgba(99, 145, 199, 0.32)';
          text = '#94b6dd';
        } else if (value < 0n) {
          fill = 'rgba(68, 27, 65, 0.78)';
          stroke = 'rgba(244, 114, 182, 0.38)';
          text = '#f9a8d4';
        } else if (value <= 0xffffn) {
          fill = 'rgba(11, 58, 72, 0.8)';
          stroke = 'rgba(45, 212, 191, 0.36)';
          text = '#5eead4';
        } else {
          fill = 'rgba(28, 47, 92, 0.82)';
          stroke = 'rgba(129, 140, 248, 0.4)';
          text = '#a5b4fc';
        }

        ctx.beginPath();
        ctx.fillStyle = fill;
        this._roundRect(ctx, x, y, size, size, radius);
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(0.8, Math.min(1.4, cell * 0.025));
        ctx.stroke();

        if (showText) {
          let label = this._label(value);
          ctx.fillStyle = text;
          const maxTextW = size - 8;
          if (ctx.measureText(label).width > maxTextW) {
            label = this._shortLabel(value, maxTextW, fontSize);
          }
          ctx.fillText(label, x + size / 2, y + size / 2 + fontSize * 0.04, maxTextW);
        }
      }
    }

    // Pointer cell — always drawn last, with a glow so it is obvious.
    if (this.x >= colStart && this.x <= colEnd && this.y >= rowStart && this.y <= rowEnd) {
      this._drawPointerCell(originX, originY, cell, gap);
    } else {
      this._drawOffscreenHint(gridW, gridH);
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    if (w <= 0 || h <= 0) return;
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  _drawPointerCell(originX, originY, cell, gap) {
    const ctx = this.ctx;
    const x = originX + this.x * cell + gap / 2;
    const y = originY + this.y * cell + gap / 2;
    const size = cell - gap;
    const index = this.y * this.width + this.x;
    const value = this.cells ? this.cells[index] : 0n;
    const radius = cell < 12 ? Math.max(1, cell * 0.16) : clamp(cell * 0.14, 4, 16);

    ctx.save();
    ctx.shadowColor = 'rgba(34, 211, 238, 0.85)';
    ctx.shadowBlur = Math.min(30, Math.max(8, cell * 0.5));
    const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
    gradient.addColorStop(0, '#0ea5c4');
    gradient.addColorStop(0.55, '#2563eb');
    gradient.addColorStop(1, '#7c3aed');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    this._roundRect(ctx, x, y, size, size, radius);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = '#a5f3fc';
    ctx.lineWidth = Math.max(1.6, Math.min(3.2, cell * 0.045));
    ctx.beginPath();
    this._roundRect(ctx, x, y, size, size, radius);
    ctx.stroke();

    if (cell >= 16) {
      const fontSize = Math.min(22, Math.max(9, cell * 0.25));
      ctx.font = `700 ${fontSize}px "Cascadia Code", "JetBrains Mono", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const maxTextW = size - 8;
      let label = this._label(value);
      if (ctx.measureText(label).width > maxTextW) {
        label = this._shortLabel(value, maxTextW, fontSize);
      }
      ctx.shadowColor = 'rgba(4, 12, 28, 0.8)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = '#f8fbff';
      ctx.fillText(label, x + size / 2, y + size / 2 + fontSize * 0.04, maxTextW);
    }
    ctx.restore();
  }

  _drawOffscreenHint(gridW, gridH) {
    const ctx = this.ctx;
    const { originX, originY } = this._geometry();
    // Draw a compact edge marker pointing toward the pointer cell.
    const px = originX + this.x * this.cellSize + this.cellSize / 2;
    const py = originY + this.y * this.cellSize + this.cellSize / 2;
    const cx = clamp(px - originX, 0, gridW);
    const cy = clamp(py - originY, 0, gridH);
    const sx = clamp(originX + cx, 16, this.viewW - 16);
    const sy = clamp(originY + cy, 16, this.viewH - 16);
    ctx.save();
    ctx.fillStyle = 'rgba(103, 232, 249, 0.85)';
    ctx.shadowColor = 'rgba(34, 211, 238, 0.9)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
