import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFacebookSource, normalise } from '../js/parser.js';
import { exportCSV, readCSV } from '../js/csv.js';
import { identifier, profileURL } from '../js/identity.js';
import { GraphStore, PAGE_SIZE } from '../js/store.js';
import { attackName, owner, keyword, source, header, file } from './fixtures.js';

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
