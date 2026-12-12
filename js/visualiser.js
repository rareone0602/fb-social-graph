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
  for (const id of ['charts', 'table-container', 'contributors', 'graph-title', 'search-count', 'import-status']) {
    byId(id).replaceChildren();
  }
  for (const id of ['contributors', 'legend-import', 'import-status', 'btn-combined', 'export-note']) byId(id).hidden = true;
  byId('graph-section').style.display = 'none';
  byId('table-controls').style.display = 'none';
  byId('search-input').value = '';
}

// Use the same bounded window for results, contributor lists and the dialog.
function pager(total, offset) {
  const nav = element('nav', undefined, 'pager');
  if (total <= PAGE_SIZE) {
    nav.hidden = true;
    return nav;
  }
  function button(key, start) {
    const b = element('button', t(key));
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
    const button = element('button', '×', 'chip-remove');
    button.dataset.id = id;
    button.setAttribute('aria-label', t('removeContributor', label));
    chip.append(element('span', label, 'chip-name'), element('span', count, 'chip-count'), button);
    wrap.append(chip);
  }
  wrap.append(pager(sources, offset));
}

function summary({ top, counts, mutual }) {
  const { yes, no, unknown } = counts;
  const stats = element('div', undefined, 'stats-bar');
  stats.id = 'stats-bar';
  function tile(key, value) {
    const stat = element('div', undefined, 'stat');
    stat.append(element('span', t(key), 'stat-label'), element('span', value, 'stat-val'));
    stats.append(stat);
  }
  tile('statTopLabel', top[1]?.rank === 1 ? t('tie') : top[0].name);
  tile('statActiveLabel', yes + no ? `${yes} / ${yes + no}` : t('unknown'));
  tile('statMutualLabel', mutual === null ? t('insufficient') : flagLabel(Boolean(mutual)));

  const figure = element('figure');
  figure.id = 'chart-donut';
  const colors = ['var(--accent)', 'var(--node-inactive)', 'var(--border-sub)'];
  const arcs = d3.pie().sort(null)([yes, no, unknown]);
  d3.select(figure).append('svg').attr('viewBox', '-75 -75 150 150').attr('aria-hidden', true)
    .selectAll('path').data(arcs).join('path')
    .attr('fill', (_, i) => colors[i])
    .attr('d', d3.arc().innerRadius(45).outerRadius(72));
  figure.append(element('figcaption', t('chartDonut', yes, no, unknown)));
  byId('charts').replaceChildren(stats, figure);
}

export function renderView(view) {
  byId('graph-section').style.display = 'block';
  byId('table-controls').style.display = 'flex';
  byId('export-note').hidden = false;
  byId('graph-title').textContent = t(view.top[0].origin === 'inbox' ? 'inboxTitle' : 'graphTitle');
  byId('legend-import').hidden = !view.links.length;
  byId('search-input').placeholder = t('searchPlaceholder');
  renderContributors(view);
  summary(view);
  renderGraph(view);
  highlightGraphNode(byId('search-input').value);
}

export function renderTable({ rows, total, offset }) {
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const key of ['colRank', 'colName', 'colRaw', 'colScore', 'colActive']) header.append(element('th', t(key)));
  const body = table.createTBody();
  for (const p of rows) {
    const row = body.insertRow();
    if (p.active) row.className = 'active-yes';
    row.dataset.id = p.profileId;
    const name = element('td', undefined, 'td-name');
    const url = profileURL(p.profileId);
    const label = element(url ? 'a' : 'span', p.name, 'profile-link');
    if (url) {
      label.href = url;
      label.target = '_blank';
      label.rel = 'noopener noreferrer';
    }
    name.append(label, element('small', p.profileId));
    row.append(element('td', p.rank), name, element('td', p.rawBase?.toFixed(6) ?? '—'),
      element('td', p.normalised.toFixed(2)), element('td', flagLabel(p.active)));
  }
  byId('table-container').replaceChildren(element('h2', t('tableTitle', total)), table, pager(total, offset));
  byId('search-count').textContent = t('searchCount', total);
  highlightGraphNode(byId('search-input').value);
}
