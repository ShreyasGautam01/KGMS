const PREDICATE_ROWS = [
  ['ENABLES', 'Enables', 'enables', 'is enabled by', 'Causal / Dependency', 'Prerequisite, cause, or mechanism that unlocks or drives the target.', '#22c55e', 'solid', 'triangle', false],
  ['EXTENDS', 'Builds On', 'builds on', 'is extended by', 'Evolution / Taxonomy', 'Specializes, refines, generalizes, or improves upon an earlier idea.', '#06b6d4', 'solid', 'hollow-triangle', false],
  ['PART_OF', 'Part Of', 'is part of', 'contains', 'Compositional Structure', 'Component, sub-step, or internal mechanism within the target.', '#8b5cf6', 'solid', 'diamond', false],
  ['EXEMPLIFIES', 'Exemplifies', 'exemplifies', 'is illustrated by', 'Grounding / Evidence', 'Concrete instance, proof, code sample, or case study illustrating the target.', '#3b82f6', 'dotted', 'triangle', false],
  ['CONTRADICTS', 'Challenges', 'challenges', 'is limited by', 'Critical Tension', 'Conflicts with, limits, inhibits, refutes, or trades off against the target.', '#ef4444', 'dashed', 'tee', false],
  ['ANALOGOUS_TO', 'Works Like', 'works like', 'works like', 'Cross-Domain Transfer', 'Shares structural similarity or reasoning patterns across distinct topics.', '#a855f7', 'dashed', 'bidirectional', true],
  ['RELATES_TO', 'Relates To', 'relates to', 'relates to', 'Associative Bridge', 'General conceptual connection (consider upgrading to a specific relation).', '#71717a', 'dotted', 'vee', true],
];

export const CANONICAL_PREDICATES = PREDICATE_ROWS.map((r) => r[0]);
export const PREDICATES = Object.fromEntries(
  PREDICATE_ROWS.map(([key, label, verbal, inverseVerbal, category, description, color, style, arrowShape, symmetric]) => [
    key, { key, label, verbal, inverseVerbal, category, description, color, style, arrowShape, symmetric },
  ])
);

export const getPredicateMeta = (predicate) => PREDICATES[(predicate || '').toUpperCase()] || PREDICATES.RELATES_TO;
export const getVerbalLabel = (predicate, customVerbal = '') => (customVerbal || '').trim() || getPredicateMeta(predicate).verbal;
export const getInverseVerbalLabel = (predicate) => getPredicateMeta(predicate).inverseVerbal;

const PASSIVE_ALIASES = {
  ENABLED_BY: 'ENABLES', IS_ENABLED_BY: 'ENABLES', REQUIRES: 'ENABLES', DEPENDS_ON: 'ENABLES',
  EXTENDED_BY: 'EXTENDS', IS_EXTENDED_BY: 'EXTENDS', CONTAINS: 'PART_OF', HAS_PART: 'PART_OF', CONSISTS_OF: 'PART_OF',
  ILLUSTRATED_BY: 'EXEMPLIFIES', EXEMPLIFIED_BY: 'EXEMPLIFIES', CONTRADICTED_BY: 'CONTRADICTS', LIMITED_BY: 'CONTRADICTS', CHALLENGED_BY: 'CONTRADICTS',
};
const ACTIVE_ALIASES = {
  CAUSES: ['ENABLES', 'causes'], LEADS_TO: ['ENABLES', 'leads to'], TRIGGERS: ['ENABLES', 'triggers'],
  BUILDS_ON: ['EXTENDS', 'builds on'], IMPROVES: ['EXTENDS', 'improves'], IS_A: ['EXTENDS', 'is a'], SPECIALIZES: ['EXTENDS', 'specializes'],
  COMPONENT_OF: ['PART_OF', 'component of'], USED_IN: ['PART_OF', 'used in'], ILLUSTRATES: ['EXEMPLIFIES', 'illustrates'],
  CHALLENGES: ['CONTRADICTS', 'challenges'], LIMITS: ['CONTRADICTS', 'limits'], WORKS_LIKE: ['ANALOGOUS_TO', 'works like'], SIMILAR_TO: ['ANALOGOUS_TO', 'similar to'],
};
const PHRASE_RULES = [
  [/\b(?:limit|contradict|challeng|prevent|inhibit|refut|conflict)/, 'CONTRADICTS'],
  [/\b(?:analog|similar|like\b|mirror|parallel)/, 'ANALOGOUS_TO'],
  [/\b(?:exemplif|illustrat|demonstrat|example|prov(?:e|es))/, 'EXEMPLIFIES'],
  [/\b(?:part of|component|belongs? to|step in)/, 'PART_OF'],
  [/\b(?:extend|build|specializ|improv|refin|is a\b)/, 'EXTENDS'],
  [/\b(?:enabl|caus|trigger|driv|unlock|support|lead|stabiliz|power)/, 'ENABLES'],
];

export function normalizeClientPredicate(rawPredicate, sourceId = '', targetId = '', explicitVerbal = '') {
  const raw = (rawPredicate || '').trim();
  const custom = (explicitVerbal || '').trim();
  const token = raw.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  if (PREDICATES[token]) return { predicate: token, source_id: sourceId, target_id: targetId, verbalLabel: custom || PREDICATES[token].verbal, wasFlipped: false };
  if (ACTIVE_ALIASES[token]) {
    const [predicate, v] = ACTIVE_ALIASES[token];
    return { predicate, source_id: sourceId, target_id: targetId, verbalLabel: custom || v, wasFlipped: false };
  }
  if (PASSIVE_ALIASES[token]) {
    const predicate = PASSIVE_ALIASES[token];
    return { predicate, source_id: targetId, target_id: sourceId, verbalLabel: custom || PREDICATES[predicate].verbal, wasFlipped: true };
  }
  const low = raw.toLowerCase();
  const predicate = (PHRASE_RULES.find(([re]) => re.test(low)) || [])[1] || 'RELATES_TO';
  return { predicate, source_id: sourceId, target_id: targetId, verbalLabel: custom || low.replace(/_/g, ' ') || PREDICATES[predicate].verbal, wasFlipped: false };
}

export const NODE_TYPES = Object.fromEntries([
  ['Definition', '#3b82f6', 'rgba(59,130,246,0.12)', 'Book'],
  ['Feature', '#8b5cf6', 'rgba(139,92,246,0.12)', 'Settings'],
  ['Pro', '#22c55e', 'rgba(34,197,94,0.12)', 'ArrowUp'],
  ['Con', '#ef4444', 'rgba(239,68,68,0.12)', 'ArrowDown'],
  ['Example', '#f59e0b', 'rgba(245,158,11,0.12)', 'Lightbulb'],
].map(([k, color, bg, icon]) => [k, { color, bg, icon }]));

export const mockNotes = [
  { id: 'note_svm', title: 'Support Vector Machines', content: 'Support Vector Machines (SVMs) are supervised learning models used for classification and regression. They work by finding the optimal hyperplane that maximally separates different classes in the feature space.\n\nKey concept: The kernel trick allows SVMs to operate in higher-dimensional spaces without explicitly computing coordinates, making them effective for non-linear classification.\n\nSVMs are particularly effective when the number of dimensions exceeds the number of samples, and they use a subset of training points (support vectors) in the decision function.', createdAt: '2024-12-10T09:00:00Z', updatedAt: '2024-12-10T14:30:00Z', processed: true, images: [] },
  { id: 'note_logreg', title: 'Logistic Regression', content: 'Logistic Regression is a statistical model that uses a logistic function to model a binary dependent variable. Despite its name, it is used for classification rather than regression.\n\nIt estimates probabilities using the sigmoid function, producing outputs between 0 and 1. The decision boundary is linear, making it a linear classifier.\n\nLogistic regression is computationally efficient and provides probability estimates, making it useful when you need to understand feature importance.', createdAt: '2024-12-11T10:00:00Z', updatedAt: '2024-12-11T16:00:00Z', processed: true, images: [] },
  { id: 'note_nn', title: 'Neural Networks', content: 'Neural Networks are computing systems inspired by biological neural networks. They consist of layers of interconnected nodes (neurons) that process information.\n\nArchitecture: Input layer receives data, hidden layers process features at increasing levels of abstraction, and the output layer produces predictions.\n\nActivation functions (ReLU, sigmoid, tanh) introduce non-linearity, enabling the network to learn complex patterns. Backpropagation algorithm adjusts weights to minimize loss.', createdAt: '2024-12-12T08:00:00Z', updatedAt: '2024-12-12T12:00:00Z', processed: true, images: [] },
  { id: 'note_dtree', title: 'Decision Trees', content: 'Decision Trees are non-parametric supervised learning methods used for classification and regression. They create a model that predicts target values by learning decision rules from features.\n\nThe tree is built by recursively splitting data based on feature values that maximize information gain (or minimize Gini impurity). Each internal node represents a test, branches represent outcomes, and leaves represent predictions.\n\nProne to overfitting without pruning or ensemble methods.', createdAt: '2024-12-13T11:00:00Z', updatedAt: '2024-12-13T15:00:00Z', processed: true, images: [] },
  { id: 'note_kmeans', title: 'K-Means Clustering', content: 'K-Means is an unsupervised learning algorithm that partitions n observations into k clusters. Each observation belongs to the cluster with the nearest mean (centroid).\n\nAlgorithm: Initialize k centroids → Assign points to nearest centroid → Recompute centroids → Repeat until convergence.\n\nSensitive to initialization (k-means++ helps), assumes spherical clusters of similar size. The elbow method helps determine optimal k.', createdAt: '2024-12-14T09:00:00Z', updatedAt: '2024-12-14T13:00:00Z', processed: true, images: [] },
  { id: 'note_pca', title: 'Principal Component Analysis', content: 'PCA is a dimensionality reduction technique that transforms data into a new coordinate system where the greatest variance lies along the first principal component.\n\nIt works by computing eigenvalues and eigenvectors of the covariance matrix. Components are orthogonal, capturing decreasing amounts of variance.\n\nUseful for visualization of high-dimensional data, noise reduction, and as preprocessing for other algorithms. Not suitable when feature interpretability is critical.', createdAt: '2024-12-15T10:00:00Z', updatedAt: '2024-12-15T14:00:00Z', processed: false, images: [] },
];

export const mockTopics = [
  ['topic_svm', 'Support Vector Machines', 'note_svm'], ['topic_logreg', 'Logistic Regression', 'note_logreg'],
  ['topic_nn', 'Neural Networks', 'note_nn'], ['topic_dtree', 'Decision Trees', 'note_dtree'],
  ['topic_kmeans', 'K-Means Clustering', 'note_kmeans'], ['topic_pca', 'Principal Component Analysis', 'note_pca'],
].map(([id, name, noteId]) => ({ id, name, noteId }));

export const mockMicroBlocks = [
  ['svm_def_01', 'topic_svm', 'Definition', 'A supervised learning model that finds the optimal hyperplane maximally separating classes in feature space.'],
  ['svm_feat_01', 'topic_svm', 'Feature', 'Uses the kernel trick to map low-dimensional data into higher-dimensional space for non-linear classification.'],
  ['svm_feat_02', 'topic_svm', 'Feature', 'Relies on support vectors (subset of training points) for the decision function, making it memory efficient.'],
  ['svm_pro_01', 'topic_svm', 'Pro', 'Effective in high-dimensional spaces, even when dimensions exceed samples.'],
  ['svm_con_01', 'topic_svm', 'Con', 'Poor performance on noisy datasets with significant class overlap.'],
  ['svm_ex_01', 'topic_svm', 'Example', 'Text classification (spam detection) using linear SVM with TF-IDF features.'],
  ['lr_def_01', 'topic_logreg', 'Definition', 'A statistical model using the sigmoid function to model binary classification, producing probability outputs between 0 and 1.'],
  ['lr_feat_01', 'topic_logreg', 'Feature', 'Linear decision boundary — the model separates classes with a hyperplane in feature space.'],
  ['lr_feat_02', 'topic_logreg', 'Feature', 'Outputs calibrated probabilities, enabling threshold tuning for precision-recall tradeoffs.'],
  ['lr_pro_01', 'topic_logreg', 'Pro', 'Computationally efficient with fast training and inference times.'],
  ['lr_con_01', 'topic_logreg', 'Con', 'Cannot capture non-linear relationships without manual feature engineering.'],
  ['lr_ex_01', 'topic_logreg', 'Example', 'Medical diagnosis: predicting disease probability from patient features.'],
  ['nn_def_01', 'topic_nn', 'Definition', 'Computing systems of interconnected nodes (neurons) organized in layers that process information through weighted connections.'],
  ['nn_feat_01', 'topic_nn', 'Feature', 'Activation functions (ReLU, sigmoid, tanh) introduce non-linearity, enabling learning of complex patterns.'],
  ['nn_feat_02', 'topic_nn', 'Feature', 'Backpropagation algorithm adjusts weights using gradient descent to minimize prediction loss.'],
  ['nn_pro_01', 'topic_nn', 'Pro', 'Universal function approximators — can theoretically learn any continuous function.'],
  ['nn_con_01', 'topic_nn', 'Con', 'Require large datasets and significant compute resources for training.'],
  ['nn_ex_01', 'topic_nn', 'Example', 'Image classification using CNNs trained on ImageNet dataset.'],
  ['dt_def_01', 'topic_dtree', 'Definition', 'A non-parametric model that predicts values by learning hierarchical decision rules from data features.'],
  ['dt_feat_01', 'topic_dtree', 'Feature', 'Splits data by maximizing information gain (entropy reduction) or minimizing Gini impurity at each node.'],
  ['dt_pro_01', 'topic_dtree', 'Pro', 'Highly interpretable — decisions can be visualized and explained to non-technical stakeholders.'],
  ['dt_con_01', 'topic_dtree', 'Con', 'Prone to overfitting without pruning, max-depth limits, or ensemble methods.'],
  ['dt_ex_01', 'topic_dtree', 'Example', 'Credit scoring: determining loan approval based on income, credit history, and employment.'],
  ['km_def_01', 'topic_kmeans', 'Definition', 'An unsupervised algorithm partitioning n observations into k clusters by minimizing within-cluster variance (inertia).'],
  ['km_feat_01', 'topic_kmeans', 'Feature', 'Iterative refinement: assign points → recompute centroids → repeat until convergence.'],
  ['km_pro_01', 'topic_kmeans', 'Pro', 'Simple, scalable, and efficient — O(nkt) time complexity per iteration.'],
  ['km_con_01', 'topic_kmeans', 'Con', 'Assumes spherical clusters of similar size; fails on non-convex cluster shapes.'],
  ['km_ex_01', 'topic_kmeans', 'Example', 'Customer segmentation: grouping users by purchasing behavior for targeted marketing.'],
  ['pca_def_01', 'topic_pca', 'Definition', 'A dimensionality reduction technique projecting data onto orthogonal axes (principal components) of maximum variance.'],
  ['pca_feat_01', 'topic_pca', 'Feature', 'Computes eigenvalues and eigenvectors of the covariance matrix to determine component directions.'],
  ['pca_pro_01', 'topic_pca', 'Pro', 'Effective for noise reduction and visualization of high-dimensional data in 2D/3D.'],
  ['pca_con_01', 'topic_pca', 'Con', 'Components are linear combinations of features, sacrificing individual feature interpretability.'],
  ['pca_ex_01', 'topic_pca', 'Example', 'Face recognition: reducing image dimensionality while preserving discriminative features (Eigenfaces).'],
].map(([id, topicId, type, content]) => ({ id, topicId, type, content }));

export const mockApprovedEdges = [
  ['edge_01', 'svm_def_01', 'svm_feat_01', 'ENABLES'], ['edge_02', 'svm_feat_01', 'svm_pro_01', 'ENABLES'],
  ['edge_03', 'svm_feat_01', 'svm_ex_01', 'EXEMPLIFIES'], ['edge_04', 'lr_def_01', 'lr_feat_01', 'ENABLES'],
  ['edge_05', 'lr_feat_02', 'lr_ex_01', 'EXEMPLIFIES'], ['edge_06', 'nn_feat_01', 'nn_pro_01', 'ENABLES'],
  ['edge_07', 'nn_feat_02', 'nn_feat_01', 'RELATES_TO'], ['edge_08', 'dt_feat_01', 'dt_pro_01', 'ENABLES'],
  ['edge_09', 'dt_con_01', 'dt_feat_01', 'RELATES_TO'], ['edge_10', 'km_feat_01', 'km_def_01', 'ENABLES'],
  ['edge_11', 'pca_feat_01', 'pca_def_01', 'ENABLES'], ['edge_12', 'svm_feat_01', 'lr_con_01', 'CONTRADICTS'],
  ['edge_13', 'lr_feat_01', 'svm_def_01', 'RELATES_TO'], ['edge_14', 'nn_feat_01', 'svm_feat_01', 'ANALOGOUS_TO'],
  ['edge_15', 'dt_pro_01', 'nn_con_01', 'CONTRADICTS'], ['edge_16', 'pca_pro_01', 'nn_feat_01', 'ENABLES'],
  ['edge_17', 'km_def_01', 'pca_def_01', 'RELATES_TO'],
].map(([id, source, target, predicate]) => ({ id, source, target, predicate }));

export const mockStagingItems = [
  { id: 'staging_01', type: 'node', status: 'PENDING', source: 'extraction', confidence: 0.92, createdAt: '2024-12-16T10:00:00Z', data: { id: 'svm_feat_03_pending', topicId: 'topic_svm', topicName: 'Support Vector Machines', type: 'Feature', content: 'Soft margin SVM introduces a slack variable to allow misclassifications, controlled by the regularization parameter C.' } },
  { id: 'staging_02', type: 'edge', status: 'PENDING', source: 'extraction', confidence: 0.78, createdAt: '2024-12-16T10:01:00Z', data: { source: { id: 'svm_feat_02', content: 'Relies on support vectors...', topicName: 'Support Vector Machines' }, target: { id: 'lr_pro_01', content: 'Computationally efficient...', topicName: 'Logistic Regression' }, predicate: 'CONTRADICTS' } },
  { id: 'staging_03', type: 'node', status: 'PENDING', source: 'extraction', confidence: 0.88, createdAt: '2024-12-16T10:02:00Z', data: { id: 'nn_feat_03_pending', topicId: 'topic_nn', topicName: 'Neural Networks', type: 'Feature', content: 'Dropout regularization randomly deactivates neurons during training to prevent co-adaptation and overfitting.' } },
  { id: 'staging_04', type: 'edge', status: 'PENDING', source: 'deep_optimization', confidence: 0.71, createdAt: '2024-12-16T10:03:00Z', data: { source: { id: 'dt_feat_01', content: 'Splits data by maximizing information gain...', topicName: 'Decision Trees' }, target: { id: 'km_feat_01', content: 'Iterative refinement: assign → recompute → repeat...', topicName: 'K-Means Clustering' }, predicate: 'ANALOGOUS_TO' } },
  { id: 'staging_05', type: 'node', status: 'PENDING', source: 'extraction', confidence: 0.85, createdAt: '2024-12-16T10:04:00Z', data: { id: 'lr_feat_03_pending', topicId: 'topic_logreg', topicName: 'Logistic Regression', type: 'Pro', content: 'Model coefficients directly indicate feature importance and direction of influence on the prediction.' } },
  { id: 'staging_06', type: 'edge', status: 'PENDING', source: 'deep_optimization', confidence: 0.82, createdAt: '2024-12-16T10:05:00Z', data: { source: { id: 'pca_con_01', content: 'Components sacrifice feature interpretability...', topicName: 'PCA' }, target: { id: 'dt_pro_01', content: 'Highly interpretable — decisions can be visualized...', topicName: 'Decision Trees' }, predicate: 'CONTRADICTS' } },
  { id: 'staging_07', type: 'node', status: 'PENDING', source: 'extraction', confidence: 0.90, createdAt: '2024-12-16T10:06:00Z', data: { id: 'km_con_02_pending', topicId: 'topic_kmeans', topicName: 'K-Means Clustering', type: 'Con', content: 'Sensitive to initial centroid placement; k-means++ initialization mitigates but does not eliminate this issue.' } },
  { id: 'staging_08', type: 'edge', status: 'PENDING', source: 'extraction', confidence: 0.94, createdAt: '2024-12-16T10:07:00Z', data: { source: { id: 'nn_pro_01', content: 'Universal function approximators...', topicName: 'Neural Networks' }, target: { id: 'lr_con_01', content: 'Cannot capture non-linear relationships...', topicName: 'Logistic Regression' }, predicate: 'CONTRADICTS' } },
];

export function buildCytoscapeElements(topics, microBlocks, edges, expandedTopics) {
  const els = [
    ...topics.map((t) => ({
      data: { id: t.id, label: t.name, type: 'topic', childCount: microBlocks.filter((b) => b.topicId === t.id).length, isExpanded: expandedTopics.has(t.id) },
      classes: 'topic-node',
    })),
    ...microBlocks.filter((b) => expandedTopics.has(b.topicId)).map((b) => ({
      data: { id: b.id, label: b.content.slice(0, 60) + (b.content.length > 60 ? '...' : ''), fullContent: b.content, type: b.type, parent: b.topicId },
      classes: `micro-node ${b.type.toLowerCase()}`,
    })),
  ];
  const visible = new Set(els.map((e) => e.data.id));
  for (const edge of edges) {
    if (visible.has(edge.source) && visible.has(edge.target)) {
      els.push({
        data: { id: edge.id, source: edge.source, target: edge.target, predicate: edge.predicate, label: edge.predicate, verbalLabel: edge.verbalLabel || PREDICATES[edge.predicate]?.verbal || edge.predicate.toLowerCase(), rationale: edge.rationale || '' },
        classes: `edge-${edge.predicate.toLowerCase()}`,
      });
    }
  }
  return els;
}

export const mockQueryResults = [
  { id: 'qr_01', query: 'Features that CONTRADICTS across topics', paths: [{ nodes: ['svm_feat_01', 'lr_con_01'], edge: 'CONTRADICTS', description: 'SVM kernel trick contradicts LogReg limitation on non-linearity' }, { nodes: ['dt_pro_01', 'nn_con_01'], edge: 'CONTRADICTS', description: 'Decision tree interpretability contradicts NN resource requirements' }] },
  { id: 'qr_02', query: 'Examples connected to Definitions', paths: [{ nodes: ['svm_ex_01', 'svm_feat_01', 'svm_def_01'], edge: 'EXEMPLIFIES→ENABLES', description: 'SVM spam detection exemplifies kernel trick enabling classification' }] },
];
