/* ============================================================
   TWIN OPS v2 — LIVE OPERATIONS DASHBOARD
   ------------------------------------------------------------
   A strategy-game command view of the whole site: all five
   infrastructure twins on one map, functioning together as one.

   The districts are the REAL digital-twin applications running
   headless (../twinhost.js) — exact models, engines and saved
   configurations from the IndustrialDigitalTwinSimulator. Every
   figure on the dashboard is live twin data, every command the
   player issues drives the twins' own APIs and is persisted to
   the program's configuration store, and a running control room
   (co-open simulator window) receives live state instantly.

   Rendering: Three.js (CDN with automatic local fallback — the
   entry page selects the source before any module loads).
   ============================================================ */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { storage } from '../../core/storage.js';
import { buildOpsMap, PLOTS, SERVICE_POINTS } from './map.js';
import { createHeadlessTwin, createStubHost, extractWorld } from '../twinhost.js';
import { createTwinLink, createTwinBus, FACILITIES, facilityMeta, clamp } from '../twinlink.js';

export const meta = {
  id: 'game',
  code: 'OPS-07',
  name: 'TwinOps v2: Operations Dashboard',
  description: 'Live strategy command of all five infrastructures on one map — the real digital twins, functioning together as one.',
};

const CONFIG_KEY = 'idt.game.config';
const DAY_LENGTH = 86400;
const STATUS_COLOR = { ok: 0x3ce58b, warn: 0xffb547, danger: 0xff4a5f };
const STATUS_HEX = { ok: '#3ce58b', warn: '#ffb547', danger: '#ff4a5f' };

/* per-district command tables — real twin APIs, strategy phrasing */
const ACTIONS = {
  water: [
    { label: 'Emergency Reservoir Fill (+25%)', cmd: { type: 'fill', value: 0.25 }, tone: 'primary' },
    { label: 'Restart Booster Pump', cmd: { type: 'set-leak', value: false }, tone: 'warn' },
    { label: 'Toggle Auto-Fill', cmd: { type: 'set-auto-fill', value: 'flip' } },
    { label: 'Toggle Demand Profile', cmd: { type: 'set-demand', value: 'flip' } },
  ],
  solar: [
    { label: 'Fix All Warnings', cmd: { type: 'fix-warnings' }, tone: 'warn' },
    { label: 'Restore Charge Controller', cmd: { type: 'set-panel-fault', value: false }, tone: 'warn' },
    { label: 'Shed HVAC Circuit', cmd: { type: 'set-load', load: 'hvac', value: false } },
    { label: 'Restore HVAC Circuit', cmd: { type: 'set-load', load: 'hvac', value: true } },
    { label: 'Clear Cloud Front', cmd: { type: 'set-cloud', value: 0.05 } },
  ],
  conveyor: [
    { label: 'Clear Line Jam', cmd: { type: 'set-jam', value: false }, tone: 'warn' },
    { label: 'Empty Sort Bin A', cmd: { type: 'empty-bin', bin: 'A' } },
    { label: 'Empty Sort Bin B', cmd: { type: 'empty-bin', bin: 'B' } },
    { label: 'Start Drive Motor', cmd: { type: 'set-motor', value: true } },
  ],
  cold: [
    { label: 'Close Walk-in Door', cmd: { type: 'set-door', value: false }, tone: 'primary' },
    { label: 'Restart Refrigeration Plant', cmd: { type: 'set-compressor-fault', value: false }, tone: 'warn' },
    { label: 'Compressor ON', cmd: { type: 'set-compressor', value: true } },
    { label: 'Deep-Freeze Target (−22 °C)', cmd: { type: 'set-target-temp', value: -22 } },
  ],
  parking: [
    { label: 'Cite Overstay Vehicles', cmd: { type: 'cite-overstays' }, tone: 'warn' },
    { label: 'Raise Entry Gate', cmd: { type: 'set-gate', gate: 'entry', value: true } },
    { label: 'Enable Auto Arrivals', cmd: { type: 'set-auto-spawn', value: true } },
    { label: 'Overstay Limit → 20 min', cmd: { type: 'set-overstay-limit', value: 20 } },
  ],
};

const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined) continue;
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return n;
};

function fmtVal(v, digits = 1) {
  if (typeof v === 'string') return v;
  if (!Number.isFinite(+v)) return '--';
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US');
  return (+v).toFixed(digits);
}

/* ============================================================
   TwinOpsV2 — strategy dashboard application
   ============================================================ */
export default class TwinOpsV2 {
  constructor(host) {
    this.host = host;
    this.root = host.root;
    this.meta = { ...meta };
    this.config = null;
    this.destroyed = false;
    this.raf = null;
    this.incidents = [];
    this.stats = { resolved: 0, commands: 0, failed: 0 };
    this.incidentCooldown = {};
    this.selected = null;
    this.menuOpen = false;
    this._acc = { hud: 0, screens: 0, incidents: 0, director: 0, ticker: 0 };
    this._eventSeen = {};
    this._keys = (e) => this._onKey(e);
  }

  /* ---------------- persistence ---------------- */
  loadConfig() {
    const saved = storage.get(CONFIG_KEY, null) || {};
    return {
      score: +saved.score || 0,
      credits: +saved.credits || 0,
      cam: saved.cam && Array.isArray(saved.cam.pos) ? saved.cam : { pos: [96, 92, 96], target: [0, 0, 0] },
      simTime: Number.isFinite(+saved.simTime) ? +saved.simTime : 10 * 3600 + 20 * 60,
      settings: { speed: 1, quality: 'auto', ...(saved.settings || {}) },
      stats: { resolved: 0, commands: 0, failed: 0, ...(saved.stats || {}) },
      lastDistrict: saved.lastDistrict || null,
    };
  }

  saveConfig() {
    if (this.destroyed) return;
    try {
      this.config.simTime = Math.round(this.twinLink.clock % DAY_LENGTH);
      this.config.stats = this.stats;
      if (this.camera) {
        this.config.cam = {
          pos: this.camera.position.toArray().map(v => +v.toFixed(1)),
          target: this.controls.target.toArray().map(v => +v.toFixed(1)),
        };
      }
      storage.set(CONFIG_KEY, this.config);
      this.twinLink?.persistAll();
    } catch (e) { console.warn('dashboard save failed', e); }
  }

  /* ---------------- lifecycle ---------------- */
  async mount() {
    this.config = this.loadConfig();
    this.stats = this.config.stats;
    this._injectStyles();

    this.rootEl = el('div', { class: 'twv2-root', id: 'twv2-root' });
    this.canvasWrap = el('div', { class: 'twv2-canvas' });
    this.rootEl.appendChild(this.canvasWrap);
    this.root.innerHTML = '';
    this.root.appendChild(this.rootEl);

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (err) {
      this.rootEl.appendChild(el('div', { class: 'twv2-fatal' }, 'WebGL is not available in this runtime.', el('br'), String(err?.message || err)));
      throw err;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.setSize(this.rootEl.clientWidth || window.innerWidth, this.rootEl.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'twv2-gl';
    this.canvasWrap.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060d15);
    this.scene.fog = new THREE.Fog(0x060d15, 130, 240);
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 600);
    this.camera.position.set(...this.config.cam.pos);

    this.hemi = new THREE.HemisphereLight(0x9cc9dd, 0x16232e, 0.85);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0da, 1.9);
    this.sun.position.set(70, 110, 50);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = 320;
    const S = 110;
    Object.assign(this.sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.target.position.set(0, 0, 0);
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.AmbientLight(0x2c4254, 0.65));

    /* strategy map + the five REAL twin worlds */
    this.map = buildOpsMap(this.scene);
    this.twinLink = await createTwinLink();
    this.twinLink.clock = this.config.simTime || (10 * 3600 + 20 * 60);
    this.bus = createTwinBus();
    window.__TWINBUS__ = this.bus;
    this.twinLink.attachBus(this.bus);

    this.twinWrappers = {};
    for (const f of FACILITIES) {
      const twin = this.twinLink.twins[f.id];
      const wrap = extractWorld(twin);
      const plot = PLOTS[f.id];
      wrap.position.set(plot.x, 0, plot.z);
      wrap.rotation.y = plot.yaw;
      this.scene.add(wrap);
      wrap.updateMatrixWorld(true);
      this.twinWrappers[f.id] = wrap;
    }
    window.__TWINOPS_V2__ = this;

    /* RTS camera */
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(...this.config.cam.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 24;
    this.controls.maxDistance = 210;
    this.controls.maxPolarAngle = 1.32;
    this.controls.minPolarAngle = 0.12;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.update();

    /* HUD */
    this._buildHud();

    /* input */
    this._pointer = { down: false, x: 0, y: 0 };
    this.renderer.domElement.addEventListener('pointerdown', this._pd = (e) => { this._pointer = { down: true, x: e.clientX, y: e.clientY, moved: 0 }; });
    this.renderer.domElement.addEventListener('pointermove', this._pm = (e) => { if (this._pointer.down) this._pointer.moved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0); });
    this.renderer.domElement.addEventListener('pointerup', this._pu = (e) => {
      if (!this._pointer.down) return;
      const drag = this._pointer.moved;
      this._pointer.down = false;
      if (drag < 6 && !this.menuOpen && !this.panelBlocked()) this._pick(e);
    });
    window.addEventListener('keydown', this._keys);
    window.addEventListener('resize', this._resize = () => this._onResize());
    this._onResize();
    requestAnimationFrame(() => !this.destroyed && this._onResize());

    /* prewarm shaders while the loading overlay is up */
    try { this.renderer.compile(this.scene, this.camera); } catch { /* ignore */ }

    this.toast('TWIN OPS v2 — five twins linked as one site. Select a district to command it.', 'ok', 6000);
    this._loop = this._loop.bind(this);
    this._lastT = performance.now();
    this.raf = requestAnimationFrame(this._loop);
    this._saveTimer = setInterval(() => this.saveConfig(), 15000);
    return this;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    clearInterval(this._saveTimer);
    window.removeEventListener('keydown', this._keys);
    window.removeEventListener('resize', this._resize);
    try { this.controls?.dispose(); } catch { /* ignore */ }
    try { this.saveConfig(); } catch { /* ignore */ }
    try { this.twinLink?.dispose(); } catch { /* ignore */ }
    try { this.bus?.close(); } catch { /* ignore */ }
    if (window.__TWINBUS__ === this.bus) delete window.__TWINBUS__;
    if (window.__TWINOPS_V2__ === this) delete window.__TWINOPS_V2__;
    try { this.scene?.traverse((o) => { o.geometry?.dispose?.(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { m.map?.dispose?.(); m.dispose?.(); }); } }); } catch { /* ignore */ }
    try { this.renderer?.dispose(); } catch { /* ignore */ }
    document.getElementById('twv2-style')?.remove();
    this.root.innerHTML = '';
  }

  /* ---------------- selection + picking ---------------- */
  panelBlocked() { return this.menuOpen || !!this.dlgOpen; }

  _pick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = this._pickRay || (this._pickRay = new THREE.Raycaster());
    rc.setFromCamera(v, this.camera);
    const discs = FACILITIES.map(f => this.map.pads[f.id].hit);
    const hits = rc.intersectObjects(discs, false);
    if (hits.length > 0) this.select(hits[0].object.userData.districtId);
    else this.select(null);
  }

  select(id) {
    this.selected = id || null;
    for (const f of FACILITIES) {
      const pad = this.map.pads[f.id];
      pad.ringMat.color.set(this.selected === f.id ? 0xffe9a8 : 0x33505f);
    }
    if (this.selected) this._renderDistrictPanel();
    else this.districtPanel?.remove(), this.districtPanel = null;
    this._updateHud();
  }

  /* ---------------- main loop ---------------- */
  _loop() {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this._loop);
    const now = performance.now();
    const raw = Math.min((now - this._lastT) / 1000, 0.1);
    this._lastT = now;
    this._frame = (this._frame || 0) + 1;
    const speed = this.config.settings.speed || 1;
    const simDt = speed > 0 ? raw * speed : 0;

    if (simDt > 0) {
      this.twinLink.tick(simDt, this._frame, null);   // whole site, staggered 30 Hz
      this._acc.incidents += simDt;
      this._director(simDt);
    }

    this.controls.update();
    this._syncMap(raw);

    this._acc.hud += raw;
    if (this._acc.hud >= 0.25) { this._acc.hud = 0; this._updateHud(); }
    this._acc.ticker += raw;
    if (this._acc.ticker >= 1) { this._acc.ticker = 0; this._pullTwinEvents(); }
    if (this._acc.incidents >= 1.5) { this._acc.incidents = 0; this._incidentCheck(); }

    this.renderer.render(this.scene, this.camera);
  }

  /* ---------------- map + atmosphere sync ---------------- */
  _syncMap(raw) {
    const L = this.twinLink;
    const clock = L.clock;
    const hour = (clock / 3600) % 24;
    const sunT = Math.sin(((hour - 6) / 12) * Math.PI);
    const dayF = clamp(sunT, 0, 1);
    const cloud = clamp(L.engines.solar.cfg.sun?.cloudCover ?? 0.08, 0, 1);
    const ang = ((hour - 6) / 12) * Math.PI;
    this.sun.position.set(Math.cos(ang) * 130, Math.max(20, Math.sin(ang) * 130), 60);
    this.sun.intensity = 0.55 + dayF * 1.45 * (1 - cloud * 0.5);
    this.sun.color.setHSL(0.09 + dayF * 0.045, 0.5 - dayF * 0.22, 0.64);
    this.hemi.intensity = 0.5 + dayF * 0.4;
    const night = new THREE.Color(0x050a13), day = new THREE.Color(0x25435c);
    const sky = day.clone().lerp(night, 1 - dayF);
    this.scene.background = sky;
    this.scene.fog.color.copy(sky);
    // connection spines pulse with site activity
    const pulse = 0.25 + Math.abs(Math.sin(clock * 0.8)) * 0.3;
    for (const tube of this.map.links) tube.material.opacity = pulse;
    // beacons breathe
    const t = performance.now() / 1000;
    for (const f of FACILITIES) {
      const pad = this.map.pads[f.id];
      pad.beacon.material.opacity = 0.55 + Math.sin(t * 2 + pad.beacon.position.x) * 0.25;
    }
  }

  /* ---------------- HUD ---------------- */
  _injectStyles() {
    if (document.getElementById('twv2-style')) return;
    const st = document.createElement('style');
    st.id = 'twv2-style';
    st.textContent = `
.twv2-root{position:absolute;inset:0;background:#050a10;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;color:#dfe9f0}
.twv2-canvas{position:absolute;inset:0}
.twv2-gl{display:block;width:100%;height:100%;cursor:crosshair}
.twv2-hud{position:absolute;inset:0;pointer-events:none;user-select:none}
.twv2-hud .clk{pointer-events:auto}
.twv2-top{position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;gap:16px;align-items:center;background:rgba(6,13,20,.88);border:1px solid rgba(70,169,255,.3);border-radius:12px;padding:8px 18px;backdrop-filter:blur(6px);white-space:nowrap}
.twv2-top b{font-size:15px}
.twv2-top .sep{opacity:.25}
.twv2-top .kpi{font-size:12px;color:#9db2c0}.twv2-top .kpi b{color:#dfe9f0;margin-left:5px}
.twv2-fixall{cursor:pointer;background:#3a2c12;color:#ffe2ae;border:1px solid rgba(255,181,71,.55);border-radius:9px;padding:6px 14px;font-size:12px;font-weight:700;font-family:inherit;transition:background .15s}
.twv2-fixall:hover{background:#4d3a16}
.twv2-fixall.idle{opacity:.35;cursor:default}
.twv2-ai{cursor:pointer;background:#15242f;color:#9fd8ef;border:1px solid rgba(70,169,255,.4);border-radius:9px;padding:6px 10px;font-size:11px;font-weight:800;font-family:inherit}
.twv2-ai:hover{background:#1c3140}
.twv2-health{width:150px}
.twv2-healthbar{height:5px;background:#13212c;border-radius:3px;margin-top:4px;overflow:hidden}
.twv2-healthbar i{display:block;height:100%;border-radius:3px;transition:width .4s,background .4s}
.twv2-incidents{position:absolute;left:14px;top:58px;width:290px;max-height:calc(100% - 150px);overflow:auto;display:flex;flex-direction:column;gap:8px;pointer-events:auto}
.twv2-incidents h3{margin:0 0 2px;font-size:11px;letter-spacing:1.6px;color:#7f97a6}
.twv2-inc{background:rgba(7,14,20,.88);border:1px solid rgba(255,181,71,.35);border-left:3px solid #ffb547;border-radius:10px;padding:9px 12px;backdrop-filter:blur(6px)}
.twv2-inc.urgent{border-color:rgba(255,74,95,.55);border-left-color:#ff4a5f;animation:twv2-pulse 1.2s infinite}
.twv2-inc h5{margin:0 0 3px;font-size:13px;color:#ffd58a}
.twv2-inc.urgent h5{color:#ff8a96}
.twv2-inc p{margin:0;font-size:11px;color:#9db2c0;line-height:1.45}
.twv2-inc .ttl{font-size:10px;color:#7f97a6;margin-top:4px}
@keyframes twv2-pulse{0%,100%{box-shadow:0 0 0 rgba(255,74,95,0)}50%{box-shadow:0 0 16px rgba(255,74,95,.35)}}
.twv2-calm{background:rgba(7,14,20,.85);border:1px solid rgba(60,229,139,.35);border-radius:10px;padding:9px 12px}
.twv2-calm h5{margin:0 0 3px;font-size:13px;color:#3ce58b}
.twv2-calm p{margin:0;font-size:11px;color:#9db2c0}
.twv2-district{position:absolute;right:14px;top:58px;width:308px;max-height:calc(100% - 140px);overflow:auto;background:rgba(6,13,20,.9);border:1px solid rgba(255,255,255,.1);border-top:3px solid var(--acc,#46a9ff);border-radius:12px;padding:12px 14px;backdrop-filter:blur(8px);pointer-events:auto}
.twv2-district h2{margin:0;font-size:16px;letter-spacing:.4px;color:var(--acc,#46a9ff)}
.twv2-district .code{font-size:10px;letter-spacing:1.2px;color:#7f97a6;margin:2px 0 8px}
.twv2-district .pv{font-size:26px;font-weight:700}
.twv2-district .pv small{font-size:12px;color:#7f97a6;font-weight:600;margin-left:4px}
.twv2-district .meter{height:5px;background:#13212c;border-radius:3px;margin:6px 0 10px;overflow:hidden}
.twv2-district .meter i{display:block;height:100%;border-radius:3px;transition:width .3s,background .3s}
.twv2-district .rows{font-size:12px;color:#9db2c0;line-height:1.55;margin-bottom:10px}
.twv2-district .rows b{color:#c8d8e4;float:right}
.twv2-district .rows div{overflow:hidden}
.twv2-act{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.twv2-act button{cursor:pointer;background:#15242f;color:#dfe9f0;border:1px solid rgba(255,255,255,.14);border-radius:9px;padding:8px 12px;font-size:12px;font-weight:600;font-family:inherit;text-align:left}
.twv2-act button:hover{background:#1c3140}
.twv2-act button.primary{background:#123a52;border-color:rgba(70,169,255,.5);color:#bfe3f7}
.twv2-act button.warn{background:#3a2c12;border-color:rgba(255,181,71,.5);color:#ffe2ae}
.twv2-open{cursor:pointer;width:100%;background:#123a52;border:1px solid rgba(70,169,255,.5);color:#bfe3f7;border-radius:9px;padding:9px 12px;font-size:13px;font-weight:700;font-family:inherit}
.twv2-open:hover{background:#164663}
.twv2-time{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:rgba(6,13,20,.88);border:1px solid rgba(255,255,255,.12);border-radius:11px;padding:7px 12px;pointer-events:auto}
.twv2-time button{cursor:pointer;background:#15242f;color:#dfe9f0;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:5px 12px;font-size:12px;font-weight:700;font-family:inherit}
.twv2-time button:hover{background:#1c3140}
.twv2-time button.on{background:#123a52;border-color:rgba(70,169,255,.55);color:#bfe3f7}
.twv2-clock{font-size:14px;font-weight:700;min-width:52px;text-align:center;color:#9fd8ef}
.twv2-ticker{position:absolute;bottom:64px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;gap:4px;align-items:center;pointer-events:none}
.twv2-tick{background:rgba(6,13,20,.85);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:4px 14px;font-size:11px;color:#b8c9d6;max-width:640px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.twv2-toast{background:rgba(6,13,20,.92);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 16px;font-size:13px;max-width:540px}
.twv2-toast.ok{border-color:rgba(60,229,139,.5)}.twv2-toast.warn{border-color:rgba(255,181,71,.5)}.twv2-toast.danger{border-color:rgba(255,74,95,.6)}
.twv2-fatal{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#ff8a96;font-size:15px;text-align:center;line-height:1.8}
`;
    document.head.appendChild(st);
  }

  _buildHud() {
    this.hud = el('div', { class: 'twv2-hud' });

    /* top command bar */
    this.healthBar = el('i', { style: { width: '100%', background: '#3ce58b' } });
    this.kpiDistricts = el('b', {}, '5/5');
    this.kpiCrises = el('b', {}, '0');
    this.kpiScore = el('b', {}, '0');
    this.clockEl = el('span', { class: 'twv2-clock' }, '--:--');
    this.fixAllBtn = el('button', { class: 'twv2-fixall' }, '⚠ FIX ALL WARNINGS');
    this.fixAllBtn.addEventListener('click', () => this.fixAllWarnings());
    const aiBtn = el('button', { class: 'twv2-ai', title: 'AI Operations Assistant' }, 'AI');
    aiBtn.addEventListener('click', () => {
      const a = window.__INFRA_ASSISTANT__;
      if (a?.openWithFacility) a.openWithFacility(this.selected || null);
      else a?.open?.();
    });
    this.hud.append(el('div', { class: 'twv2-top' },
      el('b', { style: { color: '#ff8a5c' } }, 'TWIN OPS v2'), el('span', { class: 'sep' }, '|'),
      el('span', { class: 'kpi' }, 'SITE HEALTH', el('span', { class: 'twv2-health' }, el('div', { class: 'twv2-healthbar' }, this.healthBar))),
      el('span', { class: 'kpi' }, 'DISTRICTS NOMINAL', this.kpiDistricts),
      el('span', { class: 'kpi' }, 'ACTIVE INCIDENTS', this.kpiCrises),
      el('span', { class: 'kpi' }, 'COMMAND SCORE', this.kpiScore),
      this.fixAllBtn,
      aiBtn,
      el('span', { class: 'sep' }, '|'),
      this.clockEl,
    ));

    /* incidents feed */
    this.incidentList = el('div', { class: 'twv2-incidents' }, el('h3', {}, 'LIVE INCIDENTS · FROM THE TWINS'));
    this.hud.appendChild(this.incidentList);

    /* district command panel (hidden until selection) */
    this.districtPanel = null;

    /* event ticker + toasts */
    this.ticker = el('div', { class: 'twv2-ticker' });
    this.toastWrap = el('div', { class: 'twv2-ticker', style: { bottom: '110px' } });
    this.hud.append(this.ticker, this.toastWrap);

    /* time controls */
    this.timeBtns = {};
    const tb = el('div', { class: 'twv2-time' });
    tb.append(this.clockEl.cloneNode(true));
    for (const s of [0, 1, 2, 4, 8]) {
      const b = el('button', { class: s === 1 ? 'on' : '' }, s === 0 ? '❚❚' : `${s}×`);
      b.addEventListener('click', () => this._setSpeed(s));
      this.timeBtns[s] = b;
      tb.appendChild(b);
    }
    this.clockEl = tb.querySelector('.twv2-clock');
    this.hud.appendChild(tb);

    this.rootEl.appendChild(this.hud);
  }

  _setSpeed(s) {
    this.config.settings.speed = s;
    for (const [v, b] of Object.entries(this.timeBtns)) b.classList.toggle('on', +v === s);
    if (s === 0) this.toast('Site simulation paused — twins hold state.', 'info', 2600);
  }

  toast(msg, tone = 'info', duration = 3800) {
    if (!this.toastWrap) return;
    const t = el('div', { class: `twv2-toast ${tone}` }, msg);
    this.toastWrap.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(() => t.remove(), 420); }, duration);
  }

  /* ---------------- district command panel ---------------- */
  _renderDistrictPanel() {
    this.districtPanel?.remove();
    if (!this.selected) { this.districtPanel = null; return; }
    const f = facilityMeta(this.selected);
    const eng = this.twinLink.engines[this.selected];
    const tel = eng.telemetry();
    const panel = el('div', { class: 'twv2-district clickable', style: { '--acc': f.accent } });
    panel.appendChild(el('h2', {}, f.name));
    panel.appendChild(el('div', { class: 'code' }, `${f.code} · REAL DIGITAL TWIN · LIVE`));
    const pv = el('div', { class: 'pv' }, fmtVal(tel.primary.value, tel.primary.digits ?? 1), el('small', {}, tel.primary.unit || ''));
    const meter = el('i', { style: { width: `${clamp(tel.primary.pct ?? 0, 0, 100)}%`, background: STATUS_HEX[tel.status] || f.accent } });
    panel.append(pv, el('div', { class: 'meter' }, meter));
    const rows = el('div', { class: 'rows' });
    for (const r of tel.rows) rows.append(el('div', {}, `${r.label}: `, el('b', {}, `${fmtVal(r.value, r.digits ?? 1)}${r.unit || ''}`)));
    panel.appendChild(rows);

    const acts = el('div', { class: 'twv2-act' });
    for (const a of (ACTIONS[this.selected] || [])) {
      const btn = el('button', { class: a.tone || '' }, a.label);
      btn.addEventListener('click', () => {
        let cmd = { ...a.cmd };
        // "flip" actions read the twin's current state first
        for (const [k, v] of Object.entries(cmd)) if (v === 'flip') cmd[k] = !this._flipState(this.selected, a.cmd);
        this.twinLink.commandFacility(this.selected, cmd);
        this.stats.commands++;
        this.toast(`${f.name}: ${a.label} — applied to the Digital Twin.`, 'ok', 3200);
        this._renderDistrictPanel();
      });
      acts.appendChild(btn);
    }
    panel.appendChild(acts);

    const open = el('button', { class: 'twv2-open' }, 'OPEN CONTROL ROOM ON THE SIMULATOR');
    open.addEventListener('click', () => {
      this.saveConfig();
      this.toast(`Opening ${f.name}'s control room on the Digital Twin Simulator…`, 'ok', 4200);
      this.host.openInfrastructure?.(this.selected);
    });
    panel.appendChild(open);

    this.districtPanel = panel;
    this.hud.appendChild(panel);
  }

  _flipState(facility, cmd) {
    const eng = this.twinLink.engines[facility];
    if (facility === 'water' && cmd.type === 'set-auto-fill') return !eng.cfg.autoFill;
    if (facility === 'water' && cmd.type === 'set-demand') return !eng.cfg.demand?.active;
    return false;
  }

  /* ---------------- incidents (strategy objectives) ---------------- */
  /* Fix-all-warnings: apply every district's remediation in one command. */
  fixAllWarnings() {
    const applied = this.twinLink.fixAll();
    if (!applied.length) {
      this.toast('All districts already nominal — nothing to fix.', 'ok', 3000);
      return applied;
    }
    const byDistrict = {};
    for (const a of applied) byDistrict[a.facility] = (byDistrict[a.facility] || 0) + 1;
    const summary = Object.entries(byDistrict).map(([id, n]) => `${facilityMeta(id).code} ×${n}`).join(', ');
    this.stats.commands += applied.length;
    this.toast(`FIX ALL — ${applied.length} command${applied.length > 1 ? 's' : ''} applied (${summary}).`, 'ok', 4600);
    this._incidentCheck();
    this._updateHud();
    if (this.selected) this._renderDistrictPanel();
    return applied;
  }

  _incidentCheck() {
    const L = this.twinLink;
    for (const f of FACILITIES) {
      const eng = L.engines[f.id];
      const cfg = eng.cfg;
      const tel = eng.telemetry();
      if (tel.status === 'ok') continue;
      if (this.incidents.some(m => m.facility === f.id)) continue;
      const inc = this._incidentFor(f.id, eng, cfg);
      if (inc) {
        this.incidents.push(inc);
        this.toast(`NEW INCIDENT — ${inc.title}`, inc.urgent ? 'danger' : 'warn', 5000);
        this._renderIncidents();
      }
    }
    const clock = L.clock;
    for (const m of this.incidents) {
      if (m.resolved) continue;
      if (m.done()) {
        m.resolved = true;
        this.stats.resolved++;
        this.config.score += m.score; this.config.credits += m.credits;
        this.toast(`INCIDENT RESOLVED — ${m.title} (+${m.score} score, +${m.credits} CR)`, 'ok', 5000);
      } else if (clock - m.created > m.deadline) {
        m.resolved = true; m.failed = true;
        this.stats.failed++;
        this.config.score = Math.max(0, this.config.score - 15);
        this.toast(`Incident expired — ${m.title}. Command score -15.`, 'danger', 5000);
      }
    }
    this.incidents = this.incidents.filter(m => !m.resolved);
    this._renderIncidents();
  }

  _incidentFor(id, eng, cfg) {
    const t = this.twinLink.clock;
    const mk = (title, desc, done, opts = {}) => ({
      id: `${id}-${t}-${Math.random().toString(36).slice(2, 6)}`,
      facility: id, title, desc, done, created: this.twinLink.clock, deadline: opts.deadline ?? 150,
      score: opts.score ?? 25, credits: opts.credits ?? 15, urgent: !!opts.urgent,
    });
    switch (id) {
      case 'water':
        if (eng.leak) return mk('Water supply interrupted', `Booster pump P-01 failed. Restart it from the ${facilityMeta(id).name} command panel.`, () => !eng.leak, { urgent: true, deadline: 120, score: 35, credits: 25 });
        if (eng.level < (cfg.thresholds?.lowLevel ?? 20)) return mk('Reservoir running low', `Tank level ${eng.level.toFixed(0)}% is below the low band. Trigger an emergency fill.`, () => eng.level > (cfg.thresholds?.lowLevel ?? 20) + 4, { score: 25, credits: 15 });
        break;
      case 'solar':
        if (eng.panelFault) return mk('Charge controller fault', 'The array dropped offline. Restore the controller from the solar command panel.', () => !eng.panelFault, { urgent: true, deadline: 120, score: 35, credits: 25 });
        if (eng.soc < (cfg.thresholds?.batteryLow ?? 20)) return mk('Battery reserve critical', `Battery SoC ${eng.soc.toFixed(0)}% under the reserve floor. Shed non-essential circuits.`, () => eng.soc > (cfg.load?.reserveSoc ?? 30) + 4, { score: 25, credits: 15 });
        break;
      case 'conveyor':
        if (eng.jam) return mk('Sorting line jammed', 'Cartons stalled at the diverter. Clear the jam and restart the belt.', () => !eng.jam, { urgent: true, deadline: 90, score: 30, credits: 20 });
        {
          const full = cfg.thresholds?.binFullPercent ?? 92;
          if (eng.binAPct >= full || eng.binBPct >= full) return mk('Sort bin at capacity', 'A collection bin is full and diverting is failing. Empty it.', () => eng.binAPct < full && eng.binBPct < full, { score: 20, credits: 12 });
        }
        break;
      case 'cold': {
        const worst = eng.worstZone;
        if (eng.compressorFault) return mk('Refrigeration plant down', 'Compressor fault — the cold chain is drifting. Restart the plant.', () => !eng.compressorFault, { urgent: true, deadline: 100, score: 40, credits: 30 });
        if (worst > (cfg.thresholds?.criticalTempC ?? -8)) return mk('Cold chain critical', `Warmest zone ${worst.toFixed(1)}°C past the critical band. Close the door and restore compression.`, () => eng.worstZone < (cfg.thresholds?.criticalTempC ?? -8), { urgent: true, deadline: 90, score: 40, credits: 30 });
        if (worst > (cfg.thresholds?.safeTempC ?? -12)) return mk('Cold chain at risk', `Warmest zone ${worst.toFixed(1)}°C above the safe band.`, () => eng.worstZone < (cfg.thresholds?.safeTempC ?? -12), { score: 30, credits: 20 });
        break;
      }
      case 'parking':
        if (eng.overstayCount > 0) return mk('Overstay enforcement', `${eng.overstayCount} vehicle(s) past the limit. Issue citations from the command panel.`, () => eng.overstayCount === 0 || eng.allOverstaysCited(), { score: 20, credits: 12 });
        if (eng.occupancyPct >= (cfg.thresholds?.fullPercent ?? 95)) return mk('Yard at capacity', 'The parking yard is effectively full. Manage turnover.', () => eng.occupancyPct < (cfg.thresholds?.fullPercent ?? 95) - 5, { score: 20, credits: 12 });
        break;
    }
    return null;
  }

  _renderIncidents() {
    this.incidentList.innerHTML = '';
    const head = el('h3', {}, `LIVE INCIDENTS · FROM THE TWINS${this.incidents.length ? ` · ${this.incidents.length}` : ''}`);
    if (this.incidents.length) {
      const fixBtn = el('button', { class: 'twv2-fixall', style: { padding: '4px 10px', fontSize: '10px', float: 'right' } }, '⚡ RESOLVE ALL');
      fixBtn.addEventListener('click', () => this.fixAllWarnings());
      head.appendChild(fixBtn);
    }
    this.incidentList.appendChild(head);
    if (!this.incidents.length) {
      this.incidentList.appendChild(el('div', { class: 'twv2-calm' },
        el('h5', {}, 'All districts nominal'),
        el('p', {}, 'Every twin is inside its operating band. The site incident director may inject faults at any time — stay ready.')));
      return;
    }
    for (const m of this.incidents) {
      const fm = facilityMeta(m.facility);
      const left = Math.max(0, Math.round(m.deadline - (this.twinLink.clock - m.created)));
      this.incidentList.appendChild(el('div', { class: `twv2-inc ${m.urgent ? 'urgent' : ''}` },
        el('h5', {}, m.title),
        el('p', {}, m.desc),
        el('div', { class: 'ttl' }, `${fm.code} · +${m.score} score · expires in ${left}s`)));
    }
  }

  /* ---------------- twin event ticker ---------------- */
  _pullTwinEvents() {
    for (const f of FACILITIES) {
      const inst = this.twinLink.twins[f.id];
      const ev = inst?.events?.[0];
      if (!ev) continue;
      const key = `${f.id}:${ev.ts}`;
      if (this._eventSeen[key]) continue;
      this._eventSeen[key] = true;
      // keep the seen-map small
      const keys = Object.keys(this._eventSeen);
      if (keys.length > 200) delete this._eventSeen[keys[0]];
      const fm = facilityMeta(f.id);
      const tick = el('div', { class: 'twv2-tick' }, `[${ev.time}] ${fm.code} · ${ev.title}`);
      this.ticker.appendChild(tick);
      setTimeout(() => { tick.style.opacity = '0'; tick.style.transition = 'opacity .5s'; setTimeout(() => tick.remove(), 520); }, 6000);
      while (this.ticker.children.length > 4) this.ticker.firstChild.remove();
    }
  }

  /* ---------------- HUD refresh ---------------- */
  _updateHud() {
    const L = this.twinLink;
    const h = Math.floor(L.clock / 3600) % 24, m = Math.floor((L.clock % 3600) / 60);
    this.clockEl.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

    let health = 0, nominal = 0, crises = 0;
    for (const f of FACILITIES) {
      const tel = L.engines[f.id].telemetry();
      health += tel.status === 'ok' ? 20 : tel.status === 'warn' ? 12 : 4;
      if (tel.status === 'ok') nominal++; else crises++;
      const pad = this.map.pads[f.id];
      const col = STATUS_COLOR[tel.status] || 0x3ce58b;
      pad.ringMat.color.set(this.selected === f.id ? 0xffe9a8 : col);
      pad.beaconMat.color.set(col);
      pad.label.draw(f.codeLabel || `${f.code} · ${f.name.split(' ')[0].toUpperCase()}`, tel.status === 'ok' ? 'NOMINAL' : tel.status === 'warn' ? 'WARNING' : 'CRITICAL', STATUS_HEX[tel.status]);
    }
    const healthPct = clamp(health, 0, 100);
    this.healthBar.style.width = `${healthPct}%`;
    this.healthBar.style.background = healthPct >= 80 ? '#3ce58b' : healthPct >= 55 ? '#ffb547' : '#ff4a5f';
    this.kpiDistricts.textContent = `${nominal}/5`;
    this.kpiCrises.textContent = String(this.incidents.length);
    this.kpiCrises.style.color = this.incidents.length ? '#ff8a96' : '#3ce58b';
    this.kpiScore.textContent = String(this.config.score);

    /* fix-all button reflects how many districts need attention */
    const attention = 5 - nominal;
    if (this.fixAllBtn) {
      this.fixAllBtn.textContent = attention > 0 ? `⚠ FIX ALL WARNINGS (${attention})` : '⚠ ALL NOMINAL';
      this.fixAllBtn.classList.toggle('idle', attention === 0);
    }

    /* live district panel refresh (if open) */
    if (this.selected) {
      const tel = L.engines[this.selected].telemetry();
      const pv = this.districtPanel?.querySelector('.pv');
      const meter = this.districtPanel?.querySelector('.meter i');
      if (pv && meter) {
        pv.firstChild.textContent = fmtVal(tel.primary.value, tel.primary.digits ?? 1);
        meter.style.width = `${clamp(tel.primary.pct ?? 0, 0, 100)}%`;
        meter.style.background = STATUS_HEX[tel.status] || '#46a9ff';
      }
    }
  }

  /* ---------------- incident director ---------------- */
  _director(dt) {
    this._acc.director += dt;
    if (this._acc.director < 50) return;
    this._acc.director = 0;
    const clock = this.twinLink.clock;
    const candidates = [
      { id: 'water', can: () => !this.twinLink.engines.water.leak && this.twinLink.engines.water.level > 15, run: () => { this.twinLink.commandFacility('water', { type: 'set-leak', value: true }); return 'Hydraulic fault at the water tower — booster pump down.'; } },
      { id: 'solar', can: () => !this.twinLink.engines.solar.panelFault && this.twinLink.engines.solar.irradiance > 300, run: () => { this.twinLink.commandFacility('solar', { type: 'set-panel-fault', value: true }); return 'PV controller fault — the array dropped offline.'; } },
      { id: 'conveyor', can: () => !this.twinLink.engines.conveyor.jam && this.twinLink.engines.conveyor.speed > 0.5, run: () => { this.twinLink.commandFacility('conveyor', { type: 'set-jam', value: true }); return 'Carton jam at the diverter — the line stalled.'; } },
      { id: 'cold', can: () => !this.twinLink.engines.cold.compressorFault, run: () => { this.twinLink.commandFacility('cold', { type: 'set-compressor-fault', value: true }); return 'Refrigeration compressor trip — the cold chain is drifting.'; } },
    ];
    const avail = candidates.filter(c => c.can() && clock - (this.incidentCooldown[c.id] || -9999) > 240 && !this.incidents.some(m => m.facility === c.id));
    if (!avail.length) return;
    const pick = avail[Math.floor(Math.random() * avail.length)];
    this.incidentCooldown[pick.id] = clock;
    const msg = pick.run();
    this.toast(`INCOMING INCIDENT — ${msg}`, 'danger', 6000);
  }

  /* ---------------- input ---------------- */
  _onKey(e) {
    if (e.code === 'Escape' && this.selected) { this.select(null); return; }
    if (e.code === 'Space' && !this.menuOpen) {
      e.preventDefault();
      this._setSpeed((this.config.settings.speed || 1) > 0 ? 0 : 1);
    }
  }

  _onResize() {
    const w = this.rootEl.clientWidth || window.innerWidth;
    const h = this.rootEl.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }
}
