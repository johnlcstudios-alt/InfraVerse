/* ============================================================
   AI OPERATIONS ASSISTANT — offline knowledge agent
   ------------------------------------------------------------
   An in-app chatbot that knows each infrastructure twin and the
   entire launcher/system. It runs fully offline (the platform is
   offline-first — no cloud APIs): a curated knowledge base plus
   LIVE DATA injection from the running twins, an intent engine,
   and the ability to EXECUTE operations (restart a pump, clear a
   jam, open the freezer door, fix all warnings, navigate…).

   One instance serves the whole platform: the launcher header,
   every facility control room (top-bar button), the add-on
   dashboards and TwinOps v2 (window.__INFRA_ASSISTANT__).
   ============================================================ */
import { createAdapter, applyAdapterCommand } from './twin-adapters.js';

const FACILITY_KB = {
  water: {
    name: 'Smart Water Tank', short: 'Water', code: 'H2O-02', accent: '#46a9ff',
    summary: 'Transparent elevated potable-water reservoir (10,000 L nominal, 2,000–20,000 L configurable) with a booster pump skid, motorised inlet/outlet valves and potable-water quality monitoring.',
    facts: [
      'Booster pump P-01: flow capacity 420 L/min by default (60–600 configurable), rated 15 A, dry-run protection trips after 4 s below 1.6% level.',
      'Outlet valve discharges up to 460 L/min; demand profiles (residential/commercial) open it on a daily curve.',
      'Level bands: critical < 8%, low < 20%, high > 88%, overflow ≥ 95%. Turbidity rises when the level drops below 25% (sediment resuspension).',
      'Totalisers track cumulative inflow and outflow in litres.',
    ],
    sensors: {
      'level': 'Tank fill percentage (0–100). The headline figure of the twin.',
      'volume': 'Stored water in litres (capacity × level).',
      'inlet-flow': 'Pump delivery through the inlet valve, L/min.',
      'outlet-flow': 'Discharge through the outlet valve, L/min (demand + drain).',
      'pump-current': 'P-01 motor current, A — about 15 A at full speed/valve.',
      'pump-temp': 'Motor temperature, °C — rises with current and dry-running.',
      'inlet-pressure': 'Pump discharge pressure, bar.',
      'turbidity': 'Water quality, NTU — spikes at low level and high flow.',
    },
    procedures: [
      { q: /restart|failed pump|pump (is )?dead|pump failure/i, label: 'Restart the booster pump', act: (c) => c.twinCall('water', 'restartPump'), note: 'Runs the 2.2 s soft-start sequence (blocked while a motor failure is latched).' },
      { q: /refill|fill the tank|emergency (top-?up|fill)|more water/i, label: 'Emergency top-up (+25% capacity)', act: (c) => c.command('water', { type: 'fill', value: 0.25 }) },
      { q: /auto-?fill/i, label: 'Toggle auto-fill', act: (c) => c.command('water', { type: 'set-auto-fill', value: 'flip' }) },
      { q: /demand/i, label: 'Toggle the demand profile', act: (c) => c.command('water', { type: 'set-demand', value: 'flip' }) },
    ],
    faults: {
      'pump.failed': 'Motor failure is latched — clear the injected fault first, then run the restart sequence.',
      'pump.tripped': 'Dry-run trip — the pump lost suction. Top the level up, then restart.',
    },
  },
  solar: {
    name: 'Solar & Battery System', short: 'Solar', code: 'SOL-05', accent: '#a98bff',
    summary: '12-panel photovoltaic array (460 W each) with an MPPT charge controller, a 200 kWh battery bank, a 230 V inverter and a managed load centre. By default the array generates around the clock — output only stops when the array is switched off.',
    facts: [
      'Generation: 12 × 460 W panels, MPPT (97% efficient) or PWM (87%) tracking, system modelled with inverter efficiency 94%.',
      'Battery: 200 kWh lithium bank (charge rate 0.5, max ~24 kW charge / 30 kW discharge), reserve floor 30%.',
      'Irradiance sources: Always on (default — constant ~850 W/m², modulated by cloud), Sun curve (day/night) and Manual. Weather (cloud cover) still modulates output.',
      'Load circuits: Office Lighting*, HVAC, Workstations*, Server & Network Rack*, Printer/Copier, Kitchen, Security*, Control & Comms* (*essential — never shed), plus a manual load bank for testing.',
      'Battery operating modes: Auto / Charge / Discharge / Idle. Excess-load shedding protects the bus above 4,300 W.',
    ],
    sensors: {
      'pv-voltage': 'Array voltage from the MPPT tracker, V.',
      'pv-current': 'Array current, A.',
      'solar-power': 'Instant PV output, W (12 panels × irradiance × efficiency).',
      'irradiance': 'Plane-of-array irradiance, W/m² (Always on ≈ 850 by default).',
      'panel-temp': 'Module temperature, °C — follows ambient + irradiance.',
      'battery-soc': 'State of charge, % — the headline figure of the twin.',
      'battery-voltage': 'Bank terminal voltage, V.',
      'battery-temp': 'Bank temperature, °C (alarm above 45).',
      'battery-health': 'Battery health, %.',
      'charge-current': 'Current into the battery, A.',
      'inverter-output': 'Inverter AC output, W.',
      'load-power': 'Total site demand, W.',
    },
    procedures: [
      { q: /fix (all )?(warnings|alarms|faults)|restore (everything|all)/i, label: 'Fix all solar warnings', act: (c) => c.twinCall('solar', 'fixAllWarnings'), note: 'Restores controller/inverter/battery, re-enables the array, clears weather derate and sheds non-essential circuits if the bus is overloaded.' },
      { q: /shed|hvac|reduce load/i, label: 'Shed the HVAC circuit', act: (c) => c.command('solar', { type: 'set-load', load: 'hvac', value: false }) },
      { q: /cloud/i, label: 'Clear the cloud front', act: (c) => c.command('solar', { type: 'set-cloud', value: 0.05 }) },
    ],
    faults: {
      'config.controller.failure': 'Charge controller fault — the array is offline. Fix All Warnings or the controller toggle restores it.',
      'config.inverter.failure': 'Inverter fault — no AC output until restored.',
      'config.battery.failure': 'Battery fault — the bank is out of service.',
    },
  },
  conveyor: {
    name: 'Conveyor Sorting Line', short: 'Conveyor', code: 'CVY-03', accent: '#ffb547',
    summary: 'U-shaped transport loop with live carton tracking, a rule-based diverter sorting into two collection bins, a motor thermal model and jam recovery.',
    facts: [
      'Belt speed 0.2–3.0 m/s (default 1.2); cartons spawn automatically every ~8 s while the motor runs.',
      'Diverter at 62% of the loop routes cartons by size rules into bins A (blue) and B (amber); bin capacity 12 each (configurable).',
      'Sorting success rate default 96%; strategies: size / colour / classification.',
      'Motor heats with speed — thermal trip at 78 °C; the cooling fan helps.',
    ],
    sensors: {
      'belt-speed': 'Actual belt speed, m/s.',
      'motor-current': 'Drive motor current, A.',
      'motor-temp': 'Motor temperature, °C (trip 78).',
      'throughput': 'Sorted cartons per minute.',
      'bin-a-fill': 'Bin A fill percentage.',
      'bin-b-fill': 'Bin B fill percentage.',
      'entry-present': 'Entry photo-eye blocked.',
      'exit-present': 'Exit photo-eye blocked.',
    },
    procedures: [
      { q: /jam|stuck|stall/i, label: 'Clear the line jam', act: (c) => c.command('conveyor', { type: 'set-jam', value: false }) },
      { q: /empty.*(bin|a\b|b\b)|bin.*(full|reset)/i, label: 'Empty the sort bins', act: (c) => c.command('conveyor', { type: 'empty-bin', bin: 'A' }) },
      { q: /start.*(motor|belt)|motor on/i, label: 'Start the drive motor', act: (c) => c.command('conveyor', { type: 'set-motor', value: true }) },
    ],
    faults: {
      'jamActive': 'Diverter jam — cartons stalled. Clear it from the drive-station service point or the command panel.',
    },
  },
  cold: {
    name: 'Cold Storage Room', short: 'Cold', code: 'CLD-04', accent: '#63b6ff',
    summary: 'Multi-zone refrigerated walk-in hall: freezer zones A/B, chill zone C, medical zone D, refrigeration plant with evaporator, live heat map, door interlock and cold-chain inventory rules.',
    facts: [
      'Zone targets follow the compressor setpoint (default −18 °C, intensity 78%); zone dampers (0.2–1.0) share the cooling air.',
      'Thresholds: safe < −12 °C, critical > −8 °C, door alarm after 120 s open, humidity band 40–80%.',
      'Opening the walk-in door lets warm air in — zones drift toward ambient within seconds and stock at risk (vaccines, plasma) alarms first.',
      'Inventory: SKU-tracked stock (frozen, medicine, food) with required temperatures and expiry; consumption/picking can be simulated.',
    ],
    sensors: {
      'average-temperature': 'Room average across the four zones, °C.',
      'room-humidity': 'Relative humidity, %.',
      'door-state': 'Door state (CLOSED / OPENING / OPEN / CLOSING).',
      'door-open-seconds': 'Seconds the door has been open.',
      'compressor-current': 'Compressor electrical current, A.',
      'evaporator-temp': 'Evaporator coil temperature, °C.',
      'ambient-temp': 'Ambient temperature outside the room, °C.',
    },
    procedures: [
      { q: /close.*door|shut.*door/i, label: 'Close the walk-in door', act: (c) => c.command('cold', { type: 'set-door', value: false }) },
      { q: /restart.*(plant|compressor)|compressor.*(fault|trip|restart)/i, label: 'Restart the refrigeration plant', act: (c) => c.command('cold', { type: 'set-compressor-fault', value: false }) },
      { q: /deep.?freeze|colder|−22|-22/i, label: 'Deep-freeze target (−22 °C)', act: (c) => c.command('cold', { type: 'set-target-temp', value: -22 }) },
      { q: /emergency cooling/i, label: 'Emergency cooling', act: (c) => { c.command('cold', { type: 'set-compressor', value: true }); c.command('cold', { type: 'set-target-temp', value: -22 }); } },
    ],
    faults: {
      'faults.compressor': 'Compressor fault — the plant is tripped. Restart from the plant hatch or the command panel.',
    },
  },
  parking: {
    name: 'Smart Parking Lot', short: 'Parking', code: 'PKG-01', accent: '#36e2c2',
    summary: '18 sensor-equipped bays under a canopy, automated entry/exit barriers, vehicle routing with arrival/departure simulation, occupancy analytics and overstay enforcement.',
    facts: [
      'Arrivals: automatic every ~22 min (configurable 5–90), vehicle stay 180–540 min, max 12 vehicles by default.',
      'Overstay limit 15 min (1–240); the barrier arms lift for approaching vehicles when sensors are enabled.',
      'Full alarm at 95% occupancy.',
    ],
    sensors: {
      'entry-loop': 'Entry induction loop — vehicle at the entry barrier.',
      'exit-loop': 'Exit induction loop — vehicle at the exit barrier.',
      'ambient-temp': 'Ambient temperature, °C.',
      'booth-humidity': 'Booth humidity, %.',
      'slot-01 … slot-18': 'Per-bay occupancy (0/1).',
    },
    procedures: [
      { q: /cite|overstay|enforce/i, label: 'Cite overstay vehicles', act: (c) => c.command('parking', { type: 'cite-overstays' }) },
      { q: /open.*gate|raise.*barrier|entry gate/i, label: 'Raise the entry barrier', act: (c) => c.command('parking', { type: 'set-gate', gate: 'entry', value: true }) },
      { q: /arrivals/i, label: 'Toggle automatic arrivals', act: (c) => c.command('parking', { type: 'set-auto-spawn', value: 'flip' }) },
    ],
    faults: {},
  },
};

const SYSTEM_KB = [
  { q: /what (is|are) twinops|twinops v2|about the (game|dashboard)/i, t: 'TwinOps v2 (OPS-07) is the live 3D operations dashboard: all five infrastructure twins on one strategy map, functioning together as one site. The districts are the real digital-twin applications running headless — exact models, engines and saved configurations. Click a district pad for its command panel, use ⚠ FIX ALL WARNINGS to clear every warning at once, adjust time (pause / 1× / 2× / 4× / 8×), and use OPEN CONTROL ROOM to open that facility on the simulator — standalone, it launches IndustrialDigitalTwinSimulator.exe beside the dashboard, live-synced.' },
  { q: /how (does|do) (the game|twinops|dashboard).*(connect|sync)|data.*connected/i, t: 'Everything is connected two ways: (1) PERSISTENT — the dashboard and the twins read and write the program configuration store (idt.<id>.config in %LOCALAPPDATA%\\IndustrialDigitalTwinSimulator\\config), so changes survive and the twins resume where the game left them; (2) LIVE — a BroadcastChannel (idt-twinbus) carries snapshots and commands, so a control room open beside the dashboard mirrors door targets, fault flags and bin resets instantly.' },
  { q: /where.*(config|data|saved)|storage|localappdata/i, t: 'Configurations live in %LOCALAPPDATA%\\IndustrialDigitalTwinSimulator\\config as one JSON file per key (idt.<facility>.config), written atomically by the native shell; browser previews fall back to localStorage. The WebView2 profile and logs sit in the same product folder. Export/Import lives in Platform Settings, and Reset All Data wipes everything.' },
  { q: /export|import/i, t: 'Platform Settings → Export Configuration downloads every saved profile as JSON; Import restores them. Each facility also has Save / Load / Export / Import on its own Settings tab.' },
  { q: /shortcut|keyboard|hotkey|f11|f12/i, t: 'Shell shortcuts: F11 toggles borderless fullscreen, Esc leaves it, F12 opens DevTools, Ctrl+P is suppressed. TwinOps v2: Space pauses/resumes site time, Esc clears the district selection.' },
  { q: /build|compile|make.*exe|package/i, t: 'pwsh -File tools/build.ps1 restores, builds the .NET 4.8 shell, runs the 85-check storage self-test and stages dist\\IndustrialDigitalTwinSimulator. pwsh -File tools/build-game.ps1 stages the standalone TwinOps v2 package (both executables). .NET 8 SDK is needed to build only — end users just need the WebView2 Runtime.' },
  { q: /install|requirements|webview2/i, t: 'Windows 10/11 x64 with the Microsoft Edge WebView2 Runtime (pre-installed on Windows 11). No .NET runtime is required by end users; the build needs the .NET 8 SDK and PowerShell 7. If WebView2 is missing the app shows a branded dialog with a download link.' },
  { q: /test|verify|sweep/i, t: 'Verification suites: tools/test-assistant-ui.mjs (30 checks on the AI Operations Assistant), tools/test-twv2.mjs (25 checks on the dashboard), tools/test-infra-sweep.mjs (215-step sweep of every control room), tools/test-twinhost.mjs (all five real twins build headless), plus the 85-check storage/bridge self-test in build.ps1. Run them with node tools/<name>.' },
  { q: /troubleshoot|blank|black window|not respond/i, t: 'Troubleshooting: "Embedded browser runtime not found" → install the WebView2 Runtime (link in the dialog). Blank/black window → close all simulator instances, delete %LOCALAPPDATA%\\IndustrialDigitalTwinSimulator\\WebView2Data, relaunch. Missing settings → check the config folder and logs\\shell.log. Move the EXE out of its portable folder → keep it next to the web folder.' },
  { q: /who (are|made) you|your name|about you/i, t: 'I am the TwinOps AI Operations Assistant — an offline agent built into this platform. I read live telemetry from the digital twins, know their models, thresholds, sensors and procedures, and I can execute operations for you. No cloud, no network — everything runs on this machine.' },
  { q: /credit|group|student|who (built|made)/i, t: 'The five infrastructure twins were built by five student groups (30 members credited in About & Credits): Group 1 Smart Water Tank, Group 3 Conveyor Sorting Line, Group 4 Smart Parking Lot, Group 5 Solar & Battery, Group 6 Cold Storage. The Integrated Use-Case Scenario and TWIN OPS v2 are platform-level work.' },
];

const FACILITY_INTRO = {
  water: 'the Smart Water Tank twin (H2O-02) — potable reservoir, booster pump P-01, motorised valves and quality monitoring.',
  solar: 'the Solar & Battery twin (SOL-05) — 12-panel array, MPPT controller, 200 kWh battery and the load centre. Panels generate around the clock unless switched off.',
  conveyor: 'the Conveyor Sorting Line twin (CVY-03) — U-loop, diverter, sort bins A/B and the drive motor.',
  cold: 'the Cold Storage twin (CLD-04) — four thermal zones, refrigeration plant, walk-in door and cold-chain inventory.',
  parking: 'the Smart Parking Lot twin (PKG-01) — 18 bays, automated barriers, arrival simulation and overstay enforcement.',
};

/* Map free text to a facility. The order matters: the most specific
   vocabulary first, so "clear the freezer door" lands on cold storage and
   "cite the overstays" on the parking lot, even without naming them. */
function facilityIdFromText(text) {
  const t = text.toLowerCase();
  if (/conveyor|jam|carton|diverter|sort(ing)? line|belt|bin\b|sorting/.test(t)) return 'conveyor';
  if (/cold|freezer|fridge|chill|inventory|cold.?chain|freezer door|walk.?in door/.test(t)) return 'cold';
  if (/parking|parked|overstay|citation|cite|slot|bay|vehicle|barrier|gate/.test(t)) return 'parking';
  if (/water|tank|reservoir|pump|h2o|booster|top.?up/.test(t)) return 'water';
  if (/solar|panel|battery|pv|array|inverter|irradiance|charge controller/.test(t)) return 'solar';
  return null;
}

/* ============================================================
   createAssistantPanel — the chat drawer (pure DOM, no deps)
   ============================================================ */
export function createAssistantPanel(opts = {}) {
  const getCtx = opts.getContext || (() => ({}));
  let root = null;
  let msgs = null;
  let input = null;
  let sendBtn = null;
  let chipWrap = null;
  let jumpBtn = null;
  let open = false;
  let busy = false;
  let focusId = null;   // facility the host wants the assistant to focus on
  let restoreFocusTo = null;   // element focused before the drawer opened
  let stickBottom = true;   // is the view following the newest message?

  function build() {
    if (root) return;
    injectStyles();
    root = el('div', { class: 'ia-root', role: 'dialog', 'aria-label': 'AI Operations Assistant', 'aria-modal': 'false' });
    root.innerHTML = `
      <div class="ia-head">
        <div class="ia-avatar ia-avatar-bot">AI<span class="ia-presence"></span></div>
        <div class="ia-title">
          <div class="ia-name">Operations Assistant</div>
          <div class="ia-sub"><span class="ia-dot"></span>Offline &middot; five twins + the whole platform</div>
        </div>
        <button class="ia-icon ia-clear" title="Clear the conversation" aria-label="Clear the conversation">&#128465;</button>
        <button class="ia-icon ia-close" title="Close" aria-label="Close the assistant">&#10005;</button>
      </div>
      <div class="ia-msgs" role="log" aria-live="polite" aria-label="Conversation"></div>
      <button class="ia-jump" title="Jump to the latest message" aria-label="Jump to the latest message">&#8595;</button>
      <div class="ia-chips"></div>
      <div class="ia-composer">
        <div class="ia-inputrow">
          <textarea class="ia-field" rows="1" aria-label="Message the Operations Assistant" placeholder="Ask about any twin, an alarm, a procedure&hellip;"></textarea>
          <button class="ia-send" title="Send (Enter)" aria-label="Send message"><span>&#10148;</span></button>
        </div>
        <div class="ia-hint">Enter to send &middot; Shift+Enter for a new line &middot; Esc closes &middot; runs entirely on this machine</div>
      </div>`;
    msgs = root.querySelector('.ia-msgs');
    input = root.querySelector('.ia-field');
    sendBtn = root.querySelector('.ia-send');
    chipWrap = root.querySelector('.ia-chips');
    jumpBtn = root.querySelector('.ia-jump');
    root.querySelector('.ia-close').addEventListener('click', () => closePanel());
    root.querySelector('.ia-clear').addEventListener('click', () => clearChat());
    sendBtn.addEventListener('click', () => submit());
    jumpBtn.addEventListener('click', () => scrollDown(true));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(140, input.scrollHeight) + 'px';
      sendBtn.disabled = !input.value.trim() || busy;
    });
    msgs.addEventListener('scroll', () => {
      const far = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight > 80;
      root.classList.toggle('show-jump', far);
      stickBottom = !far;
    });
    document.body.appendChild(root);
    /* Esc closes the drawer from anywhere inside it */
    document.addEventListener('keydown', (e) => {
      if (!open || e.key !== 'Escape') return;
      if (document.querySelector('.modal-backdrop')) return;
      e.stopPropagation();
      closePanel();
    });
    greet();
  }

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'text') n.textContent = String(v);
      else n.setAttribute(k, String(v));
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined) n.append(c.nodeType ? c : document.createTextNode(String(c)));
    return n;
  }

  function greet() {
    bubble('bot', 'Operations Assistant online. I know all five infrastructure twins — their live telemetry, thresholds, faults and procedures — plus the whole platform. Ask me anything, or tap a suggestion below.');
    chips(['Site status', 'Why is an alarm ringing?', 'What can you do?', 'Fix all warnings']);
  }

  /* ---------- chat message rendering ---------- */
  function nowTime() {
    return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function esc(s) {
    const ents = { '&': '&' + 'amp;', '<': '&' + 'lt;', '>': '&' + 'gt;' };
    return String(s).replace(/[&<>]/g, c => ents[c]);
  }

  function inline(s) {
    return s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  }

  /* light formatting: bullets, bold, inline code — escaped first, so the
     knowledge base can never inject markup */
  function format(text) {
    const lines = esc(text ?? '').split('\n');
    const out = [];
    let list = false;
    for (const raw of lines) {
      const li = /^\s*[•\-*]\s+(.*)$/.exec(raw);
      if (li) {
        if (!list) { out.push('<ul class="ia-list">'); list = true; }
        out.push('<li>' + inline(li[1]) + '</li>');
        continue;
      }
      if (list) { out.push('</ul>'); list = false; }
      if (!raw.trim()) { out.push('<div class="ia-gap"></div>'); continue; }
      out.push('<div class="ia-p">' + inline(raw) + '</div>');
    }
    if (list) out.push('</ul>');
    return out.join('');
  }

  /* Keep the conversation pinned to the newest message — but never yank the
     view away from a message the operator is reading: the scroll only follows
     the conversation while it is already near the bottom (or when forced, e.g.
     by the jump-to-latest button).

     The scroll is applied instantly and repeated on the next frame: a smooth
     scroll is cancelled by Chrome as soon as the content grows again (the
     reply, the suggestion chips and the action status all land right after),
     which used to leave the newest answer off-screen. */
  function scrollDown(force = false) {
    if (!msgs) return;
    if (!force && !stickBottom) return;
    const go = () => {
      msgs.scrollTop = msgs.scrollHeight;
      stickBottom = true;
      root?.classList.remove('show-jump');
    };
    go();
    requestAnimationFrame(go);
  }

  function bubble(who, text, kind = '') {
    if (!msgs) build();
    const follow = stickBottom;   // capture BEFORE the content grows
    const row = el('div', { class: `ia-row ${who} ${kind}` });
    const avatar = el('div', { class: 'ia-avatar ' + (who === 'bot' ? 'ia-avatar-bot' : 'ia-avatar-user') }, who === 'bot' ? 'AI' : 'You');
    const body = el('div', { class: 'ia-body' });
    const meta = el('div', { class: 'ia-meta' },
      el('span', { class: 'ia-who' }, who === 'bot' ? 'Operations Assistant' : 'You'),
      el('time', { class: 'ia-time' }, nowTime()));
    const bub = el('div', { class: 'ia-bubble' });
    bub.innerHTML = format(text);
    body.append(meta, bub);
    row.append(avatar, body);
    msgs.appendChild(row);
    if (follow) scrollDown(true);
    return row;
  }

  /* the three-dot typing indicator, inside a real chat row */
  function typing() {
    if (!msgs) build();
    const follow = stickBottom;
    const row = el('div', { class: 'ia-row bot ia-typing-row' },
      el('div', { class: 'ia-avatar ia-avatar-bot' }, 'AI'),
      el('div', { class: 'ia-body' },
        el('div', { class: 'ia-meta' }, el('span', { class: 'ia-who' }, 'Operations Assistant'), el('time', { class: 'ia-time' }, 'typing…')),
        el('div', { class: 'ia-bubble ia-typing' }, el('i'), el('i'), el('i'))));
    msgs.appendChild(row);
    if (follow) scrollDown(true);
    return row;
  }

  function chips(list) {
    if (!chipWrap) return;
    chipWrap.innerHTML = '';
    if (!list || !list.length) { chipWrap.style.display = 'none'; return; }
    chipWrap.style.display = '';
    for (const c of list) {
      const b = el('button', { class: 'ia-chip' }, c);
      b.addEventListener('click', () => { if (input) { input.value = c; submit(); } });
      chipWrap.appendChild(b);
    }
  }

  function clearChat() {
    if (!msgs) return;
    msgs.innerHTML = '';
    greet();
  }

  function openPanel() {
    build();
    if (!open) restoreFocusTo = document.activeElement;
    open = true;
    root.classList.add('open');
    input.focus();
  }
  function closePanel() {
    if (!open) return;
    open = false;
    root?.classList.remove('open');
    root?.classList.remove('show-jump');
    const back = restoreFocusTo;
    restoreFocusTo = null;
    if (back && document.contains(back) && typeof back.focus === 'function') {
      try { back.focus(); } catch { /* ignore */ }
    }
  }
  function togglePanel() { open ? closePanel() : openPanel(); }

  function submit() {
    const text = (input.value || '').trim();
    if (!text || busy) return;
    input.value = '';
    input.style.height = 'auto';
    sendBtn.disabled = true;
    bubble('user', text);
    think(text);
  }

  /* Methods an intent may call on a running twin (whitelist — the assistant
     never invokes anything else, whatever the user types). */
  const CALLABLE = new Set([
    'restartPump', 'setPump', 'clearBin', 'acknowledgeAlarm',
    'acknowledgeAllAlarms', 'fixAllWarnings', 'evaluateAlarms', 'refreshLive',
    'saveSoon', 'syncTime',
  ]);

  /* standard action bridge — intents execute operations through these */
  function withBridge(ctx) {
    const c = { ...ctx, facilityId: focusId || ctx.facilityId || null };
    const cur = ctx.current || null;
    const game = ctx.game || null;
    /* the live twin this context is bound to (a facility control room or an
       add-on dashboard) — wrapped in the platform's shared adapter so the
       assistant drives it exactly like TwinOps v2 does */
    const adapter = cur ? (ctx.adapter || createAdapter(cur.id, cur)) : null;

    c.command = (id, cmd) => {
      if (game?.twinLink) return game.twinLink.commandFacility(id, cmd) !== false;
      if (cur && cur.id === id) {
        if (adapter) return applyAdapterCommand(adapter, cmd);
        try { return cur._applyTwinCommand?.(cmd) !== false; } catch { return false; }
      }
      return false;
    };

    c.twinCall = (id, method, args = []) => {
      if (!CALLABLE.has(method)) return false;
      const inst = game?.twinLink?.twins?.[id] || (cur && cur.id === id ? cur : null);
      if (!inst) return false;
      const fn = inst[method];
      if (typeof fn !== 'function') return false;
      try { fn.apply(inst, Array.isArray(args) ? args : []); return true; } catch { return false; }
    };

    c.fixAll = () => {
      if (game?.twinLink) {
        const applied = game.twinLink.fixAll();
        return { applied: Array.isArray(applied) ? applied.length : 0, scope: 'site' };
      }
      if (cur && adapter) {
        let plan = [];
        try { plan = adapter.fixAll?.() || []; } catch { plan = []; }
        let applied = 0;
        for (const cmd of plan) if (applyAdapterCommand(adapter, cmd)) applied++;
        return { applied, planned: plan.length, scope: 'twin' };
      }
      return false;
    };

    c.openFacility = (id) => {
      if (id === null) { ctx.closeToMenu?.(); return true; }
      return ctx.openFacility ? ctx.openFacility(id) : false;
    };
    return c;
  }

  /* An action's real outcome is appended to its own bubble — the assistant
     never claims an operation happened when it did not. */
  function appendActionStatus(row, res) {
    if (!row || (res && typeof res === 'object' && res.silent)) return;
    const bub = row.querySelector('.ia-bubble');
    if (!bub) return;
    const follow = stickBottom;
    let ok = true, detail = '';
    if (res === false) {
      ok = false;
      detail = 'That operation could not be applied here.';
    } else if (res && typeof res === 'object') {
      ok = res.ok !== false;
      detail = String(res.detail || '');
    } else if (typeof res === 'string') {
      detail = res;
    }
    const text = ok ? (detail || 'Done.') : (detail || 'That operation could not be applied here.');
    bub.appendChild(el('div', { class: 'ia-status ' + (ok ? 'ok' : 'warn') }, (ok ? '✓ ' : '✗ ') + text));
    if (follow) scrollDown(true);
  }

  function think(text) {
    busy = true;
    sendBtn.disabled = true;
    const dots = typing();
    setTimeout(() => {
      dots.remove();
      let answer;
      try { answer = answerQuestion(text, withBridge(getCtx())); }
      catch (e) { answer = 'Something went wrong while composing that answer: ' + String(e?.message || e); }
      const row = bubble('bot', answer.text || answer);
      if (answer.chips) chips(answer.chips);
      if (answer.act) {
        try {
          const res = answer.act(withBridge(getCtx()));
          appendActionStatus(row, res);
        } catch (e) {
          appendActionStatus(row, { ok: false, detail: 'The action failed: ' + String(e?.message || e) });
        }
      }
      busy = false;
      sendBtn.disabled = !input.value.trim();
      scrollDown();          // the chips may have changed the height of the list
      input.focus();
    }, 320);
  }

  return {
    /* open() = the launcher entry point: no facility focus (a focus left over
       from a previous control room must never leak into the next question) */
    open: () => { focusId = null; openPanel(); },
    close: closePanel, toggle: togglePanel, isOpen: () => open,
    focus: (id) => { focusId = id || null; },
    openWithFacility: (id) => { focusId = id || null; openPanel(); },
    ask: (t) => { openPanel(); bubble('user', t); think(t); },
    clear: clearChat,
  };
}

function injectStyles() {
  if (document.getElementById('ia-style')) return;
  const st = document.createElement('style');
  st.id = 'ia-style';
  st.textContent = `
.ia-root{position:fixed;top:0;right:0;width:420px;max-width:94vw;height:100%;background:#081119;border-left:1px solid rgba(70,169,255,.28);box-shadow:-22px 0 60px rgba(0,0,0,.6);z-index:4000;display:flex;flex-direction:column;font-family:"Segoe UI",system-ui,sans-serif;color:#dfe9f0;opacity:0;pointer-events:none}
/* The drawer itself never animates its position or opacity: on pages that
   keep the CPU busy (the TwinOps v2 scene renders every frame) the browser
   can freeze a transition for seconds, which used to leave the drawer
   parked outside the viewport or invisible. Only a decorative edge glow
   animates — a frozen one still looks right. */
.ia-root.open{opacity:1;pointer-events:auto}
.ia-root::after{content:"";position:absolute;inset:0;pointer-events:none;border-left:1px solid rgba(70,169,255,.75);opacity:0}
.ia-root.open::after{animation:ia-edge .45s ease-out}
@keyframes ia-edge{from{opacity:1}to{opacity:0}}
.ia-head{display:flex;align-items:center;gap:11px;padding:13px 15px;border-bottom:1px solid rgba(255,255,255,.08);background:linear-gradient(180deg,#0e1c29,#0a141d);flex:none}
.ia-avatar{width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;flex:none;position:relative}
.ia-avatar-bot{background:linear-gradient(135deg,#46a9ff,#36e2c2);color:#04121b;box-shadow:0 0 14px rgba(70,169,255,.35)}
.ia-avatar-user{background:#1b3346;color:#9fd8ef;border:1px solid rgba(70,169,255,.35)}
.ia-presence{position:absolute;right:-1px;bottom:-1px;width:10px;height:10px;border-radius:50%;background:#3ce58b;border:2px solid #0b1620}
.ia-title{flex:1;min-width:0}
.ia-name{font-weight:700;font-size:13.5px;letter-spacing:.2px}
.ia-sub{display:flex;align-items:center;gap:5px;font-size:10px;color:#7f97a6;margin-top:2px}
.ia-dot{width:6px;height:6px;border-radius:50%;background:#3ce58b;box-shadow:0 0 6px #3ce58b}
.ia-icon{cursor:pointer;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:#8fa8b8;border-radius:8px;width:28px;height:28px;font-size:13px;line-height:1;display:flex;align-items:center;justify-content:center;transition:background .15s,color .15s}
.ia-icon:hover{background:rgba(70,169,255,.18);color:#d7efff}
.ia-msgs{flex:1;overflow-y:auto;padding:16px 14px 8px;display:flex;flex-direction:column;gap:14px;background:radial-gradient(circle at 18% 0%,rgba(70,169,255,.08),transparent 45%),radial-gradient(circle at 85% 100%,rgba(54,226,194,.06),transparent 40%)}
.ia-msgs::-webkit-scrollbar{width:8px}
.ia-msgs::-webkit-scrollbar-thumb{background:#1d3345;border-radius:4px}
.ia-msgs::-webkit-scrollbar-track{background:transparent}
.ia-row{display:flex;gap:9px;align-items:flex-start;max-width:100%}
.ia-row.user{flex-direction:row-reverse}
.ia-body{min-width:0;max-width:82%;display:flex;flex-direction:column;gap:4px}
.ia-row.user .ia-body{align-items:flex-end}
.ia-meta{display:flex;align-items:baseline;gap:7px;font-size:9.5px;color:#6f8798;padding:0 3px}
.ia-row.user .ia-meta{flex-direction:row-reverse}
.ia-who{font-weight:700;color:#8fa8b8;letter-spacing:.3px}
.ia-time{font-variant-numeric:tabular-nums}
.ia-bubble{padding:10px 13px;border-radius:14px;font-size:12.5px;line-height:1.6;word-wrap:break-word;overflow-wrap:anywhere}
.ia-row.bot .ia-bubble{background:#101f2b;border:1px solid rgba(255,255,255,.09);border-top-left-radius:4px;box-shadow:0 4px 14px rgba(0,0,0,.22)}
.ia-row.user .ia-bubble{background:linear-gradient(135deg,#12455f,#0f3349);border:1px solid rgba(70,169,255,.42);border-top-right-radius:4px;box-shadow:0 4px 14px rgba(0,0,0,.25)}
.ia-p{margin:0}
.ia-gap{height:6px}
.ia-list{margin:3px 0;padding-left:17px}
.ia-list li{margin:2px 0}
.ia-bubble b{color:#eaf6ff;font-weight:700}
.ia-bubble code{background:rgba(70,169,255,.15);border:1px solid rgba(70,169,255,.25);border-radius:4px;padding:1px 5px;font-family:Consolas,monospace;font-size:11.5px;color:#bfe3f7}
.ia-status{margin-top:7px;padding-top:6px;border-top:1px dashed rgba(255,255,255,.12);font-size:11px;line-height:1.45;color:#8fa8b8}
.ia-status.ok{color:#6fe3a8}
.ia-status.warn{color:#ffb547}
.ia-typing{display:flex;align-items:center;gap:5px;padding:13px 15px}
.ia-typing i{width:6px;height:6px;border-radius:50%;background:#6fb6d8;display:block;animation:ia-bounce 1.15s infinite ease-in-out}
.ia-typing i:nth-child(2){animation-delay:.16s}
.ia-typing i:nth-child(3){animation-delay:.32s}
@keyframes ia-bounce{0%,60%,100%{transform:translateY(0);opacity:.45}30%{transform:translateY(-5px);opacity:1}}
.ia-jump{position:absolute;right:18px;bottom:132px;width:30px;height:30px;border-radius:50%;background:#12242f;border:1px solid rgba(70,169,255,.4);color:#9fd8ef;cursor:pointer;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s}
.ia-root.show-jump .ia-jump{opacity:1;pointer-events:auto}
.ia-jump:hover{background:#17384a;transform:translateY(-2px)}
.ia-chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 14px 4px;flex:none}
.ia-chip{cursor:pointer;background:#101f2b;color:#9fd8ef;border:1px solid rgba(70,169,255,.32);border-radius:15px;padding:5px 12px;font-size:11px;font-family:inherit;transition:background .15s,border-color .15s}
.ia-chip:hover{background:#17384a;border-color:rgba(70,169,255,.6);color:#e2f4ff}
.ia-composer{padding:10px 14px 12px;border-top:1px solid rgba(255,255,255,.08);background:#0b1620;flex:none}
.ia-inputrow{display:flex;align-items:flex-end;gap:8px;background:#0f1d28;border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:6px 6px 6px 12px;transition:border-color .15s,box-shadow .15s}
.ia-inputrow:focus-within{border-color:rgba(70,169,255,.55);box-shadow:0 0 0 3px rgba(70,169,255,.1)}
.ia-field{flex:1;background:none;border:none;outline:none;color:#dfe9f0;font-size:13px;font-family:inherit;resize:none;max-height:140px;line-height:1.5;padding:4px 0}
.ia-field::placeholder{color:#5f7688}
.ia-send{cursor:pointer;width:34px;height:34px;border-radius:9px;border:1px solid rgba(70,169,255,.45);background:#12455f;color:#bfe3f7;font-size:14px;display:flex;align-items:center;justify-content:center;transition:background .15s,opacity .15s}
.ia-send:hover:not(:disabled){background:#16587a}
.ia-send:disabled{opacity:.35;cursor:default}
.ia-hint{font-size:9.5px;color:#5f7688;margin-top:6px;padding-left:2px}
@media (max-width:520px){.ia-root{width:100vw}.ia-body{max-width:86%}}
`;
  document.head.appendChild(st);
}

/* ============================================================
   Intent engine
   ============================================================ */
export function answerQuestion(text, ctx) {
  const t = String(text || '').trim();
  const tl = t.toLowerCase();
  const fid = facilityIdFromText(tl) || ctx.facilityId || null;
  const live = liveFacility(ctx, fid);

  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(t)) {
    return { text: 'Command desk at your service. I can report live telemetry from any twin, explain sensors and thresholds, diagnose alarms, run procedures (restart a pump, clear a jam, close the freezer door, cite overstays, fix all warnings) and navigate the platform. What do you need?', chips: ['Site status', 'Why is an alarm ringing?', 'Fix all warnings', 'What is TwinOps v2?'] };
  }
  if (/(what|things) can you (do|help)|help me|capabilities/i.test(t)) {
    return { text: 'I can:\n• Report LIVE status and telemetry for any of the five twins (level, SoC, belt speed, zone temperatures, occupancy…)\n• Diagnose alarms — what is active, why, and how to clear it\n• Run procedures: restart the booster pump, clear a line jam, empty a bin, close the freezer door, cite overstays, fix all warnings at once\n• Explain concepts: MPPT, turbidity, dampers, overstays, irradiance, excess-load shedding\n• Open any facility on the platform and answer questions about the launcher, storage, builds, shortcuts and troubleshooting.', chips: ['Status of the water twin', 'What is the battery SoC?', 'Fix all warnings', 'Open the cold storage'] };
  }
  if (/site status|overall status|everything (ok|nominal)|how.*(site|everything|all.*(twins|districts))/i.test(t)) {
    return { text: siteStatus(ctx), chips: ['Fix all warnings', 'Why is an alarm ringing?'] };
  }
  if (/status|state|how is|report/i.test(t) && fid) {
    return { text: facilityStatus(ctx, fid), chips: [`Why is the ${fid} alarm ringing?`, `Open the ${fid} twin`, 'Site status'] };
  }
  if (/(why|what).*(alarm|alert|warning)|alarm.*(ring|active|on)/i.test(t)) {
    return { text: alarmReport(ctx), chips: ['Fix all warnings', 'Site status'] };
  }
  if (/fix all|resolve all|clear all (warnings|alarms|incidents|faults)|fix everything/i.test(t)) {
    const scope = ctx.game?.twinLink
      ? 'the whole site'
      : (ctx.current ? (FACILITY_KB[ctx.current.id]?.name || 'the open twin') : null);
    if (!scope) {
      return {
        text: 'No twin is running on this page, so there is nothing to fix yet. Open a facility (or TwinOps v2, where all five run at once) and ask me again — I will resolve everything at once.',
        chips: ['Open the water twin', 'What is TwinOps v2?'],
      };
    }
    return {
      text: `Running the fix-all procedure on ${scope}.`,
      act: (c) => {
        const res = c.fixAll?.();
        if (!res) return { ok: false, detail: 'That could not be applied from here.' };
        const n = res.applied ?? 0;
        return {
          ok: true,
          detail: n > 0
            ? `${n} remediation${n === 1 ? '' : 's'} applied — faults restored, alarms re-evaluated.`
            : 'Nothing needed fixing — everything is already inside its operating band.',
        };
      },
      chips: ['Site status', 'Why is an alarm ringing?'],
    };
  }
  // sensor explanation + live value
  const sensor = findSensor(tl, ctx, fid);
  if (sensor && /(what|how|value|reading|explain|tell me about|current)/i.test(t)) {
    return { text: sensorAnswer(ctx, fid, sensor), chips: [`Status of the ${fid} twin`, 'Site status'] };
  }
  // procedures from the KB
  if (fid) {
    for (const p of (FACILITY_KB[fid].procedures || [])) {
      if (p.q.test(t)) {
        const name = FACILITY_KB[fid].name;
        if (!live) {
          return {
            text: `${p.label} is something I can do on the ${name}${p.note ? ' — ' + p.note : ''}. It is not running on this page right now, so open it (or TwinOps v2, where all five twins run at once) and ask me again and I will run it.`,
            chips: [`Open the ${fid} twin`, 'Site status'],
          };
        }
        return {
          text: `${p.label} — ${p.note || `on the ${name}`}`,
          act: (c) => {
            const ok = p.act(c);
            return ok === false
              ? { ok: false, detail: `The ${name} refused that command.` }
              : { ok: true, detail: `Applied on the ${name}.` };
          },
          chips: [`Status of the ${fid} twin`, 'Site status'],
        };
      }
    }
  }
  if (/fix.*(pump|water)/i.test(t) && (fid === 'water' || /water/.test(tl))) {
    if (!live) {
      return {
        text: 'I can restart the booster pump on the Smart Water Tank, but it is not running on this page right now. Open it (or TwinOps v2) and ask me again.',
        chips: ['Open the water twin', 'Site status'],
      };
    }
    return {
      text: 'Restarting the booster pump — the 2.2 s soft-start sequence runs once the motor is healthy.',
      act: (c) => {
        const ok = c.twinCall('water', 'restartPump');
        return ok === false
          ? { ok: false, detail: 'The pump did not accept the restart — a latched motor fault has to be cleared first.' }
          : { ok: true, detail: 'Restart sequence started on the Smart Water Tank.' };
      },
      chips: ['Status of the water twin'],
    };
  }
  if (/open|show|go to|navigate/ .test(tl)) {
    for (const id of ['water', 'solar', 'conveyor', 'cold', 'parking']) {
      if (tl.includes(id) || (id === 'cold' && /cold/.test(tl)) || (id === 'water' && /tank/.test(tl))) {
        return { text: `Opening ${FACILITY_KB[id].name} on the platform.`, act: (c) => (c.openFacility(id) ? { ok: true, silent: true } : { ok: false, detail: 'That facility could not be opened from here.' }) };
      }
    }
    if (/launcher|main menu|home/.test(tl)) return { text: 'Returning to the main menu.', act: (c) => (c.openFacility(null) ? { ok: true, silent: true } : { ok: false, detail: 'The launcher could not be reached.' }) };
  }
  for (const k of SYSTEM_KB) if (k.q.test(t)) {
    if (k.act) return { text: k.t, act: (c) => k.act(c) };
    return { text: k.t };
  }
  if (fid) {
    const kb = FACILITY_KB[fid];
    if (/what is|tell me about|describe|explain/.test(tl) || t.length < 25) {
      return { text: `${kb.name} (${kb.code}): ${kb.summary}\nAsk me for its live status, any sensor reading, its thresholds, or a procedure — for example "restart the pump", "clear the jam", "close the door", "cite overstays".`, chips: [`Status of the ${fid} twin`, 'Site status'] };
    }
  }
  if (/who are you|what are you/i.test(t)) {
    const k = SYSTEM_KB.find(x => x.q.test('who are you'));
    return { text: k.t };
  }
  const sys = SYSTEM_KB.find(x => x.q.test(tl));
  if (sys) return { text: sys.t };

  return { text: `I did not find that in my knowledge base. I am strongest on:\n• Live status and telemetry of the five twins (water, solar, conveyor, cold, parking)\n• Alarms — what is active, why, and how to clear it\n• Procedures and operations (restarts, fills, jams, doors, citations, fix-all)\n• The platform itself — storage, builds, tests, shortcuts, TwinOps v2\n${ctx.facilityId ? `You are asking about ${FACILITY_KB[ctx.facilityId]?.name || ctx.facilityId} right now.` : 'Name a twin (for example "status of the cold storage") and I will pull its live data.'}`, chips: ['Site status', 'What can you do?', 'What is TwinOps v2?'] };
}

/* ---------- live data helpers ---------- */
function liveFacility(ctx, fid) {
  if (!fid) return null;
  // TwinOps v2 dashboard: all five twins run headless — richest source
  const game = ctx.game;
  if (game?.twinLink?.twins?.[fid]) {
    const inst = game.twinLink.twins[fid];
    const ad = game.twinLink.engines[fid];
    return { inst, ad, tel: ad?.telemetry?.() || null, live: true, where: 'TwinOps v2' };
  }
  // a facility control room or an add-on dashboard: the twin bound to this page
  const cur = ctx.current;
  if (cur && cur.id === fid && typeof cur.sensorValue === 'function') {
    return { inst: cur, ad: ctx.adapter || null, tel: null, live: true, where: 'the open control room' };
  }
  return null;
}

function facilityStatus(ctx, fid) {
  return statusLine(liveFacility(ctx, fid), fid);
}

function statusLine(lf, fid) {
  if (!lf) {
    const kb = FACILITY_KB[fid];
    return `${kb.name} is not running right now on this page. Its saved configuration is intact — open the twin (or TwinOps v2, where all five run at once) and ask me again for live figures.`;
  }
  const tel = lf.tel;
  if (tel) {
    const rows = tel.rows.slice(0, 4).map(r => `${r.label}: ${fmtV(r.value, r.digits ?? 1)}${r.unit || ''}`).join(' · ');
    return `${facilityMetaName(fid)} is ${tel.status === 'ok' ? 'NOMINAL' : tel.status === 'warn' ? 'IN WARNING' : 'CRITICAL'} — ${tel.primary.label} ${fmtV(tel.primary.value, tel.primary.digits ?? 1)}${tel.primary.unit || ''}. ${rows}.`;
  }
  const inst = lf.inst;
  const vals = inst.sensorDefs.slice(0, 4).map(d => `${d.name}: ${safeV(inst, d.id)}${d.unit ? ' ' + d.unit : ''}`).join(' · ');
  return `${facilityMetaName(fid)} is ${inst.getRunState()} — ${vals}.`;
}

function safeV(inst, id) { try { const v = inst.sensorValue(id); return v === null ? '—' : v; } catch { return '—'; } }
function facilityMetaName(id) { return (FACILITY_KB[id] || {}).name || id; }
/* the short district label used in the site overview — "Smart Water Tank"
   and "Smart Parking Lot" both start with "Smart", which made every row of
   the site status read the same */
function facilityShort(id) { return (FACILITY_KB[id] || {}).short || facilityMetaName(id); }

function siteStatus(ctx) {
  const game = ctx.game;
  if (game?.twinLink) {
    const parts = [];
    let bad = 0;
    for (const f of (FACILITY_KB_ORDER)) {
      const tel = game.twinLink.engines[f]?.telemetry?.();
      if (!tel) continue;
      if (tel.status !== 'ok') bad++;
      parts.push(`${facilityShort(f)} ${tel.status === 'ok' ? '✓' : tel.status === 'warn' ? '⚠ ' + fmtV(tel.primary.value, tel.primary.digits ?? 1) + tel.primary.unit : '✗ ' + fmtV(tel.primary.value, tel.primary.digits ?? 1) + tel.primary.unit}`);
    }
    return `Site status — ${parts.join(' · ')}.${bad ? ` ${bad} district(s) need attention — say "fix all warnings" and I will resolve everything at once.` : ' All districts nominal.'}`;
  }
  const cur = ctx.current;
  if (cur?.id) return `TwinOps v2 is not running on this page, so only ${facilityMetaName(cur.id)} is live. Its state: ${cur.getRunState()} at ${clockStr(cur.simTime)}. Ask me "status of the water twin" style questions about it, or open TwinOps v2 for the whole site at once.`;
  return 'No twin is running on this page right now. Open a facility from the launcher, or TwinOps v2 — there all five run at once and I can report the entire site live.';
}

function alarmReport(ctx) {
  const game = ctx.game;
  if (game?.twinLink) {
    const lines = [];
    for (const f of FACILITY_KB_ORDER) {
      const inst = game.twinLink.twins[f];
      const acts = [...(inst?.activeAlarms?.values() || [])].filter(a => !a.ack);
      for (const a of acts) lines.push(`${facilityShort(f)}: ${a.title} — ${a.message || ''} ${SUGGEST(f, inst)}`);
    }
    return lines.length ? `Active alarms:\n${lines.join('\n')}\nSay "fix all warnings" and I will resolve everything at once.` : 'No active alarms on any twin — the whole site is inside its operating bands.';
  }
  const cur = ctx.current;
  if (cur) {
    const acts = [...(cur.activeAlarms?.values() || [])].filter(a => !a.ack);
    return acts.length ? `Active alarms on ${facilityMetaName(cur.id)}:\n${acts.map(a => `• ${a.title} — ${a.message || ''} ${SUGGEST(cur.id, cur)}`).join('\n')}` : `No active alarms on ${facilityMetaName(cur.id)}.`;
  }
  return 'No twin is running on this page. Open a facility or TwinOps v2 and ask again.';
}

function SUGGEST(fid, inst) {
  const kb = FACILITY_KB[fid];
  if (!kb) return '';
  for (const p of (kb.procedures || [])) if (p.q.test(inst.lastAlarmText || '')) return p.label + '?';
  for (const [k, v] of Object.entries(kb.faults || {})) {
    try { if (k.split('.').reduce((o, s) => o?.[s], inst) === true) return v; } catch { /* ignore */ }
  }
  if (fid === 'water' && inst?.pump?.failed) return 'Motor failure latched — clear the fault, then restart the pump.';
  if (fid === 'cold' && inst?.faults?.compressor) return 'Compressor tripped — restart the plant.';
  if (fid === 'conveyor' && inst?.jamActive) return 'Line jammed — clear it at the diverter.';
  if (fid === 'solar' && inst?.config?.controller?.failure) return 'Controller faulted — restore it.';
  return '';
}

function findSensor(tl, ctx, fid) {
  const target = fid || facilityIdFromText(tl);
  if (!target) return null;
  const kb = FACILITY_KB[target];
  if (!kb) return null;
  for (const [sid, desc] of Object.entries(kb.sensors)) {
    const bare = sid.split('-')[0];
    if (tl.includes(sid.toLowerCase()) || (tl.includes(bare) && bare.length > 4)) return { id: sid, desc, kb };
  }
  return null;
}

function sensorAnswer(ctx, fid, sensor) {
  const lf = liveFacility(ctx, fid);
  const desc = sensor.desc;
  if (!lf) return `${sensor.id} — ${desc} (on ${facilityMetaName(fid)}). The twin is not running on this page, so I cannot give you the live value — open it or TwinOps v2 and ask again.`;
  const inst = lf.inst;
  let v = null, st = 'unknown';
  try { v = inst.sensorValue(sensor.id); st = inst.sensorStatus(sensor.id); } catch { /* ignore */ }
  const def = inst.sensorDefs.find(d => d.id === sensor.id);
  return `${sensor.id} on ${facilityMetaName(fid)} — ${desc}\nLive reading: ${v === null ? '—' : v}${def?.unit ? ' ' + def.unit : ''} · status ${st.toUpperCase()} · band ${def?.alarmLow ?? '?'}…${def?.alarmHigh ?? '?'}.`;
}

/* The fix-all report now lives in the intent engine — it describes the
   action, and the action's real outcome is appended to the bubble as a
   status line (so the assistant never claims a fix it did not apply). */

function clockStr(simTime) {
  const h = Math.floor(simTime / 3600) % 24, m = Math.floor((simTime % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const FACILITY_KB_ORDER = ['water', 'solar', 'conveyor', 'cold', 'parking'];
function fmtV(v, d = 1) {
  if (typeof v === 'string') return v;
  if (!Number.isFinite(+v)) return '—';
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US');
  return (+v).toFixed(d);
}
