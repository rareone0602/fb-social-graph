import { decimal, identifier } from './identity.js';

export function rowError(row, reason) {
  return new Error(`CSV record ${row} — ${reason}`);
}

// Parse logical records across byte, quote and CRLF boundaries. Do not trim
// names, split physical lines, or commit any rows before the file validates.
export async function readCSV(file, encoding, accept) {
  if (!['utf-8', 'big5', 'windows-1252'].includes(encoding)) throw new Error('Unsupported encoding.');
  const decoder = new TextDecoder(encoding, { fatal: true });
  let header, format, exportedById, count = 0;
  let row = 1, cells = [], field = '', state = 'start', afterCR = false;

  function record() {
    cells.push(field);
    if (!header) {
      const meta = row === 1 && cells.length === 1 && cells[0].match(/^# Exported-By:\s*(\S+)\s*$/);
      if (meta) {
        exportedById = '';
        if (meta[1] !== 'unknown') {
          exportedById = identifier(meta[1]);
          if (!exportedById) throw rowError(row, 'Invalid exporter ID.');
        }
      } else {
        header = cells.map(s => s.trim().toLowerCase());
        format = schema(header, row);
      }
    } else {
      if (cells.length !== header.length) throw rowError(row, `Expected ${header.length} fields, got ${cells.length}.`);
      accept(format(cells, row, exportedById), row);
      count++;
    }
    row++;
    cells = [];
    state = 'start';
    field = '';
  }

  function consume(text) {
    for (const ch of text) {
      if (afterCR) {
        afterCR = false;
        if (ch === '\n') continue;
      }
      if (state === 'quoted') {
        if (ch === '"') state = 'closed';
        else field += ch;
      } else if (ch === '"') {
        if (state === 'plain') throw rowError(row, 'Unexpected quote.');
        if (state === 'closed') field += '"';
        state = 'quoted';
      } else if (ch === ',') {
        cells.push(field);
        field = '';
        state = 'start';
      } else if (ch === '\r' || ch === '\n') {
        afterCR = ch === '\r';
        record();
      } else {
        if (state === 'closed') throw rowError(row, 'Text after closing quote.');
        field += ch;
        state = 'plain';
      }
    }
  }

  function decode(bytes) {
    try { return decoder.decode(bytes, { stream: bytes !== undefined }); }
    catch {
      // Fatal decoding rejects the entire chunk. Its first record is only a lower bound.
      throw new Error(`Invalid ${encoding} input at or after CSV record ${row}. Check the file encoding.`);
    }
  }
  for await (const bytes of file.stream()) consume(decode(bytes));
  consume(decode());
  if (state === 'quoted') throw rowError(row, 'Unclosed quote.');
  if (cells.length || state !== 'start') record();
  if (!count) throw rowError(row, 'Missing data.');
}

function schema(header, line) {
  const columns = new Map();
  const aliases = new Map([
    ['profileid', 'profile id'], ['profile_id', 'profile id'], ['id', 'profile id'],
    ['score (0-100)', 'score'], ['score (0–100)', 'score'],
  ]);
  for (const [i, label] of header.entries()) {
    const key = aliases.get(label) || label;
    if (!key || columns.has(key)) throw rowError(line, 'Empty or duplicate column.');
    columns.set(key, i);
  }
  const legacy = columns.has('name');
  const edgeKeys = ['from name', 'from id', 'to name', 'to id'];
  const allowed = new Set([
    ...(legacy ? ['name', 'profile id'] : edgeKeys), 'rank', 'score', 'raw base',
    'active', 'origin', 'identity', 'scope', 'text format',
  ]);
  if ([...columns.keys()].some(key => !allowed.has(key)) ||
      (!legacy && !edgeKeys.every(k => columns.has(k))) ||
      !['score', 'raw base', 'rank'].some(k => columns.has(k))) {
    throw rowError(line, 'Invalid edge or profile header.');
  }
  return (cells, row, exportedById) => {
    const get = key => cells[columns.get(key)] ?? '';
    const fail = key => { throw rowError(row, `Invalid ${key}.`); };
    const number = key => {
      const s = get(key);
      if (s === '') return null;
      const n = decimal(s);
      if (n === null) fail(key);
      return n;
    };
    const id = key => get(key) === '' ? '' : identifier(get(key)) || fail(key);
    const escaped = get('text format') === 'escaped-v1';
    if (get('text format') && !escaped) fail('text format');
    const name = key => {
      const value = get(key);
      const decoded = escaped && value.startsWith("'") ? value.slice(1) : value;
      if (!decoded.trim()) fail(key);
      return decoded;
    };
    const rawBase = number('raw base');
    const rank = number('rank');
    if (rank !== null && (!Number.isSafeInteger(rank) || rank < 1)) fail('rank');
    const normalised = number('score');
    if (normalised !== null && (normalised < 0 || normalised > 100)) fail('score');
    const flag = get('active').toUpperCase();
    if (!['YES', 'NO', 'UNKNOWN', ''].includes(flag)) fail('active');
    const origin = get('origin') || (legacy ? 'legacy' : 'csv');
    if (!['bootstrap', 'inbox', 'csv', 'legacy', 'projected'].includes(origin)) fail('origin');
    if (!['', 'owner', 'imported'].includes(get('scope'))) fail('scope');
    if (!['', 'id', 'name'].includes(get('identity'))) fail('identity');
    const fromId = legacy ? exportedById || '' : id('from id');
    const toId = id(legacy ? 'profile id' : 'to id');
    const oldExport = !legacy && exportedById !== undefined && !columns.has('scope');
    if (!legacy && (!toId || (!fromId && get('scope') !== 'owner' && !oldExport))) fail('edge ID');
    // The original combined export numbered every row globally and dropped
    // external endpoints. Only the exporter's own ranks are reliable.
    const projected = oldExport && fromId !== exportedById;
    return {
      fromId, fromName: legacy ? '' : name('from name'),
      toId, toName: name(legacy ? 'name' : 'to name'),
      rank: projected ? null : rank, rawBase, normalised, origin: projected ? 'projected' : origin,
      // Keep validated decimal spellings for lossless re-export past binary64 precision.
      rawText: get('raw base'), scoreText: get('score'),
      active: flag === 'YES' ? true : flag === 'NO' ? false : null,
      inferred: !toId || get('identity') === 'name',
    };
  };
}

// The version marker makes the leading apostrophe reversible, including when
// the original name itself starts with an apostrophe. Other columns are typed.
function quote(value) {
  const prefix = /^(?:['\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－])/u.test(value) ? "'" : '';
  return '"' + prefix + value.replaceAll('"', '""') + '"';
}

export function exportCSV(edges) {
  const chunks = [];
  let block = 'Rank,From Name,From ID,To Name,To ID,Raw Base,Score (0-100),Active,Origin,Scope,Identity,Text Format\r\n';
  for (const e of edges) {
    block += [e.rank, quote(e.fromName), e.fromId, quote(e.toName), e.toId,
      e.rawText ?? e.rawBase, e.scoreText ?? e.normalised,
      e.active === null ? '' : e.active ? 'YES' : 'NO', e.origin, e.scope,
      e.inferred ? 'name' : 'id', 'escaped-v1'].join(',') + '\r\n';
    if (block.length >= 65536) {
      chunks.push(block);
      block = '';
    }
  }
  chunks.push(block);
  return new Blob(chunks, { type: 'text/csv;charset=utf-8' });
}
