/* Assistant chat-interface acceptance — run: node tools/test-assistant-ui.mjs
   Opens the AI Operations Assistant, checks the chat shell (avatar rows,
   bubbles, timestamps, typing indicator, composer, suggestion chips),
   sends questions, follows a suggestion chip and captures a screenshot.

   It also locks in the behaviours that were broken:
     • operations really execute in a facility control room (level moves)
     • the bubble reports the real outcome (never a false "done")
     • the conversation stays pinned to the newest message
     • jump-to-latest, Esc-to-close and the focus reset all work
     • the assistant is reachable from the add-on dashboards and TwinOps v2 */
import { chromium } from 'playwright-core';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const WEB = join(ROOT, 'web');
const PORT = 8832;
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

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true, args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1500, height: 880 } });
const errors = [];
page.on('pageerror', e => errors.push('PAGEERR: ' + (e.stack || e.message).slice(0, 600)));
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 400)); });

await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  OK   ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
};
const lastBot = () => page.evaluate(() => {
  const b = [...document.querySelectorAll('.ia-row.bot .ia-bubble')].pop();
  return { text: (b?.textContent || '').trim(), status: (b?.querySelector('.ia-status')?.textContent || '').trim() };
});
const ask = async (text, wait = 900) => {
  await page.fill('.ia-field', text);
  await page.press('.ia-field', 'Enter');
  await page.waitForTimeout(wait);
  return lastBot();
};

/* The TwinOps v2 scene renders every frame; in software rendering the page
   thread can take seconds per frame, which makes Playwright's actionability
   checks time out. These two helpers drive the chat through the page itself. */
async function waitOnScreen(p, timeoutMs = 20000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    const r = await p.evaluate(() => {
      const el = document.querySelector('.ia-root');
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, width: b.width, vw: window.innerWidth, cls: el.className, opacity: getComputedStyle(el).opacity };
    });
    if (r) last = r;
    if (r && r.left >= -2 && r.right <= r.vw + 2 && r.width > 100) return r;
    await new Promise(res => setTimeout(res, 400));
  }
  return last;
}
async function askVia(p, text, wait = 1500) {
  await p.evaluate((t) => {
    const f = document.querySelector('.ia-field');
    f.focus();
    f.value = t;
    f.dispatchEvent(new Event('input', { bubbles: true }));
    f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  }, text);
  await p.waitForTimeout(wait);
  return p.evaluate(() => {
    const b = [...document.querySelectorAll('.ia-row.bot .ia-bubble')].pop();
    return { text: (b?.textContent || '').trim(), status: (b?.querySelector('.ia-status')?.textContent || '').trim() };
  });
}

/* open the assistant from the launcher header */
await page.evaluate(() => window.__INFRAVERSE_APP__.assistant.open());
await page.waitForTimeout(700);

const shell = await page.evaluate(() => {
  const r = document.querySelector('.ia-root');
  return {
    open: !!r?.classList.contains('open'),
    head: !!r?.querySelector('.ia-head'),
    botAvatar: !!r?.querySelector('.ia-avatar-bot'),
    presence: !!r?.querySelector('.ia-presence'),
    composer: !!r?.querySelector('.ia-field'),
    send: !!r?.querySelector('.ia-send'),
    chips: r?.querySelectorAll('.ia-chip').length || 0,
    rows: r?.querySelectorAll('.ia-row').length || 0,
    bubbles: r?.querySelectorAll('.ia-bubble').length || 0,
    stamps: r?.querySelectorAll('.ia-time').length || 0,
    hint: !!r?.querySelector('.ia-hint'),
    dialog: r?.getAttribute('role') === 'dialog',
    labelled: !!r?.getAttribute('aria-label'),
  };
});
check('drawer open', shell.open);
check('chat header with avatar + presence dot', shell.head && shell.botAvatar && shell.presence);
check('composer with text field + send button', shell.composer && shell.send);
check('suggestion chips', shell.chips >= 3, `${shell.chips} chips`);
check('greeting rendered as a chat row', shell.rows >= 1 && shell.bubbles >= 1, `${shell.rows} rows`);
check('message timestamps', shell.stamps >= 1, `${shell.stamps} stamps`);
check('composer hint', shell.hint);
check('drawer exposed as an accessible dialog', shell.dialog && shell.labelled);

/* send a question */
await page.fill('.ia-field', 'What is the water tank level right now?');
await page.press('.ia-field', 'Enter');
await page.waitForTimeout(120);
const typing = await page.evaluate(() => !!document.querySelector('.ia-typing'));
check('typing indicator appears', typing);
await page.waitForFunction(() => {
  const rows = [...document.querySelectorAll('.ia-row.bot .ia-bubble')];
  return rows.length >= 2 && !document.querySelector('.ia-typing');
}, null, { timeout: 15000 });
const answered = await page.evaluate(() => {
  const bubbles = [...document.querySelectorAll('.ia-row.bot .ia-bubble')];
  const last = bubbles[bubbles.length - 1];
  return { count: bubbles.length, text: (last?.textContent || '').slice(0, 160), html: (last?.innerHTML || '').slice(0, 120) };
});
check('assistant answered', answered.count >= 2, answered.text.replace(/\n/g, ' '));

const userRow = await page.evaluate(() => {
  const r = document.querySelector('.ia-row.user');
  return { text: r?.querySelector('.ia-bubble')?.textContent || '', avatar: !!r?.querySelector('.ia-avatar-user') };
});
check('user message shown right-aligned with avatar', userRow.avatar && userRow.text.includes('water tank level'), userRow.text);

/* suggestion chip */
await page.click('.ia-chip');
await page.waitForTimeout(1400);
const afterChip = await page.evaluate(() => document.querySelectorAll('.ia-row').length);
check('suggestion chip sends a question', afterChip > 2, `${afterChip} rows`);

/* formatted rich text (bullets) */
await page.fill('.ia-field', 'what can you do');
await page.press('.ia-field', 'Enter');
await page.waitForTimeout(1200);
const rich = await page.evaluate(() => {
  const b = [...document.querySelectorAll('.ia-row.bot .ia-bubble')].pop();
  return { lists: b?.querySelectorAll('li').length || 0, bold: b?.querySelectorAll('b').length || 0 };
});
check('answers render as formatted chat content', rich.lists > 0, `${rich.lists} bullet items`);

/* the conversation follows the newest message */
const pinned = await page.evaluate(() => {
  const m = document.querySelector('.ia-msgs');
  return { atBottom: Math.abs((m.scrollHeight - m.clientHeight) - m.scrollTop) < 4, top: m.scrollTop, max: m.scrollHeight - m.clientHeight };
});
check('conversation stays pinned to the newest message', pinned.atBottom, `scrollTop ${pinned.top} / ${pinned.max}`);

/* jump-to-latest: scroll up, the button appears, clicking it returns to the newest */
await page.evaluate(() => {
  const m = document.querySelector('.ia-msgs');
  m.scrollTop = 0;
  m.dispatchEvent(new Event('scroll'));
});
await page.waitForTimeout(250);
const jumpShown = await page.evaluate(() => {
  const r = document.querySelector('.ia-root');
  const b = document.querySelector('.ia-jump');
  return { cls: r.classList.contains('show-jump'), opacity: getComputedStyle(b).opacity };
});
check('jump-to-latest appears when the operator scrolls back', jumpShown.cls);
await page.click('.ia-jump', { force: true });
await page.waitForTimeout(400);
const jumped = await page.evaluate(() => {
  const m = document.querySelector('.ia-msgs');
  return Math.abs((m.scrollHeight - m.clientHeight) - m.scrollTop) < 4;
});
check('jump-to-latest returns to the newest message', jumped);

/* Esc closes the drawer */
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
check('Esc closes the drawer', !(await page.evaluate(() => !!document.querySelector('.ia-root.open'))));

/* an operation asked from the launcher must NOT claim to be done */
await page.evaluate(() => window.__INFRAVERSE_APP__.assistant.open());
await page.waitForTimeout(300);
const offline = await ask('fill the tank', 1100);
check('no false "done" when the twin is not running', !/done on|applied on/i.test(offline.text) && !offline.status, offline.text.slice(0, 90));

/* screenshots */
const shots = join(ROOT, 'tools', 'shots');
if (!existsSync(shots)) mkdirSync(shots, { recursive: true });
await page.screenshot({ path: join(shots, 'assistant-chat.png') });

/* the assistant inside a facility control room */
await page.evaluate(() => window.__INFRAVERSE_APP__.closeToMenu?.() ?? window.__INFRAVERSE_APP__.closeInfrastructure());
await page.waitForTimeout(400);
await page.evaluate(() => window.__INFRAVERSE_APP__.openInfrastructure('water'));
await page.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'water', null, { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.evaluate(() => document.querySelector('#btn-assistant')?.click());
await page.waitForTimeout(600);
await page.fill('.ia-field', 'status of the water twin');
await page.press('.ia-field', 'Enter');
await page.waitForTimeout(1400);
const inRoom = await page.evaluate(() => ({
  open: !!document.querySelector('.ia-root.open'),
  rows: document.querySelectorAll('.ia-row').length,
  text: ([...document.querySelectorAll('.ia-row.bot .ia-bubble')].pop()?.textContent || '').slice(0, 120),
}));
check('assistant works inside a control room', inRoom.open && inRoom.rows >= 3, inRoom.text.replace(/\n/g, ' '));

/* an operation in the control room really changes the twin */
const levelBefore = await page.evaluate(() => window.__INFRAVERSE_APP__.current.levelPercent());
const fill = await ask('fill the tank', 1200);
const levelAfter = await page.evaluate(() => window.__INFRAVERSE_APP__.current.levelPercent());
check('operations execute in the control room (tank level moves)', levelAfter > levelBefore + 20, `${levelBefore.toFixed(1)} % → ${levelAfter.toFixed(1)} %`);
check('the bubble reports the real outcome', /✓\s*Applied/i.test(fill.status), fill.status);

/* fix-all runs the twin's own remediation plan */
const fixed = await ask('fix all warnings', 1200);
check('fix-all runs in the control room', /remediation|nothing needed fixing/i.test(fixed.text + fixed.status), (fixed.text + ' ' + fixed.status).slice(0, 110));

await page.screenshot({ path: join(shots, 'assistant-chat-in-facility.png') });

/* leaving the control room clears the facility focus */
await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
await page.waitForTimeout(500);
await page.evaluate(() => window.__INFRAVERSE_APP__.assistant.open());
await page.waitForTimeout(300);
const afterLeave = await ask('status', 900);
check('facility focus is reset when returning to the launcher', !/Smart Water Tank is not running/i.test(afterLeave.text), afterLeave.text.slice(0, 80));

/* the assistant is available in an add-on dashboard */
await page.evaluate(() => window.__INFRAVERSE_APP__.openInfrastructure('aquaflow'));
await page.waitForFunction(() => window.__INFRAVERSE_APP__.current?.meta?.id === 'aquaflow', null, { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(2500);
const addonBtn = await page.evaluate(() => !!document.querySelector('.adn-headeractions button[title="AI Operations Assistant"]'));
check('add-on dashboards expose the assistant button', addonBtn);
if (addonBtn) {
  await page.evaluate(() => window.__INFRAVERSE_APP__.assistant.close());   // the drawer overlays the header
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('.adn-headeractions button[title="AI Operations Assistant"]')?.click());
  await page.waitForTimeout(600);
  const addonAsk = await ask('status of the water twin', 1200);
  check('assistant reads the add-on dashboard twin live', /Smart Water Tank is (RUNNING|NOMINAL|IN WARNING|CRITICAL)/i.test(addonAsk.text), addonAsk.text.slice(0, 110));
}
await page.screenshot({ path: join(shots, 'assistant-chat-in-addon.png') });
await page.evaluate(() => window.__INFRAVERSE_APP__.closeInfrastructure());
await page.waitForTimeout(400);
/* release the first page — two WebGL pages in one software-rendered browser
   starve each other and make the timings meaningless */
await page.close();

/* TwinOps v2 standalone page */
const gamePage = await browser.newPage({ viewport: { width: 1500, height: 880 } });
gamePage.on('pageerror', e => errors.push('GAME PAGEERR: ' + (e.stack || e.message).slice(0, 400)));
gamePage.on('console', m => { if (m.type() === 'error') errors.push('GAME CONSOLE: ' + m.text().slice(0, 300)); });
await gamePage.goto(`http://127.0.0.1:${PORT}/game.html`, { waitUntil: 'domcontentloaded' });
await gamePage.waitForFunction(() => !!document.querySelector('.twv2-ai'), null, { timeout: 120000 }).catch(() => {});
await gamePage.waitForTimeout(1200);
const gameBtn = await gamePage.evaluate(() => !!document.querySelector('.twv2-ai'));
check('TwinOps v2 exposes the assistant button', gameBtn);
if (gameBtn) {
  await gamePage.evaluate(() => document.querySelector('.twv2-ai')?.click());
  await gamePage.waitForTimeout(400);
  /* the drawer must actually be on screen — a dropped slide-in animation
     used to leave it parked outside the viewport, so nothing was clickable */
  const box = await waitOnScreen(gamePage, 20000);
  const boxOk = !!box && box.left >= -2 && box.right <= box.vw + 2 && box.width > 100;
  check('the drawer slides fully into view on TwinOps v2', boxOk,
    box ? `left ${Math.round(box.left)} right ${Math.round(box.right)} of ${box.vw} (opacity ${box.opacity}, class ${box.cls})` : 'no panel measured');
  const gameOpen = await gamePage.evaluate(() => !!document.querySelector('.ia-root.open'));
  check('the TwinOps v2 AI button opens the assistant', gameOpen);
  const gameAnswer = await askVia(gamePage, 'site status', 8000);
  check('assistant reports the live site from TwinOps v2', /Site status/i.test(gameAnswer.text), gameAnswer.text.slice(0, 110));
  await gamePage.screenshot({ path: join(shots, 'assistant-chat-in-twinops.png') });
}

check('zero console errors', errors.length === 0, errors.slice(0, 3).join(' || '));
console.log(`\n================ ${pass} passed, ${fail} failed ================`);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
