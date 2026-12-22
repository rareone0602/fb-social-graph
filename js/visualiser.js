import { t, flagLabel } from './i18n.js';
import { profileURL } from './identity.js';
import { PAGE_SIZE } from './store.js';
import { disposeGraph, renderGraph, highlightGraphNode } from './graph.js';

export const byId = id => document.getElementById(id);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function clearCharts() {
  disposeGraph();
  for (const id of ['charts', 'table-container', 'contributors', 'graph-title', 'table-title', 'search-count', 'import-status']) {
    byId(id).replaceChildren();
  }
  for (const id of ['results', 'contributors', 'legend-import', 'import-status', 'btn-combined']) byId(id).hidden = true;
  byId('search-input').value = '';
}

// Use the same bounded window for results, contributor lists and the dialog.
function pager(total, offset) {
  const nav = element('nav', undefined, 'pager actions');
  if (total <= PAGE_SIZE) {
    nav.hidden = true;
    return nav;
  }
  function button(key, start) {
    const b = element('button', t(key), 'btn quiet');
    b.type = 'button';
    b.disabled = start < 0 || start >= total;
    b.dataset.offset = start;
    return b;
  }
  const range = `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} / ${total}`;
  nav.append(button('previous', offset - PAGE_SIZE), element('span', range), button('next', offset + PAGE_SIZE));
  return nav;
}

export function renderOptions({ rows, total, offset }) {
  const select = byId('import-modal-select');
  select.replaceChildren();
  for (const p of rows) {
    const option = element('option', `${p.name} · ${p.profileId}`);
    option.value = p.profileId;
    select.append(option);
  }
  select.selectedIndex = -1;
  byId('import-modal-confirm').disabled = true;
  byId('option-pages').replaceChildren(pager(total, offset));
}

export function renderContributors({ contributors, sources, offset }) {
  const wrap = byId('contributors');
  wrap.replaceChildren();
  wrap.hidden = !sources;
  byId('btn-combined').hidden = !sources;
  if (!sources) return;
  wrap.append(element('span', t('contributorsLabel'), 'contributors-label'));
  for (const { id, name, count } of contributors) {
    const chip = element('span', undefined, 'contributor-chip');
    const label = `${name} · ${id}`;
    const button = element('button', '×', 'chip-remove btn quiet');
    button.dataset.id = id;
    button.setAttribute('aria-label', t('removeContributor', label));
    chip.append(element('span', label, 'chip-name'), element('span', count, 'chip-count'), button);
    wrap.append(chip);
  }
  wrap.append(pager(sources, offset));
}

function summary({ top, counts, mutual }) {
  const { yes, no, unknown } = counts;
  const stats = element('div');
  stats.id = 'stats-bar';
  function tile(key, value, note) {
    const stat = element('div', undefined, 'stat');
    stat.append(element('span', t(key), 'stat-label'), element('span', value, 'stat-val hand'));
    if (note) stat.append(element('span', note, 'stat-label'));
    stats.append(stat);
  }
  tile('statTopLabel', top[1]?.rank === 1 ? t('tie') : top[0].name);
  tile('statActiveLabel', yes + no ? `${yes} / ${yes + no}` : t('unknown'), t('flagCounts', yes, no, unknown));
  tile('statMutualLabel', mutual === null ? t('insufficient') : flagLabel(Boolean(mutual)));
  byId('charts').replaceChildren(stats);
}

export function renderView(view) {
  byId('results').hidden = false;
  byId('graph-title').textContent = t(view.top[0].origin === 'inbox' ? 'inboxTitle' : 'graphTitle');
  byId('legend-import').hidden = !view.links.length;
  renderContributors(view);
  summary(view);
  renderGraph(view);
  highlightGraphNode(byId('search-input').value);
}

export function renderTable({ rows, total, offset }) {
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const key of ['colRank', 'colName', 'colRaw', 'colScore', 'colActive']) {
    header.append(element('th', t(key), ['colName', 'colActive'].includes(key) ? undefined : 'n'));
  }
  const body = table.createTBody();
  for (const p of rows) {
    const row = body.insertRow();
    row.dataset.id = p.profileId;
    const name = element('td');
    const url = profileURL(p.profileId);
    const label = element(url ? 'a' : 'span', p.name, 'profile-link');
    if (url) {
      label.href = url;
      label.target = '_blank';
      label.rel = 'noopener noreferrer';
    }
    name.append(label, ' ', element('small', p.profileId));
    row.append(element('td', p.rank, 'n'), name, element('td', p.rawBase?.toFixed(6) ?? '—', 'n'),
      element('td', p.normalised.toFixed(2), 'n'), element('td', flagLabel(p.active)));
  }
  byId('table-title').textContent = t('tableTitle', total);
  byId('table-container').replaceChildren(table, pager(total, offset));
  byId('search-count').textContent = t('searchCount', total);
  highlightGraphNode(byId('search-input').value);
}
