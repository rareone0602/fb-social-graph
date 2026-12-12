import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFacebookSource, normalise } from '../js/parser.js';
import { exportCSV, readCSV } from '../js/csv.js';
import { identifier, profileURL } from '../js/identity.js';
import { GraphStore, PAGE_SIZE } from '../js/store.js';
import { attackName, owner, keyword, source, inlineSource, header, file } from './fixtures.js';

const store = (n = 3) => new GraphStore(parseFacebookSource(source(owner, n)));
async function merge(graph, rows) {
  return graph.commit(await graph.stage(file(header + rows), 'utf-8'));
}
async function decode(input, encoding = 'utf-8') {
  const rows = [];
  await readCSV(input, encoding, edge => rows.push(edge));
  return rows;
}

test('P0.1 / P0.3 parse without DOM, discard remote assets, build only canonical HTTPS profiles', () => {
  const result = parseFacebookSource(source());
  assert.equal(result.profiles.length, 3);
  assert.equal(result.selfId, owner);
  assert.equal(result.selfName, 'Owner & Co');
  assert.equal(result.profiles[0].name, attackName);
  assert.doesNotMatch(JSON.stringify(result), /avatar|portrait|javascript:|imgUrl|linkUrl/);
  assert.equal(profileURL(owner), 'https://www.facebook.com/profile.php?id=' + owner);
  for (const id of ['12?next=x', '//facebook.com', 'javascript:alert(1)', '1\n', '" autofocus', null, 7]) {
    assert.equal(profileURL(id), null);
  }
  assert.equal(identifier(9007199254740992), '');
  assert.equal(identifier('001'), '001');
});

test('P0.2 check every inline and JSON account before returning any relationships', () => {
  for (const inline of [inlineSource('"701"'), inlineSource('701'), inlineSource('701').replace('"USER_ID"', 'USER_ID')]) {
    for (const mixed of [inline + source('702'), source('702') + inline]) {
      assert.throws(() => parseFacebookSource(mixed), /Multiple account IDs/);
    }
    const { selfId, profiles } = parseFacebookSource(inline + source('701', 1));
    assert.equal(selfId, '701');
    assert.deepEqual(profiles.map(p => p.profileId), ['703', '1']);
  }
  assert.throws(() => parseFacebookSource(inlineSource('701') + inlineSource('702')), /Multiple account IDs/);
  assert.throws(() => parseFacebookSource(String.raw`{"USER_ID":701,"\u0055SER_ID":"702"}`), /Multiple account IDs/);
});

test('P0.2 inline and JSON owner keys agree, including escaped keys and overwritten values', () => {
  const exact = String.raw`<script>{"\u0041CCOUNT_ID":9007199254740993}</script>`;
  const same = '<script>config.USER_ID = "9007199254740993"</script>';
  assert.equal(parseFacebookSource(exact + same).selfId, '9007199254740993');
  assert.throws(() => parseFacebookSource(exact + inlineSource('9007199254740992')), /Multiple account IDs/);
  assert.throws(() => parseFacebookSource('{"ACCOUNT_ID":701,"ACCOUNT_ID":702}'), /Multiple account IDs/);
  assert.throws(() => parseFacebookSource('<script>USER_ID = 70 + 1; ACCOUNT_ID = 701;</script>'), /Multiple account IDs/);
  for (const key of ['ACCOUNT_ID', 'USER_ID']) {
    for (const value of ['null', 'true', '{}', '[701]']) {
      const invalid = `{"${key}":${value},"${key}":702}`;
      assert.throws(() => parseFacebookSource(invalid), /Cannot verify an account ID/);
    }
  }
  assert.equal(parseFacebookSource('{"id":701,"ent_id":702,"name":"ACCOUNT_ID"}').selfId, '');
});

test('P0.2 reject non-literal owner writes and bindings at any pattern depth', () => {
  for (const key of ['USER_ID', 'ACCOUNT_ID']) {
    for (const script of [
      'const id = 701; config.KEY = id;',
      'const id = "701"; config = {KEY: "7" + id};',
      'config = {KEY};',
      'const KEY = getViewer();',
      'let KEY;',
      'const {user: [KEY = 701]} = source;',
      '({user: {...config.KEY}} = data);',
      '[, ...KEY] = values;',
      'function put({["KEY"]: alias}) {}',
      'function put(KEY = 701) {}',
      'const put = KEY => KEY;',
      'try {} catch (KEY) {}',
      'for (config.KEY of users) {}',
      'for (let KEY in users) {}',
      'for (var KEY = 702 in {701:true}) {}',
      'class Config { static KEY = id; }',
      'class Config { get KEY() { return 701; } }',
      'delete config?.KEY;',
      'Reflect.set(config, "KEY", id);',
      'Object.defineProperty(config, "KEY", {value: 701, [name]: 702});',
      'Object.defineProperty(config, "KEY", {value: 701, get: read});',
      'config.KEY = 0701;',
      'config.KEY = 9007199254740991 + 1;',
      'config.KEY = "90" + 9007199254740993;',
      'config.KEY = 700n + 1;',
      'config.KEY = (log(), 701);',
    ]) {
      const text = '<script>' + script.replaceAll('KEY', key) + '</script>';
      assert.throws(() => parseFacebookSource(text), /Cannot verify an account ID/, text);
    }
    const imported = `<script type="module">import { id as ${key} } from "config";</script>`;
    assert.throws(() => parseFacebookSource(imported), /Cannot verify an account ID/);
  }
});

test('P0.2 a computed write key must be literal even in a nested target or descriptor', () => {
  for (const script of [
    'other[key] = 701;', 'other[getKey()]++;', 'delete config[key];',
    '({[key]: name} = data);', '[config[key]] = data;',
    'Object.assign(config, {[key]: 701});', 'Object.defineProperty(config, ...args);',
    'Reflect.defineProperty(config, key, {value:701});', 'Reflect.set(config, key, 701);',
    'window.Object.defineProperty(config, key, {value:701});',
    'globalThis.Reflect.set(config, "ACCOUNT_ID", id);',
  ]) {
    assert.throws(() => parseFacebookSource('<script>' + script + '</script>'), /Cannot verify an account ID/, script);
  }
});

test('P0.2 every reflective writer checks literal, missing and unresolved arguments through wrappers', () => {
  const parse = code => parseFacebookSource('<script>' + code + '</script>').selfId;
  const writers = [
    ['Reflect.set', 'cfg, KEY, ID'],
    ['Reflect.defineProperty', 'cfg, KEY, {value:ID}'],
    ['Object.defineProperty', 'cfg, KEY, {value:ID}'],
    ['Object.defineProperties', 'cfg, {[KEY]:{value:ID}}'],
    ['Object.assign', 'cfg, {[KEY]:ID}'],
    ['Object.fromEntries', '[[KEY, ID]]'],
  ];
  for (const [method, args] of writers) {
    const [receiver, name] = method.split('.');
    for (const template of [
      `(${receiver}?.${name})(${args})`,
      `(0, (0, window?.${receiver}).${name})(${args})`,
      `${method}.call(null, ${args})`,
      `${method}["apply"](null, [${args}])`,
      `${method}.bind(null, ${args})()`,
      `Reflect.apply((0, ${method}), null, [${args}])`,
    ]) {
      const script = (key, value) => template.replace('ID', value).replace('KEY', key);
      for (const key of ['"USER_ID"', '"ACCOUNT_ID"']) {
        assert.equal(parse(script(key, '9007199254740993')), '9007199254740993', template);
        assert.throws(() => parse(script(key, 'getViewer()')), /Cannot verify an account ID/, template);
      }
      assert.throws(() => parse(script('key', '701')), /Cannot verify an account ID/, template);
    }
    assert.throws(() => parse(method + '.apply(null, args)'), /Cannot verify an account ID/, method);
  }
});

test('P0.2 descriptor and entry sources retain overwritten IDs and reject unknown fields', () => {
  const parse = code => parseFacebookSource('<script>' + code + '</script>').selfId;
  assert.equal(parse('Object.defineProperties(cfg, Object.fromEntries([["USER_ID",{value:701}]]))'), '701');
  assert.equal(parse('Object.assign(cfg, Object?.fromEntries([["USER_ID",701]]))'), '701');
  assert.equal(parse('Object.defineProperty(cfg, ""+"USER_ID", Object.fromEntries([["value",701]]))'), '701');
  for (const script of [
    'Object.fromEntries([["USER_ID",701],["USER_ID",702]])',
    'Object.defineProperties(cfg, {USER_ID:{value:701}, ...{USER_ID:{value:702}}})',
    'Object.assign(cfg, {USER_ID:701}, Object.fromEntries([["USER_ID",702]]))',
    '(cfg.USER_ID = 701, Reflect.set)(cfg,"ACCOUNT_ID",702)',
  ]) assert.throws(() => parse(script), /Multiple account IDs/, script);
  for (const script of [
    'Object.fromEntries(entries)', 'Object.fromEntries([pair])', 'Object.fromEntries([["USER_ID"]])',
    'Object.fromEntries([[...pair]])', 'Object.fromEntries([,])', 'Object.assign(cfg, {...source})',
    'Object.defineProperties(cfg, {USER_ID:{get: read}})', 'Object.defineProperties(cfg, {USER_ID:descriptor})',
    'Reflect.set.bind(null, cfg, "USER_ID")', '(0, Reflect.set).apply(null, [cfg, ...rest])',
    'Reflect.set.call(null, cfg, (0,"USER_ID"), 701)', 'Reflect.set(cfg, "USER_ID", (0,701))',
  ]) assert.throws(() => parse(script), /Cannot verify an account ID/, script);
});

test('P0.2 allow ordinary reads while rejecting unverified owner keys passed as data', () => {
  const parse = code => parseFacebookSource('<script>' + code + '</script>').selfId;
  assert.equal(parse(`
    const data = cfg[enabled ? "USER_ID" : "ACCOUNT_ID"];
    const same = name === "USER_ID", more = cfg["USER_ID" + "S"];
    const owner = Reflect.get.apply(Reflect, args);
    const reads = [cfg?.["USER_ID"], Object.getOwnPropertyDescriptor(cfg, "ACCOUNT_ID")];
    if (Object.prototype.hasOwnProperty.call(cfg, "USER_ID")) log(Reflect.get(...args));
    function run(fn, args) { return fn.apply(null, args); }
    run(callback, [{USER_ID: 701}, /ACCOUNT_ID/]);
  `), '701');
  for (const script of [
    'const alias = "USER_" + "ID"', 'const options = {key: "USER_ID"}',
    'const key = `ACCOUNT_ID`', 'new Map([["USER_ID",701]])', 'send(cfg, ["USER_ID",701])',
    'const read = cfg[unknown("USER_ID",701)]', 'helper.call(null,cfg,"ACCOUNT_ID",701)',
    'Reflect.set(cfg, "USER_ID", 701); unknown("USER_ID",702)',
    String.raw`unknown(cfg, "\u0055SER_ID", 701)`,
  ]) assert.throws(() => parse(script), /Cannot verify an account ID/, script);
});

test('P1.2 numeric inline owners are excluded before ranking, including unsafe integers', () => {
  for (const id of ['701', '9007199254740993']) {
    const result = parseFacebookSource(inlineSource('701').replaceAll('701', id));
    assert.equal(result.selfId, id);
    assert.equal(result.selfName, 'Self');
    assert.deepEqual(result.profiles.map(p => [p.profileId, p.rank]), [['703', 1]]);
  }
});

test('P0.2 / P1.2 ignore owner-like text and retain deep, escaped numeric fields', () => {
  const contact = String.raw`{"__typename":"XFBInboxTrayRankedContact","\u0069d":9007199254740993,"name":"USER_ID:701"}`;
  const deep = '['.repeat(6000) + contact + ']'.repeat(6000);
  const inline = String.raw`<script>/* USER_ID:701 */ window.config = {"\u0055SER_ID":"7\u00302"};</script>`;
  const { selfId, profiles } = parseFacebookSource(inline + '<script>' + deep + '</script>');
  assert.equal(selfId, '702');
  assert.deepEqual(profiles.map(p => [p.profileId, p.name]), [['9007199254740993', 'USER_ID:701']]);
  assert.equal(parseFacebookSource(contact).selfId, '');
  assert.throws(() => parseFacebookSource(inline + source('701')), /Multiple account IDs/);
});

test('P1.2 decode escaped JSON keys before interpreting adjacent large IDs', () => {
  const ownerBlock = String.raw`<script>{"\u0055SER_ID":9007199254740994}</script>`;
  const inbox = String.raw`<script>[
    {"__typename":"XFBInboxTrayRankedContact","\u0069d":9007199254740994,"name":"Me"},
    {"__typename":"XFBInboxTrayRankedContact","i\u0064":9007199254740992,"name":"First"},
    {"__typename":"XFBInboxTrayRankedContact","i\u0064":9007199254740993,"name":"Second"}
  ]</script>`;
  const keywords = '<script>' + JSON.stringify({ bootstrap_keywords: { edges: [
    keyword('FIRST', 'First', 2), keyword('SECOND', 'Second', 1),
  ] } }).replaceAll('ent_id', 'ent_\\u0069d').replace('bootstrap_keywords', 'bootstrap_\\u006beywords')
    .replace('"FIRST"', '9007199254740992').replace('"SECOND"', '9007199254740993') + '</script>';
  for (const block of [inbox, keywords]) {
    const result = parseFacebookSource(ownerBlock + block);
    assert.equal(result.selfId, '9007199254740994');
    assert.deepEqual(result.profiles.map(p => p.profileId), ['9007199254740992', '9007199254740993']);
  }
  assert.throws(() => parseFacebookSource(inlineSource('701') + ownerBlock), /Multiple account IDs/);
});

test('P1.5 validate before fallback, respect contact boundaries, preserve order and mark proxies unknown', () => {
  const contact = data => ({ __typename: 'XFBInboxTrayRankedContact', ...data });
  const payload = {
    USER_ID: '50',
    bootstrap_keywords: { edges: [keyword('50', 'Me', 9), keyword('99', 'Bad', '4oops'), keyword('98', 'Zero', 0)] },
    inbox: [contact({ id: '1' }), { name: 'Wrong' }, contact({ id: '50', name: 'Me' }),
      contact({ name: 'Forward "quote"', id: '22' }), contact({ id: '22', name: 'Repeated' }),
      contact({ user: { id: '3', name: 'Last' } })],
  };
  const { profiles } = parseFacebookSource(JSON.stringify(payload));
  assert.deepEqual(profiles.map(p => [p.profileId, p.name, p.rank, p.normalised]), [
    ['22', 'Forward "quote"', 1, 100], ['3', 'Last', 2, 0],
  ]);
  for (const p of profiles) {
    assert.equal(p.origin, 'inbox');
    assert.equal(p.rawBase, null);
    assert.equal(p.rawMultiplier, null);
    assert.equal(p.active, null);
  }
  assert.deepEqual(parseFacebookSource('{"bootstrap_keywords":{"edges":[]}}').profiles, []);
  assert.throws(() => parseFacebookSource(JSON.stringify([{ USER_ID: '1' }, { USER_ID: '2' }])), /Multiple/);
});

test('P1.5 highest valid duplicate wins, zero is observed, missing is unknown, ties share first place', () => {
  const payload = { bootstrap_keywords: { edges: [
    keyword('1', 'Low', 0.05), keyword('1', 'Winner', 0.5, 0), keyword('2', 'Second', '0.5'),
    keyword('3', 'Third', 0.5, 0.99), keyword('4', 'Broken', 'Infinity'),
  ] } };
  const { profiles } = parseFacebookSource(JSON.stringify(payload));
  assert.deepEqual(profiles.map(p => [p.name, p.rank, p.normalised, p.active]), [
    ['Winner', 1, 100, false], ['Second', 1, 100, null], ['Third', 1, 100, true],
  ]);
  assert.deepEqual(normalise([{ rawBase: 1 }, { rawBase: 4 }, { rawBase: 4 }]).map(p => p.rank), [1, 1, 3]);
});

test('P1.1 complete rankings include self and outside IDs before top-50 projection', async () => {
  const g = store(55);
  assert.equal(g.view().mutual, null);
  await merge(g, `1,Alex,1,Owner,${owner},0.42,100,YES\r\n2,Alex,1,Sam,55,0.4,80,NO`);
  assert.equal(g.view().mutual, 1);
  assert.equal(g.view().links.length, 0);
  assert.equal(g.rankings.get('1').size, 2);
  const other = store(55);
  await merge(other, `1,A,1,Owner & Co,999,0.5,100,YES\n2,A,1,Owner,${owner},0.4,90,NO\n3,A,1,B,2,0.3,70,NO`);
  assert.equal(other.view().mutual, 0);
  assert.deepEqual(other.view().links.map(e => e.toId), ['2']);
});

test('P1.1 missing or tied winners and inferred identity are inconclusive', async () => {
  for (const rows of [
    `2,A,1,Me,${owner},,89,`,
    `1,A,1,Me,${owner},,100,\n1,A,1,B,2,,100,`,
    `,A,1,Me,${owner},,90,\n,A,1,B,2,,90,`,
    `,A,1,Me,${owner},,90,\n,A,1,B,2,,,`,
  ]) {
    const g = store();
    await merge(g, rows);
    assert.equal(g.view().mutual, null);
  }
  const g = store();
  await merge(g, `,A,1,Me,${owner},,99,\n,A,1,B,2,,90,`);
  assert.equal(g.view().mutual, 1);
  g.profiles[1].rank = 1;
  assert.equal(g.view().mutual, null);
  const inferred = store();
  inferred.commit(await inferred.stage(file('# Exported-By: 1\nRank,Name,Score\n1,Owner & Co,100'), 'utf-8'));
  assert.equal(inferred.view().mutual, null);
});

test('P1.1 duplicate pairs keep the explicit rank in either order and across imports', async () => {
  const row = rank => `${rank},A,1,Me,${owner},,90,`;
  for (const ranks of [[2, ''], ['', 2]]) {
    for (const separate of [false, true]) {
      const g = store();
      const rows = ranks.map(row);
      if (separate) {
        for (const line of rows) await merge(g, line);
      } else {
        assert.deepEqual(await merge(g, rows.join('\n')), { added: 1, skipped: 1, separate: 0 });
      }
      assert.equal(g.view().mutual, null);
      assert.equal([...g.edges(true)].at(-1).rank, 2);
      await assert.rejects(merge(g, row(1)), /Conflicting/);
    }
  }
  for (const ranks of [['', 1, 2], [2, '', 1], [1, 2, '']]) {
    const g = store();
    await assert.rejects(merge(g, ranks.map(row).join('\n')), /Conflicting/);
    assert.equal(g.rankings.size, 0);
  }
  const g = store();
  await merge(g, row('') + '\n,A,1,B,2,,80,');
  await assert.rejects(merge(g, row(2) + '\n,A,1,B,2,,70,'), /Conflicting/);
  assert.equal(g.rankings.get('1').get(owner).rank, null);
  assert.equal(g.view().mutual, 1);
});

test('P1.2 directed ID pairs survive aliases, reject loops and do not merge homonyms', async () => {
  const g = store();
  const result = await merge(g, [
    '1,A,1,A,2,,90,', '1,A,2,A,1,,99,', '1,Alias,1,Self,1,,90,',
    '2,A,1,Contact 3,404,,80,', `1,Me,${owner},A,2,,55,`,
  ].join('\n'));
  assert.deepEqual(result, { added: 3, skipped: 2, separate: 1 });
  assert.deepEqual(g.view().links.map(e => e.fromId + '>' + e.toId), ['1>2', '2>1']);
  assert.equal(g.view().contributors.length, 2);
  g.rankings.delete('1');
  assert.deepEqual(g.view().links.map(e => e.fromId), ['2']);
  await assert.rejects(merge(g, '1,C,3,A,1,,12,\n1,A,2,A,1,,23,'), /record 3.*Conflicting/);
  assert.equal(g.rankings.size, 1);
});

test('P1.2 legacy name resolution requires a unique match and never overrides a supplied ID', async () => {
  const g = store();
  const legacy = 'Rank,Name,Profile ID,Score\n1,Contact 3,,100\n2,Contact 3,999,80';
  const pending = await g.stage(file(legacy), 'utf-8');
  assert.equal(g.rankings.size, 0);
  g.commit(pending, '2');
  assert.deepEqual([...g.rankings.get('2').keys()], ['3', '999']);
  assert.equal(g.view().links.length, 1);
  const supplied = await g.stage(file('Name,ID,Score\nContact 3,404,90'), 'utf-8');
  assert.ok(supplied.groups.get('').has('404'));
  await assert.rejects(g.stage(file('Name,Member ID,Score\nContact 3,404,90'), 'utf-8'), /Invalid edge or profile header/);
  const ambiguous = 'Name,Score\n"' + attackName.replaceAll('"', '""') + '",99';
  await assert.rejects(g.stage(file(ambiguous), 'utf-8'), /ambiguous/);
  await assert.rejects(g.stage(file('Name,Profile ID,Score\nContact 3,=cmd,99'), 'utf-8'), /Invalid profile id/);
});

test('P1.3 quoted Unicode, CRLF, commas, whitespace, IDs and precision survive one-byte chunks', async () => {
  const g = store();
  g.selfName = ' \n"\u2603", owner ';
  g.profiles[0].rawBase = 0.412847123456789;
  g.profiles[0].normalised = 98.40987654321234;
  const blob = exportCSV(g.edges());
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const rows = await decode({ async *stream() { for (const b of bytes) yield Uint8Array.of(b); } });
  assert.equal(rows[0].fromName, g.selfName);
  assert.equal(rows[0].fromId, owner);
  assert.equal(rows[0].toName, attackName);
  assert.equal(rows[0].toId, '1');
  assert.equal(rows[0].rawBase, g.profiles[0].rawBase);
  assert.equal(rows[0].normalised, g.profiles[0].normalised);
  assert.equal(rows[1].active, null);
  assert.equal(rows.length, 3);
});

test('P1.3 / P1.4 reject malformed records atomically with logical row diagnostics', async () => {
  const g = store();
  for (const row of [
    '1,A,1,B,2', '2,A,1,B,3,,42,YES,EXTRA', '2,"unclosed', '2,A"oops,1,B,3,,0,NO',
    '2,"A"oops,1,B,3,,0,NO', '2,A,1,B,3,3oops,5,NO', '2,A,1,B,3,Infinity,99,NO',
    '2,A,1,B,3,,NaN,NO', '2,A,1,B,3,,1e999,NO', '2,A,1,B,3,,101,NO',
    '2,A,1,B,3,,-0.1,NO', '2,A,1,B,3,,42,maybe', '0,A,1,B,3,,1,YES', '2,A,1,B,,0,1,YES',
  ]) {
    await assert.rejects(merge(g, '1,"A\nB",1,B,2,0,80,NO\r\n' + row), /record 3/);
    assert.equal(g.rankings.size, 0);
  }
  for (const input of ['Rank,Name,Name\n1,a,b', 'Rank,From Name,To Name\n1,a,b', 'Name\nA', 'Name,Score']) {
    await assert.rejects(decode(file(input)), /CSV record/);
  }
});

test('P1.4 validate decimal bounds and integral ranks on the original CSV tokens', async () => {
  const g = store();
  for (const rank of ['1.00000000000000001', '0.99999999999999999', '100000000000000001e-17',
    '9007199254740991.1', '9007199254740992']) {
    await assert.rejects(merge(g, `${rank},A,1,B,2,,90,`), /record 2.*Invalid rank/);
  }
  for (const score of ['100.00000000000000001', '1.0000000000000000001e2', '-1e-400', '1e-400']) {
    await assert.rejects(merge(g, `1,A,1,B,2,,${score},`), /record 2.*Invalid score/);
  }
  assert.equal(g.rankings.size, 0);
  const rows = await decode(file(header + '10.0e-1,A,1,B,2,,+1.000e2,\n9007199254740991,A,1,C,3,,-0.0,'));
  assert.deepEqual(rows.map(e => e.rank), [1, Number.MAX_SAFE_INTEGER]);
  assert.equal(rows[0].normalised, 100);
});

test('P1.4 overprecise bootstrap measurements cannot disappear or produce a false tie', () => {
  for (const nested of [false, true]) {
    const first = keyword('1', 'First', 1);
    const info = '{"features":{"16173":1.00000000000000001}}';
    first.node.item_logging_info = nested ? info : 'REPLACE';
    const json = JSON.stringify({ bootstrap_keywords: { edges: [first, keyword('2', 'Second', 1)] } })
      .replace('"REPLACE"', info);
    assert.throws(() => parseFacebookSource(json), /decimal precision/);
  }
});

test('P1.4 exact CSV measurements decide reciprocity, competition ranks and duplicate conflicts', async () => {
  for (const raw of [true, false]) {
    const row = (id, value) => `,A,1,Name,${id},${raw ? value + ',50' : ',' + value},`;
    const higher = '50.000000000000000012';
    const lower = '50.000000000000000011';
    for (const [a, b, mutual] of [[higher, lower, 1], [lower, higher, 0], [higher, '50000000000000000012e-18', null]]) {
      const g = store();
      await merge(g, [row(owner, a), row('2', b)].join('\n'));
      assert.equal(g.view().mutual, mutual);
      const csv = exportCSV(g.edges(true));
      const imported = (await decode(csv)).slice(3);
      assert.deepEqual(imported.map(e => e.rank), [1, mutual === null ? 1 : 2]);
      assert.equal(imported[0].toId, mutual === 0 ? '2' : owner);
      const next = store();
      next.commit(await next.stage(csv, 'utf-8'));
      assert.equal(next.view().mutual, mutual);
    }
    const g = store();
    await merge(g, row(owner, higher));
    assert.equal((await merge(g, row(owner, '50000000000000000012e-18'))).skipped, 1);
    await assert.rejects(merge(g, row(owner, lower)), /Conflicting/);
    await assert.rejects(merge(store(), [row(owner, lower), row(owner, higher)].join('\n')), /Conflicting/);
  }
});

test('P1.4 BOM, explicit legacy decoding, fatal invalid bytes, zero and missing values', async () => {
  const [zero, missing] = await decode(file('\uFEFF' + header + '1,A,001,B,2,0,80,NO\n2,A,001,C,3,,,'));
  assert.equal(zero.rawBase, 0);
  assert.equal(zero.normalised, 80);
  assert.equal(zero.fromId, '001');
  assert.equal(missing.rawBase, null);
  assert.equal(missing.normalised, null);
  assert.equal(missing.active, null);
  const invalid = new Blob(['Name,Score\n', Uint8Array.of(0xe9), ',100']);
  await assert.rejects(decode(invalid), /Invalid utf-8/);
  assert.equal((await decode(invalid, 'windows-1252'))[0].toName, 'é');
  assert.equal((await decode(new Blob(['Name,Score\n', Uint8Array.of(0xa4, 0x40), ',1']), 'big5'))[0].toName, '\u4e00');
  await assert.rejects(decode(file(''), 'guess'), /Unsupported/);
});

test('P1.6 default export is owner-only, combined preserves source, rank, precision and unprojected pairs', async () => {
  const g = store();
  await merge(g, `1,A,1,Me,${owner},0,99.88888888,NO\n2,A,1,Outside,700,0.123456789123,91,\n1,B,2,A,1,,100,`);
  const own = await decode(exportCSV(g.edges()));
  assert.equal(own.length, 3);
  assert.ok(own.every(e => e.fromId === owner));
  const all = exportCSV(g.edges(true));
  const rows = await decode(all);
  assert.match(await all.text(), /csv,imported,id,escaped-v1/);
  assert.deepEqual(rows.slice(3).map(e => [e.fromId, e.toId, e.rank, e.rawBase, e.normalised]),
    [['1', owner, 1, 0, 99.88888888], ['1', '700', 2, 0.123456789123, 91], ['2', '1', 1, null, 100]]);
  const next = store();
  next.commit(await next.stage(all, 'utf-8'));
  assert.equal(next.view().mutual, 1);
  assert.equal(next.rankings.get('1').size, 2);
});

test('P1.6 spreadsheet formula prefixes are escaped reversibly in both name columns', async () => {
  for (const name of ['=1+1', '+SUM(A1)', '-2', '@test', '  =cmd', '\tcmd', '\rtest', '\nname', "'=literal", '\uff1dtest']) {
    const g = store(1);
    g.selfName = g.profiles[0].name = name;
    const blob = exportCSV(g.edges());
    assert.ok((await blob.text()).includes(`1,"'${name}",${owner},"'${name}",1,`));
    const [row] = await decode(blob);
    assert.equal(row.fromName, name);
    assert.equal(row.toName, name);
  }
});

test('P1.7 dense 50-node graph merges 50,000 duplicate records into one staged pair', async () => {
  const g = store(50);
  const rows = [];
  for (let i = 1; i <= 50; i++) {
    for (let j = 1; j <= 50; j++) {
      if (i !== j) rows.push(`${j},A,${i},B,${j},,50,YES`);
    }
  }
  await merge(g, rows.join('\n'));
  assert.equal(g.view().links.length, 2450);
  const batch = await g.stage(file(header + (rows.at(-1) + '\r\n').repeat(50000)), 'utf-8');
  assert.equal(batch.groups.size, 1);
  assert.equal(batch.groups.get('50').size, 1);
  assert.deepEqual(g.commit(batch), { added: 0, skipped: 50000, separate: 0 });
  assert.equal(g.view().links.length, 2450);
});

test('P1.7 normalise 150,000 profiles, project 50 and bound every search page', () => {
  const profiles = normalise(Array.from({ length: 150000 }, (_, i) => ({
    name: 'Fixture ' + i, profileId: String(i + 1), rawBase: i + 1, active: null,
  })));
  assert.equal(profiles[0].normalised, 100);
  assert.equal(profiles.at(-1).normalised, 0);
  assert.equal(profiles.at(-1).rank, 150000);
  const g = new GraphStore({ profiles, selfId: owner, selfName: 'Owner' });
  assert.equal(g.view().top.length, 50);
  assert.equal(g.page('').rows.length, PAGE_SIZE);
  assert.equal(g.page('fixture').total, 150000);
  assert.equal(g.page('fixture', 149995).rows.length, 5);
  assert.equal(g.page('Fixture 149999').rows[0].profileId, '150000');
});

test('P1.6 unranked lists get separate competition ranks and long decimal text survives', async () => {
  const g = store();
  const exact = '0.12345678901234567890123456789';
  await merge(g, [
    `,A,1,C,3,${exact},50.000000000000000012,`,
    ',A,1,D,4,0.5,100,', ',A,1,E,5,0.5,100,', ',C,3,A,1,,30,',
  ].join('\n'));
  const blob = exportCSV(g.edges(true));
  assert.ok((await blob.text()).includes(`${exact},50.000000000000000012,`));
  const imported = (await decode(blob)).slice(3);
  assert.equal(g.commit(await g.stage(blob, 'utf-8')).added, 0);
  assert.deepEqual(imported.map(e => [e.fromId, e.rank]), [['1', 1], ['1', 1], ['1', 3], ['3', 1]]);
});

test('P1.1 / P1.6 old projected rows cannot turn global numbering into reciprocal evidence', async () => {
  const g = store();
  const original = file('# Exported-By: 3\n' + header +
    `1,C,3,B,2,0.4,100,NO\n2,A,1,Me,${owner},0.35,90,YES`);
  g.commit(await g.stage(original, 'utf-8'));
  assert.equal(g.view().mutual, null);
  const [last] = (await decode(exportCSV(g.edges(true)))).slice(-1);
  assert.equal(last.origin, 'projected');
  assert.equal(last.rank, 1);
});

test('P1.2 unquoted JSON IDs remain exact beyond the safe integer range', () => {
  const json = JSON.stringify({ USER_ID: 'SELF', bootstrap_keywords: { edges: [
    keyword('FIRST', 'First', 2), keyword('SECOND', 'Second', 1),
  ] } }).replace('"SELF"', '9007199254740995').replace('"FIRST"', '9007199254740992').replace('"SECOND"', '9007199254740993');
  const parsed = parseFacebookSource(json);
  assert.equal(parsed.selfId, '9007199254740995');
  assert.deepEqual(parsed.profiles.map(p => p.profileId), ['9007199254740992', '9007199254740993']);
});
