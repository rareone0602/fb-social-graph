import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Worker } from 'node:worker_threads';
import { readCSV } from '../js/csv.js';
import { ambiguousConfigs, contactsBlock, inlineConfigs, inlineSource, keyword, source } from './fixtures.js';

// Use the exact worker Blob shipped in dist, including esbuild's string
// escaping. Only the browser message port needs a Node adapter.
const bundle = readFileSync('dist/app.js', 'utf8');
const blob = bundle.match(/new Blob\(\[`[\s\S]*?`\], \{ type: "text\/javascript" \}\)/);
assert.ok(blob, 'Expected the embedded worker in dist/app.js');
const workerCode = await runInNewContext(blob[0], { Blob }).text();

async function analyse(source) {
  const worker = new Worker(`
    const { parentPort } = require('node:worker_threads');
    globalThis.self = { postMessage: data => parentPort.postMessage(data) };
    ${workerCode}
    parentPort.on('message', data => self.onmessage({ data }));
  `, { eval: true });
  async function request(type, fields) {
    const reply = once(worker, 'message', { signal: AbortSignal.timeout(5000) });
    worker.postMessage({ type, generation: 1, ...fields });
    return (await reply)[0];
  }
  try {
    const result = await request('analyse', { source });
    if (result.type !== 'ready') return result;
    const exported = await request('export', { combined: false });
    assert.equal(exported.type, 'export');
    const rows = [];
    await readCSV(exported.blob, 'utf-8', row => rows.push(row));
    return { ...result, rows };
  } finally {
    await worker.terminate();
  }
}

test('shipped worker rejects mixed accounts across comments in inline owner fields', async () => {
  for (const field of [
    'USER_ID: /* viewer */ 701',
    '"USER_ID": // viewer\r\n "701"',
    "'USER_ID' /* key */ : // USER_ID:702\n /* viewer */ '701'",
    'USER_ID: // viewer\u2028 701',
  ]) {
    const inline = inlineSource('701').replace('"USER_ID":701', field);
    for (const mixed of [inline + source('702'), source('702') + inline]) {
      const result = await analyse(mixed);
      assert.equal(result.type, 'error', field);
      assert.equal(result.operation, 'analyse');
      assert.match(result.message, /Multiple account IDs/);
    }
    const single = await analyse(inline);
    assert.equal(single.type, 'ready');
    assert.deepEqual(single.rows.map(e => [e.fromId, e.toId]), [['701', '703']]);
  }
});

for (const [name, script] of inlineConfigs) {
  test('shipped worker finds the owner with ' + name + ' and rejects both mixed orders', async () => {
    const first = '<script>' + script + '</script>' + contactsBlock;
    const second = source('702', 1);
    for (const mixed of [first + second, second + first]) {
      const result = await analyse(mixed);
      assert.equal(result.type, 'error');
      assert.equal(result.operation, 'analyse');
      assert.match(result.message, /Multiple account IDs/);
    }
    const single = await analyse(first);
    assert.equal(single.type, 'ready');
    assert.deepEqual(single.rows.map(e => [e.fromId, e.toId]), [['701', '703']]);
  });
}

const inbox = ids => '<script>' + JSON.stringify(ids.map(id => ({
  __typename: 'XFBInboxTrayRankedContact', id, name: 'Contact ' + id,
}))) + '</script>';

for (const [name, script] of ambiguousConfigs) {
  test('shipped worker rejects ' + name + ' before attributing contacts', async () => {
    const config = '<script>' + script + '</script>';
    for (const [contacts, other] of [
      [contactsBlock, source('702', 1)],
      [inbox(['701', '703']), '<script>{"USER_ID":"702"}</script>' + inbox(['704'])],
    ]) {
      const first = config + contacts;
      for (const input of [first, first + other, other + first]) {
        const result = await analyse(input);
        assert.equal(result.type, 'error');
        assert.equal(result.operation, 'analyse');
        assert.match(result.message, /Cannot verify an account ID/);
      }
    }
  });
}

test('shipped worker checks direct and computed owners before exporting inbox contacts', async () => {
  const second = '<script>{"USER_ID":"702"}</script>' + inbox(['704']);
  for (const config of ['window.config.USER_ID = 701', 'window.config = {["USER_"+"ID"]:701}']) {
    const first = '<script>' + config + '</script>' + inbox(['701', '703']);
    for (const mixed of [first + second, second + first]) {
      const result = await analyse(mixed);
      assert.equal(result.type, 'error');
      assert.match(result.message, /Multiple account IDs/);
    }
    const single = await analyse(first);
    assert.equal(single.type, 'ready');
    assert.deepEqual(single.rows.map(e => [e.fromId, e.toId, e.origin]), [['701', '703', 'inbox']]);
  }
});

test('shipped worker keeps all writes, exact digits and conflicts within one inline script', async () => {
  const script = `var USER_ID = 9_007_199_254_740_993;
    config.USER_ID = 9_007_199_254_740_993;
    config["USER_" + "ID"] = "900719925474099" + 3;
    Object.defineProperty(config, "USER_ID", {...{value: 9007199254740993n}});`;
  const single = await analyse('<script>' + script + '</script>' + contactsBlock);
  assert.equal(single.type, 'ready');
  assert.deepEqual(single.rows.map(e => e.fromId), ['9007199254740993', '9007199254740993']);
  const conflict = await analyse('<script>' + script + 'config.USER_ID = 9007199254740992;</script>' + contactsBlock);
  assert.equal(conflict.type, 'error');
  assert.match(conflict.message, /Multiple account IDs/);
});

test('shipped worker ignores JS decoys, reads exact module IDs and never runs scripts', async () => {
  const script = `<script type="module">
    const pattern = /USER_ID:710/;
    const text = \`USER_ID:711 \${6 / 2}\`;
    const { name: viewer } = anotherObject;
    const data = config.USER_ID;
    const key = 'USER_ID';
    function unrelated(key) { return other[key]; }
    { const key = 'OTHER'; other.name = key; }
    other["USER_" + "IDS"] = 712;
    Object.defineProperty(config, "OTHER", {value: 713});
    throw new Error('Do not execute pasted code');
    export const config = { ["USER_ID"]: 9007199254740993 };
  </script>`;
  const result = await analyse(script + contactsBlock);
  assert.equal(result.type, 'ready');
  assert.deepEqual(result.rows.map(e => e.fromId), ['9007199254740993', '9007199254740993']);
});

test('shipped worker rejects malformed scripts and unresolved owner values without echoing source', async () => {
  for (const invalid of [
    '<script>const privateMarker = /unterminated; window.config = {USER_ID:701};</script>',
    '<script>window.config = {USER_ID:701}; const privateMarker = ;</script>',
    '<script>window.config = {USER_ID:privateMarker};</script>',
    '<script>config["USER_" + "ID"] = privateMarker();</script>',
    '<script>var USER_ID = `70${privateMarker}`;</script>',
    '<script>USER_ID += 701;</script>',
    '<script>USER_ID = 9007199254740991 + 1;</script>',
    '<script>USER_ID = 700n + 1;</script>',
    '<script>Object.defineProperty(config, "USER_ID", {get: privateMarker});</script>',
    '<script>Object.defineProperty(config, "USER_ID", {value: 702, ...privateMarker});</script>',
    '<script>Object.assign(config, {USER_ID:privateMarker});</script>',
    '<script>{"USER_ID":7.01e2}</script>',
    '<script>const privateMarker = {USER_ID:701}',
  ]) {
    const result = await analyse(source('702') + contactsBlock + invalid);
    assert.equal(result.type, 'error');
    assert.equal(result.operation, 'analyse');
    assert.doesNotMatch(result.message, /privateMarker|701|702/);
  }
});

test('shipped worker ignores visible HTML, commented scripts and owner-like strings', async () => {
  const noise = `<span>USER_ID:701</span>
    <!-- <script>window.cfg = { USER_ID: 710 }</script> -->
    <div title="<script>USER_ID:711</script>"></div>
    <textarea><script>USER_ID:712</script></textarea>
    <script>/* USER_ID:713 */ const message = 'USER_ID:714'; // USER_ID:715
    </script>`;
  const contacts = '<script>' + JSON.stringify({ bootstrap_keywords: { edges: [
    keyword('701', 'USER_ID:716', 2), keyword('703', 'Other', 1),
  ] } }) + '</script>';
  for (const text of ['<span>USER_ID:701</span>', noise]) {
    const unknown = await analyse(text + contacts);
    assert.equal(unknown.type, 'ready');
    assert.deepEqual(unknown.rows.map(e => [e.fromId, e.toId]), [['', '701'], ['', '703']]);
    const known = await analyse(text + contacts + '<script>{"USER_ID":702}</script>');
    assert.equal(known.type, 'ready');
    assert.deepEqual(known.rows.map(e => e.fromId), ['702', '702']);
  }
});

test('shipped worker rejects out-of-range or rounded bootstrap tokens before ranking', async () => {
  for (const literal of ['1e309', '1e-400', '1e999999999999999999999', '1.00000000000000001']) {
    for (const feature of ['16173', '16174']) {
      const info = feature === '16173' ? `{"features":{"16173":${literal}}}`
        : `{"features":{"16173":1,"16174":${literal}}}`;
      const invalid = keyword('1', 'Invalid', 1);
      // A bad multiplier on a lower duplicate must also fail closed.
      const other = keyword(feature === '16173' ? '2' : '1', 'Other', 2);
      for (const nested of [false, true]) {
        invalid.node.item_logging_info = nested ? info : 'RAW_INFO';
        const json = JSON.stringify({ USER_ID: '701', bootstrap_keywords: { edges: [other, invalid] } })
          .replace('"RAW_INFO"', info);
        const result = await analyse(json);
        assert.equal(result.type, 'error', feature + ' ' + literal);
        assert.equal(result.operation, 'analyse');
        assert.match(result.message, /Bootstrap measurement/);
      }
    }
  }
});

test('shipped worker compares the active threshold exactly and exports equality as NO', async () => {
  const edges = [
    keyword('1', 'Equal', 0.564, 0.682),
    keyword('2', 'Below', 0.564, 0.6819999999999999),
    keyword('3', 'Above', 0.564, 0.6820000000000002),
    keyword('4', 'Exponent', '5.640e-1', '682e-3'),
    keyword('5', 'Absent', 0.564),
    keyword('6', 'Zero', 0.564, '0e-400'),
  ];
  const result = await analyse(JSON.stringify({ bootstrap_keywords: { edges } }));
  assert.equal(result.type, 'ready');
  const flags = [false, false, true, false, null, false];
  assert.deepEqual(result.page.rows.map(p => p.active), flags);
  assert.deepEqual(result.rows.map(e => e.active), flags);
  assert.deepEqual(result.view.counts, { yes: 1, no: 4, unknown: 1 });
});
