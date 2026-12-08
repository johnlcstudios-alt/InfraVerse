/* ============================================================
   SORTFLOW — Conveyor Sorting Line operations dashboard
   ------------------------------------------------------------
   A redesigned production console over the EXISTING Conveyor
   Sorting Line twin (web/js/infrastructures/conveyor.js). The
   U-shaped belt, the infeed, the barcode tunnel, the pneumatic
   swing-arm diverter, bins A/B, drive motor M-03, gearbox GB-03
   and the cartons are the original model — the twin's own drive,
   sorting and thermal engines run the line.
   ============================================================ */
import AddonDashboard, { el, fmtNum } from './addon-base.js';

export const meta = {
  id: 'sortflow',
  code: 'CVY-03',
  name: 'SORTFLOW',
  description: 'Conveyor Sorting Line operations dashboard — the original belt, scanner, diverter and bins with live sorting control.',
};

export default class SortflowDashboard extends AddonDashboard {
  constructor(host) {
    super(host, {
      ...meta,
      facilityId: 'conveyor',
      facilityLabel: 'Conveyor Sorting Line · CVY-03',
      short: 'CVY',
      accent: '#ffb547',
      accentRgb: '246, 180, 75',
      camera: { pos: [26, 19, 26], target: [0, 1, 0] },
    });
    this.panel = { title: 'PRODUCTION', render: (ctx) => this._panel(ctx) };
  }

  kpis(ctx) {
    const i = ctx.inst;
    const m = i.motor || {};
    const b = i.belt || {};
    const alarms = i.getActiveAlarms ? i.getActiveAlarms().length : 0;
    const binA = ctx.adapter.binAPct;
    const binB = ctx.adapter.binBPct;
    return [
      { id: 'state', label: 'Line state', value: i.lineState || 'STOPPED', tone: i.jamActive ? 'danger' : (i.lineState === 'RUNNING' ? 'ok' : 'warn') },
      { id: 'speed', label: 'Belt speed', value: b.speed ?? 0, unit: 'm/s', digits: 2 },
      { id: 'motor', label: 'Drive motor', value: m.on ? (m.trip ? 'TRIPPED' : 'RUNNING') : 'OFF', tone: m.trip ? 'danger' : (m.on ? 'ok' : 'warn') },
      { id: 'current', label: 'Motor current', value: m.current ?? 0, unit: 'A', digits: 2 },
      { id: 'temp', label: 'Motor temperature', value: m.temp ?? 0, unit: '°C', digits: 1, tone: (m.temp ?? 0) >= (i.config.thresholds?.motorOverheatTemp ?? 78) ? 'danger' : null },
      { id: 'cartons', label: 'Cartons in transit', value: (i.boxes || []).length },
      { id: 'rate', label: 'Sort rate', value: i.sortRatePerMin ? i.sortRatePerMin() : 0, unit: '/min', digits: 1 },
      { id: 'bina', label: 'Bin A fill', value: binA, unit: '%', digits: 0, tone: binA >= (i.config.thresholds?.binFullPercent ?? 92) ? 'danger' : null },
      { id: 'binb', label: 'Bin B fill', value: binB, unit: '%', digits: 0, tone: binB >= (i.config.thresholds?.binFullPercent ?? 92) ? 'danger' : null },
      { id: 'sorted', label: 'Sorted total', value: i.sortedTotal || 0 },
      { id: 'fail', label: 'Sort failures', value: i.sortFailures || 0, tone: (i.sortFailureRate || 0) > (i.config.thresholds?.sortingFailurePercent ?? 25) ? 'warn' : null },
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
        title: 'LINE CONTROL',
        controls: [
          { kind: 'button', label: '▶ START LINE', tone: 'primary', run: () => { i.startLine(); } },
          { kind: 'button', label: '■ STOP LINE', run: () => { i.stopLine('operator command'); } },
          { kind: 'button', label: '⏸ PAUSE', run: () => { i.pauseLine(); } },
          { kind: 'button', label: '⏵ RESUME', run: () => { i.resumeLine(); } },
          { kind: 'toggle', label: 'Drive motor M-03', get: () => !!i.motor?.on, set: (c, v) => ctx.command({ type: 'set-motor', value: v }) },
          { kind: 'slider', label: 'Belt speed', min: 0.2, max: 3, step: 0.05, get: () => cfg.beltSpeed ?? 1.2, set: (c, v) => ctx.command({ type: 'set-speed', value: v }), format: (v) => `${(+v).toFixed(2)} m/s` },
          { kind: 'toggle', label: 'Cooling fan', get: () => !!cfg.coolingFan, set: (c, v) => { i.setCoolingFan(v); cfg.coolingFan = v; i.saveSoon(); } },
          { kind: 'button', label: '⛔ EMERGENCY STOP', tone: 'danger', run: () => { i.emergencyStopLine(); this.toast('EMERGENCY STOP — conveyor halted.', 'danger', 5000); } },
          { kind: 'button', label: '↺ RESET E-STOP', tone: 'warn', run: () => { i.resetEmergencyStop(); this.toast('Emergency stop reset.', 'ok'); } },
        ],
      },
      {
        title: 'SORTING ENGINE',
        controls: [
          { kind: 'select', label: 'Strategy', options: [
            { value: 'size', label: 'By size' },
            { value: 'color', label: 'By colour' },
            { value: 'classification', label: 'By classification' },
          ], get: () => cfg.sorting?.strategy ?? 'size', set: (c, v) => ctx.command({ type: 'set-sort-strategy', value: v }) },
          { kind: 'toggle', label: 'Automatic sorting', get: () => !!cfg.sorting?.auto, set: (c, v) => { i.setSortingAuto(v); cfg.sorting.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Success rate', min: 50, max: 100, step: 1, get: () => cfg.sorting?.successRate ?? 96, set: (c, v) => { i.setSuccessRate(v); cfg.sorting.successRate = v; i.saveSoon(); }, format: (v) => `${v} %` },
          { kind: 'toggle', label: 'Diverter automatic', get: () => !!i.diverter?.auto, set: (c, v) => { i.setDiverterAuto(v); cfg.diverter.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Diverter position', min: 0, max: 1, step: 0.05, get: () => i.diverter?.position ?? cfg.diverter?.position ?? 0, set: (c, v) => { i.setDiverterPosition(v); cfg.diverter.position = v; i.saveSoon(); }, format: (v) => `${Math.round(v * 100)} %` },
          { kind: 'select', label: 'Small cartons →', options: [{ value: 'A', label: 'Bin A' }, { value: 'B', label: 'Bin B' }], get: () => cfg.rules?.size?.small ?? 'A', set: (c, v) => { i.setRule('size', 'small', v); i.saveSoon(); } },
          { kind: 'select', label: 'Large cartons →', options: [{ value: 'A', label: 'Bin A' }, { value: 'B', label: 'Bin B' }], get: () => cfg.rules?.size?.large ?? 'B', set: (c, v) => { i.setRule('size', 'large', v); i.saveSoon(); } },
          { kind: 'select', label: 'Fragile →', options: [{ value: 'A', label: 'Bin A' }, { value: 'B', label: 'Bin B' }], get: () => cfg.rules?.classification?.fragile ?? 'A', set: (c, v) => { i.setRule('classification', 'fragile', v); i.saveSoon(); } },
        ],
      },
      {
        title: 'MATERIAL FLOW',
        controls: [
          { kind: 'button', label: '＋ SPAWN CARTON', tone: 'primary', run: () => { i.spawnBox({}); } },
          { kind: 'button', label: '＋ SPAWN BATCH (3)', run: () => { i.spawnBatch(3); } },
          { kind: 'button', label: '⏱ SCHEDULE CARTON', run: () => { i.scheduleCarton(5); this.toast('Carton scheduled in 5 s.', 'info'); } },
          { kind: 'toggle', label: 'Automatic infeed', get: () => !!cfg.spawn?.auto, set: (c, v) => { cfg.spawn.auto = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Infeed interval', min: 2, max: 30, step: 1, get: () => cfg.spawn?.interval ?? 8, set: (c, v) => { cfg.spawn.interval = v; i.saveSoon(); }, format: (v) => `${v} s` },
          { kind: 'button', label: '␡ CLEAR ALL CARTONS', tone: 'danger', run: () => { i.clearBoxes(true); } },
        ],
      },
      {
        title: 'COLLECTION BINS',
        controls: [
          { kind: 'button', label: '🗑 EMPTY BIN A', run: () => ctx.command({ type: 'empty-bin', bin: 'A' }) },
          { kind: 'button', label: '🗑 EMPTY BIN B', run: () => ctx.command({ type: 'empty-bin', bin: 'B' }) },
          { kind: 'slider', label: 'Bin A capacity', min: 4, max: 30, step: 1, get: () => cfg.bins?.capacityA ?? 12, set: (c, v) => { i.setBinCapacity('A', v); cfg.bins.capacityA = v; i.saveSoon(); } },
          { kind: 'slider', label: 'Bin B capacity', min: 4, max: 30, step: 1, get: () => cfg.bins?.capacityB ?? 12, set: (c, v) => { i.setBinCapacity('B', v); cfg.bins.capacityB = v; i.saveSoon(); } },
          { kind: 'button', label: '⚠ FILL BIN A TO CAPACITY', tone: 'warn', run: () => { i.fillBinToCapacity('A'); this.toast('Bin A filled to capacity.', 'warn'); } },
          { kind: 'button', label: '⚠ FILL BIN B TO CAPACITY', tone: 'warn', run: () => { i.fillBinToCapacity('B'); this.toast('Bin B filled to capacity.', 'warn'); } },
        ],
      },
      {
        title: 'DIAGNOSTICS',
        controls: [
          { kind: 'button', label: '⛔ INJECT LINE JAM', tone: 'danger', run: () => { ctx.command({ type: 'set-jam', value: true }); this.toast('Jam injected at the diverter.', 'danger'); } },
          { kind: 'button', label: '✓ CLEAR LINE JAM', tone: 'primary', run: () => { ctx.command({ type: 'set-jam', value: false }); this.toast('Jam cleared.', 'ok'); } },
          { kind: 'toggle', label: 'Entry sensor fault', get: () => !!i.faults?.entrySensor, set: (c, v) => { i.toggleEntrySensorFault(v); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'toggle', label: 'Scanner fault', get: () => !!i.faults?.scanner, set: (c, v) => { i.toggleScannerFault(v); i.evaluateAlarms(); i.saveSoon(); } },
          { kind: 'button', label: '↺ RESTORE DIAGNOSTICS', run: () => { i.restoreDiagnostics(); this.toast('Diagnostic state restored.', 'ok'); } },
          { kind: 'button', label: '⟲ RESET COUNTERS', run: () => { i.resetCounters(); this.toast('Production counters reset.', 'ok'); } },
        ],
      },
    ];
  }

  /* ---------------- production + bin panel ---------------- */
  _panel(ctx) {
      const i = ctx.inst;
      const wrap = el('div');

      const bar = (label, pct, tone) => {
        const row = el('div', { style: { marginBottom: '8px' } });
        row.appendChild(el('div', { class: 'adn-bayrow' }, el('span', {}, label), el('b', { class: `tone-${tone}` }, `${Math.round(pct)} %`)));
        const track = el('div', { style: { height: '7px', borderRadius: '4px', background: 'rgba(255,255,255,.07)', overflow: 'hidden' } });
        const fill = el('div', { style: { height: '100%', width: `${Math.min(100, pct)}%`, background: tone === 'danger' ? '#ff4a5f' : tone === 'warn' ? '#ffb547' : '#3ce58b', transition: 'width .25s linear' } });
        track.appendChild(fill);
        row.appendChild(track);
        return row;
      };
      wrap.appendChild(bar('BIN A', ctx.adapter.binAPct, ctx.adapter.binAPct >= 92 ? 'danger' : 'ok'));
      wrap.appendChild(bar('BIN B', ctx.adapter.binBPct, ctx.adapter.binBPct >= 92 ? 'danger' : 'ok'));

      const stats = el('div', { style: { marginTop: '8px' } });
      const rows = [
        ['Sorted total', String(i.sortedTotal || 0)],
        ['Sort failures', String(i.sortFailures || 0)],
        ['Failure rate', `${fmtNum(i.sortFailureRate || 0, 1)} %`],
        ['Sort rate', `${fmtNum(i.sortRatePerMin ? i.sortRatePerMin() : 0, 1)} /min`],
        ['In transit', String((i.boxes || []).length)],
        ['Bin A count', String(i.binData?.A?.count ?? 0)],
        ['Bin B count', String(i.binData?.B?.count ?? 0)],
        ['Diverter', i.diverter?.auto ? (i.diverter.angle > 0.5 ? 'DIVERTING' : 'STRAIGHT') : 'MANUAL'],
      ];
      for (const [k, v] of rows) stats.appendChild(el('div', { class: 'adn-bayrow' }, el('span', {}, k), el('b', {}, v)));
      wrap.appendChild(stats);

      const eq = el('div', { style: { marginTop: '10px' } });
      for (const item of (i.equipment || [])) {
        let st = 'READY', tone = 'ok';
        try { st = item.status(); tone = item.tone(); } catch { /* ignore */ }
        eq.appendChild(el('div', { class: 'adn-bayrow' },
          el('span', {}, item.name || item.id),
          el('b', { class: `tone-${tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : tone === 'muted' ? '' : 'ok'}` }, String(st))));
      }
      wrap.appendChild(eq);
      return wrap;
  }

  status(ctx) {
    const i = ctx.inst;
    const boxes = i.boxes || [];
    return {
      title: 'SORTING FLOW',
      rows: [
        { label: 'LINE', value: i.lineState || 'STOPPED', tone: i.jamActive ? 'danger' : (i.lineState === 'RUNNING' ? 'ok' : 'warn') },
        { label: 'BELT', value: `${fmtNum(i.belt?.speed ?? 0, 2)} m/s` },
        { label: 'MOTOR', value: `${fmtNum(i.motor?.temp ?? 0, 1)} °C`, tone: (i.motor?.temp ?? 0) >= 78 ? 'danger' : null },
        { label: 'IN TRANSIT', value: String(boxes.length) },
        { label: 'BIN A', value: `${Math.round(ctx.adapter.binAPct)} %` },
        { label: 'BIN B', value: `${Math.round(ctx.adapter.binBPct)} %` },
      ],
      flows: [
        { label: 'INFEED', active: boxes.some(b => b.u < 0.2) },
        { label: 'SCANNER', active: boxes.some(b => b.u >= 0.75 && b.u < 0.9) },
        { label: 'DIVERTER', active: (i.diverter?.angle ?? 0) > 0.2 },
        { label: 'BIN A', active: ctx.adapter.binAPct > 0 },
        { label: 'BIN B', active: ctx.adapter.binBPct > 0 },
      ],
    };
  }
}
