import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildBundle } from '../scripts/build.js';
import { Session } from '../js/session.js';
import { shareGraph } from '../js/share.js';
import { parseFacebookSource } from '../js/parser.js';
import { GraphStore } from '../js/store.js';
import { file, source, header } from './fixtures.js';

test('shipped app and embedded worker match a complete in-memory rebuild byte for byte', async () => {
  const shipped = readFileSync('dist/app.js');
  assert.ok(shipped.equals(await buildBundle()), 'Run npm run build to regenerate dist/app.js.');
  assert.ok(shipped.includes(readFileSync('vendor/LICENSE-Acorn')));
  const acorn = createHash('sha256').update(readFileSync('vendor/acorn-8.17.0.mjs')).digest('hex');
  assert.equal(acorn, '1cbcbf252a5800e496dc505c706f309a9dd4e1789392e12963c77ae9497ff6f7');
});

test('P0.1 / P0.3 local runtime assets and CSP, no HTML sinks, event attributes or avatar loads', () => {
  const html = readFileSync('index.html', 'utf8');
  for (const rule of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'none'", "worker-src blob:", "base-uri 'none'"]) {
    assert.ok(html.includes(rule), rule);
  }
  assert.doesNotMatch(html, /unsafe-|\son\w+\s*=|\sstyle=|<(?:script|link|img)[^>]+(?:https?:)?\/\//i);
  const css = readFileSync('css/style.css', 'utf8');
  assert.doesNotMatch(css, /@import|url\(['"]?(?:https?:)?\/\//);
  const code = readdirSync('js').filter(name => name.endsWith('.js')).map(name => readFileSync('js/' + name, 'utf8')).join('\n');
  assert.doesNotMatch(code, /innerHTML|outerHTML|DOMParser|insertAdjacentHTML|document\.write|\.html\(|img_url|link_url|\.append\(['"]image|\bfetch\(|XMLHttpRequest/);
  const digest = createHash('sha256').update(readFileSync('vendor/d3-7.9.0.min.js')).digest('hex');
  assert.equal(digest, 'f2094bbf6141b359722c4fe454eb6c4b0f0e42cc10cc7af921fc158fceb86539');
});

class WorkerDouble {
  postMessage(message) { this.last = message; }
  terminate() { this.terminated = true; }
}

test('P0.2 stale analysis, file, error and export callbacks cannot cross generations', () => {
  const session = new Session();
  const first = new WorkerDouble();
  const results = [];
  const signal = session.start(first, data => results.push(data.type), assert.fail);
  session.send('analyse', { source: source() });
  const generation = first.last.generation;
  const late = first.onmessage, lateError = first.onerror;
  session.clear();
  assert.equal(first.terminated, true);
  assert.equal(signal.aborted, true);
  assert.equal(first.onmessage, null);
  late({ data: { type: 'ready', generation } });
  lateError();
  const next = new WorkerDouble();
  session.start(next, data => results.push(data.type), assert.fail);
  session.send('analyse', { source: source('500') });
  assert.notEqual(next.last.generation, generation);
  late({ data: { type: 'export', generation } });
  late({ data: { type: 'updated', generation } });
  next.onmessage({ data: { type: 'export', generation } });
  next.onmessage({ data: { type: 'ready', generation: next.last.generation } });
  assert.deepEqual(results, ['ready']);
  session.start(new WorkerDouble(), assert.fail, assert.fail);
  assert.ok(next.terminated);
});

test('P0.2 account replacement cannot inherit rankings, even with the same friends', async () => {
  const a = new GraphStore(parseFacebookSource(source('880')));
  a.commit(await a.stage(file(header + '1,A,1,B,2,0.123,100,YES'), 'utf-8'));
  assert.equal([...a.edges(true)].length, 4);
  const b = new GraphStore(parseFacebookSource(source('881')));
  assert.equal(b.view().sources, 0);
  assert.equal(b.view().links.length, 0);
  assert.ok([...b.edges(true)].every(e => e.fromId === '881'));
});

function sharing(platform) {
  const controller = new AbortController();
  const saved = [];
  const args = {
    platform, title: 'Graph', signal: controller.signal, Item: class {},
    capture: async () => file('synthetic'), download: (_, filename) => saved.push(filename),
  };
  return { controller, saved, args };
}

test('P1.8 denied native or clipboard access and absent APIs visibly fall back to PNG download', async () => {
  const deny = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  for (const platform of [{}, { clipboard: { write: deny } }, { canShare: () => true, share: deny, clipboard: { write: deny } }]) {
    const { args, saved } = sharing(platform);
    assert.equal(await shareGraph(args), 'toastSaved');
    assert.deepEqual(saved, ['affinity_orbit.png']);
  }
  const { args, saved } = sharing({ clipboard: { write: async () => {} } });
  assert.equal(await shareGraph(args), 'toastCopied');
  assert.deepEqual(saved, []);
});

test('P1.8 intentional native cancellation never copies or downloads', async () => {
  const { args, saved } = sharing({
    canShare: () => true,
    share: async () => { throw new DOMException('Cancelled', 'AbortError'); },
    clipboard: { write: assert.fail },
  });
  assert.equal(await shareGraph(args), undefined);
  assert.deepEqual(saved, []);
});

test('P1.8 Clear during capture, native share or clipboard rejection suppresses late effects', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const pending = sharing({ share: assert.fail, canShare: assert.fail });
  pending.args.capture = () => promise;
  const operation = shareGraph(pending.args);
  pending.controller.abort();
  resolve(file('late'));
  await operation;
  assert.deepEqual(pending.saved, []);
  for (const native of [true, false]) {
    const { args, saved, controller } = sharing({});
    const reject = async () => { controller.abort(); throw new Error('denied'); };
    args.platform = native ? { canShare: () => true, share: reject, clipboard: { write: assert.fail } } : { clipboard: { write: reject } };
    await shareGraph(args);
    assert.deepEqual(saved, []);
  }
});
