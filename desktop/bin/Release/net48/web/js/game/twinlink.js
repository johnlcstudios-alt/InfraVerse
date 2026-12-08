/* ============================================================
   TWINLINK — live bridge between TWIN OPS (the game) and the
   InfraVerse digital-twin program.

   The game no longer simulates its own "shadow" twins: it runs
   the REAL twin applications headless (via twinhost.js) — their
   own buildWorld geometry, their own engines, their own saved
   configurations. TwinLink wraps each real twin instance in a
   small adapter that exposes the exact interface the game
   consumes (telemetry, commands, persistence) by driving the
   twin's real public API — the same fields and methods the
   twin's own control room uses.

   Two sync channels remain:

   1. PERSISTENT — every twin persists through its own
      saveConfig() into `idt.<id>.config` (the program's store),
      so the simulator continues from the game-evolved state.

   2. LIVE — a BroadcastChannel bus (`idt-twinbus`): while a
      facility control room runs in a co-open browser tab,
      base.js publishes live snapshots and receives config
      patches from the game.
   ============================================================ */
import { storage } from '../core/storage.js';
import { createHeadlessTwin, createStubHost } from './twinhost.js';
/* The command adapters live in core/twin-adapters.js so every surface drives
   the twins through ONE vocabulary: TwinOps v2 (below), the add-on dashboards,
   the facility control rooms and the AI Operations Assistant.
   Re-exported here so existing importers keep working. */
import { ADAPTERS, createAdapter, applyAdapterCommand } from '../core/twin-adapters.js';
export { ADAPTERS, createAdapter, applyAdapterCommand };

export const BUS_CHANNEL = 'idt-twinbus';

export const FACILITIES = [
  { id: 'water',    name: 'Smart Water Tank',      code: 'H2O-02', accent: '#46a9ff', accentRgb: '70, 169, 255' },
  { id: 'solar',    name: 'Solar & Battery',       code: 'SOL-05', accent: '#a98bff', accentRgb: '169, 139, 255' },
  { id: 'conveyor', name: 'Conveyor Sorting Line', code: 'CVY-03', accent: '#ffb547', accentRgb: '246, 180, 75' },
  { id: 'cold',     name: 'Cold Storage Room',     code: 'CLD-04', accent: '#63b6ff', accentRgb: '99, 182, 255' },
  { id: 'parking',  name: 'Smart Parking Lot',     code: 'PKG-01', accent: '#36e2c2', accentRgb: '54, 226, 194' },
];

export function facilityMeta(id) { return FACILITIES.find(f => f.id === id) || null; }
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function deepMerge(base, patch) {
  if (Array.isArray(base)) return Array.isArray(patch) ? patch.slice() : base.slice();
  if (base && typeof base === 'object' && patch && typeof patch === 'object' && !Array.isArray(patch)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) out[k] = k in base ? deepMerge(base[k], v) : v;
    return out;
  }
  return patch === undefined ? base : patch;
}

export function readTwinConfig(id) {
  const saved = storage.get(`idt.${id}.config`, null);
  return pruneNulls(saved && typeof saved === 'object' ? saved : {});
}

export function writeTwinConfigPatch(id, patch) {
  const current = readTwinConfig(id);
  const next = deepMerge(current, pruneNulls(patch));
  storage.set(`idt.${id}.config`, next);
  return next;
}

/* ---------------- live bus (mirrored by base.js) ---------------- */
export function createTwinBus() {
  let channel = null;
  try { channel = new BroadcastChannel(BUS_CHANNEL); } catch { channel = null; }
  const subs = new Set();
  const onMessage = (ev) => {
    const msg = ev?.data;
    if (!msg || typeof msg !== 'object') return;
    for (const fn of subs) { try { fn(msg); } catch (e) { console.warn('twinbus handler failed', e); } }
  };
  if (channel) channel.addEventListener('message', onMessage);
  return {
    kind: 'twinbus',
    publishSnapshot(snap) { if (channel) { try { channel.postMessage({ type: 'snapshot', ...snap }); } catch { /* ignore */ } } },
    sendCommand(facility, cmd, from) {
      const msg = { type: 'command', facility, cmd, from: from || 'game', t: Date.now() };
      if (channel) { try { channel.postMessage(msg); } catch { /* ignore */ } }
      return msg;
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    close() { if (channel) { try { channel.close(); } catch { /* ignore */ } } subs.clear(); },
  };
}

/* The command adapters live in core/twin-adapters.js (imported above) so
   every surface drives the twins through ONE vocabulary: TwinOps v2 (below),
   the add-on dashboards, the facility control rooms and the AI assistant. */

const TWIN_MODULES = {
  water: () => import('../infrastructures/water.js'),
  solar: () => import('../infrastructures/solar.js'),
  conveyor: () => import('../infrastructures/conveyor.js'),
  cold: () => import('../infrastructures/cold.js'),
  parking: () => import('../infrastructures/parking.js'),
};

/* ============================================================
   createTwinLink — builds the five real twins headless and wraps
   them in adapters. Async (module load + world build).
   ============================================================ */
export async function createTwinLink() {
  const host = createStubHost();
  const twins = {};
  const adapters = {};
  for (const f of FACILITIES) {
    const mod = await TWIN_MODULES[f.id]();
    const inst = createHeadlessTwin(mod.default, host);
    twins[f.id] = inst;
    adapters[f.id] = new (ADAPTERS[f.id])(inst);
  }

  const live = {};          // facilityId -> { t, snapshot } when co-open twin publishes
  const lastLive = {};      // facilityId -> recent live-state commands (replayed when the twin comes online)
  const pending = {};       // accumulated sim time for staggered far-district ticking
  let bus = null;
  let unsub = null;
  let clock = 10 * 3600 + 20 * 60;   // shared site clock (matches the solar twin's meaningful start)
  let persistTimer = null;

  /* dt accrues for every twin every frame (clocks stay coherent), but engine
     updates are cadenced: near districts at 30 Hz (staggered across frames),
     far culled districts at ~7.5 Hz — invisible, so the reduced rate is free
     performance. Physics steps stay small via sub-stepping. */
  function tick(dt, frame = 0, nearSet = null) {
    clock += dt;
    FACILITIES.forEach((f, idx) => {
      const inst = twins[f.id];
      inst.simTime = clock;
      pending[f.id] = Math.min((pending[f.id] || 0) + dt, 0.15);
      const near = !nearSet || nearSet.has(f.id);
      const due = near ? (frame % 2 === idx % 2) : (frame % 8 === idx % 8);
      if (due) {
        let step = pending[f.id];
        pending[f.id] = 0;
        inst.simDt = step;
        // the twins' physics assume small steps — sub-step like their own loop does
        while (step > 0.0001) {
          const s = Math.min(step, 0.04);
          try { inst.updateSimulation(s); } catch (e) { console.error(`twin ${f.id} update failed`, e); }
          step -= s;
        }
      }
    });
    // alarm + sensor-visual cadence mirrors the twins' own loop
    this._alarmAccum = (this._alarmAccum || 0) + dt;
    if (this._alarmAccum >= 0.4) {
      this._alarmAccum = 0;
      for (const f of FACILITIES) {
        try { twins[f.id].evaluateAlarms(); } catch { /* ignore */ }
      }
    }
    this._visAccum = (this._visAccum || 0) + dt;
    if (this._visAccum >= 0.2) {
      this._visAccum = 0;
      for (const f of FACILITIES) {
        try { twins[f.id].updateSensorVisuals(); } catch { /* ignore */ }
      }
    }
    const now = Date.now();
    for (const f of FACILITIES) if (live[f.id] && now - live[f.id].t > 2500) live[f.id] = null;
  }

  function handleBusMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'snapshot' && twins[msg.facility]) {
      const wasLive = !!live[msg.facility];
      live[msg.facility] = { t: Date.now(), snapshot: msg };
      // a twin control room just came online: replay the recent live-state
      // commands so its visible state matches the game (its own channel
      // subscription did not exist when they were first sent)
      if (!wasLive && Array.isArray(lastLive[msg.facility]) && lastLive[msg.facility].length) {
        for (const lc of lastLive[msg.facility]) bus?.sendCommand(msg.facility, lc, 'game-replay');
        lastLive[msg.facility] = [];
      }
    }
  }

  function commandFacility(id, cmd) {
    const ad = adapters[id];
    if (!ad) return false;
    // a twin's internal error must never surface as an uncaught Application
    // Error — log it and keep the shift running
    let res;
    try {
      res = ad.applyCommand(cmd);
    } catch (e) {
      console.warn(`twin command failed (${id}/${cmd?.type})`, e);
      return false;
    }
    if (res === true || (res && res.handled)) {
      // live state effects (door targets, fault flags, bin resets…) reach a
      // co-open twin immediately, then the persisted config patch follows
      let liveCmds = null;
      try { liveCmds = ad.liveFor?.(cmd) || null; } catch (e) { console.warn('liveFor failed', e); }
      if (Array.isArray(liveCmds)) {
        for (const lc of liveCmds) bus?.sendCommand(id, lc, 'game');
        lastLive[id] = (lastLive[id] || []).concat(liveCmds).slice(-12);
      } else {
        bus?.sendCommand(id, cmd, 'game');
      }
      if (ad.persistPatch) { try { bus?.sendCommand(id, { type: 'config-patch', patch: ad.persistPatch() }, 'game'); } catch { /* ignore */ } }
      schedulePersist();
      return res;
    }
    return false;
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistAll, 1200);
  }

  /* Fix-all-warnings: every district in warn/danger states receives its
     remediation commands at once (repairs, restarts, sheds, citations). */
  function fixAll() {
    const applied = [];
    for (const f of FACILITIES) {
      const ad = adapters[f.id];
      if (!ad || typeof ad.fixAll !== 'function') continue;
      let cmds = null;
      try { cmds = ad.fixAll() || []; } catch (e) { console.warn('fixAll failed', f.id, e); continue; }
      for (const cmd of cmds) {
        if (commandFacility(f.id, cmd)) applied.push({ facility: f.id, cmd });
      }
    }
    return applied;
  }

  function persistAll() {
    for (const f of FACILITIES) adapters[f.id].persistAll();
  }

  function attachBus(theBus) {
    bus = theBus;
    unsub?.();
    unsub = theBus?.subscribe(handleBusMessage) || null;
  }

  function dispose() {
    unsub?.(); unsub = null;
    clearTimeout(persistTimer);
    persistAll();
  }

  return {
    twins, engines: adapters, adapters,
    get clock() { return clock; }, set clock(v) { clock = v; },
    tick, commandFacility, fixAll, attachBus, dispose, persistAll,
    markDirty: () => schedulePersist(),
    isLive: (id) => !!live[id],
    liveSnapshot: (id) => live[id]?.snapshot || null,
    readConfig: readTwinConfig,
    writePatch: (id, patch) => { const out = writeTwinConfigPatch(id, patch); bus?.sendCommand(id, { type: 'config-patch', patch }, 'game'); return out; },
  };
}
