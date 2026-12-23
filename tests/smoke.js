// Use the Chrome DevTools pipe and an ephemeral loopback origin. No browser
// profiles, drivers, external fixtures or third-party Node packages are needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ambiguousConfigs, attackName, contactsBlock, inlineConfigs, source, inlineSource, keyword, owner, header } from './fixtures.js';
import { readCSV } from '../js/csv.js';

const types = { html: 'text/html', js: 'text/javascript', svg: 'image/svg+xml', css: 'text/css', woff2: 'font/woff2' };
const paths = new Set(['index.html', 'favicon.svg', 'css/notebook.css', 'css/pencil.css', 'css/style.css', 'vendor/d3-7.9.0.min.js',
  'vendor/ShantellSans-Latin.woff2', 'fonts/Iansui-subset.woff2', 'dist/app.js']);
const violations = [];
let offline = false;
const local = pathToFileURL(resolve('.') + '/').href;
const requests = new Set();
const server = createServer((req, res) => {
  const path = req.url.slice(1);
  if (req.method !== 'GET' || !paths.has(path)) {
    violations.push('unexpected HTTP request ' + req.url);
    res.writeHead(404).end();
    return;
  }
  requests.add(path);
  res.writeHead(200, { 'Content-Type': types[path.split('.').at(-1)], 'Cache-Control': 'no-store' });
  res.end(readFileSync(path));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const temp = mkdtempSync(resolve(tmpdir(), 'fb-social-graph-smoke-'));
const browser = spawn(process.env.CHROME || 'google-chrome', [
  '--headless', '--password-store=basic', '--remote-debugging-pipe', '--no-first-run',
  '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-extensions',
  '--disable-component-update', '--disable-dev-shm-usage', '--user-data-dir=' + temp + '/profile',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });

let stderr = '', serial = 0, target, worker;
const destroyed = new Set();
const pending = new Map();
browser.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-1500); });
const closed = new Promise(done => {
  browser.on('error', err => { stderr = err.message; });
  browser.on('close', () => {
    for (const task of pending.values()) task.reject(new Error('Chrome closed. ' + stderr));
    done();
  });
});
function send(method, params = {}, sessionId = target) {
  const id = ++serial;
  const task = Promise.withResolvers();
  pending.set(id, task);
  const timeout = setTimeout(() => task.reject(new Error('Timeout in ' + method)), 15000);
  browser.stdio[3].write(JSON.stringify({ method, params, sessionId, id }) + '\0');
  return task.promise.finally(() => { clearTimeout(timeout); pending.delete(id); });
}
function event({ id, result, error, method, params }) {
  if (id) {
    if (error) pending.get(id)?.reject(new Error(error.message));
    else pending.get(id)?.resolve(result);
  } else if (method === 'Network.requestWillBeSent') {
    const { url } = params.request;
    if (url.startsWith('data:image/svg+xml')) return;
    if (offline && /^https?:/.test(url)) violations.push('request after startup ' + url);
    if (offline && (url.startsWith('blob:null/') || url.startsWith('blob:file:') ||
        (url.startsWith(local) && paths.has(url.slice(local.length))))) return;
    if (!url.startsWith('blob:' + origin + '/') &&
        !(url.startsWith(origin + '/') && paths.has(url.slice(origin.length + 1)))) violations.push(url);
  } else if (method === 'Runtime.exceptionThrown') {
    violations.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
  } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
    violations.push(params.entry.text);
  } else if (method === 'Target.targetDestroyed') {
    destroyed.add(params.targetId);
  } else if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'worker') {
    worker = { sessionId: params.sessionId, targetId: params.targetInfo.targetId };
    const id = worker.sessionId;
    Promise.all([send('Runtime.enable', {}, id), send('Network.enable', {}, id), send('Log.enable', {}, id)])
      .then(() => send('Runtime.runIfWaitingForDebugger', {}, id))
      .catch(err => violations.push(err.message));
  }
}
let buffer = '';
browser.stdio[4].setEncoding('utf8').on('data', text => {
  const messages = (buffer + text).split('\0');
  buffer = messages.pop();
  for (const message of messages) event(JSON.parse(message));
});

async function evaluate(expression, session = target) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}
async function until(check, description) {
  const deadline = Date.now() + 12000;
  do {
    if (violations.length) assert.fail(violations.join('\n'));
    if (await check()) return;
    await sleep(30);
  } while (Date.now() < deadline);
  const error = await evaluate('document.getElementById("error-msg")?.textContent');
  throw new Error('Timeout waiting for ' + description + ' ' + error);
}
const waitFor = expression => until(() => evaluate(expression), expression);
async function downloaded(filename) {
  const path = temp + '/' + filename;
  await until(() => existsSync(path), filename);
  return readFileSync(path);
}
async function csv(filename) {
  const rows = [];
  await readCSV(new Blob([await downloaded(filename)]), 'utf-8', e => rows.push(e));
  return rows;
}

try {
  await send('Target.setDiscoverTargets', { discover: true });
  const { targetId } = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page');
  target = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  for (const domain of ['Network', 'Runtime', 'Page', 'Log']) await send(domain + '.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.csp = [];
    window.opened = [];
    window.open = (...args) => opened.push(args);
    document.addEventListener('securitypolicyviolation', e => csp.push(e.violatedDirective));
    window.el = id => document.getElementById(id);
    window.click = id => el(id).click();
    window.enter = (id, value) => {
      el(id).value = value;
      el(id).dispatchEvent(new Event('input'));
    };
    window.analyseSource = text => {
      enter('source-input', text);
      click('btn-analyse');
    };
    window.importText = text => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'synthetic.csv'));
      el('csv-file-input').files = dt.files;
      el('csv-file-input').dispatchEvent(new Event('change'));
    };
  ` });
  await send('Page.navigate', { url: origin + '/index.html' });
  await waitFor("document.readyState === 'complete' && typeof el === 'function' && !!el('source-input') && !!window.d3");
  await evaluate('document.fonts.ready.then(() => true)');
  await until(() => requests.size === paths.size, 'static assets');
  offline = true;
  server.close();
  await evaluate(`
    click('btn-en');
    window.live = new Set();
    window.started = 0;
    const force = d3.forceSimulation;
    d3.forceSimulation = (...args) => {
      const sim = force(...args);
      started++;
      live.add(sim);
      const stop = sim.stop;
      sim.stop = function() { live.delete(sim); return stop.call(sim); };
      return sim;
    };
    analyseSource(${JSON.stringify(source(owner, 130))});
  `);
  await waitFor("document.querySelectorAll('tbody tr').length === 100");
  assert.equal(await evaluate("document.querySelectorAll('.friend-node').length"), 50);
  assert.equal(await evaluate("document.querySelector('tbody a').textContent"), attackName);
  assert.equal(await evaluate("document.querySelector('tbody a').href"), 'https://www.facebook.com/profile.php?id=1');
  await evaluate(`
    const firstNode = document.querySelector('.friend-node'); firstNode.dispatchEvent(new MouseEvent('mouseover'));
    firstNode.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'}));
  `);
  assert.equal(await evaluate("document.querySelector('.d3-tooltip strong').textContent"), attackName + ' · 1');
  assert.deepEqual(await evaluate('opened'), [['https://www.facebook.com/profile.php?id=1', '_blank', 'noopener,noreferrer']]);
  assert.equal(await evaluate("document.querySelectorAll('img,image,iframe,[onerror],[onclick]').length"), 0);
  await evaluate("document.querySelector('#table-container .pager button:last-child').click()");
  await waitFor("document.querySelectorAll('tbody tr').length === 30");
  await evaluate("enter('search-input','Contact 130')");
  await waitFor("document.querySelectorAll('tbody tr').length === 1");
  assert.equal(await evaluate("document.querySelector('tbody tr').dataset.id"), '130');
  console.log('PASS local assets, safe DOM and navigation, bounded pagination and search');

  const imported = header + `1,A,1,Owner,${owner},0,100,YES\n2,A,1,A,2,,89,\n1,A,2,A,1,,97,NO\n2,A,2,Other,999,,75,`;
  await evaluate(`importText(${JSON.stringify(imported)})`);
  await waitFor("document.querySelectorAll('.import-link').length === 2");
  assert.equal(await evaluate("document.querySelector('#stats-bar .stat:last-child .stat-val').textContent"), 'yes');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.import-link')).every(n => n.__data__.sourceNode !== n.__data__.targetNode)"), true);
  assert.equal(await evaluate("document.querySelectorAll('.contributor-chip').length"), 2);
  await evaluate("click('btn-export'); click('btn-combined')");
  const own = await csv('fb_social_graph.csv');
  assert.equal(own.length, 130);
  assert.ok(own.every(e => e.fromId === owner));
  assert.equal(own[0].toName, attackName);
  assert.equal((await csv('fb_all_rankings.csv')).length, 134);
  await evaluate("document.querySelector('.chip-remove').click()");
  await waitFor("document.querySelectorAll('.import-link').length === 1");
  assert.equal(await evaluate("document.querySelector('.chip-remove').dataset.id"), '2');
  console.log('PASS ID-based reciprocal and distinct homonym links, removal, owner and combined CSV downloads');

  await evaluate(`
    window.effects = { share: 0, clipboard: 0, download: 0 };
    const deny = async key => {
      effects[key]++;
      throw new DOMException('denied', 'NotAllowedError');
    };
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: () => deny('share') });
    Object.defineProperty(navigator, 'clipboard', { value: { write: () => deny('clipboard') } });
    const clickLink = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      effects.download++;
      clickLink.call(this);
    };
    window.written = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, ...at) {
      written.push({ text, house: this.font.includes('px "Shantell Sans",') && document.fonts.check(this.font.split(',')[0], text) });
      fillText.call(this, text, ...at);
    };
    window.words = Array.from(document.querySelectorAll('#chart-graph text'), n => n.textContent);
    click('btn-share');
  `);
  const png = await downloaded('affinity_orbit.png');
  assert.equal(await evaluate("written.length === words.length + 2 && words.every((w, i) => w === written[i].text) && written.every(w => w.house)"), true);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(await evaluate('effects'), { share: 1, clipboard: 1, download: 1 });
  assert.equal(await evaluate("el('toast').textContent"), 'Graph download started.');
  await evaluate("click('btn-zh'); click('btn-en'); window.dispatchEvent(new Event('resize'))");
  await waitFor('started >= 6');
  assert.equal(await evaluate('live.size'), 1);
  const legacy = 'Rank,Name,Profile ID,Score\n1,Contact 3,3,50';
  await evaluate(`importText(${JSON.stringify(legacy)})`);
  await waitFor("el('import-modal').open");
  assert.equal(await evaluate("el('import-modal-select').options[0].textContent"), attackName + ' · 1');
  assert.equal(await evaluate("el('import-modal-select').options[1].value"), '2');
  assert.equal(await evaluate("el('import-modal-select').options.length"), 100);
  await evaluate("window.dispatchEvent(new Event('resize')); click('btn-clear'); click('import-modal-confirm')");
  await sleep(250);
  assert.equal(await evaluate(`!el('import-modal').open && !el('source-input').value && !el('search-input').value &&
    !el('import-modal-select').options.length && !el('contributors').childNodes.length && !el('toast').textContent &&
    !document.querySelector('main svg,tbody,.d3-tooltip') && !document.body.textContent.includes('Contact 130') && !live.size`), true);
  console.log('PASS native and clipboard denial, PNG download, simulation disposal, modal and resize cleanup');

  async function expectRejection(text, reason) {
    await evaluate(`analyseSource(${JSON.stringify(text)})`);
    await waitFor("!!el('error-msg').textContent || !!document.querySelector('tbody')");
    assert.match(await evaluate("el('error-msg').textContent"), reason);
    await evaluate("click('btn-export'); click('btn-combined')");
    assert.equal(await evaluate("!document.querySelector('main svg,tbody') && !el('contributors').childNodes.length"), true);
    assert.deepEqual(await evaluate('effects'), { share: 1, clipboard: 1, download: 1 });
  }
  for (const id of ['"701"', '/* viewer */ 701', '// viewer\n 701']) {
    await expectRejection(inlineSource(id) + source('702'), /Multiple account IDs/);
  }
  console.log('PASS mixed inline and JSON accounts rejected by the shipped worker');

  for (const [, script] of inlineConfigs) {
    const first = '<script>' + script + '</script>' + contactsBlock;
    const second = source('702');
    await expectRejection(first + second, /Multiple account IDs/);
    await expectRejection(second + first, /Multiple account IDs/);
  }
  await expectRejection(source('702') + '<script>const broken = /unterminated;</script>', /invalid inline script/);
  console.log('PASS inline declarations, assignments, computed keys and descriptors in both orders, invalid scripts block exports');

  for (const [, script] of ambiguousConfigs) {
    await expectRejection(source('702') + '<script>' + script + '</script>' + contactsBlock, /Cannot verify an account ID/);
  }
  console.log('PASS unresolved keys and values, shadowing, destructuring and updates block both exports');

  const measurements = base => '<span>USER_ID:701</span><script>' + JSON.stringify({
    USER_ID: '702', bootstrap_keywords: { edges: [keyword('701', 'Equal', base, 0.682), keyword('703', 'Other', 0.1)] },
  }) + '</script>';
  for (const bad of ['1e309', '1e-400']) await expectRejection(measurements(bad), /Bootstrap measurement/);
  await evaluate(`analyseSource(${JSON.stringify(measurements(0.564))})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 2");
  assert.equal(await evaluate("document.querySelector('tbody tr').dataset.id"), '701');
  assert.equal(await evaluate("document.querySelector('tbody tr td:last-child').textContent"), 'no');
  console.log('PASS visible owner text ignored, overflow and underflow rejected, exact threshold marked No');

  await evaluate(`analyseSource(${JSON.stringify(source())})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 3");
  const stalled = worker;
  await evaluate(`File.prototype.stream = function() {
    self.streamStarted = true;
    return new ReadableStream({ start() {} });
  }; true`, stalled.sessionId);
  await evaluate(`importText(${JSON.stringify(imported)})`);
  await until(() => evaluate('self.streamStarted', stalled.sessionId), 'in-flight worker file stream');
  assert.ok(!destroyed.has(stalled.targetId));
  await evaluate(`analyseSource(${JSON.stringify(source('888', 4))})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 4");
  assert.notEqual(worker.targetId, stalled.targetId);
  await until(() => destroyed.has(stalled.targetId), 'termination of the stalled worker target');
  assert.equal(await evaluate("el('btn-combined').hidden && !el('contributors').childNodes.length"), true);
  await evaluate(`importText(${JSON.stringify(legacy)})`);
  await waitFor("el('import-modal').open");
  await evaluate(`
    el('import-modal-select').value='2';
    el('import-modal-select').dispatchEvent(new Event('change'));
    click('import-modal-confirm');
  `);
  await waitFor("document.querySelector('.chip-remove')?.dataset.id === '2'");
  await evaluate(`
    window.effects = { share: 0, clipboard: 0, download: 0 };
    HTMLCanvasElement.prototype.toBlob = callback => { window.releaseBlob = callback; };
    click('btn-share');
  `);
  await waitFor('!!window.releaseBlob');
  const capturing = worker;
  await evaluate(`
    click('btn-clear');
    releaseBlob(new Blob(['late']));
    analyseSource(${JSON.stringify(source('777', 5))});
    click('btn-clear');
  `);
  await until(() => destroyed.has(capturing.targetId), 'termination after Clear');
  assert.deepEqual(await evaluate('effects'), { share: 0, clipboard: 0, download: 0 });
  assert.equal(await evaluate("!live.size && !document.querySelector('main svg,tbody') && !el('toast').textContent"), true);
  console.log('PASS stalled worker termination, legacy confirmation and no late share, clipboard or download after Clear');

  await evaluate(`analyseSource(${JSON.stringify(source('777', 50))})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 50");
  await evaluate(`
    const dense = [];
    for (let i = 1; i <= 50; i++) {
      for (let j = 1; j <= 50; j++) {
        if (i !== j) dense.push([j, 'Source', i, 'Target', j, '', 50, 'NO'].join(','));
      }
    }
    importText(${JSON.stringify(header)} + dense.join('\\n') + ('\\n' + dense.at(-1)).repeat(50000));
  `);
  await waitFor("document.querySelectorAll('.import-link').length === 2450");
  assert.equal(await evaluate("el('import-status').textContent.includes('50000')"), true);
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.import-link')).every(n => /^M/.test(n.getAttribute('d')) && !/NaN|Infinity/.test(n.getAttribute('d')))"), true);
  assert.equal(await evaluate("live.size"), 0);
  await evaluate(`click('btn-combined'); analyseSource(${JSON.stringify(source('478', 6))})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 6");
  assert.deepEqual(await evaluate('effects'), { share: 0, clipboard: 0, download: 0 });
  await evaluate(`
    HTMLAnchorElement.prototype.click = function() { this.download = 'new-account.csv'; clickLink.call(this); };
    click('btn-export');
  `);
  const fresh = await csv('new-account.csv');
  assert.equal(fresh.length, 6);
  assert.ok(fresh.every(e => e.fromId === '478'));
  assert.deepEqual(await evaluate('csp'), []);
  console.log('PASS dense 2,450-link rendering, 50,000 duplicates and isolated replacement export');

  await send('Page.navigate', { url: local + 'index.html' });
  await waitFor("location.protocol === 'file:' && document.readyState === 'complete' && !!window.d3");
  await evaluate(`analyseSource(${JSON.stringify(source())})`);
  await waitFor("document.querySelectorAll('tbody tr').length === 3");
  assert.ok(requests.has('dist/app.js'));
  assert.ok(requests.has('vendor/ShantellSans-Latin.woff2'));
  assert.ok(requests.has('fonts/Iansui-subset.woff2'));
  assert.deepEqual(await evaluate('csp'), []);
  assert.deepEqual(violations, []);
  console.log('PASS offline and file:// analysis, zero post-load HTTP requests, CSP violations or browser errors');
} finally {
  if (browser.exitCode === null && !browser.signalCode && browser.pid) {
    await send('Browser.close').catch(() => {});
    const timeout = setTimeout(() => browser.kill(), 3000);
    await closed;
    clearTimeout(timeout);
  }
  server.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
