/* ============================================================
   FROSTCORE — Cold Storage operations dashboard
   ------------------------------------------------------------
   A redesigned cold-chain control centre over the EXISTING Cold
   Storage Room twin (web/js/infrastructures/cold.js). The insulated
   hall, the four thermal zones, the walk-in door, condensing unit
   CU-01, evaporator EVAP-02, the refrigerant manifold, HC-01, CP-01,
   the racks and the 14 inventory lines are the original model — the
   twin's own thermal, humidity and refrigeration engines drive the
   live temperatures.
   ============================================================ */
import AddonDashboard, { el, fmtNum } from './addon-base.js';

export const meta = {
  id: 'frostcore',
  code: 'CLD-04',
  name: 'FROSTCORE',
  description: 'Cold Storage operations dashboard — the original four-zone cold room with live refrigeration, door and cold-chain inventory control.',
};

const ZONE_IDS = ['A', 'B', 'C', 'D'];

export default class FrostcoreDashboard extends AddonDashboard {
  constructor(host) {
    super(host, {
      ...meta,
      facilityId: 'cold',
      facilityLabel: 'Cold Storage Room · CLD-04',
      short: 'CLD',
      accent: '#63b6ff',
      accentRgb: '99, 182, 255',
      camera: { pos: [24, 20, 28], target: [0, 2, 0] },
    });
    this.panel = { title: 'ZONES & COLD CHAIN', render: (ctx) => this._panel(ctx) };
  }

  kpis(ctx) {
    const i = ctx.inst;
    const z = i.zones || [];
    const comp = i.compressor;
    const alarms = i.getActiveAlarms ? i.getActiveAlarms().length : 0;
    const risk = i.spoilageRiskItems ? i.spoilageRiskItems().length : 0;
    const door = i.doors;
    const zone = (id) => z.find(x => x.id === id);
    const toneFor = (t) => {
      const th = i.config.thresholds || {};
      if (t >= (th.criticalTempC ?? -8)) return 'danger';
      if (t >= (th.safeTempC ?? -12)) return 'warn';
      return 'ok';
    };
    return [
      { id: 'avg', label: 'Room average', value: i.averageTemp ? i.averageTemp() : 0, unit: '°C', digits: 1, tone: toneFor(i.averageTemp ? i.averageTemp() : 0) },
      { id: 'za', label: 'Freezer A', value: zone('A')?.temp, unit: '°C', digits: 1, tone: toneFor(zone('A')?.temp ?? -18) },
      { id: 'zb', label: 'Freezer B', value: zone('B')?.temp, unit: '°C', digits: 1, tone: toneFor(zone('B')?.temp ?? -18) },
      { id: 'zc', label: 'Chill C', value: zone('C')?.temp, unit: '°C', digits: 1, tone: toneFor(zone('C')?.temp ?? -16) },
      { id: 'zd', label: 'Medical D', value: zone('D')?.temp, unit: '°C', digits: 1, tone: toneFor(zone('D')?.temp ?? -17) },
      { id: 'comp', label: 'Compressor CU-01', value: comp?.status || 'STANDBY', tone: comp?.tone === 'danger' ? 'danger' : (comp?.on ? 'ok' : 'warn') },
      { id: 'door', label: 'Walk-in door', value: door?.state || 'CLOSED', tone: door?.isOpen ? 'warn' : 'ok' },
      { id: 'doorsec', label: 'Door open time', value: door?.openElapsed ?? 0, unit: 's', digits: 0, tone: (door?.openElapsed ?? 0) > (i.config.thresholds?.doorOpenSeconds ?? 120) ? 'warn' : null },
      { id: 'hum', label: 'Room humidity', value: i.humidity, unit: '%', digits: 0, tone: (i.humidity ?? 0) > (i.config.thresholds?.humidityHigh ?? 80) || (i.humidity ?? 0) < (i.config.thresholds?.humidityLow ?? 40) ? 'warn' : 'ok' },
      { id: 'stock', label: 'Stock units', value: ctx.adapter.stockUnits },
      { id: 'risk', label: 'Spoilage risk', value: risk, tone: risk ? 'danger' : 'ok' },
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

  sections(ctx) {
    const i = ctx.inst;
    const cfg = i.config;
    return [
      {
        title: 'REFRIGERATION PLANT',
        controls: [
          { kind: 'toggle', label: 'Compressor CU-01', get: () => !!cfg.compressor?.on, set: (c, v) => ctx.command({ type: 'set-compressor', value: v }) },
          { kind: 'button', label: '⟳ RESTART PLANT', tone: 'warn', run: () => { try { i.compressor.restart(); this.toast('Compressor restart sequence started.', 'warn'); } catch (e) { this.toast('Restart failed', 'danger'); } } },
          { kind: 'button', label: '⛔ INJECT COMPRESSOR FAULT', tone: 'danger', run: () => { try { i.compressor.injectFault('High-pressure lockout'); i.evaluateAlarms(); this.toast('Compressor fault injected.', 'danger'); } catch (e) { this.toast('Fault injection failed', 'danger'); } } },
          { kind: 'slider', label: 'Target temperature', min: -30, max: 10, step: 0.5, get: () => cfg.compressor?.targetTemp ?? -18, set: (c, v) => ctx.command({ type: 'set-target-temp', value: v }), format: (v) => `${(+v).toFixed(1)} °C` },
          { kind: 'slider', label: 'Cooling intensity', min: 20, max: 100, step: 1, get: () => cfg.compressor?.intensity ?? 78, set: (c, v) => { cfg.compressor.intensity = v; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'slider', label: 'Evaporator fan speed', min: 0, max: 100, step: 1, get: () => cfg.compressor?.fanSpeed ?? 65, set: (c, v) => { cfg.compressor.fanSpeed = v; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'toggle', label: 'Liquid line valve', get: () => !!cfg.compressor?.liquidValve, set: (c, v) => { cfg.compressor.liquidValve = v; i.saveSoon(); } },
          { kind: 'button', label: '❄ START DEFROST CYCLE', tone: 'warn', run: () => { i.startDefrost('manual'); this.toast('Defrost cycle started.', 'warn'); } },
        ],
      },
      {
        title: 'WALK-IN DOOR',
        controls: [
          { kind: 'button', label: '▶ OPEN DOOR', tone: 'warn', run: () => { i.doors.open('operator'); i.evaluateAlarms(); } },
          { kind: 'button', label: '■ CLOSE DOOR', tone: 'primary', run: () => { i.doors.close('operator'); i.evaluateAlarms(); } },
          { kind: 'toggle', label: 'Automatic door', get: () => !!cfg.door?.auto, set: (c, v) => { cfg.door.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Auto-close delay', min: 5, max: 300, step: 5, get: () => cfg.door?.autoCloseDelay ?? 20, set: (c, v) => { cfg.door.autoCloseDelay = v; i.saveSoon(); }, format: (v) => `${v} s` },
          { kind: 'toggle', label: 'Door sensor', get: () => i.sensorCfg('door-state')?.enabled !== false, set: (c, v) => { i.setSensorEnabled('door-state', v); i.saveSoon(); } },
        ],
      },
      {
        title: 'ZONE DAMPERS',
        sub: 'cooling air share',
        controls: ZONE_IDS.map((zid) => ({
          kind: 'slider',
          label: `Zone ${zid} damper`,
          min: 0.2, max: 1.0, step: 0.02,
          get: () => cfg.zones?.[zid]?.damper ?? 0.8,
          set: (c, v) => ctx.command({ type: 'set-damper', zone: zid, value: v }),
          format: (v) => `${Math.round(v * 100)} %`,
        })),
      },
      {
        title: 'CLIMATE & HUMIDITY',
        controls: [
          { kind: 'toggle', label: 'Automatic humidity control', get: () => !!cfg.humidity?.auto, set: (c, v) => { cfg.humidity.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Humidity target', min: 30, max: 90, step: 1, get: () => cfg.humidity?.target ?? 68, set: (c, v) => { cfg.humidity.target = v; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'toggle', label: 'Dehumidifier', get: () => !!cfg.humidity?.dehumidifier, set: (c, v) => { cfg.humidity.dehumidifier = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Zone heat map', get: () => !!cfg.heatmap, set: (c, v) => { cfg.heatmap = v; try { i.setHeatmapVisible(v); } catch { /* ignore */ } i.saveSoon(); } },
          { kind: 'toggle', label: 'Cold room lighting', get: () => !!cfg.lighting?.on, set: (c, v) => { cfg.lighting.on = v; try { i.setLightingState(v); } catch { /* ignore */ } i.saveSoon(); } },
          { kind: 'toggle', label: 'Automatic defrost', get: () => !!cfg.defrost?.auto, set: (c, v) => { cfg.defrost.auto = v; i.saveSoon(); } },
        ],
      },
      {
        title: 'COLD-CHAIN INVENTORY',
        controls: [
          { kind: 'toggle', label: 'Consumption simulation', get: () => !!cfg.consumption?.enabled, set: (c, v) => { cfg.consumption.enabled = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Automatic restock', get: () => !!cfg.consumption?.restock, set: (c, v) => { cfg.consumption.restock = v; i.saveSoon(); } },
          { kind: 'select', label: 'Add stock to zone', options: ZONE_IDS.map(z => ({ value: z, label: `Zone ${z}` })), get: () => 'A', set: (c, v) => {
            const zones = i.zones || [];
            const z = zones.find(x => x.id === v);
            try {
              i.addInventoryItem({ name: `Trial Stock ${v}`, category: 'food', qty: 10, zone: v, requiredTemp: z ? z.temp : -16, expiration: '2027-06-30' });
              this.toast(`Stock added to zone ${v}.`, 'ok');
            } catch (e) { this.toast('Could not add stock: ' + (e?.message || e), 'danger'); }
          } },
          { kind: 'button', label: '␡ REMOVE EXPIRED STOCK', tone: 'warn', run: () => {
            let n = 0;
            for (const it of [...(i.inventory || [])]) { if (i.itemStatus?.(it) === 'EXPIRED') { try { i.removeInventoryItem(it.id); n++; } catch { /* ignore */ } } }
            this.toast(n ? `${n} expired line(s) removed.` : 'No expired stock to remove.', n ? 'warn' : 'ok');
          } },
        ],
      },
      {
        title: 'DIAGNOSTICS',
        controls: [
          { kind: 'toggle', label: 'Thermal sensor fault', get: () => !!i.faults?.sensor, set: (c, v) => { i.faults.sensor = v; for (const z of ZONE_IDS) i.setSensorEnabled(`zone-${z.toLowerCase()}-temp`, !v); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Door sensor fault', get: () => !!i.faults?.doorSensor, set: (c, v) => { i.faults.doorSensor = v; i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'button', label: '↺ RESTORE PLANT', tone: 'warn', run: () => { try { i.compressor.restart(); } catch { /* ignore */ } i.faults.compressor = false; i.faults.sensor = false; cfg.compressor.on = true; for (const z of ZONE_IDS) i.setSensorEnabled(`zone-${z.toLowerCase()}-temp`, true); i.evaluateAlarms(); this.toast('Plant and telemetry restored.', 'ok'); } },
          { kind: 'button', label: '⛨ EMERGENCY COOLING', tone: 'primary', run: () => { cfg.compressor.on = true; cfg.compressor.intensity = 100; ctx.command({ type: 'set-target-temp', value: -24 }); this.toast('Emergency cooling engaged.', 'ok'); } },
        ],
      },
    ];
  }

  /* ---------------- zone + inventory panel ---------------- */
  _panel(ctx) {
      const i = ctx.inst;
      const wrap = el('div');
      const th = i.config.thresholds || {};

      for (const z of (i.zones || [])) {
        const t = z.temp;
        const tone = t >= (th.criticalTempC ?? -8) ? 'danger' : (t >= (th.safeTempC ?? -12) ? 'warn' : 'ok');
        const card = el('div', { style: { marginBottom: '7px', padding: '6px 8px', borderRadius: '7px', background: 'rgba(255,255,255,.03)', borderLeft: `3px solid ${tone === 'danger' ? '#ff4a5f' : tone === 'warn' ? '#ffb547' : '#3ce58b'}` } },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } },
            el('b', { style: { fontSize: '11.5px' } }, z.name),
            el('b', { class: `tone-${tone}`, style: { fontSize: '13px' } }, `${fmtNum(t, 1)} °C`)),
          el('div', { style: { fontSize: '9.5px', color: '#7d94a5', marginTop: '1px' } }, `damper ${Math.round((i.config.zones?.[z.id]?.damper ?? 0) * 100)} %`),
        );
        wrap.appendChild(card);
      }

      const inv = el('div', { style: { marginTop: '10px' } });
      const tbl = el('table', { class: 'adn-tbl' });
      tbl.appendChild(el('thead', {}, el('tr', {},
        el('th', {}, 'Item'), el('th', {}, 'Zone'), el('th', {}, 'Qty'), el('th', {}, 'Status'))));
      const tb = el('tbody');
      let risk = 0;
      for (const it of (i.inventory || [])) {
        let st = 'OK';
        try { st = i.itemStatus ? i.itemStatus(it) : 'OK'; } catch { /* ignore */ }
        const bad = st === 'SPOILAGE RISK' || st === 'EXPIRED';
        if (bad) risk++;
        tb.appendChild(el('tr', { class: bad ? 'bad' : (st === 'EXPIRING' ? 'risk' : '') },
          el('td', {}, it.name), el('td', {}, it.zone), el('td', {}, String(it.qty ?? 0)), el('td', {}, st)));
      }
      tbl.appendChild(tb);
      inv.appendChild(tbl);
      wrap.appendChild(inv);
      return wrap;
  }

  status(ctx) {
    const i = ctx.inst;
    const comp = i.compressor;
    const worst = i.maxZoneTemp ? i.maxZoneTemp() : 0;
    return {
      title: 'COLD CHAIN',
      rows: [
        { label: 'AVERAGE', value: `${fmtNum(i.averageTemp?.() ?? 0, 1)} °C` },
        { label: 'WARMEST ZONE', value: `${fmtNum(worst, 1)} °C`, tone: worst >= (i.config.thresholds?.criticalTempC ?? -8) ? 'danger' : (worst >= (i.config.thresholds?.safeTempC ?? -12) ? 'warn' : 'ok') },
        { label: 'HUMIDITY', value: `${fmtNum(i.humidity, 0)} %` },
        { label: 'COMPRESSOR', value: comp?.status || 'STANDBY', tone: comp?.tone === 'danger' ? 'danger' : 'ok' },
        { label: 'DOOR', value: i.doors?.state || 'CLOSED', tone: i.doors?.isOpen ? 'warn' : 'ok' },
        { label: 'STOCK', value: `${ctx.adapter.stockUnits} units` },
      ],
      flows: [
        { label: 'CU-01', active: !!comp?.on && !i.faults?.compressor },
        { label: 'EVAP-02', active: !!comp?.on },
        { label: 'ZONE A', active: (i.zones?.[0]?.temp ?? -18) < -12 },
        { label: 'ZONE B', active: (i.zones?.[1]?.temp ?? -18) < -12 },
        { label: 'ZONE C/D', active: (i.zones?.[2]?.temp ?? -16) < -12 },
        { label: 'DOOR', active: !!i.doors?.isOpen },
      ],
    };
  }
}
