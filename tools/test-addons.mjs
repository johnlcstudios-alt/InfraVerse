/* Add-on dashboard acceptance sweep — run: node tools/test-addons.mjs
   Opens each of the five add-on dashboards (PARKFLOW, AQUAFLOW, SORTFLOW,
   FROSTCORE, SOLARIS), verifies the KPIs are bound to the LIVE original
   twin, exercises the controls, checks alarms/events, confirms persistence
   and reports every console error. */
import { chromium } from 'playwright-core';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'web');
const PORT = 8831;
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

const ADDONS = [
  { id: 'parkflow', facility: 'parking', expect: { slots: 18, sensors: 22, equipment: 9 } },
  { id: 'aquaflow', facility: 'water', expect: { sensors: 8, equipment: 7 } },
  { id: 'sortflow', facility: 'conveyor', expect: { sensors: 9, equipment: 8 } },
  { id: 'frostcore', facility: 'cold', expect: { sensors: 11, equipment: 8 } },
  { id: 'solaris', facility: 'solar', expect: { sensors: 12, equipment: 9 } },
];

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
let errors = [];
page.on('pageerror', e => errors.push('PAGEERR: ' + (e.stack || e.message).slice(0, 700)));
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 500)); });

await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  OK   ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};

for (const a of ADDONS) {
  console.log(`\n===== ${a.id.toUpperCase()} =====`);
  errors = [];
  await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), a.id);
  try {
    await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i, a.id, { timeout: 120000 });
  } catch {
    console.log('  (mount timeout)');
  }
  await page.waitForTimeout(2200);

  const info = await page.evaluate(() => {
    const app = window.__INFRAVERSE_APP__;
    const d = app.current;
    if (!d) return { mounted: false };
    const inst = d.inst;
    const kpiEls = [...document.querySelectorAll('.adn-kpi')].map(k => ({
      label: k.querySelector('.adn-kpilabel')?.textContent,
      value: k.querySelector('.adn-kpival')?.textContent,
    }));
    return {
      mounted: true,
      name: d.spec?.name,
      facility: inst?.id,
      twinClass: inst?.constructor?.name,
      sensors: inst?.sensorDefs?.length,
      equipment: inst?.equipment?.length,
      objects: inst?.objects?.size,
      worldChildren: d.world?.children?.length,
      kpis: kpiEls,
      sections: [...document.querySelectorAll('.adn-left .adn-sec h3')].map(h => h.textContent),
      panelTitle: document.querySelector('.adn-right .adn-sec h3')?.textContent,
      statusCells: document.querySelectorAll('.adn-status-cell').length,
      flows: document.querySelectorAll('.adn-flow').length,
      canvas: !!document.querySelector('.adn-canvas canvas'),
      simTime: inst?.simTime,
      events: (inst?.events || []).length,
      configKey: inst?.configKey?.(),
    };
  });

  check('mounted', info.mounted);
  if (!info.mounted) { continue; }
  if (!info.facility) {
    console.log('  !! twin did not attach. errors:');
    errors.slice(0, 6).forEach(e => console.log('     ' + e));
    const toastText = await page.evaluate(() => [...document.querySelectorAll('.toast, .toast-message, [class*=toast]')].map(t => t.textContent).join(' | '));
    if (toastText) console.log('  !! toast: ' + toastText.slice(0, 300));
    fail++;
    await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
    await page.waitForTimeout(400);
    continue;
  }
  check('twin is the original class', !!info.twinClass, `${info.twinClass} (${info.facility})`);
  check('original sensors bound', info.sensors === a.expect.sensors, `${info.sensors}/${a.expect.sensors}`);
  check('original equipment bound', info.equipment >= a.expect.equipment, `${info.equipment}/${a.expect.equipment}`);
  check('3D world present', (info.worldChildren || 0) > 0, `${info.worldChildren} root children`);
  check('canvas rendered', info.canvas);
  check('KPI strip populated', info.kpis.length >= 8, `${info.kpis.length} KPIs`);
  const blank = info.kpis.filter(k => !k.value || k.value === '—');
  check('all KPIs have live values', blank.length === 0, blank.length ? 'blank: ' + blank.map(k => k.label).join(', ') : 'none blank');
  check('operations sections', info.sections.length >= 4, info.sections.join(' | '));
  check('facility panel', !!info.panelTitle, info.panelTitle);
  check('status strip', info.statusCells >= 4 && info.flows >= 3, `${info.statusCells} cells / ${info.flows} flows`);
  check('simulation advancing', (info.simTime || 0) > 0.5, `t=${(info.simTime || 0).toFixed(1)}s`);
  check('config key is the original store', info.configKey === `idt.${a.facility}.config`, info.configKey);

  /* ---- exercise the controls ---- */
  const ctl = await page.evaluate(() => {
    const d = window.__INFRAVERSE_APP__.current;
    const out = { buttons: 0, toggles: 0, sliders: 0, selects: 0, errs: [] };
    const btns = [...document.querySelectorAll('.adn-left .adn-btn')];
    out.buttons = btns.length;
    for (const b of btns) {
      try { b.click(); } catch (e) { out.errs.push('button ' + b.textContent.trim().slice(0, 28) + ': ' + e.message); }
    }
    const tg = [...document.querySelectorAll('.adn-left .adn-toggle input')];
    out.toggles = tg.length;
    for (const t of tg.slice(0, 14)) {
      try { t.click(); t.click(); } catch (e) { out.errs.push('toggle: ' + e.message); }
    }
    const sl = [...document.querySelectorAll('.adn-left .adn-slider')];
    out.sliders = sl.length;
    for (const s of sl.slice(0, 10)) {
      try {
        const min = +s.min, max = +s.max;
        s.value = String(min + (max - min) * 0.6);
        s.dispatchEvent(new Event('input', { bubbles: true }));
        s.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { out.errs.push('slider: ' + e.message); }
    }
    const se = [...document.querySelectorAll('.adn-left .adn-select')];
    out.selects = se.length;
    for (const s of se.slice(0, 6)) {
      try {
        if (s.options.length > 1) { s.selectedIndex = s.options.length - 1; s.dispatchEvent(new Event('change', { bubbles: true })); }
      } catch (e) { out.errs.push('select: ' + e.message); }
    }
    return out;
  });
  check('controls exercised', ctl.errs.length === 0, `${ctl.buttons} buttons, ${ctl.toggles} toggles, ${ctl.sliders} sliders, ${ctl.selects} selects${ctl.errs.length ? ' | ' + ctl.errs.slice(0, 3).join(' ; ') : ''}`);

  await page.waitForTimeout(1600);
  /* the software renderer in headless runs at a few frames per second, so
     accelerate the twin to prove the simulation clock is genuinely running */
  await page.evaluate(() => {
    const d = window.__INFRAVERSE_APP__.current;
    if (d) { d.speed = 10; d.inst.speed = 10; }
  });
  await page.waitForTimeout(2500);

  /* ---- alarms + events + persistence ---- */
  const post = await page.evaluate(() => {
    const d = window.__INFRAVERSE_APP__.current;
    const inst = d.inst;
    let stored = null;
    try {
      const raw = localStorage.getItem('idt.' + inst.id + '.config') || localStorage.getItem('config.idt.' + inst.id + '.config');
      stored = raw ? JSON.parse(raw) : null;
    } catch { /* ignore */ }
    return {
      alarms: inst.getActiveAlarms ? inst.getActiveAlarms().length : 0,
      alarmRules: inst.alarmRules?.length,
      events: (inst.events || []).length,
      lastEvent: inst.events?.[0]?.title || '',
      saved: !!stored,
      simTime: inst.simTime,
      alarmText: document.querySelectorAll('.adn-alarm').length,
      sensorRows: document.querySelectorAll('.adn-srow').length,
      eventRows: document.querySelectorAll('.adn-ev').length,
    };
  });
  check('alarm rules from the original twin', (post.alarmRules || 0) > 0, `${post.alarmRules} rules`);
  check('events flowing from the twin', post.events > 0, `${post.events} events · last: ${post.lastEvent}`);
  check('sensor list bound', post.sensorRows === a.expect.sensors, `${post.sensorRows} rows`);
  check('event log rendered', post.eventRows > 0, `${post.eventRows} rows`);
  check('simulation still advancing', post.simTime > (info.simTime || 0), `t=${post.simTime.toFixed(1)}s (was ${(info.simTime || 0).toFixed(1)}s)`);

  /* persistence: force a save and read it back */
  const persisted = await page.evaluate(async () => {
    const d = window.__INFRAVERSE_APP__.current;
    try { d.inst.saveConfig(false); } catch { /* ignore */ }
    const keys = Object.keys(localStorage);
    const hit = keys.find(k => k.includes('idt.' + d.inst.id));
    return { hit: hit || '', size: hit ? (localStorage.getItem(hit) || '').length : 0 };
  });
  check('configuration persisted', !!persisted.hit && persisted.size > 10, `${persisted.hit} (${persisted.size} bytes)`);

  check('zero console errors', errors.length === 0, errors.slice(0, 3).join(' || '));
  await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
  await page.waitForTimeout(500);
}

console.log(`\n================ ${pass} passed, ${fail} failed ================`);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
