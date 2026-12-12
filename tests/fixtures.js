// All contacts, source fragments and CSV records in these tests are invented.
export const attackName = ' Alex "A", <img src="https://leak.invalid/name" onerror="alert(1)">\r\n\u2603 ';
export const owner = '0009007199254740993123';

export function keyword(id, name, base, multiplier) {
  return { node: {
    sts_info: { direct_nav_result: {
      entity_type: 'user', ent_id: id, title: name,
      img_url: 'https://leak.invalid/avatar', link_url: 'javascript:alert(1)',
    } },
    item_logging_info: JSON.stringify({ features: { 16173: base, 16174: multiplier } }),
  } };
}

export function source(id = owner, n = 3) {
  const edges = Array.from({ length: n }, (_, i) => keyword(String(i + 1),
    i < 2 ? attackName : 'Contact ' + (i + 1), n - i, i === 0 ? n : undefined));
  const payload = {
    USER_ID: id, profile_picture: { uri: 'https://leak.invalid/portrait' },
    bootstrap_keywords: { edges: [keyword(id, 'Owner', 900), ...edges] },
  };
  return `<img src="https://leak.invalid/bait"><iframe src="https://leak.invalid/frame"></iframe>
    <div aria-label="Owner &amp; Co&#x27;s Timeline"></div>
    <script type="application/json">${JSON.stringify(payload)}</script>`;
}

export const contactsBlock = '<script>' + JSON.stringify({ bootstrap_keywords: {
  edges: [keyword('701', 'Self', 5), keyword('703', 'Contact', 4)],
} }) + '</script>';

export function inlineSource(id) {
  return '<script>window.config = {"USER_ID":' + id + '};</script>' + contactsBlock;
}

export const inlineConfigs = [
  ['a regex literal', String.raw`const re = /https?:\/\//; window.config={USER_ID: /* viewer */ 701};`],
  ['a Unicode identifier escape', String.raw`window.config={\u0055SER_ID:701};`],
  ['a Unicode code point escape', String.raw`window.config={\u{55}SER_ID:701};`],
  ['escaped string literals', String.raw`window.config={"\x55SER_ID":"\x37\u0030\u{31}"};`],
  ['a template interpolation', 'const msg = `USER_ID:710 ${(window.config = {USER_ID: 701})}`;'],
];

export const header = 'Rank,From Name,From ID,To Name,To ID,Raw Base,Score (0-100),Active\r\n';

export function file(text) {
  return new Blob([text], { type: 'text/csv' });
}
