import { decimal, identifier } from './identity.js';

// Only read text. Creating even a detached HTML document can request resources.
function* payloads(source) {
  if (/^\s*(?:\[|\{)/.test(source)) {
    yield source.trimStart();
    return;
  }
  const script = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const [, body] of source.matchAll(script)) {
    if (/bootstrap_keywords|XFBInboxTrayRankedContact|USER_ID/.test(body)) yield body;
  }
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

// Use the original digits when a producer emits an ID as an unquoted JSON
// integer. Older engines without reviver context reject unsafe numbers.
function preserveId(key, value, context) {
  if (typeof value === 'number' && (key === 'id' || key === 'ent_id' || key === 'USER_ID')) {
    return context?.source && /^\d+$/.test(context.source) ? context.source : value;
  }
  return value;
}

function readKeyword(node, keywords) {
  const nav = node?.sts_info?.direct_nav_result;
  if (nav?.entity_type !== 'user') return;
  const id = identifier(nav.ent_id);
  const name = nav.title || node.keyword_text;
  if (!id || typeof name !== 'string' || !name.trim()) return;
  let info = node.item_logging_info;
  if (typeof info === 'string') {
    try { info = JSON.parse(info); } catch { return; }
  }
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
    let root;
    const largeIds = /"(?:id|ent_id|USER_ID)"\s*:\s*\d{16}/.test(payload);
    try { root = JSON.parse(payload, largeIds ? preserveId : undefined); } catch { continue; }
    for (const record of objects(root)) {
      const id = identifier(record.USER_ID);
      if (id) owners.add(id);
      if (Array.isArray(record.bootstrap_keywords?.edges)) {
        for (const edge of record.bootstrap_keywords.edges) readKeyword(edge?.node, keywords);
      }
      if (record.__typename === 'XFBInboxTrayRankedContact') readContact(record, contacts);
    }
  }
  // Some pages put the account ID in an inline JS configuration outside JSON.
  if (!owners.size) {
    for (const [, id] of source.matchAll(/"USER_ID"\s*:\s*"(\d+)"/g)) owners.add(id);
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
