import { applyLang, t } from './i18n.js';
import { Session } from './session.js';
import { byId, clearCharts, renderView, renderTable, renderOptions, renderContributors } from './visualiser.js';
import { renderGraph, highlightGraphNode } from './graph.js';
import { shareGraph, captureGraphAsPng } from './share.js';

const session = new Session();
const input = byId('source-input');
const analyse = byId('btn-analyse');
const search = byId('search-input');
const dialog = byId('import-modal');
const select = byId('import-modal-select');
const filter = byId('import-filter');
const share = byId('btn-share');
let view, page, report, capture, resizeTimer, toastTimer, searchTimer;

function showError(message = '') {
  byId('error-msg').textContent = message;
  byId('error-msg').style.display = message ? 'block' : 'none';
}

function toast(message) {
  const el = byId('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

function closeDialog() {
  if (dialog.open) dialog.close();
  select.replaceChildren();
  filter.value = '';
  byId('option-pages').replaceChildren();
  byId('import-modal-confirm').disabled = true;
}

function cancelCapture() {
  capture?.abort();
  capture = null;
  share.disabled = false;
  share.textContent = t('btnShare');
}

function reset() {
  session.clear();
  cancelCapture();
  clearTimeout(resizeTimer);
  clearTimeout(searchTimer);
  clearTimeout(toastTimer);
  view = page = report = null;
  closeDialog();
  clearCharts();
  showError();
  byId('toast').classList.remove('show');
  byId('toast').textContent = '';
  byId('csv-file-input').value = '';
  byId('btn-import').disabled = false;
  analyse.textContent = t('btnAnalyse');
  analyse.disabled = !input.value.trim();
}

function clear() {
  input.value = '';
  byId('csv-encoding').value = 'utf-8';
  reset();
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

function updateReport() {
  byId('import-status').hidden = !report;
  byId('import-status').textContent = report ? t('imported', report) : '';
}

function fail(message) {
  reset();
  showError(message);
}

function receive(data) {
  switch (data.type) {
    case 'empty':
      return fail(t('errorEmpty'));
    case 'error':
      if (data.operation === 'analyse') return fail(t('errorParse') + data.message);
      byId('btn-import').disabled = false;
      showError(t('errorParse') + data.message);
      break;
    case 'ready':
      analyse.disabled = false;
      analyse.textContent = t('btnAnalyse');
      view = data.view;
      page = data.page;
      renderView(view);
      renderTable(page);
      byId('graph-section').scrollIntoView();
      break;
    case 'updated':
      cancelCapture();
      byId('btn-import').disabled = false;
      view = data.view;
      report = data.report;
      updateReport();
      renderView(view);
      if (report) byId('graph-section').scrollIntoView();
      break;
    case 'contributors':
      view = data.view;
      renderContributors(view);
      break;
    case 'choose':
      renderOptions(data.page);
      dialog.showModal();
      break;
    case 'options':
      if (dialog.open && data.page.query === filter.value) renderOptions(data.page);
      break;
    case 'search':
      if (data.page.query === search.value) {
        page = data.page;
        renderTable(page);
      }
      break;
    case 'export':
      download(data.blob, data.combined ? 'fb_all_rankings.csv' : 'fb_social_graph.csv');
      break;
  }
}

input.addEventListener('input', () => {
  if (session.worker) reset();
  else {
    analyse.disabled = !input.value.trim();
    showError();
  }
});

analyse.addEventListener('click', () => {
  reset();
  if (analyse.disabled) return;
  analyse.disabled = true;
  analyse.textContent = t('btnParsing');
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    let worker;
    try { worker = new Worker(url); }
    finally { URL.revokeObjectURL(url); }
    const signal = session.start(worker, receive, () => fail(t('errorWorker')));
    // A file picker opened under another account cannot dispatch to this one.
    const picker = byId('csv-file-input').cloneNode(false);
    byId('csv-file-input').replaceWith(picker);
    picker.addEventListener('change', () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file || !view || byId('btn-import').disabled) return;
      showError();
      byId('btn-import').disabled = true;
      session.send('import', { file, encoding: byId('csv-encoding').value });
    }, { signal });
    session.send('analyse', { source: input.value });
  } catch { fail(t('errorWorker')); }
});

byId('btn-clear').addEventListener('click', clear);
window.addEventListener('pagehide', clear);

byId('btn-import').addEventListener('click', () => {
  if (view) byId('csv-file-input').click();
  else toast(t('importModalNoData'));
});

select.addEventListener('change', () => { byId('import-modal-confirm').disabled = !select.value; });
filter.addEventListener('input', () => {
  select.replaceChildren();
  byId('import-modal-confirm').disabled = true;
  session.send('options', { query: filter.value });
});
byId('import-modal-confirm').addEventListener('click', () => {
  if (!dialog.open || !select.value) return;
  session.send('confirm', { id: select.value });
  closeDialog();
});

function cancelImport() {
  if (!dialog.open) return;
  session.send('cancel');
  closeDialog();
  byId('btn-import').disabled = false;
}
byId('import-modal-cancel').addEventListener('click', cancelImport);
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  cancelImport();
});
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) cancelImport();
});

function onPage(id, callback) {
  byId(id).addEventListener('click', event => {
    const offset = event.target.dataset.offset;
    if (offset !== undefined) callback(Number(offset));
  });
}
onPage('option-pages', offset => session.send('options', { query: filter.value, offset }));
onPage('table-container', offset => session.send('search', { query: search.value, offset }));
onPage('contributors', offset => session.send('contributors', { offset }));
byId('contributors').addEventListener('click', event => {
  if (event.target.matches('.chip-remove')) session.send('remove', { id: event.target.dataset.id });
});

search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => session.send('search', { query: search.value }), 80);
});
search.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    search.value = '';
    search.dispatchEvent(new Event('input'));
    search.blur();
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || !view || dialog.open) return;
  if (event.target.matches('input, textarea, select')) return;
  event.preventDefault();
  search.focus();
});
window.addEventListener('resize', () => {
  if (!view) return;
  clearTimeout(resizeTimer);
  const generation = session.generation;
  resizeTimer = setTimeout(() => {
    if (session.generation !== generation) return;
    renderGraph(view);
    highlightGraphNode(search.value);
  }, 200);
});

byId('btn-export').addEventListener('click', () => {
  if (view) session.send('export', { combined: false });
});
byId('btn-combined').addEventListener('click', () => {
  if (view?.sources) session.send('export', { combined: true });
});
share.addEventListener('click', async () => {
  if (!view || capture) return;
  capture = new AbortController();
  const { signal } = capture;
  share.disabled = true;
  share.textContent = t('capturing');
  try {
    const result = await shareGraph({ capture: captureGraphAsPng, title: byId('graph-title').textContent, signal, download });
    if (result && !signal.aborted) toast(t(result));
  } catch {
    if (!signal.aborted) toast(t('toastFailed'));
  } finally {
    if (!signal.aborted) cancelCapture();
  }
});

function applyTheme(theme) {
  for (const name of ['light', 'dark']) {
    document.documentElement.classList.toggle('theme-' + name, theme === name);
    byId('btn-theme-' + name).classList.toggle('active', theme === name);
  }
}

function setLang(lang) {
  applyLang(lang);
  for (const name of ['zh', 'en']) byId('btn-' + name).classList.toggle('active', name === lang);
  if (view) {
    renderView(view);
    renderTable(page);
    updateReport();
  } else if (session.worker) analyse.textContent = t('btnParsing');
  if (capture) share.textContent = t('capturing');
}

for (const [key, options, apply, fallback] of [
  ['theme', ['light', 'dark'], applyTheme, matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'],
  ['lang', ['zh', 'en'], setLang, 'zh'],
]) {
  const storageKey = 'fb-sg-' + key;
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage is optional. */ }
  apply(options.includes(saved) ? saved : fallback);
  for (const value of options) {
    byId('btn-' + (key === 'theme' ? 'theme-' : '') + value).addEventListener('click', () => {
      apply(value);
      try { localStorage.setItem(storageKey, value); } catch { /* Storage is optional. */ }
    });
  }
}
byId('mobile-banner').hidden = !matchMedia('(pointer: coarse)').matches;
