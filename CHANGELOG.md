# Changelog

## Release Notes - Version 2.5.1 (Water Tank Presentation + Release Integrity)

_Release date: 2026-12-09_

### New Features
- **Smart Water Tank presentation pass** (`web/js/infrastructures/water.js`):
  animated process water on the mains riser (scrolling surface texture plus
  travelling flow beads), machine motion for the pump and valve actuators, a
  machine-audio layer with spatial mix and per-machine bubbles, spoken alarm
  phrases, live suction-availability reporting, and a consolidated
  `evaluateAlarms()` / `refreshLive()` path so reflected state and alarms come
  from one place.

### Fixed
- **Restored `web/js/core/base.js`.** The previous 2.5.1 build staged an older
  copy of the platform shell, which silently removed working behaviour: the
  AI Assistant button in every facility top bar, first-person and scenario
  wiring, the legacy-configuration null pruning from 2.3.2, and the TwinOps
  live bridge (`_publishTwinBus` / `_applyTwinCommand`). The shipping shell is
  the 2.5.0 implementation again, verified together with the new water twin.
- **Version 2.5.1 is now listed everywhere user-facing**: the About page
  (Version 2.5.1 · Build 2026.12.09), the Platform Settings modal, the launcher
  footer, and both executables' file properties (AssemblyVersion 2.5.1.0).

### Verification
- `node tools/test-twinhost.mjs` — 5/5 headless twins built and ticked with
  zero errors against the restored shell.
- `node tools/test-assistant-ui.mjs` — 30/30 checks, including a real operation
  moving the tank level in a control room and the TwinOps v2 drawer.

## Release Notes - Version 2.5.0 (AI Operations Assistant)

_Release date: 2026-12-08_

### New Features
- **AI Operations Assistant** — an offline chatbot agent built into the platform
  (`web/js/core/assistant.js`) that knows each infrastructure and the entire
  launcher/system. It runs fully offline (no cloud APIs): a curated knowledge
  base of every twin's model, sensors, thresholds, faults and procedures, plus
  **live data injection** from the running twins and the ability to **execute
  operations** on command.
- **Available everywhere**: an **AI Assistant** button in the launcher header, an
  assistant button in every facility control room's top bar (context-focused to
  that twin), and an **AI** button on the TwinOps v2 command bar (context = the
  selected district, with all five twins live).
- **What it can do**:
  - Report live telemetry for any twin (level, SoC, belt speed, zone
    temperatures, occupancy, sensor readings with alarm bands).
  - Diagnose alarms — what is active, why, and the procedure to clear it.
  - Execute operations: restart the booster pump, clear a line jam, empty bins,
    close the freezer door, cite overstays, emergency fills, shed circuits,
    fix all warnings at once, open any facility on the platform.
  - Answer platform questions: TwinOps v2 features, the twin↔simulator sync
    architecture, storage locations, export/import, build/packaging, test
    suites, keyboard shortcuts, troubleshooting, credits.
- Intent engine with suggestion chips, thinking state and graceful fallbacks.

### Fixed
- TwinOps v2 now registers itself as `window.__TWINOPS_V2__` in the embedded
  launcher too (previously only the standalone entry did), so the assistant and
  future integrations can reach the live dashboard context.
- **The AI Operations Assistant now really operates the plant instead of
  claiming to.** The command vocabulary lives in one shared place
  (`web/js/core/twin-adapters.js`), so a control room, an add-on dashboard and
  TwinOps v2 all execute the same command semantics (emergency fill, door
  open/close, gate open/close, jam clear, bin empty, load switching, …).
  - Operations asked for in a **facility control room** now change the twin
    (e.g. "fill the tank" moves the level from 65 % to 90 %); before, the
    assistant replied "done" while the level stayed untouched.
  - Every executed operation appends its **real outcome** to the answer bubble
    (`✓ Applied on the Smart Water Tank.` / `✗ …`), and the assistant no longer
    claims success when the twin is not running on the page.
  - **Fix all warnings** runs the twin's own remediation plan once (the old
    helper executed it a second time and reported a fix it had not applied).
  - `twin-call` intents now invoke the whitelisted twin method directly instead
    of sending a command no adapter understood (they silently did nothing on
    TwinOps v2).
- **The chat drawer behaves like a real chat interface.**
  - The conversation stays pinned to the **newest message** (the smooth scroll
    was cancelled by Chrome whenever the reply grew the list, leaving the
    answer off-screen) and it no longer yanks the view away from a message the
    operator is reading.
  - The **jump-to-latest** button now works and appears when the operator
    scrolls back.
  - **Esc closes the drawer**, the trigger button regains focus on close, and
    the drawer is exposed as an accessible dialog (ARIA labels, live log).
  - The drawer no longer animates its own position or opacity: on pages that
    keep the CPU busy (the TwinOps v2 scene renders every frame) the browser
    could freeze the slide-in for seconds, leaving the panel parked outside
    the viewport — clicking **AI** appeared to do nothing.
  - Leaving a facility clears the focused twin, so the launcher no longer
    answers questions about the control room you just closed.
- **The assistant is reachable from the add-on dashboards** (PARKFLOW,
  AQUAFLOW, SORTFLOW, FROSTCORE, SOLARIS): an **✦ AI** button in the dashboard
  header, and the assistant reads that dashboard's live twin.
- The site overview now labels the districts correctly (**Water · Solar ·
  Conveyor · Cold · Parking**) — every row used to read "Smart", because both
  the water tank and the parking lot start with "Smart".

### Verification
- `node tools/test-assistant-ui.mjs` — 30/30 checks: chat shell, formatting,
  typing indicator, suggestion chips, auto-scroll, jump-to-latest, Esc-to-close,
  a real operation moving the tank level in a control room, honest success and
  failure reporting, fix-all, the focus reset, the add-on dashboard context and
  the TwinOps v2 drawer/answer path — zero console errors.
- Live probe: site status across all five twins, per-twin telemetry, sensor
  readings with alarm bands, active-alarm diagnosis, and fix-all — all answered
  from live twin data with zero console/page errors.
- **Version 2.5.0 is now listed everywhere user-facing**: the About page
  (Version 2.5.0 · Build 2026.12.08), the Platform Settings modal, the launcher
  footer, and both executables' file properties (AssemblyVersion 2.5.0.0).

## Release Notes - Version 2.4.2 (Always-On Solar Generation + Solar Fix-All)

_Release date: 2026-12-07_

### New Features
- **Solar panels always generate electricity unless turned off.** The Solar &
  Battery twin gains a new default irradiance source, **"Always on"**: the array
  produces its rated output around the clock (weather still modulates it, and
  the day/night sky remains visual only). Switching the array off through the
  twin's own controls stops generation completely. The Irradiance Source
  selector now offers Always on / Sun curve / Manual, configurations saved with
  the old sun-curve default migrate automatically (an explicit user choice is
  respected), and the twin's key light and sky still follow the clock.
- **Fix All Warnings on the Solar & Battery twin.** A new twin method restores
  every faulted system at once — charge controller, inverter, battery failure
  and overheat, the array enable state — clears heavy weather derating, sheds
  non-essential circuits when the bus is overloaded, then re-evaluates alarms
  and persists. The button appears in the Solar control room's Operations
  header, as a command in the TwinOps v2 Solar district panel, and the v2
  dashboard's ⚠ FIX ALL WARNINGS now uses it for the solar district.

### Changed
- **Version 2.4.2** is now listed everywhere user-facing: the About page
  (Version 2.4.2 · Build 2026.12.07), the Platform Settings modal, the launcher
  footer, and both executables' file properties (AssemblyVersion 2.4.2).
- The About page description now mentions the TWIN OPS v2 live operations
  dashboard.

### Fixed
- `test-twinhost.mjs` / `test-infra-sweep.mjs` browser resolution (hardcoded
  Chrome path) and the twinhost gate's global check for the v2 entry page.

### Verification
- Focused probe: at 02:00 sim time the array generates 5,532 W; switching the
  array off drops output to exactly 0 W; injecting controller/inverter/battery
  faults plus heavy cloud raises four alarms — Fix All Warnings restores all of
  them (cloud cleared to 8%, faults cleared, alarms re-evaluated).
- Suites: twinhost gate 5/5 · twv2 25/25 · infra sweep 215 steps / 0 errors /
  zero console-page errors.

## Release Notes - Version 2.4.1 (Fix-All-Warnings)

_Release date: 2026-12-06_

### New Features
- **⚠ FIX ALL WARNINGS** in TwinOps v2: one command resolves every active warning
  across all five districts at once. The top command bar shows a live count of
  districts needing attention, and the incidents feed gains a ⚡ RESOLVE ALL
  action. Each district's remediation comes from its twin's own APIs:
  - Water: pump restart, emergency reservoir fill, auto-fill restore
  - Solar: controller restore, shed non-essential circuits when the battery
    reserve is critical
  - Conveyor: jam clear, bin resets, drive motor start
  - Cold: plant restart, door close, deep-freeze target
  - Parking: overstay citations
  Applied commands are persisted to the twins' configuration store and broadcast
  live to co-open simulator windows, exactly like individual panel commands.
  When nothing needs attention the button reads ALL NOMINAL and is inert.

### Verification
- `tools/test-twv2.mjs` extended to 25 assertions — including
  `multipleWarningsRaised`, `fixAllClearsWarnings` (a pump failure, a line jam
  and a controller fault raised across three districts are all cleared by one
  fix-all command) and `incidentsClearedByFixAll`. All suites green.

## Release Notes - Version 2.4.0 (TwinOps v2 — Live Operations Dashboard)

_Release date: 2026-12-06_

### New Features
- **TwinOps v2** — the TWIN OPS experience is completely redesigned as a live 3D
  **operations dashboard** of all the infrastructures on one map, functioning
  together as one site, with a strategy-game feel:
  - All five districts on a single command map with glowing status rings,
    beacons, name boards, connection spines (power + water mains) and the
    central command post; RTS camera (drag-rotate, right-drag pan, wheel zoom).
  - The districts are the **real digital-twin applications** running headless —
    exact models, engines and saved configurations from the Simulator. The map
    *is* the twins.
  - **District command panel**: click a district for live KPIs from its twin and
    strategy-phrased commands (emergency fill, pump restart, shed/restore
    circuits, clear jam, empty bins, close door, restart plant, cite
    overstays…) — every command drives the twin's own API.
  - **OPEN CONTROL ROOM ON THE SIMULATOR** per district: embedded → the platform
    swaps to that control room; standalone `TwinOps.exe` → launches
    `IndustrialDigitalTwinSimulator.exe --open=<facility>` beside the dashboard
    (both windows live-synced).
  - **Live incidents** as strategy objectives, raised from the twins' own alarm
    thresholds and event streams (the event ticker shows real twin log events),
    with countdowns, rewards and a command score.
  - **Site Health** composite (0–100) from all five districts, districts-nominal
    and active-incident counters, and time controls (pause / 1× / 2× / 4× / 8×).
- **Three.js from a CDN**: the standalone entry loads Three.js from jsdelivr
  with an automatic fallback to the vendored copy when offline, selected before
  any module loads.

### Changed
- The first-person walking game (v1) is retired and replaced by the v2
  dashboard; `twinops.js`/`world.js` removed, registry entry and the standalone
  shell rebranded to **TwinOps v2 — Operations Dashboard**.
- `tools/test-twv2.mjs` replaces the v1 game suites: 22 assertions covering the
  launcher card, dashboard mount, real twins on the map, selection + command
  flow, incident lifecycle, time controls, control-room opening, co-open live
  sync and the CDN loader.

## Release Notes - Version 2.3.3 (Solar Reception Inspector + Pointer Lock)

_Release date: 2026-11-27_

### Bug Fixes
- Fixed the **"Application Error — Cannot read properties of undefined (reading
  'enabled')"** when opening the **Reception Desk inspector in the Solar & Battery
  System**: the inspector looked up a `comms` circuit that was never present in the
  twin's load list, so `load.enabled` threw every time that object was selected.
  The missing **Control & Comms (essential, 150 W, 24 h)** circuit was added to the
  twin's load schema, legacy saved configurations are migrated to include it, and
  the inspector is guarded like its siblings.
- Fixed **uncaught `WrongDocumentError: Failed to execute 'requestPointerLock' on
  'Element': Target Element removed from DOM`** — modern Chrome's
  `requestPointerLock()` rejects asynchronously (a synchronous try/catch cannot
  see it), surfacing as an Application Error whenever a facility was closed or
  replaced while its first-person pointer-lock re-acquisition was pending.
  `FirstPersonControls.requestPointerLock()` now absorbs the rejection, and the
  game's controller switches to its drag-look fallback on rejection.

### Verification
- New comprehensive sweep `tools/test-infra-sweep.mjs`: mounts every facility
  control room, walks every tab (overview / simulation / 3D view / equipment /
  sensors / operations / spawning / visibility / alarms / analytics / settings),
  clicks every button, toggles every switch, drives every slider and select,
  advances each simulation, exercises the game-bridge commands against the running
  twin, then reloads and re-runs each facility — **215 steps across all five
  infrastructures, zero errors, zero console/page errors**.
- Regression: game suite 24/24 · controls 13/13 · twinhost gate 5/5.

## Release Notes - Version 2.3.2 (Stability)

_Release date: 2026-11-27_

### Bug Fixes
- Fixed the **"Application Error — Cannot read properties of undefined (reading
  'enabled')"** crash: legacy or partially written saved configurations could carry
  `null` values (e.g. `consumption: null`, `controller: null`) that `deepMerge`
  let override the schema defaults, crashing unguarded per-tick reads such as
  `this.config.consumption.enabled`. `loadConfig()` now deeply prunes null values
  from saved configurations before merging, so schema defaults always apply; the
  game-side config readers apply the same pruning.
- Fixed `ReferenceError: toast is not defined` in the **Smart Water Tank** twin
  (15 call sites — pump restarts, fault injection, gate operations) and the
  **Smart Parking Lot** twin (18 call sites — citations, barrier operations):
  both files used the platform `toast()` without destructuring it from `ui.js`.
  The game's repair and enforcement flows exposed these latent twin bugs as
  uncaught application errors.
- Twin commands from the game are now exception-isolated: an internal twin error
  can never surface as an uncaught "Application Error" — it is logged and the
  shift continues.

### Verification
- Hostile-config probe: a saved Cold Storage configuration with `consumption`,
  `humidity` and `defrost` set to `null` (plus `controller`/`load`/`battery` nulls
  for Solar) mounts, ticks and restores schema defaults cleanly.
- Full interaction sweep (all panels, switches, repairs, citations, door, fill,
  incidents, save) runs with zero uncaught errors. All suites green: game 24/24 ·
  controls 13/13 · twinhost gate 5/5.

## Release Notes - Version 2.3.1 (Performance + Live State Reflection)

_Release date: 2026-11-25_

### Improvements
- **Laptop-grade performance hardening** for TWIN OPS:
  - District visibility radius tightened (show < 70 m, hide > 82 m) with the linear
    fog wall matched to it — one district renders at a time.
  - Engine cadence retuned: near districts simulate at 30 Hz (staggered across
    frames), far culled districts at ~7.5 Hz with capped, sub-stepped catch-up.
  - Shadow map reduced to 1024² with a ±40 m player-following frustum.
  - Camera far plane tightened to 180 m; base pixel ratio capped at 1.25 with the
    adaptive scaler now reaching 0.6× (auto) and Performance / Balanced presets.
  - Interaction raycasting throttled to 30 Hz; collision push-out vectors hoisted
    (allocation-free per frame).
- **Live state reflection — game actions now mirror onto a running Digital Twin
  immediately**, not only through saved configuration:
  - Two new bridge commands in `base.js` (`_applyTwinCommand`): `twin-set` (writes a
    controlled live path such as `doors.target`, `pump.failed`, `jamActive`,
    `volumeL`, `config.*`) and `twin-call` (invokes a whitelisted twin method —
    `clearBin`, `acknowledgeAlarm`, `restartPump`…).
  - Each game adapter broadcasts the concrete live effects of a player action
    alongside the config patch: opening the walk-in freezer door in the game opens
    the door on the running Cold Storage twin; pump failures, line jams, bin
    resets, emergency top-ups, gate controls and citations mirror the same way.
  - **Replay on arrival**: if a twin control room opens after the player acted, the
    recent live-state commands are replayed the moment its channel comes online,
    so the twin's visible state always matches the game.

### Verification
- `tools/test-game.mjs` extended to 24 assertions — including `pumpFailureSyncsToTwin`
  and `doorSyncsToTwin` (a door opened in the game raises `doors.openFraction` on the
  running Cold Storage twin). All suites green with zero console/page errors.

## Release Notes - Version 2.3.0 (TWIN OPS: Field Engineer)

_Release date: 2026-11-24 · Applies to `IndustrialDigitalTwinSimulator.exe` and the new standalone `TwinOps.exe`_

---

## New Features

- Added **TWIN OPS: Field Engineer (OPS-07)** — a first-person operations game and
  sixth launcher application. The game runs on the **actual digital twins**: the five
  real facility applications are instantiated headless (`web/js/game/twinhost.js`)
  with their own `buildWorld()` models, layouts, lighting setup, saved configurations
  and `updateSimulation()` engines — nothing is re-modelled or re-simulated.
- Added the **in-game deployment menu** (the game's main menu, also reachable from
  the pause menu):
  - Choose an infrastructure — the engineer spawns at that district **and the same
    infrastructure opens automatically on the Digital Twin Simulator**:
    - Embedded (launcher) game → the platform swaps to that facility's control room.
    - Standalone `TwinOps.exe` → the shell launches
      `IndustrialDigitalTwinSimulator.exe --open=<facility>` beside the game window;
      both apps run side by side on the same config store and live bus.
  - *Full Site Command* card spawns at the central command post; *Resume Shift*
    returns to the saved position without opening a control room.
- Added **two-way live synchronisation** between the game and the program:
  - *Program → game:* each twin seeds from its saved configuration
    (`idt.<id>.config`); a co-open control room publishes live snapshots (sensors,
    alarms, run state) on the new `idt-twinbus` BroadcastChannel every 0.2 s.
  - *Game → program:* every panel change, repair or citation drives the twin's own
    public API (`persistSettings`, `restartPump`, `clearBin`, fault toggles…) and
    persists through the twin's own `saveConfig()`, so the simulator continues from
    the game-evolved state (tank level, battery SoC, control states, occupancy).
- Added **gameplay systems**:
  - Work orders derived from the twins' own alarm thresholds (low water, battery
    reserve, line jams, bin capacity, cold-chain excursions, overstays, yard
    capacity) with deadlines, escalation and rewards (XP / credits / levels).
  - Incident director injecting real fault states (booster pump failure, charge
    controller fault, diverter jam, compressor trip).
  - In-world field terminals per facility opening twin control panels (target level,
    auto-fill, load shed, cloud cover, belt speed, setpoints, dampers, arrival rate,
    overstay limits…), orange service hatches for repairs, direct interaction with
    real twin objects (walk-in freezer door, sort bins, enforcement booth).
  - Pause menu with shift report, sensitivity, site time scale and render quality.
- Added the **standalone game executable** `TwinOps.exe` (new `desktop-game/` shell
  project linking the simulator's proven WebView2 hosting, storage bridge, JSON
  reader and dialogs) with launcher `run.bat`, built by the new
  `tools/build-game.ps1` — the package now ships both executables side by side.
- Added the native `launch-simulator` shell action and `--open=<facility>` launch
  argument support; the platform launcher auto-opens the requested facility on start.
- Added launcher integration: new OPS-07 facility card with dedicated preview art.
- Added automated verification:
  - `tools/test-twinhost.mjs` — gate test: all five real twins build headless and
    tick with zero errors.
  - `tools/test-game.mjs` — 22 assertions: launcher card, game loop, persistent
    game→twin config round-trips, co-open live sync in both directions, deployment
    menu → twin control room.
  - `tools/test-game-controls.mjs` — 13 assertions: mouse look (yaw/pitch), key
    mapping, walking, exact ground rest, single-jump-then-settle with no bounce,
    wall collision, menu flow.

## Improvements

- **Performance** (the game renders five full twin worlds, ~2,600 meshes):
  - District visibility culling: districts beyond the linear-fog wall are hidden
    (their whole subtree skips draw and shadow passes) with a hysteresis band
    against boundary flicker.
  - Staggered engine ticking: near districts run their engines at full rate, far
    (hidden) districts on a staggered 15 Hz cadence with accumulated, sub-stepped
    time steps; all twin clocks stay coherent.
  - Tight, player-following shadow frustum (±46 m instead of ±90 m).
  - Shader/texture pre-warm (`renderer.compile`) during the loading overlay —
    removes first-appearance compile hitches during play.
  - Adaptive resolution scaler (0.7–1.0×) that holds the framerate on weak GPUs,
    plus an Auto / Performance / Balanced / High quality selector in the pause menu.
  - Removed per-frame allocations from the collision and interaction paths.
- The game ships its own purpose-built first-person controller
  (`TwinOpsControls`, `web/js/game/twinops.js`) with pointer-lock mouse look, an
  automatic drag-to-look fallback (VMs / RDP sessions where pointer lock fails),
  exact ground rest, sub-stepped movement and 4-direction collision push-out.
- Documentation: README gained a full TWIN OPS section (architecture, controls,
  deployment bridge, performance notes, verification commands).

## Bug Fixes

- Fixed **mouse look not working** in the game: the shared `FirstPersonControls`
  never assigns `activeLook`, so its look speed was permanently zero. The game now
  uses its own controller (the shared file is untouched, so the facilities'
  first-person mode is unchanged).
- Fixed the **constant jumping / sinking loop**: the shared controller's floor ray
  (origin eye + 0.35 m, reach 1.12 m) cannot detect a floor at standing eye height
  and its snap window never overlaps the detection zone. The game controller rests
  the eye exactly on the ground and only jumps from a fresh, grounded Space press
  (`e.repeat` guarded, no stored impulses).
- Fixed falling through the world at low frame rates by exact floor clamping and
  clamped controller time steps.
- Fixed the game's water twin not persisting its evolved level: the adapter now
  writes the live level into `initialLevel` (the key the twin's
  `applyRuntimeConfig()` consumes) before saving, so the simulator resumes from the
  game-evolved state.
- Fixed stale twin configs after game-side changes: runtime→config mutations now go
  through each twin's own `persistSettings()` where available.

## Known Issues

- On integrated GPUs the five full twin worlds benefit from the district culling
  and the *Performance* quality preset; SwiftShader (software WebGL) remains slow —
  this only affects automated headless testing, not desktop playback.
- The co-open live bus (`idt-twinbus`) requires two browser tabs in web dev mode;
  in the packaged desktop shell the game and a control room run one at a time, so
  live snapshots are unavailable there and the persistent config-store sync applies
  (changes land when the other side next opens).
- The platform-wide `FirstPersonControls` defects (`activeLook` never assigned;
  floor-ray reach) are deliberately left untouched to avoid changing the five
  facilities' verified first-person behaviour; only TWIN OPS is affected by the fix.

## Build Information

- Simulator: `dist\IndustrialDigitalTwinSimulator\IndustrialDigitalTwinSimulator.exe`
  (148.0 KB) · latest 2.5.1 SHA256
  `B882B04C68A81A520A6FA7E2DDCF070FE407EB8360B95BA1424760914BBC552D`
- Game: `dist\TwinOps\TwinOps.exe` (148 KB, ships beside the simulator executable) ·
  latest 2.5.1 SHA256
  `ED8A53DAE60B2788D0288C62EB9A105D9A96B06E8BA0640B6D44B2ADF26C42AB`
- Release archives: `IndustrialDigitalTwinSimulator.zip` SHA256
  `145F70B9406B37F390F0D8D6C53FDD93E118D3186B7B97A94124AC6E5D0A5FC4` ·
  `TwinOps.zip` SHA256
  `2887418E32785F1E2266619A60C73C0152FD88270904F2F0A622B9EE84F3DD3D`
- Storage/bridge self-test: 85 checks passed.
- Automated verification: twinhost gate 5/5 · game suite 26/26 · add-on sweep
  105/105 · assistant suite 30/30 · controls suite 13/13 · zero console/page
  errors across all runs.
  (2.3.1: game suite extended to 24/24 including live door and pump-failure
  reflection onto running twins.)
- Integration touchpoints for maintainers: `web/js/core/registry.js` (launcher
  entry), `web/js/core/previews.js` (card art), `web/js/core/base.js`
  (`_publishTwinBus` / `_applyTwinCommand` guarded live bridge),
  `web/js/main.js` (launch-argument auto-open), `desktop/MainForm.cs`
  (parameterised shell, `launch-simulator`, launch-args injection),
  `desktop/Program.cs` (`--open=` parsing).

## Files Added

```
web/js/game/twinhost.js        headless twin runner (faithful SceneView environment)
web/js/game/twinlink.js        twin adapters + config store + live bus
web/js/game/world.js           campus terrain, roads, district plots
web/js/game/twinops.js         game app, controller, HUD, missions, panels, menu
web/game.html                  standalone game entry page
desktop-game/TwinOps.csproj    game shell project (links shared shell sources)
desktop-game/Program.cs        game entry point
tools/build-game.ps1           standalone game packaging (builds both exes)
tools/test-twinhost.mjs        real-twin construction gate test
tools/test-game.mjs            full game + sync verification (22 checks)
tools/test-game-controls.mjs   controller verification (13 checks)
docs/twinops-campus.png        campus overview screenshot
docs/twinops-gameplay.png      ground-level gameplay screenshot
CHANGELOG.md                   this file
```

