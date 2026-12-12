import { readCSV, rowError } from './csv.js';
import { compareDecimalText } from './identity.js';

export const PAGE_SIZE = 100;
const ORBIT_SIZE = 50;

// Never compare a raw feature to a normalized score or fall back from an
// incomplete set of explicit ranks to a more convenient measurement.
function rankingField(entries) {
  let ranked = false, allRaw = true, allScored = true;
  for (const e of entries.values()) {
    if (e.rank !== null) ranked = true;
    if (e.rawBase === null) allRaw = false;
    if (e.normalised === null) allScored = false;
  }
  return ranked ? 'rank' : allRaw ? 'rawBase' : allScored ? 'normalised' : null;
}

// Positive means a outranks b. A rounded tie needs the original CSV tokens.
function compareEntries(a, b, field) {
  if (field === 'rank') return b.rank - a.rank;
  if (a[field] !== b[field]) return a[field] - b[field];
  const text = field === 'rawBase' ? 'rawText' : 'scoreText';
  return compareDecimalText(a[text], b[text]);
}

export function mutualBestFriends(selfId, profiles, rankings) {
  if (!selfId || !profiles.length || profiles[1]?.rank === 1) return null;
  const ranking = rankings.get(profiles[0].profileId);
  if (!ranking?.size) return null;
  const field = rankingField(ranking);
  if (!field) return null;
  let winner = null, tied = false;
  for (const e of ranking.values()) {
    if (e.inferred || e.origin === 'projected' || e[field] === null) return null;
    const order = winner ? compareEntries(e, winner, field) : 1;
    if (order > 0) {
      winner = e;
      tied = false;
    } else if (order === 0) tied = true;
  }
  if (tied || (field === 'rank' && winner.rank !== 1)) return null;
  return Number(winner.toId === selfId);
}

// Preserve supplied ranks. Derive missing ranks only for wholly unranked
// lists with a common measurement, never across contributor boundaries.
function* rankedEdges(entries) {
  const field = rankingField(entries);
  if (!field || field === 'rank') {
    yield* entries.values();
    return;
  }
  const sorted = Array.from(entries.values()).sort((a, b) => compareEntries(b, a, field));
  let rank;
  for (const [i, e] of sorted.entries()) {
    if (!i || compareEntries(e, sorted[i - 1], field) !== 0) rank = i + 1;
    yield { ...e, rank };
  }
}

function group(map, id) {
  if (!map.has(id)) map.set(id, new Map());
  return map.get(id);
}

function validateDuplicate(existing, edge, row) {
  // A blank rank supplies no evidence. Keep any explicit rank and reject
  // incompatible ones, even when a blank row occurs between them.
  if ((existing.rank !== null && edge.rank !== null && existing.rank !== edge.rank) ||
      existing.active !== edge.active || existing.origin !== edge.origin || existing.inferred !== edge.inferred ||
      compareDecimalText(existing.rawText, edge.rawText) !== 0 ||
      compareDecimalText(existing.scoreText, edge.scoreText) !== 0) {
    throw rowError(row, 'Conflicting measurements for this pair. Remove the contributor before replacing a ranking.');
  }
}

export class GraphStore {
  constructor({ profiles, selfId, selfName }) {
    this.profiles = profiles;
    this.selfId = selfId;
    this.selfName = selfName;
    this.rankings = new Map();
    this.byId = new Map();
    this.names = new Map();
    this.counts = { yes: 0, no: 0, unknown: 0 };
    const index = (id, name) => {
      this.byId.set(id, name);
      if (!name) return;
      const key = name.toLowerCase();
      this.names.set(key, this.names.has(key) ? null : id);
    };
    if (selfId) index(selfId, selfName);
    for (const p of profiles) {
      index(p.profileId, p.name);
      this.counts[p.active === null ? 'unknown' : p.active ? 'yes' : 'no']++;
    }
  }

  // Stage only distinct pairs. The live rankings stay untouched on any error
  // or cancellation, including a malformed last record or a dismissed dialog.
  async stage(file, encoding) {
    const groups = new Map();
    let skipped = 0, separate = 0, anonymousName;
    await readCSV(file, encoding, (e, row) => {
      if (!e.fromId) {
        if (anonymousName !== undefined && anonymousName !== e.fromName) throw rowError(row, 'Multiple unidentified contributors.');
        anonymousName = e.fromName;
      }
      if (!e.toId) {
        e.toId = this.names.get(e.toName.toLowerCase());
        if (!e.toId) throw rowError(row, 'Missing or ambiguous legacy profile ID.');
      }
      if (e.fromId && (e.fromId === this.selfId || e.fromId === e.toId)) {
        skipped++;
        return;
      }
      const entries = group(groups, e.fromId);
      const existing = entries.get(e.toId);
      if (existing) {
        validateDuplicate(existing, e, row);
        existing.rank ??= e.rank;
        skipped++;
        return;
      }
      // Unfamiliar IDs are separate people even if their names match a local
      // profile. Preserve them in the ranking, outside the displayed orbit.
      if ((e.fromId && !this.byId.has(e.fromId)) || !this.byId.has(e.toId)) separate++;
      e.row = row;
      entries.set(e.toId, e);
    });
    return { groups, skipped, separate };
  }

  commit(batch, selectedId) {
    const { groups } = batch;
    if (groups.has('')) {
      if (!this.byId.has(selectedId) || selectedId === this.selfId || groups.has(selectedId)) {
        throw new Error('Select a distinct contributor ID.');
      }
      const entries = groups.get('');
      groups.delete('');
      if (entries.delete(selectedId)) batch.skipped++;
      for (const e of entries.values()) e.fromId = selectedId;
      if (entries.size) groups.set(selectedId, entries);
    }
    // Check every conflict before filling any blanks in live rankings.
    for (const [id, entries] of groups) {
      const previous = this.rankings.get(id);
      for (const [to, e] of entries) {
        const existing = previous?.get(to);
        if (existing) validateDuplicate(existing, e, e.row);
      }
    }
    let added = 0;
    for (const [id, entries] of groups) {
      const ranking = group(this.rankings, id);
      for (const [to, e] of entries) {
        const existing = ranking.get(to);
        if (existing) {
          existing.rank ??= e.rank;
          batch.skipped++;
          continue;
        }
        e.fromName ||= this.byId.get(id) || id;
        ranking.set(to, e);
        added++;
      }
    }
    return { added, skipped: batch.skipped, separate: batch.separate };
  }

  *edges(combined = false) {
    for (const p of this.profiles) {
      yield {
        ...p, fromId: this.selfId, fromName: this.selfName || 'You',
        toId: p.profileId, toName: p.name, scope: 'owner',
      };
    }
    if (combined) {
      for (const ranking of this.rankings.values()) {
        for (const e of rankedEdges(ranking)) yield { ...e, scope: 'imported' };
      }
    }
  }

  view(offset = 0) {
    const mutual = mutualBestFriends(this.selfId, this.profiles, this.rankings);
    const top = this.profiles.slice(0, ORBIT_SIZE);
    const links = [];
    for (const p of top) {
      const entries = this.rankings.get(p.profileId);
      if (!entries) continue;
      for (const target of top) {
        const edge = entries.get(target.profileId);
        if (edge) links.push(edge);
      }
    }
    const contributors = [];
    let i = 0;
    for (const [id, entries] of this.rankings) {
      if (i++ < offset) continue;
      contributors.push({ id, name: this.byId.get(id) || entries.values().next().value.fromName, count: entries.size });
      if (contributors.length === PAGE_SIZE) break;
    }
    return { top, links, mutual, counts: this.counts, contributors, offset, sources: this.rankings.size };
  }

  // Search the full list in the worker, sending only the visible page to the DOM.
  page(query, offset = 0) {
    const key = query.trim().toLowerCase();
    if (key !== this.query) {
      this.query = key;
      this.matches = key ? this.profiles.filter(p => p.name.toLowerCase().includes(key) || p.profileId.toLowerCase().includes(key)) : this.profiles;
    }
    return { rows: this.matches.slice(offset, offset + PAGE_SIZE), total: this.matches.length, offset, query };
  }
}
