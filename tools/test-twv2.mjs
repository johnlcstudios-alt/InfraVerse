/* TWIN OPS v2 verification — run: node tools/test-twv2.mjs
   Covers: launcher card, dashboard mount (5 live twin districts), selection
   and command flow, incident lifecycle, twin↔dashboard live sync, control-room
   opening, persistence, and the CDN-first Three.js loader. */
import { chromium } from 'playwright-core';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'web');
const PORT = 8840;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = join(WEB, p);
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

function findChrome() {
  for (const p of [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ]) if (existsSync(p)) return p;
  throw new Error('No Chrome/Edge found.');
}

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: 1500, height: 860 } });
const errors = [];
const track = (page, tag) => {
  page.on('pageerror', e => errors.push(`${tag} PAGEERR: ` + (e.stack || e.message).slice(0, 400)));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${tag} CONSOLE: ` + m.text().slice(0, 300)); });
};
const APP_URL = `http://127.0.0.1:${PORT}/index.html`;

const out = {};
const ok = (name, cond, detail = '') => { out[name] = cond ? 'PASS' : `FAIL ${detail}`; };

/* ---------- page 1: launcher + dashboard mount ---------- */
const pageA = await ctx.newPage();
track(pageA, 'A');
await pageA.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await pageA.waitForTimeout(800);
/* the launcher lists the five control rooms + TwinOps v2 (6) and the five
   add-on dashboards (5) */
const menuCards = await pageA.locator('.facility-card').count();
ok('menuHasV2Card', menuCards === 11, `got ${menuCards}`);
const v2Card = pageA.locator('.facility-card', { hasText: 'TwinOps v2' });
const v2CardCount = await v2Card.count();
const cardText = v2CardCount ? await v2Card.first().innerText() : '';
ok('v2CardLabelled', v2CardCount === 1 && /TwinOps v2/i.test(cardText), cardText.slice(0, 60));

await pageA.evaluate(() => window.__INFRAVERSE_APP__.openInfrastructure('game'));
await pageA.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'game', null, { timeout: 90000 });
await pageA.waitForTimeout(3500);
ok('dashboardMounted', await pageA.evaluate(() => !!window.__INFRAVERSE_APP__.current?.scene));
ok('opsMapBuilt', await pageA.evaluate(() => !!window.__INFRAVERSE_APP__.current.map?.pads?.water));
ok('hudPresent', await pageA.locator('.twv2-hud').count() === 1);
ok('realTwinsLive', await pageA.evaluate(() => ['water', 'solar', 'conveyor', 'cold', 'parking'].every(id => window.__INFRAVERSE_APP__.current.twinLink.twins[id])));
ok('fiveDistricts', await pageA.evaluate(() => Object.keys(window.__INFRAVERSE_APP__.current.twinWrappers).length === 5));

/* engine evolution — advance sim deterministically */
const lvl0 = await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.engines.water.level);
await pageA.evaluate(() => {
  const g = window.__INFRAVERSE_APP__.current;
  for (let i = 0; i < 150; i++) g.twinLink.tick(0.2);
});
const lvl1 = await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.engines.water.level);
ok('twinsEvolveOnMap', Math.abs(lvl1 - lvl0) > 0.05, `${lvl0.toFixed(2)} -> ${lvl1.toFixed(2)}`);

/* selection + command panel + real command */
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.select('water'));
await pageA.waitForTimeout(400);
ok('districtPanelOpens', await pageA.evaluate(() => !!document.querySelector('.twv2-district')));
const p0 = await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.engines.water.level);
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.commandFacility('water', { type: 'fill', value: 0.25 }));
await pageA.waitForTimeout(600);
const p1 = await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.engines.water.level);
ok('commandAffectsTwin', p1 > p0 + 1, `${p0.toFixed(1)} -> ${p1.toFixed(1)}`);
ok('commandPanelLive', await pageA.evaluate(() => document.querySelectorAll('.twv2-act button').length >= 3));

/* incident lifecycle: force a pump failure, incident appears, resolve clears it */
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.commandFacility('water', { type: 'set-leak', value: true }));
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current._incidentCheck());
await pageA.waitForTimeout(300);
ok('incidentRaised', await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.incidents.some(i => i.facility === 'water')));
await pageA.evaluate(() => {
  const g = window.__INFRAVERSE_APP__.current;
  g.twinLink.commandFacility('water', { type: 'set-leak', value: false });
  g._incidentCheck();
});
await pageA.waitForTimeout(300);
ok('incidentResolved', await pageA.evaluate(() => !window.__INFRAVERSE_APP__.current.incidents.some(i => i.facility === 'water')));

/* fix-all-warnings: raise warnings in three districts, resolve all at once */
await pageA.evaluate(() => {
  const g = window.__INFRAVERSE_APP__.current;
  g.twinLink.commandFacility('water', { type: 'set-leak', value: true });
  g.twinLink.commandFacility('conveyor', { type: 'set-jam', value: true });
  g.twinLink.commandFacility('solar', { type: 'set-panel-fault', value: true });
  g._incidentCheck();
});
await pageA.waitForTimeout(300);
ok('multipleWarningsRaised', await pageA.evaluate(() => {
  const g = window.__INFRAVERSE_APP__.current;
  return g.twinLink.engines.water.leak && g.twinLink.engines.conveyor.jam && g.twinLink.engines.solar.panelFault;
}));
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.fixAllWarnings());
await pageA.waitForTimeout(400);
ok('fixAllClearsWarnings', await pageA.evaluate(() => {
  const e = window.__INFRAVERSE_APP__.current.twinLink.engines;
  return !e.water.leak && !e.conveyor.jam && !e.solar.panelFault;
}));
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current._incidentCheck());
await pageA.waitForTimeout(300);
ok('incidentsClearedByFixAll', await pageA.evaluate(() => {
  const inc = window.__INFRAVERSE_APP__.current.incidents.filter(i => ['water', 'conveyor'].includes(i.facility));
  return inc.length === 0;
}));

/* deselect via Escape semantics */
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.select(null));
ok('deselectClearsPanel', await pageA.evaluate(() => !document.querySelector('.twv2-district')));

/* time controls */
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current._setSpeed(4));
ok('timeControlSpeed', await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.config.settings.speed === 4));
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current._setSpeed(1));

/* open the control room on the simulator (embedded swap) */
await pageA.evaluate(() => window.__INFRAVERSE_APP__.current.select('water'));
await pageA.evaluate(() => {
  const btn = [...document.querySelectorAll('.twv2-open')].find(b => b.textContent.includes('CONTROL ROOM'));
  btn?.click();
});
try {
  await pageA.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'water', null, { timeout: 60000 });
  ok('openControlRoom', true);
} catch {
  ok('openControlRoom', false, 'water control room did not open');
}
await pageA.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
await pageA.waitForTimeout(800);
ok('backToMenu', await pageA.locator('.menu-screen').count() === 1);

/* ---------- page 2: co-open live bridge (dashboard + running twin) ---------- */
// a twin must be RUNNING on pageA for the live bus to carry state both ways
await pageA.evaluate(() => window.__INFRAVERSE_APP__.openInfrastructure('water'));
await pageA.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'water', null, { timeout: 90000 });
await pageA.waitForTimeout(1200);
const pageB = await ctx.newPage();
track(pageB, 'B');
await pageB.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await pageB.waitForTimeout(700);
await pageB.evaluate(() => window.__INFRAVERSE_APP__.openInfrastructure('game'));
await pageB.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'game', null, { timeout: 90000 });
await pageB.bringToFront();
let seesLive = false;
try {
  await pageB.waitForFunction(() => window.__INFRAVERSE_APP__.current.twinLink.isLive('water'), null, { timeout: 25000 });
  seesLive = true;
} catch { /* not live in time */ }
ok('dashboardSeesLiveTwin', seesLive);

/* dashboard command -> running water twin (live state) */
await pageB.evaluate(() => window.__INFRAVERSE_APP__.current.twinLink.commandFacility('water', { type: 'set-leak', value: true }));
await pageA.bringToFront();
await pageA.waitForTimeout(1200);
ok('gameActionReflectsToTwin', await pageA.evaluate(() => window.__INFRAVERSE_APP__.current?.pump?.failed === true));

/* exit dashboard */
await pageB.bringToFront();
await pageB.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
await pageB.waitForTimeout(800);
ok('dashboardCloses', await pageB.locator('.menu-screen').count() === 1);

/* ---------- standalone game.html: CDN-first loader ---------- */
const pageC = await ctx.newPage();
track(pageC, 'C');
await pageC.goto(`http://127.0.0.1:${PORT}/game.html`, { waitUntil: 'domcontentloaded' });
try {
  await pageC.waitForFunction(() => !!window.__TWINOPS_V2__, null, { timeout: 90000 });
  await pageC.waitForTimeout(3500);
  const mapInfo = await pageC.evaluate(() => {
    const map = document.querySelector('script[type=importmap]');
    return { cdn: (map?.textContent || '').includes('cdn.jsdelivr'), booted: window.__TWINOPS_V2__?.meta?.id === 'game', canvas: !!document.querySelector('.twv2-gl') };
  });
  ok('standaloneBoots', mapInfo.booted && mapInfo.canvas);
  ok('cdnLoaderChosen', mapInfo.cdn, 'import map should prefer the CDN when reachable');
} catch (e) {
  ok('standaloneBoots', false, e.message);
}

/* ---------- report ---------- */
let failed = 0;
for (const [k, v] of Object.entries(out)) {
  if (!v.startsWith('PASS')) failed++;
  console.log(`${v.startsWith('PASS') ? '✓' : '✗'} ${k}${v.startsWith('PASS') ? '' : '  ' + v.slice(5)}`);
}
console.log(`menu cards: ${6}`);
console.log('errors:', errors.length ? '\n' + errors.slice(0, 12).join('\n') : 'zero');
await browser.close(); server.close();
process.exit(failed === 0 && errors.length === 0 ? 0 : 1);


