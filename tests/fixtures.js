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
  ['a Facebook-style bootstrap', String.raw`
    (function (global) {
      const paths = ["/home", "/help"], route = /^\/home\b/;
      function lookup(key) {
        const {path, index = 0} = global.routes[key];
        return route.test(path) ? paths[index].slice(1) : null;
      }
      global.lookup = lookup;
      requireLazy(["CurrentUserInitialData"], function (data) {
        global.current = data.USER_ID;
        const viewer = data?.["USER_ID"];
        if ("ACCOUNT_ID" in data) log(data["ACCOUNT_ID"], viewer);
        if (Object.hasOwn(data, "USER_ID")) log(Reflect.get(data, "USER_ID"));
      });
      global.config = {USER_ID: "701", locale: global.locale, routes: paths};
    })(window);`],
  ['a regex literal', String.raw`const re = /https?:\/\//; window.config={USER_ID: /* viewer */ 701};`],
  ['a Unicode identifier escape', String.raw`window.config={\u0055SER_ID:701};`],
  ['a Unicode code point escape', String.raw`window.config={\u{55}SER_ID:701};`],
  ['escaped string literals', String.raw`window.config={"\x55SER_ID":"\x37\u0030\u{31}"};`],
  ['a template interpolation', 'const msg = `USER_ID:710 ${(window.config = {USER_ID: 701})}`;'],
  ['a direct member assignment', 'window.config = {}; window.config.USER_ID = 701;'],
  ['a bracket assignment', 'window.config["USER_ID"] = 701;'],
  ['an identifier assignment', 'USER_ID = 701;'],
  ['a variable initializer', 'var USER_ID = 701;'],
  ['a concatenated property key', 'window.config = {["USER_" + "ID"]: 701};'],
  ['a concatenated member key', 'window.config["USER_" + "ID"] = 701;'],
  ['a template property key', 'window.config = {[`USER_ID`]: 701};'],
  ['a literal template member key and value', 'window.config[`USER_` + `ID`] = `701`;'],
  ['literal integer addition', 'window.config = {USER_ID: 700 + 1};'],
  ['a literal account ID', 'window.config.ACCOUNT_ID = "701";'],
  ['Object.defineProperty', 'Object.defineProperty(window.config, "USER_ID", {value: 701});'],
  ['a qualified descriptor', 'window.Object.defineProperty(config, "ACCOUNT_ID", {value: 700n + 1n});'],
  ['a qualified Reflect write', 'globalThis["Reflect"].set(config, "USER_" + "ID", "701");'],
  ['a computed descriptor', 'Object["define" + "Property"](window.config, "USER_" + "ID", {["val" + "ue"]: "70" + 1});'],
  ['Object.assign sources', 'Object.assign(window.config, {other: 710}, {[`USER_` + "ID"]: "7" + "01"});'],
  ['a merged descriptor', 'Object.defineProperty(config, `USER_ID`, Object.assign({}, {value:701}));'],
  ['a wrapped Reflect setter', '(Reflect?.set)(window.config, "USER_ID", 701);'],
  ['a wrapped Object descriptor', '(Object?.defineProperty)(config, "ACCOUNT_ID", {value:"701"});'],
  ['a wrapped Reflect descriptor', '(0, (window?.Reflect)?.defineProperty)(config, "USER_ID", {value:701});'],
  ['a setter via call', 'Reflect.set.call(null, config, "USER_ID", 701);'],
  ['a descriptor via apply', 'Object.defineProperty.apply(null, [config, "USER_ID", {value:701}]);'],
  ['a partially bound setter', 'Reflect.set.bind(null, config, "ACCOUNT_ID")(701);'],
  ['an optional bound setter via apply', '(Reflect?.set)?.bind(null, config).apply(null, ["USER_ID", 701]);'],
  ['Object.fromEntries', 'window.config = Object.fromEntries([["USER_ID", "701"], ["locale", language]]);'],
  ['multiple descriptors', 'Object.defineProperties(config, {["USER_" + "ID"]:{value:701}, name:{value:viewer}});'],
  ['merged entries via call', 'Object.assign.call(null, config, Object.fromEntries([["ACCOUNT_ID",701]]));'],
];

// Every case must stop analysis even if a neighbouring script supplies a
// plausible owner. In particular, the outer id is never evidence for a write.
export const ambiguousConfigs = [
  ['closure shadowing', 'const id = 702; { const put = () => window.config.USER_ID = id; const id = 701; put(); }'],
  ['an unresolved local in a closure', 'const id = 702; { const put = () => config.USER_ID = id; const id = getViewer(); put(); }'],
  ['function-scoped var', 'const id = 702; function put() { if (true) { var id = 701; } config.USER_ID = id; } put();'],
  ['an object binding', 'const {USER_ID} = data;'],
  ['a renamed owner binding', 'const {USER_ID: viewer} = data;'],
  ['a nested object assignment', '({data: {id: config.USER_ID}} = input);'],
  ['an array declaration', 'const [USER_ID] = [701];'],
  ['an array assignment', '[config["USER_" + "ID"]] = [701];'],
  ['a post-increment', 'config.USER_ID = 700; config.USER_ID++;'],
  ['a pre-decrement', 'const config = {USER_ID:702}; --config["USER_ID"];'],
  ['an identifier update', 'let ACCOUNT_ID = 702; ACCOUNT_ID--;'],
  ['a named constant key', 'const key = "USER_" + "ID"; config[key] = 701;'],
  ['scoped template constants', 'const suffix = "OTHER"; { const suffix = "ID", id = "701"; config = {[`USER_${suffix}`]: id}; }'],
  ['an interpolated key', 'window.config[`USER_${"I" + "D"}`] = 701;'],
  ['an interpolated value', 'window.config.USER_ID = `70${1}`;'],
  ['a computed object key', 'window.config = {[getKey()]: 701};'],
  ['a computed descriptor key', 'Object.defineProperty(config, key, {value:701});'],
  ['a qualified descriptor with a dynamic value', 'window.Object.defineProperty(config, "USER_ID", {value:id});'],
  ['a variable descriptor value', 'const id = 701; Object.defineProperty(config, "USER_ID", {value:id});'],
  ['a chained owner write', 'USER_ID = config.USER_ID = 701;'],
  ['the Pass 6 wrapped setter', 'window.config = {}; const k = "USER_ID"; (Reflect?.set)(window.config, k, 701);'],
  ['a wrapped setter with an unknown key', '(Reflect?.set)(config, k, 701);'],
  ['a wrapped descriptor with an unknown key', '(Object?.defineProperty)(config, k, {value:701});'],
  ['a setter via call with an unknown key', 'Reflect.set.call(null, config, key, 701);'],
  ['a descriptor via apply with an unknown value', 'Reflect.defineProperty.apply(null, [config,"USER_ID",{value:id}]);'],
  ['a bound setter with an unknown value', 'Reflect.set.bind(null, config, "USER_ID")(id);'],
  ['entries with a dynamic key', 'Object.fromEntries([[key,701]]);'],
  ['unresolved descriptor maps', 'Object.defineProperties(config, descriptors);'],
  ['unresolved assign sources', 'Object.assign(config, source);'],
  ['an alias in a call', 'put(config, "USER_ID", 701);'],
  ['an alias in an array', 'const data = [["ACCOUNT_ID", 701]];'],
  ['a standalone entry array', '[["USER_ID", 701]]'],
  ['an owner key variable', 'const key = "USER_ID";'],
];

export const header = 'Rank,From Name,From ID,To Name,To ID,Raw Base,Score (0-100),Active\r\n';

export function file(text) {
  return new Blob([text], { type: 'text/csv' });
}
