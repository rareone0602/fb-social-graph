import { parse as parseScript } from '../vendor/acorn-8.17.0.mjs';
import { aboveActiveThreshold, decimal, identifier } from './identity.js';

// Only read text. Creating even a detached HTML document can request resources.
function* roots(source, owners) {
  // Outside a script, accept only a complete, valid JSON document.
  const standalone = readJSON(source, owners);
  if (standalone) {
    yield standalone;
    return;
  }

  // Consume comments and entire tags (including quoted attributes). A
  // script-looking string inside a text element is also just page text.
  const tag = /<!--[\s\S]*?(?:--!?>|$)|<([a-z][^\s/>]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const textElements = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
  let match;
  while ((match = tag.exec(source))) {
    const name = match[1]?.toLowerCase();
    if (!textElements.has(name)) continue;
    const close = new RegExp('</' + name + '\\s*>', 'gi');
    close.lastIndex = tag.lastIndex;
    const end = close.exec(source);
    if (!end) {
      if (name === 'script') throw new Error('Incomplete script in source.');
      break;
    }
    if (name === 'script') {
      const text = source.slice(tag.lastIndex, end.index);
      const root = readJSON(text, owners);
      if (root) yield root;
      else if (text.trim()) {
        const module = /\stype\s*=\s*(?:"module"|'module'|module(?=[\s>]))/i.test(match[0]);
        readInlineOwners(text, module ? 'module' : 'script', owners);
      }
    }
    tag.lastIndex = close.lastIndex;
  }
}

function literalString(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

// Parse the entire script without executing it. Acorn resolves identifier and
// string escapes and knows when a slash starts a regex, division or a comment.
function readInlineOwners(text, sourceType, owners) {
  let program;
  try { program = parseScript(text, { ecmaVersion: 'latest', sourceType }); }
  catch {
    // Parser diagnostics can contain private source fragments.
    throw new Error('Cannot verify account IDs in an invalid inline script.');
  }
  function addOwner(value) {
    // Use the original decimal digits even when Acorn's numeric value rounded.
    const raw = value.type === 'Literal' && /^\d[\d_]*n?$/.test(value.raw)
      ? value.raw.replace(/_|n$/g, '') : literalString(value);
    const id = identifier(raw);
    if (!id) throw new Error('Cannot verify a nonliteral account ID in an inline script.');
    owners.add(id);
  }
  for (const node of objects(program)) {
    if (node.type === 'ObjectExpression') {
      for (const property of node.properties) {
        if (property.type !== 'Property') continue;
        const { key, computed } = property;
        const name = !computed && key.type === 'Identifier' ? key.name : literalString(key);
        if (name === 'USER_ID') addOwner(property.value);
      }
    } else if (node.type === 'LabeledStatement' && node.label.name === 'USER_ID') {
      // A standalone {USER_ID:701} parses as a block containing a label.
      addOwner(node.body.expression ?? node.body);
    }
  }
}

// Preserve numeric lexemes and repeated owner fields before JSON.parse can
// round or overwrite them. Only a successful, complete JSON parse contributes
// IDs. Keep this path iterative for deeply nested data and logging records.
function readJSON(text, owners) {
  if (!/^\s*[\[{]/.test(text)) return null;
  const ids = new Set();
  const fields = /("(?:[^"\\]|\\.)*")(?:\s*:\s*("(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?))?/g;
  const chunks = [];
  let start = 0, root;
  try {
    for (const match of text.matchAll(fields)) {
      const [, key, value] = match;
      if (!value) continue;
      const name = key.includes('\\') ? JSON.parse(key) : key.slice(1, -1);
      const isId = name === 'USER_ID' || name === 'id' || name === 'ent_id';
      if (!isId && name !== '16173' && name !== '16174') continue;
      const quoted = value.startsWith('"');
      const integer = !quoted && /^\d+$/.test(value);
      if (owners && name === 'USER_ID') {
        const id = identifier(quoted ? JSON.parse(value) : integer ? value : '');
        ids.add(id);
      }
      if (quoted) continue;
      const end = match.index + match[0].length;
      chunks.push(text.slice(start, end - value.length), isId && !integer ? 'null' : '"' + value + '"');
      start = end;
    }
    if (start) chunks.push(text.slice(start));
    root = JSON.parse(start ? chunks.join('') : text);
  } catch { return null; }
  if (ids.has('')) throw new Error('Cannot verify an account ID in JSON.');
  for (const id of ids) owners.add(id);
  return root;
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
  const info = typeof logging === 'string' ? readJSON(logging) : logging;
  const base = decimal(info?.features?.['16173']);
  const multiplier = decimal(info?.features?.['16174']);
  if (base === null || base <= 0 || keywords.get(id)?.rawBase >= base) return;
  keywords.set(id, {
    name, profileId: id, rawBase: base, rawMultiplier: multiplier,
    active: multiplier === null ? null : aboveActiveThreshold(base, multiplier),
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
  for (const root of roots(source, owners)) {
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
