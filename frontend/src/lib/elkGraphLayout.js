import ELK from 'elkjs/lib/elk.bundled.js';

const elk = new ELK();

export const CONCEPT_W = 198;
export const CONCEPT_H = 66;
export const COLLAPSED_TOPIC_W = 224;
export const COLLAPSED_TOPIC_H = 78;

const TOPIC_PAD_TOP = 50;
const TOPIC_PAD_LEFT = 22;
const TOPIC_PAD_RIGHT = 22;
const TOPIC_PAD_BOTTOM = 22;

const EMPTY_TOPIC_W = 200;
const EMPTY_TOPIC_H = 72;
const CLUSTER_GAP = 56;

/**
 * Pairwise minimum-axis VPSC separation pass on center-based boxes ({ id, x, y, w, h }).
 */
export function resolveRectOverlaps(rects, gapX = 28, gapY = 28, maxIters = 32) {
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
 * Returns overlapping pairs of bounding boxes ({ id, x1, x2, y1, y2 }).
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

function layoutGridFallback(children) {
  const count = children.length;
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(count * 1.25))));
  const gapX = 32;
  const gapY = 30;
  const map = new Map();
  children.forEach((c, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    map.set(c.id, {
      x: TOPIC_PAD_LEFT + col * (CONCEPT_W + gapX),
      y: TOPIC_PAD_TOP + row * (CONCEPT_H + gapY),
    });
  });
  const rows = Math.ceil(count / cols);
  const usedCols = Math.min(cols, count);
  return {
    positions: map,
    width: Math.max(EMPTY_TOPIC_W, TOPIC_PAD_LEFT + usedCols * CONCEPT_W + Math.max(0, usedCols - 1) * gapX + TOPIC_PAD_RIGHT),
    height: Math.max(EMPTY_TOPIC_H, TOPIC_PAD_TOP + rows * CONCEPT_H + Math.max(0, rows - 1) * gapY + TOPIC_PAD_BOTTOM),
  };
}

async function layoutIntraTopicWithElk(children, internalEdges, direction = 'DOWN') {
  if (children.length === 0) {
    return { positions: new Map(), width: EMPTY_TOPIC_W, height: EMPTY_TOPIC_H };
  }
  if (children.length === 1) {
    const positions = new Map([[children[0].id, { x: TOPIC_PAD_LEFT, y: TOPIC_PAD_TOP }]]);
    return {
      positions,
      width: Math.max(EMPTY_TOPIC_W, CONCEPT_W + TOPIC_PAD_LEFT + TOPIC_PAD_RIGHT),
      height: CONCEPT_H + TOPIC_PAD_TOP + TOPIC_PAD_BOTTOM,
    };
  }
  if (internalEdges.length === 0) {
    return layoutGridFallback(children);
  }

  // Separate connected subgraphs from isolated cards so orphans don't stretch layers
  const connectedIds = new Set();
  internalEdges.forEach((e) => {
    connectedIds.add(e.source);
    connectedIds.add(e.target);
  });

  const elkChildren = children.map((c) => ({
    id: c.id,
    width: CONCEPT_W,
    height: CONCEPT_H,
  }));

  const elkEdges = internalEdges.map((e, i) => ({
    id: e.id || `int_${i}`,
    sources: [e.source],
    targets: [e.target],
  }));

  try {
    const layouted = await elk.layout({
      id: 'topic_sub',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction === 'RIGHT' ? 'RIGHT' : 'DOWN',
        'elk.edgeRouting': 'SPLINES',
        'elk.crossingMinimization.strategy': 'LAYER_SWEEP',
        'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
        'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
        'elk.layered.compaction.postCompaction.strategy': 'EDGE_LENGTH',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.separateConnectedComponents': 'true',
        'elk.aspectRatio': '1.35',
        'elk.spacing.nodeNode': '32',
        'elk.layered.spacing.nodeNodeBetweenLayers': '64',
        'elk.spacing.edgeNode': '22',
        'elk.spacing.edgeEdge': '14',
        'elk.layered.unnecessaryBendpoints': 'true',
        'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      },
      children: elkChildren,
      edges: elkEdges,
    });

    const centerRects = (layouted.children || []).map((n) => ({
      id: n.id,
      x: (n.x || 0) + CONCEPT_W / 2,
      y: (n.y || 0) + CONCEPT_H / 2,
      w: CONCEPT_W,
      h: CONCEPT_H,
    }));

    // Enforce strict minimum corridor clearance after ELK
    resolveRectOverlaps(centerRects, 26, 26, 24);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    centerRects.forEach((r) => {
      minX = Math.min(minX, r.x - r.w / 2);
      minY = Math.min(minY, r.y - r.h / 2);
      maxX = Math.max(maxX, r.x + r.w / 2);
      maxY = Math.max(maxY, r.y + r.h / 2);
    });

    const positions = new Map();
    centerRects.forEach((r) => {
      positions.set(r.id, {
        x: Math.round(r.x - r.w / 2 - minX + TOPIC_PAD_LEFT),
        y: Math.round(r.y - r.h / 2 - minY + TOPIC_PAD_TOP),
      });
    });

    const width = Math.max(EMPTY_TOPIC_W, Math.round(maxX - minX + TOPIC_PAD_LEFT + TOPIC_PAD_RIGHT));
    const height = Math.max(EMPTY_TOPIC_H, Math.round(maxY - minY + TOPIC_PAD_TOP + TOPIC_PAD_BOTTOM));
    return { positions, width, height };
  } catch (err) {
    console.warn('ELK intra-topic fallback to grid:', err);
    return layoutGridFallback(children);
  }
}

/**
 * Computes non-overlapping React Flow compound nodes & edges from raw store graph data.
 */
export async function computeCleanFlowLayout({
  rawNodes = [],
  rawEdges = [],
  expandedTopics = new Set(),
  direction = 'DOWN',
  focusedTopicId = null,
  focusedNodeScope = null,
  includeCrossLinksInFocus = true,
}) {
  const topicRawList = [];
  const microRawList = [];
  const nodeById = new Map();

  rawNodes.forEach((n) => {
    const d = n.data || {};
    const normalized = {
      ...d,
      id: d.id,
      type: d.type || 'Definition',
      label: d.label || d.title || d.content?.slice(0, 60) || d.id,
      parent: d.parent || null,
    };
    nodeById.set(normalized.id, normalized);
    if (normalized.type === 'Topic') {
      topicRawList.push(normalized);
    } else {
      microRawList.push(normalized);
    }
  });

  // Normalize edges into plain descriptors
  const allEdges = rawEdges.map((e, idx) => {
    const d = e.data || e;
    const pred = (d.predicate || d.label || 'RELATES_TO').toUpperCase();
    return {
      id: d.id || `edge_${d.source}_${pred}_${d.target}_${idx}`,
      source: d.source,
      target: d.target,
      predicate: pred,
      verbalLabel: d.verbalLabel || '',
      rationale: d.rationale || '',
      confidence: d.confidence ?? 1.0,
    };
  });

  // Group concepts by parent Topic (matching parent ID or parent label cleanly)
  const topicByLabel = new Map(topicRawList.map((t) => [(t.label || '').toLowerCase(), t.id]));
  const resolveParentTopicId = (node) => {
    if (!node.parent) return null;
    if (nodeById.get(node.parent)?.type === 'Topic') return node.parent;
    return topicByLabel.get(String(node.parent).toLowerCase()) || null;
  };

  const childrenByTopic = new Map(topicRawList.map((t) => [t.id, []]));
  const orphanMicros = [];
  microRawList.forEach((m) => {
    const tId = resolveParentTopicId(m);
    if (tId && childrenByTopic.has(tId)) {
      childrenByTopic.get(tId).push({ ...m, parentTopicId: tId });
    } else {
      orphanMicros.push({ ...m, parentTopicId: null });
    }
  });

  // Determine scope filter
  let visibleTopicIds = new Set(topicRawList.map((t) => t.id));
  let visibleMicroIds = new Set(microRawList.map((m) => m.id));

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
    const core = new Set([focusedTopicId]);
    (childrenByTopic.get(focusedTopicId) || []).forEach((c) => core.add(c.id));
    visibleTopicIds = new Set([focusedTopicId]);
    visibleMicroIds = new Set(core);

    if (includeCrossLinksInFocus) {
      allEdges.forEach((e) => {
        if (core.has(e.source) || core.has(e.target)) {
          visibleMicroIds.add(e.source);
          visibleMicroIds.add(e.target);
          const sParent = resolveParentTopicId(nodeById.get(e.source) || {});
          const tParent = resolveParentTopicId(nodeById.get(e.target) || {});
          if (sParent) visibleTopicIds.add(sParent);
          if (tParent) visibleTopicIds.add(tParent);
        }
      });
    }
  }

  // Build visible clusters
  const clusters = [];
  const visibleNodeEndpointMap = new Map(); // raw nodeId -> rendered React Flow nodeId

  for (const t of topicRawList) {
    if (!visibleTopicIds.has(t.id)) continue;
    const allChildren = childrenByTopic.get(t.id) || [];
    const scopedChildren = allChildren.filter((c) => visibleMicroIds.has(c.id));
    const isFocusedBoard = focusedTopicId === t.id;
    const isExpanded =
      (isFocusedBoard || expandedTopics.has(t.id)) && scopedChildren.length > 0;

    if (!isExpanded) {
      const labelW = Math.min(280, Math.max(COLLAPSED_TOPIC_W, (t.label?.length || 12) * 8 + 56));
      clusters.push({
        id: t.id,
        kind: 'topicCollapsed',
        topic: t,
        totalCount: allChildren.length,
        children: [],
        positions: new Map(),
        w: allChildren.length === 0 ? Math.max(EMPTY_TOPIC_W, labelW) : labelW,
        h: COLLAPSED_TOPIC_H,
        degree: allEdges.filter((e) => e.source === t.id || e.target === t.id).length + allChildren.length,
        isEmpty: allChildren.length === 0,
      });
      visibleNodeEndpointMap.set(t.id, t.id);
      allChildren.forEach((c) => visibleNodeEndpointMap.set(c.id, t.id));
      continue;
    }

    const childSet = new Set(scopedChildren.map((c) => c.id));
    const internalEdges = allEdges.filter((e) => childSet.has(e.source) && childSet.has(e.target));
    const { positions, width, height } = await layoutIntraTopicWithElk(
      scopedChildren,
      internalEdges,
      direction
    );
    const headerMinW = Math.min(380, (t.label?.length || 10) * 8.5 + 180);

    clusters.push({
      id: t.id,
      kind: 'topicExpanded',
      topic: t,
      totalCount: allChildren.length,
      children: scopedChildren,
      positions,
      w: Math.max(width, headerMinW),
      h: height,
      degree: allEdges.filter((e) => childSet.has(e.source) || childSet.has(e.target)).length,
      isEmpty: false,
    });
    visibleNodeEndpointMap.set(t.id, t.id);
    scopedChildren.forEach((c) => visibleNodeEndpointMap.set(c.id, c.id));
  }

  // Standalone micro nodes (e.g., orphans or 1-hop focused neighborhood)
  const standaloneMicros = microRawList.filter((m) => {
    if (!visibleMicroIds.has(m.id)) return false;
    if (visibleNodeEndpointMap.has(m.id)) return false;
    return true;
  });

  if (standaloneMicros.length > 0) {
    if (focusedNodeScope?.id) {
      // Arrange focal neighborhood cleanly in a star / ELK cluster
      const internalEdges = allEdges.filter(
        (e) => visibleMicroIds.has(e.source) && visibleMicroIds.has(e.target)
      );
      const { positions, width, height } = await layoutIntraTopicWithElk(
        standaloneMicros,
        internalEdges,
        direction
      );
      clusters.push({
        id: '__neighborhood__',
        kind: 'floatingGroup',
        topic: null,
        children: standaloneMicros,
        positions,
        w: width,
        h: height,
        degree: internalEdges.length,
        isEmpty: false,
      });
      standaloneMicros.forEach((m) => visibleNodeEndpointMap.set(m.id, m.id));
    } else {
      standaloneMicros.forEach((m) => {
        clusters.push({
          id: m.id,
          kind: 'standaloneMicro',
          micro: m,
          children: [],
          positions: new Map(),
          w: CONCEPT_W,
          h: CONCEPT_H,
          degree: 1,
          isEmpty: false,
        });
        visibleNodeEndpointMap.set(m.id, m.id);
      });
    }
  }

  // Phase 2: Sort clusters & pack into balanced 2D columns with strict >= CLUSTER_GAP clearance
  clusters.sort((a, b) => {
    if (a.isEmpty !== b.isEmpty) return a.isEmpty ? 1 : -1;
    const areaDiff = b.w * b.h - a.w * a.h;
    if (Math.abs(areaDiff) > 8000) return areaDiff;
    return b.degree - a.degree;
  });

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

  const sideStartX = lead ? lead.w + CLUSTER_GAP : 0;
  const maxSideW = Math.max(460, Math.min(540, (lead?.w || 640) * 0.56));
  let curX = sideStartX;
  let curY = 0;
  let rowH = 0;

  rest.forEach((cl) => {
    const exceedsCol = curX > sideStartX && curX - sideStartX + cl.w > maxSideW;
    if (exceedsCol) {
      curX = sideStartX;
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

  resolveRectOverlaps(placedRects, CLUSTER_GAP, CLUSTER_GAP, 48);

  // Convert back into React Flow nodes (parents MUST appear before their children)
  const flowNodes = [];
  const clusterBoxes = [];
  const sourcePos = direction === 'RIGHT' ? 'right' : 'bottom';
  const targetPos = direction === 'RIGHT' ? 'left' : 'top';

  placedRects.forEach((pr) => {
    const topX = Math.round(pr.x - pr.w / 2);
    const topY = Math.round(pr.y - pr.h / 2);
    const cl = pr.cluster;

    if (cl.kind === 'topicExpanded') {
      clusterBoxes.push({ id: cl.topic.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({
        id: cl.id,
        type: 'topicGroup',
        position: { x: topX, y: topY },
        style: { width: pr.w, height: pr.h },
        zIndex: 1,
        data: {
          ...cl.topic,
          isExpanded: true,
          childCount: cl.totalCount,
          visibleCount: cl.children.length,
        },
      });
      cl.children.forEach((child) => {
        const rel = cl.positions.get(child.id) || { x: TOPIC_PAD_LEFT, y: TOPIC_PAD_TOP };
        flowNodes.push({
          id: child.id,
          type: 'conceptCard',
          parentId: cl.id,
          position: { x: rel.x, y: rel.y },
          style: { width: CONCEPT_W, height: CONCEPT_H },
          sourcePosition: sourcePos,
          targetPosition: targetPos,
          zIndex: 10,
          data: {
            ...child,
            sourcePosition: sourcePos,
            targetPosition: targetPos,
          },
        });
      });
    } else if (cl.kind === 'topicCollapsed') {
      clusterBoxes.push({ id: cl.topic.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({
        id: cl.id,
        type: 'topicGroup',
        position: { x: topX, y: topY },
        style: { width: pr.w, height: pr.h },
        sourcePosition: sourcePos,
        targetPosition: targetPos,
        zIndex: 2,
        data: {
          ...cl.topic,
          isExpanded: false,
          childCount: cl.totalCount,
          visibleCount: 0,
          sourcePosition: sourcePos,
          targetPosition: targetPos,
        },
      });
    } else if (cl.kind === 'floatingGroup') {
      cl.children.forEach((child) => {
        const rel = cl.positions.get(child.id) || { x: 0, y: 0 };
        flowNodes.push({
          id: child.id,
          type: 'conceptCard',
          position: { x: topX + rel.x, y: topY + rel.y },
          style: { width: CONCEPT_W, height: CONCEPT_H },
          sourcePosition: sourcePos,
          targetPosition: targetPos,
          zIndex: 10,
          data: {
            ...child,
            isFocusRoot: child.id === focusedNodeScope?.id,
            sourcePosition: sourcePos,
            targetPosition: targetPos,
          },
        });
      });
    } else if (cl.kind === 'standaloneMicro') {
      clusterBoxes.push({ id: cl.micro.label || cl.id, x1: topX, x2: topX + pr.w, y1: topY, y2: topY + pr.h });
      flowNodes.push({
        id: cl.id,
        type: 'conceptCard',
        position: { x: topX, y: topY },
        style: { width: CONCEPT_W, height: CONCEPT_H },
        sourcePosition: sourcePos,
        targetPosition: targetPos,
        zIndex: 10,
        data: {
          ...cl.micro,
          sourcePosition: sourcePos,
          targetPosition: targetPos,
        },
      });
    }
  });

  // Map & deduplicate edges for visible React Flow nodes
  const flowEdges = [];
  const collapsedBridgeSeen = new Set();

  allEdges.forEach((e) => {
    const mappedSrc = visibleNodeEndpointMap.get(e.source);
    const mappedTgt = visibleNodeEndpointMap.get(e.target);
    if (!mappedSrc || !mappedTgt || mappedSrc === mappedTgt) return;

    const isAggregated = mappedSrc !== e.source || mappedTgt !== e.target;
    if (isAggregated) {
      const bridgeKey = `${mappedSrc}->${mappedTgt}:${e.predicate}`;
      if (collapsedBridgeSeen.has(bridgeKey)) return;
      collapsedBridgeSeen.add(bridgeKey);
    }

    flowEdges.push({
      id: isAggregated ? `agg_${mappedSrc}_${e.predicate}_${mappedTgt}` : e.id,
      source: mappedSrc,
      target: mappedTgt,
      type: 'semantic',
      data: {
        ...e,
        isAggregated,
      },
    });
  });

  return { flowNodes, flowEdges, clusterBoxes };
}
