import { decimal, identifier } from './identity.js';

// Only read text. Creating even a detached HTML document can request resources.
function* payloads(source) {
  if (/^\s*(?:\[|\{)/.test(source)) {
    yield source;
    return;
  }
  const script = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  let start = 0;
  for (const match of source.matchAll(script)) {
    // A copied fragment can start or end partway through an inline config.
    if (match.index > start) yield source.slice(start, match.index);
    yield match[1];
    start = match.index + match[0].length;
  }
  if (start < source.length) yield source.slice(start);
}

function unescapeUnicode(text) {
  if (!text.includes('\\')) return text;
  return text.replace(/\\u([\da-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// Read every owner before JSON.parse can discard duplicate keys. Consume
// entire string literals so a name or message cannot supply a config field.
// Quote numeric IDs and features before parsing, avoiding both rounding and
// a recursive JSON reviver on deeply nested data. Never execute inline JS.
function readPayload(text, owners) {
  const json = /^\s*[\[{]/.test(text);
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`|(?<![\w$])USER_ID\b/g;
  const value = /\s*:\s*(?:(["'])(?<quoted>(?:[\w.-]|\\u[\da-fA-F]{4})+)\1|(?<number>-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.$]))/y;
  const chunks = [];
  let start = 0;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith('/') || token.length > 2 + 6 * 'USER_ID'.length) continue;
    const key = token === 'USER_ID' ? token : unescapeUnicode(token.slice(1, -1));
    const isId = key === 'USER_ID' || key === 'id' || key === 'ent_id';
    if (!isId && key !== '16173' && key !== '16174') continue;
    value.lastIndex = match.index + token.length;
    const literal = value.exec(text);
    if (!literal) continue;
    const { number, quoted } = literal.groups;
    const validId = !number || /^\d+$/.test(number);
    if (owners && key === 'USER_ID' && validId) {
      const id = identifier(number ?? unescapeUnicode(quoted));
      if (id) owners.add(id);
    }
    if (json && number && !/^-?0\d/.test(number)) {
      chunks.push(text.slice(start, value.lastIndex - number.length), isId && !validId ? 'null' : '"' + number + '"');
      start = value.lastIndex;
    }
  }
  if (!json) return null;
  if (start) chunks.push(text.slice(start));
  try { return JSON.parse(start ? chunks.join('') : text); } catch { return null; }
}

// Walk in document order without recursion or pushing a whole large array at once.
function* objects(root) {
  const stack = [[root].values()];
  while (stack.length) {
    const { done, value } = stack.at(-1).next();
    if (done) stack.pop();
    else if (Array.isArray(value)) stack.push(value.values());
    else if (value && typeof value === 'object') {
      yield value;
      stack.push(Object.values(value).values());
    }
  }
}

function readKeyword(node, keywords) {
  const nav = node?.sts_info?.direct_nav_result;
  if (nav?.entity_type !== 'user') return;
  const id = identifier(nav.ent_id);
  const name = nav.title || node.keyword_text;
  if (!id || typeof name !== 'string' || !name.trim()) return;
  const logging = node.item_logging_info;
  const info = typeof logging === 'string' ? readPayload(logging) : logging;
  const base = decimal(info?.features?.['16173']);
  if (base === null || base <= 0 || keywords.get(id)?.rawBase >= base) return;
  const multiplier = decimal(info.features['16174']);
  keywords.set(id, {
    name, profileId: id, rawBase: base, rawMultiplier: multiplier,
    active: multiplier === null ? null : multiplier > base / 2 + 0.4,
    origin: 'bootstrap',
  });
}

function readContact(record, contacts) {
  // Both fields must belong to the same contact object.
  for (const contact of [record, record.user, record.contact, record.profile]) {
    const id = identifier(contact?.id);
    const name = contact?.name;
    if (!id || typeof name !== 'string' || !name.trim()) continue;
    if (!contacts.has(id)) {
      contacts.set(id, {
        name, profileId: id, rawBase: null, rawMultiplier: null, active: null, origin: 'inbox',
      });
    }
    break;
  }
}

// The highest observation always has score 100. Use competition ranks (1, 1, 3).
export function normalise(profiles) {
  let min = Infinity;
  let max = -Infinity;
  for (const { rawBase } of profiles) {
    if (rawBase < min) min = rawBase;
    if (rawBase > max) max = rawBase;
  }
  profiles.sort((a, b) => b.rawBase - a.rawBase);
  for (const [i, p] of profiles.entries()) {
    p.normalised = min === max ? 100 : (p.rawBase - min) / (max - min) * 100;
    p.rank = i && profiles[i - 1].rawBase === p.rawBase ? profiles[i - 1].rank : i + 1;
  }
  return profiles;
}

function timelineName(source) {
  const label = source.match(/\baria-label\s*=\s*"([^"]*?)(?:&#x27;|&#39;|&apos;|')s Timeline"/i)?.[1] || '';
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return label.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (entity, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()];
    const n = Number(key.slice(1).replace(/^x/i, '0x'));
    return n <= 0x10ffff ? String.fromCodePoint(n) : entity;
  });
}

export function parseFacebookSource(source) {
  const keywords = new Map();
  const contacts = new Map();
  const owners = new Set();
  for (const payload of payloads(source)) {
    const root = readPayload(payload, owners);
    for (const record of objects(root)) {
      const id = identifier(record.USER_ID);
      if (id) owners.add(id);
      if (Array.isArray(record.bootstrap_keywords?.edges)) {
        for (const edge of record.bootstrap_keywords.edges) readKeyword(edge?.node, keywords);
      }
      if (record.__typename === 'XFBInboxTrayRankedContact') readContact(record, contacts);
    }
  }
  if (owners.size > 1) throw new Error('Multiple account IDs in source.');
  const selfId = owners.values().next().value || '';
  const selfName = timelineName(source) || keywords.get(selfId)?.name || contacts.get(selfId)?.name || '';
  keywords.delete(selfId);
  contacts.delete(selfId);
  let profiles;
  if (keywords.size) {
    profiles = normalise(Array.from(keywords.values()));
  } else {
    profiles = Array.from(contacts.values());
    for (const [i, p] of profiles.entries()) {
      p.rank = i + 1;
      p.normalised = profiles.length === 1 ? 100 : (profiles.length - 1 - i) / (profiles.length - 1) * 100;
    }
  }
  return { profiles, selfId, selfName };
}
