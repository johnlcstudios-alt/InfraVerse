/* ============================================================
   PARKFLOW — Smart Parking Lot operations dashboard
   ------------------------------------------------------------
   A redesigned operations console over the EXISTING Smart Parking
   Lot digital twin (web/js/infrastructures/parking.js). The 18-bay
   layout, the procedural vehicles, the barriers, the booth, the
   CCTV masts and the canopy are the original model's — the twin is
   instantiated headlessly (game/twinhost.js) and its own
   updateSimulation() drives everything on screen.

   Every figure is read from the live twin; every control invokes
   the twin's real API and persists through the original
   idt.parking.config store.
   ============================================================ */
import AddonDashboard, { el, fmtNum } from './addon-base.js';

export const meta = {
  id: 'parkflow',
  code: 'PKG-01',
  name: 'PARKFLOW',
  description: 'Smart Parking Lot operations dashboard — the original 18-bay digital twin with live occupancy, gate and enforcement control.',
};

const VEHICLE_TYPES = [
  { value: 'sedan', label: 'Sedan' },
  { value: 'suv', label: 'SUV' },
  { value: 'van', label: 'Van' },
];

export default class ParkflowDashboard extends AddonDashboard {
  constructor(host) {
    super(host, {
      ...meta,
      facilityId: 'parking',
      facilityLabel: 'Smart Parking Lot · PKG-01',
      short: 'PKG',
      accent: '#36e2c2',
      accentRgb: '54, 226, 194',
      camera: { pos: [30, 26, 34], target: [0, 1, 0] },
    });
    this.panel = { title: 'PARKING BAYS', render: (ctx) => this._panel(ctx) };
  }

  /* ---------------- KPI strip ---------------- */
  kpis(ctx) {
    const i = ctx.inst;
    const slots = i.slots || [];
    const occupied = slots.filter(s => s.status === 'occupied').length;
    const available = slots.filter(s => s.status === 'available' && !s.disabled).length;
    const reserved = slots.filter(s => s.status === 'reserved' || s.reserved).length;
    const disabled = slots.filter(s => s.disabled || s.status === 'disabled').length;
    const inside = (i.vehicles || []).filter(v => v.state === 'parked').length;
    const alarms = i.getActiveAlarms ? i.getActiveAlarms().length : 0;
    const entry = i.barriers?.entry?.state || 'CLOSED';
    const exit = i.barriers?.exit?.state || 'CLOSED';
    const occ = i.occupancyPercent ? i.occupancyPercent() : (occupied / Math.max(1, slots.length)) * 100;
    const over = ctx.adapter.overstayCount || 0;
    return [
      { id: 'spaces', label: 'Total spaces', value: slots.length },
      { id: 'occupied', label: 'Occupied', value: occupied, tone: occupied / Math.max(1, slots.length) > 0.9 ? 'warn' : null },
      { id: 'available', label: 'Available', value: available, tone: 'ok' },
      { id: 'reserved', label: 'Reserved', value: reserved },
      { id: 'disabled', label: 'Disabled', value: disabled },
      { id: 'occupancy', label: 'Occupancy', value: occ, unit: '%', digits: 1, tone: occ >= (i.config.thresholds?.fullPercent ?? 95) ? 'danger' : (occ > 85 ? 'warn' : null) },
      { id: 'inside', label: 'Vehicles inside', value: inside },
      { id: 'arrivals', label: 'Arrivals', value: i.enteredTotal || 0 },
      { id: 'departures', label: 'Departures', value: i.exitedTotal || 0 },
      { id: 'entry', label: 'Entry barrier', value: entry, tone: entry === 'OPEN' ? 'ok' : (entry === 'OPENING' ? 'warn' : null) },
      { id: 'exit', label: 'Exit barrier', value: exit, tone: exit === 'OPEN' ? 'ok' : (exit === 'OPENING' ? 'warn' : null) },
      { id: 'overstay', label: 'Overstays', value: over, tone: over ? 'danger' : 'ok' },
      { id: 'alarms', label: 'Active alarms', value: alarms, tone: alarms ? 'warn' : 'ok' },
    ];
  }

  health(ctx) {
    const alarms = ctx.inst.getActiveAlarms ? ctx.inst.getActiveAlarms() : [];
    const crit = alarms.filter(a => a.severity === 'critical').length;
    if (crit) return { label: `${crit} CRITICAL`, tone: 'danger' };
    if (alarms.length) return { label: `${alarms.length} WARNING`, tone: 'warn' };
    return { label: 'HEALTHY', tone: 'ok' };
  }

  /* ---------------- operations ---------------- */
  sections(ctx) {
    const i = ctx.inst;
    const cfg = i.config;
    return [
      {
        title: 'GATE CONTROL', sub: 'entry + exit',
        controls: [
          { kind: 'button', label: '▲ OPEN ENTRY', tone: 'primary', run: () => { i.barriers.entry.open(); i.refreshLive(); } },
          { kind: 'button', label: '▼ CLOSE ENTRY', run: () => { i.barriers.entry.close(); i.refreshLive(); } },
          { kind: 'button', label: '▲ OPEN EXIT', tone: 'primary', run: () => { i.barriers.exit.open(); i.refreshLive(); } },
          { kind: 'button', label: '▼ CLOSE EXIT', run: () => { i.barriers.exit.close(); i.refreshLive(); } },
          { kind: 'toggle', label: 'Entry automatic mode', get: () => !!i.barriers.entry.auto, set: (c, v) => { i.barriers.entry.auto = v; i.barriers.entry.autoConfig.auto = v; cfg.gates.entry.auto = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Exit automatic mode', get: () => !!i.barriers.exit.auto, set: (c, v) => { i.barriers.exit.auto = v; i.barriers.exit.autoConfig.auto = v; cfg.gates.exit.auto = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Entry loop sensor', get: () => i.sensorCfg('entry-loop')?.enabled !== false, set: (c, v) => { i.setSensorEnabled('entry-loop', v); i.saveSoon(); } },
          { kind: 'toggle', label: 'Exit loop sensor', get: () => i.sensorCfg('exit-loop')?.enabled !== false, set: (c, v) => { i.setSensorEnabled('exit-loop', v); i.saveSoon(); } },
        ],
      },
      {
        title: 'VEHICLE OPERATIONS',
        controls: [
          { kind: 'button', label: '＋ SPAWN VEHICLE', tone: 'primary', run: () => { i.spawnVehicle({ type: 'sedan' }); i.refreshLive(); } },
          { kind: 'button', label: '＋ QUEUE 3 ARRIVALS', run: () => { for (let n = 0; n < 3; n++) i.pendingArrivals.push({ due: i.simTime + n * 18, options: { automatic: false } }); i.logEvent('Arrival scheduled', '3 vehicles queued for arrival.', 'info'); } },
          { kind: 'button', label: '⇥ DEPART VEHICLE', run: () => { const v = (i.vehicles || []).find(x => x.state === 'parked'); if (v) { i.departVehicle(v); i.refreshLive(); } else this.toast('No parked vehicle to depart.', 'info'); } },
          { kind: 'button', label: '␡ CLEAR ALL VEHICLES', tone: 'danger', run: () => { i.clearVehicles(); i.refreshLive(); } },
          { kind: 'select', label: 'Vehicle type', options: VEHICLE_TYPES, get: () => 'sedan', set: (c, v) => { i.spawnVehicle({ type: v }); i.refreshLive(); } },
        ],
      },
      {
        title: 'ARRIVALS & ENFORCEMENT',
        controls: [
          { kind: 'toggle', label: 'Automatic arrivals', get: () => cfg.spawn?.autoSpawn !== false, set: (c, v) => ctx.command({ type: 'set-auto-spawn', value: v }) },
          { kind: 'slider', label: 'Arrival interval', min: 5, max: 90, step: 1, get: () => cfg.spawn?.interval ?? 22, set: (c, v) => { cfg.spawn.interval = v; i.saveSoon(); }, format: (v) => `${v} min` },
          { kind: 'slider', label: 'Maximum vehicles', min: 1, max: 18, step: 1, get: () => cfg.spawn?.maxVehicles ?? 12, set: (c, v) => { cfg.spawn.maxVehicles = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Overstay limit', min: 1, max: 240, step: 1, get: () => cfg.thresholds?.overstayMinutes ?? 15, set: (c, v) => ctx.command({ type: 'set-overstay-limit', value: v }), format: (v) => `${v} min` },
          { kind: 'button', label: '⚠ CITE OVERSTAYS', tone: 'warn', run: () => { const r = ctx.command({ type: 'cite-overstays' }); this.toast(r?.cited ? `${r.cited} citation(s) issued.` : 'No outstanding overstays.', r?.cited ? 'warn' : 'ok'); } },
          { kind: 'button', label: '⏱ TRIGGER OVERSTAY TEST', tone: 'warn', run: () => { const v = (i.vehicles || []).find(x => x.state === 'parked'); if (!v) { this.toast('No parked vehicle for the test.', 'info'); return; } v.arrivalSim = i.simTime - (i.threshold('overstayMinutes', 15) * 60 + 30); v.parkedAt = v.arrivalSim; i.evaluateAlarms(); this.toast(`Overstay condition set for ${v.plate}.`, 'warn'); } },
        ],
      },
      {
        title: 'FACILITY & LIGHTING',
        controls: [
          { kind: 'toggle', label: 'Site lighting', get: () => !!i.lightingOn, set: (c, v) => { i.setLightingState(v); cfg.lightingOn = v; i.saveSoon(); } },
          ...(i.cctv || []).map((cam, n) => ({
            kind: 'toggle', label: `CCTV 0${n + 1} recording`, get: () => !!cam.on, set: (c, v) => { cam.on = v; i.saveSoon(); },
          })),
          { kind: 'toggle', label: 'Manual operation mode', get: () => !!i.manualMode, set: (c, v) => { i.setManual(v); } },
        ],
      },
      {
        title: 'DIAGNOSTICS',
        controls: [
          { kind: 'toggle', label: 'Entry sensor failure', get: () => !!i.faults?.sensor, set: (c, v) => { i.faults.sensor = v; i.setSensorEnabled('entry-loop', !v); i.logEvent(v ? 'Sensor fault injected' : 'Sensor fault cleared', 'Entry loop detector diagnostic.', v ? 'warn' : 'ok'); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Unauthorized occupancy', get: () => !!i.unauthorizedSlot, set: (c, v) => {
            if (v) {
              const slot = i.slots.find(s => s.status === 'available' && !s.disabled);
              if (!slot) { this.toast('No available bay to inject.', 'info'); return; }
              slot.unauthorized = true; slot.status = 'occupied'; i.unauthorizedSlot = slot; i.refreshSlot(slot); i.setSensorValue(slot.sensorId, 1);
              i.logEvent('Unauthorized occupancy', `Bay ${slot.id} latched with no registered vehicle.`, 'warn');
            } else if (i.unauthorizedSlot) {
              const slot = i.unauthorizedSlot;
              slot.unauthorized = false; slot.status = 'available'; slot.vehicleId = null; i.refreshSlot(slot); i.setSensorValue(slot.sensorId, 0); i.unauthorizedSlot = null;
              i.logEvent('Unauthorized occupancy cleared', 'Bay returned to available.', 'ok');
            }
            i.evaluateAlarms(); i.saveSoon();
          } },
          { kind: 'button', label: '↺ RESTORE DIAGNOSTICS', run: () => { i.faults.sensor = false; i.setSensorEnabled('entry-loop', true); if (i.unauthorizedSlot) { const s = i.unauthorizedSlot; s.unauthorized = false; s.status = 'available'; i.refreshSlot(s); i.unauthorizedSlot = null; } i.evaluateAlarms(); this.toast('Diagnostic state restored.', 'ok'); } },
        ],
      },
    ];
  }

  /* ---------------- bay status panel ---------------- */
  _panel(ctx) {
      const i = ctx.inst;
      const wrap = el('div');
      const grid = el('div', { class: 'adn-baygrid' });
      for (const s of i.slots || []) {
        const cls = s.disabled ? 'disabled' : (s.status === 'occupied' ? 'occupied' : (s.status === 'reserved' || s.reserved ? 'reserved' : 'available'));
        const b = el('div', { class: `adn-bay ${cls}`, title: `${s.id} — ${s.status}${s.vehicleId ? ' · ' + s.vehicleId : ''}` }, s.id.replace('P-', ''));
        b.addEventListener('click', () => this.selectObject(`slot.${s.id}`));
        grid.appendChild(b);
      }
      wrap.appendChild(grid);

      const legend = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px', fontSize: '10px', color: '#8fa8b8' } });
      legend.append(
        el('span', {}, '● Available'), el('span', { style: { color: '#ff9dab' } }, '● Occupied'),
        el('span', { style: { color: '#ffcf85' } }, '● Reserved'), el('span', { style: { color: '#93a9b8' } }, '● Disabled'),
      );
      wrap.appendChild(legend);

      const eq = el('div', { style: { marginTop: '10px' } });
      for (const item of (i.equipment || [])) {
        let st = 'READY', tone = 'ok';
        try { st = item.status(); tone = item.tone(); } catch { /* ignore */ }
        eq.appendChild(el('div', { class: 'adn-bayrow' },
          el('span', {}, item.name || item.id),
          el('b', { class: `tone-${tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : 'ok'}` }, String(st))));
      }
      wrap.appendChild(eq);
      return wrap;
  }

  /* ---------------- bottom status strip ---------------- */
  status(ctx) {
    const i = ctx.inst;
    const slots = i.slots || [];
    const occupied = slots.filter(s => s.status === 'occupied').length;
    const free = slots.filter(s => s.status === 'available' && !s.disabled).length;
    const entry = i.barriers?.entry;
    const exit = i.barriers?.exit;
    return {
      title: 'PARKING FLOW',
      rows: [
        { label: 'OCCUPANCY', value: `${fmtNum(i.occupancyPercent?.() ?? 0, 1)} %` },
        { label: 'BAYS FREE', value: String(free) },
        { label: 'VEHICLES', value: String((i.vehicles || []).length) },
        { label: 'ENTERED', value: String(i.enteredTotal || 0) },
        { label: 'EXITED', value: String(i.exitedTotal || 0) },
        { label: 'OVERSTAYS', value: String(ctx.adapter.overstayCount || 0), tone: ctx.adapter.overstayCount ? 'danger' : 'ok' },
      ],
      flows: [
        { label: 'ENTRY GATE', active: entry?.state === 'OPEN' || entry?.state === 'OPENING' },
        { label: 'DRIVE LANE', active: (i.vehicles || []).some(v => v.state === 'arriving') },
        { label: `${occupied} BAYS OCCUPIED`, active: occupied > 0 },
        { label: 'DRIVE LANE', active: (i.vehicles || []).some(v => v.state === 'departing') },
        { label: 'EXIT GATE', active: exit?.state === 'OPEN' || exit?.state === 'OPENING' },
      ],
    };
  }
}
