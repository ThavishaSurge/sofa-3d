// 360° viewer core – shows one image per angle and swaps the image set when the shopper picks
// another fabric / colour / size. Frames are transparent, so the background colour is drawn here.
import { spinFor, FRAME_SIZES } from '/shared/spins.js';

export const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const SIZES = Object.entries(FRAME_SIZES).sort((a, b) => a[1] - b[1]);
const MAX_ZOOM = 4;
const mod = (n, m) => ((n % m) + m) % m;

export class SpinViewer {
  constructor(container, config, opts = {}) {
    this.container = container;
    this.config = config;
    this.opts = opts;
    this.onChange = opts.onChange || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.onProgress = opts.onProgress || (() => {});
    this.images = new Map(); // url -> { img, ready, promise }
    this.spin = null;
    this.frame = Math.max(0, Number(config.viewer?.startFrame) || 0);
    this.view = { zoom: 1, x: 0, y: 0 }; // x/y: pan in CSS px from the centre
    this.applySeq = 0;
    this.selections = {};
    this.#initSelections();
    this.#initStage();
  }

  // ---------------- selections ----------------
  #initSelections() {
    const sel = { ...(this.config.defaults || {}) };
    for (const opt of this.config.options || []) {
      if (!opt.values?.length) continue;
      if (!opt.values.some((v) => v.id === sel[opt.id])) sel[opt.id] = opt.values[0].id;
    }
    this.selections = sel;
  }

  findOption(key) {
    const n = norm(key);
    return (this.config.options || []).find((o) => o.id === key || norm(o.name) === n);
  }

  findValue(opt, key) {
    const n = norm(key);
    return opt.values.find((v) => v.id === key || norm(v.name) === n || (v.aliases || []).some((a) => norm(a) === n));
  }

  /** Select a Shopify variant by id. Returns false if the id is not mapped. */
  setVariant(variantId) {
    if (variantId == null || variantId === '') return false;
    const v = (this.config.variants || []).find((x) => x.id && String(x.id) === String(variantId));
    if (!v) return false;
    this.selections = { ...this.selections, ...v.selections };
    this.apply();
    return true;
  }

  /** Select by option name/value name, e.g. {Fabric:'Linen', Colour:'Grey'}. Returns list of unmatched keys. */
  setOptions(map = {}) {
    const unmatched = [];
    const next = { ...this.selections };
    for (const [k, val] of Object.entries(map)) {
      const opt = this.findOption(k);
      const v = opt && this.findValue(opt, val);
      if (v) next[opt.id] = v.id; else unmatched.push(`${k}=${val}`);
    }
    this.selections = next;
    this.apply();
    return unmatched;
  }

  matchingVariantId() {
    const v = (this.config.variants || []).find((x) => x.id &&
      Object.entries(x.selections || {}).every(([o, val]) => this.selections[o] === val) && Object.keys(x.selections || {}).length);
    return v ? v.id : null;
  }

  selectedValues() {
    const out = [];
    for (const opt of this.config.options || []) {
      const v = opt.values.find((x) => x.id === this.selections[opt.id]);
      if (v) out.push({ option: opt, value: v });
    }
    return out;
  }

  // ---------------- images ----------------
  // smallest stored width that covers `px` device pixels
  #size(px) {
    return (SIZES.find(([, w]) => w >= px) || SIZES.at(-1))[0];
  }
  // while turning, a slightly soft image is invisible, so the spin uses a smaller file than a still view
  #spinSize() { return this.#size(this.cssW * this.dpr * 0.75); }
  #stillSize() { return this.#size(this.cssW * this.dpr * this.view.zoom); }
  #url(frameUrl, size) { return size === 'l' ? frameUrl : `${frameUrl}${frameUrl.includes('?') ? '&' : '?'}s=${size}`; }

  #load(url) {
    let e = this.images.get(url);
    if (!e) {
      const img = new Image();
      img.decoding = 'async';
      e = { img, ready: false };
      e.promise = new Promise((resolve, reject) => {
        img.onload = () => img.decode().catch(() => {}).then(() => { e.ready = true; this.#schedule(); resolve(img); });
        img.onerror = () => { this.images.delete(url); reject(new Error('Could not load image')); };
      });
      e.promise.catch(() => {});
      img.src = url;
      this.images.set(url, e);
    }
    return e.promise;
  }
  #ready(url) { return this.images.get(url)?.ready ? this.images.get(url).img : null; }

  // load every angle, nearest to the current one first, so the spin works around where the shopper starts
  #preload(spin) {
    const size = this.#spinSize(), n = spin.frames.length;
    const order = [];
    for (let d = 0; order.length < n; d++) {
      order.push(mod(this.frame + d, n));
      if (d && order.length < n) order.push(mod(this.frame - d, n));
    }
    let done = 0;
    for (const i of order) {
      this.#load(this.#url(spin.frames[i], size)).finally(() => {
        if (this.spin === spin) this.onProgress(++done, n);
      });
    }
  }

  // ---------------- stage ----------------
  #initStage() {
    const c = (this.canvas = document.createElement('canvas'));
    c.tabIndex = 0;
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', '360° view – drag or use the arrow keys to turn');
    c.style.cssText = 'display:block;width:100%;height:100%;outline:none;touch-action:pan-y;cursor:grab';
    this.container.appendChild(c);
    this.ctx = c.getContext('2d');
    this.background = this.opts.background ?? this.config.viewer?.background ?? '#ffffff';
    this.autoRotate = !!(this.opts.autoRotate ?? this.config.viewer?.autoRotate);
    this.direction = this.config.viewer?.reverse ? -1 : 1;

    const resize = () => {
      this.dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.cssW = this.container.clientWidth || 1;
      this.cssH = this.container.clientHeight || 1;
      c.width = Math.round(this.cssW * this.dpr);
      c.height = Math.round(this.cssH * this.dpr);
      this.#clampPan();
      this.#draw();
      this.#idleSoon();
    };
    new ResizeObserver(resize).observe(this.container);
    resize();

    // ---- pointer: one finger/mouse turns (or pans when zoomed in), two fingers pinch-zoom ----
    const pts = new Map();
    let drag = null, pinch = null;
    c.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.#stopMotion();
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.view.zoom };
        drag = null;
      } else if (pts.size === 1) {
        drag = { x: e.clientX, y: e.clientY, acc: 0, v: 0, t: performance.now() };
        c.style.cursor = 'grabbing';
      }
      this.opts.onInteract?.();
    });
    c.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const r = c.getBoundingClientRect();
        this.zoomTo(pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now();
      drag.x = e.clientX; drag.y = e.clientY;
      if (this.view.zoom > 1.01) {
        this.view.x += dx; this.view.y += dy;
        this.#clampPan();
        this.#schedule();
      } else {
        drag.acc += dx;
        drag.acc = this.#turn(drag.acc);
        const dt = Math.max(1, now - drag.t);
        drag.v = drag.v * 0.6 + (dx / dt) * 0.4; // px per ms, smoothed
      }
      drag.t = now;
    });
    const end = (e) => {
      if (!pts.delete(e.pointerId)) return;
      c.style.cursor = 'grab';
      if (pts.size < 2) pinch = null;
      if (drag && pts.size === 0) {
        if (this.view.zoom <= 1.01 && Math.abs(drag.v) > 0.25 && performance.now() - drag.t < 80) this.#coast(drag.v);
        else this.#idleSoon();
        drag = null;
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('dblclick', (e) => {
      const r = c.getBoundingClientRect();
      if (this.view.zoom > 1.01) this.resetView(); else this.zoomTo(2.5, e.clientX - r.left, e.clientY - r.top);
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      const r = c.getBoundingClientRect();
      // ctrlKey = trackpad pinch, which sends small deltas
      this.zoomTo(this.view.zoom * Math.exp(-Math.max(-1, Math.min(1, px * (e.ctrlKey ? 0.01 : 0.0015)))), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    c.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        this.#stopMotion();
        this.step((e.key === 'ArrowRight' ? 1 : -1) * this.direction);
        this.#idleSoon();
      }
    });

    if (this.autoRotate) this.#startAutoRotate();
  }

  // turn by whole frames for a horizontal drag distance; returns the distance not used yet
  #turn(acc) {
    const n = this.spin?.frames.length;
    if (!n) return 0;
    const perFrame = Math.max(4, this.cssW / n / 0.8); // ~0.8 turns across the width
    const steps = Math.trunc(acc / perFrame);
    if (steps) this.step(steps * this.direction);
    return acc - steps * perFrame;
  }

  /** Move by n angles (positive = next frame). */
  step(n) {
    const len = this.spin?.frames.length;
    if (!len || !n) return;
    this.frame = mod(this.frame + n, len);
    this.#schedule();
  }

  #coast(v) {
    let acc = 0, last = performance.now();
    const tick = (t) => {
      const dt = Math.min(50, t - last);
      last = t;
      acc = this.#turn(acc + v * dt);
      v *= Math.exp(-dt / 280);
      if (Math.abs(v) > 0.03) this.motion = requestAnimationFrame(tick);
      else { this.motion = null; this.#idleSoon(); }
    };
    this.motion = requestAnimationFrame(tick);
  }

  #startAutoRotate() {
    let last = performance.now();
    const tick = (t) => {
      if (t - last > 110) { last = t; if (this.spin && this.#ready(this.#url(this.spin.frames[mod(this.frame + 1, this.spin.frames.length)], this.#spinSize()))) this.step(1); }
      this.motion = requestAnimationFrame(tick);
    };
    this.motion = requestAnimationFrame(tick);
  }

  #stopMotion() {
    if (this.motion) cancelAnimationFrame(this.motion);
    this.motion = null;
    this.autoRotate = false;
    clearTimeout(this.idleTimer);
  }

  // once the view stops moving, fetch the sharper image for the angle on screen
  #idleSoon() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.motion || !this.spin) return;
      const size = this.#stillSize();
      if (size !== this.#spinSize()) this.#load(this.#url(this.spin.frames[this.frame], size));
    }, 180);
  }

  /** Zoom to a level (1 = whole product), keeping the point under (x, y) CSS px in place. */
  zoomTo(z, x = this.cssW / 2, y = this.cssH / 2) {
    z = Math.max(1, Math.min(MAX_ZOOM, z));
    const k = z / this.view.zoom;
    // the point under the cursor stays put: pan is relative to the centre
    this.view.x = (this.view.x - (x - this.cssW / 2)) * k + (x - this.cssW / 2);
    this.view.y = (this.view.y - (y - this.cssH / 2)) * k + (y - this.cssH / 2);
    this.view.zoom = z;
    if (z <= 1.001) this.view.x = this.view.y = 0;
    this.#clampPan();
    // zoomed in, a one-finger drag pans instead of scrolling the page
    this.canvas.style.touchAction = z > 1.01 ? 'none' : 'pan-y';
    this.#schedule();
    this.#idleSoon();
  }

  zoom(factor) { this.#stopMotion(); this.zoomTo(this.view.zoom / factor); }

  resetView() {
    this.zoomTo(1);
  }
  resetCamera() { this.resetView(); } // name kept for the postMessage API

  #clampPan() {
    const r = this.#fit();
    if (!r) return;
    const mx = Math.max(0, (r.w * this.view.zoom - this.cssW) / 2), my = Math.max(0, (r.h * this.view.zoom - this.cssH) / 2);
    this.view.x = Math.max(-mx, Math.min(mx, this.view.x));
    this.view.y = Math.max(-my, Math.min(my, this.view.y));
  }

  // the frame fitted inside the stage at zoom 1, in CSS px
  #fit() {
    const img = this.#current() || this.lastImg;
    if (!img) return null;
    const s = Math.min(this.cssW / img.naturalWidth, this.cssH / img.naturalHeight);
    return { w: img.naturalWidth * s, h: img.naturalHeight * s };
  }

  // the best loaded image for the angle on screen: sharp one if ready, else the spin size,
  // else the nearest angle that has loaded (so a fast drag never shows a blank stage)
  #current() {
    const s = this.spin;
    if (!s) return null;
    const n = s.frames.length, spin = this.#spinSize();
    const sharp = this.#ready(this.#url(s.frames[this.frame], this.#stillSize()));
    if (sharp) return sharp;
    for (let d = 0; d <= n / 2; d++) {
      const a = this.#ready(this.#url(s.frames[mod(this.frame + d, n)], spin)) || this.#ready(this.#url(s.frames[mod(this.frame - d, n)], spin));
      if (a) return a;
    }
    return null;
  }

  #schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = null; this.#draw(); });
  }

  #draw() {
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (this.background && this.background !== 'transparent') {
      ctx.fillStyle = this.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const img = this.#current() || this.lastImg;
    if (!img) return;
    this.lastImg = img;
    const r = this.#fit(), z = this.view.zoom;
    const w = r.w * z, h = r.h * z;
    const x = (this.cssW - w) / 2 + this.view.x, y = (this.cssH - h) / 2 + this.view.y;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, w, h);
    this.drawn = (this.drawn || 0) + 1;
  }

  // ---------------- apply ----------------
  async apply() {
    const seq = ++this.applySeq;
    const spin = spinFor(this.config.spins, this.selections);
    if (!spin) {
      this.spin = null;
      this.lastImg = null;
      this.#draw();
      this.onStatus('error', 'No 360° view for this option yet');
      this.onChange(this.state());
      return;
    }
    if (spin === this.spin) { this.onChange(this.state()); return; }
    // keep the same angle when the shopper switches colour
    const frame = this.spin ? Math.round((this.frame / this.spin.frames.length) * spin.frames.length) % spin.frames.length
      : Math.min(this.frame, spin.frames.length - 1);
    this.onStatus('loading');
    try {
      // the old image stays on screen until the new angle has loaded – no flash between colours
      await this.#load(this.#url(spin.frames[frame], this.#spinSize()));
      if (seq !== this.applySeq) return;
      this.spin = spin;
      this.frame = frame;
      this.lastImg = null;
      this.#clampPan();
      this.#draw();
      this.onStatus('ready');
      this.#preload(spin);
      this.#idleSoon();
      this.onChange(this.state());
    } catch (err) {
      if (seq === this.applySeq) this.onStatus('error', err.message || String(err));
    }
  }

  /** Snapshot used by the parent page and by tests. */
  state() {
    return {
      selections: Object.fromEntries(this.selectedValues().map(({ option, value }) => [option.name, value.name])),
      variantId: this.matchingVariantId(),
      spinId: this.spin?.id || null,
      spin: this.spin?.name || null,
      frame: this.frame,
      frames: this.spin?.frames.length || 0,
    };
  }
}
