/* ============================================================
   SOLARIS — Solar & Battery operations dashboard
   ------------------------------------------------------------
   A redesigned renewable-energy command centre over the EXISTING
   Solar & Battery digital twin (web/js/infrastructures/solar.js).
   The 12-panel array, the MPPT controller, the battery bank, the
   hybrid inverter, the AC distribution and the office loads are the
   original models; the twin's own energy model (irradiance, MPPT
   tracking, battery balance, load shedding) drives every figure.
   ============================================================ */
import AddonDashboard, { el, fmtNum } from './addon-base.js';

export const meta = {
  id: 'solaris',
  code: 'SOL-05',
  name: 'SOLARIS',
  description: 'Solar & Battery operations dashboard — the original 12-panel array, battery bank and inverter with live power-flow control.',
};

export default class SolarisDashboard extends AddonDashboard {
  constructor(host) {
    super(host, {
      ...meta,
      facilityId: 'solar',
      facilityLabel: 'Solar & Battery System · SOL-05',
      short: 'SOL',
      accent: '#a98bff',
      accentRgb: '169, 139, 255',
      camera: { pos: [30, 20, 30], target: [5, 1, 0] },
    });
    this.panel = { title: 'POWER FLOW', render: (ctx) => this._panel(ctx) };
  }

  kpis(ctx) {
    const i = ctx.inst;
    const cfg = i.config;
    const alarms = i.getActiveAlarms ? i.getActiveAlarms().length : 0;
    const soc = i.batterySoc ?? 0;
    return [
      { id: 'gen', label: 'Solar generation', value: (i.solarPower || 0) / 1000, unit: 'kW', digits: 2, tone: (i.solarPower || 0) > 100 ? 'ok' : 'warn' },
      { id: 'irr', label: 'Irradiance', value: i.irradiance, unit: 'W/m²', digits: 0 },
      { id: 'soc', label: 'Battery SoC', value: soc, unit: '%', digits: 1, tone: soc < (cfg.thresholds?.batteryLow ?? 20) ? 'danger' : (soc < 35 ? 'warn' : 'ok') },
      { id: 'bvol', label: 'Battery voltage', value: i.batteryVoltage, unit: 'V', digits: 2 },
      { id: 'bcur', label: 'Charge current', value: i.chargeCurrent, unit: 'A', digits: 1, tone: (i.chargeCurrent || 0) > 0.5 ? 'ok' : null },
      { id: 'btmp', label: 'Battery temp', value: i.batteryTemp, unit: '°C', digits: 1, tone: (i.batteryTemp || 0) > (cfg.thresholds?.batteryHighTemp ?? 45) ? 'danger' : null },
      { id: 'bhealth', label: 'Battery health', value: i.batteryHealth, unit: '%', digits: 0 },
      { id: 'inv', label: 'Inverter output', value: (i.inverterOut || 0) / 1000, unit: 'kW', digits: 2 },
      { id: 'load', label: 'Total consumption', value: (i.loadDemand || 0) / 1000, unit: 'kW', digits: 2 },
      { id: 'unserved', label: 'Unserved load', value: i.unservedLoad || 0, unit: 'W', digits: 0, tone: (i.unservedLoad || 0) > 1 ? 'danger' : 'ok' },
      { id: 'eff', label: 'System efficiency', value: (i.systemEff || 0) * 100, unit: '%', digits: 1 },
      { id: 'alarms', label: 'Active faults', value: alarms, tone: alarms ? 'warn' : 'ok' },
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
    const loads = cfg.load?.loads || [];
    return [
      {
        title: 'PV ARRAY',
        controls: [
          { kind: 'toggle', label: 'Array energised', get: () => !!i.arrayEnabled, set: (c, v) => { i.setArrayEnabled(v); i.saveSoon(); } },
          { kind: 'button', label: '⚡ ENABLE ALL PANELS', tone: 'primary', run: () => { i.setAllPanels(true); i.saveSoon(); } },
          { kind: 'button', label: '⛔ ISOLATE ALL PANELS', tone: 'warn', run: () => { i.setAllPanels(false); i.saveSoon(); } },
          { kind: 'select', label: 'Panel isolation', options: (i.panelStates || []).map((p, n) => ({ value: p.id, label: `Panel ${p.serial || p.id.replace('panel-', '')}` })), get: () => '', set: (c, v) => { i.setPanelEnabled(v, false); this.toast(`Panel ${v} isolated.`, 'warn'); } },
          { kind: 'button', label: '☀ CLEAR CLOUD FRONT', run: () => { ctx.command({ type: 'set-cloud', value: 0.05 }); this.toast('Cloud front cleared.', 'ok'); } },
          { kind: 'slider', label: 'Cloud cover', min: 0, max: 90, step: 1, get: () => Math.round((cfg.sun?.cloudCover ?? 0) * 100), set: (c, v) => { cfg.sun.cloudCover = v / 100; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'slider', label: 'Irradiance', min: 0, max: 1400, step: 10, get: () => cfg.sun?.irradiance ?? 850, set: (c, v) => { cfg.sun.irradiance = v; cfg.sun.userSetSource = true; i.saveSoon(); }, format: (v) => `${v} W/m²` },
        ],
      },
      {
        title: 'BATTERY BANK',
        controls: [
          { kind: 'toggle', label: 'Bank connected', get: () => !!cfg.battery?.on, set: (c, v) => ctx.command({ type: 'set-battery', value: v }) },
          { kind: 'select', label: 'Operating mode', options: [
            { value: 'auto', label: 'Auto' },
            { value: 'charge', label: 'Charge' },
            { value: 'discharge', label: 'Discharge' },
            { value: 'idle', label: 'Idle' },
          ], get: () => cfg.battery?.mode ?? 'auto', set: (c, v) => { i.setBatteryMode(v); cfg.battery.mode = v; i.saveSoon(); } },
          { kind: 'slider', label: 'State of charge', min: 0, max: 100, step: 1, get: () => Math.round(i.batterySoc ?? 0), set: (c, v) => { i.setBatterySoc(v); cfg.battery.soc = v; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'toggle', label: 'Bank failure', get: () => !!cfg.battery?.failure, set: (c, v) => { cfg.battery.failure = v; i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Over-temperature', get: () => !!cfg.battery?.overheat, set: (c, v) => { cfg.battery.overheat = v; i.evaluateAlarms(); i.saveSoon(); } },
        ],
      },
      {
        title: 'INVERTER & CONTROLLER',
        controls: [
          { kind: 'toggle', label: 'Inverter on', get: () => !!cfg.inverter?.on, set: (c, v) => { cfg.inverter.on = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Charge controller enabled', get: () => !!cfg.controller?.enabled, set: (c, v) => { cfg.controller.enabled = v; i.saveSoon(); } },
          { kind: 'select', label: 'MPPT mode', options: [{ value: 'mppt', label: 'MPPT tracking' }, { value: 'pwm', label: 'PWM' }], get: () => cfg.controller?.mode ?? 'mppt', set: (c, v) => { cfg.controller.mode = v; i.saveSoon(); } },
          { kind: 'select', label: 'Charge priority', options: [{ value: 'battery', label: 'Battery first' }, { value: 'load', label: 'Load first' }], get: () => cfg.controller?.priority ?? 'battery', set: (c, v) => { cfg.controller.priority = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Load bus energised', get: () => !!cfg.load?.enabled, set: (c, v) => { cfg.load.enabled = v; i.saveSoon(); } },
          { kind: 'toggle', label: 'Controller fault', get: () => !!cfg.controller?.failure, set: (c, v) => ctx.command({ type: 'set-panel-fault', value: v }) },
          { kind: 'toggle', label: 'Inverter fault', get: () => !!cfg.inverter?.failure, set: (c, v) => { cfg.inverter.failure = v; i.evaluateAlarms(); i.saveSoon(); } },
        ],
      },
      {
        title: 'ELECTRICAL LOADS',
        sub: `${loads.filter(l => l.enabled).length}/${loads.length} connected`,
        controls: loads.slice(0, 9).map((l) => ({
          kind: 'toggle',
          label: `${l.name || l.id}${l.essential ? ' ★' : ''}`,
          get: () => !!l.enabled,
          set: (c, v) => ctx.command({ type: 'set-load', load: l.id, value: v }),
        })),
      },
      {
        title: 'RECOVERY',
        controls: [
          { kind: 'button', label: '⚠ FIX ALL WARNINGS', tone: 'warn', run: () => { const n = i.fixAllWarnings(); this.toast(n ? `${n} faulted system(s) restored.` : 'All solar warnings already clear.', 'ok'); } },
          { kind: 'button', label: '⛭ FORCE PANEL OVER-TEMP', tone: 'warn', run: () => { cfg.panel.tempMode = 'manual'; cfg.panel.temp = 78; i.evaluateAlarms(); this.toast('Panel over-temperature forced.', 'warn'); } },
          { kind: 'button', label: '🔋 FORCE LOW BATTERY', tone: 'warn', run: () => { i.setBatterySoc(12); cfg.battery.soc = 12; i.evaluateAlarms(); this.toast('Low battery condition forced.', 'warn'); } },
          { kind: 'button', label: '↺ RESTORE DIAGNOSTICS', run: () => { i.fixAllWarnings(); this.toast('Diagnostic state restored.', 'ok'); } },
        ],
      },
    ];
  }

  /* ---------------- energy flow + circuits panel ---------------- */
  _panel(ctx) {
      const i = ctx.inst;
      const wrap = el('div');

      const rows = [
        { label: 'PV generation', value: `${fmtNum((i.solarPower || 0) / 1000, 2)} kW`, active: (i.solarPower || 0) > 1 },
        { label: '→ charge', value: `${fmtNum((i.chargeDC || 0) / 1000, 2)} kW`, active: (i.chargeDC || 0) > 0.5 },
        { label: '→ discharge', value: `${fmtNum((i.dischargeDC || 0) / 1000, 2)} kW`, active: (i.dischargeDC || 0) > 0.5 },
        { label: 'Inverter AC', value: `${fmtNum((i.inverterOut || 0) / 1000, 2)} kW`, active: (i.inverterOut || 0) > 1 },
        { label: 'Site load', value: `${fmtNum((i.loadDemand || 0) / 1000, 2)} kW`, active: (i.loadDemand || 0) > 1 },
        { label: 'Load shedding', value: i.shedding ? 'ACTIVE' : 'OFF', active: !!i.shedding },
      ];
      const flowBox = el('div');
      for (const r of rows) {
        flowBox.appendChild(el('div', { class: 'adn-bayrow' },
          el('span', {}, r.label),
          el('b', { class: r.active ? 'tone-ok' : '' }, r.value)));
      }
      wrap.appendChild(flowBox);

      /* circuit list — the original load definitions */
      const tbl = el('table', { class: 'adn-tbl' });
      tbl.appendChild(el('thead', {}, el('tr', {},
        el('th', {}, 'Circuit'), el('th', {}, 'W'), el('th', {}, 'State'))));
      const tb = el('tbody');
      for (const l of (i.config.load?.loads || [])) {
        tb.appendChild(el('tr', { class: l.enabled ? '' : 'risk' },
          el('td', {}, l.name || l.id, l.essential ? ' ★' : ''),
          el('td', {}, String(l.watts ?? 0)),
          el('td', {}, l.enabled ? 'ON' : 'OFF')));
      }
      tbl.appendChild(tb);
      wrap.appendChild(el('div', { style: { marginTop: '10px' } }, tbl));
      return wrap;
  }

  status(ctx) {
    const i = ctx.inst;
    return {
      title: 'ENERGY BALANCE',
      rows: [
        { label: 'GENERATION', value: `${fmtNum((i.solarPower || 0) / 1000, 2)} kW` },
        { label: 'CONSUMPTION', value: `${fmtNum((i.loadDemand || 0) / 1000, 2)} kW` },
        { label: 'BATTERY', value: `${fmtNum(i.batterySoc, 1)} %` },
        { label: 'NET', value: `${fmtNum((i.netPower || 0) / 1000, 2)} kW` },
        { label: 'EFFICIENCY', value: `${fmtNum((i.systemEff || 0) * 100, 1)} %` },
        { label: 'TODAY', value: `${fmtNum((i.energyTodayWh || 0) / 1000, 1)} kWh` },
      ],
      flows: [
        { label: 'PV ARRAY', active: (i.solarPower || 0) > 1 },
        { label: 'MPPT', active: !!i.config.controller?.enabled && !i.config.controller?.failure },
        { label: 'BATTERY', active: (i.chargeDC || 0) > 0.5 || (i.dischargeDC || 0) > 0.5 },
        { label: 'INVERTER', active: (i.inverterOut || 0) > 1 },
        { label: 'AC LOADS', active: (i.loadServed || 0) > 1 },
      ],
    };
  }
}
