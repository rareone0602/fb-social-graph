import { profileURL } from './identity.js';
import { t, flagLabel } from './i18n.js';

let api = null;

export function disposeGraph() {
  api?.dispose();
  api = null;
  document.getElementById('chart-graph').replaceChildren();
  document.querySelectorAll('.d3-tooltip').forEach(el => el.remove());
}

export function highlightGraphNode(query) {
  api?.highlight(query);
}

function computeHeight(W) {
  const vh = window.innerHeight || 800;
  // Floor at 420 (orbit gets cramped below this), ceiling at 680 to match
  // the original desktop layout. Honour container width too — a square-ish
  // viewport reads better than a tall thin one.
  return Math.round(Math.min(680, Math.max(420, Math.min(vh * 0.7, W * 0.9))));
}

function isCoarsePointer() {
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

function clampTooltip(tip, x, y) {
  const rect = tip.node().getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const left = Math.max(8, Math.min(x, vw - rect.width - 8));
  const top  = Math.max(8, Math.min(y, vh - rect.height - 8));
  tip.style('left', left + 'px').style('top', top + 'px');
}

function ensureTooltip() {
  let tip = d3.select('body').select('.d3-tooltip');
  if (tip.empty()) tip = d3.select('body').append('div').attr('class', 'd3-tooltip');
  return tip;
}

export function renderGraph({ top, links }) {
  disposeGraph();
  const container = document.getElementById('chart-graph');
  const W = container.clientWidth || 860;
  const H = computeHeight(W);
  const cx = W / 2;
  const cy = H / 2;
  const MAX_ORBIT = Math.min(cx, cy) - 60;
  const CENTER_R = 28;

  const nodes = top.map(p => ({
    ...p,
    id: p.profileId,
    r: 7 + (p.normalised / 100) * 13,
    targetRadius: 55 + (1 - p.normalised / 100) * (MAX_ORBIT - 55),
  }));

  const centerNode = { id: 'center', fx: cx, fy: cy };
  const allNodes = [centerNode, ...nodes];

  const byId = new Map(nodes.map(n => [n.profileId, n]));

  const svg = d3.select('#chart-graph')
    .append('svg')
    .attr('width', '100%')
    .attr('height', H)
    .attr('viewBox', `0 0 ${W} ${H}`)
    .attr('role', 'img')
    .attr('aria-label', document.getElementById('graph-title').textContent);

  const defs = svg.append('defs');

  defs.append('marker')
    .attr('id', 'arrow')
    .attr('viewBox', '0 0 10 6')
    .attr('refX', 10).attr('refY', 3)
    .attr('markerWidth', 8).attr('markerHeight', 6)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,0 L10,3 L0,6 Z')
    .attr('fill', 'context-stroke');

  // Orbit rings stay outside the zoom layer — they're orientation cues, not
  // content. Drawn first so they sit underneath everything else.
  [0.25, 0.5, 0.75, 1].forEach(frac => {
    svg.append('circle')
      .attr('cx', cx).attr('cy', cy)
      .attr('r', 55 + frac * (MAX_ORBIT - 55))
      .attr('fill', 'none')
      .attr('stroke', 'var(--border)')
      .attr('stroke-dasharray', '3 5')
      .attr('opacity', 0.25);
  });

  // Everything below scales/pans together via d3.zoom().
  const zoomRoot = svg.append('g').attr('class', 'zoom-root');

  // User → friend edges (directed)
  const userLinks = zoomRoot.selectAll('line.orbit-link')
    .data(nodes).enter()
    .append('line')
    .attr('class', 'orbit-link')
    .attr('x1', cx).attr('y1', cy)
    .attr('stroke', d => d.active ? 'var(--accent)' : 'var(--node-inactive)')
    .attr('stroke-opacity', d => 0.15 + (d.normalised / 100) * 0.55)
    .attr('stroke-width', d => 0.5 + (d.normalised / 100) * 2)
    .attr('marker-end', 'url(#arrow)');

  // Imported friend → friend edges
  const importedEdges = links.map(e => ({
    ...e,
    sourceNode: byId.get(e.fromId),
    targetNode: byId.get(e.toId),
  }));
  const dense = importedEdges.length > 200;
  const importLinks = zoomRoot.selectAll('path.import-link')
    .data(importedEdges).enter()
    .append('path')
    .attr('fill', 'none')
    .attr('class', 'import-link')
    .attr('stroke', 'var(--accent2)')
    .attr('stroke-opacity', d => dense ? 0.18 : d.active ? 0.85 : 0.55)
    .attr('stroke-width', d => d.active ? 2 : 1.4)
    // Active edges get a chunkier dash so the visual cue isn't colour-only.
    .attr('stroke-dasharray', d => d.active ? '8 3' : '4 4')
    .attr('marker-end', 'url(#arrow)')
    .style('cursor', 'help');

  const nodeG = zoomRoot.selectAll('g.friend-node')
    .data(nodes).enter()
    .append('g')
    .attr('class', 'friend-node')
    .attr('tabindex', 0)
    .attr('role', d => profileURL(d.profileId) ? 'link' : 'img')
    .attr('aria-label', d => `${d.name} (${d.profileId}), ${t('graphHoverScore')} ${d.normalised.toFixed(0)}, ${flagLabel(d.active)}`)
    .style('cursor', 'pointer');

  nodeG.append('circle')
    .attr('class', 'node-bg')
    .attr('r', d => d.r)
    .attr('fill', d => d.active ? 'var(--accent)' : 'var(--node-inactive)')
    .attr('stroke', d => d.active ? 'var(--accent)' : 'var(--node-inactive)')
    .attr('stroke-width', 2)
    .attr('fill-opacity', d => d.active === null ? 0.2 : d.active ? 0.88 : 0)
    .attr('stroke-dasharray', d => d.active === null ? '2 2' : null);

  nodeG.append('circle')
    .attr('class', 'rank-badge')
    .attr('cx', d => d.r * 0.6)
    .attr('cy', d => d.r * 0.6)
    .attr('r', d => Math.max(6, d.r * 0.45))
    .attr('fill', 'var(--accent)')
    .attr('stroke', 'var(--bg-card)')
    .attr('stroke-width', 1.2);

  nodeG.append('text')
    .attr('class', 'rank-badge-text')
    .attr('x', d => d.r * 0.6)
    .attr('y', d => d.r * 0.6)
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'central')
    .attr('font-size', d => Math.max(6, d.r * 0.4) + 'px')
    .attr('fill', 'var(--on-accent)')
    .attr('pointer-events', 'none')
    .attr('font-family', "'Shantell Sans','Iansui',sans-serif")
    .text(d => d.rank);

  const labels = zoomRoot.selectAll('text.node-label')
    .data(nodes).enter()
    .append('text')
    .attr('class', 'node-label')
    .attr('text-anchor', 'middle')
    .attr('pointer-events', 'none')
    .text(d => d.name.length > 10 ? d.name.slice(0, 9) + '…' : d.name);

  // ── Centre "You" node ────────────────────────────────────────────────────
  const centerG = zoomRoot.append('g').attr('class', 'center-node');

  centerG.append('circle')
    .attr('cx', cx).attr('cy', cy).attr('r', CENTER_R)
    .attr('fill', 'var(--accent)')
    .attr('stroke', 'var(--paper)')
    .attr('stroke-width', 2);

  centerG.append('text')
    .attr('x', cx)
    .attr('y', cy)
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'central')
    .attr('font-size', '11px')
    .attr('font-weight', 'bold')
    .attr('fill', 'var(--on-accent)')
    .attr('pointer-events', 'none')
    .attr('font-family', "'Shantell Sans','Iansui',sans-serif")
    .text(t('graphCenter'));

  // ── Tooltip ───────────────────────────────────────────────────────────────
  const tooltip = ensureTooltip();

  // ── State ─────────────────────────────────────────────────────────────────
  let hoveredNode = null;
  let simRunning  = true;
  let nodeMoved   = false;
  let lastTappedId = null;
  const coarse = isCoarsePointer();

  // ── Drag behaviour ────────────────────────────────────────────────────────
  const drag = d3.drag()
    .on('start', function (event, d) {
      nodeMoved = false;
      tooltip.style('display', 'none');
      hoveredNode = null;
      simRunning = true;
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
      d3.select(this).style('cursor', 'grabbing');
    })
    .on('drag', (event, d) => {
      nodeMoved = true;
      d.fx = event.x;
      d.fy = event.y;
    })
    .on('end', function (event, d) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
      d3.select(this).style('cursor', 'pointer');
    });

  nodeG.call(drag);

  // ── Hover & tap behaviours ───────────────────────────────────────────────
  function showTooltip(title, d, x, y) {
    tooltip.node().replaceChildren();
    tooltip.style('display', 'block').append('strong').text(title);
    tooltip.append('div').text(t('graphHoverScore') + ' ' + (d.normalised?.toFixed(1) ?? '—'));
    tooltip.append('div').text(flagLabel(d.active));
    clampTooltip(tooltip, x + 14, y - 36);
  }

  function showNodeTooltip(d, x, y) {
    showTooltip(d.name + ' · ' + d.profileId, d, x, y);
  }

  function showEdgeTooltip(d, x, y) {
    showTooltip(`${d.sourceNode.name} (${d.fromId}) → ${d.targetNode.name} (${d.toId})`, d, x, y);
  }

  function openProfile(d) {
    const url = profileURL(d.profileId);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  nodeG
    .on('mouseover', (event, d) => {
      if (coarse) return;
      hoveredNode = d;
      const sel = d3.select(event.currentTarget).raise();
      if (!simRunning) sel.attr('transform', `translate(${d.x},${d.y}) scale(1.4)`);
      showNodeTooltip(d, event.clientX, event.clientY);
    })
    .on('mousemove', event => {
      if (coarse) return;
      clampTooltip(tooltip, event.clientX + 14, event.clientY - 36);
    })
    .on('mouseout', function (_, d) {
      if (coarse) return;
      hoveredNode = null;
      if (!simRunning) d3.select(this).attr('transform', `translate(${d.x},${d.y})`);
      tooltip.style('display', 'none');
    })
    .on('click', (event, d) => {
      if (nodeMoved) { nodeMoved = false; return; }
      if (coarse) {
        // Touch: first tap shows tooltip, second tap on same node opens.
        if (lastTappedId !== d.id) {
          lastTappedId = d.id;
          showNodeTooltip(d, event.clientX || (event.touches && event.touches[0]?.clientX) || 0,
                             event.clientY || (event.touches && event.touches[0]?.clientY) || 0);
          return;
        }
        lastTappedId = null;
        tooltip.style('display', 'none');
      }
      openProfile(d);
    })
    .on('keydown', (event, d) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openProfile(d);
      }
    })
    .on('focus', (event, d) => {
      const r = event.currentTarget.getBoundingClientRect();
      showNodeTooltip(d, r.right, r.top);
    })
    .on('blur', () => tooltip.style('display', 'none'));

  importLinks
    .on('mouseover', (event, d) => {
      if (coarse) return;
      showEdgeTooltip(d, event.clientX, event.clientY);
    })
    .on('mousemove', event => {
      if (coarse) return;
      clampTooltip(tooltip, event.clientX + 14, event.clientY - 36);
    })
    .on('mouseout', () => {
      if (coarse) return;
      tooltip.style('display', 'none');
    })
    .on('click', (event, d) => {
      if (!coarse) return;
      showEdgeTooltip(d, event.clientX, event.clientY);
    });

  // Tap empty space to dismiss the tooltip.
  svg.on('click', function (event) {
    if (event.target === this) {
      lastTappedId = null;
      tooltip.style('display', 'none');
    }
  });

  // ── Force simulation ──────────────────────────────────────────────────────

  function shortenToNode(x1, y1, x2, y2, targetR) {
    const dx = x2 - x1, dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const ratio = (dist - targetR - 2) / dist;
    return { x: x1 + dx * ratio, y: y1 + dy * ratio };
  }

  const simLinks = nodes.map(n => ({
    source: centerNode,
    target: n,
    strength: 0.08 + (n.normalised / 100) * 0.12,
  }));
  for (const e of importedEdges) {
    simLinks.push({
      source: e.sourceNode,
      target: e.targetNode,
      strength: 0.05,
    });
  }

  const simulation = d3.forceSimulation(allNodes)
    .force('radial',    d3.forceRadial(d => d.targetRadius || 0, cx, cy).strength(d => d === centerNode ? 0 : 0.3 + (d.normalised / 100) * 0.5))
    .force('link',      d3.forceLink(simLinks).strength(d => d.strength).distance(d => d.target.targetRadius || 120))
    .force('charge',    d3.forceManyBody().strength(d => d === centerNode ? 0 : -25))
    .force('collision', d3.forceCollide(d => d === centerNode ? 0 : d.r + 14))
    .on('tick', draw)
    .on('end', () => { simRunning = false; });

  function draw() {
    userLinks.each(function (d) {
      const end = shortenToNode(cx, cy, d.x, d.y, d.r);
      d3.select(this).attr('x2', end.x).attr('y2', end.y);
    });

    // One path write per edge. Offset each direction to its own side.
    importLinks.attr('d', ({ sourceNode: a, targetNode: b }) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const bend = Math.min(0.2, 18 / (Math.hypot(dx, dy) || 1));
      const x = (a.x + b.x) / 2 - dy * bend;
      const y = (a.y + b.y) / 2 + dx * bend;
      const end = shortenToNode(x, y, b.x, b.y, b.r);
      return `M${a.x},${a.y} Q${x},${y} ${end.x},${end.y}`;
    });

    nodeG.attr('transform', d => {
      const base = `translate(${d.x},${d.y})`;
      return d === hoveredNode ? `${base} scale(1.4)` : base;
    });
    labels.attr('x', d => {
      const dx = d.x - cx, dy = d.y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      return d.x + (dx / dist) * (d.r + 13);
    }).attr('y', d => {
      const dx = d.x - cx, dy = d.y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      return d.y + (dy / dist) * (d.r + 13) + 4;
    });
  }
  if (dense || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    simulation.stop().tick(120);
    simRunning = false;
  }
  draw();

  // ── Pinch / wheel zoom and pan ────────────────────────────────────────────
  const zoom = d3.zoom()
    .scaleExtent([0.5, 4])
    .filter(event => {
      // Allow wheel + touch + non-primary mouse, but never start a pan from
      // a friend node (they have their own drag handler).
      if (event.target.closest('.friend-node')) return false;
      return !event.button;
    })
    .on('zoom', e => zoomRoot.attr('transform', e.transform));
  svg.call(zoom);

  // ── Highlight API (used by search) ────────────────────────────────────────
  function highlight(name) {
    const q = (name || '').toLowerCase().trim();
    if (!q) {
      nodeG.classed('faded', false).classed('highlight', false);
      userLinks.classed('faded', false);
      importLinks.classed('faded', false);
      labels.classed('faded', false);
      return;
    }
    const matches = d => d.name.toLowerCase().includes(q) || d.profileId.toLowerCase().includes(q);
    nodeG.classed('faded', d => !matches(d)).classed('highlight', matches);
    labels.classed('faded', d => !matches(d));
    userLinks.classed('faded', d => !matches(d));
    importLinks.classed('faded', d => !matches(d.sourceNode) && !matches(d.targetNode));
  }

  api = {
    highlight,
    dispose() {
      simulation.on('tick', null).on('end', null).stop();
      zoom.on('zoom', null);
      svg.interrupt().on('.zoom', null).on('click', null);
      svg.selectAll('*').interrupt().on('.drag', null).on('.', null);
      // D3 installs temporary window listeners during mouse gestures.
      const win = d3.select(window);
      if (win.on('mousemove.drag') || win.on('mousemove.zoom')) {
        win.on('.drag', null).on('.zoom', null);
        d3.dragEnable(window);
      }
      tooltip.remove();
      svg.remove();
    },
  };
}
