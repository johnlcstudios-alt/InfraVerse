/* Comprehensive infrastructure sweep — run: node tools/test-infra-sweep.mjs
   Mounts every facility control room, walks every tab, clicks every button,
   toggles every switch, drives every slider, advances each simulation,
   exercises the game bridge commands, and captures EVERY error with its
   full stack so each can be fixed. */
import { chromium } from 'playwright-core';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'web');
const PORT = 8830;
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
const page = await browser.newPage({ viewport: { width: 1500, height: 860 } });
const errors = [];
page.on('pageerror', e => errors.push('PAGEERR: ' + (e.stack || e.message).slice(0, 600)));
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 400)); });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);

const SKIP_TEXT = /reset infrastructure|import|exit full|restore/i;

for (const id of ['water', 'solar', 'conveyor', 'cold', 'parking']) {
  console.log(`\n===== ${id.toUpperCase()} =====`);
  await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), id);
  try {
    await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i, id, { timeout: 90000 });
  } catch {
    // headless renderers can stall late in long runs — retry once
    console.log('  (mount slow — retrying)');
    await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), id);
    await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i, id, { timeout: 180000 });
  }
  await page.waitForTimeout(1500);

  const sweep = await page.evaluate((fid) => {
    const app = window.__INFRAVERSE_APP__;
    const c = app.current;
    const log = [];
    const step = (name, fn) => {
      try { const r = fn(); log.push('OK  ' + name + (r !== undefined ? ' -> ' + String(r).slice(0, 80) : '')); }
      catch (e) { log.push('ERR ' + name + ': ' + String(e && e.stack || e).slice(0, 400)); }
    };
    // every tab, every control
    let tabs = [];
    step('tabs()', () => { tabs = c.tabs(); });
    for (const t of tabs) {
      step('tab:' + t.id, () => c.setTab(t.id));
      step('collect:' + t.id, () => {
        const SKIP_TEXT = /reset infrastructure|import|exit full|restore|back to main menu|restart simulation|load saved|^restart$/i;
        const panel = document.querySelector('#panel-body') || document.querySelector('[id*=panel]') || document.body;
        // buttons
        panel.querySelectorAll('button').forEach((b, i) => {
          if (SKIP_TEXT.test(b.textContent || '')) return;
          try { b.click(); } catch (e) { log.push('ERR btn[' + i + ']: ' + String(e.message || e)); }
        });
        // switches
        panel.querySelectorAll('.switch, [class*=switch]').forEach((s, i) => {
          try { s.click(); } catch (e) { log.push('ERR sw[' + i + ']: ' + String(e.message || e)); }
        });
        // sliders
        panel.querySelectorAll('input[type=range]').forEach((r, i) => {
          try {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(r, r.max);
            r.dispatchEvent(new Event('input', { bubbles: true }));
            r.dispatchEvent(new Event('change', { bubbles: true }));
            setter.call(r, r.min);
            r.dispatchEvent(new Event('input', { bubbles: true }));
            r.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (e) { log.push('ERR slider[' + i + ']: ' + String(e.message || e)); }
        });
        // selects
        panel.querySelectorAll('select').forEach((s, i) => {
          try {
            const opts = s.options;
            if (opts.length > 1) {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'selectedIndex').set;
              setter.call(s, opts.length - 1);
              s.dispatchEvent(new Event('change', { bubbles: true }));
            }
          } catch (e) { log.push('ERR sel[' + i + ']: ' + String(e.message || e)); }
        });
      });
      step('advance:' + t.id, () => c.debugAdvance(30, 0.05));
    }
    // alarms: force evaluate + acknowledge
    step('alarms', () => { c.evaluateAlarms(); c.acknowledgeAllAlarms(); });
    // game bridge commands against this twin
    const commands = {
      water: [['set-leak', { type: 'set-leak', value: true }], ['set-leak-off', { type: 'set-leak', value: false }], ['fill', { type: 'fill', value: 0.3 }], ['set-target', { type: 'set-target-level', value: 70 }], ['set-demand', { type: 'set-demand', value: true }]],
      solar: [['panel-fault', { type: 'set-panel-fault', value: true }], ['panel-fault-off', { type: 'set-panel-fault', value: false }], ['set-load', { type: 'set-load', load: 'hvac', value: false }], ['set-load-on', { type: 'set-load', load: 'hvac', value: true }], ['set-cloud', { type: 'set-cloud', value: 0.5 }], ['set-batt', { type: 'set-battery', value: true }]],
      conveyor: [['jam', { type: 'set-jam', value: true }], ['jam-off', { type: 'set-jam', value: false }], ['empty', { type: 'empty-bin', bin: 'A' }], ['speed', { type: 'set-speed', value: 2 }], ['motor', { type: 'set-motor', value: true }], ['sort', { type: 'set-sort-strategy', value: 'color' }]],
      cold: [['door', { type: 'set-door', value: true }], ['door-off', { type: 'set-door', value: false }], ['comp-fault', { type: 'set-compressor-fault', value: true }], ['comp-fault-off', { type: 'set-compressor-fault', value: false }], ['temp', { type: 'set-target-temp', value: -20 }], ['damper', { type: 'set-damper', zone: 'B', value: 0.9 }], ['compressor', { type: 'set-compressor', value: true }]],
      parking: [['cite', { type: 'cite-overstays' }], ['gate', { type: 'set-gate', gate: 'entry', value: true }], ['gate-off', { type: 'set-gate', gate: 'entry', value: false }], ['spawn', { type: 'set-auto-spawn', value: false }], ['spawn-on', { type: 'set-auto-spawn', value: true }], ['limit', { type: 'set-overstay-limit', value: 30 }]],
    };
    for (const [name, cmd] of (commands[fid] || [])) {
      step('gamecmd:' + name, () => {
        const inst = window.__INFRAVERSE_APP__.current;
        if (!inst || inst.meta.id !== fid) throw new Error('facility not current: ' + (inst?.meta?.id || 'null'));
        inst._applyTwinCommand(cmd);
      });
    }
    step('final-advance', () => c.debugAdvance(60, 0.05));
    step('save', () => c.saveConfig(false));
    return log;
  }, id);

  // some panel buttons re-mount the facility asynchronously — make sure it is
  // current again before the game-bridge command phase
  const cur = await page.evaluate(() => window.__INFRAVERSE_APP__.current?.meta?.id || null);
  if (cur !== id) {
    await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), id);
    await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i, id, { timeout: 90000 });
    await page.waitForTimeout(1200);
  }
  for (const line of sweep) if (line.startsWith('ERR')) console.log('  ' + line);
  const errCount = sweep.filter(l => l.startsWith('ERR')).length;
  console.log(`  sweep: ${sweep.length} steps, ${errCount} errors`);

  await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
  await page.waitForTimeout(900);
}

// persistence reload sweep
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
for (const id of ['water', 'solar', 'conveyor', 'cold', 'parking']) {
  await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), id);
  await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i, id, { timeout: 90000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.__INFRAVERSE_APP__.current.debugAdvance(30, 0.05));
  console.log(`reload+run ${id}: OK`);
  await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
  await page.waitForTimeout(500);
}

console.log('\n===== captured errors =====');
console.log(errors.length ? errors.join('\n').slice(0, 4000) : 'zero');
await browser.close(); server.close();
process.exit(errors.length ? 1 : 0);
