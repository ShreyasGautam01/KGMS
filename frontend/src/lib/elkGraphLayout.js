export const CONCEPT_W = 198;
export const CONCEPT_H = 66;
export const COLLAPSED_TOPIC_W = 224;
export const COLLAPSED_TOPIC_H = 78;

const TOPIC_PAD = { top: 50, left: 22, right: 22, bottom: 22 };
const EMPTY_W = 200;
const EMPTY_H = 72;
const CLUSTER_GAP = 56;

export function resolveRectOverlaps(rects, gapX = 28, gapY = 28, maxIters = 32) {
  if (!rects || rects.length < 2) return rects;
  for (let iter = 0; iter < maxIters; iter++) {
    let moved = false;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const reqX = (a.w + b.w) / 2 + gapX;
        const reqY = (a.h + b.h) / 2 + gapY;
        const dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) < reqX && Math.abs(dy) < reqY) {
          moved = true;
          const penX = reqX - Math.abs(dx), penY = reqY - Math.abs(dy);
          if (penX < penY) {
            const s = (dx === 0 ? (i % 2 ? -1 : 1) : Math.sign(dx)) * ((penX + 1) / 2);
            a.x -= s;
            b.x += s;
          } else {
            const s = (dy === 0 ? (i % 2 ? -1 : 1) : Math.sign(dy)) * ((penY + 1) / 2);
            a.y -= s;
            b.y += s;
          }
        }
      }
    }
    if (!moved) break;
  }
  return rects;
}

export function findClusterCollisions(boxes, minGap = 0) {
  const collisions = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (Math.max(a.x1 - b.x2, b.x1 - a.x2) < minGap && Math.max(a.y1 - b.y2, b.y1 - a.y2) < minGap) {
        collisions.push([a.id, b.id]);
      }
    }
  }
  return collisions;
}

function layoutGrid(nodes) {
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(nodes.length * 1.25))));
  const gapX = 32, gapY = 30;
  const positions = new Map();
  nodes.forEach((n, idx) => {
    positions.set(n.id, {
      x: (idx % cols) * (CONCEPT_W + gapX),
      y: Math.floor(idx / cols) * (CONCEPT_H + gapY),
    });
  });
  const rows = Math.ceil(nodes.length / cols);
  const usedCols = Math.min(cols, nodes.length);
  return {
    positions,
    w: usedCols * CONCEPT_W + Math.max(0, usedCols - 1) * gapX,
    h: rows * CONCEPT_H + Math.max(0, rows - 1) * gapY,
  };
}

/**
 * Fast synchronous Sugiyama layered layout for one connected component (cycle-safe DFS + barycenter sweeps).
 */
function layoutSugiyamaComponent(nodes, edges, direction) {
  if (nodes.length === 1) {
    return { positions: new Map([[nodes[0].id, { x: 0, y: 0 }]]), w: CONCEPT_W, h: CONCEPT_H };
  }

  const orderIdx = new Map(nodes.map((n, i) => [n.id, i]));
  const rawAdj = new Map(nodes.map((n) => [n.id, []]));
  edges.forEach((e) => {
    if (rawAdj.has(e.source) && rawAdj.has(e.target) && e.source !== e.target) {
      rawAdj.get(e.source).push(e.target);
    }
  });

  // 1. Cycle removal via DFS back-edge reversal for layering
  const color = new Map();
  const dagOut = new Map(nodes.map((n) => [n.id, []]));
  const dagIn = new Map(nodes.map((n) => [n.id, []]));
  const seenEdge = new Set();

  const addDagEdge = (u, v) => {
    const k = `${u}->${v}`;
    if (seenEdge.has(k) || u === v) return;
    seenEdge.add(k);
    dagOut.get(u).push(v);
    dagIn.get(v).push(u);
  };

  const dfs = (u) => {
    color.set(u, 1);
    for (const v of rawAdj.get(u)) {
      const c = color.get(v) || 0;
      if (c === 1) addDagEdge(v, u);
      else {
        addDagEdge(u, v);
        if (c === 0) dfs(v);
      }
    }
    color.set(u, 2);
  };
  nodes.forEach((n) => { if (!color.get(n.id)) dfs(n.id); });

  // 2. Longest-path topological rank assignment + pull sources close to first child
  const inDeg = new Map(nodes.map((n) => [n.id, dagIn.get(n.id).length]));
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => inDeg.get(n.id) === 0).map((n) => n.id);
  const topo = [];
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    topo.push(u);
    for (const v of dagOut.get(u)) {
      rank.set(v, Math.max(rank.get(v), rank.get(u) + 1));
      inDeg.set(v, inDeg.get(v) - 1);
      if (inDeg.get(v) === 0) queue.push(v);
    }
  }
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    if (dagIn.get(u).length === 0 && dagOut.get(u).length > 0) {
      rank.set(u, Math.min(...dagOut.get(u).map((v) => rank.get(v))) - 1);
    }
  }
  const minRank = Math.min(...rank.values());
  const layers = [];
  nodes.forEach((n) => {
    const r = rank.get(n.id) - minRank;
    if (!layers[r]) layers[r] = [];
    layers[r].push(n.id);
  });

  // 3. Undirected neighbor sets + 4-pass 2-sided barycenter crossing minimization
  const nbrs = new Map(nodes.map((n) => [n.id, new Set([...dagIn.get(n.id), ...dagOut.get(n.id)])]));
  const slotOf = new Map();
  const reindex = () => layers.forEach((L) => L.forEach((id, i) => slotOf.set(id, i)));
  reindex();

  for (let pass = 0; pass < 4; pass++) {
    for (let r = 1; r < layers.length; r++) {
      const prevSet = new Set(layers[r - 1]);
      layers[r].sort((a, b) => {
        const ba = [...nbrs.get(a)].filter((x) => prevSet.has(x));
        const bb = [...nbrs.get(b)].filter((x) => prevSet.has(x));
        const va = ba.length ? ba.reduce((s, x) => s + slotOf.get(x), 0) / ba.length : slotOf.get(a);
        const vb = bb.length ? bb.reduce((s, x) => s + slotOf.get(x), 0) / bb.length : slotOf.get(b);
        return va - vb || orderIdx.get(a) - orderIdx.get(b);
      });
      layers[r].forEach((id, i) => slotOf.set(id, i));
    }
    for (let r = layers.length - 2; r >= 0; r--) {
      const nextSet = new Set(layers[r + 1]);
      layers[r].sort((a, b) => {
        const ba = [...nbrs.get(a)].filter((x) => nextSet.has(x));
        const bb = [...nbrs.get(b)].filter((x) => nextSet.has(x));
        const va = ba.length ? ba.reduce((s, x) => s + slotOf.get(x), 0) / ba.length : slotOf.get(a);
        const vb = bb.length ? bb.reduce((s, x) => s + slotOf.get(x), 0) / bb.length : slotOf.get(b);
        return va - vb || orderIdx.get(a) - orderIdx.get(b);
      });
      layers[r].forEach((id, i) => slotOf.set(id, i));
    }
  }

  // 4. Centered coordinate assignment along axis + 2 barycenter alignment sweeps
  const isRight = direction === 'RIGHT';
  const layerGap = 64;
  const nodeGap = 32;
  const mainStep = (isRight ? CONCEPT_W : CONCEPT_H) + layerGap;
  const crossSize = isRight ? CONCEPT_H : CONCEPT_W;
  const crossStep = crossSize + nodeGap;
  const maxLayerLen = Math.max(...layers.map((L) => L.length));
  const totalCrossSpan = maxLayerLen * crossStep - nodeGap;

  const crossCoord = new Map();
  layers.forEach((L) => {
    const span = L.length * crossStep - nodeGap;
    const offset = (totalCrossSpan - span) / 2;
    L.forEach((id, i) => crossCoord.set(id, offset + i * crossStep));
  });

  // Gentle barycenter centering while preserving strict non-overlap order within each layer
  for (let iter = 0; iter < 2; iter++) {
    for (let r = 0; r < layers.length; r++) {
      const L = layers[r];
      const desired = L.map((id) => {
        const adj = [...nbrs.get(id)].filter((x) => crossCoord.has(x) && Math.abs((rank.get(x) - minRank) - r) === 1);
        if (!adj.length) return crossCoord.get(id);
        return adj.reduce((s, x) => s + crossCoord.get(x), 0) / adj.length;
      });
      for (let i = 1; i < L.length; i++) desired[i] = Math.max(desired[i], desired[i - 1] + crossStep);
      for (let i = L.length - 2; i >= 0; i--) desired[i] = Math.min(desired[i], desired[i + 1] - crossStep);
      L.forEach((id, i) => crossCoord.set(id, desired[i]));
    }
  }

  const centerRects = [];
  layers.forEach((L, r) => {
    L.forEach((id) => {
      const mainPos = r * mainStep;
      const crossPos = crossCoord.get(id);
      const x = isRight ? mainPos : crossPos;
      const y = isRight ? crossPos : mainPos;
      centerRects.push({ id, x: x + CONCEPT_W / 2, y: y + CONCEPT_H / 2, w: CONCEPT_W, h: CONCEPT_H });
    });
  });

  resolveRectOverlaps(centerRects, 26, 26, 24);
  const minX = Math.min(...centerRects.map((r) => r.x - r.w / 2));
  const minY = Math.min(...centerRects.map((r) => r.y - r.h / 2));
  const maxX = Math.max(...centerRects.map((r) => r.x + r.w / 2));
  const maxY = Math.max(...centerRects.map((r) => r.y + r.h / 2));

  const positions = new Map(
    centerRects.map((r) => [r.id, { x: Math.round(r.x - r.w / 2 - minX), y: Math.round(r.y - r.h / 2 - minY) }])
  );
  return { positions, w: Math.round(maxX - minX), h: Math.round(maxY - minY) };
}

function layoutIntraTopic(children, internalEdges, direction = 'DOWN') {
  if (!children.length) return { positions: new Map(), width: EMPTY_W, height: EMPTY_H };
  if (children.length === 1) {
    return {
      positions: new Map([[children[0].id, { x: TOPIC_PAD.left, y: TOPIC_PAD.top }]]),
      width: Math.max(EMPTY_W, CONCEPT_W + TOPIC_PAD.left + TOPIC_PAD.right),
      height: CONCEPT_H + TOPIC_PAD.top + TOPIC_PAD.bottom,
    };
  }
  if (!internalEdges.length) {
    const grid = layoutGrid(children);
    const positions = new Map([...grid.positions.entries()].map(([id, p]) => [id, { x: p.x + TOPIC_PAD.left, y: p.y + TOPIC_PAD.top }]));
    return {
      positions,
      width: Math.max(EMPTY_W, grid.w + TOPIC_PAD.left + TOPIC_PAD.right),
      height: Math.max(EMPTY_H, grid.h + TOPIC_PAD.top + TOPIC_PAD.bottom),
    };
  }

  // Partition into connected components vs isolated cards so orphans sit in a tidy bottom grid
  const adj = new Map(children.map((c) => [c.id, []]));
  internalEdges.forEach((e) => {
    if (adj.has(e.source) && adj.has(e.target) && e.source !== e.target) {
      adj.get(e.source).push(e.target);
      adj.get(e.target).push(e.source);
    }
  });
  const byId = new Map(children.map((c) => [c.id, c]));
  const visited = new Set();
  const components = [];
  const orphans = [];

  for (const c of children) {
    if (visited.has(c.id)) continue;
    const compNodes = [];
    const stack = [c.id];
    visited.add(c.id);
    while (stack.length) {
      const u = stack.pop();
      compNodes.push(byId.get(u));
      for (const v of adj.get(u)) {
        if (!visited.has(v)) {
          visited.add(v);
          stack.push(v);
        }
      }
    }
    if (compNodes.length === 1) {
      orphans.push(compNodes[0]);
    } else {
      const ids = new Set(compNodes.map((n) => n.id));
      components.push(layoutSugiyamaComponent(compNodes, internalEdges.filter((e) => ids.has(e.source) && ids.has(e.target)), direction));
    }
  }
  if (orphans.length) components.push(layoutGrid(orphans));

  // Pack component boxes cleanly inside the Topic box
  const compGap = 36;
  const maxRowW = Math.max(900, ...components.map((c) => c.w));
  let curX = 0, curY = 0, rowH = 0, totalW = 0, totalH = 0;
  const positions = new Map();

  components.forEach((comp) => {
    if (curX > 0 && curX + comp.w > maxRowW) {
      curX = 0;
      curY += rowH + compGap;
      rowH = 0;
    }
    comp.positions.forEach((p, id) => positions.set(id, { x: Math.round(TOPIC_PAD.left + curX + p.x), y: Math.round(TOPIC_PAD.top + curY + p.y) }));
    totalW = Math.max(totalW, curX + comp.w);
    totalH = Math.max(totalH, curY + comp.h);
    curX += comp.w + compGap;
    rowH = Math.max(rowH, comp.h);
  });

  return {
    positions,
    width: Math.max(EMPTY_W, totalW + TOPIC_PAD.left + TOPIC_PAD.right),
    height: Math.max(EMPTY_H, totalH + TOPIC_PAD.top + TOPIC_PAD.bottom),
  };
}

export async function computeCleanFlowLayout({
  rawNodes = [],
  rawEdges = [],
  expandedTopics = new Set(),
  direction = 'DOWN',
  focusedTopicId = null,
  focusedNodeScope = null,
  includeCrossLinksInFocus = true,
}) {
  const topics = [], micros = [], nodeById = new Map();
  rawNodes.forEach((n) => {
    const d = n.data || {};
    const norm = { ...d, id: d.id, type: d.type || 'Definition', label: d.label || d.title || d.content?.slice(0, 60) || d.id, parent: d.parent || null };
    nodeById.set(norm.id, norm);
    (norm.type === 'Topic' ? topics : micros).push(norm);
  });

  const allEdges = rawEdges.map((e, idx) => {
    const d = e.data || e;
    const predicate = (d.predicate || d.label || 'RELATES_TO').toUpperCase();
    return { id: d.id || `edge_${d.source}_${predicate}_${d.target}_${idx}`, source: d.source, target: d.target, predicate, verbalLabel: d.verbalLabel || '', rationale: d.rationale || '', confidence: d.confidence ?? 1.0 };
  });

  const topicByLabel = new Map(topics.map((t) => [(t.label || '').toLowerCase(), t.id]));
  const resolveParent = (node) => (!node.parent ? null : nodeById.get(node.parent)?.type === 'Topic' ? node.parent : topicByLabel.get(String(node.parent).toLowerCase()) || null);

  const childrenByTopic = new Map(topics.map((t) => [t.id, []]));
  micros.forEach((m) => {
    const tId = resolveParent(m);
    if (tId && childrenByTopic.has(tId)) childrenByTopic.get(tId).push({ ...m, parentTopicId: tId });
  });

  let visibleTopicIds = new Set(topics.map((t) => t.id));
  let visibleMicroIds = new Set(micros.map((m) => m.id));

  if (focusedNodeScope?.id) {
    visibleMicroIds = new Set([focusedNodeScope.id]);
    allEdges.forEach((e) => {
      if (e.source === focusedNodeScope.id || e.target === focusedNodeScope.id) {
        visibleMicroIds.add(e.source);
        visibleMicroIds.add(e.target);
      }
    });
    visibleTopicIds = new Set();
  } else if (focusedTopicId) {
    const core = new Set([focusedTopicId, ...(childrenByTopic.get(focusedTopicId) || []).map((c) => c.id)]);
    visibleTopicIds = new Set([focusedTopicId]);
    visibleMicroIds = new Set(core);
    if (includeCrossLinksInFocus) {
      allEdges.forEach((e) => {
        if (core.has(e.source) || core.has(e.target)) {
          visibleMicroIds.add(e.source);
          visibleMicroIds.add(e.target);
          const sp = resolveParent(nodeById.get(e.source) || {});
          const tp = resolveParent(nodeById.get(e.target) || {});
          if (sp) visibleTopicIds.add(sp);
          if (tp) visibleTopicIds.add(tp);
        }
      });
    }
  }

  const clusters = [];
  const endpointMap = new Map();

  for (const t of topics) {
    if (!visibleTopicIds.has(t.id)) continue;
    const allChildren = childrenByTopic.get(t.id) || [];
    const scopedChildren = allChildren.filter((c) => visibleMicroIds.has(c.id));
    const isExpanded = (focusedTopicId === t.id || expandedTopics.has(t.id)) && scopedChildren.length > 0;

    if (!isExpanded) {
      const labelW = Math.min(280, Math.max(COLLAPSED_TOPIC_W, (t.label?.length || 12) * 8 + 56));
      clusters.push({
        id: t.id, kind: 'topicCollapsed', topic: t, totalCount: allChildren.length, children: [], positions: new Map(),
        w: allChildren.length === 0 ? Math.max(EMPTY_W, labelW) : labelW, h: COLLAPSED_TOPIC_H,
        degree: allEdges.filter((e) => e.source === t.id || e.target === t.id).length + allChildren.length, isEmpty: allChildren.length === 0,
      });
      endpointMap.set(t.id, t.id);
      allChildren.forEach((c) => endpointMap.set(c.id, t.id));
      continue;
    }

    const childSet = new Set(scopedChildren.map((c) => c.id));
    const internalEdges = allEdges.filter((e) => childSet.has(e.source) && childSet.has(e.target));
    const { positions, width, height } = layoutIntraTopic(scopedChildren, internalEdges, direction);
    const headerMinW = Math.min(380, (t.label?.length || 10) * 8.5 + 180);
    clusters.push({
      id: t.id, kind: 'topicExpanded', topic: t, totalCount: allChildren.length, children: scopedChildren, positions,
      w: Math.max(width, headerMinW), h: height,
      degree: allEdges.filter((e) => childSet.has(e.source) || childSet.has(e.target)).length, isEmpty: false,
    });
    endpointMap.set(t.id, t.id);
    scopedChildren.forEach((c) => endpointMap.set(c.id, c.id));
  }

  const standaloneMicros = micros.filter((m) => visibleMicroIds.has(m.id) && !endpointMap.has(m.id));
  if (standaloneMicros.length > 0) {
    if (focusedNodeScope?.id) {
      const internalEdges = allEdges.filter((e) => visibleMicroIds.has(e.source) && visibleMicroIds.has(e.target));
      const { positions, width, height } = layoutIntraTopic(standaloneMicros, internalEdges, direction);
      clusters.push({ id: '__neighborhood__', kind: 'floatingGroup', topic: null, children: standaloneMicros, positions, w: width, h: height, degree: internalEdges.length, isEmpty: false });
      standaloneMicros.forEach((m) => endpointMap.set(m.id, m.id));
    } else {
      standaloneMicros.forEach((m) => {
        clusters.push({ id: m.id, kind: 'standaloneMicro', micro: m, children: [], positions: new Map(), w: CONCEPT_W, h: CONCEPT_H, degree: 1, isEmpty: false });
        endpointMap.set(m.id, m.id);
      });
    }
  }

  clusters.sort((a, b) => (a.isEmpty !== b.isEmpty ? (a.isEmpty ? 1 : -1) : Math.abs(b.w * b.h - a.w * a.h) > 8000 ? b.w * b.h - a.w * a.h : b.degree - a.degree));

  const lead = clusters[0];
  const placedRects = lead ? [{ id: lead.id, cluster: lead, x: lead.w / 2, y: lead.h / 2, w: lead.w, h: lead.h }] : [];
  const sideStartX = lead ? lead.w + CLUSTER_GAP : 0;
  const maxSideW = Math.max(460, Math.min(540, (lead?.w || 640) * 0.56));
  let curX = sideStartX, curY = 0, rowH = 0;

  clusters.slice(1).forEach((cl) => {
    if (curX > sideStartX && curX - sideStartX + cl.w > maxSideW) {
      curX = sideStartX;
      curY += rowH + CLUSTER_GAP;
      rowH = 0;
    }
    placedRects.push({ id: cl.id, cluster: cl, x: curX + cl.w / 2, y: curY + cl.h / 2, w: cl.w, h: cl.h });
    curX += cl.w + CLUSTER_GAP;
    rowH = Math.max(rowH, cl.h);
  });

  resolveRectOverlaps(placedRects, CLUSTER_GAP, CLUSTER_GAP, 48);

  const flowNodes = [], clusterBoxes = [];
  const sourcePos = direction === 'RIGHT' ? 'right' : 'bottom';
  const targetPos = direction === 'RIGHT' ? 'left' : 'top';

  placedRects.forEach((pr) => {
    const topX = Math.round(pr.x - pr.w / 2), topY = Math.round(pr.y - pr.h / 2), cl = pr.cluster;
    if (cl.kind === 'topicExpanded') {
      clusterBoxes.push({ id: cl.topic.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({ id: cl.id, type: 'topicGroup', position: { x: topX, y: topY }, style: { width: pr.w, height: pr.h }, zIndex: 1, data: { ...cl.topic, isExpanded: true, childCount: cl.totalCount, visibleCount: cl.children.length } });
      cl.children.forEach((child) => {
        const rel = cl.positions.get(child.id) || { x: TOPIC_PAD.left, y: TOPIC_PAD.top };
        flowNodes.push({ id: child.id, type: 'conceptCard', parentId: cl.id, position: { x: rel.x, y: rel.y }, style: { width: CONCEPT_W, height: CONCEPT_H }, sourcePosition: sourcePos, targetPosition: targetPos, zIndex: 10, data: { ...child, sourcePosition: sourcePos, targetPosition: targetPos } });
      });
    } else if (cl.kind === 'topicCollapsed') {
      clusterBoxes.push({ id: cl.topic.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({ id: cl.id, type: 'topicGroup', position: { x: topX, y: topY }, style: { width: pr.w, height: pr.h }, sourcePosition: sourcePos, targetPosition: targetPos, zIndex: 2, data: { ...cl.topic, isExpanded: false, childCount: cl.totalCount, visibleCount: 0, sourcePosition: sourcePos, targetPosition: targetPos } });
    } else if (cl.kind === 'floatingGroup') {
      cl.children.forEach((child) => {
        const rel = cl.positions.get(child.id) || { x: 0, y: 0 };
        flowNodes.push({ id: child.id, type: 'conceptCard', position: { x: topX + rel.x, y: topY + rel.y }, style: { width: CONCEPT_W, height: CONCEPT_H }, sourcePosition: sourcePos, targetPosition: targetPos, zIndex: 10, data: { ...child, isFocusRoot: child.id === focusedNodeScope?.id, sourcePosition: sourcePos, targetPosition: targetPos } });
      });
    } else {
      clusterBoxes.push({ id: cl.micro.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({ id: cl.id, type: 'conceptCard', position: { x: topX, y: topY }, style: { width: CONCEPT_W, height: CONCEPT_H }, sourcePosition: sourcePos, targetPosition: targetPos, zIndex: 10, data: { ...cl.micro, sourcePosition: sourcePos, targetPosition: targetPos } });
    }
  });

  const flowEdges = [], seenAgg = new Set();
  allEdges.forEach((e) => {
    const mappedSrc = endpointMap.get(e.source), mappedTgt = endpointMap.get(e.target);
    if (!mappedSrc || !mappedTgt || mappedSrc === mappedTgt) return;
    const isAggregated = mappedSrc !== e.source || mappedTgt !== e.target;
    if (isAggregated) {
      const k = `${mappedSrc}->${mappedTgt}:${e.predicate}`;
      if (seenAgg.has(k)) return;
      seenAgg.add(k);
    }
    flowEdges.push({ id: isAggregated ? `agg_${mappedSrc}_${e.predicate}_${mappedTgt}` : e.id, source: mappedSrc, target: mappedTgt, type: 'semantic', data: { ...e, isAggregated } });
  });

  return { flowNodes, flowEdges, clusterBoxes };
}
