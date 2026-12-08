/* ============================================================
   ADDON DASHBOARD FRAMEWORK
   ------------------------------------------------------------
   The shared presentation layer behind the five facility
   dashboards (PARKFLOW, AQUAFLOW, SORTFLOW, FROSTCORE, SOLARIS).

   It renders a polished industrial operations console over the
   EXACT original infrastructure twins — the real classes from
   web/js/infrastructures/*.js are instantiated headlessly against
   the platform's SceneView replica (game/twinhost.js), so the 3D
   model, the simulation engine, the sensors, the alarms, the
   equipment states and the saved configuration are the originals.
   Nothing here re-implements a twin; only the presentation is new.

   Per-facility behaviour lives in a small spec object (see
   dashboards/<name>.js): KPI bindings, control sections, the
   facility-specific side panel and the status strip. This module
   owns the shell: renderer, lighting rig, camera presets, picking,
   the live simulation loop, the event/alarm centre, settings and
   persistence.
   ============================================================ */
import * as THREE from 'three';
import { SceneView } from '../core/scene.js';
import { REGISTRY } from '../core/registry.js';
import { storage } from '../core/storage.js';
import { createHeadlessTwin, createStubHost } from '../game/twinhost.js';
import { createTwinBus, ADAPTERS } from '../game/twinlink.js';

export const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return n;
};

export function fmtNum(v, digits = 1) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  const n = +v;
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 10000) return Math.round(n).toLocaleString('en-US');
  return n.toFixed(digits);
}

export function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

const SEV_TONE = { critical: 'danger', danger: 'danger', high: 'danger', warning: 'warn', warn: 'warn', medium: 'warn', low: 'info', info: 'info' };

/* ============================================================
   AddonDashboard — the shared console shell
   ============================================================ */
export default class AddonDashboard {
  constructor(host, spec) {
    this.host = host;
    this.spec = spec;
    this.root = host?.root || document.getElementById('app') || document.body;
    this.meta = { id: spec.id, code: spec.code, name: spec.name, description: spec.description || '' };
    this.destroyed = false;
    this.paused = false;
    this.speed = 1;
    this.frame = 0;
    this.selectedId = null;
    this._controlSyncers = [];
    this._acc = { ui: 0, alarm: 0, vis: 0 };
  }

  /* ---------------- persistence (dashboard preferences only —
     the twin's own config is saved by the twin) ---------------- */
  loadConfig() {
    const saved = storage.get(`idt.${this.spec.id}.config`, null) || {};
    this._hasSavedCam = !!(saved.cam && Array.isArray(saved.cam.pos));
    return {
      cam: this._hasSavedCam ? saved.cam : { ...(this.spec.camera || { pos: [26, 20, 30], target: [0, 2, 0] }) },
      speed: +saved.speed > 0 ? +saved.speed : 1,
      rails: saved.rails || { left: true, right: true },
      panel: saved.panel || null,
    };
  }

  saveConfig(notify = false) {
    if (this.destroyed) return;
    try {
      if (this.camera && this.controls) {
        this.config.cam = {
          pos: this.camera.position.toArray().map(v => +v.toFixed(1)),
          target: this.controls.target.toArray().map(v => +v.toFixed(1)),
        };
      }
      this.config.speed = this.speed;
      storage.set(`idt.${this.spec.id}.config`, this.config);
    } catch (e) { console.warn('addon save failed', e); }
  }

  /* ---------------- lifecycle ---------------- */
  async mount() {
    this.config = this.loadConfig();
    this._injectStyles();
    this._buildShell();
    this._initThree();
    await this._loadTwin();
    this._buildPanels();
    this._bindInput();
    this._start();
    /* first run — frame the original model exactly (no hand-typed camera) */
    if (this._hasSavedCam) {
      const c = this.config.cam;
      this.camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
      this.controls.target.set(c.target?.[0] ?? 0, c.target?.[1] ?? 2, c.target?.[2] ?? 0);
      this.controls.update();
    } else {
      this.setView('fit');
    }
    this.toast(`${this.spec.name} — ${this.spec.facilityLabel || ''} online. Original twin models and live engine loaded.`, 'ok', 5200);
    return this;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearInterval(this._saveTimer);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKey);
    try { this.saveConfig(); } catch { /* ignore */ }
    try { this.inst?.saveConfig?.(false); } catch { /* ignore */ }
    try { this._busUnsub?.(); } catch { /* ignore */ }
    try { this.bus?.close(); } catch { /* ignore */ }
    if (window.__TWINBUS__ === this.bus) delete window.__TWINBUS__;
    try { this.controls?.dispose(); } catch { /* ignore */ }
    try { this.sceneView?.dispose(); } catch { /* ignore */ }
    document.getElementById('addon-style')?.remove();
    this.root.innerHTML = '';
  }

  /* ---------------- the REAL twin ---------------- */
  async _loadTwin() {
    const reg = REGISTRY.find(r => r.id === this.spec.facilityId);
    if (!reg) throw new Error(`Unknown facility ${this.spec.facilityId}`);
    const mod = await reg.loader();
    const stub = createStubHost();
    this.inst = createHeadlessTwin(mod.default, stub, this.sceneView);
    this.adapter = new ADAPTERS[this.spec.facilityId](this.inst);
    this.speed = this.inst.speed || 1;

    this.world = this.sceneView.world;
    this.world.updateMatrixWorld(true);

    /* the control room's sky + fog, from the twin's own metadata */
    this.sceneView.setBackground(this.inst.meta?.sceneBackground ?? 0x050b12, this.inst.meta?.fogDensity ?? 0.0045);

    /* the control room's mount hook — initial occupancy, seeded line
       state, site-ready events (the original control room runs it too) */
    try { this.inst.onAfterMount?.(); } catch (e) { console.warn('onAfterMount failed', e); }

    /* live bridge: a co-open simulator control room mirrors this
       dashboard's commands, and this dashboard mirrors theirs */
    try {
      this.bus = createTwinBus();
      window.__TWINBUS__ = this.bus;
      this._busUnsub = this.bus.subscribe((msg) => {
        if (!msg || msg.type !== 'command' || msg.facility !== this.inst.id) return;
        try { this._applyBusCommand(msg.cmd); } catch (e) { console.warn('peer command failed', e); }
      });
    } catch { this.bus = null; }
  }

  _applyBusCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    if (cmd.type === 'config-patch') {
      try {
        Object.assign(this.inst.config, cmd.patch || {});
        this.inst.applyRuntimeConfig?.();
        this.inst.saveSoon?.();
      } catch { /* ignore */ }
      return;
    }
    if (cmd.type === 'twin-set') {
      const segs = String(cmd.path || '').split('.').filter(Boolean);
      if (!segs.length || segs.length > 4) return;
      let node = this.inst;
      for (let i = 0; i < segs.length - 1; i++) { node = node?.[segs[i]]; if (!node) return; }
      node[segs[segs.length - 1]] = cmd.value;
      try { this.inst.evaluateAlarms?.(); } catch { /* ignore */ }
      return;
    }
    if (cmd.type === 'twin-call') {
      const allowed = new Set(['clearBin', 'acknowledgeAlarm', 'acknowledgeAllAlarms', 'restartPump', 'setPump', 'evaluateAlarms', 'refreshLive', 'saveSoon', 'syncTime', 'fixAllWarnings']);
      if (!allowed.has(cmd.method)) return;
      try { this.inst[cmd.method]?.(...(cmd.args || [])); } catch { /* ignore */ }
    }
  }

  /* command the twin through the shared adapter vocabulary, then
     mirror it to any co-open control room and persist it */
  command(cmd) {
    let ok = false;
    try { ok = this.adapter.applyCommand(cmd) !== false; }
    catch (e) { console.warn('twin command failed', cmd?.type, e); this.toast('Command failed: ' + (e?.message || e), 'danger'); return false; }
    try {
      const live = this.adapter.liveFor?.(cmd);
      if (Array.isArray(live) && live.length) for (const lc of live) this.bus?.sendCommand(this.inst.id, lc, 'addon');
      else this.bus?.sendCommand(this.inst.id, cmd, 'addon');
      const patch = this.adapter.persistPatch?.();
      if (patch) this.bus?.sendCommand(this.inst.id, { type: 'config-patch', patch }, 'addon');
    } catch { /* ignore */ }
    try { this.inst.saveSoon?.(); } catch { /* ignore */ }
    this._refreshPanels(true);
    return ok;
  }

  /* ---------------- shell ---------------- */
  _buildShell() {
    const s = this.spec;
    this.rootEl = el('div', { class: 'adn-root', style: { '--accent': s.accent, '--accent-rgb': s.accentRgb } });
    this.root.innerHTML = '';
    this.root.appendChild(this.rootEl);

    this.header = el('header', { class: 'adn-header' });
    this.kpiRow = el('div', { class: 'adn-kpis' });
    this.leftRail = el('aside', { class: 'adn-rail adn-left' });
    this.rightRail = el('aside', { class: 'adn-rail adn-right' });
    this.viewport = el('div', { class: 'adn-viewport' });
    this.statusStrip = el('div', { class: 'adn-status' });

    this.body = el('div', { class: 'adn-body' }, this.leftRail, this.viewport, this.rightRail);
    this.rootEl.append(this.header, this.kpiRow, this.body, this.statusStrip);

    this._buildHeader();
    this._buildViewportChrome();
  }

  _buildHeader() {
    const s = this.spec;
    this.clockEl = el('b', { class: 'adn-clock' }, '--:--:--');
    this.stateEl = el('span', { class: 'adn-state' }, 'RUNNING');
    this.syncEl = el('span', { class: 'adn-sync' }, el('i', {}), 'LOCAL');
    this.healthEl = el('span', { class: 'adn-health' }, '—');

    const backBtn = el('button', { class: 'adn-btn', title: 'Back to main menu' }, '‹ MENU');
    backBtn.addEventListener('click', () => this.host?.closeInfrastructure?.());

    const setBtn = el('button', { class: 'adn-btn', title: 'Settings' }, '⚙ SETTINGS');
    setBtn.addEventListener('click', () => this.toggleSettings());

    const fullBtn = el('button', { class: 'adn-btn', title: 'Fullscreen' }, '⛶ FULL');
    fullBtn.addEventListener('click', () => this.toggleFullscreen());

    /* AI Operations Assistant — bound to the twin this dashboard drives */
    const aiBtn = el('button', { class: 'adn-btn', title: 'AI Operations Assistant' }, '✦ AI');
    aiBtn.addEventListener('click', () => {
      const a = window.__INFRA_ASSISTANT__;
      if (a?.openWithFacility) a.openWithFacility(this.spec.facilityId || this.inst?.id || null);
      else a?.open?.();
    });

    this.header.append(
      el('div', { class: 'adn-brand' },
        el('div', { class: 'adn-logo' }, s.short || s.name.slice(0, 4)),
        el('div', { class: 'adn-brandtext' },
          el('h1', {}, s.name),
          el('span', {}, s.facilityLabel || '')),
      ),
      el('div', { class: 'adn-code' }, s.code),
      el('div', { class: 'adn-headerstats' },
        this.stateEl, this.healthEl, el('span', { class: 'adn-sep' }), this.clockEl, this.syncEl),
      el('div', { class: 'adn-headeractions' }, aiBtn, backBtn, setBtn, fullBtn),
    );
  }

  _buildViewportChrome() {
    const mk = (label, title, fn) => {
      const b = el('button', { class: 'adn-cam', title }, label);
      b.addEventListener('click', fn);
      return b;
    };
    this.camBar = el('div', { class: 'adn-cambar' },
      mk('ISO', 'Isometric view', () => this.setView('iso')),
      mk('TOP', 'Top view', () => this.setView('top')),
      mk('FRONT', 'Front view', () => this.setView('front')),
      mk('SIDE', 'Side view', () => this.setView('side')),
      mk('FIT', 'Fit to view', () => this.setView('fit')),
      mk('FOCUS', 'Focus selected object', () => this.focusSelected()),
    );
    this.speedWrap = el('div', { class: 'adn-speed' });
    this.speedWrap.append(el('label', {}, 'SIM SPEED'));
    const sel = el('select', { class: 'adn-speedsel' },
      ...[0, 0.25, 0.5, 1, 2, 5, 10].map(v => el('option', { value: String(v), selected: v === this.speed }, v === 0 ? 'PAUSE' : `${v}×`)));
    sel.value = String(this.speed);
    sel.addEventListener('change', () => {
      const v = +sel.value;
      this.paused = v === 0;
      this.speed = v === 0 ? (this.speed || 1) : v;
      this.inst.speed = this.speed;
      this.inst.saveSoon?.();
      this.bus?.sendCommand(this.inst.id, { type: this.paused ? 'pause' : 'set-speed', value: this.speed }, 'addon');
      this._refreshPanels(true);
    });
    this.speedSel = sel;
    this.speedWrap.append(sel);

    this.inspector = el('div', { class: 'adn-inspector' });
    this.inspector.style.display = 'none';

    this.viewport.append(this.camBar, this.speedWrap, this.inspector);
  }

  /* ---------------- three.js ---------------- */
  _initThree() {
    this.canvasWrap = el('div', { class: 'adn-canvas' });
    this.viewport.insertBefore(this.canvasWrap, this.viewport.firstChild);

    /* The platform's REAL SceneView — the same renderer, colour pipeline,
       lighting rig, camera, controls and picking used by every facility
       control room. The twin is mounted straight into it, so the add-on
       dashboard is pixel-for-pixel the original scene. */
    const canvas = document.createElement('canvas');
    canvas.className = 'adn-canvas-el';
    this.canvasWrap.appendChild(canvas);
    this.sceneView = new SceneView(canvas);
    this.scene = this.sceneView.scene;
    this.camera = this.sceneView.camera;
    this.controls = this.sceneView.controls;
    this.renderer = this.sceneView.renderer;
    this.world = this.sceneView.world;

    this.sceneView.onSelect = (id) => {
      if (id) this.selectObject(id);
      else this.closeInspector();
    };
    this.sceneView.onDoubleClick = (id, root) => {
      this.selectObject(id);
      if (root) this.sceneView.focusObject(root);
    };

    this._onResize = () => this.sceneView?.resize();
    window.addEventListener('resize', this._onResize);
  }

  /* ---------------- camera presets ---------------- */
  setView(kind) {
    const sv = this.sceneView;
    if (!sv) return;
    if (kind === 'fit') sv.fitAll(this.inst?.meta?.fitPadding ?? 1.3, true);
    else sv.setView(kind);
  }

  _flyTo(pos, target) {
    this.sceneView?.animateCamera(pos, target, 520);
  }

  focusSelected() {
    const spec = this.inst?.scene?.interactives?.get(this.selectedId);
    if (!spec?.root) { this.toast('Select an object in the scene first.', 'info'); return; }
    this.sceneView?.focusObject(spec.root);
  }

  /* ---------------- input + picking ---------------- */
  _bindInput() {
    /* picking is handled by the platform SceneView (onSelect → selectObject) */
    this._onKey = (e) => this._key(e);
    window.addEventListener('keydown', this._onKey);
  }

  _key(e) {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') { this.closeSettings(); this.closeInspector(); return; }
    if (e.key === ' ') { e.preventDefault(); this.togglePause(); return; }
    if (e.key.toLowerCase() === 'f') this.toggleFullscreen();
  }

  togglePause() {
    this.paused = !this.paused;
    this.speedSel.value = this.paused ? '0' : String(this.speed);
    this.bus?.sendCommand(this.inst.id, { type: this.paused ? 'pause' : 'resume' }, 'addon');
    this.toast(this.paused ? 'Simulation paused' : 'Simulation resumed', 'info', 1800);
  }

  _pick(event) {
    const hit = this.sceneView?.pick?.(event);
    if (hit?.id) this.selectObject(hit.id);
    else this.closeInspector();
  }

  selectObject(id) {
    this.selectedId = id;
    const obj = this.inst?.objects?.get(id);
    if (!obj) return this.closeInspector();
    /* the ORIGINAL inspector: the twin's own getObjectInspector() spec,
       with its live fields and its real control closures */
    let spec = null;
    try {
      spec = obj.kind === 'sensor'
        ? this.inst.sensorInspector(obj)
        : (this.inst.getObjectInspector?.(obj) || this.inst.defaultInspector?.(obj));
    } catch (e) { console.warn('inspector failed', e); }
    if (!spec) return this.closeInspector();
    this.inspector.style.display = '';
    this.inspector.innerHTML = '';

    const badge = typeof spec.badge === 'function' ? spec.badge() : spec.badge;
    this.inspector.append(
      el('div', { class: 'adn-instop' },
        el('div', { class: 'adn-institle' }, spec.title || obj.label || obj.id),
        el('button', { class: 'adn-insclose', title: 'Close' }, '✕'),
      ),
      spec.subtitle ? el('div', { class: 'adn-insid' }, spec.subtitle) : el('div', { class: 'adn-insid' }, obj.id),
      badge?.text ? el('div', { class: `adn-insbadge tone-${badge.tone || 'info'}` }, badge.text) : null,
    );

    for (const f of spec.fields || []) {
      let v = f.value;
      try { if (typeof v === 'function') v = v(); } catch { v = '—'; }
      if (v === null || v === undefined) continue;
      this.inspector.appendChild(el('div', { class: 'adn-insrow' }, el('span', {}, f.label), el('b', {}, String(v))));
    }

    for (const sec of spec.sections || []) {
      this.inspector.appendChild(el('div', { class: 'adn-inssec' }, sec.title));
      for (const c of sec.controls || []) this.inspector.appendChild(this._inspectorControl(c));
    }
    if (spec.note) this.inspector.appendChild(el('p', { class: 'adn-insnote' }, spec.note));

    this.inspector.querySelector('.adn-insclose').addEventListener('click', () => this.closeInspector());
  }

  /* an inspector control from the twin's own inspector spec */
  _inspectorControl(c) {
    if (!c) return el('div');
    switch (c.type) {
      case 'toggle': {
        const input = el('input', { type: 'checkbox' });
        try { input.checked = !!c.value; } catch { /* ignore */ }
        const lab = el('label', { class: 'adn-toggle' }, input, el('span', {}, c.label));
        input.addEventListener('change', () => {
          try { c.onChange?.(input.checked); } catch (e) { console.warn(e); }
          try { this.inst.saveSoon?.(); } catch { /* ignore */ }
          this._refreshPanels(true);
        });
        return lab;
      }
      case 'button': {
        const b = el('button', { class: 'adn-ctl adn-btn' }, c.label);
        b.addEventListener('click', () => {
          try { c.onClick?.(); } catch (e) { this.toast('Action failed: ' + (e?.message || e), 'danger'); }
          try { this.inst.saveSoon?.(); } catch { /* ignore */ }
          this._refreshPanels(true);
        });
        return b;
      }
      case 'slider': {
        const out = el('b', { class: 'adn-sliderout' }, '');
        const input = el('input', { type: 'range', class: 'adn-slider', min: String(c.min ?? 0), max: String(c.max ?? 100), step: String(c.step ?? 1) });
        const sync = () => {
          try {
            const v = typeof c.value === 'function' ? c.value() : c.value;
            input.value = String(v);
            out.textContent = `${v}${c.unit ? ' ' + c.unit : ''}`;
          } catch { /* ignore */ }
        };
        input.addEventListener('input', () => { out.textContent = `${input.value}${c.unit ? ' ' + c.unit : ''}`; });
        input.addEventListener('change', () => {
          try { c.onChange?.(+input.value); } catch (e) { console.warn(e); }
          try { this.inst.saveSoon?.(); } catch { /* ignore */ }
          sync();
        });
        this._controlSyncers.push(sync);
        sync();
        return el('label', { class: 'adn-ctlrow' }, el('span', {}, c.label), el('div', { class: 'adn-sliderwrap' }, input, out));
      }
      case 'number': {
        const input = el('input', { type: 'number', class: 'adn-select', min: String(c.min ?? 0), max: String(c.max ?? 9999), step: String(c.step ?? 1) });
        try { input.value = String(typeof c.value === 'function' ? c.value() : c.value); } catch { /* ignore */ }
        input.addEventListener('change', () => {
          try { c.onChange?.(+input.value); } catch (e) { console.warn(e); }
          try { this.inst.saveSoon?.(); } catch { /* ignore */ }
          this._refreshPanels(true);
        });
        return el('label', { class: 'adn-ctlrow' }, el('span', {}, c.label), input);
      }
      case 'row':
        return el('div', { class: 'adn-insrow' }, el('span', {}, c.label), el('b', {}, String(c.value ?? '')));
      case 'divider':
        return el('div', { class: 'adn-insdiv' });
      default:
        return el('div');
    }
  }

  closeInspector() {
    this.selectedId = null;
    this.inspector.style.display = 'none';
    this.inspector.innerHTML = '';
  }

  /* ---------------- panels ---------------- */
  /* the per-facility behaviour may live either on the subclass (kpis(),
     sections(), status(), health()) or in the spec object */
  _specFn(name) {
    if (typeof this[name] === 'function') return this[name].bind(this);
    if (this.spec && typeof this.spec[name] === 'function') return this.spec[name].bind(this.spec);
    return null;
  }

  _buildPanels() {
    const ctx = this.ctx();
    this.kpiCards = new Map();
    const kpiFn = this._specFn('kpis');
    const kpis = kpiFn ? kpiFn(ctx) : [];
    this.kpiRow.innerHTML = '';
    for (const k of kpis) {
      const valEl = el('b', { class: 'adn-kpival' }, '—');
      const card = el('div', { class: 'adn-kpi' },
        el('span', { class: 'adn-kpilabel' }, k.label),
        el('div', { class: 'adn-kpibody' }, valEl, k.unit ? el('i', {}, k.unit) : null),
        k.hint ? el('span', { class: 'adn-kpihint' }, k.hint) : null,
      );
      this.kpiRow.appendChild(card);
      this.kpiCards.set(k.id, { card, valEl, k });
    }

    /* left rail — the real operations controls */
    this.leftRail.innerHTML = '';
    const secFn = this._specFn('sections');
    const sections = secFn ? secFn(ctx) : [];
    for (const sec of sections) {
      const body = el('div', { class: 'adn-secbody' });
      for (const c of sec.controls || []) body.appendChild(this._control(c, ctx));
      this.leftRail.append(el('section', { class: 'adn-sec' },
        el('h3', {}, sec.title, sec.sub ? el('span', {}, sec.sub) : null),
        body));
    }

    /* right rail — facility panel + sensors + alarms + events */
    this.rightRail.innerHTML = '';
    const panelSpec = this.spec.panel || this.panel;
    if (panelSpec) {
      const p = el('section', { class: 'adn-sec' }, el('h3', {}, panelSpec.title));
      this.panelBody = el('div', { class: 'adn-panel' });
      p.appendChild(this.panelBody);
      this.rightRail.appendChild(p);
    }
    this.sensorBody = el('div', { class: 'adn-list' });
    this.rightRail.append(el('section', { class: 'adn-sec' }, el('h3', {}, 'SENSORS', el('span', {}, this.inst.sensorDefs.length)), this.sensorBody));
    this.alarmBody = el('div', { class: 'adn-list' });
    this.rightRail.append(el('section', { class: 'adn-sec' }, el('h3', {}, 'ACTIVE ALARMS', el('span', {}, '0')), this.alarmBody));
    this.eventBody = el('div', { class: 'adn-list' });
    this.rightRail.append(el('section', { class: 'adn-sec' }, el('h3', {}, 'EVENT LOG'), this.eventBody));

    this.statusStrip.innerHTML = '';
    this._refreshPanels(true);
  }

  _control(c, ctx) {
    if (!c) return el('div');
    switch (c.kind) {
      case 'button': {
        const b = el('button', { class: `adn-ctl adn-btn ${c.tone ? 'tone-' + c.tone : ''}` }, c.label);
        b.addEventListener('click', () => { try { c.run?.(this.ctx()); } catch (e) { this.toast('Action failed: ' + (e?.message || e), 'danger'); } });
        return b;
      }
      case 'toggle': {
        const input = el('input', { type: 'checkbox' });
        const lab = el('label', { class: 'adn-toggle' }, input, el('span', {}, c.label));
        const sync = () => { try { input.checked = !!c.get?.(this.ctx()); } catch { /* ignore */ } };
        input.addEventListener('change', () => { try { c.set?.(this.ctx(), input.checked); } catch (e) { this.toast('Action failed: ' + (e?.message || e), 'danger'); } sync(); });
        this._controlSyncers.push(sync);
        sync();
        return lab;
      }
      case 'select': {
        const sel = el('select', { class: 'adn-select' }, ...(c.options || []).map(o => el('option', { value: String(o.value) }, o.label)));
        const sync = () => { try { sel.value = String(c.get?.(this.ctx()) ?? ''); } catch { /* ignore */ } };
        sel.addEventListener('change', () => { try { c.set?.(this.ctx(), sel.value); } catch (e) { this.toast('Action failed: ' + (e?.message || e), 'danger'); } sync(); });
        this._controlSyncers.push(sync);
        sync();
        return el('label', { class: 'adn-ctlrow' }, el('span', {}, c.label), sel);
      }
      case 'slider': {
        const out = el('b', { class: 'adn-sliderout' }, '');
        const input = el('input', { type: 'range', class: 'adn-slider', min: String(c.min), max: String(c.max), step: String(c.step ?? 1) });
        const sync = () => {
          try {
            const v = c.get?.(this.ctx());
            input.value = String(v);
            out.textContent = c.format ? c.format(v) : String(v);
          } catch { /* ignore */ }
        };
        input.addEventListener('input', () => { out.textContent = c.format ? c.format(+input.value) : input.value; });
        input.addEventListener('change', () => { try { c.set?.(this.ctx(), +input.value); } catch (e) { this.toast('Action failed: ' + (e?.message || e), 'danger'); } sync(); });
        this._controlSyncers.push(sync);
        sync();
        return el('label', { class: 'adn-ctlrow' }, el('span', {}, c.label), el('div', { class: 'adn-sliderwrap' }, input, out));
      }
      case 'note':
        return el('p', { class: 'adn-note' }, c.text);
      default:
        return el('div');
    }
  }

  /* the live context every spec callback receives */
  ctx() {
    return {
      inst: this.inst,
      adapter: this.adapter,
      dash: this,
      command: (cmd) => this.command(cmd),
      call: (method, ...args) => {
        try { const r = this.inst[method]?.(...args); this.inst.saveSoon?.(); return r; }
        catch (e) { console.warn(method, e); return false; }
      },
      sensor: (id) => { try { return this.inst.sensorValue(id); } catch { return null; } },
      sensorStatus: (id) => { try { return this.inst.sensorStatus(id); } catch { return 'unknown'; } },
      cfg: this.inst.config,
    };
  }

  /* ---------------- live refresh ---------------- */
  _refreshPanels(force = false) {
    if (!this.inst) return;
    const ctx = this.ctx();

    /* KPI cards */
    const kpiFn = this._specFn('kpis');
    const kpis = kpiFn ? kpiFn(ctx) : [];
    for (const k of kpis) {
      const rec = this.kpiCards.get(k.id);
      if (!rec) continue;
      const text = k.value === null || k.value === undefined ? '—' : (typeof k.value === 'number' ? fmtNum(k.value, k.digits ?? 1) : String(k.value));
      if (rec.valEl.textContent !== text) rec.valEl.textContent = text;
      rec.valEl.className = 'adn-kpival' + (k.tone ? ' tone-' + k.tone : '');
      rec.card.classList.toggle('warn', k.tone === 'warn');
      rec.card.classList.toggle('danger', k.tone === 'danger');
    }

    /* control state */
    for (const s of this._controlSyncers) { try { s(); } catch { /* ignore */ } }

    /* facility panel */
    const panelSpec = this.spec.panel || this.panel;
    if (this.panelBody && panelSpec) {
      try {
        const node = panelSpec.render(ctx);
        if (node) { this.panelBody.innerHTML = ''; this.panelBody.appendChild(node); }
      } catch (e) { console.warn('panel render failed', e); }
    }

    /* sensors */
    this.sensorBody.innerHTML = '';
    for (const d of this.inst.sensorDefs) {
      let v = null, st = 'unknown';
      try { v = this.inst.sensorValue(d.id); st = this.inst.sensorStatus(d.id); } catch { /* ignore */ }
      this.sensorBody.appendChild(el('div', { class: `adn-srow ${st}` },
        el('span', { class: 'adn-sname' }, d.name || d.id),
        el('b', { class: `adn-sval tone-${st}` }, `${fmtNum(v, d.digits ?? 1)}${d.unit ? ' ' + d.unit : ''}`),
      ));
    }

    /* alarms */
    const alarms = [...this.inst.activeAlarms.values()].filter(a => !a.ack);
    const alarmHead = this.alarmBody.parentElement?.querySelector('h3 span');
    if (alarmHead) alarmHead.textContent = String(alarms.length);
    this.alarmBody.innerHTML = '';
    if (!alarms.length) this.alarmBody.appendChild(el('div', { class: 'adn-empty' }, 'No active alarms — systems nominal.'));
    for (const a of alarms) {
      const tone = SEV_TONE[a.severity] || 'warn';
      const row = el('div', { class: `adn-alarm tone-${tone}` },
        el('div', { class: 'adn-alarmtop' }, el('b', {}, a.title || a.id), el('i', {}, a.severity || 'warning')),
        el('span', {}, a.message || ''),
      );
      const ack = el('button', { class: 'adn-mini' }, 'ACK');
      ack.addEventListener('click', () => { try { this.inst.acknowledgeAlarm(a.id); } catch { /* ignore */ } this._refreshPanels(true); });
      row.appendChild(ack);
      this.alarmBody.appendChild(row);
    }

    /* events */
    this.eventBody.innerHTML = '';
    const evs = (this.inst.events || []).slice(0, 40);
    if (!evs.length) this.eventBody.appendChild(el('div', { class: 'adn-empty' }, 'No events recorded yet.'));
    for (const e of evs.slice(0, 24)) {
      this.eventBody.appendChild(el('div', { class: `adn-ev ${e.tone || 'info'}` },
        el('b', {}, e.title || e.text || 'Event'),
        e.description || e.desc ? el('span', {}, e.description || e.desc) : null,
      ));
    }

    /* header */
    try {
      const state = this.inst.getRunState?.() || 'running';
      this.stateEl.textContent = String(state).toUpperCase();
      this.stateEl.className = 'adn-state ' + (String(state).includes('paused') ? 'warn' : 'ok');
      this.clockEl.textContent = fmtClock(this.inst.simTime);
    } catch { /* ignore */ }
    const healthFn = this._specFn('health');
    const health = healthFn ? healthFn(ctx) : null;
    if (health) { this.healthEl.textContent = health.label; this.healthEl.className = 'adn-health tone-' + (health.tone || 'ok'); }
    this.syncEl.lastChild.textContent = this.bus ? 'BRIDGE ONLINE' : 'LOCAL';

    /* status strip */
    const statusFn = this._specFn('status');
    if (statusFn) {
      try {
        const st = statusFn(ctx);
        this.statusStrip.innerHTML = '';
        if (st.title) this.statusStrip.appendChild(el('b', { class: 'adn-status-title' }, st.title));
        for (const r of st.rows || []) {
          this.statusStrip.appendChild(el('div', { class: 'adn-status-cell' },
            el('span', {}, r.label),
            el('b', { class: r.tone ? 'tone-' + r.tone : '' }, r.value)));
        }
        for (const f of st.flows || []) {
          this.statusStrip.appendChild(el('div', { class: 'adn-flow' },
            el('span', { class: 'adn-flow-node' + (f.active ? ' active' : '') }, f.label),
            el('i', { class: 'adn-flow-arrow' + (f.active ? ' active' : '') }, '→'),
          ));
        }
      } catch (e) { console.warn('status render failed', e); }
    }
  }

  /* ---------------- settings drawer ---------------- */
  toggleSettings() { this.settings?.style.display === 'flex' ? this.closeSettings() : this.openSettings(); }

  openSettings() {
    if (this.settings) { this.settings.style.display = 'flex'; this._refreshSettings(); return; }
    const body = el('div', { class: 'adn-setbody' });
    this.settings = el('div', { class: 'adn-settings' },
      el('div', { class: 'adn-setback' }),
      el('div', { class: 'adn-setpanel' },
        el('div', { class: 'adn-settop' }, el('h2', {}, 'SETTINGS'), el('button', { class: 'adn-insclose', title: 'Close' }, '✕')),
        body));
    this.settings.querySelector('.adn-setback').addEventListener('click', () => this.closeSettings());
    this.settings.querySelector('.adn-insclose').addEventListener('click', () => this.closeSettings());
    this.rootEl.appendChild(this.settings);
    this.settings.style.display = 'flex';
    this._refreshSettings();
  }

  closeSettings() { if (this.settings) this.settings.style.display = 'none'; }

  _refreshSettings() {
    if (!this.settings) return;
    const body = this.settings.querySelector('.adn-setbody');
    body.innerHTML = '';
    const cfg = this.inst.config;

    const speed = el('input', { type: 'range', class: 'adn-slider', min: '0.25', max: '10', step: '0.25', value: String(this.speed) });
    const speedOut = el('b', { class: 'adn-sliderout' }, `${this.speed}×`);
    speed.addEventListener('input', () => { speedOut.textContent = `${speed.value}×`; });
    speed.addEventListener('change', () => {
      this.speed = +speed.value;
      this.inst.speed = this.speed;
      this.inst.saveSoon?.();
      this.bus?.sendCommand(this.inst.id, { type: 'set-speed', value: this.speed }, 'addon');
    });

    body.append(
      el('div', { class: 'adn-setrow' }, el('span', {}, 'Simulation speed'), el('div', { class: 'adn-sliderwrap' }, speed, speedOut)),
      el('div', { class: 'adn-setrow' }, el('span', {}, 'Configuration key'), el('code', {}, this.inst.configKey?.() || `idt.${this.inst.id}.config`)),
      el('div', { class: 'adn-setrow' }, el('span', {}, 'Sensors / equipment'), el('b', {}, `${this.inst.sensorDefs.length} sensors · ${(this.inst.scene?.categoryOrder || []).length} categories`)),
      el('div', { class: 'adn-setbuttons' },
        el('button', { class: 'adn-btn', title: 'Persist the twin configuration now' }, '💾 SAVE NOW'),
        el('button', { class: 'adn-btn', title: 'Download this configuration as JSON' }, '⭳ EXPORT'),
        el('button', { class: 'adn-btn', title: 'Restore the twin defaults' }, '↺ RESET DEFAULTS'),
      ),
    );
    const [saveBtn, exportBtn, resetBtn] = body.querySelectorAll('.adn-setbuttons button');
    saveBtn.addEventListener('click', () => {
      try { this.inst.saveConfig(false); this.toast('Configuration saved to the program store.', 'ok'); }
      catch (e) { this.toast('Save failed: ' + (e?.message || e), 'danger'); }
    });
    exportBtn.addEventListener('click', () => {
      try {
        const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `idt.${this.inst.id}.config.json` });
        document.body.appendChild(a); a.click(); a.remove();
        this.toast('Configuration exported.', 'ok');
      } catch (e) { this.toast('Export failed', 'danger'); }
    });
    resetBtn.addEventListener('click', () => {
      try {
        const def = this.inst.defaultConfig?.() || {};
        for (const k of Object.keys(this.inst.config)) delete this.inst.config[k];
        Object.assign(this.inst.config, def);
        this.inst.applyRuntimeConfig?.();
        this.inst.saveSoon?.();
        this.toast('Defaults restored — reopen the dashboard to rebuild the scene.', 'ok', 4200);
      } catch (e) { this.toast('Reset failed: ' + (e?.message || e), 'danger'); }
    });
  }

  /* ---------------- toast ---------------- */
  toast(msg, tone = 'info', duration = 3200) {
    if (!this._toasts) { this._toasts = el('div', { class: 'adn-toasts' }); this.rootEl.appendChild(this._toasts); }
    const t = el('div', { class: `adn-toast tone-${tone}` }, msg);
    this._toasts.appendChild(t);
    setTimeout(() => t.classList.add('out'), Math.max(600, duration - 400));
    setTimeout(() => t.remove(), duration);
  }

  toggleFullscreen() {
    const d = this.rootEl;
    if (!document.fullscreenElement) d.requestFullscreen?.().catch?.(() => {});
    else document.exitFullscreen?.().catch?.(() => {});
  }

  /* ---------------- main loop ---------------- */
  _start() {
    this._controlSyncers = this._controlSyncers || [];
    this._last = performance.now();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
    this._saveTimer = setInterval(() => this.saveConfig(), 20000);
  }

  _loop() {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this._loop);
    const now = performance.now();
    const raw = Math.min((now - this._last) / 1000, 0.1);
    this._last = now;
    this.frame++;

    /* the twin's own simulation — the platform's loop, faithfully */
    if (!this.paused) {
      const scaled = raw * this.speed;
      const steps = Math.min(18, Math.max(1, Math.ceil(scaled / 0.04)));
      const dt = scaled / steps;
      for (let i = 0; i < steps; i++) {
        this.inst.simTime += dt;
        this.inst.simDt = dt;
        try { this.inst.updateSimulation(dt); } catch (e) { console.error('simulation update failed', e); }
      }
    }

    this._acc.alarm += raw;
    if (this._acc.alarm >= 0.4) { this._acc.alarm = 0; try { this.inst.evaluateAlarms(); } catch { /* ignore */ } }
    this._acc.vis += raw;
    if (this._acc.vis >= 0.2) {
      this._acc.vis = 0;
      try { this.inst.updateSensorVisuals(); } catch { /* ignore */ }
      try { this.inst._publishTwinBus?.(); } catch { /* ignore */ }
    }

    this._acc.ui += raw;
    if (this._acc.ui >= 0.25) { this._acc.ui = 0; this._refreshPanels(); }

    this.sceneView?.update(raw);
    this.sceneView?.render();
  }

  /* ---------------- styles ---------------- */
  _injectStyles() {
    if (document.getElementById('addon-style')) return;
    const st = document.createElement('style');
    st.id = 'addon-style';
    st.textContent = `
.adn-root{position:absolute;inset:0;display:flex;flex-direction:column;background:#060d15;color:#dbe7f0;font-family:"Segoe UI",system-ui,sans-serif;overflow:hidden}
.adn-header{display:flex;align-items:center;gap:14px;padding:10px 16px;background:linear-gradient(180deg,#0b1622,#08111b);border-bottom:1px solid rgba(var(--accent-rgb),.28)}
.adn-brand{display:flex;align-items:center;gap:11px}
.adn-logo{width:44px;height:44px;border-radius:11px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;letter-spacing:.5px;color:#04121b;background:linear-gradient(135deg,var(--accent),rgba(var(--accent-rgb),.55));box-shadow:0 0 18px rgba(var(--accent-rgb),.35)}
.adn-brandtext h1{margin:0;font-size:17px;letter-spacing:2.5px;font-weight:800}
.adn-brandtext span{font-size:10.5px;color:#7d94a5;letter-spacing:1.1px;text-transform:uppercase}
.adn-code{padding:4px 10px;border-radius:6px;background:rgba(var(--accent-rgb),.14);border:1px solid rgba(var(--accent-rgb),.4);color:var(--accent);font-weight:700;font-size:12px;letter-spacing:1px}
.adn-headerstats{display:flex;align-items:center;gap:12px;margin-left:auto;font-size:12px}
.adn-state{padding:3px 9px;border-radius:5px;background:rgba(60,229,139,.14);border:1px solid rgba(60,229,139,.4);color:#7df0b4;font-weight:700;font-size:10.5px;letter-spacing:1px}
.adn-state.warn{background:rgba(255,181,71,.14);border-color:rgba(255,181,71,.45);color:#ffcf85}
.adn-health{color:#8fa8b8;font-size:11.5px}
.adn-sep{width:1px;height:16px;background:rgba(255,255,255,.14)}
.adn-clock{font-variant-numeric:tabular-nums;color:#cfe3ef;font-size:13px}
.adn-sync{display:flex;align-items:center;gap:5px;font-size:10.5px;color:#7d94a5;letter-spacing:.6px}
.adn-sync i{width:7px;height:7px;border-radius:50%;background:#3ce58b;box-shadow:0 0 7px #3ce58b}
.adn-headeractions{display:flex;gap:7px}
.adn-btn{cursor:pointer;background:#12222f;color:#a9c4d4;border:1px solid rgba(255,255,255,.14);border-radius:7px;padding:7px 11px;font-size:11px;font-weight:700;letter-spacing:.6px;font-family:inherit;transition:background .15s,border-color .15s}
.adn-btn:hover{background:#1a3143;border-color:rgba(var(--accent-rgb),.55);color:#e2f2fb}
.adn-btn.tone-warn{background:rgba(255,181,71,.14);border-color:rgba(255,181,71,.45);color:#ffd493}
.adn-btn.tone-danger{background:rgba(255,74,95,.14);border-color:rgba(255,74,95,.45);color:#ff9dab}
.adn-btn.tone-primary{background:rgba(var(--accent-rgb),.2);border-color:rgba(var(--accent-rgb),.55);color:#d7f2ff}
.adn-kpis{display:flex;gap:9px;padding:10px 16px;overflow-x:auto;background:#07101a;border-bottom:1px solid rgba(255,255,255,.07)}
.adn-kpi{min-width:124px;flex:1;padding:8px 12px;border-radius:9px;background:linear-gradient(180deg,#0e1c28,#0b1721);border:1px solid rgba(255,255,255,.08);position:relative;overflow:hidden}
.adn-kpi.warn{border-color:rgba(255,181,71,.45)}
.adn-kpi.danger{border-color:rgba(255,74,95,.5)}
.adn-kpilabel{display:block;font-size:9.5px;letter-spacing:1.1px;color:#728a9b;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.adn-kpibody{display:flex;align-items:baseline;gap:4px;margin-top:2px}
.adn-kpival{font-size:19px;font-weight:800;font-variant-numeric:tabular-nums;color:#eaf4fb;line-height:1.15}
.adn-kpival i,.adn-kpibody i{font-style:normal;font-size:10.5px;color:#8fa8b8}
.adn-kpihint{display:block;font-size:9.5px;color:#5f7688;margin-top:1px}
.tone-ok{color:#5fe6a4!important}.tone-warn{color:#ffc06a!important}.tone-danger{color:#ff7486!important}.tone-info{color:#8fc6e8!important}
.adn-body{flex:1;display:flex;min-height:0}
.adn-rail{width:290px;flex:none;overflow-y:auto;background:#08111b;padding:10px;display:flex;flex-direction:column;gap:10px}
.adn-left{border-right:1px solid rgba(255,255,255,.08)}
.adn-right{border-left:1px solid rgba(255,255,255,.08);width:320px}
.adn-rail::-webkit-scrollbar{width:7px}
.adn-rail::-webkit-scrollbar-thumb{background:#1d3345;border-radius:4px}
.adn-sec{background:#0b1620;border:1px solid rgba(255,255,255,.07);border-radius:10px;overflow:hidden}
.adn-sec h3{margin:0;padding:8px 11px;font-size:10.5px;letter-spacing:1.3px;color:#8fb0c4;background:rgba(255,255,255,.03);border-bottom:1px solid rgba(255,255,255,.06);display:flex;justify-content:space-between;align-items:center}
.adn-sec h3 span{font-size:9.5px;color:#5f7688;background:rgba(255,255,255,.05);padding:1px 6px;border-radius:4px}
.adn-secbody{padding:9px;display:flex;flex-direction:column;gap:7px}
.adn-ctlrow{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:#a9c4d4}
.adn-ctlrow>span{font-size:10px;letter-spacing:.8px;color:#78909f;text-transform:uppercase}
.adn-sliderwrap{display:flex;align-items:center;gap:7px}
.adn-slider{flex:1;accent-color:var(--accent);height:4px}
.adn-sliderout{font-size:11px;color:#cfe3ef;min-width:44px;text-align:right;font-variant-numeric:tabular-nums}
.adn-select{background:#101d28;color:#d5e6f0;border:1px solid rgba(255,255,255,.15);border-radius:6px;padding:5px 7px;font-size:11.5px;font-family:inherit;outline:none}
.adn-toggle{display:flex;align-items:center;gap:8px;font-size:11.5px;color:#b7cddb;cursor:pointer}
.adn-toggle input{accent-color:var(--accent);width:15px;height:15px;cursor:pointer}
.adn-note{margin:0;font-size:10.5px;color:#6f8798;line-height:1.5}
.adn-list{display:flex;flex-direction:column;gap:4px;padding:8px}
.adn-srow{display:flex;justify-content:space-between;gap:8px;padding:5px 7px;border-radius:6px;background:rgba(255,255,255,.03);font-size:11px;border-left:2px solid transparent}
.adn-srow.ok{border-left-color:#3ce58b}.adn-srow.warn{border-left-color:#ffb547}.adn-srow.crit{border-left-color:#ff4a5f}.adn-srow.error{border-left-color:#ff4a5f}
.adn-sname{color:#8fa8b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.adn-sval{font-variant-numeric:tabular-nums;white-space:nowrap}
.adn-alarm{position:relative;padding:7px 9px;border-radius:7px;background:rgba(255,181,71,.08);border-left:3px solid #ffb547;font-size:11px}
.adn-alarm.tone-danger{background:rgba(255,74,95,.1);border-left-color:#ff4a5f}
.adn-alarmtop{display:flex;justify-content:space-between;gap:6px;align-items:center}
.adn-alarmtop i{font-style:normal;font-size:9px;text-transform:uppercase;color:#8fa8b8}
.adn-alarm span{display:block;color:#93a9b8;margin-top:2px;line-height:1.45;padding-right:44px}
.adn-mini{position:absolute;right:7px;bottom:7px;cursor:pointer;background:rgba(255,255,255,.08);color:#cfe3ef;border:1px solid rgba(255,255,255,.16);border-radius:5px;padding:2px 7px;font-size:9px;font-weight:700;font-family:inherit}
.adn-mini:hover{background:rgba(255,255,255,.16)}
.adn-ev{padding:5px 7px;border-radius:6px;background:rgba(255,255,255,.025);border-left:2px solid #2d4a5f;font-size:10.5px}
.adn-ev.warn{border-left-color:#ffb547}.adn-ev.danger{border-left-color:#ff4a5f}.adn-ev.ok{border-left-color:#3ce58b}
.adn-ev b{display:block;color:#bdd3e1;font-weight:600}
.adn-ev span{display:block;color:#6f8798;margin-top:1px;line-height:1.4}
.adn-empty{padding:8px;font-size:10.5px;color:#5f7688;text-align:center}
.adn-panel{padding:9px}
.adn-viewport{flex:1;position:relative;min-width:0;background:#060d15}
.adn-canvas{position:absolute;inset:0}
.adn-canvas canvas{display:block;width:100%;height:100%}
.adn-cambar{position:absolute;left:12px;top:12px;display:flex;gap:5px;z-index:3}
.adn-cam{cursor:pointer;background:rgba(8,18,28,.82);color:#9fc0d2;border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:5px 9px;font-size:9.5px;font-weight:700;letter-spacing:.8px;font-family:inherit;backdrop-filter:blur(6px)}
.adn-cam:hover{background:rgba(var(--accent-rgb),.28);color:#eaf6ff;border-color:rgba(var(--accent-rgb),.6)}
.adn-speed{position:absolute;right:12px;top:12px;display:flex;align-items:center;gap:7px;background:rgba(8,18,28,.82);border:1px solid rgba(255,255,255,.12);border-radius:7px;padding:5px 9px;z-index:3;backdrop-filter:blur(6px)}
.adn-speed label{font-size:9px;letter-spacing:1px;color:#6f8798}
.adn-speedsel{background:#101d28;color:#d5e6f0;border:1px solid rgba(255,255,255,.15);border-radius:5px;padding:3px 6px;font-size:11px;font-family:inherit;outline:none}
.adn-inspector{position:absolute;right:12px;bottom:12px;width:250px;max-height:46%;overflow-y:auto;background:rgba(8,17,26,.94);border:1px solid rgba(var(--accent-rgb),.4);border-radius:10px;padding:10px;z-index:4;backdrop-filter:blur(9px);box-shadow:0 12px 34px rgba(0,0,0,.5)}
.adn-instop{display:flex;justify-content:space-between;align-items:center;gap:8px}
.adn-institle{font-weight:700;font-size:12.5px;color:#e6f2f9}
.adn-insclose{cursor:pointer;background:none;border:none;color:#7d94a5;font-size:13px}
.adn-insid{font-size:9.5px;color:var(--accent);letter-spacing:.8px;margin-bottom:6px}
.adn-insrow{display:flex;justify-content:space-between;gap:8px;font-size:10.5px;padding:2px 0;border-bottom:1px solid rgba(255,255,255,.05)}
.adn-insrow span{color:#7d94a5}
.adn-inssec{font-size:9px;letter-spacing:1.2px;color:#5f7688;margin:7px 0 3px}
.adn-status{display:flex;align-items:center;gap:16px;padding:7px 16px;background:#07101a;border-top:1px solid rgba(255,255,255,.07);font-size:11px;overflow-x:auto;white-space:nowrap}
.adn-status-title{color:var(--accent);letter-spacing:1.2px;font-size:10.5px}
.adn-status-cell{display:flex;gap:6px;align-items:baseline}
.adn-status-cell span{color:#6f8798;font-size:10px;letter-spacing:.6px}
.adn-status-cell b{color:#d6e7f1;font-variant-numeric:tabular-nums}
.adn-flow{display:flex;align-items:center;gap:5px}
.adn-flow-node{padding:2px 8px;border-radius:5px;background:rgba(255,255,255,.05);color:#6f8798;font-size:10px;letter-spacing:.6px}
.adn-flow-node.active{background:rgba(var(--accent-rgb),.26);color:#d9f2ff;box-shadow:0 0 10px rgba(var(--accent-rgb),.35)}
.adn-flow-arrow{font-style:normal;color:#3c5668;font-size:11px}
.adn-flow-arrow.active{color:var(--accent)}
.adn-settings{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center}
.adn-setback{position:absolute;inset:0;background:rgba(3,8,13,.72);backdrop-filter:blur(3px)}
.adn-setpanel{position:relative;width:min(520px,92vw);background:#0b1620;border:1px solid rgba(var(--accent-rgb),.35);border-radius:13px;box-shadow:0 22px 60px rgba(0,0,0,.6);overflow:hidden}
.adn-settop{display:flex;justify-content:space-between;align-items:center;padding:12px 15px;border-bottom:1px solid rgba(255,255,255,.08)}
.adn-settop h2{margin:0;font-size:13px;letter-spacing:2px;color:#cfe3ef}
.adn-setbody{padding:15px;display:flex;flex-direction:column;gap:12px}
.adn-setrow{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:11.5px;color:#a9c4d4}
.adn-setrow code{font-size:10.5px;color:var(--accent);background:rgba(var(--accent-rgb),.12);padding:2px 7px;border-radius:4px}
.adn-setbuttons{display:flex;gap:8px;flex-wrap:wrap}
.adn-toasts{position:absolute;right:14px;bottom:52px;z-index:40;display:flex;flex-direction:column;gap:7px;align-items:flex-end}
.adn-toast{padding:9px 13px;border-radius:8px;background:rgba(10,20,29,.95);border:1px solid rgba(var(--accent-rgb),.4);font-size:11.5px;color:#d7e8f2;box-shadow:0 8px 24px rgba(0,0,0,.45);transition:opacity .3s,transform .3s}
.adn-toast.out{opacity:0;transform:translateX(14px)}
.adn-baygrid{display:grid;grid-template-columns:repeat(6,1fr);gap:5px}
.adn-bay{padding:5px 3px;border-radius:5px;text-align:center;font-size:9.5px;font-weight:700;background:#10202b;color:#7d94a5;border:1px solid transparent}
.adn-bay.occupied{background:rgba(255,74,95,.2);color:#ff9dab;border-color:rgba(255,74,95,.4)}
.adn-bay.available{background:rgba(60,229,139,.16);color:#7df0b4;border-color:rgba(60,229,139,.35)}
.adn-bay.reserved{background:rgba(255,181,71,.18);color:#ffcf85;border-color:rgba(255,181,71,.4)}
.adn-bay.disabled{background:rgba(120,140,160,.16);color:#93a9b8;border-color:rgba(120,140,160,.3)}
.adn-bayrow{display:flex;justify-content:space-between;gap:8px;padding:4px 7px;border-radius:6px;background:rgba(255,255,255,.03);font-size:11px}
.adn-bayrow span{color:#8fa8b8}
.adn-bayrow b{font-variant-numeric:tabular-nums}
.adn-tbl{width:100%;border-collapse:collapse;font-size:10.5px}
.adn-tbl th{text-align:left;color:#5f7688;font-weight:600;padding:4px 5px;border-bottom:1px solid rgba(255,255,255,.09);font-size:9px;letter-spacing:.7px;text-transform:uppercase}
.adn-tbl td{padding:4px 5px;border-bottom:1px solid rgba(255,255,255,.05);color:#b7cddb}
.adn-tbl tr.risk td{color:#ffc06a}
.adn-tbl tr.bad td{color:#ff9dab}
@media (max-width:1180px){.adn-rail{position:absolute;top:0;bottom:0;z-index:12;box-shadow:0 0 28px rgba(0,0,0,.55)}.adn-left{left:0}.adn-right{right:0}}
`;
    document.head.appendChild(st);
  }
}
