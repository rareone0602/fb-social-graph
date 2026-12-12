import { parseFacebookSource } from './parser.js';
import { GraphStore } from './store.js';
import { exportCSV } from './csv.js';

// Each worker belongs to exactly one analysis. Termination cancels synchronous
// parsing, pending stream reads, staged imports, searches and serialization.
let store;
let pending;
async function handle(message) {
  const { type, query, offset } = message;
  switch (type) {
    case 'analyse': {
      const result = parseFacebookSource(message.source);
      if (!result.profiles.length) return { type: 'empty' };
      store = new GraphStore(result);
      return { type: 'ready', view: store.view(), page: store.page('') };
    }
    case 'import': {
      const batch = await store.stage(message.file, message.encoding);
      if (batch.groups.has('')) {
        pending = batch;
        return { type: 'choose', page: store.page('') };
      }
      const report = store.commit(batch);
      return { type: 'updated', view: store.view(), report };
    }
    case 'confirm': {
      const batch = pending;
      pending = null;
      const report = store.commit(batch, message.id);
      return { type: 'updated', view: store.view(), report };
    }
    case 'cancel':
      pending = null;
      return;
    case 'remove':
      store.rankings.delete(message.id);
      return { type: 'updated', view: store.view() };
    case 'contributors':
      return { type, view: store.view(offset) };
    case 'search':
    case 'options':
      return { type, page: store.page(query, offset) };
    case 'export':
      return { type, blob: exportCSV(store.edges(message.combined)), combined: message.combined };
  }
}

// A file stream yields to the event loop. Serialize requests so an export
// cannot race a partial import or overtake a contributor removal.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const reply = await handle(data);
      if (reply) self.postMessage({ ...reply, generation: data.generation });
    } catch (err) {
      self.postMessage({ type: 'error', operation: data.type, message: err.message, generation: data.generation });
    }
  });
};
