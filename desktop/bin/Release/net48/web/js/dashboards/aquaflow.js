/* ============================================================
   AQUAFLOW — Smart Water Tank operations dashboard
   ------------------------------------------------------------
   A redesigned SCADA console over the EXISTING Smart Water Tank
   digital twin (web/js/infrastructures/water.js). The elevated
   transparent reservoir, the water volume, the booster pump skid,
   the DN300 pipework, the motorised butterfly valves, the flow
   meters and the pressure instrumentation are the original model —
   the twin runs headlessly and its own hydrostatic engine drives
   every figure shown here.
   ============================================================ */
import AddonDashboard, { el, fmtNum } from './addon-base.js';

export const meta = {
  id: 'aquaflow',
  code: 'H2O-02',
  name: 'AQUAFLOW',
  description: 'Smart Water Tank operations dashboard — the original reservoir, booster pump and valve network with live hydrostatic control.',
};

export default class AquaflowDashboard extends AddonDashboard {
  constructor(host) {
    super(host, {
      ...meta,
      facilityId: 'water',
      facilityLabel: 'Smart Water Tank · H2O-02',
      short: 'H2O',
      accent: '#46a9ff',
      accentRgb: '70, 169, 255',
      camera: { pos: [26, 17, 30], target: [0, 5, 0] },
    });
    this.panel = { title: 'TANK & PROCESS', render: (ctx) => this._panel(ctx) };
  }

  kpis(ctx) {
    const i = ctx.inst;
    const p = i.pump || {};
    const lvl = i.levelPercent ? i.levelPercent() : 0;
    const alarms = i.getActiveAlarms ? i.getActiveAlarms().length : 0;
    const label = i.pumpLabel ? i.pumpLabel() : (p.on ? 'RUNNING' : 'STOPPED');
    const tone = i.pumpTone ? i.pumpTone() : 'ok';
    return [
      { id: 'level', label: 'Tank level', value: lvl, unit: '%', digits: 1, tone: i.levelTone ? i.levelTone() : null },
      { id: 'volume', label: 'Stored volume', value: i.volumeL, unit: 'L', digits: 0 },
      { id: 'capacity', label: 'Capacity', value: i.capacityL, unit: 'L', digits: 0 },
      { id: 'inlet', label: 'Inlet flow', value: i.inletFlow, unit: 'L/min', digits: 1, tone: i.inletFlow > 0 ? 'ok' : null },
      { id: 'outlet', label: 'Outlet flow', value: i.outletFlow, unit: 'L/min', digits: 1, tone: i.outletFlow > 0 ? 'ok' : null },
      { id: 'pump', label: 'Pump P-01', value: label, tone: tone === 'danger' ? 'danger' : (tone === 'warn' ? 'warn' : 'ok') },
      { id: 'current', label: 'Motor current', value: p.current, unit: 'A', digits: 1 },
      { id: 'speed', label: 'Pump speed', value: p.speed, unit: '%', digits: 0 },
      { id: 'pressure', label: 'Inlet pressure', value: i.inletPressureBar, unit: 'bar', digits: 2 },
      { id: 'turbidity', label: 'Turbidity', value: i.turbidity, unit: 'NTU', digits: 1, tone: i.turbidity > 15 ? 'warn' : null },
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
        title: 'BOOSTER PUMP P-01',
        controls: [
          { kind: 'button', label: '▶ START PUMP', tone: 'primary', run: () => { i.setPump(true); i.refreshLive(); } },
          { kind: 'button', label: '■ STOP PUMP', run: () => { i.setPump(false); i.refreshLive(); } },
          { kind: 'button', label: '⟳ RESTART PUMP', tone: 'warn', run: () => { i.restartPump(); this.toast('Restart sequence running.', 'warn'); } },
          { kind: 'toggle', label: 'Automatic pump mode', get: () => !!i.pump?.auto, set: (c, v) => { i.pump.auto = v; cfg.pump.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Pump speed', min: 10, max: 120, step: 1, get: () => i.pump?.speed ?? 100, set: (c, v) => { i.setPumpSpeed(v); i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'slider', label: 'Flow capacity', min: 60, max: 600, step: 5, get: () => i.pumpFlowCap ?? 420, set: (c, v) => { i.setPumpFlowCapacity(v); i.saveSoon(); }, format: (v) => `${v} L/min` },
          { kind: 'slider', label: 'Motor load', min: 0.4, max: 1.4, step: 0.05, get: () => i.pump?.load ?? 1, set: (c, v) => { i.setMotorLoad(v); i.saveSoon(); }, format: (v) => `${(v * 100).toFixed(0)} %` },
        ],
      },
      {
        title: 'VALVE CONTROL',
        controls: [
          { kind: 'button', label: 'OPEN INLET V-01', tone: 'primary', run: () => { i.setValvePct('inlet', 100, false); i.refreshLive(); } },
          { kind: 'button', label: 'CLOSE INLET V-01', run: () => { i.setValvePct('inlet', 0, false); i.refreshLive(); } },
          { kind: 'button', label: 'OPEN OUTLET V-02', tone: 'primary', run: () => { i.setValvePct('outlet', 100, false); i.refreshLive(); } },
          { kind: 'button', label: 'CLOSE OUTLET V-02', run: () => { i.setValvePct('outlet', 0, false); i.refreshLive(); } },
          { kind: 'toggle', label: 'Inlet valve automatic', get: () => !!i.inletValve?.auto, set: (c, v) => { i.setValveAuto('inlet', v); i.saveSoon(); } },
          { kind: 'toggle', label: 'Outlet valve automatic', get: () => !!i.outletValve?.auto, set: (c, v) => { i.setValveAuto('outlet', v); i.saveSoon(); } },
          { kind: 'slider', label: 'Valve travel speed', min: 5, max: 100, step: 1, get: () => i.inletValve?.speed ?? 25, set: (c, v) => { i.setValveSpeed('inlet', v); i.setValveSpeed('outlet', v); i.saveSoon(); }, format: (v) => `${v} %/s` },
        ],
      },
      {
        title: 'LEVEL CONTROL',
        controls: [
          { kind: 'slider', label: 'Target level', min: 5, max: 95, step: 1, get: () => i.targetLevel ?? 80, set: (c, v) => ctx.command({ type: 'set-target-level', value: v }), format: (v) => `${v} %` },
          { kind: 'toggle', label: 'Automatic fill', get: () => !!i.autoFill, set: (c, v) => ctx.command({ type: 'set-auto-fill', value: v }) },
          { kind: 'toggle', label: 'Automatic drain', get: () => !!i.autoDrain, set: (c, v) => ctx.command({ type: 'set-auto-drain', value: v }) },
          { kind: 'button', label: '⛽ EMERGENCY TOP-UP (+25%)', tone: 'primary', run: () => { ctx.command({ type: 'fill', value: 0.25 }); this.toast('Emergency reservoir fill applied.', 'ok'); } },
          { kind: 'slider', label: 'Drain target', min: 5, max: 80, step: 1, get: () => i.drainTarget ?? 15, set: (c, v) => { i.drainTarget = v; cfg.drainTarget = v; i.saveSoon(); }, format: (v) => `${v} %` },
        ],
      },
      {
        title: 'DEMAND & SCENARIOS',
        controls: [
          { kind: 'toggle', label: 'Water demand active', get: () => !!i.demand?.active, set: (c, v) => ctx.command({ type: 'set-demand', value: v }) },
          { kind: 'select', label: 'Demand profile', options: [
            { value: 'residential', label: 'Residential' },
            { value: 'industrial', label: 'Industrial' },
            { value: 'night', label: 'Night setback' },
          ], get: () => i.demand?.mode ?? 'residential', set: (c, v) => { i.demand.mode = v; cfg.demand.mode = v; i.saveSoon(); } },
          { kind: 'button', label: '▶ RUN FILL CYCLE', run: () => { i.runFillCycle(); } },
          { kind: 'button', label: '▶ RUN DRAIN CYCLE', run: () => { i.runDrainCycle(); } },
          { kind: 'button', label: '▶ DEMAND PROFILE', run: () => { i.runDemandProfile(); } },
          { kind: 'button', label: '▶ NIGHT SETBACK', run: () => { i.runNightMode(); } },
          { kind: 'button', label: '■ STOP SCENARIOS', run: () => { i.stopScenarios(); } },
        ],
      },
      {
        title: 'DIAGNOSTICS & SAFETY',
        controls: [
          { kind: 'toggle', label: 'Pump motor failure', get: () => !!i.pump?.failed, set: (c, v) => { i.injectPumpFailure(v); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Motor overload', get: () => !!i.faults?.motorOverload, set: (c, v) => { i.setMotorOverload(v); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Turbidity analyser fault', get: () => !!i.faults?.sensorFailure, set: (c, v) => { i.faults.sensorFailure = v; i.setSensorEnabled('turbidity', !v); i.logEvent(v ? 'Instrument fault injected' : 'Instrument fault cleared', 'Turbidity analyser AT-08 diagnostic.', v ? 'warn' : 'ok'); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Flow meter fault', get: () => !!i.faults?.flowMeter, set: (c, v) => { i.faults.flowMeter = v; i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'button', label: '↺ RESET ALL FAULTS', tone: 'warn', run: () => { i.faults.pumpFailure = false; i.faults.sensorFailure = false; i.faults.flowMeter = false; i.faults.motorOverload = false; i.pump.failed = false; i.pump.tripped = false; i.pump.load = 1; i.setSensorEnabled('turbidity', true); i.evaluateAlarms(); i.logEvent('Diagnostics reset', 'All water-side faults cleared.', 'ok'); this.toast('All faults reset.', 'ok'); } },
          { kind: 'button', label: '⛔ EMERGENCY STOP', tone: 'danger', run: () => { i.emergencyStop(); this.toast('EMERGENCY STOP — hydraulic process halted.', 'danger', 5000); } },
        ],
      },
    ];
  }

  /* ---------------- tank + process panel ---------------- */
  _panel(ctx) {
      const i = ctx.inst;
      const wrap = el('div');
      const lvl = i.levelPercent ? i.levelPercent() : 0;
      const band = i.levelBand ? i.levelBand() : null;

      /* vertical level gauge driven by the live hydrostatic level */
      const gauge = el('div', { style: { position: 'relative', height: '132px', width: '38px', borderRadius: '7px', background: 'linear-gradient(180deg,#0d2233,#0a1a27)', border: '1px solid rgba(70,169,255,.3)', overflow: 'hidden', margin: '4px auto 0' } });
      const fill = el('div', { style: { position: 'absolute', left: '0', right: '0', bottom: '0', height: `${lvl}%`, background: 'linear-gradient(180deg,rgba(70,169,255,.95),rgba(70,169,255,.45))', transition: 'height .25s linear' } });
      gauge.appendChild(fill);
      gauge.appendChild(el('div', { style: { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '800', color: '#eaf4fb', textShadow: '0 1px 4px #000' } }, `${lvl.toFixed(0)}%`));
      wrap.appendChild(el('div', { style: { display: 'flex', gap: '12px', alignItems: 'flex-start' } },
        gauge,
        el('div', { style: { flex: '1', display: 'flex', flexDirection: 'column', gap: '4px' } },
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Volume'), el('b', {}, `${fmtNum(i.volumeL, 0)} L`)),
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Capacity'), el('b', {}, `${fmtNum(i.capacityL, 0)} L`)),
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Target'), el('b', {}, `${i.targetLevel ?? 0} %`)),
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Band'), el('b', { class: `tone-${i.levelTone?.() === 'danger' ? 'danger' : i.levelTone?.() === 'warn' ? 'warn' : 'ok'}` }, band?.label || '—')),
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Auto fill'), el('b', {}, i.autoFill ? 'ARMED' : 'MANUAL')),
          el('div', { class: 'adn-bayrow' }, el('span', {}, 'Auto drain'), el('b', {}, i.autoDrain ? 'ARMED' : 'OFF')),
        )));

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

  status(ctx) {
    const i = ctx.inst;
    const p = i.pump || {};
    const inOpen = (i.inletValve?.pct ?? 0) > 1;
    const outOpen = (i.outletValve?.pct ?? 0) > 1;
    return {
      title: 'WATER PROCESS',
      rows: [
        { label: 'LEVEL', value: `${fmtNum(i.levelPercent?.() ?? 0, 1)} %` },
        { label: 'VOLUME', value: `${fmtNum(i.volumeL, 0)} L` },
        { label: 'INLET', value: `${fmtNum(i.inletFlow, 1)} L/min` },
        { label: 'OUTLET', value: `${fmtNum(i.outletFlow, 1)} L/min` },
        { label: 'PRESSURE', value: `${fmtNum(i.inletPressureBar, 2)} bar` },
        { label: 'PUMP', value: i.pumpLabel ? i.pumpLabel() : (p.on ? 'RUNNING' : 'STOPPED'), tone: p.failed ? 'danger' : (p.on ? 'ok' : 'warn') },
      ],
      flows: [
        { label: 'RESERVOIR', active: true },
        { label: 'PUMP P-01', active: !!p.on && !p.failed },
        { label: 'INLET V-01', active: inOpen },
        { label: 'OUTLET V-02', active: outOpen },
        { label: 'DISTRIBUTION', active: (i.outletFlow ?? 0) > 0 },
      ],
    };
  }
}
