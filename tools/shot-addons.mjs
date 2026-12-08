/* Capture screenshots of the launcher and the five add-on dashboards.
   run: node tools/shot-addons.mjs */
import { chromium } from 'playwright-core';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const WEB = join(ROOT, 'web');
const PORT = 8833;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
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

const shots = join(ROOT, 'tools', 'shots');
if (!existsSync(shots)) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

await page.evaluate(() => window.scrollTo(0, 0));
const menu = await page.evaluate(() => {
  const el = document.querySelector('.menu-inner');
  if (el) el.scrollIntoView();
  const addons = document.querySelector('.addon-grid');
  if (addons) addons.scrollIntoView({ block: 'center' });
});
await page.waitForTimeout(500);
await page.screenshot({ path: join(shots, 'launcher-addons.png') });

for (const id of ['parkflow', 'aquaflow', 'sortflow', 'frostcore', 'solaris']) {
  await page.evaluate((i) => window.__INFRAVERSE_APP__.openInfrastructure(i), id);
  await page.waitForFunction((i) => window.__INFRAVERSE_APP__.current?.meta?.id === i && !!window.__INFRAVERSE_APP__.current.inst, id, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(4500);
  await page.evaluate(() => { const d = window.__INFRAVERSE_APP__.current; d?.setView?.('iso'); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, `addon-${id}.png`) });
  console.log('shot ' + id);
  await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
  await page.waitForTimeout(600);
}

await browser.close();
server.close();
console.log('screenshots written to ' + shots);
