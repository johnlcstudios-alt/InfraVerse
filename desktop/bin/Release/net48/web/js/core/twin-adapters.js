/* ============================================================
   TWIN ADAPTERS — one command vocabulary for every surface
   ------------------------------------------------------------
   The adapters wrap a REAL infrastructure twin instance and expose
   the operations the platform can perform on it (fill, clear a jam,
   close the freezer door, cite overstays, shed a circuit, …).

   They used to live inside game/twinlink.js, where only the TwinOps
   dashboard and the add-on dashboards could reach them — which left
   the AI Operations Assistant unable to actually operate a twin from
   its own facility control room (it reported "done" while nothing
   happened). They now live here, in core/, so every surface shares
   one adapter and one behaviour:

     • TwinOps v2        → game/twinlink.js
     • add-on dashboards → dashboards/addon-base.js
     • facility rooms    → core/assistant.js
     • AI assistant      → core/assistant.js
   ============================================================ */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

class BaseAdapter {
  constructor(inst) { this.inst = inst; }
  get cfg() { return this.inst.config; }
  sensor(id) { try { return this.inst.sensorValue(id); } catch { return null; } }
  persistAll() { try { this.inst.saveConfig(false); } catch (e) { console.warn('twin persist failed', e); } }
  _save() {
    try {
      if (typeof this.inst.persistSettings === 'function') this.inst.persistSettings();  // runtime -> config sync
      else this.inst.saveSoon?.();
    } catch { /* ignore */ }
  }
  _log(title, desc, tone = 'info') { try { this.inst.logEvent(title, desc, tone); } catch { /* ignore */ } }
  /* Let the twin re-evaluate its alarms and refresh its own panels after a
     command — used when the adapter drives a twin that is being watched
     live (a facility control room or an add-on dashboard). */
  _refresh() {
    try { this.inst.evaluateAlarms?.(); } catch { /* ignore */ }
    try { this.inst.refreshLive?.(); } catch { /* ignore */ }
  }
}

class WaterAdapter extends BaseAdapter {
  get level() { return this.inst.levelPercent(); }
  get leak() { return !!(this.inst.pump?.failed || this.inst.pump?.tripped); }
  get pumpOn() { return !!this.inst.pump?.on; }
  /* live (non-persisted) state changes a co-open twin must mirror */
  liveFor(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'set-leak':
        return cmd.value
          ? [{ type: 'twin-set', path: 'pump.failed', value: true, alarms: true }, { type: 'twin-set', path: 'pump.on', value: false }]
          : [{ type: 'twin-set', path: 'pump.failed', value: false }, { type: 'twin-set', path: 'pump.tripped', value: false }, { type: 'twin-call', method: 'restartPump', alarms: true }];
      case 'fill': return [{ type: 'twin-set', path: 'volumeL', value: i.volumeL, persist: false }];
      case 'set-pump': return [{ type: 'twin-call', method: 'setPump', args: [!!cmd.value], alarms: true }];
      case 'set-target-level': return [{ type: 'twin-set', path: 'targetLevel', value: i.targetLevel, persist: true }];
      case 'set-auto-fill': return [{ type: 'twin-set', path: 'autoFill', value: !!cmd.value, persist: true }];
      case 'set-auto-drain': return [{ type: 'twin-set', path: 'autoDrain', value: !!cmd.value, persist: true }];
      case 'set-demand': return [{ type: 'twin-set', path: 'demand.active', value: !!cmd.value, persist: true }];
    }
    return null;
  }
  get status() {
    const l = this.level, t = this.cfg.thresholds || {};
    if (this.leak) return 'danger';
    if (l < (t.criticalLevel ?? 8) || l >= (t.overflowLevel ?? 95)) return 'danger';
    if (l < (t.lowLevel ?? 20) || l >= (t.highLevel ?? 88)) return 'warn';
    return 'ok';
  }
  telemetry() {
    const p = this.inst.pump || {};
    return {
      primary: { label: 'Level', value: this.level, unit: '%', pct: this.level, digits: 1 },
      rows: [
        { label: 'Inlet flow', value: this.inst.inletFlow, unit: 'L/min', digits: 1 },
        { label: 'Outlet flow', value: this.inst.outletFlow, unit: 'L/min', digits: 1 },
        { label: 'Pump', value: p.failed ? 'FAILED' : p.on ? 'RUNNING' : 'STOPPED' },
        { label: 'Motor current', value: p.current, unit: 'A', digits: 1 },
        { label: 'Turbidity', value: this.inst.turbidity, unit: 'NTU', digits: 1 },
      ],
      status: this.status,
    };
  }
  applyCommand(cmd) {
    const i = this.inst;
    /* 'flip' toggles the current value — the assistant's procedures say
       "toggle auto-fill", so the command has to mean what it says */
    const flip = (cur) => (cmd.value === 'flip' ? !cur : !!cmd.value);
    switch (cmd.type) {
      case 'set-target-level': i.targetLevel = clamp(+cmd.value, 1, 100); this._save(); this._refresh(); return true;
      case 'set-auto-fill': i.autoFill = flip(i.autoFill); this._save(); this._refresh(); return true;
      case 'set-auto-drain': i.autoDrain = flip(i.autoDrain); this._save(); this._refresh(); return true;
      case 'set-demand': i.demand.active = flip(i.demand.active); this._save(); this._refresh(); return true;
      case 'set-pump': if (i.pump.failed || i.pump.tripped) i.restartPump(); else i.setPump(!!cmd.value); this._refresh(); return true;
      case 'set-leak':
        if (cmd.value) {
          i.pump.failed = true; i.pump.on = false;
          this._log('Booster pump failure', 'P-01 tripped off line — water supply interrupted.', 'danger');
        } else {
          i.pump.failed = false; i.pump.tripped = false; i.pump.dryTimer = 0;
          i.restartPump();
          this._log('Pump restored', 'P-01 restart sequence initiated from the field.', 'ok');
        }
        this._refresh();
        return true;
      case 'fill': {
        const before = i.levelPercent();
        const target = clamp(before + (cmd.value ?? 0.25) * 100, 0, 100);
        // setLevelPercent is the twin's own command API — it updates the
        // volume, the 3D water level and the live panels in one step
        if (typeof i.setLevelPercent === 'function') i.setLevelPercent(target);
        else i.volumeL = clamp(i.volumeL + i.capacityL * (cmd.value ?? 0.25), 0, i.capacityL);
        this._log('Emergency top-up', `Field engineer dispatched a manual top-up to ${target.toFixed(0)} %.`, 'ok');
        this._refresh();
        return true;
      }
    }
    return false;
  }
  persistPatch() {
    return { initialLevel: +this.level.toFixed(1), targetLevel: this.inst.targetLevel, autoFill: !!this.inst.autoFill, autoDrain: !!this.inst.autoDrain, demand: { ...(this.inst.demand || {}) } };
  }
  persistAll() {
    // the water twin keeps its live level out of config — the game writes the
    // evolved operating point so the program resumes where the shift left off
    try { this.cfg.initialLevel = +this.level.toFixed(1); } catch { /* ignore */ }
    super.persistAll();
  }
  fixAll() {
    const cmds = [];
    if (this.leak) cmds.push({ type: 'set-leak', value: false });
    if (this.level < (this.cfg.thresholds?.lowLevel ?? 20)) cmds.push({ type: 'fill', value: 0.25 });
    if (!this.cfg.autoFill) cmds.push({ type: 'set-auto-fill', value: true });
    return cmds;
  }
}

class SolarAdapter extends BaseAdapter {
  get soc() { return this.inst.batterySoc; }
  get panelFault() { return !!this.cfg.controller?.failure; }
  get irradiance() { return this.inst.irradiance; }
  get charging() { return this.inst.chargeDC > 0.5; }
  get status() {
    const t = this.cfg.thresholds || {};
    if (this.soc < (t.batteryLow ?? 20)) return 'danger';
    if (this.panelFault || (this.inst.unservedLoad || 0) > 50) return 'warn';
    return 'ok';
  }
  telemetry() {
    return {
      primary: { label: 'Battery', value: this.soc, unit: '%', pct: this.soc, digits: 1 },
      rows: [
        { label: 'Solar output', value: (this.inst.solarPower || 0) / 1000, unit: 'kW', digits: 2 },
        { label: 'Site load', value: (this.inst.loadDemand || 0) / 1000, unit: 'kW', digits: 2 },
        { label: 'Battery current', value: this.inst.chargeCurrent, unit: 'A', digits: 1 },
        { label: 'Unserved load', value: this.inst.unservedLoad || 0, unit: 'W', digits: 0 },
        { label: 'Irradiance', value: this.inst.irradiance || 0, unit: 'W/m²', digits: 0 },
      ],
      status: this.status,
    };
  }
  applyCommand(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'fix-warnings': i.fixAllWarnings(); this._refresh(); return true;
      case 'set-load': {
        const l = (this.cfg.load?.loads || []).find(x => x.id === cmd.load);
        if (!l) return false;
        l.enabled = !!cmd.value;
        this._log(l.name, `Load ${l.enabled ? 'reconnected' : 'shed'} from the field panel.`, 'ok');
        this._save();
        this._refresh();
        return true;
      }
      case 'set-load-watts': { const l = (this.cfg.load?.loads || []).find(x => x.id === cmd.load); if (l) { l.watts = clamp(+cmd.value || 0, 0, 4000); this._save(); } return true; }
      case 'set-cloud': this.cfg.sun.cloudCover = clamp(+cmd.value, 0, 1); this._save(); this._refresh(); return true;
      case 'set-battery': this.cfg.battery.on = !!cmd.value; this._save(); this._refresh(); return true;
      case 'set-panel-fault':
        this.cfg.controller.failure = !!cmd.value;
        this._log('Charge controller', cmd.value ? 'Controller fault injected — array offline.' : 'Controller restored from the field.', cmd.value ? 'danger' : 'ok');
        this._refresh();
        return true;
    }
    return false;
  }
  liveFor(cmd) {
    switch (cmd.type) {
      case 'fix-warnings': return [{ type: 'twin-call', method: 'fixAllWarnings', alarms: true }];
      case 'set-load': return [{ type: 'twin-set', path: `config.load.loads`, value: this.cfg.load.loads, persist: true }];
      case 'set-panel-fault': return [{ type: 'twin-set', path: 'config.controller.failure', value: !!cmd.value, alarms: true, persist: true }];
      case 'set-cloud': return [{ type: 'twin-set', path: 'config.sun.cloudCover', value: this.cfg.sun.cloudCover, persist: true }];
      case 'set-battery': return [{ type: 'twin-set', path: 'config.battery.on', value: !!cmd.value, persist: true }];
    }
    return null;
  }
  persistPatch() {
    return { battery: { ...(this.cfg.battery || {}) }, controller: { ...(this.cfg.controller || {}) }, load: { ...(this.cfg.load || {}) } };
  }
  fixAll() {
    const cmds = [];
    if (this.panelFault || this.cfg.inverter?.failure || this.cfg.battery?.failure) {
      cmds.push({ type: 'fix-warnings' });
    }
    if (this.soc < (this.cfg.thresholds?.batteryLow ?? 20)) {
      for (const l of (this.cfg.load?.loads || [])) {
        if (!l.essential && l.enabled) cmds.push({ type: 'set-load', load: l.id, value: false });
      }
    }
    return cmds;
  }
}

class ConveyorAdapter extends BaseAdapter {
  get speed() { const v = this.sensor('belt-speed'); return Number.isFinite(+v) ? +v : 0; }
  get jam() { return !!this.inst.jamActive; }
  get binAPct() { try { return this.inst.binPct('A'); } catch { return 0; } }
  get binBPct() { try { return this.inst.binPct('B'); } catch { return 0; } }
  get itemCount() { return this.inst.boxes?.length || 0; }
  get motorTemp() { const v = this.sensor('motor-temp'); return Number.isFinite(+v) ? +v : 30; }
  get status() {
    const t = this.cfg.thresholds || {};
    if (this.jam) return 'danger';
    if (this.binAPct >= (t.binFullPercent ?? 92) || this.binBPct >= (t.binFullPercent ?? 92)) return 'warn';
    if (this.motorTemp >= (t.motorOverheatTemp ?? 78)) return 'warn';
    return 'ok';
  }
  telemetry() {
    return {
      primary: { label: 'Belt speed', value: this.speed, unit: 'm/s', pct: (this.speed / 3) * 100, digits: 2 },
      rows: [
        { label: 'Motor', value: this.cfg.motorOn ? (this.speed > 0.02 ? 'RUNNING' : 'IDLE') : 'OFF' },
        { label: 'Cartons in transit', value: this.itemCount },
        { label: 'Bin A', value: this.binAPct, unit: '%', digits: 0 },
        { label: 'Bin B', value: this.binBPct, unit: '%', digits: 0 },
        { label: 'Motor temp', value: this.motorTemp, unit: '°C', digits: 1 },
      ],
      status: this.status,
    };
  }
  applyCommand(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'set-motor': this.cfg.motorOn = !!cmd.value; this._log('Drive motor', `Motor ${this.cfg.motorOn ? 'started' : 'stopped'} from the field panel.`, 'info'); this._save(); this._refresh(); return true;
      case 'set-speed': this.cfg.beltSpeed = clamp(+cmd.value || 1.2, 0.2, 3); this._save(); this._refresh(); return true;
      case 'set-jam':
        i.jamActive = !!cmd.value;
        i.jamCause = cmd.value ? 'Diverter obstruction (field event)' : '';
        if (cmd.value) this._log('Line jam', 'Cartons stalled at the diverter.', 'danger');
        else this._log('Jam cleared', 'Field engineer cleared the diverter obstruction.', 'ok');
        this._refresh();
        return true;
      case 'empty-bin': try { i.clearBin(cmd.bin || 'A'); } catch { /* ignore */ } this._refresh(); return true;
      case 'set-sort-strategy': this.cfg.sorting.strategy = String(cmd.value || 'size'); this._save(); this._refresh(); return true;
    }
    return false;
  }
  liveFor(cmd) {
    switch (cmd.type) {
      case 'set-jam': return [{ type: 'twin-set', path: 'jamActive', value: !!cmd.value, alarms: true }];
      case 'empty-bin': return [{ type: 'twin-call', method: 'clearBin', args: [cmd.bin || 'A'], alarms: true }];
      case 'set-motor': return [{ type: 'twin-set', path: 'config.motorOn', value: this.cfg.motorOn, persist: true }];
      case 'set-speed': return [{ type: 'twin-set', path: 'config.beltSpeed', value: this.cfg.beltSpeed, persist: true }];
      case 'set-sort-strategy': return [{ type: 'twin-set', path: 'config.sorting.strategy', value: this.cfg.sorting.strategy, persist: true }];
    }
    return null;
  }
  persistPatch() {
    return { motorOn: !!this.cfg.motorOn, beltSpeed: +this.cfg.beltSpeed, sorting: { ...(this.cfg.sorting || {}) } };
  }
  fixAll() {
    const cmds = [];
    const full = this.cfg.thresholds?.binFullPercent ?? 92;
    if (this.jam) cmds.push({ type: 'set-jam', value: false });
    if (this.binAPct >= full) cmds.push({ type: 'empty-bin', bin: 'A' });
    if (this.binBPct >= full) cmds.push({ type: 'empty-bin', bin: 'B' });
    if (!this.cfg.motorOn) cmds.push({ type: 'set-motor', value: true });
    return cmds;
  }
}

class ColdAdapter extends BaseAdapter {
  get zoneTemps() {
    const out = {};
    for (const z of (this.inst.zones || [])) out[z.id] = z.temp;
    return out;
  }
  get zones() { return this.zoneTemps; }
  get worstZone() { const z = this.zoneTemps; return Math.max(z.A ?? -18, z.B ?? -18, z.C ?? -18, z.D ?? -18); }
  get compressorOn() { return !!this.cfg.compressor?.on && !this.inst.faults?.compressor; }
  get compressorFault() { return !!this.inst.faults?.compressor; }
  get doorOpenPct() { try { return (this.inst.doors?.openFraction ?? 0) * 100; } catch { return 0; } }
  get doorOpen() { return this.doorOpenPct > 5; }
  get stockUnits() { return (this.inst.inventory || []).reduce((a, i2) => a + (+i2.qty || 0), 0); }
  get status() {
    const t = this.cfg.thresholds || {};
    if (this.compressorFault) return 'danger';
    if (this.worstZone > (t.criticalTempC ?? -8)) return 'danger';
    if (this.worstZone > (t.safeTempC ?? -12)) return 'warn';
    return 'ok';
  }
  telemetry() {
    const z = this.zoneTemps;
    return {
      primary: { label: 'Warmest zone', value: this.worstZone, unit: '°C', pct: clamp((this.worstZone + 30) / 70 * 100, 0, 100), digits: 1 },
      rows: [
        { label: 'Zone A', value: z.A, unit: '°C', digits: 1 },
        { label: 'Zone B', value: z.B, unit: '°C', digits: 1 },
        { label: 'Zone C', value: z.C, unit: '°C', digits: 1 },
        { label: 'Zone D', value: z.D, unit: '°C', digits: 1 },
        { label: 'Compressor', value: this.compressorFault ? 'FAULT' : this.compressorOn ? 'RUNNING' : 'OFF' },
        { label: 'Door', value: this.doorOpen ? `OPEN ${Math.round(this.doorOpenPct)}%` : 'CLOSED' },
        { label: 'Stock items', value: this.stockUnits, unit: 'units' },
      ],
      status: this.status,
    };
  }
  applyCommand(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'set-compressor':
        this.cfg.compressor.on = !!cmd.value;
        if (cmd.value) i.faults.compressor = false;
        this._save(); this._refresh();
        return true;
      case 'set-target-temp': this.cfg.compressor.targetTemp = clamp(+cmd.value, -30, 10); this._save(); this._refresh(); return true;
      case 'set-door':
        try {
          const d = i.doors;
          if (d) {
            // the twin's own door API — keeps the interlock, the event log and
            // the manual-hold behaviour intact
            if (cmd.value) d.open('field command'); else d.close('field command');
          }
        } catch { /* door controller guards itself */ }
        this._refresh();
        return true;
      case 'set-compressor-fault':
        if (cmd.value) {
          i.faults.compressor = true;
          this._log('Compressor fault', 'Refrigeration plant tripped — cold chain drifting.', 'danger');
        } else {
          i.faults.compressor = false;
          this.cfg.compressor.on = true;
          this._log('Plant restored', 'Compressor restarted from the refrigeration hatch.', 'ok');
        }
        this._save(); this._refresh();
        return true;
      case 'set-damper': {
        const z = String(cmd.zone || 'A').toUpperCase();
        if (this.cfg.zones?.[z]) { this.cfg.zones[z].damper = clamp(+cmd.value, 0.2, 1); this._save(); }
        this._refresh();
        return true;
      }
    }
    return false;
  }
  liveFor(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'set-door': return [{ type: 'twin-set', path: 'doors.target', value: cmd.value ? (i.doors?.openAngle ?? 1.4) : 0 }];
      case 'set-compressor': return [{ type: 'twin-set', path: 'config.compressor.on', value: !!cmd.value, alarms: true, persist: true }, { type: 'twin-set', path: 'faults.compressor', value: false, alarms: true }];
      case 'set-target-temp': return [{ type: 'twin-set', path: 'config.compressor.targetTemp', value: this.cfg.compressor.targetTemp, persist: true }];
      case 'set-compressor-fault': return [{ type: 'twin-set', path: 'faults.compressor', value: !!cmd.value, alarms: true }, { type: 'twin-set', path: 'config.compressor.on', value: !cmd.value, persist: true }];
      case 'set-damper': return [{ type: 'twin-set', path: `config.zones.${String(cmd.zone || 'A').toUpperCase()}.damper`, value: this.cfg.zones?.[String(cmd.zone || 'A').toUpperCase()]?.damper, persist: true }];
    }
    return null;
  }
  persistPatch() {
    return { compressor: { ...(this.cfg.compressor || {}) }, zones: this.cfg.zones };
  }
  fixAll() {
    const cmds = [];
    if (this.compressorFault) cmds.push({ type: 'set-compressor-fault', value: false });
    if (!this.cfg.compressor?.on) cmds.push({ type: 'set-compressor', value: true });
    if (this.doorOpen) cmds.push({ type: 'set-door', value: false });
    if (this.worstZone > (this.cfg.thresholds?.safeTempC ?? -12)) cmds.push({ type: 'set-target-temp', value: -22 });
    return cmds;
  }
}

class ParkingAdapter extends BaseAdapter {
  constructor(inst) {
    super(inst);
    this.citedPlates = new Set();   // game-side enforcement bookkeeping
  }
  get occupied() { return this.inst.vehicles?.length || 0; }
  get total() { return this.inst.slots?.length || 18; }
  get overstayingVehicle() { try { return this.inst.overstayingVehicle() || null; } catch { return null; } }
  get overstayCount() {
    const v = this.overstayingVehicle;
    if (!v) return 0;
    const limit = (+this.cfg.thresholds?.overstayMinutes || 15) * 60;
    try { return this.inst.vehicles.filter(x => x.state === 'parked' && this.inst.simTime - x.parkedAt > limit).length; } catch { return 1; }
  }
  get occupancyPct() { return (this.occupied / Math.max(1, this.total)) * 100; }
  get status() {
    const t = this.cfg.thresholds || {};
    if (this.occupancyPct >= (t.fullPercent ?? 95)) return 'danger';
    if (this.overstayCount > 0) return 'warn';
    return 'ok';
  }
  telemetry() {
    return {
      primary: { label: 'Occupancy', value: this.occupancyPct, unit: '%', pct: this.occupancyPct, digits: 1 },
      rows: [
        { label: 'Vehicles', value: `${this.occupied}/${this.total}` },
        { label: 'Free bays', value: this.total - this.occupied },
        { label: 'Overstays', value: this.overstayCount },
        { label: 'Auto arrivals', value: this.cfg.spawn?.autoSpawn !== false ? 'ON' : 'OFF' },
        { label: 'Entered today', value: this.inst.enteredTotal ?? 0 },
      ],
      status: this.status,
    };
  }
  applyCommand(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'cite-overstays': {
        const v = this.overstayingVehicle;
        if (!v) return { handled: true, cited: 0 };
        let n = 0;
        for (const veh of (i.vehicles || [])) {
          if (veh.state === 'parked' && !this.citedPlates.has(veh.plate) && this._isOverstay(veh)) {
            this.citedPlates.add(veh.plate); n++;
          }
        }
        try { i.acknowledgeAlarm('overstay'); } catch { /* may not be raised */ }
        if (n > 0) this._log('Enforcement', `${n} overstay citation(s) issued from the booth.`, 'warn');
        this._refresh();
        return { handled: true, cited: n };
      }
      case 'set-auto-spawn': this.cfg.spawn.autoSpawn = cmd.value === 'flip' ? !this.cfg.spawn.autoSpawn : !!cmd.value; this._save(); this._refresh(); return true;
      case 'set-overstay-limit': this.cfg.thresholds.overstayMinutes = clamp(+cmd.value, 1, 240); this._save(); this._refresh(); return true;
      case 'set-gate': {
        const bar = cmd.gate === 'exit' ? i.barriers?.exit : i.barriers?.entry;
        if (bar) {
          // the barrier's own API — raises/lowers the arm and holds it
          if (cmd.value) bar.open(); else bar.close();
        }
        return true;
      }
      case 'dispatch-overstay': {
        const v = this.overstayingVehicle;
        if (v) { try { i.departVehicle(v); } catch { /* fallback: none */ } }
        return { handled: true };
      }
    }
    return false;
  }
  liveFor(cmd) {
    const i = this.inst;
    switch (cmd.type) {
      case 'cite-overstays': return [{ type: 'twin-call', method: 'acknowledgeAlarm', args: ['overstay'], alarms: true }];
      case 'set-auto-spawn': return [{ type: 'twin-set', path: 'config.spawn.autoSpawn', value: !!cmd.value, persist: true }];
      case 'set-overstay-limit': return [{ type: 'twin-set', path: 'config.thresholds.overstayMinutes', value: this.cfg.thresholds.overstayMinutes, persist: true }];
      case 'set-gate': {
        const bar = cmd.gate === 'exit' ? i.barriers?.exit : i.barriers?.entry;
        return [{ type: 'twin-set', path: `barriers.${cmd.gate === 'exit' ? 'exit' : 'entry'}.target`, value: cmd.value ? (bar?.openAngle ?? 1.46) : 0 }];
      }
    }
    return null;
  }
  _isOverstay(veh) {
    const limit = (+this.cfg.thresholds?.overstayMinutes || 15) * 60;
    return veh.state === 'parked' && this.inst.simTime - veh.parkedAt > limit;
  }
  allOverstaysCited() {
    try {
      const list = this.inst.vehicles.filter(v => v.state === 'parked' && this._isOverstay(v));
      return list.every(v => this.citedPlates.has(v.plate));
    } catch { return true; }
  }
  persistPatch() {
    return { autoSpawn: !!this.cfg.spawn?.autoSpawn, spawn: { ...(this.cfg.spawn || {}) }, thresholds: { ...(this.cfg.thresholds || {}) } };
  }
  fixAll() {
    const cmds = [];
    if (this.overstayCount > 0) cmds.push({ type: 'cite-overstays' });
    return cmds;
  }
}

/* One adapter per facility — the single command vocabulary of the platform. */
export const ADAPTERS = { water: WaterAdapter, solar: SolarAdapter, conveyor: ConveyorAdapter, cold: ColdAdapter, parking: ParkingAdapter };

/* Wrap a live twin instance in its adapter. Returns null for an unknown id. */
export function createAdapter(facilityId, inst) {
  const Cls = ADAPTERS[facilityId];
  if (!Cls || !inst) return null;
  try { return new Cls(inst); } catch { return null; }
}

/* Apply a command through an adapter and normalise the result:
   true / {handled:true} → applied, false → not handled. */
export function applyAdapterCommand(adapter, cmd) {
  if (!adapter || !cmd) return false;
  try {
    const res = adapter.applyCommand(cmd);
    return res === true || (!!res && res.handled === true);
  } catch (e) {
    console.warn(`twin command failed (${adapter.inst?.id || '?'}/${cmd?.type})`, e);
    return false;
  }
}
