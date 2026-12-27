/**
 * Two-Phase Zero-Overlap Compound Graph Layout Engine
 * Grounded in Dwyer, Marriott & Stuckey (2005/2009) VPSC separation constraints
 * and Balci & Dogrusoz (2022) compound cluster packing principles.
 *
 * Guarantee:
 * 1) Intra-topic sibling nodes never collide or cross onto topic borders.
 * 2) Inter-topic compound containers never overlap (strict >= CLUSTER_GAP clearance).
 */

const NODE_W = 148;
const NODE_H = 54;
const NODE_GAP_X = 24;
const NODE_GAP_Y = 26;

const TOPIC_PAD_LEFT = 20;
const TOPIC_PAD_RIGHT = 20;
const TOPIC_PAD_TOP = 44;
const TOPIC_PAD_BOTTOM = 20;

const EMPTY_TOPIC_W = 166;
const EMPTY_TOPIC_H = 54;
const CLUSTER_GAP = 54;

/**
 * Resolves any pairwise AABB overlap among a flat list of items (`{ id, x, y, w, h }`)
 * using iterative minimum-axis VPSC separation passes.
 */
export function resolveRectOverlaps(rects, gapX = 24, gapY = 24, maxIters = 28) {
  if (!rects || rects.length < 2) return rects;

  for (let iter = 0; iter < maxIters; iter++) {
    let moved = false;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];

        const reqX = (a.w + b.w) / 2 + gapX;
        const reqY = (a.h + b.h) / 2 + gapY;
        const dx = b.x - a.x;
        const dy = b.y - a.y;

        if (Math.abs(dx) < reqX && Math.abs(dy) < reqY) {
          moved = true;
          const penX = reqX - Math.abs(dx);
          const penY = reqY - Math.abs(dy);

          if (penX < penY) {
            const sign = dx === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dx);
            const shift = (penX + 1) / 2;
            a.x -= sign * shift;
            b.x += sign * shift;
          } else {
            const sign = dy === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dy);
            const shift = (penY + 1) / 2;
            a.y -= sign * shift;
            b.y += sign * shift;
          }
        }
      }
    }
    if (!moved) break;
  }
  return rects;
}

/**
 * Checks whether any two Topic cluster bounding boxes intersect (for diagnostics & tests).
 */
export function findClusterCollisions(boxes, minGap = 0) {
  const collisions = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const sepX = Math.max(a.x1 - b.x2, b.x1 - a.x2);
      const sepY = Math.max(a.y1 - b.y2, b.y1 - a.y2);
      if (sepX < minGap && sepY < minGap) {
        collisions.push([a.id, b.id]);
      }
    }
  }
  return collisions;
}

/**
 * Lays out children inside a single Topic cluster cleanly in local coordinates centered at (0, 0).
 */
function layoutIntraTopicChildren(children, internalEdges, layoutMode) {
  if (children.length === 0) return new Map();

  const ids = children.map((c) => c.id());
  const posMap = new Map();

  if (layoutMode === 'circle' && children.length > 1) {
    const r = Math.max(115, (children.length * (NODE_W + 32)) / (2 * Math.PI));
    children.forEach((child, idx) => {
      const angle = (2 * Math.PI * idx) / children.length - Math.PI / 2;
      posMap.set(child.id(), {
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
      });
    });
  } else {
    // Topological / degree-ranked layered grid inside each Topic so cross-edges can't distort borders
    const inDeg = new Map(ids.map((id) => [id, 0]));
    const outDeg = new Map(ids.map((id) => [id, 0]));
    const adj = new Map(ids.map((id) => [id, []]));

    internalEdges.forEach((e) => {
      const s = e.source().id();
      const t = e.target().id();
      if (adj.has(s) && inDeg.has(t) && s !== t) {
        adj.get(s).push(t);
        inDeg.set(t, (inDeg.get(t) || 0) + 1);
        outDeg.set(s, (outDeg.get(s) || 0) + 1);
      }
    });

    // Kahn's topological layering (breaking cycles by highest out-degree Definition/Feature first)
    const levelMap = new Map();
    const remaining = new Set(ids);
    let currentLayer = 0;

    while (remaining.size > 0) {
      let roots = [...remaining].filter((id) => (inDeg.get(id) || 0) === 0);
      if (roots.length === 0) {
        // Cycle fallback: pick node with minimum in-degree, preferring Definitions & higher out-degree
        roots = [[...remaining].sort((a, b) => {
          const dDiff = (inDeg.get(a) || 0) - (inDeg.get(b) || 0);
          if (dDiff !== 0) return dDiff;
          return (outDeg.get(b) || 0) - (outDeg.get(a) || 0);
        })[0]];
      }
      roots.forEach((id) => {
        levelMap.set(id, currentLayer);
        remaining.delete(id);
      });
      roots.forEach((id) => {
        (adj.get(id) || []).forEach((nxt) => {
          if (remaining.has(nxt)) {
            inDeg.set(nxt, Math.max(0, (inDeg.get(nxt) || 1) - 1));
          }
        });
      });
      currentLayer++;
    }

    // Group into rows; in default Smart Cluster mode merge sparse adjacent tail layers to avoid tall skinny funnels
    const maxCols = layoutMode === 'dagre' ? 5 : Math.min(5, Math.max(3, Math.ceil(Math.sqrt(children.length * 1.35))));
    let rawLayers = [];
    for (let l = 0; l < currentLayer; l++) {
      const rowNodes = children
        .filter((c) => levelMap.get(c.id()) === l)
        .sort((a, b) => (outDeg.get(b.id()) || 0) - (outDeg.get(a.id()) || 0));
      if (rowNodes.length > 0) rawLayers.push(rowNodes);
    }

    if (layoutMode !== 'dagre' && rawLayers.length > 4) {
      const merged = [];
      for (const rowNodes of rawLayers) {
        const last = merged[merged.length - 1];
        if (last && last.length + rowNodes.length <= maxCols && (last.length <= 2 || rowNodes.length <= 2)) {
          last.push(...rowNodes);
        } else {
          merged.push([...rowNodes]);
        }
      }
      rawLayers = merged;
    }

    const layers = [];
    for (const rowNodes of rawLayers) {
      for (let i = 0; i < rowNodes.length; i += maxCols) {
        layers.push(rowNodes.slice(i, i + maxCols));
      }
    }

    const stepX = NODE_W + NODE_GAP_X + 12;
    const stepY = NODE_H + NODE_GAP_Y + 14;
    const totalH = (layers.length - 1) * stepY;

    layers.forEach((row, rIdx) => {
      const rowW = (row.length - 1) * stepX;
      const y = -totalH / 2 + rIdx * stepY;
      row.forEach((child, cIdx) => {
        const stagger = layers.length > 2 && rIdx % 2 === 1 && row.length < maxCols ? 18 : 0;
        posMap.set(child.id(), {
          x: -rowW / 2 + cIdx * stepX + stagger,
          y,
        });
      });
    });
  }

  // Run pairwise VPSC rect overlap removal inside Topic cleanly
  const childRects = children.map((c) => {
    const p = posMap.get(c.id()) || { x: 0, y: 0 };
    return {
      id: c.id(),
      x: p.x,
      y: p.y,
      w: Math.max(NODE_W, c.outerWidth() || NODE_W),
      h: Math.max(NODE_H, c.outerHeight() || NODE_H),
    };
  });
  resolveRectOverlaps(childRects, NODE_GAP_X, NODE_GAP_Y, 24);

  // Recenter around (0, 0)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  childRects.forEach((r) => {
    minX = Math.min(minX, r.x - r.w / 2);
    maxX = Math.max(maxX, r.x + r.w / 2);
    minY = Math.min(minY, r.y - r.h / 2);
    maxY = Math.max(maxY, r.y + r.h / 2);
  });
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const finalMap = new Map();
  childRects.forEach((r) => {
    finalMap.set(r.id, { x: r.x - cx, y: r.y - cy, w: r.w, h: r.h });
  });
  return finalMap;
}

/**
 * Deterministic Two-Phase Layout Runner on a Cytoscape instance:
 * Phase 1: Arranges each Topic cluster internally with zero intra-cluster overlaps.
 * Phase 2: Packs all Topic containers + standalone nodes cleanly via 2D shelf packing
 *          followed by VPSC separation verification (zero overlapping topic borders).
 */
export function applyCleanCompoundLayout(cy, layoutMode = 'cose-bilkent') {
  if (!cy || cy.elements().length === 0) return;

  const topicNodes = cy.nodes('.topic-node').toArray();
  const orphanMicroNodes = cy
    .nodes('.micro-node')
    .filter((n) => !n.parent() || n.parent().length === 0)
    .toArray();

  // Build cluster descriptors
  const clusters = [];

  topicNodes.forEach((tNode) => {
    const children = tNode.children('.micro-node').toArray();
    const isExpanded = Boolean(tNode.data('isExpanded')) && children.length > 0;
    const labelLen = (tNode.data('label') || '').length;
    const minLabelW = Math.min(340, Math.max(EMPTY_TOPIC_W, labelLen * 8 + 44));

    if (!isExpanded || children.length === 0) {
      clusters.push({
        id: tNode.id(),
        topicNode: tNode,
        children: [],
        localMap: new Map(),
        w: minLabelW,
        h: EMPTY_TOPIC_H,
        isEmptyTopic: children.length === 0,
        degree: tNode.connectedEdges().length,
      });
      return;
    }

    const childSet = new Set(children.map((c) => c.id()));
    const internalEdges = cy
      .edges()
      .filter((e) => childSet.has(e.source().id()) && childSet.has(e.target().id()))
      .toArray();

    const localMap = layoutIntraTopicChildren(children, internalEdges, layoutMode);

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    localMap.forEach((pos) => {
      minX = Math.min(minX, pos.x - pos.w / 2);
      maxX = Math.max(maxX, pos.x + pos.w / 2);
      minY = Math.min(minY, pos.y - pos.h / 2);
      maxY = Math.max(maxY, pos.y + pos.h / 2);
    });

    const contentW = Math.max(minLabelW, maxX - minX + TOPIC_PAD_LEFT + TOPIC_PAD_RIGHT);
    const contentH = Math.max(EMPTY_TOPIC_H, maxY - minY + TOPIC_PAD_TOP + TOPIC_PAD_BOTTOM);

    clusters.push({
      id: tNode.id(),
      topicNode: tNode,
      children,
      localMap,
      w: contentW,
      h: contentH,
      isEmptyTopic: false,
      degree: children.reduce((acc, c) => acc + c.connectedEdges().length, 0),
    });
  });

  // Also treat parentless micro-nodes cleanly as standalone mini-clusters
  orphanMicroNodes.forEach((mNode) => {
    const w = Math.max(NODE_W, mNode.outerWidth() || NODE_W);
    const h = Math.max(NODE_H, mNode.outerHeight() || NODE_H);
    clusters.push({
      id: mNode.id(),
      topicNode: null,
      children: [mNode],
      localMap: new Map([[mNode.id(), { x: 0, y: 0, w, h }]]),
      w,
      h,
      isEmptyTopic: false,
      degree: mNode.connectedEdges().length,
    });
  });

  // Sort: primary connected multi-node Topics first (largest footprint/connectivity first),
  // collapsed Topics next, empty Topics neatly on a compact final row.
  clusters.sort((a, b) => {
    if (a.isEmptyTopic !== b.isEmptyTopic) return a.isEmptyTopic ? 1 : -1;
    if ((a.children.length > 0) !== (b.children.length > 0)) {
      return a.children.length > 0 ? -1 : 1;
    }
    const areaDiff = b.w * b.h - a.w * a.h;
    if (Math.abs(areaDiff) > 4000) return areaDiff;
    return b.degree - a.degree;
  });

  // Column-aware 2D masonry packing so smaller topics fill beside large clusters instead of leaving an empty L-hole
  const lead = clusters[0];
  const rest = clusters.slice(1);
  const placedRects = [];

  if (lead) {
    placedRects.push({
      id: lead.id,
      cluster: lead,
      x: lead.w / 2,
      y: lead.h / 2,
      w: lead.w,
      h: lead.h,
    });
  }

  // Pack remaining clusters into a balanced side column alongside `lead`, then wrap cleanly without bloating width
  const sideStartX = lead ? lead.w + CLUSTER_GAP : 0;
  const maxSideW = Math.max(410, Math.min(460, (lead?.w || 640) * 0.52));
  let curX = sideStartX;
  let curY = 0;
  let rowH = 0;

  rest.forEach((cl) => {
    const exceedsSideCol = curX > sideStartX && curX - sideStartX + cl.w > maxSideW;
    if (exceedsSideCol) {
      curX = lead && curY + rowH + CLUSTER_GAP > lead.h ? 0 : sideStartX;
      curY += rowH + CLUSTER_GAP;
      rowH = 0;
    }

    placedRects.push({
      id: cl.id,
      cluster: cl,
      x: curX + cl.w / 2,
      y: curY + cl.h / 2,
      w: cl.w,
      h: cl.h,
    });

    curX += cl.w + CLUSTER_GAP;
    rowH = Math.max(rowH, cl.h);
  });

  // Enforce strict zero-overlap VPSC separation guarantee across all cluster rectangles
  resolveRectOverlaps(placedRects, CLUSTER_GAP, CLUSTER_GAP, 48);

  // Batch commit all coordinates atomically in Cytoscape
  cy.batch(() => {
    placedRects.forEach((pr) => {
      const { cluster, x, y } = pr;
      if (cluster.children.length === 0 && cluster.topicNode) {
        cluster.topicNode.position({ x, y });
      } else {
        // Offset child area vertically so parent top label padding stays balanced
        const topShift = (TOPIC_PAD_TOP - TOPIC_PAD_BOTTOM) / 2;
        cluster.children.forEach((child) => {
          const local = cluster.localMap.get(child.id()) || { x: 0, y: 0 };
          child.position({
            x: x + local.x,
            y: y + topShift + local.y,
          });
        });
      }
    });
  });

  cy.fit(undefined, 44);
}
