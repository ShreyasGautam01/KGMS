// ===================================================================
// KGMS Mock Data — Comprehensive dataset for development
// ===================================================================

export const CANONICAL_PREDICATES = [
  'ENABLES',
  'EXTENDS',
  'PART_OF',
  'EXEMPLIFIES',
  'CONTRADICTS',
  'ANALOGOUS_TO',
  'RELATES_TO',
];

export const PREDICATES = {
  ENABLES: {
    key: 'ENABLES',
    label: 'Enables',
    verbal: 'enables',
    inverseVerbal: 'is enabled by',
    category: 'Causal / Dependency',
    description: 'Prerequisite, cause, or mechanism that unlocks or drives the target.',
    color: '#22c55e',
    style: 'solid',
    arrowShape: 'triangle',
    symmetric: false,
  },
  EXTENDS: {
    key: 'EXTENDS',
    label: 'Builds On',
    verbal: 'builds on',
    inverseVerbal: 'is extended by',
    category: 'Evolution / Taxonomy',
    description: 'Specializes, refines, generalizes, or improves upon an earlier idea.',
    color: '#06b6d4',
    style: 'solid',
    arrowShape: 'hollow-triangle',
    symmetric: false,
  },
  PART_OF: {
    key: 'PART_OF',
    label: 'Part Of',
    verbal: 'is part of',
    inverseVerbal: 'contains',
    category: 'Compositional Structure',
    description: 'Component, sub-step, or internal mechanism within the target.',
    color: '#8b5cf6',
    style: 'solid',
    arrowShape: 'diamond',
    symmetric: false,
  },
  EXEMPLIFIES: {
    key: 'EXEMPLIFIES',
    label: 'Exemplifies',
    verbal: 'exemplifies',
    inverseVerbal: 'is illustrated by',
    category: 'Grounding / Evidence',
    description: 'Concrete instance, proof, code sample, or case study illustrating the target.',
    color: '#3b82f6',
    style: 'dotted',
    arrowShape: 'triangle',
    symmetric: false,
  },
  CONTRADICTS: {
    key: 'CONTRADICTS',
    label: 'Challenges',
    verbal: 'challenges',
    inverseVerbal: 'is limited by',
    category: 'Critical Tension',
    description: 'Conflicts with, limits, inhibits, refutes, or trades off against the target.',
    color: '#ef4444',
    style: 'dashed',
    arrowShape: 'tee',
    symmetric: false,
  },
  ANALOGOUS_TO: {
    key: 'ANALOGOUS_TO',
    label: 'Works Like',
    verbal: 'works like',
    inverseVerbal: 'works like',
    category: 'Cross-Domain Transfer',
    description: 'Shares structural similarity or reasoning patterns across distinct topics.',
    color: '#a855f7',
    style: 'dashed',
    arrowShape: 'bidirectional',
    symmetric: true,
  },
  RELATES_TO: {
    key: 'RELATES_TO',
    label: 'Relates To',
    verbal: 'relates to',
    inverseVerbal: 'relates to',
    category: 'Associative Bridge',
    description: 'General conceptual connection (consider upgrading to a specific relation).',
    color: '#71717a',
    style: 'dotted',
    arrowShape: 'vee',
    symmetric: true,
  },
};

export function getPredicateMeta(predicate) {
  const key = (predicate || '').toUpperCase();
  return PREDICATES[key] || PREDICATES.RELATES_TO;
}

export function getVerbalLabel(predicate, customVerbal = '') {
  const clean = (customVerbal || '').trim();
  if (clean) return clean;
  return getPredicateMeta(predicate).verbal;
}

export function getInverseVerbalLabel(predicate) {
  return getPredicateMeta(predicate).inverseVerbal;
}

const PASSIVE_CLIENT_ALIASES = {
  ENABLED_BY: 'ENABLES',
  IS_ENABLED_BY: 'ENABLES',
  REQUIRES: 'ENABLES',
  DEPENDS_ON: 'ENABLES',
  EXTENDED_BY: 'EXTENDS',
  IS_EXTENDED_BY: 'EXTENDS',
  CONTAINS: 'PART_OF',
  HAS_PART: 'PART_OF',
  CONSISTS_OF: 'PART_OF',
  ILLUSTRATED_BY: 'EXEMPLIFIES',
  EXEMPLIFIED_BY: 'EXEMPLIFIES',
  CONTRADICTED_BY: 'CONTRADICTS',
  LIMITED_BY: 'CONTRADICTS',
  CHALLENGED_BY: 'CONTRADICTS',
};

const ACTIVE_CLIENT_ALIASES = {
  CAUSES: ['ENABLES', 'causes'],
  LEADS_TO: ['ENABLES', 'leads to'],
  TRIGGERS: ['ENABLES', 'triggers'],
  BUILDS_ON: ['EXTENDS', 'builds on'],
  IMPROVES: ['EXTENDS', 'improves'],
  IS_A: ['EXTENDS', 'is a'],
  SPECIALIZES: ['EXTENDS', 'specializes'],
  COMPONENT_OF: ['PART_OF', 'component of'],
  USED_IN: ['PART_OF', 'used in'],
  ILLUSTRATES: ['EXEMPLIFIES', 'illustrates'],
  CHALLENGES: ['CONTRADICTS', 'challenges'],
  LIMITS: ['CONTRADICTS', 'limits'],
  WORKS_LIKE: ['ANALOGOUS_TO', 'works like'],
  SIMILAR_TO: ['ANALOGOUS_TO', 'similar to'],
};

export function normalizeClientPredicate(rawPredicate, sourceId = '', targetId = '', explicitVerbal = '') {
  const raw = (rawPredicate || '').trim();
  const token = raw.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  if (PREDICATES[token]) {
    return {
      predicate: token,
      source_id: sourceId,
      target_id: targetId,
      verbalLabel: (explicitVerbal || '').trim() || PREDICATES[token].verbal,
      wasFlipped: false,
    };
  }
  if (ACTIVE_CLIENT_ALIASES[token]) {
    const [pred, v] = ACTIVE_CLIENT_ALIASES[token];
    return {
      predicate: pred,
      source_id: sourceId,
      target_id: targetId,
      verbalLabel: (explicitVerbal || '').trim() || v,
      wasFlipped: false,
    };
  }
  if (PASSIVE_CLIENT_ALIASES[token]) {
    const pred = PASSIVE_CLIENT_ALIASES[token];
    return {
      predicate: pred,
      source_id: targetId,
      target_id: sourceId,
      verbalLabel: (explicitVerbal || '').trim() || PREDICATES[pred].verbal,
      wasFlipped: true,
    };
  }
  const low = raw.toLowerCase();
  let inferred = 'RELATES_TO';
  if (/\b(?:limit|contradict|challeng|prevent|inhibit|refut|conflict)/.test(low)) inferred = 'CONTRADICTS';
  else if (/\b(?:analog|similar|like\b|mirror|parallel)/.test(low)) inferred = 'ANALOGOUS_TO';
  else if (/\b(?:exemplif|illustrat|demonstrat|example|prov(?:e|es))/.test(low)) inferred = 'EXEMPLIFIES';
  else if (/\b(?:part of|component|belongs? to|step in)/.test(low)) inferred = 'PART_OF';
  else if (/\b(?:extend|build|specializ|improv|refin|is a\b)/.test(low)) inferred = 'EXTENDS';
  else if (/\b(?:enabl|caus|trigger|driv|unlock|support|lead|stabiliz|power)/.test(low)) inferred = 'ENABLES';
  return {
    predicate: inferred,
    source_id: sourceId,
    target_id: targetId,
    verbalLabel: (explicitVerbal || '').trim() || low.replace(/_/g, ' ') || PREDICATES[inferred].verbal,
    wasFlipped: false,
  };
}

export const NODE_TYPES = {
  Definition: { color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', icon: 'Book' },
  Feature: { color: '#8b5cf6', bg: 'rgba(139,92,246,0.12)', icon: 'Settings' },
  Pro: { color: '#22c55e', bg: 'rgba(34,197,94,0.12)', icon: 'ArrowUp' },
  Con: { color: '#ef4444', bg: 'rgba(239,68,68,0.12)', icon: 'ArrowDown' },
  Example: { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', icon: 'Lightbulb' },
};

// --- Notes ---
export const mockNotes = [
  {
    id: 'note_svm',
    title: 'Support Vector Machines',
    content: 'Support Vector Machines (SVMs) are supervised learning models used for classification and regression. They work by finding the optimal hyperplane that maximally separates different classes in the feature space.\n\nKey concept: The kernel trick allows SVMs to operate in higher-dimensional spaces without explicitly computing coordinates, making them effective for non-linear classification.\n\nSVMs are particularly effective when the number of dimensions exceeds the number of samples, and they use a subset of training points (support vectors) in the decision function.',
    createdAt: '2024-12-10T09:00:00Z',
    updatedAt: '2024-12-10T14:30:00Z',
    processed: true,
    images: [],
  },
  {
    id: 'note_logreg',
    title: 'Logistic Regression',
    content: 'Logistic Regression is a statistical model that uses a logistic function to model a binary dependent variable. Despite its name, it is used for classification rather than regression.\n\nIt estimates probabilities using the sigmoid function, producing outputs between 0 and 1. The decision boundary is linear, making it a linear classifier.\n\nLogistic regression is computationally efficient and provides probability estimates, making it useful when you need to understand feature importance.',
    createdAt: '2024-12-11T10:00:00Z',
    updatedAt: '2024-12-11T16:00:00Z',
    processed: true,
    images: [],
  },
  {
    id: 'note_nn',
    title: 'Neural Networks',
    content: 'Neural Networks are computing systems inspired by biological neural networks. They consist of layers of interconnected nodes (neurons) that process information.\n\nArchitecture: Input layer receives data, hidden layers process features at increasing levels of abstraction, and the output layer produces predictions.\n\nActivation functions (ReLU, sigmoid, tanh) introduce non-linearity, enabling the network to learn complex patterns. Backpropagation algorithm adjusts weights to minimize loss.',
    createdAt: '2024-12-12T08:00:00Z',
    updatedAt: '2024-12-12T12:00:00Z',
    processed: true,
    images: [],
  },
  {
    id: 'note_dtree',
    title: 'Decision Trees',
    content: 'Decision Trees are non-parametric supervised learning methods used for classification and regression. They create a model that predicts target values by learning decision rules from features.\n\nThe tree is built by recursively splitting data based on feature values that maximize information gain (or minimize Gini impurity). Each internal node represents a test, branches represent outcomes, and leaves represent predictions.\n\nProne to overfitting without pruning or ensemble methods.',
    createdAt: '2024-12-13T11:00:00Z',
    updatedAt: '2024-12-13T15:00:00Z',
    processed: true,
    images: [],
  },
  {
    id: 'note_kmeans',
    title: 'K-Means Clustering',
    content: 'K-Means is an unsupervised learning algorithm that partitions n observations into k clusters. Each observation belongs to the cluster with the nearest mean (centroid).\n\nAlgorithm: Initialize k centroids → Assign points to nearest centroid → Recompute centroids → Repeat until convergence.\n\nSensitive to initialization (k-means++ helps), assumes spherical clusters of similar size. The elbow method helps determine optimal k.',
    createdAt: '2024-12-14T09:00:00Z',
    updatedAt: '2024-12-14T13:00:00Z',
    processed: true,
    images: [],
  },
  {
    id: 'note_pca',
    title: 'Principal Component Analysis',
    content: 'PCA is a dimensionality reduction technique that transforms data into a new coordinate system where the greatest variance lies along the first principal component.\n\nIt works by computing eigenvalues and eigenvectors of the covariance matrix. Components are orthogonal, capturing decreasing amounts of variance.\n\nUseful for visualization of high-dimensional data, noise reduction, and as preprocessing for other algorithms. Not suitable when feature interpretability is critical.',
    createdAt: '2024-12-15T10:00:00Z',
    updatedAt: '2024-12-15T14:00:00Z',
    processed: false,
    images: [],
  },
];

// --- Macro Topics (Graph Nodes) ---
export const mockTopics = [
  { id: 'topic_svm', name: 'Support Vector Machines', noteId: 'note_svm' },
  { id: 'topic_logreg', name: 'Logistic Regression', noteId: 'note_logreg' },
  { id: 'topic_nn', name: 'Neural Networks', noteId: 'note_nn' },
  { id: 'topic_dtree', name: 'Decision Trees', noteId: 'note_dtree' },
  { id: 'topic_kmeans', name: 'K-Means Clustering', noteId: 'note_kmeans' },
  { id: 'topic_pca', name: 'Principal Component Analysis', noteId: 'note_pca' },
];

// --- Micro Blocks (Sub-Nodes) ---
export const mockMicroBlocks = [
  // SVM
  { id: 'svm_def_01', topicId: 'topic_svm', type: 'Definition', content: 'A supervised learning model that finds the optimal hyperplane maximally separating classes in feature space.' },
  { id: 'svm_feat_01', topicId: 'topic_svm', type: 'Feature', content: 'Uses the kernel trick to map low-dimensional data into higher-dimensional space for non-linear classification.' },
  { id: 'svm_feat_02', topicId: 'topic_svm', type: 'Feature', content: 'Relies on support vectors (subset of training points) for the decision function, making it memory efficient.' },
  { id: 'svm_pro_01', topicId: 'topic_svm', type: 'Pro', content: 'Effective in high-dimensional spaces, even when dimensions exceed samples.' },
  { id: 'svm_con_01', topicId: 'topic_svm', type: 'Con', content: 'Poor performance on noisy datasets with significant class overlap.' },
  { id: 'svm_ex_01', topicId: 'topic_svm', type: 'Example', content: 'Text classification (spam detection) using linear SVM with TF-IDF features.' },

  // Logistic Regression
  { id: 'lr_def_01', topicId: 'topic_logreg', type: 'Definition', content: 'A statistical model using the sigmoid function to model binary classification, producing probability outputs between 0 and 1.' },
  { id: 'lr_feat_01', topicId: 'topic_logreg', type: 'Feature', content: 'Linear decision boundary — the model separates classes with a hyperplane in feature space.' },
  { id: 'lr_feat_02', topicId: 'topic_logreg', type: 'Feature', content: 'Outputs calibrated probabilities, enabling threshold tuning for precision-recall tradeoffs.' },
  { id: 'lr_pro_01', topicId: 'topic_logreg', type: 'Pro', content: 'Computationally efficient with fast training and inference times.' },
  { id: 'lr_con_01', topicId: 'topic_logreg', type: 'Con', content: 'Cannot capture non-linear relationships without manual feature engineering.' },
  { id: 'lr_ex_01', topicId: 'topic_logreg', type: 'Example', content: 'Medical diagnosis: predicting disease probability from patient features.' },

  // Neural Networks
  { id: 'nn_def_01', topicId: 'topic_nn', type: 'Definition', content: 'Computing systems of interconnected nodes (neurons) organized in layers that process information through weighted connections.' },
  { id: 'nn_feat_01', topicId: 'topic_nn', type: 'Feature', content: 'Activation functions (ReLU, sigmoid, tanh) introduce non-linearity, enabling learning of complex patterns.' },
  { id: 'nn_feat_02', topicId: 'topic_nn', type: 'Feature', content: 'Backpropagation algorithm adjusts weights using gradient descent to minimize prediction loss.' },
  { id: 'nn_pro_01', topicId: 'topic_nn', type: 'Pro', content: 'Universal function approximators — can theoretically learn any continuous function.' },
  { id: 'nn_con_01', topicId: 'topic_nn', type: 'Con', content: 'Require large datasets and significant compute resources for training.' },
  { id: 'nn_ex_01', topicId: 'topic_nn', type: 'Example', content: 'Image classification using CNNs trained on ImageNet dataset.' },

  // Decision Trees
  { id: 'dt_def_01', topicId: 'topic_dtree', type: 'Definition', content: 'A non-parametric model that predicts values by learning hierarchical decision rules from data features.' },
  { id: 'dt_feat_01', topicId: 'topic_dtree', type: 'Feature', content: 'Splits data by maximizing information gain (entropy reduction) or minimizing Gini impurity at each node.' },
  { id: 'dt_pro_01', topicId: 'topic_dtree', type: 'Pro', content: 'Highly interpretable — decisions can be visualized and explained to non-technical stakeholders.' },
  { id: 'dt_con_01', topicId: 'topic_dtree', type: 'Con', content: 'Prone to overfitting without pruning, max-depth limits, or ensemble methods.' },
  { id: 'dt_ex_01', topicId: 'topic_dtree', type: 'Example', content: 'Credit scoring: determining loan approval based on income, credit history, and employment.' },

  // K-Means
  { id: 'km_def_01', topicId: 'topic_kmeans', type: 'Definition', content: 'An unsupervised algorithm partitioning n observations into k clusters by minimizing within-cluster variance (inertia).' },
  { id: 'km_feat_01', topicId: 'topic_kmeans', type: 'Feature', content: 'Iterative refinement: assign points → recompute centroids → repeat until convergence.' },
  { id: 'km_pro_01', topicId: 'topic_kmeans', type: 'Pro', content: 'Simple, scalable, and efficient — O(nkt) time complexity per iteration.' },
  { id: 'km_con_01', topicId: 'topic_kmeans', type: 'Con', content: 'Assumes spherical clusters of similar size; fails on non-convex cluster shapes.' },
  { id: 'km_ex_01', topicId: 'topic_kmeans', type: 'Example', content: 'Customer segmentation: grouping users by purchasing behavior for targeted marketing.' },

  // PCA
  { id: 'pca_def_01', topicId: 'topic_pca', type: 'Definition', content: 'A dimensionality reduction technique projecting data onto orthogonal axes (principal components) of maximum variance.' },
  { id: 'pca_feat_01', topicId: 'topic_pca', type: 'Feature', content: 'Computes eigenvalues and eigenvectors of the covariance matrix to determine component directions.' },
  { id: 'pca_pro_01', topicId: 'topic_pca', type: 'Pro', content: 'Effective for noise reduction and visualization of high-dimensional data in 2D/3D.' },
  { id: 'pca_con_01', topicId: 'topic_pca', type: 'Con', content: 'Components are linear combinations of features, sacrificing individual feature interpretability.' },
  { id: 'pca_ex_01', topicId: 'topic_pca', type: 'Example', content: 'Face recognition: reducing image dimensionality while preserving discriminative features (Eigenfaces).' },
];

// --- Approved Edges (live in the graph) ---
export const mockApprovedEdges = [
  // Internal edges
  { id: 'edge_01', source: 'svm_def_01', target: 'svm_feat_01', predicate: 'ENABLES' },
  { id: 'edge_02', source: 'svm_feat_01', target: 'svm_pro_01', predicate: 'ENABLES' },
  { id: 'edge_03', source: 'svm_feat_01', target: 'svm_ex_01', predicate: 'EXEMPLIFIES' },
  { id: 'edge_04', source: 'lr_def_01', target: 'lr_feat_01', predicate: 'ENABLES' },
  { id: 'edge_05', source: 'lr_feat_02', target: 'lr_ex_01', predicate: 'EXEMPLIFIES' },
  { id: 'edge_06', source: 'nn_feat_01', target: 'nn_pro_01', predicate: 'ENABLES' },
  { id: 'edge_07', source: 'nn_feat_02', target: 'nn_feat_01', predicate: 'RELATES_TO' },
  { id: 'edge_08', source: 'dt_feat_01', target: 'dt_pro_01', predicate: 'ENABLES' },
  { id: 'edge_09', source: 'dt_con_01', target: 'dt_feat_01', predicate: 'RELATES_TO' },
  { id: 'edge_10', source: 'km_feat_01', target: 'km_def_01', predicate: 'ENABLES' },
  { id: 'edge_11', source: 'pca_feat_01', target: 'pca_def_01', predicate: 'ENABLES' },

  // Cross-topic edges
  { id: 'edge_12', source: 'svm_feat_01', target: 'lr_con_01', predicate: 'CONTRADICTS' },
  { id: 'edge_13', source: 'lr_feat_01', target: 'svm_def_01', predicate: 'RELATES_TO' },
  { id: 'edge_14', source: 'nn_feat_01', target: 'svm_feat_01', predicate: 'ANALOGOUS_TO' },
  { id: 'edge_15', source: 'dt_pro_01', target: 'nn_con_01', predicate: 'CONTRADICTS' },
  { id: 'edge_16', source: 'pca_pro_01', target: 'nn_feat_01', predicate: 'ENABLES' },
  { id: 'edge_17', source: 'km_def_01', target: 'pca_def_01', predicate: 'RELATES_TO' },
];

// --- Staging Queue (Pending Suggestions) ---
export const mockStagingItems = [
  {
    id: 'staging_01',
    type: 'node',
    status: 'PENDING',
    source: 'extraction',
    data: {
      id: 'svm_feat_03_pending',
      topicId: 'topic_svm',
      topicName: 'Support Vector Machines',
      type: 'Feature',
      content: 'Soft margin SVM introduces a slack variable to allow misclassifications, controlled by the regularization parameter C.',
    },
    confidence: 0.92,
    createdAt: '2024-12-16T10:00:00Z',
  },
  {
    id: 'staging_02',
    type: 'edge',
    status: 'PENDING',
    source: 'extraction',
    data: {
      source: { id: 'svm_feat_02', content: 'Relies on support vectors...', topicName: 'Support Vector Machines' },
      target: { id: 'lr_pro_01', content: 'Computationally efficient...', topicName: 'Logistic Regression' },
      predicate: 'CONTRADICTS',
    },
    confidence: 0.78,
    createdAt: '2024-12-16T10:01:00Z',
  },
  {
    id: 'staging_03',
    type: 'node',
    status: 'PENDING',
    source: 'extraction',
    data: {
      id: 'nn_feat_03_pending',
      topicId: 'topic_nn',
      topicName: 'Neural Networks',
      type: 'Feature',
      content: 'Dropout regularization randomly deactivates neurons during training to prevent co-adaptation and overfitting.',
    },
    confidence: 0.88,
    createdAt: '2024-12-16T10:02:00Z',
  },
  {
    id: 'staging_04',
    type: 'edge',
    status: 'PENDING',
    source: 'deep_optimization',
    data: {
      source: { id: 'dt_feat_01', content: 'Splits data by maximizing information gain...', topicName: 'Decision Trees' },
      target: { id: 'km_feat_01', content: 'Iterative refinement: assign → recompute → repeat...', topicName: 'K-Means Clustering' },
      predicate: 'ANALOGOUS_TO',
    },
    confidence: 0.71,
    createdAt: '2024-12-16T10:03:00Z',
  },
  {
    id: 'staging_05',
    type: 'node',
    status: 'PENDING',
    source: 'extraction',
    data: {
      id: 'lr_feat_03_pending',
      topicId: 'topic_logreg',
      topicName: 'Logistic Regression',
      type: 'Pro',
      content: 'Model coefficients directly indicate feature importance and direction of influence on the prediction.',
    },
    confidence: 0.85,
    createdAt: '2024-12-16T10:04:00Z',
  },
  {
    id: 'staging_06',
    type: 'edge',
    status: 'PENDING',
    source: 'deep_optimization',
    data: {
      source: { id: 'pca_con_01', content: 'Components sacrifice feature interpretability...', topicName: 'PCA' },
      target: { id: 'dt_pro_01', content: 'Highly interpretable — decisions can be visualized...', topicName: 'Decision Trees' },
      predicate: 'CONTRADICTS',
    },
    confidence: 0.82,
    createdAt: '2024-12-16T10:05:00Z',
  },
  {
    id: 'staging_07',
    type: 'node',
    status: 'PENDING',
    source: 'extraction',
    data: {
      id: 'km_con_02_pending',
      topicId: 'topic_kmeans',
      topicName: 'K-Means Clustering',
      type: 'Con',
      content: 'Sensitive to initial centroid placement; k-means++ initialization mitigates but does not eliminate this issue.',
    },
    confidence: 0.90,
    createdAt: '2024-12-16T10:06:00Z',
  },
  {
    id: 'staging_08',
    type: 'edge',
    status: 'PENDING',
    source: 'extraction',
    data: {
      source: { id: 'nn_pro_01', content: 'Universal function approximators...', topicName: 'Neural Networks' },
      target: { id: 'lr_con_01', content: 'Cannot capture non-linear relationships...', topicName: 'Logistic Regression' },
      predicate: 'CONTRADICTS',
    },
    confidence: 0.94,
    createdAt: '2024-12-16T10:07:00Z',
  },
];

// --- Helper: Build Cytoscape elements from mock data ---
export function buildCytoscapeElements(topics, microBlocks, edges, expandedTopics) {
  const elements = [];

  // Add topic (parent) nodes
  topics.forEach((topic) => {
    const childCount = microBlocks.filter((b) => b.topicId === topic.id).length;
    const isExpanded = expandedTopics.has(topic.id);

    elements.push({
      data: {
        id: topic.id,
        label: topic.name,
        type: 'topic',
        childCount,
        isExpanded,
      },
      classes: 'topic-node',
    });
  });

  // Add micro-block nodes (only for expanded topics)
  microBlocks.forEach((block) => {
    if (expandedTopics.has(block.topicId)) {
      elements.push({
        data: {
          id: block.id,
          label: block.content.substring(0, 60) + (block.content.length > 60 ? '...' : ''),
          fullContent: block.content,
          type: block.type,
          parent: block.topicId,
        },
        classes: `micro-node ${block.type.toLowerCase()}`,
      });
    }
  });

  // Add edges (only if both endpoints are visible)
  const visibleNodeIds = new Set(elements.map((e) => e.data.id));
  edges.forEach((edge) => {
    if (visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)) {
      elements.push({
        data: {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          predicate: edge.predicate,
          label: edge.predicate,
          verbalLabel: edge.verbalLabel || PREDICATES[edge.predicate]?.verbal || edge.predicate.toLowerCase(),
          rationale: edge.rationale || '',
        },
        classes: `edge-${edge.predicate.toLowerCase()}`,
      });
    }
  });

  return elements;
}

// --- Mock Query Results ---
export const mockQueryResults = [
  {
    id: 'qr_01',
    query: 'Features that CONTRADICTS across topics',
    paths: [
      { nodes: ['svm_feat_01', 'lr_con_01'], edge: 'CONTRADICTS', description: 'SVM kernel trick contradicts LogReg limitation on non-linearity' },
      { nodes: ['dt_pro_01', 'nn_con_01'], edge: 'CONTRADICTS', description: 'Decision tree interpretability contradicts NN resource requirements' },
    ],
  },
  {
    id: 'qr_02',
    query: 'Examples connected to Definitions',
    paths: [
      { nodes: ['svm_ex_01', 'svm_feat_01', 'svm_def_01'], edge: 'EXEMPLIFIES→ENABLES', description: 'SVM spam detection exemplifies kernel trick enabling classification' },
    ],
  },
];
